"""Personal choices are not training labels. Only explicit favorites may guide a new draft."""
from __future__ import annotations
from pathlib import Path
from statistics import median
from uuid import uuid4
import json
import time
import hashlib
import math
from . import library_db as db
from .data_contract import AXES, dataset_name
from .style_validation import evaluate, inputs, predict
from .perception_aligner import perception_features


def edits(before,after,duration):
    old={x['at']:x['pos'] for x in before}
    new={x['at']:x['pos'] for x in after}
    changes=[abs(old[t]-new[t]) for t in old.keys()&new.keys() if old[t]!=new[t]]
    count=len(changes)+len(old.keys()^new.keys())
    return {'added':len(new.keys()-old.keys()),'removed':len(old.keys()-new.keys()),'changed':len(changes),
            'meanChange':round(sum(changes)/max(1,len(changes)),2),'editsPerMinute':round(count*60000/max(1,duration),2)}


def summary(name,conn=None):
    if conn is None:
        with db.connect() as c:
            return summary(name,c)
    data=[json.loads(x[0]) for x in conn.execute('select data from style_events where dataset=? order by created desc',(name,))]
    return {'favorites':[e for e in data if e['kind']=='favorite'],'history':[e for e in data if e['kind']!='favorite'][:30]}


def record(name,p):
    kind=p['kind']
    axis=p['axis']
    start,end=int(p['start']),int(p['end'])
    if kind not in {'accept','reject','favorite','edit'} or axis not in AXES or not 0<=start<end:
        raise ValueError('选择有效的时段及轨道')
    def validated(actions):
        result=[]
        for row in actions:
            t,v=round(row['at']),round(row['pos'])
            if not 0<=v<=100 or t<0:
                raise ValueError('无效轨道点')
            if start<=t<end:
                result.append({'at':t,'pos':v})
        return result
    before,after=validated(p.get('before',[])),validated(p['after'])
    if kind=='favorite' and len(after)<2:
        raise ValueError('请至少收藏两个节点')
    span=[a['pos'] for a in after] or [50]
    video=Path(p['videoPath'])
    stamp=video.stat()
    # Preference log stores no paths, names, media or raw control sequences.
    identity=hashlib.sha256(f'{video.resolve()}:{stamp.st_size}:{stamp.st_mtime_ns}'.encode()).hexdigest()
    item={'id':uuid4().hex,'kind':kind,'axis':axis,'start':start,'end':end,'created':time.time(),
          'source':identity,'label':str(p.get('label',''))[:64],'span':max(span)-min(span),
          'density':len(after)*1000/(end-start)/3,
          'seconds':max(0,min(86400,round(p.get('seconds',0),1))),
          'blind':bool(p.get('blind')), 'alternatives':p.get('alternatives',[])[:3],
          'difference':edits(before,after,end-start) if kind=='edit' else None}
    with db.connect() as c:
        c.execute('insert into style_events values(?,?,?,?)',(name,item['id'],item['created'],db.dump(item)))


def request(p):
    name=dataset_name(p.get('datasetName','default'))
    db.ensure_dataset(name)
    action=p.get('action')
    if action=='record':
        record(name,p)
    elif action=='delete':
        with db.connect() as c:
            c.execute('delete from style_events where dataset=? and id=?',(name,p['id']))
    elif action=='evaluate':
        evaluate(name)
    elif action!='list':
        raise ValueError('未知风格操作')
    data=summary(name)
    path=db.base_dir()/'training_datasets'/name/'evaluation.json'
    if path.is_file():
        report=json.loads(path.read_text(encoding='utf-8'))
        model=db.model_record(name)
        if model and model['run']==report['run']:
            data['evaluation']=report
    return data


def apply_style(actions, perception, axis, name, ref, path):
    # Never copy template timestamps/axes, or create points in a quiet section.
    if not ref:
        return actions
    db.ensure_dataset(name)
    favorite=None
    if ref=='catalog':
        _,rows=inputs(name)
        own=db.fingerprint(path)
        denied={row['script'] for row in rows if row['group']==own}
        pool=[row for row in rows if row['axis']==axis and row['group']!=own and row['script'] not in denied]
        if not pool:
            raise ValueError('当前轨道没有其他来源的参考窗口')
    else:
        favorite=next((f for f in summary(name)['favorites'] if f['id']==ref and f['axis']==axis),None)
        if not favorite:
            raise ValueError('未找到该轴收藏')
    from bisect import bisect_left
    segments=perception['segments']
    times=[s['start'] for s in segments]
    out=[]
    for key in actions:
        t=key['at']
        index=t//2000
        if favorite:
            width,density=favorite['span'],favorite['density']
        elif not out or index!=previous:
            group=segments[bisect_left(times,index*2000):bisect_left(times,(index+1)*2000)]
            features=perception_features(perception,index*2000,(index+1)*2000,group)
            width,density=predict(pool,features)['preference']
        previous=index
        # Cap influence even when a reference is extreme. Do not amplify the resting position.
        gain=max(.72,min(1.24,1+(width-56)/112))
        gap=max(80,min(310,round(120/max(.25,density))))
        if out and t-out[-1]['at']<gap and key['pos']!=50 and key is not actions[-1]:
            continue
        out.append(dict(key,pos=max(0,min(100,round(50+(key['pos']-50)*gain)))))
    return out

