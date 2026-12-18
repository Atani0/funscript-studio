"""Checksummed portable catalog backup; no video/script media or executable files.
Restore always creates a new dataset, never overwrites existing user work.
"""
from __future__ import annotations
import hashlib
import json
import os
import time
import tempfile
import zipfile
from pathlib import Path
from uuid import uuid4
from . import library_db as db
from .data_contract import dataset_name, AXES


def backup(name, output, progress=lambda *_:None, *, include_perceptions=True):
    db.ensure_dataset(name)
    with db.connect() as conn:
        conn.execute('BEGIN')
        ratings=[json.loads(r[0]) for r in conn.execute('select data from script_ratings where dataset=?',(name,))]
        choices=[json.loads(r[0]) for r in conn.execute('select data from style_events where dataset=?',(name,))]
        revision=conn.execute('SELECT revision FROM datasets WHERE name=?',(name,)).fetchone()[0]
        examples=[json.loads(r[0]) for r in conn.execute('SELECT data FROM examples WHERE dataset=?',(name,))]
        row=conn.execute('SELECT * FROM models WHERE dataset=?',(name,)).fetchone()
        model=dict(row) if row else None
    source=db.base_dir()/'training_datasets'/name
    refs=[]
    for ex in examples:
        p=ex.get('perception_path','')
        if include_perceptions and p and Path(p).is_file() and not any(r['source']==p for r in refs):
            refs.append({'source':p,'kind':'perception'})
    if model:
        manifest=json.loads(model['data'])
        for axis in manifest['axes']:
            for file in ['learned_profile.json','similarity_index.json','fit_report.json','training_samples.json']:
                relative=f"runs/{manifest['run']}/{axis}/{file}"
                p=source/relative
                if p.is_file(): refs.append({'source':str(p),'kind':'model','relative':relative})
    output=Path(output).resolve()
    if output.suffix.lower()!='.zip': raise ValueError('备份文件必须使用 .zip 扩展名')
    if output.exists(): raise ValueError('备份文件已存在，请使用新的文件名（不会覆盖已有文件）')
    output.parent.mkdir(parents=True,exist_ok=True)
    temp=output.with_name(output.name+'.'+uuid4().hex+'.tmp')
    header={'format':'funscript-library','version':1,'created':time.time(),'dataset':
        {'dataset_name':name,'revision':revision,'examples':examples},'model':model,'choices':choices,'ratings':ratings,'artifacts':[]}
    if len(refs)>19999 or any(Path(r['source']).stat().st_size>256*1024**2 for r in refs) or sum(Path(r['source']).stat().st_size for r in refs)>1900*1024**2:
        raise ValueError('当前备份超出单包安全上限，请拆分样本库；现有数据未修改')
    try:
        with zipfile.ZipFile(temp,'w',compression=zipfile.ZIP_DEFLATED) as z:
            for i,ref in enumerate(refs):
                progress(i/max(1,len(refs)),f'备份衍生数据 {i+1}/{len(refs)}')
                data=Path(ref['source']).read_bytes()
                key=f'artifacts/{i}.json'
                z.writestr(key,data)
                header['artifacts'].append(ref|{'entry':key,'sha256':hashlib.sha256(data).hexdigest()})
            z.writestr('manifest.json',db.dump(header))
        os.replace(temp,output)
    finally:
        if temp.exists():temp.unlink()
    return {'ok':True,'file':str(output),'examples':len(examples),'includesMedia':False}


def restore(file, progress=lambda *_:None, task_id=None):
    db.initialize()
    if Path(file).suffix.lower()=='.json':
        return restore_legacy(file,progress,task_id)
    with zipfile.ZipFile(file) as z:
        infos=z.infolist()
        if len(infos)>20000 or sum(i.file_size for i in infos)>2*1024**3 or any(i.file_size>256*1024**2 for i in infos):
            raise ValueError('备份过大，拒绝展开')
        if len({i.filename for i in infos})!=len(infos): raise ValueError('备份存在重复条目')
        if z.getinfo('manifest.json').file_size>32*1024**2: raise ValueError('备份目录过大')
        header=json.loads(z.read('manifest.json'))
        if header.get('format')!='funscript-library' or header.get('version')!=1: raise ValueError('备份格式不兼容')
        dataset=header['dataset']; original=dataset_name(dataset['dataset_name'])
        name=dataset_name(original[:45]+'_恢复_'+time.strftime('%Y%m%d_%H%M%S')+'_'+uuid4().hex[:4])
        root=db.base_dir()/'training_datasets'/name
        if root.exists(): raise ValueError('恢复目录已存在，请重试')
        # Staged files cannot become an active model until the final catalog transaction.
        artifacts={}; model=header.get('model')
        if model and not db.valid_manifest(json.loads(model['data'])): raise ValueError('模型清单不合法')
        for i,ref in enumerate(header.get('artifacts',[])):
            progress(i/max(1,len(header['artifacts'])),f'验证并恢复衍生文件 {i+1}/{len(header["artifacts"])}')
            entry=ref['entry']
            if entry != f'artifacts/{i}.json': raise ValueError('非法备份条目')
            data=z.read(entry)
            if hashlib.sha256(data).hexdigest()!=ref['sha256']: raise ValueError('备份校验失败：'+entry)
            parsed=json.loads(data)
            if ref['kind']=='model':
                parts=str(ref['relative']).split('/')
                m=json.loads(model['data']) if model else {}
                if len(parts)!=4 or parts[0]!='runs' or parts[1]!=m.get('run') or parts[2] not in AXES or parts[3] not in ['learned_profile.json','similarity_index.json','fit_report.json','training_samples.json']:
                    raise ValueError('模型文件路径不合法')
                if parts[3] in ('learned_profile.json','similarity_index.json') and (parsed.get('label_version')!='2.0' or parsed.get('axis')!=parts[2]):
                    raise ValueError('模型标签或轴不匹配')
                target=root.joinpath(*parts)
            elif ref['kind']=='perception': target=root/'perceptions'/f'restored_{i}.json'
            else: raise ValueError('未知备份内容')
            target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(data)
            artifacts[ref['source']]=str(target)
        examples=dataset['examples']
        for ex in examples:
            ex['perception_path']=artifacts.get(ex.get('perception_path',''),'')
            ex['status']='pending';ex['error']='恢复后请重新校验原视频和脚本路径'
        if model:
            m=json.loads(model['data'])
            for axis in m['axes']:
                for file_name in ['learned_profile.json','similarity_index.json']:
                    if not (root/'runs'/m['run']/axis/file_name).is_file(): raise ValueError('模型备份不完整')
        with db.connect() as conn:
            conn.execute('BEGIN IMMEDIATE')
            if task_id:
                job=conn.execute('SELECT cancel_requested,status FROM tasks WHERE id=?',(task_id,)).fetchone()
                if not job or job['cancel_requested'] or job['status']!='running': raise ValueError('已取消恢复')
            conn.execute('INSERT INTO datasets VALUES(?,?,?)',(name,0,time.time()))
            from .ratings import validate
            for rating in header.get('ratings',[]):
                validate(rating)
                conn.execute('insert into script_ratings values(?,?,?,?)',(name,rating['id'],rating['created'],db.dump(rating)))
            for item in header.get('choices',[]):
                if item['kind'] not in ('accept','reject','edit','favorite') or item['axis'] not in AXES:
                    raise ValueError('风格记录无效')
                conn.execute('insert into style_events values(?,?,?,?)',(name,item['id'],float(item['created']),db.dump(item)))
            for ex in examples:
                vh=ex.get('video_hash','')
                if vh:
                    # Preserve global video-group splits, including other datasets.
                    split=conn.execute('SELECT split FROM splits WHERE video_hash=?',(vh,)).fetchone()
                    if split:ex['split']=split[0]
                    else:conn.execute('INSERT INTO splits VALUES(?,?)',(vh,ex.get('split','train')))
                db.insert_example(conn,name,ex)
            if model:
                # Mark restored models stale until the user checks local source paths.
                conn.execute('INSERT INTO models VALUES(?,?,?,?)',(name,model['run'],-1,model['data']))
            if task_id:
                conn.execute("UPDATE tasks SET status='succeeded',progress=1,result=?,message='恢复完成，原样本库未覆盖',updated=? WHERE id=?",
                    (db.dump({'ok':True,'datasetName':name}),time.time(),task_id))
    return {'ok':True,'datasetName':name,'examples':len(examples),'message':'恢复到新样本库；原始视频和脚本需另行保存'}


def restore_legacy(file,progress,task_id):
    """Convert previous fslearn v2 bundles, then use the same validated restore path."""
    if Path(file).stat().st_size>256*1024**2:raise ValueError('旧学习包过大')
    old=json.loads(Path(file).read_text(encoding='utf-8-sig'))
    if old.get('format')!='fslearn' or old.get('version')!=2:
        raise ValueError('仅支持标签已修正的 v2 旧学习包；更早版本请重新扫描原始样本')
    dataset=old.get('files',{}).get('dataset.json')
    if not isinstance(dataset,dict) or not isinstance(dataset.get('examples'),list):raise ValueError('旧学习包缺少样本清单')
    dataset['dataset_name']=dataset_name(old.get('datasetName') or dataset.get('dataset_name') or 'default')
    for ex in dataset['examples']:
        from .data_contract import infer_axis
        ex.setdefault('id','example_'+uuid4().hex);ex.setdefault('axis',infer_axis(ex.get('funscript_path','')))
    training=old.get('training',{});run=uuid4().hex
    manifest={'label_version':'2.0','run':run,'axes':list(training),'reports':{}}
    header={'format':'funscript-library','version':1,'dataset':dataset,'model':None,'artifacts':[]}
    with tempfile.TemporaryDirectory(prefix='fslearn-migrate-') as temp:
        archive=Path(temp)/'converted.zip'
        with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED) as z:
            for axis,artifacts in training.items():
                if axis not in AXES:raise ValueError('旧包轴名不合法')
                for name in ['learned_profile.json','similarity_index.json','fit_report.json']:
                    if name not in artifacts:raise ValueError('旧包模型文件不完整')
                    data=db.dump(artifacts[name]).encode('utf-8');i=len(header['artifacts'])
                    entry=f'artifacts/{i}.json';relative=f'runs/{run}/{axis}/{name}'
                    z.writestr(entry,data)
                    header['artifacts'].append({'source':relative,'relative':relative,'kind':'model','entry':entry,'sha256':hashlib.sha256(data).hexdigest()})
                manifest['reports'][axis]=artifacts['fit_report.json']
            if training:header['model']={'run':run,'revision':-1,'data':db.dump(manifest)}
            z.writestr('manifest.json',db.dump(header))
        return restore(str(archive),progress,task_id)
