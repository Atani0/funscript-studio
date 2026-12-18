from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Callable, Generator, Optional


QUALITY_FPS = {
    "fast": 5.0,
    "balanced": 10.0,
    "high_quality": 15.0,
}


@dataclass
class FrameSample:
    frame_index: int
    timestamp_ms: int
    image: object
    original_fps: float
    analysis_fps: float
    width: int
    height: int
    timestamp_source: str = 'decoder_pts'


def sample_frames(
    video_path: str,
    quality: str = "balanced",
    progress: Optional[Callable[[float], None]] = None,
) -> Generator[FrameSample, None, None]:
    """Stream frames at an analysis FPS without loading the whole video."""
    try:
        import cv2  # type: ignore
    except Exception as exc:
        raise RuntimeError("OpenCV is unavailable; frame sampling cannot run") from exc

    analysis_fps = QUALITY_FPS.get(quality, QUALITY_FPS["balanced"])
    capture = cv2.VideoCapture(video_path)
    if not capture.isOpened():
        raise RuntimeError(f"Cannot open video: {video_path}")

    original_fps = float(capture.get(cv2.CAP_PROP_FPS) or 30.0)
    if not math.isfinite(original_fps) or original_fps <= 0:
        original_fps = 30.0
    total_frames = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    frame_index = 0
    next_sample_ms = 0.0
    previous_pts = -1.0

    try:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            pts = float(capture.get(cv2.CAP_PROP_POS_MSEC))
            timestamp_source = 'decoder_pts'
            if not math.isfinite(pts) or pts < 0 or (frame_index > 0 and pts <= previous_pts):
                pts = max(previous_pts + 1000 / original_fps, frame_index * 1000 / original_fps)
                timestamp_source = 'nominal_fps_fallback'
            previous_pts = pts
            if pts + 0.001 >= next_sample_ms:
                timestamp_ms = int(round(pts))
                next_sample_ms = (math.floor(pts * analysis_fps / 1000) + 1) * 1000 / analysis_fps
                if progress:
                    progress(min(1.0, frame_index / total_frames) if total_frames>0 else 0.)
                yield FrameSample(frame_index, timestamp_ms, frame, original_fps, analysis_fps, width, height, timestamp_source)
            frame_index += 1
    finally:
        capture.release()
    if progress:
        progress(1.0)
