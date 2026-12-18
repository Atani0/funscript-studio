"""Validated training runs; publish only a complete run via one atomic manifest."""
from __future__ import annotations
import json
from pathlib import Path
from uuid import uuid4
from .data_contract import AXES, LABEL_VERSION, atomic_json, infer_axis
from .training_dataset import dataset_dir, load_dataset, save_dataset
from .script_feature_extractor import load_actions
from .perception_aligner import align_perception_to_script
from .parameter_fitter import fit_parameters
from .similarity_index import build_similarity_index
from perception.perception_engine import analyze_perception, load_perception
from perception.perception_schema import training_compatible
from . import library_db as db


def active_training_dir(name: str, axis: str = 'stroke') -> Path | None:
    if axis not in AXES:
        raise ValueError('未知轴')
    root = dataset_dir(name)
    try:
        record = db.model_record(name)
        if not record: return None
        manifest = record['manifest']
        run = str(manifest.get('run', ''))
        if manifest.get('label_version') != LABEL_VERSION or len(run) != 32 or any(c not in '0123456789abcdef' for c in run):
            return None
        folder = root / 'runs' / run / axis
        return folder if axis in manifest.get('axes', []) and folder.is_dir() else None
    except (OSError, ValueError):
        return None


def train_dataset(name: str, ffmpeg_path: str, progress=lambda *_:None, task_id=None, analyze_only=False):
    dataset = load_dataset(name)
    if not dataset.get('examples'):
        raise ValueError('训练集为空，未修改原模型')
    root = dataset_dir(name)
    samples_by_axis = {}
    actions_by_example = {}
    video_cache = {}
    errors = []
    used_examples=0
    selected=[ex for ex in dataset['examples'] if analyze_only or ex.get('split','train')=='train']
    if not selected: raise ValueError('没有训练用途的样本；验证样本不会参与拟合')
    for number,example in enumerate(selected):
        try:
            progress(number / len(selected) * .85, f'样本 {number+1}/{len(selected)}：校验视频和脚本')
            # Recheck stat + content fingerprints before consuming mutable external files.
            vh=db.fingerprint(example['video_path']); sh=db.fingerprint(example['funscript_path'])
            if example.get('video_hash') and example['video_hash'] != vh or example.get('script_hash') and example['script_hash'] != sh:
                raise ValueError('文件内容已变化，请先重新校验样本')
            example.update(video_hash=vh,script_hash=sh,split=db.split_for(vh))
            if not analyze_only and example['split']=='validation': continue
            actions = load_actions(example['funscript_path'], strict=True)
            if len(actions) < 2:
                raise ValueError('脚本没有足够的有效动作点')
            video = Path(example['video_path']).resolve()
            stat = video.stat()
            perception = video_cache.get(str(video))
            if perception is None:
                try:
                    perception = load_perception(example.get('perception_path', ''))
                    perception['perceptionPath'] = example.get('perception_path', '')
                    fingerprint = perception.get('source_fingerprint', {})
                    if not training_compatible(perception) or fingerprint.get('size') != stat.st_size or fingerprint.get('mtime_ns') != stat.st_mtime_ns or fingerprint.get('path') != str(video):
                        perception = None
                except (OSError, ValueError):
                    perception = None
                if perception is None:
                    perception = analyze_perception(str(video), ffmpeg_path, output_dir=root / 'perceptions',
                        progress=lambda p: progress((number+float(p)*.85)/len(selected)*.85,
                            f'样本 {number+1}/{len(selected)}：视觉分析 {float(p)*100:.0f}%（随后分析音频）'))
                video_cache[str(video)] = perception
            example['perception_path'] = perception.get('perceptionPath') or example.get('perception_path', '')
            example.update(status='analyzed',error='')
            progress((number+1)/len(selected)*.85, f'样本 {number+1}/{len(selected)}：感知分析完成')
            if analyze_only: continue
            axis = example.get('axis') or infer_axis(example['funscript_path'])
            aligned = align_perception_to_script(perception, actions, axis=axis)
            if not aligned:
                raise ValueError('没有有效的感知/脚本重叠窗口')
            for item in aligned:
                item['example_id'] = example['id']
            samples_by_axis.setdefault(axis, []).extend(aligned)
            actions_by_example[example['id']] = actions
            used_examples+=1
        except Exception as exc:
            errors.append(f"{Path(example.get('funscript_path', '')).name}: {exc}")
    # Never silently train a different subset after a failed sample. User can remove bad examples.
    if errors:
        raise ValueError('训练未发布，原模型保持不变：' + '；'.join(errors[:10]))
    if analyze_only:
        db.save(dataset,task_id=task_id)
        return {'ok':True,'examples':len(selected),'message':'感知分析完成，尚未训练'}
    if not samples_by_axis:
        raise ValueError('没有有效训练数据，原模型保持不变')
    run = uuid4().hex
    run_dir = root / 'runs' / run
    reports, segments = {}, 0
    for axis, samples in samples_by_axis.items():
        progress(.88, f'按轴拟合统计参数并建立索引：{axis}')
        folder = run_dir / axis
        reports[axis] = fit_parameters(samples, name, str(folder))
        index = build_similarity_index(samples, actions_by_example, str(folder / 'similarity_index.json'))
        segments += len(index['segments'])
        atomic_json(folder / 'training_samples.json', samples)
    manifest={'label_version':LABEL_VERSION,'run':run,'axes':sorted(reports),'reports':reports,
              'training_examples':used_examples,'validation_examples':sum(ex.get('split')=='validation' for ex in dataset['examples']),
              'evaluation':'in_sample_descriptive_only'}
    # One SQLite transaction publishes catalog, model pointer and successful task state.
    db.save(dataset,task_id=task_id,model=manifest)
    # Compatibility export only; never the source of truth after migration.
    try: atomic_json(root / 'current_training.json', manifest)
    except OSError: pass
    return {'ok': True, 'reports': reports, 'report': reports.get('stroke') or next(iter(reports.values())),
            'examples': used_examples, 'segments': segments, 'perceptionErrors': [],
            'axes': sorted(reports), 'warning': '统计基线；学习效果验证尚待第五阶段'}
