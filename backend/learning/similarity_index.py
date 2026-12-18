from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Dict, List, Optional
from .data_contract import LABEL_VERSION, atomic_json


FEATURE_KEYS = [
    "audio_beat_strength", "audio_onset_strength", "audio_transient_strength",
    "visual_motion", "body_motion_overall", "hand_motion", "leg_motion", "hip_motion",
    "interaction_intensity", "scene_change_count",
]


def vectorize(features: Dict[str, object]) -> List[float]:
    raw = [float(features.get(key) or 0.0) for key in FEATURE_KEYS]
    norm = math.sqrt(sum(value * value for value in raw)) or 1.0
    return [value / norm for value in raw]


def cosine(a: List[float], b: List[float]) -> float:
    size = min(len(a), len(b))
    return sum(a[i] * b[i] for i in range(size))


def build_similarity_index(aligned_samples: List[Dict[str, object]], actions_by_example: Dict[str, List[Dict[str, int]]], output_path: str) -> Dict[str, object]:
    if not aligned_samples or any(s.get('label_version') != LABEL_VERSION for s in aligned_samples):
        raise ValueError('索引拒绝空样本或旧标签')
    if len({s.get('axis') for s in aligned_samples}) != 1:
        raise ValueError('索引不能混合不同轴')
    segments = []
    for index, sample in enumerate(aligned_samples):
        features = sample.get("features", {})
        target = sample.get("target", {})
        start = int(sample.get("start", 0))
        end = int(sample.get("end", start))
        example_id = str(sample.get("example_id", "example"))
        actions = actions_by_example.get(example_id, [])
        rel = [{"at": action["at"] - start, "pos": action["pos"]} for action in actions if start <= action["at"] < end]
        if isinstance(features, dict) and len(rel) >= 2 and target.get('amplitude_min') is not None and target.get('amplitude_max') is not None:
            segments.append({
                "example_id": example_id,
                "segment_id": f"{example_id}_{start}_{end}_{index}",
                "start": start,
                "end": end,
                "feature_vector": vectorize(features),
                "features": features,
                "feature_validity": sample.get('feature_validity', {}),
                "axis": sample['axis'],
                "script_stats": target,
                "actions_relative": rel,
            })
    if not segments:
        raise ValueError('无有效脚本片段，未修改旧索引')
    data = {"version": LABEL_VERSION, "label_version": LABEL_VERSION, "axis": aligned_samples[0]['axis'], "segments": segments}
    path = Path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    atomic_json(path, data)
    return data


def load_index(path: str | None) -> Dict[str, object]:
    if not path or not Path(path).exists():
        return {"segments": []}
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return data if data.get('label_version') == LABEL_VERSION else {'segments': [], 'warning': '旧索引需重新训练'}


def query(index: Dict[str, object], features: Dict[str, object], top_k: int = 3, shot_type: Optional[str] = None, style: Optional[str] = None) -> List[Dict[str, object]]:
    vec = vectorize(features)
    results = []
    for seg in index.get("segments", []):
        seg_features = seg.get("features", {})
        if shot_type and isinstance(seg_features, dict) and seg_features.get("shot_type") != shot_type:
            continue
        if style and isinstance(seg_features, dict) and seg_features.get("style") != style:
            continue
        scored = dict(seg)
        shared = [key for key in FEATURE_KEYS if features.get(key) is not None and seg_features.get(key) is not None]
        if not shared:
            continue
        # Missing pose is not a measured zero: compare only jointly observed modalities.
        left = vectorize({key: features[key] for key in shared})
        right = vectorize({key: seg_features[key] for key in shared})
        scored["similarity"] = cosine(left, right)
        results.append(scored)
    return sorted(results, key=lambda item: float(item.get("similarity", 0.0)), reverse=True)[:top_k]
