"""Local video catalog. Stores metadata only. Never deletes, moves or rewrites media."""
from __future__ import annotations

import base64
from collections import Counter
from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
from threading import BoundedSemaphore, Event, Lock
import time
from uuid import uuid4

from generation.script_audit import audit
from learning import library_db as lib
from learning.data_contract import AXES, dataset_name
from learning.ratings import digest

EXT = set('.mp4 .mkv .webm .mov .avi .m4v .flv .ts .m2ts .mts .vob .mpg .mpeg .wmv .asf'.split())
_schema_lock = Lock()
_work = Lock()
_cancel = Event()
_covers = BoundedSemaphore(2)
_status = {'busy': False}
_ready = None


def initialize():
    global _ready
    file = lib.base_dir()/'media.sqlite3'
    with _schema_lock:
        if _ready == file and file.exists():
            return file
        file.parent.mkdir(parents=True, exist_ok=True)
        conn=sqlite3.connect(file,timeout=15)
        try:
            conn.executescript("""
              PRAGMA journal_mode=WAL;
              CREATE TABLE IF NOT EXISTS roots(path TEXT PRIMARY KEY, online INTEGER DEFAULT 1);
              CREATE TABLE IF NOT EXISTS videos(
                id TEXT PRIMARY KEY, path TEXT UNIQUE, root TEXT, source TEXT,
                size INTEGER, stamp TEXT, added REAL, online INTEGER DEFAULT 1,
                axes TEXT DEFAULT '[]', signature TEXT, issues TEXT DEFAULT '[]',
                duration INTEGER DEFAULT 0, width INTEGER DEFAULT 0, height INTEGER DEFAULT 0,
                fps REAL DEFAULT 0, hash TEXT DEFAULT '', hidden INTEGER DEFAULT 0,
                score INTEGER DEFAULT 0, favorite INTEGER DEFAULT 0, tags TEXT DEFAULT '[]',
                note TEXT DEFAULT '', last REAL DEFAULT 0, plays INTEGER DEFAULT 0,
                position INTEGER DEFAULT 0, finished INTEGER DEFAULT 0, queue INTEGER DEFAULT 0,
                prior TEXT DEFAULT '[]'
              );
              CREATE INDEX IF NOT EXISTS video_root ON videos(root);
              PRAGMA user_version=1;
            """)
            _ready=file
        finally:
            conn.close()
    return file


@contextmanager
def connect():
    conn=sqlite3.connect(initialize(),timeout=20)
    conn.row_factory=sqlite3.Row
    try:
        with conn:
            yield conn
    finally:
        conn.close()


def inside(file, root):
    return Path(file).is_relative_to(root)


def link(file):
    return file.is_symlink() or getattr(file,'is_junction',lambda:False)()


def scripts(video):
    return {a:video.with_name(video.stem+('' if a=='stroke' else '.'+a)+'.funscript') for a in AXES}


def script_info(video, names=None):
    paths={}
    for a,f in scripts(video).items():
        if names is not None:
            f=names.get(f.name.casefold())
        if f and f.is_file() and not link(f):
            s=f.stat()
            paths[a]=(str(f),s.st_size,str(s.st_mtime_ns))
    return paths


def inspect_tracks(files, duration=None):
    issues=[]
    for axis,(path,size,_) in files.items():
        try:
            if size>32*1024**2:
                raise ValueError('too large')
            keys=json.loads(Path(path).read_text(encoding='utf-8-sig'))['actions']
            if not isinstance(keys,list):
                raise ValueError('actions')
            for cue in audit(keys,duration or None)['cues']:
                issues.append(dict(axis=axis,**cue))
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            issues.append(dict(axis=axis,code='parse',text='脚本格式、长度或读取异常',at=0,count=1))
    return issues


def describe(video,root,old,names=None,force=False):
    st=video.stat()
    source=digest([str(video),st.st_size,st.st_mtime_ns])
    files=script_info(video,names)
    sig=digest(files)
    same=old and source==old['source']
    if same and not force and sig==old['signature'] and old['online'] and root==old['root']:
        return None
    duration=old['duration'] if same else None
    return (uuid4().hex,str(video),root,source,st.st_size,str(st.st_mtime_ns),time.time(),
            json.dumps(list(files)),sig,lib.dump(inspect_tracks(files,duration)))


def put(conn,rows):
    # Replacing a file at the same path must not inherit its old rating or progress.
    for row in rows:
        conn.execute('DELETE FROM videos WHERE path=? AND source<>?',(row[1],row[3]))
    conn.executemany("""
        INSERT INTO videos(id,path,root,source,size,stamp,added,axes,signature,issues)
        VALUES(?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(path) DO UPDATE SET root=excluded.root,online=1,axes=excluded.axes,
        hidden=CASE WHEN videos.hidden=2 AND excluded.root IS NOT NULL THEN 0 ELSE videos.hidden END,
        signature=excluded.signature,issues=excluded.issues
    """,rows)


def progress(label,n=0):
    global _status
    if _cancel.is_set():
        raise ValueError('已停止，保留已经完成的操作')
    _status=dict(busy=True,label=label,count=n)


def scan():
    with connect() as c:
        roots=[r[0] for r in c.execute('select path from roots')]
        old={r['path']:r for r in c.execute('select path,root,source,online,signature,duration from videos')}
    total=0
    errors=[]
    for root in roots:
        progress('扫描 '+Path(root).name,total)
        if not Path(root).is_dir() or link(Path(root)):
            with connect() as c:
                c.execute('update roots set online=0 where path=?',(root,))
                c.execute('update videos set online=0 where root=?',(root,))
            continue
        seen=set()
        rows=[]
        for folder,dirs,names in os.walk(root,followlinks=False,onerror=lambda e:errors.append(str(e))):
            base=Path(folder)
            dirs[:]=[d for d in dirs if not link(base/d) and d not in ('$RECYCLE.BIN','System Volume Information')]
            side={n.casefold():base/n for n in names if n.lower().endswith('.funscript')}
            for name in names:
                if Path(name).suffix.lower() not in EXT:
                    continue
                video=base/name
                if link(video) or not video.is_file():
                    continue
                progress('索引视频与同名脚本',total)
                try:
                    row=describe(video,root,old.get(str(video)),side)
                    seen.add(str(video))
                    total+=1
                    if row:
                        rows.append(row)
                except OSError as e:
                    errors.append(str(e))
        progress('更新本地索引',total)
        with connect() as c:
            c.execute('update roots set online=? where path=?',(int(Path(root).is_dir()),root))
            c.executemany('update videos set online=0 where path=? and root=?',
                          [(p,root) for p,r in old.items() if r['root']==root and p not in seen])
            put(c,rows)
    return dict(message=f'已扫描 {total} 部 · {len(errors)} 项不可读',errors=errors[:10])


def touch(path):
    file=Path(path).resolve(strict=True)
    if not file.is_file() or file.suffix.lower() not in EXT:
        raise ValueError('不支持的媒体文件')
    with connect() as c:
        root=next((r[0] for r in c.execute('select path from roots') if inside(file,r[0])),None)
        old=c.execute('select * from videos where path=?',(str(file),)).fetchone()
        row=describe(file,root,old)
        if row:
            put(c,[row])
        return dict(c.execute('select id,source,position,finished,score from videos where path=?',(str(file),)).fetchone())


def catalog(dataset):
    with connect() as c:
        roots=[dict(x) for x in c.execute('select * from roots order by rowid')]
        rows=[dict(x) for x in c.execute('select * from videos order by added desc')]
    lib.ensure_dataset(dataset)
    with lib.connect() as c:
        return dict(roots=roots,items=enrich(rows,c,dataset))


def enrich(rows, c, dataset):
    """Join two separate catalogs, also usable with a read-only connection."""
    rated={}
    examples=set()
    if c is not None:
        for r in c.execute('select data from script_ratings where dataset=? order by created',(dataset,)):
            event=json.loads(r[0])
            if event['scope']=='all' and 'source' in event:
                rated[event['source']]=event
        examples={json.loads(r[0])['video_path'] for r in c.execute('select data from examples where dataset=?',(dataset,))}
    freq=Counter(x['hash'] for x in rows if x['online'] and x['hash'])
    for x in rows:
        for k in ('axes','tags','issues'):
            x[k]=json.loads(x[k])
        scores=[rated[key] for key in [x['source'],*json.loads(x.pop('prior'))] if key in rated]
        x['scriptScore']=max(scores,key=lambda e:e['created'])['score'] if scores else 0
        x['sample']=x['path'] in examples
        x['duplicate']=bool(x['online'] and freq[x['hash']]>1)
        x['name']=Path(x['path']).name
        x.pop('signature')
    return rows


def selected(ids, check=True):
    if not isinstance(ids,list) or not ids or len(ids)>2000 or len(set(ids))!=len(ids):
        raise ValueError('请选择 1–2000 部视频')
    with connect() as c:
        items=[c.execute('select * from videos where id=?',(i,)).fetchone() for i in ids]
    if not all(items):
        raise ValueError('媒体记录已改变，请刷新')
    if check:
        for x in items:
            f=Path(x['path'])
            if not x['online'] or not f.is_file() or link(f) or f.resolve()!=f:
                raise ValueError('文件离线或路径已改变：'+f.name)
            st=f.stat()
            if str(st.st_mtime_ns)!=x['stamp'] or st.st_size!=x['size']:
                raise ValueError('源文件已变动，请重新扫描：'+f.name)
    return items


def update(p):
    rows=selected(p['ids'],False)
    key=p['field']
    value=p.get('value')
    if key in ('hidden','favorite','queue'):
        value=int(bool(value))
    elif key=='score':
        if type(value)!=int or not 0<=value<=5:
            raise ValueError('星级需为 0–5')
    elif key=='note':
        if not isinstance(value,str) or len(value)>500:
            raise ValueError('备注限 500 字')
    elif key in ('tags','append'):
        if not isinstance(value,list) or any(not isinstance(t,str) or len(t)>40 for t in value):
            raise ValueError('标签每项限 40 字')
    else:
        raise ValueError('未知媒体字段')
    with connect() as c:
        c.execute('begin immediate')
        order=c.execute('select coalesce(max(queue),0) from videos').fetchone()[0]
        for i,row in enumerate(rows):
            if key in ('tags','append'):
                old=json.loads(row['tags']) if key=='append' else []
                tags=list(dict.fromkeys(t.strip() for t in old+value if t.strip()))
                if len(tags)>50:
                    raise ValueError('每部最多 50 个标签')
                c.execute('update videos set tags=? where id=?',(lib.dump(tags),row['id']))
            elif key=='queue' and value:
                c.execute('update videos set queue=? where id=? and queue=0',(order+i+1,row['id']))
            else:
                c.execute(f'update videos set {key}=? where id=?',(value,row['id']))
    return dict(message=f'已更新 {len(rows)} 部')


def cover(file,ffmpeg,item=None):
    file=Path(file)
    st=file.stat()
    if file.suffix.lower() not in EXT or link(file) or not file.is_file():
        raise ValueError('无法读取缩略图')
    key=digest([str(file),st.st_size,st.st_mtime_ns])
    folder=lib.base_dir()/'covers'
    folder.mkdir(exist_ok=True,parents=True)
    dest=folder/(key+'.jpg')
    meta={k:item[k] for k in ('duration','width','height','fps')} if item else {}
    with _covers:
        if not dest.is_file() or not meta.get('width'):
            for offset in ['1','0']:
                result=subprocess.run([ffmpeg,'-hide_banner','-nostdin','-protocol_whitelist','file,pipe',
                    '-threads','2','-ss',offset,'-i',str(file),'-map','0:v:0','-an','-frames:v','1',
                    '-vf','scale=400:250:force_original_aspect_ratio=decrease','-threads','1',
                    '-q:v','5','-c:v','mjpeg','-f','image2pipe','pipe:1'],
                    capture_output=True,timeout=15,creationflags=0x08000000 if os.name=='nt' else 0)
                if result.stdout.startswith(b'\xff\xd8'):
                    break
            if not result.stdout.startswith(b'\xff\xd8'):
                raise ValueError('未提取到封面')
            info=result.stderr.decode('utf8','replace').split('Output #')[0]
            d=re.search(r'Duration: (\d+):(\d+):([\d.]+)',info)
            dims=re.search(r'Video: .*?\b(\d{2,})x(\d{2,})\b',info)
            fps=re.search(r'([\d.]+) fps',info)
            meta=dict(duration=int((int(d[1])*3600+int(d[2])*60+float(d[3]))*1000) if d else 0,
                      width=int(dims[1]) if dims else 0,height=int(dims[2]) if dims else 0,
                      fps=float(fps[1]) if fps else 0)
            temp=folder/(uuid4().hex+'.tmp')
            temp.write_bytes(result.stdout)
            os.replace(temp,dest)
            if item:
                with connect() as c:
                    c.execute('update videos set width=?,height=?,fps=?,duration=max(duration,?) where id=? and source=?',
                              (meta['width'],meta['height'],meta['fps'],meta['duration'],item['id'],key))
        return dict(meta,thumb='data:image/jpeg;base64,'+base64.b64encode(dest.read_bytes()).decode())


def check_duplicates():
    with connect() as c:
        rows=c.execute('select * from videos where online=1').fetchall()
    sizes=Counter(r['size'] for r in rows)
    hashes=Counter()
    for i,r in enumerate(rows):
        if sizes[r['size']]<2:
            continue
        progress('按完整内容查重：'+Path(r['path']).name,i)
        h=r['hash']
        if not h:
            hasher=sha256()
            selected([r['id']])
            with open(r['path'],'rb') as f:
                while chunk:=f.read(2**20):
                    if _cancel.is_set():
                        raise ValueError('已停止查重')
                    hasher.update(chunk)
            selected([r['id']])
            h=hasher.hexdigest()
            with connect() as c:
                c.execute('update videos set hash=? where id=? and source=?',(h,r['id'],r['source']))
        hashes[h]+=1
    return dict(message='按 SHA-256 确认重复 '+str(sum(n for n in hashes.values() if n>1))+' 部')


def batch(op, ids, dataset, ffmpeg):
    items=selected(ids)
    if op=='sample':
        from learning.training_dataset import load_dataset,save_dataset,merge_example,checked_example
        ds=load_dataset(dataset)
    failed=[]
    done=0
    for i,item in enumerate(items):
        video=Path(item['path'])
        progress('处理 '+video.name,i)
        try:
            if op=='sample':
                pairs=script_info(video)
                if not pairs:
                    raise ValueError('没有同名脚本')
                for axis,(path,_,_) in pairs.items():
                    ex=checked_example(str(video),path,progress=lambda *_:progress('校验样本 '+video.name,i))
                    ex['axis']=axis
                    if ex['status']!='ready':
                        raise ValueError(ex['error'])
                    merge_example(ds['examples'],ex)
                    done+=1
            elif op=='metadata':
                cover(video,ffmpeg,item)
                done+=1
            else:
                with connect() as c:
                    put(c,[describe(video,item['root'],item,force=True)])
                done+=1
        except (ValueError,OSError,subprocess.TimeoutExpired) as exc:
            failed.append(video.name+'：'+str(exc))
    progress('提交',len(items))
    if op=='sample' and done:
        save_dataset(ds)
    return dict(message=f'已处理 {done} 份 · 异常 {len(failed)} 项',errors=failed[:20])


def request(p,ffmpeg):
    global _status
    op=p['action']
    ds=dataset_name(p.get('datasetName','default'))
    if op=='list':
        return catalog(ds)
    if op=='status':
        return _status
    if op=='cancel':
        _cancel.set()
        return {}
    if op=='touch':
        return touch(p['path'])
    if op=='cover':
        if p.get('id'):
            row=selected([p['id']])[0]
            return cover(row['path'],ffmpeg,row)
        return cover(p['path'],ffmpeg)
    if op=='selected':
        return [dict(x,files=script_info(Path(x['path']))) for x in selected(p['ids'])]
    if op=='update':
        return update(p)
    if op=='play':
        ms=max(0,int(p['ms']))
        duration=max(0,int(p['duration']))
        ended=bool(p.get('ended'))
        with connect() as c:
            c.execute("""UPDATE videos SET position=?,duration=?,last=?,plays=plays+?,finished=?
                      WHERE id=? AND source=? AND last<=?""",
                      (0 if ended else min(ms,duration),duration,p['at'],int(bool(p.get('start'))),
                       int(ended),p['id'],p['source'],p['at']))
        return {}
    if op=='relocate':
        # Internal receipt after Electron has completed a user-confirmed move.
        with connect() as c:
            old=c.execute('select * from videos where id=?',(p['id'],)).fetchone()
            if not old:
                raise ValueError('找不到原记录')
            if not p.get('dest'):
                c.execute('update videos set online=0,hidden=1 where id=?',(old['id'],))
            else:
                dest=Path(p['dest']).resolve(strict=True)
                root=next((r[0] for r in c.execute('select path from roots') if inside(dest,r[0])),None)
                st=dest.stat()
                if st.st_size!=old['size'] or str(st.st_mtime_ns)!=old['stamp']:
                    raise ValueError('移动后文件标识不一致')
                prior=json.loads(old['prior'])+[old['source']]
                key=digest([str(dest),st.st_size,st.st_mtime_ns])
                c.execute('update videos set path=?,root=?,source=?,prior=?,signature=NULL where id=?',
                          (str(dest),root,key,lib.dump(prior),old['id']))
        return {}
    if not _work.acquire(False):
        raise ValueError('媒体库正在处理任务')
    try:
        _cancel.clear()
        progress('开始')
        if op=='add':
            root=Path(p['root']).resolve(strict=True)
            if not root.is_dir():
                raise ValueError('请选择目录')
            with connect() as c:
                for r in c.execute('select path from roots'):
                    if inside(root,r[0]) or inside(r[0],root):
                        raise ValueError('已有相同或嵌套的目录')
                c.execute('insert into roots(path) values(?)',(str(root),))
        if op=='removeRoot':
            with connect() as c:
                c.execute('delete from roots where path=?',(p['root'],))
                c.execute('update videos set root=NULL,hidden=case when hidden=0 then 2 else hidden end where root=?',(p['root'],))
            return dict(message='已移除目录并隐藏记录，未改动原文件')
        if op in ('add','scan'):
            return scan()
        if op=='duplicates':
            return check_duplicates()
        if op in ('audit','metadata','sample'):
            return batch(op,p['ids'],ds,ffmpeg)
        raise ValueError('未知媒体任务')
    finally:
        _status={'busy':False}
        _work.release()
