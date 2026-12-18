"""Only the local planner can convert segment suggestions into timed keys."""
from __future__ import annotations
from bisect import bisect_left, bisect_right
from statistics import median
import random
import re
import subprocess
from generation.quality_metrics import evaluate_actions
from learning.hybrid_generator import hybrid_generate
from learning.preferences import apply_style
from perception.perception_engine import load_perception
from .contracts import OfflineRules, source_id, validate, SCHEMA


def context_for(data,start,end):
    windows=[]
    group=[]
    def flush():
        if not group:
            return
        def peak(key,field):
            return max(row[key].get(field,0) for row in group)
        windows.append({'start':max(start,group[0]['start']),'end':min(end,group[-1]['end']),
            'pulse':max(peak('audio','onset_strength'),peak('audio','beat_strength')),
            'local':peak('visual','motion_intensity'),'body':peak('visual','body_motion_overall'),
            'beat':peak('audio','beat_strength')>.42,
            'observed':any(any(row.get('validity',{}).values()) for row in group)})
        group.clear()
    for seg in data['segments']:
        if seg['start']>=end or seg['end']<=start:
            continue
        if group and (seg['visual']['scene_change'] or seg['start']-group[0]['start']>=4000):
            flush()
        group.append(seg)
    flush()
    return dict(start=start,end=end,source=source_id(data),windows=windows)


def frame_pts(ffmpeg,path,start,end,report):
    cmd=[ffmpeg,'-nostdin','-v','error','-i',path,'-map','0:v:0','-c:v','copy','-f','framecrc','-']
    result=[]
    unit=0
    proc=subprocess.Popen(cmd,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='ascii',errors='ignore')
    try:
        for n,line in enumerate(proc.stdout):
            if n%2048==0:
                report(.90,'对齐帧时间与节拍')
            m=re.match(r'#tb 0:\s*(\d+)/(\d+)',line)
            if m:
                unit=1000*int(m[1])/int(m[2])
            if line.startswith('0,') and unit:
                stamp=round(int(line.split(',',3)[2])*unit)
                if start<=stamp<end:
                    result.append(stamp)
            if len(result)>1500000:
                raise ValueError('帧索引过大，请缩短重做区间')
        if proc.wait()!=0:
            raise ValueError('无法核验时间戳，未生成导演稿')
        return sorted(set(result))
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        proc.stdout.close()


def nearest(values,t,tolerance):
    i=bisect_left(values,t)
    candidate=min(values[max(0,i-1):i+1], key=lambda x:abs(t-x),default=t)
    return candidate if abs(candidate-t)<=tolerance else t


def direct(keys,segments,frames,beats):
    out=[]
    starts=[s['start'] for s in segments]
    seen=set()
    for key in keys:
        time=key['at']
        i=bisect_right(starts,time)-1
        seg=segments[i] if i>=0 else None
        if not seg or time>=seg['end'] or seg['confidence']<.5:
            out.append(key)
            continue
        focus=seg['focus']
        if focus=='rest':
            if i not in seen:
                for t in {seg['start'],seg['end']-1}:
                    out.append({'at':t,'pos':50})
                seen.add(i)
            continue
        pos=key['pos']-50
        if seg['rhythm']=='beat' and pos:
            time=nearest(beats,time,70)
        if out and seg['rhythm']=='sparse' and time-out[-1]['at']<340 and pos:
            continue
        # Direction is a single initial preference, not an actuator instruction.
        if i not in seen and pos and seg['direction']!='auto':
            pos=abs(pos)*(1 if seg['direction']=='rise' else -1)
        if pos:
            seen.add(i)
        gain={'subject':1.06,'local':.94,'rhythm':1.04}[focus]
        time=nearest(frames,time,45)
        time=max(seg['start'],min(time,seg['end']-1))
        out.append({'at':time,'pos':min(100,max(0,round(50+pos*gain)))})
    # Resolve near-collisions after snapping and hold rests even if no keys existed.
    for i,s in enumerate(segments):
        if s['focus']=='rest' and i not in seen and s['confidence']>=.5:
            out.extend([{'at':s['start'],'pos':50},{'at':s['end']-1,'pos':50}])
    merged=[]
    for key in sorted(out,key=lambda k:k['at']):
        if merged and key['at']-merged[-1]['at']<65:
            continue
        merged.append(key)
    return merged


def evaluate(keys,beats,events,segs):
    q=evaluate_actions(keys,beats)
    turning=[b['at'] for a,b,c in zip(keys,keys[1:],keys[2:]) if (b['pos']-a['pos'])*(c['pos']-b['pos'])<0]
    errors=[abs(nearest(events,t,float('inf'))-t) for t in turning] if events else []
    start=[s['start'] for s in segs]
    quiet=set()
    def still(s):
        return (any(s.get('validity',{}).values()) and s['visual']['motion_intensity']<.045
            and s['visual']['body_motion_overall']<.045 and s['audio']['onset_strength']<.05
            and s['audio']['beat_strength']<.05)
    stationary={i for i,s in enumerate(segs) if still(s)}
    for a,b in zip(keys,keys[1:]):
        if abs(a['pos']-b['pos'])<4:
            continue
        for i in range(max(0,bisect_right(start,a['at'])-1),bisect_left(start,b['at'])):
            if i in stationary:
                quiet.add(i)
    return dict(reversalToEventMs=round(median(errors),1) if errors else None,
                beatAlignment=q['beat_alignment_rate'] if beats else None,
                staticMovement=round(len(quiet)/len(stationary),4) if stationary else None,
                repetition=q['mechanical_repetition_score'],count=len(keys))


def compare(path,ffmpeg,src,p,report,provider=None):
    if p.get('axis')!='stroke':
        raise ValueError('导演盲比只支持升降轨，不推测其他方向')
    data=load_perception(src)
    duration=int(data['duration'])
    lower,upper=p.get('range',[0,duration])
    if type(lower)!=int or type(upper)!=int or lower<0 or upper>duration+250 or upper-lower<500:
        raise ValueError('导演区间须在片内且至少 0.5 秒')
    end=min(duration,upper)
    ctx=context_for(data,lower,end)
    supplied=p.get('proposal')
    raw=supplied if supplied is not None else (provider or OfflineRules()).propose(ctx)
    suggestions=validate(raw,ctx)
    events=data.get('raw',{}).get('audio',{}).get('events',[])
    beats=sorted(e['time'] for e in events if e['type']=='beat' and lower<=e['time']<end)
    references=sorted(e['time'] for e in events if lower<=e['time']<end)
    def run(mode):
        value=hybrid_generate(path,ffmpeg,src,mode=mode)
        if value['meta'].get('fallbackReason'):
            raise ValueError('对照组发生降级，请使用普通模式：'+value['meta']['fallbackReason'])
        return value['actions']
    improved=run('hybrid')
    frames=frame_pts(ffmpeg,path,lower,end,report)
    if not frames:
        raise ValueError('区间内找不到有效帧')
    def clip(keys):
        return [k for k in keys if lower<=k['at']<end]
    base=clip(improved)
    if not base or not any(k['pos']!=50 for k in base):
        raise ValueError('所选区间缺少可复核的动作证据，不改原轨')
    report(.92,'生成导演对照')
    revised=direct(base,suggestions,frames,beats)
    revised=apply_style(revised,data,'stroke',p.get('datasetName','default'),p.get('styleRef'),path)
    report(.95,'生成旧版对照')
    legacy=clip(run('legacy_hybrid'))
    if not legacy:
        legacy=[dict(at=lower,pos=50),dict(at=end-1,pos=50)]
    report(.98,'比较静止段与换向')
    segments=[s for s in data['segments'] if lower<=s['start']<end]
    variants=[{'name':name,'actions':keys,'metrics':evaluate(keys,beats,references,segments)}
              for name,keys in [('旧混合',legacy),('本地基线',base),('导演建议' if supplied else '模拟导演',revised)]]
    random.SystemRandom().shuffle(variants)
    return {'range':[lower,end],'variants':variants,'proposals':suggestions,
            'summary':{'source':ctx['source'],'version':SCHEMA,'provider':'import' if supplied else 'rules',
                       'frames':len(frames),'segments':len(suggestions),'warnings':data.get('errors',[])}}

