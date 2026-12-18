from __future__ import annotations

from bisect import bisect_left
from typing import Dict, List

from .perception_schema import clamp01, empty_segment, safe_float, SCHEMA_VERSION, EXTRACTOR_VERSION


class TimeIndex:
    """Binary-search nearest lookup over time-ordered frame/sample lists.

    The fusion loop asks for the nearest frame once per 250ms segment; a linear
    scan turns that into O(segments * frames), which stalls on long videos.
    Frame lists arrive in timestamp order, so a bisect index keeps it O(log n).
    """

    def __init__(self, items: List[Dict[str, object]], key: str = "time") -> None:
        self.items = items
        self.key = key
        self.times = [int(item.get(key, 0)) for item in items]

    def nearest(self, time_ms: int) -> Dict[str, object]:
        if not self.items:
            return {}
        pos = bisect_left(self.times, time_ms)
        if pos <= 0:
            return self.items[0]
        if pos >= len(self.items):
            return self.items[-1]
        before, after = self.items[pos - 1], self.items[pos]
        if abs(int(after.get(self.key, 0)) - time_ms) < abs(time_ms - int(before.get(self.key, 0))):
            return after
        return before

    def at_or_before(self, time_ms: int) -> Dict[str, object]:
        from bisect import bisect_right
        index = bisect_right(self.times, time_ms) - 1
        return self.items[index] if index >= 0 else {}


def nearest(items: List[Dict[str, object]], time_ms: int, key: str = "time") -> Dict[str, object]:
    return TimeIndex(items, key).nearest(time_ms)


def select_strategy(style: str) -> Dict[str, float]:
    if style == "live_action":
        return {"audio": 0.25, "visual": 0.25, "pose": 0.35, "interaction": 0.15}
    if style == "animation_3d":
        return {"audio": 0.3, "visual": 0.35, "pose": 0.25, "interaction": 0.10}
    if style == "anime_2d":
        return {"audio": 0.4, "visual": 0.5, "pose": 0.0, "interaction": 0.10}
    return {"audio": 0.4, "visual": 0.4, "pose": 0.2, "interaction": 0.0}


def fuse_features(
    duration_ms: int,
    style: Dict[str, object],
    visual_frames: List[Dict[str, object]],
    pose_frames: List[Dict[str, object]],
    shot_frames: List[Dict[str, object]],
    interaction_frames: List[Dict[str, object]],
    audio_result: Dict[str, object],
    segment_ms: int = 250,
) -> Dict[str, object]:
    duration_ms = max(0, int(duration_ms or 0))
    style_name = str(style.get("style", "unknown"))
    strategy = select_strategy(style_name)
    audio_samples = audio_result.get("samples", [])
    visual_index = TimeIndex(visual_frames if isinstance(visual_frames, list) else [])
    pose_index = TimeIndex(pose_frames if isinstance(pose_frames, list) else [])
    shot_index = TimeIndex(shot_frames if isinstance(shot_frames, list) else [])
    interaction_index = TimeIndex(interaction_frames if isinstance(interaction_frames, list) else [])
    audio_index = TimeIndex(audio_samples if isinstance(audio_samples, list) else [])
    segments: List[Dict[str, object]] = []
    for start in range(0, max(duration_ms, segment_ms), segment_ms):
        end = min(duration_ms, start + segment_ms)
        segment = empty_segment(start, end)
        def inside(index):
            return index.items[bisect_left(index.times,start):bisect_left(index.times,end)]
        frames = inside(visual_index)
        visual = max(frames, key=lambda v:v.get('motion',0), default=visual_index.nearest(start))
        pose = pose_index.nearest(start)
        shot = shot_index.nearest(start)
        interaction_frame = interaction_index.nearest(start)
        interaction = interaction_frame.get("interaction", {})
        audio = max(inside(audio_index), key=lambda s:s.get('audio',{}).get('onset',0),
                    default=audio_index.at_or_before(start))
        audio_time = int(audio.get('time', 0))
        # Nearest samples must not extend beyond the observed audio/visual coverage.
        audio_valid = bool(audio.get('valid', False) and audio_time < end and start < audio.get('end', 0))
        visual_valid = bool(visual.get('available') and abs(start - int(visual.get('time', 0))) <= 300)
        pose_valid = bool(pose.get('body_motion_available') and pose.get('confidence', 0) >= 0.5
                          and abs(start - int(pose.get('time', 0))) <= 300)
        interaction_valid = bool(interaction_frame.get('available') and pose_valid)
        if not audio_valid:
            audio = {}
        if not interaction_valid:
            interaction = {}
        audio_core = audio.get("audio", {}) if isinstance(audio, dict) else {}
        audio_event = audio.get("audio_event", {}) if isinstance(audio, dict) else {}
        body_motion = pose.get("body_motion", {}) if pose_valid else {}
        pose_conf = safe_float(pose.get("confidence", 0.0)) if isinstance(pose, dict) else 0.0
        visual_motion = clamp01(safe_float(visual.get("motion", 0.0))) if isinstance(visual, dict) else 0.0
        body_overall = clamp01(safe_float(body_motion.get("overall", 0.0))) if isinstance(body_motion, dict) else 0.0
        interaction_intensity = clamp01(safe_float(interaction.get("interaction_intensity", 0.0))) if isinstance(interaction, dict) else 0.0
        beat = clamp01(safe_float(audio_core.get("beat_strength", 0.0))) if isinstance(audio_core, dict) else 0.0
        onset = clamp01(safe_float(audio_core.get("onset", 0.0))) if isinstance(audio_core, dict) else 0.0
        transient = clamp01(safe_float(audio_event.get("transient_strength", 0.0))) if isinstance(audio_event, dict) else 0.0
        if not visual_valid:
            visual_motion = 0.
        weights = {key: value if valid else 0.0 for key, value, valid in [
            ('visual', strategy['visual'], visual_valid), ('pose', strategy['pose'], pose_valid),
            ('audio', strategy['audio'], audio_valid), ('interaction', strategy['interaction'], interaction_valid)]}
        weight_sum = sum(weights.values()) or 1.0
        intensity = clamp01(
            (weights["visual"] * visual_motion + weights["pose"] * body_overall +
             weights["audio"] * max(beat, onset, transient) + weights["interaction"] * interaction_intensity) / weight_sum
        )
        segment['validity'] = {'audio': audio_valid, 'visual': visual_valid, 'pose': pose_valid, 'interaction': interaction_valid}
        segment['provenance'] = {'pose': pose.get('backend', 'unavailable'),
                                 'interaction': interaction_frame.get('source', 'unavailable'),
                                 'audio': audio_result.get('extractor_version', 'unknown')}
        segment["style"] = style_name
        segment["shot_type"] = shot.get("shot_type", "unknown") if isinstance(shot, dict) else "unknown"
        segment["confidence"] = clamp01((safe_float(style.get("confidence", 0.0)) + pose_conf + safe_float(shot.get("confidence", 0.0) if isinstance(shot, dict) else 0.0)) / 3)
        segment["visual"] = {
            "motion_intensity": visual_motion,
            "motion_time": visual.get("time", start),
            "camera_motion":visual.get('camera_motion',0.0),
            "local_vector":visual.get('local_vector',[0,0]),
            "body_motion_overall": body_overall,
            "upper_body_motion": clamp01(safe_float(body_motion.get("upper_body", 0.0))) if isinstance(body_motion, dict) else 0.0,
            "lower_body_motion": clamp01(safe_float(body_motion.get("lower_body", 0.0))) if isinstance(body_motion, dict) else 0.0,
            "hand_motion": clamp01(safe_float(body_motion.get("hands", 0.0))) if isinstance(body_motion, dict) else 0.0,
            "leg_motion": clamp01(safe_float(body_motion.get("legs", 0.0))) if isinstance(body_motion, dict) else 0.0,
            "hip_motion": clamp01(safe_float(body_motion.get("hips", 0.0))) if isinstance(body_motion, dict) else 0.0,
            "torso_motion": clamp01(safe_float(body_motion.get("torso", 0.0))) if isinstance(body_motion, dict) else 0.0,
            "scene_change": any(item.get("scene_change",False) for item in frames),
        }
        segment["interaction"] = {
            "person_count": int(interaction.get("person_count", 0)) if isinstance(interaction, dict) else 0,
            "interaction_intensity": interaction_intensity,
            "proximity": clamp01(safe_float(interaction.get("proximity", 0.0))) if isinstance(interaction, dict) else 0.0,
            "sync_motion": clamp01(safe_float(interaction.get("sync_motion", 0.0))) if isinstance(interaction, dict) else 0.0,
            "contact_likelihood": clamp01(max(safe_float(interaction.get("hand_contact_likelihood", 0.0)), safe_float(interaction.get("body_contact_likelihood", 0.0)))) if isinstance(interaction, dict) else 0.0,
        }
        segment["audio"] = {
            "mode": audio_result.get("mode", "unknown"),
            "beat_strength": beat,
            "onset_strength": onset,
            "transient_strength": transient,
            "clap_likelihood": clamp01(safe_float(audio_event.get("clap_likelihood", 0.0))) if isinstance(audio_event, dict) else 0.0,
            "tempo_confidence": clamp01(safe_float(audio_core.get("tempo_confidence", 0.0))) if isinstance(audio_core, dict) else 0.0,
        }
        segment["suggested_motion"] = {
            "intensity": intensity,
            "rhythm_density": clamp01(max(beat, onset, transient)),
            "smoothness": clamp01(1.0 - abs(onset - visual_motion) * 0.5),
            "accent": clamp01(max(beat, transient, 1.0 if segment["visual"]["scene_change"] else 0.0)),
        }
        segment["explain"] = [f"strategy={strategy}", f"style={style_name}", f"pose_conf={pose_conf:.2f}"]
        segments.append(segment)
    avg_motion = sum(float(seg["suggested_motion"]["intensity"]) for seg in segments) / max(1, len(segments))  # type: ignore[index]
    avg_interaction = sum(float(seg["interaction"]["interaction_intensity"]) for seg in segments) / max(1, len(segments))  # type: ignore[index]
    return {
        "version": SCHEMA_VERSION,
        "extractor_version": EXTRACTOR_VERSION,
        "duration": duration_ms,
        "style": style,
        "audioSummary": {"mode": audio_result.get("mode", "unknown"), "tempo": audio_result.get("tempo", 0), "tempoConfidence": audio_result.get("tempo_confidence", 0.0)},
        "segments": segments,
        "raw": {"visual": visual_frames, "pose": pose_frames, "shot": shot_frames, "interaction": interaction_frames, "audio": audio_result},
        "summary": {
            "duration": duration_ms,
            "style": style_name,
            "avgMotion": avg_motion,
            "avgInteraction": avg_interaction,
            "audioMode": audio_result.get("mode", "unknown"),
            "confidence": style.get("confidence", 0.0),
        },
    }
