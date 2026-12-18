"""Timestamped, mono RMS observations. Silence is a measurement, not a missing row."""
from __future__ import annotations
import math
import re
import subprocess
import tempfile

AUDIO_EXTRACTOR_VERSION = "rms-pts-v2"
_TIME = re.compile(r"pts_time:([-+\d.eE]+)")
_RMS = re.compile(r"^lavfi\.astats\.Overall\.RMS_level=(\S+)")


def parse_rms_lines(lines, step_ms=100):
    timestamp = None
    for line in lines:
        match = _TIME.search(line)
        if match:
            timestamp = round(float(match[1]) * 1000)
        match = _RMS.match(line.strip())
        if not match or timestamp is None:
            continue
        try:
            db = float(match[1])
        except ValueError:
            db = float('nan')
        valid = math.isfinite(db) or db == -math.inf
        value = max(0.0, min(1.0, (db + 65.0) / 65.0)) if math.isfinite(db) else 0.0
        # Retain the part of a pre-roll window that overlaps the media timeline.
        if timestamp + step_ms > 0:
            yield {"time": max(0, timestamp), "end": timestamp + step_ms, "rms": value, "valid": valid}
        timestamp = None


def read_rms_timeline(video_path: str, ffmpeg_path: str, step_ms: int = 100):
    step_ms = max(10, min(1000, int(step_ms)))
    samples_per_frame = round(44100 * step_ms / 1000)
    # Overall only: astats' per-channel values used to duplicate every time point.
    filters = (f"aformat=channel_layouts=mono,aresample=44100,asetnsamples=n={samples_per_frame}:p=0,"
               "astats=metadata=1:reset=1,ametadata=mode=print:key=lavfi.astats.Overall.RMS_level:file=-")
    command = [ffmpeg_path, '-hide_banner', '-nostdin', '-v', 'error', '-i', video_path,
               '-map', '0:a:0', '-vn', '-af', filters, '-f', 'null', '-']
    with tempfile.TemporaryFile() as errors:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors, text=True,
                                   encoding='utf-8', errors='replace')
        try:
            observations = list(parse_rms_lines(process.stdout, step_ms))
            if process.wait() != 0:
                errors.seek(0)
                raise RuntimeError(errors.read(3000).decode('utf-8', 'replace').strip() or '音轨不可读取')
            return observations
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
            process.stdout.close()
