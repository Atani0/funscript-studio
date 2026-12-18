"""Local library CLI. No enrollment, device access, training or in-place export."""
from __future__ import annotations

import argparse
from collections import Counter
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import studio_assistant as assistant
from media_shelf import enrich, link
from learning.data_contract import dataset_name


def reader(file):
    db = sqlite3.connect(file.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA query_only=ON')
    return closing(db)


def query(folder, dataset):
    with reader(folder / 'media.sqlite3') as db:
        rows = [dict(x) for x in db.execute('SELECT * FROM videos WHERE hidden=0 ORDER BY last DESC, added DESC')]
    style = folder / 'learning.sqlite3'
    if not style.exists():
        return enrich(rows, None, dataset)
    with reader(style) as other:
        return enrich(rows, other, dataset)


def stats(rows):
    return {'count': len(rows), 'favorites': sum(r['favorite'] for r in rows),
            'played': sum(bool(r['plays']) for r in rows),
            'resume': sum(bool(r['position']) for r in rows),
            'videoStars': Counter(r['score'] for r in rows),
            'scriptStars': Counter(r['scriptScore'] for r in rows),
            'likedTags': Counter(t for r in rows if r['score'] >= 4 for t in r['tags']).most_common(20),
            'axes': Counter(a for r in rows for a in r['axes'])}


FILTERS = {
    'all': lambda x: True,
    'unwatched': lambda x: not x['plays'],
    'favorite': lambda x: x['favorite'],
    'resume': lambda x: x['position'],
    'missing': lambda x: not x['axes'],
    'review': lambda x: x['issues'],
    'redo': lambda x: x['score'] >= 4 and ('stroke' not in x['axes'] or 0 < x['scriptScore'] <= 2),
    'duplicate': lambda x: x['duplicate'],
}


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('task', choices=['list', 'stats', 'review', 'study', 'generate'])
    p.add_argument('--data', type=Path, required=True, help='Personal profile data directory')
    p.add_argument('--dataset', default='default')
    p.add_argument('--filter', choices=FILTERS, default='all')
    p.add_argument('--tag')
    p.add_argument('--paths', action='store_true', help='Include local filenames (list only)')
    p.add_argument('--id', action='append', default=[])
    p.add_argument('--out', type=Path, help='New output directory')
    p.add_argument('--mode', choices=assistant.MODES, default='hybrid')
    p.add_argument('--ffmpeg')
    opt = p.parse_args(argv)
    try:
        items = query(opt.data, dataset_name(opt.dataset))
        rows = [x for x in items if FILTERS[opt.filter](x) and (not opt.tag or opt.tag in x['tags'])]
        if opt.id:
            by_id = {x['id']: x for x in rows}
            if len(opt.id) != len(set(opt.id)) or not set(opt.id).issubset(by_id):
                p.error('ID unavailable, duplicated or outside filter')
            rows = [by_id[key] for key in opt.id]
        if opt.task in ('stats', 'list'):
            fields = ['id', 'online', 'duration', 'axes', 'score', 'scriptScore', 'tags', 'plays',
                      'position', 'favorite', 'sample', 'duplicate'] + (['path'] if opt.paths else [])
            result = stats(rows) if opt.task == 'stats' else [
                {**{k: x[k] for k in fields}, 'issueCount': len(x['issues'])} for x in rows]
            print(json.dumps(result, ensure_ascii=False))
            return 0
        if not opt.id or not opt.out or opt.out.exists():
            p.error('Pass one or more explicit --id values and a new --out directory')
        for row in rows:
            f = Path(row['path'])
            if not row['online'] or link(f) or not f.is_file() or f.resolve() != f:
                p.error('Offline or changed path: ' + row['id'])
            st = f.stat()
            if str(st.st_mtime_ns) != row['stamp'] or st.st_size != row['size']:
                p.error('Media changed. Rescan before processing: ' + row['id'])
        if opt.task != 'review' and opt.ffmpeg and not Path(opt.ffmpeg).is_file():
            p.error('Invalid FFmpeg path')
        opt.out.mkdir(parents=True, exist_ok=False)
        failed = 0
        for row in rows:
            args = [opt.task, row['path'], '--out', str(opt.out / row['id']), '--mode', opt.mode]
            if opt.ffmpeg:
                args += ['--ffmpeg', opt.ffmpeg]
            failed += assistant.main(args)
        return int(bool(failed))
    except (ValueError, OSError, sqlite3.Error) as exc:
        p.error(str(exc))


if __name__ == '__main__':
    raise SystemExit(main())
