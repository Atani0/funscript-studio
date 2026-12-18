import { axisDisplayName, inferAxisFromFunscriptName } from '../core/axis_manager';
import { parseFunscript } from '../core/funscript_parser';
import type { AxisName, AxisScripts } from '../core/types';

export function importGroup(input:{name:string;content:string}[],current:AxisScripts,base?:string) {
  const next={...current}, changed=new Set<AxisName>();
  const stems=new Set<string>();
  for(const item of input){
    const name=item.name.toLowerCase();
    const main=base && name===base.toLowerCase()+'.funscript';
    const axis=main?'stroke':inferAxisFromFunscriptName(name);
    const stem=name.replace(/\.(?:funscript|json)$/,'');
    stems.add(axis==='stroke'?stem:stem.slice(0,-axis.length-1));
    if(stems.size>1)throw new Error('请选择同一视频的一组脚本，不能混入其他同名轴');
    if(changed.has(axis))throw new Error(axisDisplayName(axis)+'轴文件重复，请只选择一份');
    const parsed=parseFunscript(item.content);
    if(!parsed.actions.length&&current[axis].actions.length)throw new Error('空轨道不能替换已有脚本');
    next[axis]=parsed;
    changed.add(axis);
  }
  return {next,changed:[...changed]};
}
