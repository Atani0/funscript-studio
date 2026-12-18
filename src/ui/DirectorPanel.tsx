import {useState,type ReactNode} from 'react';
import type {Review} from '../app/review';

type Props={range:ReactNode;review:Review|null;disabled:boolean;usingStyle:boolean;
  run:(proposal:unknown)=>void;seek:(ms:number)=>void;notify:(s:string)=>void};
const pct=(x:unknown)=>typeof x==='number'?(100*x).toFixed(1)+'%':'—';
const labels:Record<string,string>={rhythm:'节奏',local:'局部运动',subject:'主体运动',rest:'停留',
  beat:'节拍优先',natural:'自然',sparse:'稀疏',rise:'上行',fall:'下行',auto:'自动'};

export function DirectorPanel({range,review,disabled,usingStyle,run,seek,notify}:Props){
  const [imported,set]=useState<{name:string;proposal:unknown}>();
  const result=review?.blind?review:null;
  const current=result?.variants[result.selected];
  const metrics=current?.metrics;
  function save(){
    if(!result)return;
    const data={version:result.summary.version,source:result.summary.source,segments:result.proposals};
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='导演建议.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
  }
  return <div className="choice-panel">
    <div className="pane-head"><strong>离线导演 · 升降轨</strong><small>模拟验证</small></div>
    <p>按场景给出节奏建议，与旧混合、本地基线随机盲比。未接入视频大模型，不上传文件。</p>
    {!result?<>{range}
      <div className="pane-row">
        <button className="apply" disabled={disabled} onClick={()=>run(imported?.proposal)}>生成三组候选</button>
        <label className="file-pick">导入建议 JSON
          <input hidden type="file" accept=".json" onChange={async e=>{
            const file=e.target.files?.[0];e.target.value='';
            if(!file)return;
            try{
              if(file.size>1500000)throw new Error('文件过大');
              const proposal=JSON.parse(await file.text());
              if(!proposal||!Array.isArray(proposal.segments))throw new Error('缺少分段');
              set({name:file.name,proposal});
            }catch(e){set(undefined);notify('建议无效：'+String(e));}
          }}/>
        </label>
      </div>
      {imported&&<div className="pane-row">{imported.name}<button onClick={()=>set(undefined)}>改用模拟</button></div>}
      <p>{usingStyle?'导演组会参考所选风格。':''}采用后只替换选区内的节点。请先切到升降轨，选定区间或全片。</p></>:<>
      <div className="pane-head"><strong>{result.original?'原稿':result.revealed?current?.name:'候选 '+String.fromCharCode(65+result.selected)}</strong>
        <button onClick={save}>导出建议</button></div>
      {!result.original&&metrics&&<>
        <div className="stat-line">
          <div><small>节拍对齐</small><b>{pct(metrics.beatAlignment)}</b></div>
          <div><small>静止段误动</small><b>{pct(metrics.staticMovement)}</b></div>
          <div><small>重复度</small><b>{pct(metrics.repetition)}</b></div>
        </div>
        <p>换向距音频事件中位差：{typeof metrics.reversalToEventMs==='number'?metrics.reversalToEventMs+' ms':'—'}。仅作参考，无观测时显示 —。</p>
      </>}
      <details><summary>查看 {result.proposals?.length} 条建议 · 点击定位</summary>
        {result.proposals?.map(s=><button className="cue" key={Number(s.start)} onClick={()=>seek(Number(s.start))}>
          {(Number(s.start)/1000).toFixed(2)}s　{labels[String(s.focus)]} / {labels[String(s.rhythm)]} / {labels[String(s.direction)]} · {pct(s.confidence)}
        </button>)}
      </details>
    </>}
  </div>;
}

