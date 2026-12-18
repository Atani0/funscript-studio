from __future__ import annotations
import json
import os
from pathlib import Path
import sys
import time
import subprocess
import pytest
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from perception.visual_analyzer import VisualAnalyzer
from perception.frame_sampler import FrameSample
from perception.spectrum import spectral_audio
from perception.perception_engine import analyze_perception
from generation.action_synthesizer import synthesize_actions
from learning.hybrid_generator import hybrid_generate_response
from studio_jobs import execute, Jobs

FF=os.getenv('FFMPEG_PATH')
def media(tmp,pattern='video',audio=False):
    if not FF:
        pytest.skip('requires FFmpeg')
    path=tmp/'测试 #01.mp4'
    args=[FF,'-nostdin','-v','error','-y','-f','lavfi','-i',pattern if pattern!='video' else 'testsrc2=size=256x144:rate=25']
    if audio:
        args+=['-f','lavfi','-i',r'aevalsrc=if(lt(mod(t\,0.5)\,0.05)*gt(t\,1.9)\,0.6*sin(2*PI*165*t)\,0):s=16000']
    subprocess.run(args+['-t','7','-c:v','libx264','-pix_fmt','yuv420p',str(path)],check=True,timeout=20)
    return str(path)

def test_onsets_and_intro(tmp_path):
    path=media(tmp_path,'color=black:size=160x90:rate=10',True)
    audio=spectral_audio(path,FF,7000)
    beats=[p['time'] for p in audio['events'] if p['type']=='beat']
    assert 118<=audio['tempo']<=122 and len(beats)>=9
    assert min(beats)>=1970 and max(min(abs(b-t) for b in beats) for t in range(2000,7000,500))<35
    perceived=analyze_perception(path,FF,output_dir=tmp_path)
    result=hybrid_generate_response(video_path=path,ffmpeg_path=FF,perception_path=perceived['perceptionPath'])
    actions=result['funscript']['actions']
    assert not result['summary']['fallbackReason']
    assert actions[0]['pos']==actions[1]['pos']==50 and actions[1]['at']>1600
    assert len(actions)>=11
    assert len({a['pos'] for a in actions})>3

def test_static_cut_pan_and_local_motion():
    rng=np.random.default_rng(19)
    bg=rng.integers(20,160,(90,160,3),dtype=np.uint8)
    frames=[bg,bg,np.roll(bg,4,axis=1),np.roll(bg,4,axis=1).copy(),np.full_like(bg,255)]
    frames[3][20:70,50:115]=255
    analyzer=VisualAnalyzer()
    p=[analyzer.analyze(FrameSample(i,i*100,frame,25,10,160,90,'pts')) for i,frame in enumerate(frames)]
    assert p[1]['motion']<.01
    assert p[2]['camera_motion']>.3 and p[2]['motion']<.1
    assert p[3]['motion']>.1 and not p[3]['scene_change']
    assert p[4]['scene_change'] and p[4]['motion']==0

def test_silent_video_and_degraded_axis(tmp_path,monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path))
    path=media(tmp_path)
    updates=[]
    result=execute(dict(kind='hybrid',videoPath=path),FF,lambda x,label:updates.append(x))
    assert updates==sorted(updates)
    assert result['summary']['actionCount']>3 and not result['summary']['fallbackReason']
    assert result['summary']['warnings']
    with pytest.raises(ValueError,match='副轴'):
        execute(dict(kind='hybrid',axis='pitch',videoPath=path,perceptionPath=result['perceptionPath']),FF,lambda *_:None)
    still=media(tmp_path,'color=black:size=160x90:rate=10')
    static=execute(dict(kind='hybrid',videoPath=still),FF,lambda *_:None)
    assert {item['pos'] for item in static['funscript']['actions']}=={50}
    fast=execute(dict(kind='quick',videoPath=still,durationMs=7000),FF,lambda *_:None)
    assert {item['pos'] for item in fast['funscript']['actions']}=={50}

def test_cancel_and_bad_input(tmp_path,monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path))
    job=Jobs()
    req=job.request('start',{'kind':'hybrid','videoPath':media(tmp_path)},FF)
    got=job.request('cancel',req,FF)
    for n in range(120):
        if got['state']!='busy':
            break
        time.sleep(.03)
        got=job.request('poll',req,FF)
    assert got['state']=='cancelled'
    assert not list(tmp_path.glob('*.json'))
    raw=tmp_path/'bad.json'
    raw.write_text(json.dumps({'duration':0,'segments':[]}))
    with pytest.raises(ValueError,match='时长'):
        hybrid_generate_response(video_path='ignored',ffmpeg_path=FF,perception_path=str(raw))

