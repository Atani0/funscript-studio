import {sanitizeActions} from '../core/funscript_model';
import type {Funscript,AxisName,FunscriptAction as Key} from '../core/types';
export type Variant={name:string;actions:Key[];metrics?:Record<string,unknown>};
export type TaskResult={
  perceptionPath?:string;id?:string;funscript?:Funscript;summary:Record<string,unknown>;
  variants?:Variant[];proposals?:Record<string,unknown>[];range?:[number,number]
};
export type Review={
  axis:AxisName; base:Funscript; variants:Variant[]; selected:number; original:boolean;
  summary:Record<string,unknown>;proposals?:Record<string,unknown>[];range?:[number,number];
  started:number;blind:boolean;revealed:boolean;everRevealed:boolean;
};

export function stage(result:TaskResult,axis:AxisName,base:Funscript):Review {
  const variants=result.variants??[{name:String(result.summary.actual||'候选稿'),actions:result.funscript?.actions||[]}];
  const range=result.range;
  for (const variant of variants) {
    const clean=sanitizeActions(variant.actions);
    if(!clean.length)throw new Error('无可用候选节点');
    if(range){
      const [start,end]=range;
      const patch=clean.filter(k=>k.at>=start&&k.at<end);
      if(!patch.length)throw new Error('这个区间内没有动作证据');
      variant.actions=sanitizeActions([...base.actions.filter(k=>k.at<start||k.at>=end),...patch]);
    }else variant.actions=clean;
  }
  return {base,axis,variants,summary:result.summary,range,proposals:result.proposals,selected:0,original:false,
          started:performance.now(),blind:variants.length>1,revealed:false,everRevealed:false};
}

