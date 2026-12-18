"""Deterministic review cues. A cue is not a verdict, preference, or device limit."""
from __future__ import annotations

from bisect import bisect_left
from itertools import groupby
from statistics import median


def audit(keys, duration=None, beats=(), *, start=0):
    """Inspect a single track (milliseconds). Missing beat evidence remains null."""
    points, cues = [], []

    def cue(code, at, text, count=1):
        cues.append(dict(code=code, at=int(at), text=text, count=count))

    seen, invalid, duplicate, unordered = set(), [], [], []
    for row in keys:
        if (not isinstance(row, dict) or type(row.get('at')) is not int or type(row.get('pos')) is not int
                or row['at'] < 0 or not 0 <= row['pos'] <= 100):
            t = row.get('at') if isinstance(row, dict) else None
            invalid.append(t if type(t) is int and t>=start else start)
            continue
        at = row['at']
        if at in seen:
            duplicate.append(at)
        if points and at < points[-1][0]:
            unordered.append(at)
        seen.add(at)
        points.append((at, row['pos']))
    if invalid:
        cue('invalid', invalid[0], '格式错误或位置越界', len(invalid))
    if duplicate:
        cue('duplicates', duplicate[0], '时间戳重复', len(duplicate))
    if unordered:
        cue('order', unordered[0], '节点时间倒序', len(unordered))
    points = sorted(dict(points).items())
    if duration is not None:
        late = [t for t, _ in points if t > duration + 50]
        if late:
            cue('pastEnd', duration, '节点超过视频结尾', len(late))
    if not points:
        cue('empty', start, '没有有效节点')
        return dict(count=0, span=0, maxGapMs=None, medianMs=None, beatAlignment=None, cues=cues)
    times = [p[0] for p in points]
    values = [p[1] for p in points]
    span = max(values)-min(values)
    if span < 5:
        cue('flat', times[0], '几乎没有位置变化')
    intervals = [b-a for a,b in zip(times,times[1:])]
    gaps = [(t, dt) for t,dt in zip(times, intervals)]
    gaps.append((start, times[0]-start))
    if duration is not None:
        gaps.append((times[-1], duration-times[-1]))
    gap_at, gap = max(gaps, key=lambda pair:pair[1])
    if gap >= 4000:
        cue('pause', gap_at, f'最长无节点区间 {gap/1000:.1f} 秒，确认是否留白',sum(dt>=4000 for _,dt in gaps))
    sudden = [times[i] for i,dt in enumerate(intervals) if dt<100 and abs(values[i+1]-values[i])>=40]
    if sudden:
        cue('jump',sudden[0],'短间隔内出现大跨度节点',len(sudden))
    # Repeated identical high/low pairs, not just a regular musical beat.
    repeats = [(i,values[i]==values[i-2] and values[i]!=values[i-1]) for i in range(2,len(values))]
    longest = max((list(seq) for same,seq in groupby(repeats,key=lambda p:p[1]) if same),key=len,default=[])
    if len(longest)>=8:
        cue('repeat',times[longest[0][0]-2],f'连续 {len(longest)+2} 个点重复相同峰谷')
    markers = sorted(b for b in beats if type(b) in (int,float) and b>=start and (duration is None or b<=duration))
    aligned = None
    if len(markers)>=2:
        aligned = round(sum(1 for t in times if (i:=bisect_left(markers,t-95))<len(markers)
                            and markers[i]<=t+95)/len(times),4)
    return dict(count=len(times), span=span, maxGapMs=max(0,gap),
                medianMs=round(median(intervals)) if intervals else None,
                beatAlignment=aligned,cues=cues)

