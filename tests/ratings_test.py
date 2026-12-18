"""Local synthetic fixtures only. No profile, serial port or private material."""
import json
import os
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'backend'))
from generation.script_audit import audit
from learning import library_db as db
from learning.library_backup import backup, restore
from learning.ratings import request
from studio_assistant import main, time_summary


@pytest.fixture
def sample(tmp_path, monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR', str(tmp_path/'isolated'))
    video = tmp_path/'私人标题.001.mp4'
    video.write_bytes(b'not-read')
    tracks = {
        'stroke':dict(actions=[{'at':0,'pos':20},{'at':400,'pos':75},{'at':1600,'pos':42}]),
        'pitch':dict(actions=[{'at':100,'pos':30},{'at':600,'pos':50}])
    }
    return dict(datasetName='demo',videoPath=str(video),duration=2000,
                scope='all',tracks=tracks,beats=[0,410],action='inspect')


def rate(info, score=4, **kwargs):
    key = request(info)['id']
    return request(dict(info,action='rate',expectedId=key,score=score,**kwargs))


def test_timed_cues():
    rows = [dict(at=5010+i*250,pos=[22,78][i%2]) for i in range(10)]
    report = audit(rows,13000)
    cues = {c['code']:c for c in report['cues']}
    assert cues['repeat']['at']==5010
    assert cues['pause']['count']==2 and report['maxGapMs']==5740
    assert report['beatAlignment'] is None
    assert audit(rows,13000,[t['at']+95 for t in rows])['beatAlignment']==1
    assert not audit([dict(at=0,pos=15),dict(at=250,pos=50)],900)['cues']
    damaged = [dict(at=80,pos=10),dict(at=130,pos=90),dict(at=130,pos=92),
               dict(at=110,pos=41),dict(at=300,pos=500),None,dict(at=2600,pos=6)]
    codes = {c['code']:c['at'] for c in audit(damaged,1800)['cues']}
    # Sorted, deduplicated: 10 -> 41 is small; 41 -> 92 starts at 110 ms.
    assert codes==dict(invalid=300,duplicates=130,order=110,jump=110,pastEnd=1800)
    assert audit([])['cues'][0]['code']=='empty'


def test_rating_revision_and_privacy(sample):
    first = rate(sample,tags=['合拍','合拍'],note='私人批注')
    assert request(sample)['rating']['tags']==['合拍']
    sample['tracks']['stroke']['actions'][0]['selected']=True
    assert rate(sample,5,tags=['合拍'],note='私人批注')['id']==first['id']
    assert request(dict(sample,action='list'))['total']==1
    sample['tracks']['stroke']['actions'][1]['pos']=90
    assert request(sample)['rating'] is None
    with pytest.raises(ValueError):
        request(dict(sample,action='rate',score=1,expectedId=first['id']))
    rate(sample,1,tags=['太强'])
    sample['tracks']['stroke']['actions'][1]['pos']=75
    assert request(sample)['rating']['score']==5
    info = request(dict(action='list',datasetName='demo'))
    assert info['whole']==2 and info['mean']==3 and info['disliked']==[('太强',1)]
    assert request(dict(sample,datasetName='second'))['rating'] is None
    stats = request(dict(sample,action='summary'))
    assert stats['groups'][1]['axes']['stroke']['span']==dict(n=1,median=55)
    text = json.dumps(stats,ensure_ascii=False)
    assert not any(part in text for part in ('私人','demo',first['id'],'videoPath','note'))
    assert db.load('demo')['revision']==0 and db.load('demo')['examples']==[]
    with db.connect() as conn:
        assert conn.execute('select count(*) from style_events').fetchone()[0]==0


def test_axis_clip_and_remove(sample):
    clip=dict(sample,scope='clip',axis='stroke',clip=[0,1600])
    current=dict(sample,scope='axis',axis='stroke')
    item=rate(clip,2)
    assert item['reports']['stroke']['count']==2
    a=rate(current,5)
    sample['tracks']['pitch']['actions'][0]['pos']=10
    assert request(current)['id']==a['id']
    sample['tracks']['stroke']['actions'][-1]['pos']=0
    assert request(clip)['id']==item['id'] and request(current)['rating'] is None
    history=request(dict(sample,action='remove',id=a['id']))
    assert history['mean'] is None and history['total']==1
    assert request(dict(clip,action='clear',expectedId=item['id']))['rating'] is None
    with pytest.raises(ValueError):
        request(dict(clip,clip=[800,1200]))


@pytest.mark.parametrize('args',[dict(score=0),dict(score=True),dict(score=6),dict(note='x'*241),
                                 dict(tags=['未知']),dict(tags='重复')])
def test_invalid(sample,args):
    with pytest.raises(ValueError):
        rate(sample,**args)


def test_backup_of_ratings_only(sample,tmp_path):
    rate(sample,4,tags=['自然'],note='保留')
    out=tmp_path/'评分备份.zip'
    assert backup('demo',out)['examples']==0
    name=restore(out)['datasetName']
    assert name!='demo' and request(dict(sample,datasetName=name))['rating']['note']=='保留'
    assert request(sample)['rating']['score']==4


def test_time_summary_no_invented_audio_or_motion():
    data = dict(duration=20000,segments=[dict(start=0,validity=dict(visual=True,audio=False),
                                             visual=dict(motion_intensity=.25))])
    keys=[dict(at=t,pos=i*10) for i,t in enumerate((0,10000,20000))]
    first,last = time_summary(data,dict(stroke=keys))
    assert first['motion']==.25 and first['onset'] is None
    assert first['tracks']['stroke']=={'count':1,'span':0}
    assert last['motion'] is None and last['tracks']['stroke']=={'count':2,'span':10}
    assert time_summary(data,{})[0]['tracks']=={}


def test_assistant_review(sample,tmp_path):
    original=os.environ['FUNSCRIPT_STUDIO_DATA_DIR']
    video=Path(sample['videoPath'])
    for name,script in sample['tracks'].items():
        file=video.with_suffix('.funscript' if name=='stroke' else '.pitch.funscript')
        file.write_text(json.dumps(script),encoding='utf-8-sig')
    out=tmp_path/'复核'
    args=['review',str(video),'--out',str(out)]
    assert main(args)==0
    tracks=json.loads((out/'review.json').read_text(encoding='utf-8'))['files'][0]['tracks']
    assert {t['axis'] for t in tracks}=={'pitch','stroke'}
    assert all(t['audit']['beatAlignment'] is None for t in tracks)
    assert (out/'复核报告.md').exists()
    with pytest.raises(SystemExit):
        main(args)
    (tmp_path/'bad.funscript').write_text('{}')
    assert main(['review',str(tmp_path),'--out',str(tmp_path/'report')])==1
    report=json.loads((tmp_path/'report'/'review.json').read_text(encoding='utf-8'))
    assert report['failed']==1 and len(report['files'])==3
    assert os.environ['FUNSCRIPT_STUDIO_DATA_DIR']==original and not Path(original).exists()
