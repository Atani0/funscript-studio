import {useMemo,useState} from 'react';
import { formatTime } from '../app/video_controller';
import type { CurveMode, FunscriptAction } from '../core/types';

interface Props {
  title:string;locked:boolean;
  actions: FunscriptAction[];
  currentTimeMs: number;
  curveMode: CurveMode;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  onCurveMode(mode: CurveMode): void;
  onSmooth(): void;
  onIntensify(): void;
  onChange(actions: FunscriptAction[]): void;
  onSeek(ms: number): void;
}

const curveModeLabel: Record<CurveMode, string> = {
  linear: '线性',
  smooth: '平滑',
  bezier: '贝塞尔',
};

const curveModeHelp: Record<CurveMode, string> = {
  linear: '线性：节点之间用直线连接，动作变化直接、清晰，适合需要精确卡点的片段。',
  smooth: '平滑：对节点做柔和过渡，减少突兀抖动，适合大多数自动生成后的初步修整。',
  bezier: '贝塞尔：使用更柔顺的曲线插值，适合手工精修节奏和速度变化；不会改变 funscript 标准格式。',
};

function DraftNumber({value,label,commit}:{value:number;label:string;commit:(n:number)=>void}){
  const [draft,set]=useState<string|null>(null);
  return <input type="number" aria-label={label} value={draft??value}
    onChange={e=>set(e.target.value)}
    onKeyDown={e=>{if(e.key==='Escape')set(null);if(e.key==='Enter')e.currentTarget.blur();}}
    onBlur={e=>{
      const n=e.target.valueAsNumber;
      if(draft!==null&&Number.isFinite(n)&&n!==value)commit(n);
      set(null);
    }}/>;
}
export function ScriptEditor({
  title,locked,
  actions,
  currentTimeMs,
  curveMode,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onCurveMode,
  onSmooth,
  onIntensify,
  onChange,
  onSeek,
}: Props) {
  const [top,setTop]=useState(0);
  let lo=0,hi=actions.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(actions[mid].at<currentTimeMs)lo=mid+1;else hi=mid;}
  const nearest=lo>0&&(!actions[lo]||currentTimeMs-actions[lo-1].at<=actions[lo].at-currentTimeMs)?lo-1:lo;
  const selected=useMemo(()=>actions.reduce((n,k)=>n+Number(!!k.selected),0),[actions]);
  const start=Math.max(0,Math.floor(top/32)-4);
  return <aside className="inspector">
    <div className="inspector-heading"><strong>{title}　<small>{locked?'已锁定':actions.length+' 个节点'}</small></strong>
      <button disabled={!canUndo} onClick={onUndo}>↶ 撤销</button>
      <button disabled={!canRedo} onClick={onRedo}>↷ 重做</button>
    </div>
    <div className="tool-grid">
      <button disabled={!actions.length||locked} onClick={onSmooth}>平滑当前轴</button>
      <button disabled={!actions.length||locked} onClick={onIntensify}>加剧当前轴</button>
    </div>
    <div className="curve-tools">
      <small>{selected?'已选 '+selected:'全轨曲线'}</small>
      {(['linear','smooth','bezier'] as CurveMode[]).map(mode=>
        <button key={mode} disabled={locked} className={curveMode===mode?'active':''} onClick={()=>onCurveMode(mode)}
          title={curveModeHelp[mode]+' 无选区时作用于整轨。'}>{curveModeLabel[mode]}</button>)}
    </div>
    <div className="list-top"><span>节点</span><span>时间 / 毫秒</span><span>位置</span></div>
    <div className="node-list" onScroll={e=>setTop(e.currentTarget.scrollTop)}>
      {!actions.length&&<div className="list-empty">在下方曲线上双击，添加第一个节点</div>}
      <div style={{height:actions.length*32,position:'relative'}}>
        {actions.slice(start,start+64).map((key,j)=>{
          const i=start+j;
          function update(change:Partial<FunscriptAction>){
            const next=[...actions];next[i]={...key,...change};onChange(next);
          }
          return <fieldset key={i+'-'+key.at} style={{top:i*32}} className={(i===nearest?'near ':'')+(key.selected?'chosen':'')}>
            <button title={formatTime(key.at)} onClick={()=>onSeek(key.at)}>{i+1}</button>
            <DraftNumber label="时间毫秒" value={key.at} commit={at=>update({at})}/>
            <DraftNumber label="位置" value={key.pos} commit={pos=>update({pos})}/>
          </fieldset>;
        })}
      </div>
    </div>
  </aside>;
}
