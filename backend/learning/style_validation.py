"""Leave one movie out, all axes together. Measures label prediction, not user preference."""
from __future__ import annotations
from collections import defaultdict
from statistics import mean, median
from math import isfinite
import json
from . import library_db as db
from .data_contract import atomic_json, dataset_name
from .similarity_index import FEATURE_KEYS, vectorize, cosine

MODES=('baseline','legacy','preference')
DEFAULTS=(56., .65)


def inputs(name):
    name=dataset_name(name)
    record=db.model_record(name)
    if not record or not db.valid_manifest(record['manifest']):
        raise ValueError('先恢复带训练结果的样本库，或完成一次训练')
    catalog=db.load(name)
    if record['revision'] not in (-1,catalog['revision']):
        raise ValueError('样本发生变化，请重新分析和训练后再验证')
    entries={e['id']:e for e in catalog['examples'] if e.get('split','train')=='train'}
    folder=db.base_dir()/'training_datasets'/name/'runs'/record['run']
    rows=[]
    seen=set()
    for axis in record['manifest']['axes']:
        file=folder/axis/'training_samples.json'
        if not file.is_file():
            raise ValueError('缺少可核对的训练窗口，需要在副本中重新分析样本')
        for row in json.loads(file.read_text(encoding='utf8')):
            ex=entries.get(row['example_id'])
            if not ex or ex['axis']!=axis or len(ex.get('video_hash',''))!=64 or not ex.get('script_hash'):
                raise ValueError('旧窗口与当前样本、分组或指纹不一致')
            if row.get('window_ms')!=2000:
                continue
            target=row['target']
            if any(target.get(k) is None for k in ('amplitude_max','amplitude_min','density')):
                continue
            unique=(axis,ex['video_hash'],ex['script_hash'],row['start'])
            if unique in seen:
                continue
            seen.add(unique)
            rows.append({'group':ex['video_hash'],'script':ex['script_hash'],'axis':axis,
                         'y':(target['amplitude_max']-target['amplitude_min'],target['density']),
                         'x':row['features'],'v':vectorize(row['features']),'version':row.get('extractor_version')})
    return record['run'],rows


def predict(pool,features):
    # The legacy comparator is the old cosine nearest neighbour, not the entire renderer.
    vector=vectorize(features)
    old=max(pool,key=lambda x:cosine(vector,x['v']))['y']
    by_group={}
    for example in pool:
        diffs=[min(1.,abs(features[k]-example['x'][k])) for k in FEATURE_KEYS
               if features.get(k) is not None and example['x'].get(k) is not None]
        if not diffs:
            continue
        distance=sum(diffs)/len(diffs)
        group=example['group']
        if group not in by_group or distance<by_group[group][0]:
            by_group[group]=(distance,example['y'])
    matched=sorted(by_group.values())[:4]
    # One vote per source. Shrink sparse predictions to the same default.
    weight=min(.8,len(matched)*.22)
    personal=tuple(d+(median(y[k] for _,y in matched)-d)*weight for k,d in enumerate(DEFAULTS)) if matched else DEFAULTS
    return dict(baseline=DEFAULTS,legacy=old,preference=personal)


def evaluate_rows(rows):
    groups=sorted(set(r['group'] for r in rows))
    if len(groups)<2:
        raise ValueError('需要至少两部不同视频')
    if len({r['version'] for r in rows})!=1:
        raise ValueError('不能混用不同版本感知特征')
    folds=[]
    for num,group in enumerate(groups):
        held=[r for r in rows if r['group']==group]
        blocked={r['script'] for r in held}
        training=defaultdict(list)
        for row in rows:
            if row['group']!=group and row['script'] not in blocked:
                training[row['axis']].append(row)
        errors=defaultdict(list)
        for row in held:
            pool=training[row['axis']]
            if not pool:
                continue
            for model,(span,density) in predict(pool,row['x']).items():
                errors[model].append(.5*abs(span-row['y'][0])/100+.5*min(1,abs(density-row['y'][1])/2))
        if not errors:
            raise ValueError('同源排除后没有可比窗口，暂不能评价')
        folds.append({'movie':num+1,'held':len(held),'tested':len(errors['baseline']),
                      'excluded_duplicates':sum(r['group']!=group and r['script'] in blocked for r in rows),
                      'loss':{k:round(mean(v),5) for k,v in errors.items()}})
    scores={k:round(mean(fold['loss'][k] for fold in folds),5) for k in MODES}
    return {'scope':'window_proxy_only','windowMs':2000,'folds':folds,'loss':scores,'extractor':rows[0]['version'],
            'better':scores['preference']<min(scores['baseline'],scores['legacy']),'automatic':False}


def evaluate(name):
    run,rows=inputs(name)
    report=evaluate_rows(rows)
    report['run']=run
    atomic_json(db.base_dir()/'training_datasets'/dataset_name(name)/'evaluation.json',report)
    return report

