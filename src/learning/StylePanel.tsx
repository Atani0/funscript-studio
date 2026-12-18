import {useState,type ReactNode} from 'react';
import type {AxisName} from '../core/types';
import {RatingHistory} from './ScriptRatings';
import {axisDisplayName} from '../core/axis_manager';

type Item={id:string;kind:'accept'|'reject'|'favorite'|'edit';axis:AxisName;start:number;end:number;label:string;
  span:number;density:number;seconds:number;blind:boolean;
  difference?:{added:number;removed:number;changed:number;editsPerMinute:number}};
export type StyleData={favorites:Item[];history:Item[];evaluation?:{
  folds:{movie:number;tested:number;loss:Record<string,number>}[];
  better:boolean;loss:{baseline:number;legacy:number;preference:number};
}};
type Props={
  visible:boolean;data:StyleData;axis:AxisName;dataset:string;disabled:boolean;value:string;
  select:(ref:string)=>void;action:(cmd:string,params?:Record<string,unknown>)=>Promise<void>;
  range:ReactNode;children:ReactNode;
};
const names={accept:'采用',reject:'舍弃',favorite:'收藏',edit:'手改'};
export function StylePanel({visible,data,axis,dataset,select,disabled,value,action,children,range}:Props){
  const [label,setLabel]=useState('');
  const [checking,busy]=useState(false);
  const report=data.evaluation;
  return <div className="choice-panel">
    <div className="pane-head"><strong>个人风格</strong><small>{dataset}　/　{axisDisplayName(axis)}</small></div>
    <p>默认不使用偏好。选择参考后，只影响本轴的混合与导演候选，不自动训练。</p>
    <select value={value} aria-label="风格参考" onChange={e=>select(e.target.value)}>
      <option value="">无参考 · 保持基线</option>
      <option value="catalog">样本库 · 分轴统计（排除当前视频）</option>
      {data.favorites.filter(f=>f.axis===axis).map(f=><option key={f.id} value={f.id}>{f.label} · 跨度 {f.span}</option>)}
    </select>
    {visible&&<RatingHistory key={dataset} dataset={dataset}/>}
    <section>
      <strong>收藏已提交片段</strong>
      {range}
      <input className="favorite-name" placeholder="给这段风格取个名字" value={label} maxLength={50} onChange={e=>setLabel(e.target.value)}/>
      <div className="pane-row">
        <button className="apply" disabled={disabled} onClick={()=>void action('favorite',{label:label||'收藏 '+(data.favorites.length+1)})}>收藏区间</button>
        <button disabled={disabled} title="对比本次打开、导入或采用时的轨道" onClick={()=>void action('edit',{label:'手改差异'})}>记录手改差异</button>
      </div>
      {data.favorites.filter(f=>f.axis===axis).map(f=><div key={f.id} className="pane-row">
        <button onClick={()=>select(f.id)}>{f.label} · {Math.round((f.end-f.start)/100)/10} 秒</button>
        <button onClick={()=>void action('delete',{id:f.id})}>移除</button></div>)}
    </section>
    <section>
      <div className="pane-head"><strong>整片留出验证</strong>
        <button disabled={checking} onClick={()=>{busy(true);void action('evaluate').finally(()=>busy(false));}}>{checking?'计算中…':'开始验证'}</button>
      </div>
      {report?<><p>{report.folds.length} 轮 · 幅度与密度统计误差，越低越好</p>
        <div className="stat-line">{Object.values(report.loss).map((v,i)=><div key={i}><small>{['默认参数','旧检索','个人偏好'][i]}</small><b>{v.toFixed(3)}</b></div>)}</div>
        <p>{report.better?'偏好在此统计任务中误差较低':'偏好尚未胜过两项对照'}，不代表实片体验。默认仍关闭。</p>
        <details><summary>逐轮结果</summary><pre>{JSON.stringify(report.folds,null,2)}</pre></details></>:<p>使用样本库中的训练窗口，按视频分组，所有分轴一起留出。</p>}
    </section>
    <details><summary>最近选择与修改 · {data.history.length}</summary>
      {data.history.map(h=><div key={h.id} className="history-row">
        <b>{names[h.kind]}</b>　{h.label} · {axisDisplayName(h.axis)} · {h.seconds} 秒 {h.blind?'盲选':''}
        {h.difference&&<p>新增 {h.difference.added} · 移除 {h.difference.removed} · 修改 {h.difference.changed} · 每分钟 {h.difference.editsPerMinute} 处</p>}
      </div>)}
    </details>
    <details className="legacy-library"><summary>样本管理与备份恢复</summary>{children}</details>
  </div>;
}

export function ClipRange({range,onSet,now,duration}:{range:[number,number];onSet:(a:[number,number])=>void;now:number;duration:number}){
  const [draft,edit]=useState<{i:number;v:string}|null>(null);
  return <div className="clip-range">{range.map((v,i)=><div key={i}>
    <label>{i?'终点':'起点'} / 秒
      <input type="number" min={0} max={duration/1000} step={.01} value={draft?.i===i?draft.v:v/1000} onChange={e=>edit({i,v:e.target.value})}
        onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape')edit(null);}}
        onBlur={e=>{
        edit(null);
        if(draft?.i!==i||!Number.isFinite(e.target.valueAsNumber))return;
        const next:[number,number]=[...range];
        next[i]=Math.min(duration,Math.max(0,Math.round(1000*Number(e.target.value))));onSet(next);
      }}/>
    </label>
    <button onClick={()=>onSet(i?[range[0],Math.round(now)]:[Math.round(now),range[1]])}>取当前</button>
  </div>)}<button onClick={()=>onSet([0,duration])}>全片</button></div>
}
