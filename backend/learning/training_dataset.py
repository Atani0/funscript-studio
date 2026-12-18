from __future__ import annotations
from pathlib import Path
from uuid import uuid4
from .data_contract import dataset_name, infer_axis, AXES
from . import library_db as db
from .script_feature_extractor import load_actions


def data_root(): return db.base_dir() / 'training_datasets'
def dataset_dir(name): return data_root() / dataset_name(name)
def load_dataset(name): return db.load(name)
def save_dataset(data): return db.save(data)


def checked_example(video, script, perception='', tags=None, progress=lambda *_:None, force=False):
    ex={'id':'example_'+uuid4().hex, 'video_path':str(Path(video).resolve()),
        'funscript_path':str(Path(script).resolve()), 'axis':infer_axis(script),
        'perception_path':perception,'tags':tags or [],'split':'train','status':'ready','error':''}
    try:
        ex['video_hash']=db.fingerprint(video,progress,force)
        ex['script_hash']=db.fingerprint(script,progress,force)
        if len(load_actions(script,strict=True))<2: raise ValueError('有效节点少于 2 个')
        ex['split']=db.split_for(ex['video_hash'])
    except (OSError,ValueError) as error:
        ex['status']='error';ex['error']=str(error)
    return ex


def merge_example(examples, ex):
    for index,old in enumerate(examples):
        same_path=all(str(old.get(k,'')).casefold()==ex[k].casefold() for k in ['video_path','funscript_path'])
        same_content=ex.get('video_hash') and ex.get('script_hash') and all(old.get(k)==ex.get(k) for k in ['video_hash','script_hash','axis'])
        if same_path or same_content:
            ex['id']=old['id']
            if same_content: ex['perception_path']=old.get('perception_path','')
            examples[index]=ex
            return
    examples.append(ex)


def add_example(name, video_path, funscript_path, perception_path='', tags=None):
    if not Path(video_path).is_file() or not Path(funscript_path).is_file(): raise ValueError('视频或脚本文件不存在')
    dataset=load_dataset(name)
    merge_example(dataset['examples'], checked_example(video_path,funscript_path,perception_path,tags))
    save_dataset(dataset)
    return dataset


def remove_example(name, example_id):
    dataset=load_dataset(name)
    dataset['examples']=[ex for ex in dataset['examples'] if ex['id']!=example_id]
    save_dataset(dataset)
    return dataset


def scan_directory(name, directory, progress=lambda *_:None, task_id=None):
    dataset=load_dataset(name)
    folder=Path(directory)
    if not folder.is_dir(): raise ValueError('样本目录不存在')
    count=0
    for video in folder.rglob('*'):
        if not video.is_file() or video.suffix.lower() not in {'.mp4','.mkv','.webm','.mov','.avi','.m4v','.flv','.ts','.m2ts','.wmv'}: continue
        progress(0, f'正在扫描：{video.name}（已配对 {count} 项）')
        siblings={p.name.casefold():p for p in video.parent.iterdir() if p.is_file()}
        for axis in AXES:
            script=siblings.get((video.stem+('' if axis=='stroke' else '.'+axis)+'.funscript').casefold())
            if script:
                ex=checked_example(str(video),str(script),progress=progress)
                merge_example(dataset['examples'],ex);count+=1
    db.save(dataset,task_id=task_id)
    return {'ok':True,'examples':dataset['examples'],'matched':count,
            'errors':sum(e.get('status')=='error' for e in dataset['examples'])}


def validate_dataset(name, progress=lambda *_:None, task_id=None):
    dataset=load_dataset(name);old=dataset['examples'];checked=[]
    checked_videos=set()
    for i,ex in enumerate(old):
        progress(i/max(1,len(old)),f'校验样本 {i+1}/{len(old)}')
        # One full video hash per validation job, even for six-axis samples.
        if ex['video_path'] not in checked_videos:
            try: db.fingerprint(ex['video_path'],lambda p,msg:progress((i+p)/max(1,len(old)),msg),force=True)
            except (OSError,ValueError): pass
            checked_videos.add(ex['video_path'])
        item=checked_example(ex['video_path'],ex['funscript_path'],ex.get('perception_path',''),ex.get('tags'),
            lambda p,msg:progress((i+p)/max(1,len(old)),msg))
        try: item['script_hash']=db.fingerprint(ex['funscript_path'],force=True)
        except (OSError,ValueError) as error: item.update(status='error',error=str(error))
        item['id']=ex['id'];merge_example(checked,item)
    dataset['examples']=checked
    db.save(dataset,task_id=task_id)
    return {'ok':True,'examples':len(checked),'errors':sum(e['status']=='error' for e in checked)}
