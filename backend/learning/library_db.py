"""SQLite catalog. JSON artifacts remain inspectable; SQLite owns catalog revisions.

Short-lived connections, WAL, optimistic revisions and IMMEDIATE transactions keep
UI edits from being overwritten by a long-running training job. Never writes media.
"""
from __future__ import annotations
import hashlib
import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4
from .data_contract import dataset_name, infer_axis, AXES


def base_dir():
    return Path(os.environ.get('FUNSCRIPT_STUDIO_DATA_DIR') or Path(__file__).resolve().parents[2] / 'data')


@contextmanager
def connect():
    base_dir().mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(base_dir() / 'learning.sqlite3', timeout=30)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys=ON')
    db.execute('PRAGMA busy_timeout=30000')
    try:
        yield db
        db.commit()
    except BaseException:
        db.rollback()
        raise
    finally:
        db.close()


def initialize():
    with connect() as db:
        db.execute('PRAGMA journal_mode=WAL')
        version = db.execute('PRAGMA user_version').fetchone()[0]
        if version not in (0, 1):
            raise ValueError('数据库来自更新版本，请勿用旧软件打开')
        db.executescript('''
        CREATE TABLE IF NOT EXISTS datasets(name TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS script_ratings(dataset TEXT NOT NULL REFERENCES datasets(name),
            id TEXT NOT NULL, created REAL NOT NULL, data TEXT NOT NULL, PRIMARY KEY(dataset,id));
        CREATE INDEX IF NOT EXISTS rating_date ON script_ratings(dataset,created DESC);
        CREATE TABLE IF NOT EXISTS style_events(dataset TEXT NOT NULL REFERENCES datasets(name),
            id TEXT NOT NULL, created REAL NOT NULL, data TEXT NOT NULL, PRIMARY KEY(dataset,id));
        CREATE TABLE IF NOT EXISTS examples(dataset TEXT NOT NULL REFERENCES datasets(name), id TEXT NOT NULL,
          video_hash TEXT NOT NULL DEFAULT '', script_hash TEXT NOT NULL DEFAULT '', axis TEXT NOT NULL, data TEXT NOT NULL,
          PRIMARY KEY(dataset,id));
        CREATE INDEX IF NOT EXISTS examples_video ON examples(video_hash);
        CREATE TABLE IF NOT EXISTS files(path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL, sha256 TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS splits(video_hash TEXT PRIMARY KEY, split TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS models(dataset TEXT PRIMARY KEY REFERENCES datasets(name), run TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, kind TEXT NOT NULL, dataset TEXT NOT NULL, payload TEXT NOT NULL,
          status TEXT NOT NULL, progress REAL NOT NULL DEFAULT 0, message TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
          result TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0, created REAL NOT NULL, updated REAL NOT NULL);
        PRAGMA user_version=1;
        ''')


def dump(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def ensure_dataset(name):
    name = dataset_name(name)
    initialize()
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        if db.execute('SELECT 1 FROM datasets WHERE name=?', (name,)).fetchone():
            return
        if any(r[0].casefold()==name.casefold() for r in db.execute('SELECT name FROM datasets')):
            raise ValueError('已有仅大小写不同的样本库名称，请选择现有库或使用其他名称')
        # One-time, non-destructive migration of the previous JSON catalog.
        old = base_dir() / 'training_datasets' / name / 'dataset.json'
        data = json.loads(old.read_text(encoding='utf-8')) if old.is_file() else {'examples': []}
        db.execute('INSERT INTO datasets VALUES(?,0,?)', (name,time.time()))
        for ex in data.get('examples', []):
            ex = dict(ex)
            ex.setdefault('id', 'example_' + uuid4().hex)
            ex.setdefault('axis', infer_axis(ex.get('funscript_path','')))
            ex.setdefault('status', 'pending')
            ex.setdefault('split', 'train')
            insert_example(db, name, ex)
        manifest = old.parent / 'current_training.json'
        if manifest.is_file():
            m = json.loads(manifest.read_text(encoding='utf-8'))
            if valid_manifest(m):
                db.execute('INSERT INTO models VALUES(?,?,?,?)', (name,m['run'],-1,dump(m)))


def valid_manifest(m):
    run = str(m.get('run',''))
    return m.get('label_version') == '2.0' and len(run)==32 and all(c in '0123456789abcdef' for c in run) and all(a in AXES for a in m.get('axes',[]))


def insert_example(db, name, ex):
    if ex.get('axis') not in AXES:
        raise ValueError('未知轴')
    db.execute('INSERT INTO examples VALUES(?,?,?,?,?,?)',
               (name,ex['id'],ex.get('video_hash',''),ex.get('script_hash',''),ex['axis'],dump(ex)))


def load(name):
    name=dataset_name(name)
    ensure_dataset(name)
    with connect() as db:
        db.execute('BEGIN')
        revision = db.execute('SELECT revision FROM datasets WHERE name=?',(name,)).fetchone()[0]
        examples = [json.loads(r['data']) for r in db.execute('SELECT data FROM examples WHERE dataset=? ORDER BY rowid',(name,))]
        return {'dataset_name':name,'version':'2.0','revision':revision,'examples':examples}


def save(data, *, task_id=None, model=None):
    name = dataset_name(data['dataset_name'])
    ensure_dataset(name)
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        revision = db.execute('SELECT revision FROM datasets WHERE name=?',(name,)).fetchone()[0]
        if data.get('revision', revision) != revision:
            raise ValueError('样本库已被其他操作修改；请刷新后重试。旧模型保持不变')
        if task_id:
            job = db.execute('SELECT status,cancel_requested FROM tasks WHERE id=?',(task_id,)).fetchone()
            if not job or job['status'] != 'running' or job['cancel_requested']:
                raise ValueError('任务已取消，未发布新模型')
        db.execute('DELETE FROM examples WHERE dataset=?',(name,))
        for ex in data.get('examples',[]):
            split=db.execute('SELECT split FROM splits WHERE video_hash=?',(ex.get('video_hash',''),)).fetchone()
            if split and split[0]!=ex.get('split','train'):
                if model:raise ValueError('训练期间视频用途分组已改变，请重新训练；旧模型不变')
                ex['split']=split[0]
            insert_example(db,name,ex)
        revision += 1
        db.execute('UPDATE datasets SET revision=? WHERE name=?',(revision,name))
        if model:
            db.execute('INSERT OR REPLACE INTO models VALUES(?,?,?,?)',(name,model['run'],revision,dump(model)))
        if task_id:
            db.execute("UPDATE tasks SET status='succeeded',progress=1,message='结果已原子保存',result=?,updated=? WHERE id=?",
                       (dump({'ok':True,'catalogCommitted':True,'axes':model.get('axes',[]) if model else []}),time.time(),task_id))
        data['revision'] = revision
    return str(base_dir() / 'learning.sqlite3')


def model_record(name):
    name=dataset_name(name)
    ensure_dataset(name)
    with connect() as db:
        row = db.execute('SELECT * FROM models WHERE dataset=?',(name,)).fetchone()
        return dict(row) | {'manifest':json.loads(row['data'])} if row else None


def fingerprint(path, progress=lambda *_: None, force=False):
    file = Path(path).resolve(strict=True)
    before = file.stat()
    key = str(file)
    with connect() as db:
        cached = db.execute('SELECT * FROM files WHERE path=?',(key,)).fetchone()
    if not force and cached and cached['size']==before.st_size and cached['mtime_ns']==before.st_mtime_ns:
        return cached['sha256']
    h = hashlib.sha256()
    read = 0
    with file.open('rb') as stream:
        while chunk := stream.read(1024*1024):
            h.update(chunk); read += len(chunk)
            progress(read / max(1,before.st_size), '校验文件内容：' + file.name)
    after=file.stat()
    if (before.st_size,before.st_mtime_ns)!=(after.st_size,after.st_mtime_ns):
        raise ValueError('文件正在被其他程序修改，请稍后重试：' + file.name)
    with connect() as db:
        db.execute('INSERT OR REPLACE INTO files VALUES(?,?,?,?)',(key,after.st_size,after.st_mtime_ns,h.hexdigest()))
    return h.hexdigest()


def split_for(video_hash):
    # Default is training. User explicitly reserves entire videos for validation.
    with connect() as db:
        row=db.execute('SELECT split FROM splits WHERE video_hash=?',(video_hash,)).fetchone()
        return row[0] if row else 'train'


def set_split(video_hash, split):
    if len(video_hash)!=64 or split not in ('train','validation'):
        raise ValueError('请先校验样本，再设置用途')
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        db.execute('INSERT OR REPLACE INTO splits VALUES(?,?)',(video_hash,split))
        names=set()
        for row in db.execute('SELECT dataset,id,data FROM examples WHERE video_hash=?',(video_hash,)).fetchall():
            ex=json.loads(row['data']);ex['split']=split
            db.execute('UPDATE examples SET data=? WHERE dataset=? AND id=?',(dump(ex),row['dataset'],row['id']))
            names.add(row['dataset'])
        for name in names: db.execute('UPDATE datasets SET revision=revision+1 WHERE name=?',(name,))


def catalog(name='default', offset=0, limit=50):
    name=dataset_name(name)
    data=load(name)
    # Discover old catalogs without rewriting their files.
    root=base_dir()/'training_datasets'
    if root.is_dir():
        for p in root.iterdir():
            if (p/'dataset.json').is_file():
                try: ensure_dataset(p.name)
                except (ValueError, OSError): pass
    with connect() as db:
        names=[r[0] for r in db.execute('SELECT name FROM datasets ORDER BY name')]
        tasks=[]
        for r in db.execute('SELECT * FROM tasks ORDER BY created DESC LIMIT 30'):
            task=dict(r); task.pop('payload'); task['result']=json.loads(task['result']) if task['result'] else None
            tasks.append(task)
    model=model_record(name)
    usable_axes=[]
    if model:
        folder=base_dir()/'training_datasets'/name/'runs'/model['run']
        usable_axes=[a for a in model['manifest'].get('axes',[]) if all((folder/a/f).is_file() for f in ['learned_profile.json','similarity_index.json'])]
    examples=data['examples']
    return {'ok':True,'datasets':names,'datasetName':name,'revision':data['revision'],
        'examples':examples[max(0,offset):max(0,offset)+min(100,max(1,limit))], 'total':len(examples),
        'counts':{s:sum(e.get('split','train')==s for e in examples) for s in ['train','validation']},
        'model':model,'usableAxes':usable_axes,'stale':bool(model and model['revision']!=data['revision']), 'tasks':tasks,
        'directory':str(base_dir()), 'database':str(base_dir()/'learning.sqlite3')}
