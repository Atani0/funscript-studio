"""End-to-end smoke test for the learning chain:
scan dataset -> train (auto-fill perception) -> learned_hybrid generation.
Runs against the real HTTP backend using the embedded Python + ffmpeg.exe.
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKSPACE = ROOT.parents[1]
EMBED_PY = WORKSPACE / "embed-python" / "python.exe"
FFMPEG = WORKSPACE / "portable-build" / "resources" / "app" / "node_modules" / "ffmpeg-static" / "ffmpeg.exe"

tmp = Path(tempfile.mkdtemp(prefix="fslearn_smoke_"))
data_dir = tmp / "data"
samples_dir = tmp / "samples"
samples_dir.mkdir(parents=True)

# 1. Two short test videos with visible motion.
for name, rate in [("sample_a.mp4", "8"), ("sample_b.mp4", "8")]:
    subprocess.run(
        [str(FFMPEG), "-y", "-f", "lavfi", "-i", f"testsrc2=size=640x360:rate={rate}:duration=6",
         "-f", "lavfi", "-i", "sine=frequency=220:duration=6",
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest",
         str(samples_dir / name)],
        check=True, capture_output=True,
    )

# 2. Matching template funscripts with distinct action patterns.
def write_script(video: str, positions):
    actions = [{"at": i * 500, "pos": p} for i, p in enumerate(positions)]
    (samples_dir / video.replace(".mp4", ".funscript")).write_text(
        json.dumps({"version": "1.0", "actions": actions}), encoding="utf-8")

write_script("sample_a.mp4", [10, 90] * 12)
write_script("sample_b.mp4", [30, 70, 50, 85] * 6)

# 3. Start the real backend.
env = dict(os.environ, FUNSCRIPT_STUDIO_DATA_DIR=str(data_dir))
proc = subprocess.Popen(
    [str(EMBED_PY), str(ROOT / "backend" / "main.py"), "--host", "127.0.0.1", "--port", "0", "--ffmpeg", str(FFMPEG)],
    stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env,
)
try:
    line = proc.stdout.readline()
    info = json.loads(line)
    base = info["endpoint"]
    token = info["token"]

    def api(path, payload):
        req = urllib.request.Request(
            base + path,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json", "X-Funscript-Token": token},
        )
        with urllib.request.urlopen(req, timeout=300) as resp:
            return json.loads(resp.read().decode("utf-8"))

    scan = api("/api/learning/dataset/scan", {"datasetName": "default", "directory": str(samples_dir)})
    print("SCAN:", json.dumps(scan, ensure_ascii=False))
    assert len(scan.get("dataset", {}).get("examples", [])) >= 2, "scan should find 2 samples"

    train = api("/api/learning/train", {"datasetName": "default"})
    print("TRAIN:", json.dumps(train, ensure_ascii=False))
    assert train.get("ok"), "train failed"
    assert train.get("examples") == 2
    assert not train.get("perceptionErrors"), f"perception errors: {train.get('perceptionErrors')}"
    profile = data_dir / "training_datasets" / "default" / "learned_profile.json"
    index = data_dir / "training_datasets" / "default" / "similarity_index.json"
    assert profile.exists(), "learned_profile.json missing"
    assert index.exists(), "similarity_index.json missing"

    gen = api("/api/generate/hybrid", {
        "videoPath": str(samples_dir / "sample_a.mp4"),
        "mode": "learned_hybrid",
        "style": "balanced",
        "datasetName": "default",
        "axis": "stroke",
    })
    summary = gen.get("summary", {})
    actions = gen.get("funscript", {}).get("actions", [])
    print("GENERATE actions:", len(actions), "summary:", json.dumps(summary, ensure_ascii=False))
    assert actions, "no actions generated"
    print("TEMPLATE_ACTIONS:", summary.get("templateActions"))

    # Custom rounds path: intensify 3 + smooth 2 on plain hybrid.
    gen2 = api("/api/generate/hybrid", {
        "videoPath": str(samples_dir / "sample_a.mp4"),
        "mode": "hybrid", "style": "energetic", "axis": "stroke",
        "intensifyRounds": 3, "smoothRounds": 2,
    })
    s2 = gen2.get("summary", {})
    print("CUSTOM summary:", json.dumps(s2, ensure_ascii=False))
    assert gen2.get("funscript", {}).get("actions"), "custom generation produced no actions"
    assert s2.get("intensifyRounds") == 3 and s2.get("smoothRounds") == 2, "custom rounds not echoed"

    print("SMOKE_OK")
finally:
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
    err = proc.stderr.read()
    if err.strip():
        print("--- backend stderr (tail) ---")
        print("\n".join(err.splitlines()[-15:]))
