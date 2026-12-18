from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Dict, List, Optional

from audio_analysis import analyze_audio
from generator import generate as fast_generate
from generation.action_synthesizer import synthesize_actions
from generation.event_candidate_extractor import extract_event_candidates
from generation.motion_planner import plan_motion
from generation.quality_metrics import evaluate_actions
from learning.learned_profile import load_profile
from learning.similarity_index import load_index, query
from learning.training_dataset import dataset_dir
from learning.training_service import active_training_dir
from learning.data_contract import LABEL_VERSION
from learning.learned_profile import default_profile
from learning.perception_aligner import perception_features
from perception.feature_fusion import TimeIndex
from perception.perception_engine import analyze_perception, load_perception


def _intensify_actions(actions: List[Dict[str, int]], rounds: int = 2, factor: float = 1.28) -> List[Dict[str, int]]:
    """Match the frontend “加剧当前轴” operation multiple times.

    Energetic hybrid mode should not merely add more candidate points; it should
    also widen the generated movement range. Keeping the same formula here makes
    backend generation consistent with pressing the UI intensify button.
    """
    amplified = [dict(action) for action in actions]
    for _ in range(max(0, rounds)):
        for action in amplified:
            pos = int(action.get("pos", 50))
            action["pos"] = max(0, min(100, round(50 + (pos - 50) * factor)))
    return amplified


def _smooth_actions(actions: List[Dict[str, int]], rounds: int = 1, alpha: float = 0.35) -> List[Dict[str, int]]:
    """Match the frontend “平滑当前轴” operation multiple times (EMA over pos)."""
    smoothed = [dict(action) for action in actions]
    for _ in range(max(0, rounds)):
        if not smoothed:
            break
        value = int(smoothed[0].get("pos", 50))
        for action in smoothed:
            value = alpha * int(action.get("pos", 50)) + (1 - alpha) * value
            action["pos"] = max(0, min(100, round(value)))
    return smoothed


def _transplant_template_actions(
    index: Dict[str, object],
    seg_index: TimeIndex,
    candidates: List[Dict[str, object]],
    profile: Dict[str, object],
    duration_ms: int,
    min_similarity: float = 0.6,
) -> List[Dict[str, int]]:
    """Copy relative action sequences from similar learned segments.

    Earlier learned mode only borrowed the amplitude statistics of matched
    template segments; the stored actions_relative were never used. This closes
    the retrieval loop: when a candidate matches a learned segment well enough,
    the template's relative actions are time-shifted to the current position and
    amplitude-scaled into the active profile range.
    """
    amp_cfg = profile.get("amplitude", {}) if isinstance(profile, dict) else {}
    center = float(amp_cfg.get("center_pos", 50))
    preferred = float(amp_cfg.get("preferred_range", 56))
    min_pos = int(amp_cfg.get("min_pos", 8))
    max_pos = int(amp_cfg.get("max_pos", 92))
    actions: List[Dict[str, int]] = []
    for event in candidates:
        time_ms = int(event.get("time", 0))
        matches = query(index, _segment_features_at(seg_index, time_ms), 1)
        if not matches or float(matches[0].get("similarity", 0.0)) < min_similarity:
            continue
        match = matches[0]
        stats = match.get("script_stats", {}) if isinstance(match.get("script_stats"), dict) else {}
        src_range = max(1.0, float(stats.get("amplitude_max", 80)) - float(stats.get("amplitude_min", 20)))
        scale = preferred / src_range
        for rel in match.get("actions_relative", [])[:32]:
            at = time_ms + int(rel.get("at", 0))
            if at > duration_ms:
                continue
            pos = round(center + (int(rel.get("pos", 50)) - center) * scale)
            actions.append({"at": at, "pos": max(min_pos, min(max_pos, pos))})
    return actions


def _merge_action_streams(primary: List[Dict[str, int]], secondary: List[Dict[str, int]], min_gap_ms: int = 100) -> List[Dict[str, int]]:
    """Merge two action streams; primary (template) wins inside the min gap."""
    # sorted() is stable: primary (template) actions precede secondary on ties.
    merged = sorted(primary + secondary, key=lambda item: int(item["at"]))
    out: List[Dict[str, int]] = []
    for item in merged:
        if out and int(item["at"]) - int(out[-1]["at"]) < min_gap_ms:
            continue
        out.append({"at": int(item["at"]), "pos": max(0, min(100, int(item["pos"])))})
    return out


def _segment_index(perception: Dict[str, object]) -> TimeIndex:
    segments = perception.get("segments", []) if isinstance(perception, dict) else []
    return TimeIndex(segments if isinstance(segments, list) else [], "start")


def _segment_features_at(seg_index: TimeIndex, time_ms: int) -> Dict[str, object]:
    seg = seg_index.nearest(time_ms)
    if not seg:
        return {}
    return perception_features({'summary': {'style': seg.get('style', 'unknown')}},
                               int(seg['start']), int(seg['end']), [seg])


def hybrid_generate(
    video_path: str,
    ffmpeg_path: str,
    perception_path: str = "",
    profile_path: str = "",
    dataset_name: str = "",
    mode: str = "hybrid",
    style: str = "balanced",
    axis: str = "stroke",
    intensify_rounds: Optional[int] = None,
    smooth_rounds: int = 0,
) -> Dict[str, object]:
    duration=0
    if axis not in {'stroke','roll','pitch','surge','sway','twist'}:
        raise ValueError('无法识别的轴')
    try:
        # Learned mode without an explicit profile falls back to the dataset's
        # trained profile (written by /api/learning/train).
        trained_dir = active_training_dir(dataset_name, axis) if dataset_name and mode == 'learned_hybrid' else None
        if not profile_path and trained_dir:
            trained = trained_dir / "learned_profile.json"
            if trained.is_file():
                profile_path = str(trained)
        profile = load_profile(profile_path)
        profile_used = bool(profile_path and profile.get('label_version') == LABEL_VERSION and profile.get('axis') == axis)
        if not profile_used:
            profile = default_profile()
        if perception_path and Path(perception_path).exists():
            perception = load_perception(perception_path)
        else:
            out_dir = os.environ.get("FUNSCRIPT_STUDIO_DATA_DIR") or str(Path(__file__).resolve().parents[1] / "perception_outputs")
            perception = analyze_perception(video_path, ffmpeg_path, output_dir=out_dir)
            perception_path = str(perception.get("perceptionPath", ""))
        duration = int(perception.get("duration") or 0)
        if duration<=0:
            raise ValueError('感知文件缺少有效时长')
        if not perception.get('segments'):
            raise ValueError('感知文件没有可用片段')
        source = perception.get('source_fingerprint')
        if source:
            stat = Path(video_path).stat()
            if (Path(source['path']).resolve() != Path(video_path).resolve() or source['size'] != stat.st_size
                    or abs(int(source['mtime_ns'])-stat.st_mtime_ns)>1024):
                raise ValueError('视频与感知文件的指纹不一致')
        from perception.evidence import directional_keys
        directions=directional_keys(perception, axis)
        raw_audio = perception.get('raw',{}).get('audio',{})
        legacy=mode=='legacy_hybrid'
        if not legacy and raw_audio.get('extractor_version')=='fft-pts-1':
            audio=raw_audio
        elif not legacy and raw_audio.get('available') is False:
            audio={'events':[]}
        else:
            audio = analyze_audio(video_path, ffmpeg_path, duration)
        extract=extract_event_candidates
        synth=synthesize_actions
        if legacy:
            from generation.legacy_event_candidate_extractor import extract_event_candidates as extract
            from generation.legacy_action_synthesizer import synthesize_actions as synth
        audio_events = audio.get("events", [])
        audio_energy = audio.get("energy", [])
        candidates = extract(
            audio_events,
            perception,
            profile,
            style,
            audio_energy if isinstance(audio_energy, list) else [],
            duration,
            audio.get('energy_times'),
        )
        similar_used = False
        similar_matches: List[Dict[str, object]] = []
        template_actions: List[Dict[str, int]] = []
        index_path = ""
        if trained_dir:
            index_path = str(trained_dir / "similarity_index.json")
        index = load_index(index_path)
        seg_index = _segment_index(perception)
        if mode == "learned_hybrid" and index.get("segments"):
            similar_used = True
            for event in candidates[:24]:
                similar_matches.extend(query(index, _segment_features_at(seg_index, int(event["time"])), 1))
            template_actions = _transplant_template_actions(index, seg_index, candidates, profile, duration)
        plan = plan_motion(candidates, perception, profile, similar_matches[:3], style)
        actions = synth(plan, profile, duration)
        if axis!='stroke' and not (profile_used and template_actions):
            actions = directions
        if template_actions and (axis=='stroke' or profile_used):
            actions = _merge_action_streams(template_actions, actions if axis=='stroke' else directions)
        if axis!='stroke' and not actions:
            raise ValueError('当前副轴没有可靠方向证据或对应模板，未生成，原轨保持不变')
        if intensify_rounds is not None:
            actions = _intensify_actions(actions, rounds=intensify_rounds)
        elif style == "energetic":
            actions = _intensify_actions(actions, rounds=2)
        if mode == "hybrid_plus3":
            actions = _intensify_actions(actions, rounds=3)
        if smooth_rounds > 0:
            actions = _smooth_actions(actions, rounds=smooth_rounds)
        beat_times = [int(event["time"]) for event in audio_events if event.get("type") == "beat"]
        metrics = evaluate_actions(actions, beat_times)
        from generation.script_audit import audit
        metrics['audit']=audit(actions,duration,beat_times)
        result = {
            "version": "1.0",
            "inverted": False,
            "range": 100,
            "actions": actions,
            "meta": {
                "engine": "hybrid-learned-generator" if profile_used else ("legacy-hybrid" if legacy else "hybrid-generator"),
                "requested":mode, "duration":duration,
                "fallbackReason": ("所选轴没有可用的学习配置" if mode=='learned_hybrid' and not profile_used
                                   else ('视觉通道不可用' if perception.get('raw',{}).get('visual')==[] else '')),
                "axisEvidence":perception.get('axisEvidence',{}).get(axis,{}),
                "warnings":perception.get('errors',[]),
                "axis": axis,
                "style": style,
                "candidateEvents": len(candidates),
                "usedLearnedProfile": profile_used,
                "usedSimilarSegments": similar_used,
                "templateActions": len(template_actions),
                "intensifyRounds": intensify_rounds,
                "smoothRounds": smooth_rounds,
                "quality": metrics,
                "similarSegments": similar_matches[:5],
                "perceptionPath": perception_path,
            },
        }
        return result
    except (ValueError, KeyError, FileNotFoundError):
        raise
    except Exception as exc:
        if not duration or axis!='stroke' or mode=='legacy_hybrid':
            raise
        fallback = fast_generate(video_path, ffmpeg_path, duration)
        fallback.setdefault('meta',{}).update(engine='hybrid-fallback-fast', requested=mode, duration=duration,
                                               fallbackReason=str(exc) or type(exc).__name__)
        return fallback


def hybrid_generate_response(**kwargs) -> Dict[str, object]:
    result = hybrid_generate(**kwargs)
    actions = result.get("actions", [])
    quality = result.get("meta", {}).get("quality", {}) if isinstance(result.get("meta"), dict) else {}
    return {
        "ok": True,
        "funscript": result,
        "summary": {
            "requested":kwargs.get('mode','hybrid'),
            "actual":result['meta']['engine'],
            "fallbackReason":result['meta'].get('fallbackReason',''),
            "warnings":result['meta'].get('warnings',[]),
            "axisEvidence":result['meta'].get('axisEvidence',{}),
            "quality":quality,
            "actionCount": len(actions),
            "avgIntervalMs": quality.get("avg_interval_ms", 0),
            "amplitudeVariance": quality.get("amplitude_variance", 0),
            "beatAlignmentRate": quality.get("beat_alignment_rate", 0),
            "usedLearnedProfile": result.get("meta", {}).get("usedLearnedProfile", False) if isinstance(result.get("meta"), dict) else False,
            "usedSimilarSegments": result.get("meta", {}).get("usedSimilarSegments", False) if isinstance(result.get("meta"), dict) else False,
            "templateActions": result.get("meta", {}).get("templateActions", 0) if isinstance(result.get("meta"), dict) else 0,
            "intensifyRounds": result.get("meta", {}).get("intensifyRounds") if isinstance(result.get("meta"), dict) else None,
            "smoothRounds": result.get("meta", {}).get("smoothRounds") if isinstance(result.get("meta"), dict) else None,
        },
    }
