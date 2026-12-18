from __future__ import annotations
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import pytest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from learning import library_db as db
from learning.training_dataset import scan_directory,load_dataset,save_dataset,validate_dataset
from learning.library_backup import backup,restore
from learning.task_service import enqueue,cancel,retry,claim,recover,worker_lock,TaskSupervisor
from learning.training_service import train_dataset,active_training_dir
from learning.data_contract import atomic_json
from learning_test import fake_perception


@pytest.fixture
def library(tmp_path,monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path/'数据'))
    media=tmp_path/'素材';media.mkdir()
    (media/'测试.mp4').write_bytes(b'first video')
    actions=[{'at':t,'pos':20 if t%1000 else 80} for t in range(0,4000,500)]
    for suffix in ['', '.pitch']:
        atomic_json(media/f'测试{suffix}.funscript',{'actions':actions})
    db.initialize()
    return media


def test_hash_dedupe_move_and_global_split(library,tmp_path):
    scan_directory('库一',str(library))
    data=load_dataset('库一'); assert len(data['examples'])==2
    vh=data['examples'][0]['video_hash']
    db.set_split(vh,'validation')
    moved=tmp_path/'搬家';shutil.copytree(library,moved)
    scan_directory('库一',str(moved))
    updated=load_dataset('库一')['examples']
    assert len(updated)==2 and all(str(moved) in e['video_path'] for e in updated)
    assert all(e['split']=='validation' for e in updated)
    scan_directory('库二',str(library))
    assert all(e['split']=='validation' for e in load_dataset('库二')['examples'])
    db.set_split(vh,'train')
    assert all(e['split']=='train' for e in load_dataset('库二')['examples'])


def test_revision_prevents_lost_update(library):
    scan_directory('库',str(library));a=load_dataset('库');b=load_dataset('库')
    a['examples'].pop();save_dataset(a)
    with pytest.raises(ValueError,match='修改'):save_dataset(b)
    assert len(load_dataset('库')['examples'])==1


def test_name_normalization_and_windows_case(library):
    db.ensure_dataset('École')
    assert load_dataset('E\u0301cole')['dataset_name']=='École'
    with pytest.raises(ValueError,match='大小写'):db.ensure_dataset('école')


def test_legacy_v2_bundle_restore(library,tmp_path):
    scan_directory('旧备份',str(library));data=load_dataset('旧备份')
    file=tmp_path/'v2.json'
    atomic_json(file,{'format':'fslearn','version':2,'datasetName':'旧备份','files':{'dataset.json':data},'training':{}})
    result=restore(str(file))
    assert len(load_dataset(result['datasetName'])['examples'])==2
    assert load_dataset('旧备份')==data


def test_concurrent_catalog_writes(library):
    scan_directory('并发',str(library));a=load_dataset('并发');b=load_dataset('并发')
    a['examples'][0]['tags']=['a'];b['examples'][0]['tags']=['b']
    def write(data):
        try:save_dataset(data);return True
        except ValueError:return False
    with ThreadPoolExecutor(2) as pool:result=list(pool.map(write,[a,b]))
    assert sorted(result)==[False,True]
    with db.connect() as c: assert c.execute('PRAGMA integrity_check').fetchone()[0]=='ok'


def test_bad_file_revalidate_and_old_json_migration(library):
    old=db.base_dir()/'training_datasets'/'旧库'/'dataset.json'
    atomic_json(old,{'examples':[{'id':'old','video_path':str(library/'测试.mp4'),'funscript_path':str(library/'测试.funscript')}]})
    before=old.read_bytes();data=load_dataset('旧库');assert data['examples'][0]['status']=='pending'
    validate_dataset('旧库');assert load_dataset('旧库')['examples'][0]['status']=='ready'
    assert old.read_bytes()==before
    (library/'测试.funscript').write_text('{broken',encoding='utf8')
    assert validate_dataset('旧库')['errors']==1
    assert load_dataset('旧库')['examples'][0]['status']=='error'


def test_backup_restore_integrity(library,tmp_path):
    scan_directory('原库',str(library));archive=tmp_path/'备份.zip'
    before=load_dataset('原库')
    backup('原库',str(archive));restored=restore(str(archive))
    assert restored['datasetName']!='原库'
    assert load_dataset('原库')==before
    assert len(load_dataset(restored['datasetName'])['examples'])==2
    with zipfile.ZipFile(archive) as z: assert not any(n.endswith(('.mp4','.funscript','.exe')) for n in z.namelist())
    with pytest.raises(ValueError,match='存在'):backup('原库',str(archive))
    # Archive members are never extracted using paths supplied by the archive.
    malformed=tmp_path/'恶意.zip'
    with zipfile.ZipFile(malformed,'w') as z:
        z.writestr('manifest.json',json.dumps({'format':'funscript-library','version':1,'dataset':before,'model':None,
            'artifacts':[{'entry':'../../escape.json','kind':'perception','source':'x','sha256':'0'*64}]}))
    with pytest.raises(ValueError):restore(str(malformed))
    assert not (tmp_path/'escape.json').exists()


def test_train_excludes_validation_and_model_restore(library,tmp_path,monkeypatch):
    import learning.training_service as service
    (library/'留出.mp4').write_bytes(b'held out video')
    shutil.copy(library/'测试.funscript',library/'留出.funscript')
    scan_directory('训练库',str(library));data=load_dataset('训练库')
    held=next(e for e in data['examples'] if '留出' in e['video_path'])
    db.set_split(held['video_hash'],'validation')
    called=[]
    def analyze(video,*a,**kw):
        called.append(video);p=fake_perception();path=Path(video);stat=path.stat()
        p['source_fingerprint']={'path':str(path.resolve()),'size':stat.st_size,'mtime_ns':stat.st_mtime_ns}
        p['perceptionPath']=str(tmp_path/'perception.json');atomic_json(p['perceptionPath'],p);return p
    monkeypatch.setattr(service,'analyze_perception',analyze)
    train_dataset('训练库','unused')
    assert len(called)==1 and '留出' not in called[0]
    old=active_training_dir('训练库');assert old
    archive=tmp_path/'含模型.zip';backup('训练库',str(archive));result=restore(str(archive))
    new=active_training_dir(result['datasetName']);assert new
    assert (new/'learned_profile.json').read_bytes()==(old/'learned_profile.json').read_bytes()
    # A canceled job cannot publish a catalog/model even if artifacts have been written.
    job=enqueue('train','训练库',{})['taskId'];claim();cancel(job)
    with pytest.raises(ValueError):service.train_dataset('训练库','unused',task_id=job)
    assert active_training_dir('训练库')==old


def test_durable_task_recovery(library):
    j=enqueue('scan','测试库',{'directory':str(library)})['taskId']
    assert claim()['id']==j
    with worker_lock():recover()
    assert db.catalog('测试库')['tasks'][0]['status']=='interrupted'
    r=retry(j)['taskId'];cancel(r)
    assert db.catalog('测试库')['tasks'][0]['status']=='canceled'


def wait_job(name,job,states,timeout=25):
    end=time.monotonic()+timeout
    while time.monotonic()<end:
        item=next(t for t in db.catalog(name)['tasks'] if t['id']==job)
        if item['status'] in states:return item
        time.sleep(.15)
    raise AssertionError('job timeout: '+str(item))


def test_real_worker_scan_backup_restore(library,tmp_path):
    manager=TaskSupervisor('unused')
    try:
        j=enqueue('scan','进程测试',{'directory':str(library)})['taskId']
        result=wait_job('进程测试',j,{'succeeded','failed'});assert result['status']=='succeeded',result
        assert len(load_dataset('进程测试')['examples'])==2
        j=enqueue('backup','进程测试',{'file':str(tmp_path/'worker.zip')})['taskId']
        assert wait_job('进程测试',j,{'succeeded','failed'})['status']=='succeeded'
        j=enqueue('restore','进程测试',{'file':str(tmp_path/'worker.zip')})['taskId']
        result=wait_job('进程测试',j,{'succeeded','failed'});assert result['status']=='succeeded',result
        assert len(load_dataset(result['result']['datasetName'])['examples'])==2
    finally:manager.close()


def test_real_cancel_and_parent_shutdown(library,tmp_path):
    ffmpeg=os.environ.get('FFMPEG_PATH')
    if not ffmpeg:pytest.skip('FFMPEG_PATH required')
    python=os.environ.get('TEST_WORKER_PYTHON')
    if not python:pytest.skip('set TEST_WORKER_PYTHON to a runtime with OpenCV for interruption integration')
    video=library/'长测试.mp4'
    subprocess.run([ffmpeg,'-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=30',
        '-t','90','-c:v','libx264','-preset','ultrafast',str(video)],check=True,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)
    # Keep test exclusively synthetic; no serial API is available to the worker.
    atomic_json(library/'长测试.funscript',{'actions':[{'at':0,'pos':20},{'at':85000,'pos':80}]})
    from learning.training_dataset import add_example
    add_example('取消测试',str(video),str(library/'长测试.funscript'))
    manager=TaskSupervisor(ffmpeg,python)
    try:
        job=enqueue('analyze','取消测试',{})['taskId']
        wait_job('取消测试',job,{'running'})
        cancel(job)
        assert wait_job('取消测试',job,{'canceled','failed'})['status']=='canceled'
        job=retry(job)['taskId'];wait_job('取消测试',job,{'running'})
        child=manager.child;manager.close()
        if child:child.wait(timeout=15)
        # Reopening detects an abandoned running job; it does not silently finish it.
        manager=TaskSupervisor(ffmpeg,python)
        assert wait_job('取消测试',job,{'interrupted','failed'})['status']=='interrupted'
        assert active_training_dir('取消测试') is None
    finally:manager.close()
