import json
import os
import sys
from pathlib import Path
import subprocess
import pytest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from media_shelf import request
from learning import library_db as lib
from learning.ratings import request as rating


@pytest.fixture
def library(tmp_path, monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path/'data'))
    root=tmp_path/'片库'
    sub=root/'子目录 [1]'
    sub.mkdir(parents=True)
    (sub/'A.1.mp4').write_bytes(b'abc')
    (root/'B.webm').write_bytes(b'abc')
    (root/'C.flv').write_bytes(b'cde')
    (root/'other.txt').write_bytes(b'abc')
    for suffix in ['','.pitch']:
        (sub/('A.1'+suffix+'.funscript')).write_text(json.dumps({'actions':[{'at':i*500,'pos':i%2*60+20} for i in range(12)]}))
    def call(action,**p):
        return request(dict(p,action=action),os.environ.get('FFMPEG_PATH',''))
    call('add',root=str(root))
    return root,call


def test_catalog_reconcile(library):
    root,r=library
    items=r('list')['items']
    assert len(items)==3
    a=next(x for x in items if x['axes'])
    assert a['axes']==['stroke','pitch'] and len(a['issues'])==2
    with pytest.raises(ValueError):
        r('add',root=str(root/'子目录 [1]'))
    r('update',ids=[a['id']],field='score',value=5)
    r('update',ids=[a['id']],field='tags',value=['test','test'])
    r('update',ids=[a['id']],field='queue',value=True)
    r('play',id=a['id'],source=a['source'],at=120,ms=6000,duration=25000,start=True)
    r('play',id=a['id'],source=a['source'],at=100,ms=350,duration=25000)
    p=dict(action='inspect',videoPath=a['path'],scope='all',duration=20000,
           tracks={'stroke':{'actions':[{'at':500,'pos':50}]}})
    rating(dict(p,action='rate',expectedId=rating(p)['id'],score=2))
    r('scan')
    x=next(x for x in r('list')['items'] if x['axes'])
    assert (x['score'],x['scriptScore'],x['tags'],x['position'],x['plays'],x['queue'])==(5,2,['test'],6000,1,1)
    assert r('touch',path=x['path'])['position']==6000
    root.rename(root.with_name('offline'))
    r('scan')
    assert all(not x['online'] for x in r('list')['items'])
    root.with_name('offline').rename(root)
    r('scan')
    assert all(x['online'] for x in r('list')['items'])
    assert r('touch',path=x['path'])['score']==5


def test_duplicates_and_stale(library):
    _,r=library
    r('duplicates')
    rows=r('list')['items']
    assert {x['name'] for x in rows if x['duplicate']}=={'A.1.mp4','B.webm'}
    a=rows[0]
    Path(a['path']).write_bytes(b'changed')
    with pytest.raises(ValueError):
        r('selected',ids=[a['id']])
    r('scan')
    assert not any(x['duplicate'] for x in r('list')['items'] if x['name']=='A.1.mp4' and x['path']==a['path'])
    assert not any(x['id']==a['id'] for x in r('list')['items'])


def test_sample_and_hide(library):
    root,r=library
    item=next(x for x in r('list')['items'] if x['axes'])
    r('sample',ids=[item['id']])
    assert len(lib.load('default')['examples'])==2
    r('update',ids=[item['id']],field='hidden',value=True)
    r('scan')
    assert next(x for x in r('list')['items'] if x['sample'])['hidden']
    assert Path(item['path']).exists()
    with pytest.raises(ValueError):
        r('update',ids=[item['id']],field='score',value=7)
    with pytest.raises(ValueError):
        r('update',ids=[item['id']],field='path',value='x')


def test_media_preview(library):
    root,r=library
    ffmpeg=os.environ.get('FFMPEG_PATH')
    if not ffmpeg:
        pytest.skip('Set FFMPEG_PATH to run decoder')
    path=root/'片名 #5.mp4'
    subprocess.run([ffmpeg,'-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=12','-t','3',
        '-c:v','libx264',str(path)],check=True,creationflags=0x08000000 if os.name=='nt' else 0)
    row=r('touch',path=str(path))
    img=r('cover',id=row['id'])
    assert img['width']==160 and img['height']==90 and img['duration']==3000 and img['fps']==12
    assert img['thumb'].startswith('data:image/jpeg;base64,')
    assert r('cover',id=row['id'])==img


def test_readonly_cli(library,tmp_path,capsys):
    import library_agent
    root,r=library
    args=['--data',str(tmp_path/'data')]
    x=next(z for z in r('list')['items'] if z['axes'])
    r('update',ids=[x['id']],field='score',value=4)
    r('update',ids=[x['id']],field='tags',value=['钢琴'])
    capsys.readouterr()
    assert library_agent.main(['list','--tag','钢琴',*args])==0
    out=json.loads(capsys.readouterr().out)
    assert out[0]['id']==x['id'] and 'path' not in out[0] and len(out)==1
    assert library_agent.main(['stats',*args])==0
    assert json.loads(capsys.readouterr().out)['likedTags']==[['钢琴',1]]
    dest=tmp_path/'new'
    cmd=['review',*args,'--out',str(dest)]
    with pytest.raises(SystemExit):
        library_agent.main(cmd)
    assert not dest.exists()
    assert library_agent.main(cmd+['--id',x['id']])==0
    assert (dest/x['id']/'review.json').is_file()
    with pytest.raises(SystemExit):
        library_agent.main(cmd+['--id',x['id']])
    assert r('list')['items'][0]['plays']==0


def test_reattach_and_restore(library):
    root,r=library
    x=r('list')['items'][0]
    r('update',ids=[x['id']],field='hidden',value=True)
    r('removeRoot',root=str(root))
    assert all(row['hidden'] for row in r('list')['items'])
    r('add',root=str(root))
    assert [row['id'] for row in r('list')['items'] if row['hidden']]==[x['id']]
