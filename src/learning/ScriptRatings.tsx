import {memo, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import type {AxisName,AxisScripts,VideoSource} from '../core/types';
import {axisDisplayName,axes} from '../core/axis_manager';
import {formatTime} from '../app/video_controller';
import type {PerceptionTimeline} from '../core/perceptionTypes';

type Scope='all'|'axis'|'clip';
type Request=Record<string,unknown>;
export type Audit={count:number;span:number;maxGapMs:number|null;medianMs:number|null;beatAlignment:number|null;
  cues:{code:string;at:number;text:string;count:number}[]};
type Fields={score:number;tags:string[];note:string};
type Item=Fields&{id:string;axis:AxisName|'all';start:number;end:number;title:string;scope:Scope;created:number};
type Result={id:string;rating:Item|null;reports:Partial<Record<AxisName,Audit>>};
type History={total:number;whole:number;mean:number|null;liked:[string,number][];disliked:[string,number][];recent:Item[]};
const grades=['未评分','不想再用','需要大改','基本可用','喜欢','值得作样板'];
const reasons=['合拍','自然','幅度合适','层次好','偏早','偏晚','太强','太弱','太密','太稀','重复','漏动作','多轴不协调'];
const scopes={all:'整份脚本',axis:'当前轴',clip:'轴片段'};
const message=(e:unknown)=>String(e).split('Error: ').at(-1)||'评价未保存';
const stamp=(entry:Item)=>entry.axis==='all'?'整份':axisDisplayName(entry.axis)+
  (entry.scope==='clip'?' '+formatTime(entry.start)+'–'+formatTime(entry.end):'');

function Stars({value,change,disabled,quick=false}:{value:number;change(n:number):void;disabled?:boolean;quick?:boolean}){
  const [over,hover]=useState(0);
  return <span className="stars" role="group" aria-label={quick?'整份脚本快速评分':'选择星级'} onMouseLeave={()=>hover(0)}>
    {[1,2,3,4,5].map(n=><button type="button" key={n}
      className={n<=(over||value)?'lit':''} onMouseEnter={()=>hover(disabled?0:n)} disabled={disabled} aria-pressed={value===n}
      title={n+' 星 · '+grades[n]+(quick?'（立即保存整份评分）':'')} onClick={()=>change(n)} aria-label={n+' 星 · '+grades[n]}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m12 2 3.05 6.3L22 9.24l-5 4.91 1.19 6.91L12 17.8l-6.19 3.26L7 14.15 2 9.24l6.95-.94Z"/></svg>
    </button>)}
  </span>;
}

// One delayed read per committed revision, never on video clock ticks. No raw frames or file reads.
function useEntry(input:Request|null,notify:(s:string)=>void){
  const [read,set]=useState<{input:Request;result?:Result;error?:string}>();
  const [busy,mark]=useState(false);
  const current=useRef(input);current.current=input;
  const inFlight=useRef(false);
  const [refresh,reload]=useState(0);
  useEffect(()=>{
    if(!input||!window.desktopAPI.scriptRating)return;
    let live=true;
    const handle=setTimeout(()=>{
      void window.desktopAPI.scriptRating({...input,action:'inspect'})
        .then(value=>{if(live)set({input,result:value as Result});})
        .catch(e=>{if(live)set({input,error:message(e)});});
    },150);
    return ()=>{live=false;clearTimeout(handle);};
  },[input,refresh]);
  useEffect(()=>{
    const onDelete=(event:Event)=>{
      if((event as CustomEvent).detail===read?.result?.id){set(undefined);reload(v=>v+1);}
    };
    window.addEventListener('studio-rating-deleted',onDelete);
    return ()=>window.removeEventListener('studio-rating-deleted',onDelete);
  },[read]);
  const data=read?.input===input?read:undefined;
  const result=data?.result;
  async function save(fields?:Fields){
    if(!input||!result||inFlight.current||current.current!==input)return;
    inFlight.current=true;mark(true);
    try{
      const updated=await window.desktopAPI.scriptRating({...input,...fields,expectedId:result.id,
        action:fields?'rate':'clear'}) as Result;
      window.dispatchEvent(new Event('studio-rating-saved'));
      if(current.current===input){
        set({input,result:updated});
        notify(fields?scopes[input.scope as Scope]+' · '+fields.score+' 星已存入本地风格库':'已清除这条评价');
      }else reload(v=>v+1);
    }catch(e){notify('评价写入失败：'+message(e));reload(v=>v+1);}
    finally{inFlight.current=false;mark(false);}
  }
  return {result,save,busy,error:data?.error};
}
type Entry=ReturnType<typeof useEntry>;
type Props={dataset:string;video?:VideoSource;scripts:AxisScripts;axis:AxisName;clip:[number,number];
  perception:PerceptionTimeline|null;disabled:boolean;notify:(s:string)=>void};

export function useRatings(p:Props){
  const [scope,change]=useState<Scope>('all');
  const {dataset,video,scripts,axis,clip,perception,notify}=p;
  const duration=Math.round(video?.durationMs||0);
  const beats=useMemo(()=>{
    const raw=perception?.raw?.audio as {events?:{type:string;time:number}[]}|undefined;
    return Array.isArray(raw?.events)?raw.events.filter(e=>e.type==='beat').map(e=>e.time):[];
  },[perception]);
  const whole=useMemo(()=>{
    if(!video?.path||!duration||!axes.some(a=>scripts[a].actions.length))return null;
    const tracks=Object.fromEntries(axes.map(a=>{
      const {actions,inverted,range}=scripts[a];
      return [a,{actions:actions.map(({at,pos,easing})=>({at,pos,easing})),inverted,range}];
    }));
    return {datasetName:dataset,scope:'all',videoPath:video.path,duration,tracks,beats};
  },[dataset,video?.path,duration,scripts,beats]);
  const sub=useMemo(()=>scope!=='all'&&whole?
    {...whole,tracks:{[axis]:whole.tracks[axis]},scope,axis,clip}:null,[axis,whole,clip,scope]);
  const all=useEntry(whole,notify);
  const part=useEntry(sub,notify);
  useEffect(()=>change('all'),[dataset,video?.path]);
  return {scope,change,all,entry:scope==='all'?all:part,disabled:p.disabled,hasScript:!!whole};
}
type Ratings=ReturnType<typeof useRatings>;

export function QuickRating({state,open}:{state:Ratings;open():void}){
  const {all:{result,busy,save},disabled}=state;
  const item=result?.rating;
  return <div className="quick-rating">
    <button title="评价、区间备注和技术复核" onClick={()=>{state.change('all');open();}}>整稿评分</button>
    <Stars quick value={item?.score||0} disabled={disabled||!result||busy}
      change={score=>void save({score,tags:item?.tags||[],note:item?.note||''})}/>
  </div>;
}

function Form({entry,locked}:{entry:Entry;locked:boolean}){
  const {result,save,busy}=entry;
  const record=result?.rating;
  const [score,choose]=useState(record?.score||0);
  const [note,write]=useState(record?.note||'');
  const [tags,set]=useState(record?.tags||[]);
  return <>
    <div className="review-grade">
      <Stars value={score} change={choose} disabled={locked||busy}/>
      <b>{grades[score]}</b>
    </div>
    <div className="tag-bank">{reasons.map(t=><button key={t} aria-pressed={tags.includes(t)}
      onClick={()=>set(tags.includes(t)?tags.filter(x=>x!==t):[...tags,t])}>{t}</button>)}</div>
    <textarea aria-label="评价备注" maxLength={240} rows={2} placeholder="可选备注，例如：副歌合拍，开头偏密" value={note} onChange={e=>write(e.target.value)}/>
    <div className="pane-row">
      <button className="apply" disabled={!score||locked||busy} onClick={()=>void save({score,note,tags})}>
        {busy?'正在保存':record?'更新评价':'保存评价'}</button>
      {record&&<button disabled={busy||locked} onClick={()=>{if(confirm('清除此范围的评价？'))void save();}}>清除评价</button>}
      <small>{record?(record.score===score&&record.note===note&&record.tags.join()===tags.join()?record.score+' 星已保存':'修改未保存'):'未保存'}</small>
    </div>
  </>;
}

export function AuditCard({report,name,seek}:{report:Audit;name:string;seek?:(at:number)=>void}){
  return <div className="audit-card">
    <strong>{name}</strong>
    <div className="audit-values"><span>{report.count} 个节点</span><span>跨度 {report.span}</span>
      <span>间隔中位 {report.medianMs!==null?report.medianMs+' ms':'—'}</span>
      <span>贴拍 {report.beatAlignment===null?'—':Math.round(report.beatAlignment*100)+'%'}</span></div>
    {report.cues.length?report.cues.map(c=>{
      const line=formatTime(c.at)+'　'+c.text+(c.count>1?' ×'+c.count:'');
      return seek?<button key={c.code} className="flag" onClick={()=>seek(c.at)}>{line}</button>:<div key={c.code} className="flag">{line}</div>;
    }):<small>未发现规则提示项</small>}
  </div>;
}

export function RatingPanel({state,axis,range,seek,dataset}:{state:Ratings;axis:AxisName;range:ReactNode;seek:(t:number)=>void;dataset:string}){
  const {entry,scope,change}=state;
  const data=entry.result;
  return <div className="choice-panel rating-panel">
    <div className="pane-head"><strong>这份脚本合你心意吗？</strong><small>{dataset}</small></div>
    <div className="rating-scopes">{(Object.keys(scopes) as Scope[]).map(k=>
      <button key={k} aria-pressed={scope===k} onClick={()=>change(k)}>{k==='axis'?axisDisplayName(axis)+'轴':scopes[k]}</button>)}</div>
    {scope==='clip'&&range}
    {state.disabled?<p>只评价已提交的脚本，请先完成操作或采用候选。</p>:
    !state.hasScript?<p>导入视频和脚本，或生成并采用候选后即可评分。</p>:
    !data?<p>{entry.error||'正在读取评价…'}</p>:<>
      <Form key={dataset+data.id+String(data.rating?.created)} entry={entry} locked={state.disabled}/>
      <p>仅记录到本地风格库，同版重评会更新原记录。不会修改脚本或自动训练。</p>
      <section><strong>技术复核</strong>
        <p>点击提示定位。留白或重复可能是刻意设计，不扣星。贴拍按 ±95 ms 计算，无节拍证据时显示 —。</p>
        {axes.map(a=>data.reports[a]&&<AuditCard key={a} report={data.reports[a]!} name={axisDisplayName(a)} seek={seek}/>)}
      </section>
    </>}
  </div>;
}

export const RatingHistory=memo(function RatingHistory({dataset}:{dataset:string}){
  const [history,set]=useState<History>();
  const [error,fail]=useState('');
  const [version,refresh]=useState(0);
  useEffect(()=>{
    const update=()=>refresh(v=>v+1);
    window.addEventListener('studio-rating-saved',update);
    return ()=>window.removeEventListener('studio-rating-saved',update);
  },[]);
  useEffect(()=>{
    let live=true;
    if(window.desktopAPI.scriptRating)void window.desktopAPI.scriptRating({datasetName:dataset,action:'list'})
      .then(x=>{if(live)set(x as History);}).catch(e=>{if(live)fail(message(e));});
    return ()=>{live=false;};
  },[dataset,version]);
  const share=async()=>{
    try{
      const stats=await window.desktopAPI.scriptRating({datasetName:dataset,action:'summary'});
      const file=new Blob([JSON.stringify(stats,null,2)],{type:'application/json'});
      const a=document.createElement('a');
      a.href=URL.createObjectURL(file);
      a.download='评价统计-'+Date.now()+'.json';
      a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),3000);
    }catch(e){fail(message(e));}
  };
  const tags=(items:[string,number][])=>items.map(([key,n])=>key+' ×'+n).join('　')||'暂无标签';
  const remove=async(item:Item)=>{
    if(!confirm('从本库删除这条评价？'))return;
    try{
      set(await window.desktopAPI.scriptRating({datasetName:dataset,action:'remove',id:item.id}) as History);
      window.dispatchEvent(new CustomEvent('studio-rating-deleted',{detail:item.id}));
    }
    catch(e){fail(message(e));}
  };
  return <section className="rating-history">
    <div className="pane-head"><strong>我的评价</strong><small>整稿均分 {history?.mean?.toFixed(1)??'—'} / 5</small></div>
    {error&&<p>{error}</p>}
    {history?.total?<><p>共 {history.total} 条 · 整稿 {history.whole} 份 · 单轴和片段不计入均分</p>
      <p>4–5 星　{tags(history.liked)}<br/>1–2 星　{tags(history.disliked)}</p>
      <div className="pane-row"><button onClick={()=>void share()}>导出评价统计</button><small>不含片名、路径或备注</small></div>
      <details><summary>最近评价 · {history.recent.length}</summary>
        {history.recent.map(r=><div className="rated-row" key={r.id}>
          <button aria-label="删除这条评价" onClick={()=>void remove(r)}>删除</button>
          <b>{r.score} ★</b>　{stamp(r)}　{r.title}
          <small>{new Date(r.created*1000).toLocaleDateString()} · {r.id.slice(0,6)}　{r.tags.join(' / ')}</small>
          {r.note&&<div>{r.note}</div>}
        </div>)}
      </details></>:<p>在时间轴上点星星，或到「评价」里记下你喜欢和不喜欢的细节。</p>}
  </section>;
});

