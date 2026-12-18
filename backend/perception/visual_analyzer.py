from __future__ import annotations

from typing import Dict, Optional, Tuple

from .frame_sampler import FrameSample
from .perception_schema import clamp01


class VisualAnalyzer:
    def __init__(self) -> None:
        self.previous_gray = None
        self.previous_motion = 0.0

    def analyze(self, sample: FrameSample) -> Dict[str, object]:
        try:
            import cv2  # type: ignore
            import numpy as np  # type: ignore
        except Exception:
            return self._empty(sample.timestamp_ms)

        frame = sample.image
        if frame is None:
            return self._empty(sample.timestamp_ms)
        resized = cv2.resize(frame, (160, 90))
        gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
        hsv = cv2.cvtColor(resized, cv2.COLOR_BGR2HSV)
        edges = cv2.Canny(gray, 80, 160)
        edge_density = float(np.mean(edges > 0))
        saturation = float(np.mean(hsv[:, :, 1])) / 255.0
        texture_complexity = float(np.std(gray)) / 128.0
        skin_likelihood = self._skin_likelihood(resized)

        motion = 0.0
        camera = 0.0
        camera_xy = [0.0, 0.0]
        residual_xy = [0.0, 0.0]
        region = {"x": 0.35, "y": 0.35, "w": 0.3, "h": 0.3}
        scene_change = False
        if self.previous_gray is not None:
            diff = cv2.absdiff(gray, self.previous_gray)
            # Estimate camera motion only when inliers span the picture. A
            # small moving object in an empty field must not become the camera.
            flow = cv2.calcOpticalFlowFarneback(self.previous_gray, gray, None, .5, 3, 13, 3, 5, 1.2, 0)
            flow = np.nan_to_num(flow)
            dx, dy = np.median(flow[::3, ::3], axis=(0,1))
            agreement = np.mean(np.hypot(flow[...,0]-dx, flow[...,1]-dy) < .85)
            field = np.zeros_like(flow)
            if agreement >= .53 and np.hypot(dx,dy) > .35:
                camera_xy = [float(dx), float(dy)]
                camera = clamp01(float(np.hypot(dx,dy))/6)
                field[:] = [dx,dy]
                transform = np.float32([[1,0,dx],[0,1,dy]])
                aligned = cv2.warpAffine(self.previous_gray, transform, (160,90), borderMode=cv2.BORDER_REPLICATE)
                diff = cv2.absdiff(gray, aligned)
                x,y = min(30,int(abs(dx))+2),min(25,int(abs(dy))+2)
                diff[:, :x] = diff[:, -x:] = diff[:y] = diff[-y:] = 0
            residual = flow-field
            mag = np.linalg.norm(residual,axis=2)
            hist = [cv2.calcHist([g],[0],None,[32],[0,256]) for g in (gray,self.previous_gray)]
            distance = cv2.compareHist(*hist, cv2.HISTCMP_BHATTACHARYYA)
            scene_change = bool((distance > .58 and diff.mean()>28) or (diff.mean()>61 and agreement<.38))
            if not scene_change:
                mask = (diff>16) & (mag>.34)
                if np.any(mask):
                    residual_xy = [float(n) for n in np.median(residual[mask], axis=0)]
                local = np.minimum(mag,8)*np.where(diff>12,1.,.18)
                motion = clamp01(float(local.mean()*1.35 + np.mean(diff>18)*.95))
                region = self._motion_region(diff)
        smoothness = clamp01(1.0 - abs(motion - self.previous_motion))
        self.previous_gray = gray
        self.previous_motion = motion

        return {
            "time": sample.timestamp_ms,
            "available": True,
            "motion": motion,
            "camera_motion": camera, "camera_xy":camera_xy,"local_vector":residual_xy,
            "scene_change": scene_change,
            "main_motion_region": region,
            "frame_features": {
                "edge_density": clamp01(edge_density),
                "saturation": clamp01(saturation),
                "texture_complexity": clamp01(texture_complexity),
                "skin_likelihood": clamp01(skin_likelihood),
                "motion_smoothness": smoothness,
            },
        }

    def _empty(self, time_ms: int) -> Dict[str, object]:
        return {
            "time": time_ms,
            "available": False,
            "motion": 0.0,
            "scene_change": False,
            "main_motion_region": {"x": 0.35, "y": 0.35, "w": 0.3, "h": 0.3},
            "frame_features": {},
        }

    def _skin_likelihood(self, frame) -> float:
        try:
            import cv2  # type: ignore
            import numpy as np  # type: ignore
            ycrcb = cv2.cvtColor(frame, cv2.COLOR_BGR2YCrCb)
            lower = np.array([0, 133, 77], dtype=np.uint8)
            upper = np.array([255, 173, 127], dtype=np.uint8)
            mask = cv2.inRange(ycrcb, lower, upper)
            return float(np.mean(mask > 0))
        except Exception:
            return 0.0

    def _motion_region(self, diff) -> Dict[str, float]:
        try:
            import cv2  # type: ignore
            import numpy as np  # type: ignore
            _, mask = cv2.threshold(diff, 18, 255, cv2.THRESH_BINARY)
            points = cv2.findNonZero(mask)
            if points is None:
                return {"x": 0.35, "y": 0.35, "w": 0.3, "h": 0.3}
            x, y, w, h = cv2.boundingRect(points)
            height, width = diff.shape[:2]
            return {"x": x / width, "y": y / height, "w": w / width, "h": h / height}
        except Exception:
            return {"x": 0.35, "y": 0.35, "w": 0.3, "h": 0.3}
