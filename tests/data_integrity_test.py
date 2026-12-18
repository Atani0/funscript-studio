from __future__ import annotations
import copy
import json
import math
import os
import struct
import sys
import wave
from pathlib import Path
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from audio_timeline import parse_rms_lines, read_rms_timeline
from audio_analysis import analyze_audio
from perception.audio_analyzer import AudioAnalyzer
from perception.feature_fusion import fuse_features
from perception.interaction_analyzer import InteractionAnalyzer
from learning.data_contract import dataset_name, atomic_json
from learning.training_dataset import scan_directory, load_dataset, dataset_dir
from learning.perception_aligner import align_perception_to_script
from learning.parameter_fitter import fit_parameters
from learning.training_service import train_dataset, active_training_dir
from learning_test import fake_perception


def test_rms_parser_keeps_silence_and_ignores_channels():
    rows = list(parse_rms_lines(['frame:0 pts:0 pts_time:0\n', 'lavfi.astats.1.RMS_level=-5\n',
        'lavfi.astats.Overall.RMS_level=-inf\n', 'frame:1 pts:4410 pts_time:0.1\n',
        'lavfi.astats.Overall.RMS_level=-\n', 'frame:2 pts:8820 pts_time:0.2\n',
        'lavfi.astats.Overall.RMS_level=-10\n']))
    assert [r['time'] for r in rows] == [0,100,200]
    assert rows[0]['rms'] == 0 and rows[0]['valid']
    assert not rows[1]['valid'] and rows[2]['valid']
    overlap = list(parse_rms_lines(['frame:0 pts:-2205 pts_time:-0.05\n', 'lavfi.astats.Overall.RMS_level=-10\n']))
    assert overlap[0]['time']==0 and overlap[0]['end']==50


@pytest.mark.parametrize('rate', [32000,44100,48000])
def test_audio_timestamps_and_silence(tmp_path, rate):
    ffmpeg = os.environ.get('FFMPEG_PATH')
    if not ffmpeg:
        pytest.skip('set FFMPEG_PATH to run real audio integration')
    file = tmp_path/'bursts.wav'
    with wave.open(str(file), 'wb') as stream:
        stream.setparams((2,2,rate,0,'NONE','not compressed'))
        # Half-second bursts at known points, with initial/intermediate/trailing silence.
        frames = bytearray()
        for n in range(int(5*rate)):
            t = n/rate
            value = round(18000*math.sin(2*math.pi*880*t)) if any(a<=t<a+.4 for a in [.9,2.2,4.1]) else 0
            frames.extend(struct.pack('<hh', value, value//2))
        stream.writeframes(frames)
    rows = read_rms_timeline(str(file), ffmpeg)
    assert len(rows) == 50  # not three rows per stereo frame, not silence-trimmed
    assert [r['time'] for r in rows] == list(range(0,5000,100))
    assert all(r['rms']==0 for r in rows[:9])
    assert all(r['rms']==0 for r in rows[45:])
    perception = AudioAnalyzer().analyze(str(file),ffmpeg,5000)
    assert all(any(abs(e['time']-time)<=200 for e in perception['events']) for time in [900,2200,4100])
    quick = analyze_audio(str(file),ffmpeg,5000)
    assert all(any(abs(e['time']-time)<=100 for e in quick['events']) for time in [900,2200,4100])
    assert all(e['time']>=900 for e in quick['events'])


def test_beat_labels_nonzero_zero_and_missing():
    data = fake_perception()
    actions = [{'at': t, 'pos': 20 if i%2 else 80} for i,t in enumerate(range(0,4000,500))]
    samples = align_perception_to_script(data,actions,[1000])
    assert [s['target']['beat_alignment'] for s in samples] == [1,1,1,1]
    assert samples[2]['start']==2000 and samples[2]['target']['beat_alignment']==1
    offbeat = [{'at':a['at']+200,'pos':a['pos']} for a in actions]
    assert all(s['target']['beat_alignment']==0 for s in align_perception_to_script(data,offbeat,[1000]))
    data['raw']['audio']['events']=[]
    assert all(s['target']['beat_alignment'] is None and not s['target_validity']['beat_alignment'] for s in align_perception_to_script(data,actions))


def test_missing_pose_not_zero_training_label():
    data=fake_perception()
    for seg in data['segments']:
        seg['validity'].update(pose=False,interaction=False)
    samples=align_perception_to_script(data,[{'at':0,'pos':20},{'at':3000,'pos':80}])
    assert all(s['features']['body_motion_overall'] is None for s in samples)
    assert all(s['features']['interaction_intensity'] is None for s in samples)
    assert all(s['features']['audio_beat_strength'] is not None for s in samples)
    # A measured visual zero remains an available label.
    for seg in data['segments']:
        seg['visual']['motion_intensity']=0
    assert align_perception_to_script(data,[{'at':0,'pos':20},{'at':3000,'pos':80}])[0]['features']['visual_motion']==0


def test_fusion_does_not_extend_short_audio_track():
    p=fuse_features(1000,{'style':'unknown'},[],[],[],[],{'available':True,'samples':[
        {'time':0,'end':100,'valid':True,'audio':{'onset':1}}]})
    assert p['segments'][0]['validity']['audio']
    assert not p['segments'][1]['validity']['audio']
    assert not p['segments'][0]['validity']['pose']
    assert p['segments'][1]['audio']['onset_strength']==0
    assert not InteractionAnalyzer().analyze(0,{'tracks':[{},{}]}, {'available':False})['available']


@pytest.mark.parametrize('name', ['../escape','..','A B','a/b','con','COM1','a.' ,''])
def test_dataset_name_rejects_ambiguous_paths(name):
    with pytest.raises(ValueError): dataset_name(name)


def test_dataset_chinese_and_multi_axis(tmp_path,monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path/'data'))
    video=tmp_path/'测试.mp4';video.write_bytes(b'video')
    for suffix in ['', '.pitch', '.roll']:
        atomic_json(tmp_path/f'测试{suffix}.funscript',{'actions':[{'at':0,'pos':20},{'at':3000,'pos':80}]})
    scan_directory('中文_训练-1',str(tmp_path))
    data=scan_directory('中文_训练-1',str(tmp_path))
    assert len(data['examples'])==3 and {s['axis'] for s in data['examples']}=={'stroke','pitch','roll'}
    assert dataset_dir('中文_训练-1').name=='中文_训练-1'


def test_reject_old_and_empty_labels_preserves_profile(tmp_path):
    old=tmp_path/'learned_profile.json';old.write_text('last good',encoding='utf-8')
    for invalid in [[],[{'target':{}}]]:
        with pytest.raises(ValueError): fit_parameters(invalid,'default',str(tmp_path))
        assert old.read_text(encoding='utf-8')=='last good'
    data=fake_perception();data['version']='1.0'
    with pytest.raises(ValueError): align_perception_to_script(data,[{'at':0,'pos':20},{'at':2000,'pos':80}])


def test_train_by_axis_and_failed_run_retains_manifest(tmp_path,monkeypatch):
    import learning.training_service as service
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path/'data'))
    video=tmp_path/'sample.mp4';video.write_bytes(b'video')
    for suffix in ['', '.pitch']:
        atomic_json(tmp_path/f'sample{suffix}.funscript',{'actions':[{'at':i*500,'pos':20 if i%2 else 80} for i in range(8)]})
    scan_directory('测试',str(tmp_path))
    analyzed=[]
    def analyze(*args,**kwargs):
        analyzed.append(args[0]);data=fake_perception()
        data['perceptionPath']=str(tmp_path/'perception.json')
        data['source_fingerprint']={'path':str(video.resolve()),'size':video.stat().st_size,'mtime_ns':video.stat().st_mtime_ns}
        atomic_json(data['perceptionPath'],data)
        return data
    monkeypatch.setattr(service,'analyze_perception',analyze)
    result=train_dataset('测试','unused')
    assert result['axes']==['pitch','stroke'] and len(analyzed)==1
    folder=active_training_dir('测试','pitch')
    assert json.loads((folder/'learned_profile.json').read_text())['axis']=='pitch'
    import learning.hybrid_generator as hybrid
    monkeypatch.setattr(hybrid, 'analyze_audio', lambda *a, **kw: {'events':[{'time':t,'type':'beat','strength':.9} for t in range(0,4000,500)], 'energy':[.5]*40, 'energy_times':list(range(0,4000,100))})
    generated=hybrid.hybrid_generate(str(video),'unused',str(tmp_path/'perception.json'),dataset_name='测试',mode='learned_hybrid',axis='pitch')
    assert generated['meta']['usedLearnedProfile'] and generated['meta']['usedSimilarSegments']
    assert generated['meta']['engine']=='hybrid-learned-generator' and generated['actions']
    manifest=dataset_dir('测试')/'current_training.json';previous=manifest.read_bytes()
    old_profile=(folder/'learned_profile.json').read_bytes()
    def fail(*args,**kwargs): raise OSError('simulated disk failure')
    monkeypatch.setattr(service,'build_similarity_index',fail)
    with pytest.raises(OSError): train_dataset('测试','unused')
    assert manifest.read_bytes()==previous and (folder/'learned_profile.json').read_bytes()==old_profile
    # Empty/no-longer-available data cannot erase an active successful run.
    # SQLite is now authoritative; changing an old JSON export cannot erase it.
    from learning.training_dataset import save_dataset
    empty=load_dataset('测试');empty['examples']=[];save_dataset(empty)
    with pytest.raises(ValueError): train_dataset('测试','unused')
    assert manifest.read_bytes()==previous
