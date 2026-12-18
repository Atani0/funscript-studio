from pathlib import Path
import sys
import pytest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'backend'))
from learning.preferences import edits,request,apply_style
from learning.style_validation import evaluate_rows
from learning.library_backup import backup,restore
from learning.similarity_index import vectorize


def test_explicit_preference_and_archive(tmp_path,monkeypatch):
    monkeypatch.setenv('FUNSCRIPT_STUDIO_DATA_DIR',str(tmp_path))
    video=tmp_path/'placeholder.bin'
    video.write_bytes(b'fake')
    base=[{'at':0,'pos':20},{'at':400,'pos':88}]
    common={'axis':'stroke','videoPath':str(video),'start':0,'end':401,'after':base,'action':'record'}
    request(dict(common,kind='accept'))
    assert request(dict(common,kind='reject'))['favorites']==[]
    choice=request(dict(common,kind='favorite'))['favorites'][0]
    assert 'videoPath' not in choice
    assert apply_style(base,{},'stroke','default','',video)==base
    result=apply_style(base,{'segments':[]},'stroke','default',choice['id'],video)
    assert [k['at'] for k in result]==[0,400] and result[1]['pos']>88
    with pytest.raises(ValueError):
        apply_style(base,{'segments':[]},'pitch','default',choice['id'],video)
    archive=tmp_path/'个人.zip'
    backup('default',archive)
    restored=restore(archive)
    assert request(dict(action='list',datasetName=restored['datasetName']))['favorites']==[choice]
    assert request(dict(action='delete',id=choice['id']))['favorites']==[]
    changed=edits(base,[dict(at=0,pos=35),dict(at=410,pos=88)],60000)
    assert changed==dict(added=1,removed=1,changed=1,meanChange=15,editsPerMinute=3)


def test_validation_groups_and_duplicate_script_exclusion():
    features={'visual_motion':.51}
    samples=[dict(group=group,axis=axis,script=str(group if group>1 else 'same')+axis,
        x=features,v=vectorize(features),y=(42,.9),version='fixture') for axis in ['pitch','stroke'] for group in range(6)]
    result=evaluate_rows(samples)
    assert len(result['folds'])==6 and sum(x['tested'] for x in result['folds'])==12
    assert result['folds'][0]['excluded_duplicates']==2
    assert not result['automatic']
    with pytest.raises(ValueError):
        evaluate_rows(samples[:1])

