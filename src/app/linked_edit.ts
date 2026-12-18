import {axes,updateAxisScript} from '../core/axis_manager';
import type {AxisName,AxisScripts,FunscriptAction} from '../core/types';
import {sanitizeActions} from '../core/funscript_model';
import {moveSelectedActions} from './timeline_controller';
export interface LinkedMove { from:number; to:number; time:number; pos:number }
export type AxisFlags=Record<AxisName,boolean>;
// A linked drag only moves existing keys in the selected time range. No synthetic axes.
export function commitDrag(scripts:AxisScripts,focus:AxisName,keys:FunscriptAction[],linked:AxisFlags,
  locked:AxisFlags,duration:number,move?:LinkedMove){
  if(locked[focus])return scripts;
  const next=updateAxisScript(scripts,focus,{...scripts[focus],actions:sanitizeActions(keys)});
  if(move&&linked[focus])for(const name of axes){
    if(!linked[name]||locked[name]||name===focus)continue;
    const keys=scripts[name].actions.map(a=>({...a,selected:a.at>=move.from&&a.at<=move.to}));
    if(keys.some(a=>a.selected))next[name]={...scripts[name],actions:moveSelectedActions(keys,move.time,move.pos,duration)};
  }
  return next;
}
