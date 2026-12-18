"""Run with the portable package's Python: portable_smoke.py <resources/app>.

Uses generated media only. Does not access user videos, datasets, or serial ports.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def main():
    root = Path(sys.argv[1]).resolve()
    sys.path.insert(0, str(root / "backend"))
    from perception.perception_engine import analyze_perception
    from learning.hybrid_generator import hybrid_generate
    from learning.training_dataset import scan_directory
    from learning.training_service import train_dataset, active_training_dir
    import cv2
    import numpy

    ffmpeg = root / "node_modules" / "ffmpeg-static" / "ffmpeg.exe"
    with tempfile.TemporaryDirectory(prefix="funscript-personal-smoke-") as folder:
        data = Path(folder)
        os.environ["FUNSCRIPT_STUDIO_DATA_DIR"] = str(data)
        media = data / "synthetic.mp4"
        subprocess.run([
            str(ffmpeg), "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", "testsrc2=size=160x90:rate=10",
            "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
            "-t", "4", "-c:v", "mpeg4", "-c:a", "aac", str(media),
        ], check=True, timeout=30, creationflags=0x08000000 if os.name == "nt" else 0)
        perception = analyze_perception(str(media), str(ffmpeg), quality="fast", output_dir=data)
        result = hybrid_generate(str(media), str(ffmpeg), perception_path=perception["perceptionPath"])
        assert perception["raw"]["visual"] and perception["segments"]
        assert result["actions"]
        assert all(0 <= action["pos"] <= 100 for action in result["actions"])
        assert perception['version'] == '2.0'
        assert all(not frame['persons'] for frame in perception['raw']['pose']), 'portable without pose model must not invent people'
        script = {'version': '1.0', 'actions': [{'at':i*250,'pos':20 if i%2 else 80} for i in range(16)]}
        for suffix in ['', '.pitch']:
            media.with_name(media.stem + suffix + '.funscript').write_text(json.dumps(script), encoding='utf-8')
        scan_directory('smoke', str(data))
        report = train_dataset('smoke', str(ffmpeg))
        assert report['axes'] == ['pitch','stroke']
        learned = hybrid_generate(str(media), str(ffmpeg), perception_path=perception['perceptionPath'], dataset_name='smoke', mode='learned_hybrid')
        assert learned['meta'].get('usedLearnedProfile'), learned.get('meta')
        print(json.dumps({
            "status": "PASS", "python": sys.version.split()[0], "opencv": cv2.__version__,
            "numpy": numpy.__version__, "frames": len(perception["raw"]["visual"]),
            "segments": len(perception["segments"]), "actions": len(result["actions"]),
            'trainedAxes': report['axes'], 'learnedActions': len(learned['actions']),
        }))


if __name__ == "__main__":
    main()
