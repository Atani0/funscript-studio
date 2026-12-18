"""One-shot, local review assistant. No server, catalog mutation or device access."""
from __future__ import annotations
import argparse
from collections import Counter, defaultdict
from statistics import mean
import json
import os
from pathlib import Path
import sys
import tempfile

# Bundled Python in the portable build uses an isolated ._pth.
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from generation.script_audit import audit
from learning.data_contract import AXES, infer_axis

VIDEO = set('.mp4 .mkv .webm .mov .avi .m4v .flv .ts .m2ts .mts .vob .mpg .mpeg .wmv .asf'.split())
MODES = {'hybrid': ('hybrid', 'balanced'), 'hybrid_plus3': ('hybrid_plus3', 'balanced'),
         'energetic': ('hybrid', 'energetic'), 'beat_matched': ('hybrid', 'beat_matched')}
AXIS_NAMES = dict(zip(AXES, ('升降', '前后', '左右', '旋转', '侧倾', '俯仰')))


def pairs(video, *, required=True):
    wanted = {(video.stem + ('.'+a if a != 'stroke' else '') + '.funscript').casefold(): a for a in AXES}
    tracks = {}
    for p in video.parent.iterdir():
        key = wanted.get(p.name.casefold())
        if key and p.is_file() and not p.is_symlink():
            if key in tracks:
                raise ValueError('存在仅大小写不同的脚本，无法确定配对')
            tracks[key] = p
    if required and not tracks:
        raise ValueError('没有同名脚本')
    return tracks


def read_script(path):
    if path.stat().st_size > 32 * 1024**2:
        raise ValueError('单个脚本超过 32 MiB，请分段复核')
    doc = json.loads(path.read_text(encoding='utf-8-sig'))
    if not isinstance(doc, dict) or not isinstance(doc.get('actions'), list):
        raise ValueError('缺少 actions 数组')
    return doc['actions']


def report_track(axis, keys, data=None):
    events = data['raw']['audio'].get('events', []) if data else []
    beats = sorted(e['time'] for e in events if e['type'] == 'beat')
    check = audit(keys, data['duration'] if data else None, beats)
    result = dict(axis=axis, audit=check)
    if data and keys and not any(c['code'] in {'invalid','order','duplicates','pastEnd'} for c in check['cues']):
        from director.session import evaluate
        measurements = evaluate(keys, beats, sorted(e['time'] for e in events), data['segments'])
        result['comparison'] = {k:measurements[k] for k in ('reversalToEventMs','staticMovement','repetition')}
    return result


def time_summary(data, scripts, step=10000):
    """Review windows only. These boundaries never seed generated action times."""
    duration = data['duration']
    segments, points = defaultdict(list), defaultdict(list)
    for seg in data['segments']:
        segments[seg['start']//step].append(seg)
    for axis, actions in scripts.items():
        for a in actions:
            if (isinstance(a,dict) and type(a.get('at')) is int and 0<=a['at']<=duration
                    and type(a.get('pos')) is int and 0<=a['pos']<=100):
                points[min(duration-1,a['at'])//step,axis].append(a['pos'])
    out=[]
    for start in range(0,duration,step):
        part = segments[start//step]
        def measure(channel, key):
            values=[s[channel][key] for s in part if s['validity'][channel]]
            return round(mean(values),3) if values else None
        tracks={}
        for axis in scripts:
            pos=points[start//step,axis]
            tracks[axis]=dict(count=len(pos),span=max(pos)-min(pos) if pos else None)
        out.append(dict(start=start,end=min(duration,start+step),motion=measure('visual','motion_intensity'),
                        onset=measure('audio','onset_strength'),tracks=tracks))
    return out


def write_new(path, value):
    with path.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)


def process(path, opt, ffmpeg):
    if opt.task == 'review':
        scripts = {infer_axis(str(path)): path} if path.suffix.lower()=='.funscript' else pairs(path)
        return dict(tracks=[report_track(axis, read_script(p)) for axis,p in scripts.items()])

    from studio_jobs import execute
    from perception.perception_engine import load_perception
    if opt.task == 'study':
        scripts = {axis:read_script(p) for axis,p in pairs(path,required=False).items()}
    mode, style = MODES[opt.mode]
    result = execute(dict(kind='analyze' if opt.task=='study' else 'hybrid',
                          videoPath=str(path), axis='stroke', mode=mode, style=style),
                     ffmpeg, lambda *_: None)
    data = load_perception(result['perceptionPath'])
    summary = {k:data['summary'].get(k) for k in ('style','avgMotion','audioMode','poseAvailable')}
    summary.update(audioAvailable=bool(data['raw']['audio'].get('available')),
                   videoAvailable=bool(data['raw']['visual']), warningCount=len(data.get('errors',[])))
    if opt.task == 'study':
        return dict(duration=data['duration'], perception=summary, windows=time_summary(data, scripts),
                    tracks=[report_track(a, keys, data) for a,keys in scripts.items()])

    if result['summary'].get('fallbackReason'):
        raise ValueError('生成降级，未写入脚本：'+result['summary']['fallbackReason'])
    doc = result['funscript']
    track = report_track('stroke', doc['actions'], data)
    check = track['audit']
    if not check['span'] or any(c['code'] in {'invalid','order','duplicates','pastEnd'} for c in check['cues']):
        raise ValueError('没有有效运动或节点结构不合格，未写入脚本')
    dest = opt.out / (path.stem+'.funscript')
    write_new(dest, {k:doc[k] for k in ('version','range','inverted','actions')})
    return dict(duration=data['duration'], perception=summary, output=dest.name,
                engine=result['summary']['actual'], tracks=[track], windows=time_summary(data, {'stroke':doc['actions']}))


def markdown(report):
    lines = ['# 本地脚本复核', '', '输入 {} 项 · 失败 {} 项 · {} 条轨道需要回看'.format(
        len(report['files']),report['failed'],report['flaggedTracks']),
        '', '提示用于定位，不等同于好坏；— 表示没有足够证据。不会自动打星或训练。']
    for row in report['files']:
        lines.extend(['', '## '+row['name'], ''])
        if 'error' in row:
            lines.append('未完成：'+row['error'])
            continue
        if not row['tracks']:
            lines.append('没有同名脚本，只分析视频。请勿将画面特征当作个人风格偏好。')
        if row.get('perception',{}).get('warningCount'):
            lines.append('感知分析存在警告，需核对音频与画面可用性。')
        for t in row['tracks']:
            a = t['audit']
            beat = '—' if a['beatAlignment'] is None else f"{a['beatAlignment']:.0%}"
            lines.append(f"- {AXIS_NAMES[t['axis']]}：{a['count']} 点，跨度 {a['span']}，"
                         f"间隔中位 {a['medianMs'] or '—'} ms，贴拍 {beat}")
            comp=t.get('comparison')
            if comp and comp['reversalToEventMs'] is not None:
                lines.append(f"  - 换向到最近音频事件的中位差 {comp['reversalToEventMs']} ms")
            for c in a['cues']:
                secs, ms = divmod(c['at'], 1000)
                lines.append(f"  - {secs//60:02}:{secs%60:02}.{ms:03}　{c['text']} × {c['count']}")
    return '\n'.join(lines)+'\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('task',choices=['review','study','generate'])
    parser.add_argument('input',type=Path,help='A file or a single folder (not recursive)')
    parser.add_argument('--out',required=True,type=Path,help='New directory; existing paths refused')
    parser.add_argument('--mode',choices=MODES,default='hybrid')
    parser.add_argument('--ffmpeg',default=os.getenv('FFMPEG_PATH') or str(
        HERE.parent/'node_modules'/'ffmpeg-static'/('ffmpeg.exe' if os.name=='nt' else 'ffmpeg')))
    opt = parser.parse_args(argv)
    root = opt.input.resolve()
    if root.is_dir():
        files = sorted((p for p in root.iterdir() if p.is_file() and not p.is_symlink() and
                        (p.suffix.lower()=='.funscript' if opt.task=='review' else p.suffix.lower() in VIDEO)),
                       key=lambda p:p.name.casefold())
    elif root.is_file() and (root.suffix.lower() in VIDEO or
                            opt.task=='review' and root.suffix.lower()=='.funscript'):
        files = [root]
    else:
        files = []
    if not files:
        parser.error('No supported input files')
    if opt.task!='review' and not Path(opt.ffmpeg).is_file():
        parser.error('FFmpeg not found; pass --ffmpeg <file>')
    if opt.out.exists():
        parser.error('--out must be a new folder')
    opt.out.mkdir(parents=True,exist_ok=False)
    report = dict(task=opt.task, mode=opt.mode if opt.task=='generate' else None,
                  files=[], failed=0, flaggedTracks=0)
    stems = Counter(p.stem.casefold() for p in files)
    original = os.environ.get('FUNSCRIPT_STUDIO_DATA_DIR')
    try:
        for i,p in enumerate(files,1):
            print(f'[{i}/{len(files)}] {opt.task}', flush=True)
            row = dict(name=p.name)
            try:
                if opt.task!='review' and stems[p.stem.casefold()]!=1:
                    raise ValueError('同名视频不止一个，请单独指定文件')
                with tempfile.TemporaryDirectory(prefix='studio-review-') as tmp:
                    os.environ['FUNSCRIPT_STUDIO_DATA_DIR'] = tmp
                    row.update(process(p, opt, str(Path(opt.ffmpeg).resolve())))
                report['flaggedTracks'] += sum(bool(t['audit']['cues']) for t in row['tracks'])
            except Exception as exc:
                row['error'] = str(exc)[:320] or type(exc).__name__
                report['failed'] += 1
            report['files'].append(row)
    finally:
        if original is None:
            os.environ.pop('FUNSCRIPT_STUDIO_DATA_DIR', None)
        else:
            os.environ['FUNSCRIPT_STUDIO_DATA_DIR'] = original
    write_new(opt.out/'review.json', report)
    with (opt.out/'复核报告.md').open('x',encoding='utf-8') as out:
        out.write(markdown(report))
    return 1 if report['failed'] else 0


if __name__ == '__main__':
    raise SystemExit(main())
