"""Explicit ratings. Never read by a generator, and never copied into the training set."""
from __future__ import annotations
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
from statistics import median
import time

from . import library_db as db
from .data_contract import AXES, dataset_name
from generation.script_audit import audit

TAGS = ('合拍','自然','幅度合适','层次好','偏早','偏晚','太强','太弱','太密','太稀','重复','漏动作','多轴不协调')
SCOPES = ('all','axis','clip')


def digest(value):
    return sha256(json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()).hexdigest()


def validate(item):
    if (not isinstance(item,dict) or item.get('scope') not in SCOPES
            or item.get('axis') not in (('all',) if item.get('scope')=='all' else AXES)
            or not re.fullmatch('[a-f0-9]{64}',str(item.get('id','')))
            or type(item.get('score')) is not int or not 1<=item['score']<=5
            or not isinstance(item.get('tags'),list) or not all(t in TAGS for t in item['tags'])
            or len(item['tags'])>len(TAGS) or not isinstance(item.get('note'),str) or len(item['note'])>240
            or not isinstance(item.get('title'),str) or len(item['title'])>160
            or type(item.get('start')) is not int or type(item.get('end')) is not int
            or not 0<=item['start']<item['end'] or type(item.get('created')) not in (int,float)):
        raise ValueError('评分记录不完整，或星级、标签、时间范围无效')
    reports=item.get('reports')
    if (not isinstance(reports,dict) or not reports or set(reports)-set(AXES)
            or item['axis']!='all' and set(reports)!={item['axis']}):
        raise ValueError('评分记录缺少正确的轨道摘要')
    for report in reports.values():
        if (not isinstance(report,dict) or type(report.get('span')) is not int
                or not 0<=report['span']<=100
                or report.get('medianMs') is not None and
                   (type(report['medianMs']) is not int or not 0<=report['medianMs']<=10**12)
                or report.get('beatAlignment') is not None and
                   (type(report['beatAlignment']) not in (int,float) or not 0<=report['beatAlignment']<=1)):
            raise ValueError('评分记录的复核指标不合法')
    return item


def inspect(payload):
    scope=payload['scope']
    duration=payload['duration']
    if scope not in SCOPES or type(duration) is not int or duration<1:
        raise ValueError('请先载入视频并选择范围')
    axis='all' if scope=='all' else payload['axis']
    if scope!='all' and axis not in AXES:
        raise ValueError('轴名无效')
    start,end=payload['clip'] if scope=='clip' else (0,duration)
    if type(start) is not int or type(end) is not int or not 0<=start<end<=duration:
        raise ValueError('请设置有效的评价区间')
    path=Path(payload['videoPath']).resolve(strict=True)
    if not path.is_file():
        raise ValueError('源视频不可用')
    stat=path.stat()
    source=digest([str(path),stat.st_size,stat.st_mtime_ns])
    tracks={}
    reports={}
    for key in AXES if axis=='all' else [axis]:
        script=payload['tracks'].get(key)
        if not script:
            continue
        rows=[(k['at'],k['pos'],k.get('easing') or 'linear') for k in script['actions']
              if scope!='clip' or start<=k['at']<end or k['at']==duration==end]
        if not rows:
            continue
        tracks[key]=[bool(script.get('inverted')),script.get('range',100),rows]
        reports[key]=audit([dict(at=t,pos=v) for t,v,_ in rows],end,payload.get('beats',[]),start=start)
    if not tracks:
        raise ValueError('当前范围没有可评价的节点')
    identity=digest([source,scope,axis,[start,end] if scope=='clip' else None,tracks])
    return dict(id=identity,scope=scope,axis=axis,start=start,end=end,source=source,
                title=path.stem[:160],reports=reports)


def summary(items):
    """Share only grouped numeric metrics and allowlisted tags, never free text."""
    rows=[]
    for scope in SCOPES:
        for score in range(1,6):
            group=[x for x in items if x['score']==score and x['scope']==scope]
            if not group:
                continue
            axes={}
            for axis in AXES:
                reports=[x['reports'][axis] for x in group if axis in x['reports']]
                if not reports:
                    continue
                stats={'tracks':len(reports)}
                for metric in ('span','medianMs','beatAlignment'):
                    vals=[r[metric] for r in reports if r.get(metric) is not None]
                    stats[metric]={'n':len(vals),'median':median(vals) if vals else None}
                axes[axis]=stats
            rows.append(dict(scope=scope,stars=score,count=len(group),axes=axes,
                             tags=dict(Counter(t for x in group for t in x['tags'] if t in TAGS))))
    return dict(format='studio-rating-summary-v1',groups=rows)


def overview(name, share=False):
    with db.connect() as conn:
        items=[json.loads(r[0]) for r in conn.execute(
            'SELECT data FROM script_ratings WHERE dataset=? ORDER BY created DESC',(name,))]
    if share:
        return summary(items)
    # Keep whole-script satisfaction separate from local troubleshooting.
    full=[x for x in items if x['scope']=='all']
    def frequent(rows):
        return Counter(t for x in rows for t in x['tags']).most_common(5)
    return dict(total=len(items),whole=len(full),mean=round(sum(x['score'] for x in full)/len(full),2) if full else None,
                liked=frequent(x for x in full if x['score']>=4),
                disliked=frequent(x for x in full if x['score']<=2),
                recent=[{k:v for k,v in x.items() if k not in ('source','reports')} for x in items[:30]])


def request(p):
    name=dataset_name(p.get('datasetName','default'))
    db.ensure_dataset(name)
    op=p['action']
    if op in ('list','summary'):
        return overview(name, share=op=='summary')
    if op=='remove':
        with db.connect() as conn:
            conn.execute('DELETE FROM script_ratings WHERE dataset=? AND id=?',(name,p['id']))
        return overview(name)
    if op not in ('inspect','rate','clear'):
        raise ValueError('未知评价操作')
    info=inspect(p)
    key=info['id']
    with db.connect() as conn:
        if op!='inspect':
            if key!=p.get('expectedId'):
                raise ValueError('视频或脚本已改变，请重新确认评价')
            if op=='clear':
                conn.execute('DELETE FROM script_ratings WHERE dataset=? AND id=?',(name,key))
            else:
                item=validate(dict(info,score=p.get('score'),tags=p.get('tags',[]),
                                   note=p.get('note',''),created=time.time()))
                item['tags']=list(dict.fromkeys(item['tags']))
                conn.execute('INSERT OR REPLACE INTO script_ratings VALUES(?,?,?,?)',
                             (name,key,item['created'],db.dump(item)))
        row=conn.execute('SELECT data FROM script_ratings WHERE dataset=? AND id=?',(name,key)).fetchone()
    return dict(id=key,reports=info['reports'],rating=json.loads(row[0]) if row else None)

