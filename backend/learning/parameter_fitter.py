from __future__ import annotations

import json
from pathlib import Path
from statistics import mean, median
from typing import Dict, List

from .learned_profile import default_profile, save_profile
from .data_contract import LABEL_VERSION, atomic_json


def _avg(values: List[float], fallback: float = 0.0) -> float:
    return mean(values) if values else fallback


def fit_parameters(training_samples: List[Dict[str, object]], profile_name: str, output_dir: str) -> Dict[str, object]:
    if not training_samples or any(s.get('label_version') != LABEL_VERSION for s in training_samples):
        raise ValueError('训练数据为空或包含旧标签，未修改原模型')
    axes = {s.get('axis') for s in training_samples}
    if len(axes) != 1:
        raise ValueError('不同轴不能混合拟合')
    profile = default_profile(profile_name)
    profile.update({'label_version': LABEL_VERSION, 'axis': next(iter(axes)), 'training_status': 'statistical_baseline', 'sample_count': len(training_samples)})
    targets = [sample.get("target", {}) for sample in training_samples]
    features = [sample.get("features", {}) for sample in training_samples]
    def values(items, key):
        import math
        return [float(t[key]) for t in items if isinstance(t.get(key), (int,float)) and math.isfinite(t[key])]
    densities = values(targets, 'density')
    intervals = [v for v in values(targets, 'avg_interval_ms') if v > 0]
    mins, maxs = values(targets, 'amplitude_min'), values(targets, 'amplitude_max')
    smoothness, beat = values(targets, 'smoothness'), values(targets, 'beat_alignment')
    if not intervals or not mins or not maxs:
        raise ValueError('没有足够的有效动作窗口，未修改原模型')
    body_corr = _avg(values(features, 'body_motion_overall'), 0.16)
    audio_corr = _avg(values(features, 'audio_beat_strength'), 0.5)
    profile["weights"]["audio_beat"] = round(max(0.35, min(0.85, audio_corr + _avg(beat, 0.4) * 0.25)), 3)  # type: ignore[index]
    profile["weights"]["body_motion"] = round(max(0.12, min(0.5, body_corr + 0.12)), 3)  # type: ignore[index]
    if intervals:
        profile["timing"]["preferred_interval_ms"] = int(median(intervals))  # type: ignore[index]
        profile["timing"]["min_action_interval_ms"] = max(80, int(min(intervals) * 0.55))  # type: ignore[index]
        profile["timing"]["max_action_interval_ms"] = max(360, int(max(intervals) * 1.25))  # type: ignore[index]
    if mins and maxs:
        profile["amplitude"]["min_pos"] = int(max(0, min(mins)))  # type: ignore[index]
        profile["amplitude"]["max_pos"] = int(min(100, max(maxs)))  # type: ignore[index]
        profile["amplitude"]["preferred_range"] = int(_avg([mx - mn for mn, mx in zip(mins, maxs)], 56))  # type: ignore[index]
    profile["density"]["base_density"] = round(max(0.1, min(1.0, _avg(densities, 0.65))), 3)  # type: ignore[index]
    profile["smoothness"]["ema_alpha"] = round(max(0.18, min(0.62, 1.0 - _avg(smoothness, 0.5))), 3)  # type: ignore[index]
    # Descriptive in-sample errors, NOT holdout scores or learned causal contributions.
    metrics = {
        'timing_mae_ms': round(_avg([abs(profile['timing']['preferred_interval_ms']-v) for v in intervals]), 4),
        'density_mae': round(_avg([abs(profile['density']['base_density']-v) for v in densities]), 4),
        'range_mae': round(_avg([abs(profile['amplitude']['preferred_range']-(mx-mn)) for mn,mx in zip(mins,maxs)]), 4),
        'observed_beat_alignment': _avg(beat) if beat else None,
        'beat_labeled_windows': len(beat),
    }
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    profile_path = save_profile(profile, str(out / "learned_profile.json"))
    report = {"profile_path": profile_path, "metrics": metrics, 'label_version': LABEL_VERSION,
              'evaluation': 'in_sample_descriptive_only', 'warning': '统计基线，非验证集质量报告；特征回归与检索评估将在第五阶段实现'}
    atomic_json(out / 'fit_report.json', report)
    return report
