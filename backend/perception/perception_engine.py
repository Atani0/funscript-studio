from __future__ import annotations

import hashlib
import json
import subprocess
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from .audio_analyzer import AudioAnalyzer
from .feature_fusion import fuse_features
from .frame_sampler import sample_frames
from .interaction_analyzer import InteractionAnalyzer
from .multi_person_tracker import MultiPersonTracker
from .perception_schema import load_json, save_json, SCHEMA_VERSION, EXTRACTOR_VERSION
from .pose_analyzer import PoseAnalyzer
from .shot_analyzer import ShotAnalyzer
from .style_classifier import classify_style
from .visual_analyzer import VisualAnalyzer


def probe_duration_ms(video_path: str, ffmpeg_path: str) -> int:
    try:
        completed = subprocess.run(
            [ffmpeg_path, "-hide_banner", "-nostdin", "-i", video_path],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace",
            check=False,
            timeout=30,
        )
        import re
        match = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", completed.stderr)
        if not match:
            return 0
        hours, minutes, seconds = int(match.group(1)), int(match.group(2)), float(match.group(3))
        return int((hours * 3600 + minutes * 60 + seconds) * 1000)
    except Exception:
        return 0


def analyze_perception(
    video_path: str,
    ffmpeg_path: str,
    quality: str = "balanced",
    audio_mode: str = "auto",
    visual_mode: str = "auto",
    save_debug_frames: bool = False,
    output_dir: str | Path = "perception_outputs",
    progress: Optional[Callable[[float], None]] = None,
) -> Dict[str, Any]:
    before = Path(video_path).stat()
    duration_ms = probe_duration_ms(video_path, ffmpeg_path)
    visual_analyzer = VisualAnalyzer()
    pose_analyzer = PoseAnalyzer('optical_flow_fallback' if visual_mode == 'optical_flow' else 'mediapipe_pose')
    shot_analyzer = ShotAnalyzer()
    tracker = MultiPersonTracker()
    interaction_analyzer = InteractionAnalyzer()
    visual_frames = []
    pose_frames = []
    shot_frames = []
    interaction_frames = []
    frame_features = []
    errors = []

    try:
        for sample in sample_frames(video_path, quality, (lambda x: progress(.78*x)) if progress else None):
            duration_ms = max(duration_ms, sample.timestamp_ms)
            visual = visual_analyzer.analyze(sample)
            visual['timestamp_source'] = sample.timestamp_source
            pose = pose_analyzer.analyze(sample, visual)
            detections = [
                {"bbox": person.get("bbox", [0.25, 0.2, 0.5, 0.6]), "confidence": person.get("pose_confidence", pose.get("confidence", 0.2))}
                for person in pose.get("persons", [])
            ]
            tracks = tracker.update(sample.timestamp_ms, detections)
            shot = shot_analyzer.analyze(sample.timestamp_ms, pose, visual)
            interaction = interaction_analyzer.analyze(sample.timestamp_ms, tracks, pose)
            visual_frames.append(visual)
            pose_frames.append(pose)
            shot_frames.append(shot)
            interaction_frames.append(interaction)
            if isinstance(visual.get("frame_features"), dict):
                frame_features.append(visual["frame_features"])
    except Exception as exc:
        if progress:
            progress(.78)
        errors.append(str(exc))
    finally:
        if pose_analyzer.pose is not None:
            pose_analyzer.pose.close()

    style = classify_style(frame_features)
    if progress:
        progress(.79)
    audio = AudioAnalyzer().analyze(video_path, ffmpeg_path, duration_ms, audio_mode,
                                    progress=(lambda x:progress(.8+.13*x)) if progress else None)
    if progress:
        progress(.94)
    if duration_ms <= 0:
        raise ValueError('无法确定时长，未生成脚本')
    if not visual_frames and not audio.get('available'):
        raise ValueError('画面和音频均不可读，请检查文件、OpenCV 或 FFmpeg')
    if not visual_frames:
        errors.append('画面不可用：仅分析音轨')
    if visual_frames and visual_frames[-1]['time'] < duration_ms - 2000:
        errors.append('画面读取提前结束，请检查视频')
    perception = fuse_features(duration_ms, style, visual_frames, pose_frames, shot_frames, interaction_frames, audio)
    perception["source"] = {"videoPath": video_path, "quality": quality, "audioMode": audio_mode, "visualMode": visual_mode}
    perception["errors"] = errors + audio.get("errors", [])
    stat = Path(video_path).stat()
    if (before.st_size,before.st_mtime_ns)!=(stat.st_size,stat.st_mtime_ns):
        raise ValueError('视频分析期间源文件已改变，请重试')
    from .evidence import evidence
    perception['axisEvidence'] = evidence(perception)
    perception['summary']['axisEvidence'] = perception['axisEvidence']
    perception['summary']['errors'] = perception['errors']
    perception['summary']['poseAvailable'] = any(s['validity']['pose'] for s in perception['segments'])
    identity = {'path': str(Path(video_path).resolve()), 'size': stat.st_size, 'mtime_ns': stat.st_mtime_ns,
                'quality': quality, 'audio_mode': audio_mode, 'visual_mode': visual_mode,
                'schema': SCHEMA_VERSION, 'extractor': EXTRACTOR_VERSION, 'pose_backend': pose_analyzer.backend_name}
    perception['source_fingerprint'] = identity
    perception_id = hashlib.sha256(json.dumps(identity, sort_keys=True).encode('utf-8')).hexdigest()[:20]
    out_dir = Path(output_dir)
    path = save_json(perception, out_dir, f"perception_{perception_id}")
    perception["perceptionPath"] = path
    perception["id"] = Path(path).stem
    if progress:
        progress(1.)
    return perception


def load_perception(path: str) -> Dict[str, Any]:
    return load_json(path)
