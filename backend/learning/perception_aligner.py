from __future__ import annotations
from bisect import bisect_left, bisect_right
from .script_feature_extractor import extract_script_features
from .data_contract import LABEL_VERSION, AXES
from perception.perception_schema import training_compatible

FEATURES = {
    'audio_beat_strength': ('audio', 'beat_strength', 'audio'),
    'audio_onset_strength': ('audio', 'onset_strength', 'audio'),
    'audio_transient_strength': ('audio', 'transient_strength', 'audio'),
    'visual_motion': ('visual', 'motion_intensity', 'visual'),
    'body_motion_overall': ('visual', 'body_motion_overall', 'pose'),
    'hand_motion': ('visual', 'hand_motion', 'pose'),
    'leg_motion': ('visual', 'leg_motion', 'pose'),
    'hip_motion': ('visual', 'hip_motion', 'pose'),
    'interaction_intensity': ('interaction', 'interaction_intensity', 'interaction'),
}


def perception_features(perception, start, end, segments=None):
    segs = segments if segments is not None else [s for s in perception.get('segments', []) if s['start'] < end and s['end'] > start]
    features = {}
    for name, (group, key, validity) in FEATURES.items():
        valid = [(s[group].get(key), min(end, s['end']) - max(start, s['start'])) for s in segs
                 if s.get('validity', {}).get(validity) and isinstance(s.get(group, {}).get(key), (int, float))]
        features[name] = sum(value * span for value, span in valid) / sum(span for _, span in valid) if valid else None
    shots = [s.get('shot_type', 'unknown') for s in segs]
    features['shot_type'] = max(shots, key=shots.count) if shots else 'unknown'
    features['style'] = perception.get('summary', {}).get('style', 'unknown')
    features['scene_change_count'] = sum(bool(s['visual'].get('scene_change')) for s in segs if s.get('validity', {}).get('visual')) if any(s.get('validity', {}).get('visual') for s in segs) else None
    return features


def align_perception_to_script(perception, actions, windows=None, axis='stroke'):
    if not training_compatible(perception):
        raise ValueError('旧版或无有效感知数据不能用于新训练，请重新分析；旧文件仍可查看和普通生成')
    if axis not in AXES:
        raise ValueError('未知轴')
    if len(actions) < 2:
        raise ValueError('训练脚本至少需要两个有效动作点')
    duration = int(perception.get('duration', 0))
    if duration <= 0 or actions[-1]['at'] > duration + 500:
        raise ValueError('视频时长与脚本时间轴不匹配')
    audio = perception.get('raw', {}).get('audio', {})
    beats = sorted(set(int(e['time']) for e in audio.get('events', []) if e.get('type') == 'beat')) if audio.get('available') else []
    action_times = [a['at'] for a in actions]
    segments = sorted(perception['segments'], key=lambda s: s['start'])
    segment_starts = [s['start'] for s in segments]
    samples = []
    for window in windows or [1000, 2000, 4000]:
        if window <= 0:
            raise ValueError('窗口长度必须大于零')
        for start in range(0, duration, window):
            end = min(duration, start + window)
            if end <= action_times[0] or start > action_times[-1]:
                continue  # Unannotated leading/trailing coverage is not a pause label.
            subset = actions[bisect_left(action_times, start):bisect_left(action_times, end)]
            local_beats = beats[bisect_left(beats, start - 90):bisect_right(beats, end + 90)]
            selected_segments = [s for s in segments[max(0,bisect_right(segment_starts,start)-1):bisect_left(segment_starts,end)] if s['end'] > start]
            features = perception_features(perception, start, end, selected_segments)
            if not any(features[k] is not None for k in FEATURES):
                continue
            # Both actions and beats stay on the media clock, including later windows.
            stats = extract_script_features(subset, end - start, local_beats or None)
            amplitude = stats.get('amplitude', {})
            target = {
                'density': len(subset) / ((end - start) / 1000) / 3,
                'amplitude_min': amplitude.get('min') if len(subset) >= 2 else None,
                'amplitude_max': amplitude.get('max') if len(subset) >= 2 else None,
                'avg_interval_ms': stats.get('avg_interval_ms') if len(subset) >= 2 else None,
                'smoothness': stats.get('style', {}).get('smoothness') if len(subset) >= 3 else None,
                'beat_alignment': stats.get('style', {}).get('beat_matched') if local_beats and subset else None,
            }
            samples.append({'label_version': LABEL_VERSION, 'extractor_version': perception['extractor_version'],
                'axis': axis, 'start': start, 'end': end, 'window_ms': window, 'action_count': len(subset),
                'features': features, 'feature_validity': {k: v is not None for k,v in features.items()},
                'target': target, 'target_validity': {k: v is not None for k,v in target.items()},
                'beat_reference': 'heuristic_audio_events' if local_beats else 'unavailable'})
    return samples
