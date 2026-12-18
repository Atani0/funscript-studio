"""Conservative directional evidence. A 2D intensity is not a 3D measurement."""
from __future__ import annotations
from math import atan2
from .perception_schema import clamp01


def directional_keys(perception, axis):
    if axis not in {'roll', 'sway'}:
        return []
    raw = perception.get('raw', {})
    frames = raw.get('pose', [])
    visual = raw.get('visual', [])
    keys = []
    for idx, frame in enumerate(frames):
        shot = visual[idx] if idx<len(visual) else {}
        people = frame.get('persons') or []
        if (frame.get('confidence',0)<.72 or len(people)!=1 or shot.get('scene_change')
                or shot.get('camera_motion',0)>.08):
            continue
        pts = people[0].get('keypoints',{})
        left,right = pts.get('left_shoulder'),pts.get('right_shoulder')
        if not left or not right or min(left[2],right[2])<.7:
            continue
        if abs(left[0]-right[0])<.08:
            continue
        t=int(frame['time'])
        if axis=='roll':
            value=.5 + atan2(left[1]-right[1],abs(left[0]-right[0]))*.64
        else:
            value=(left[0]+right[0])*.5
        pos=round(100*clamp01(value))
        if not keys or t-keys[-1]['at']>=100 and abs(pos-keys[-1]['pos'])>=2:
            keys.append({'at':t,'pos':pos})
    return keys if len(keys)>=4 and max(k['pos'] for k in keys)-min(k['pos'] for k in keys)>=6 else []


def evidence(perception):
    segments=perception['segments']
    audio=any(s['validity']['audio'] for s in segments)
    visual=any(s['validity']['visual'] for s in segments)
    result={'stroke':{'confidence':.82 if audio and visual else .52, 'source':
            '节奏与局部运动' if audio and visual else '仅音频' if audio else '仅局部运动'}}
    for axis in ('sway','surge','twist','roll','pitch'):
        keys=directional_keys(perception, axis)
        result[axis]={'confidence':.72 if keys else 0,
                      'source':('肩部倾角' if axis=='roll' else '人体横移') if keys else '无可靠方向证据，保留原轨'}
    return result

