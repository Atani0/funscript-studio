from __future__ import annotations
import math
import json
from pathlib import Path
import sys
import pytest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from director.contracts import validate,OfflineRules,SCHEMA
from director.session import direct
from studio_generation_test import FF,media
from studio_jobs import execute

valid={'start':1000,'end':3000,'focus':'local','direction':'rise','rhythm':'beat','confidence':.8}
context={'source':'abc','start':1000,'end':4000}

@pytest.mark.parametrize('segments',[[dict(valid,command='move')],[dict(valid,start=0)], [dict(valid,confidence=math.nan)],
    [valid,valid],[dict(valid,direction='kick')],[dict(valid,end=4001)],[]])
def test_reject_malformed_director_output(segments):
    with pytest.raises(ValueError):
        validate({'version':SCHEMA,'source':'abc','segments':segments},context)


def test_no_direct_control_or_events_added():
    base=[{'at':1180,'pos':22},{'at':1605,'pos':68},{'at':2010,'pos':28}]
    assert direct(base,[dict(valid,confidence=.1)],[1200,1600,2000],[])==base
    corrected=direct(base,[valid],[1200,1600,2000],[1202,1607,2020])
    assert [k['at'] for k in corrected]==[1200,1600,2000]
    assert corrected[0]['pos']>50 and all(set(k)=={'at','pos'} for k in corrected)


def test_blind_session_and_local_replay(tmp_path,monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path))
    path=media(tmp_path,audio=True)
    args={'kind':'director','videoPath':path,'axis':'stroke','range':[2050,5100]}
    report=lambda *_:None
    result=execute(args,FF,report)
    assert len(result['variants'])==3 and result['summary']['provider']=='rules'
    assert result['summary']['frames']>=70
    for item in result['variants']:
        keys=item['actions']
        assert all(2050<=k['at']<5100 and 0<=k['pos']<=100 for k in keys)
        assert keys and 'reversalToEventMs' in item['metrics']
    proposal={'version':SCHEMA,'source':result['summary']['source'],'segments':result['proposals']}
    replay=execute(dict(args,proposal=proposal,perceptionPath=result['perceptionPath']),FF,report)
    assert replay['summary']['provider']=='import'
    with pytest.raises(ValueError):
        execute(dict(args,proposal=dict(proposal,source='bad'),perceptionPath=result['perceptionPath']),FF,report)

