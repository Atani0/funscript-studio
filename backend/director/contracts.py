"""Capability boundary: no paths, I/O requests, axis commands, scripts or model code in proposals."""
from __future__ import annotations
import hashlib
import json
import math
from typing import Protocol

SCHEMA = 'studio.director/1'
CHOICES = {'focus':{'rhythm','local','subject','rest'},'direction':{'auto','rise','fall'},
           'rhythm':{'natural','beat','sparse'}}
FIELDS = {'start','end','confidence',*CHOICES}


class Director(Protocol):
    def propose(self, context:dict) -> dict: ...


def source_id(perception):
    fingerprint=perception.get('source_fingerprint') or {}
    if not fingerprint.get('path') or not fingerprint.get('mtime_ns'):
        raise ValueError('缺少片源标识，请重新分析')
    return hashlib.sha256(json.dumps(fingerprint,sort_keys=True).encode()).hexdigest()[:24]


def validate(proposal, context):
    if not isinstance(proposal,dict) or set(proposal)!={'version','source','segments'}:
        raise ValueError('建议只能包含版本、来源和片段')
    if proposal['version']!=SCHEMA or proposal['source']!=context['source']:
        raise ValueError('建议与本次感知来源不一致')
    segments=proposal['segments']
    if not isinstance(segments,list) or not 1<=len(segments)<=4096:
        raise ValueError('建议片段数量无效')
    prev_end=context['start']
    for seg in segments:
        if not isinstance(seg,dict) or set(seg)!=FIELDS:
            raise ValueError('片段不能包含命令或其他额外字段')
        a,b=seg['start'],seg['end']
        if type(a)!=int or type(b)!=int or not prev_end<=a<b<=context['end']:
            raise ValueError('导演区间越界、重叠或顺序错误')
        if any(not isinstance(seg[k],str) or seg[k] not in v for k,v in CHOICES.items()):
            raise ValueError('未知的导演建议类型')
        c=seg['confidence']
        if type(c) not in (float,int) or not math.isfinite(c) or not 0<=c<=1:
            raise ValueError('建议置信度无效')
        prev_end=b
    return segments


class OfflineRules:
    def propose(self,context):
        segments=[]
        for part in context['windows']:
            if max(part['pulse'],part['local'],part['body'])<.075:
                focus='rest'
            elif part['body']>max(.25,part['local']):
                focus='subject'
            elif part['pulse']>=.3 and part['pulse']>=part['local']:
                focus='rhythm'
            else:
                focus='local'
            segments.append({'start':part['start'],'end':part['end'],'focus':focus,
                     'confidence':.76 if part['observed'] else .15,'direction':'auto',
                     'rhythm':'beat' if part['beat'] else 'sparse' if focus=='rest' else 'natural'})
        return {'version':SCHEMA,'source':context['source'],'segments':segments}

