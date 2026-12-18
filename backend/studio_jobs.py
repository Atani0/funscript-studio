"""A single bounded, cooperative local analysis slot. No serial or browser access."""
from __future__ import annotations
import os
from pathlib import Path
from threading import Event, Lock, Thread
import secrets
from learning.hybrid_generator import hybrid_generate_response
from perception.perception_engine import analyze_perception, load_perception
from generator import generate


class Cancelled(Exception):
    pass


def execute(p, ffmpeg, report):
    path = str(p['videoPath'])
    if not Path(path).is_file():
        raise ValueError('源文件已移动')
    fingerprint = Path(path).stat()
    task = p['kind']
    if task == 'quick':
        report(.1,'快速事件分析')
        result=generate(path,ffmpeg,int(p.get('durationMs',0)),progress=lambda x: report(.12+.8*x,'快速分析画面'))
        return {'funscript':result,'summary':{'actionCount':len(result['actions']),'actual':result['meta']['engine']}}
    if task not in {'hybrid','analyze','director'}:
        raise ValueError('任务类型无效')
    directory = os.environ['FUNSCRIPT_STUDIO_DATA_DIR']
    src = str(p.get('perceptionPath') or '')
    if task=='analyze' or not src:
        data=analyze_perception(path,ffmpeg,quality=p.get('quality','balanced'),output_dir=directory,
                              progress=lambda x:report(.85*x,'分析画面' if x<.79 else '音频频谱与融合'))
        src=data['perceptionPath']
        if task=='analyze':
            return {'id':data['id'],'perceptionPath':src,'summary':data['summary']}
        del data
    report(.86,'验证感知来源')
    if task=='director':
        from director.session import compare
        result=compare(path,ffmpeg,src,p,report)
    else:
        report(.89,'选择事件与合成曲线')
        result=hybrid_generate_response(video_path=path,ffmpeg_path=ffmpeg,perception_path=src,
                    dataset_name=str(p.get('datasetName','')),mode=str(p.get('mode','hybrid')),
                    style=str(p.get('style','balanced')),axis=p.get('axis','stroke'),
                    intensify_rounds=max(0,min(5,int(p['intensifyRounds']))) if p.get('intensifyRounds') is not None else None,
                    smooth_rounds=max(0,min(5,int(p.get('smoothRounds',0)))))
    if task=='hybrid' and p.get('styleRef'):
        from learning.preferences import apply_style
        from generation.quality_metrics import evaluate_actions
        report(.94,'参考已选择的个人风格')
        script=result['funscript']
        data=load_perception(src)
        script['actions']=apply_style(script['actions'],data,p['axis'],p['datasetName'],p['styleRef'],path)
        beats=[e['time'] for e in data.get('raw',{}).get('audio',{}).get('events',[]) if e['type']=='beat']
        metrics=evaluate_actions(script['actions'],beats)
        from generation.script_audit import audit
        metrics['audit']=audit(script['actions'],data['duration'],beats)
        result['summary'].update(personal=True,actionCount=len(script['actions']),quality=metrics,
            avgIntervalMs=metrics['avg_interval_ms'],beatAlignmentRate=metrics['beat_alignment_rate'],
            amplitudeVariance=metrics['amplitude_variance'])
    end=Path(path).stat()
    if (end.st_mtime_ns,end.st_size)!=(fingerprint.st_mtime_ns,fingerprint.st_size):
        raise ValueError('分析期间视频已改变')
    result['perceptionPath']=src
    return result


class Jobs:
    def __init__(self):
        self.lock=Lock()
        self.records={}

    def request(self,action,payload,ffmpeg):
        with self.lock:
            if action=='start':
                if any(s['state']=='busy' for s in self.records.values()):
                    raise RuntimeError('上一项分析尚未退出，请稍后重试')
                key=secrets.token_hex(12)
                self.records={k:v for k,v in list(self.records.items())[-2:]}
                self.records[key]=dict(state='busy',progress=0,label='准备分析',cancel=Event())
                Thread(target=self._run,args=(key,payload,ffmpeg),daemon=True).start()
                return {'id':key}
            key=payload['id']
            row=self.records[key]
            if action=='cancel':
                row['cancel'].set()
            elif action!='poll':
                raise ValueError('任务操作无效')
            data={k:v for k,v in row.items() if k!='cancel'}
            if data['state']!='busy':
                self.records.pop(key,None)
            return data

    def _run(self,key,payload,ffmpeg):
        row=self.records[key]
        def report(fraction,label):
            if row['cancel'].is_set():
                raise Cancelled()
            with self.lock:
                row.update(progress=round(fraction,3),label=label)
        try:
            report(.001,'初始化')
            result=execute(payload,ffmpeg,report)
            report(1,'完成')
            with self.lock:
                row.update(state='done',result=result)
        except Cancelled:
            with self.lock:
                row.update(state='cancelled',label='已取消')
        except Exception as exc:
            with self.lock:
                row.update(state='error',label=str(exc) or type(exc).__name__)


jobs=Jobs()

