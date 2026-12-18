import {useEffect,useRef,useState} from 'react';
import {clock,media,short,sizeLabel,type MediaItem} from '../app/media_catalog';

const icons={
  home:'M3 10 12 3l9 7v10h-6v-7H9v7H3z',library:'M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z',
  folder:'M3 6h7l2 2h9v12H3z M3 11h18',star:'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  play:'M7 4l13 8-13 8z',history:'M3 12a9 9 0 1 0 3-7L3 8 M3 3v5h5 M12 7v5l3 2',
  heart:'M12 21 4 13C-2 5 7 0 12 7 17 0 26 5 20 13z',queue:'M3 5h18M3 11h11M3 17h10M17 13l5 4-5 4z',
  search:'M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M16 16l5 5',
  edit:'M4 16 17 3l4 4-13 13-5 1z M14 6l4 4',spark:'M12 3l2 7 7 2-7 2-2 7-2-7-7-2 7-2z',
  rows:'M3 5h18M3 12h18M3 19h18',refresh:'M4 10a8 8 0 0 1 14-4l2 3 M20 4v5h-5 M20 14a8 8 0 0 1-14 4l-2-3 M4 20v-5h5',
  plus:'M5 12h14M12 5v14',dots:'M5 11v2M12 11v2M19 11v2',back:'M14 5l-7 7 7 7',
  check:'M4 12l5 5L20 6',expand:'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
};
export function Icon({name,size=16}:{name:keyof typeof icons;size?:number}){
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>;
}
export type CoverInfo={thumb:string;duration:number;width:number;height:number;fps:number};
const thumbs=new Map<string,CoverInfo>();
const pending=new Map<string,Promise<CoverInfo>>();
let active=0;
const waiting:(()=>void)[]=[];
function drain(){
  while(active<2&&waiting.length)waiting.shift()!();
}
function thumbnail(key:string,path:string,id?:string){
  const ready=thumbs.get(key);if(ready)return Promise.resolve(ready);
  const current=pending.get(key);if(current)return current;
  const request=media<CoverInfo>('cover',{id,path}).then(data=>{
    if(thumbs.size>=120)thumbs.delete(thumbs.keys().next().value!);
    thumbs.set(key,data);return data;
  }).finally(()=>pending.delete(key));
  pending.set(key,request);return request;
}
export function Cover({path,item,report,hover=false}:{path:string;item?:MediaItem;report?:(data:CoverInfo)=>void;hover?:boolean}){
  const ref=useRef<HTMLDivElement>(null);
  const timer=useRef<number>(0);
  const [preview,setPreview]=useState('');
  const key=item?.source||path;
  const [img,set]=useState<CoverInfo>();
  useEffect(()=>{
    const el=ref.current!;
    set(undefined);setPreview('');
    if(item&&!item.online)return;
    let live=true;
    const watch=new IntersectionObserver(entries=>{
      if(!entries[0].isIntersecting)return;
      watch.disconnect();
      waiting.push(()=>{
        if(!live)return;
        active++;
        void thumbnail(key,path,item?.id).then(data=>{if(live){set(data);report?.(data);}})
          .catch(()=>{}).finally(()=>{active--;drain();});
      });
      drain();
    },{rootMargin:'120px'});
    watch.observe(el);
    return ()=>{live=false;watch.disconnect();clearTimeout(timer.current);};
  },[key,item?.online,path]);
  return <div ref={ref} className="film-cover" onMouseEnter={()=>{
    if(!hover||!item?.online||!/\.(mp4|m4v|mov|webm|mkv)$/i.test(path))return;
    timer.current=window.setTimeout(()=>{
      void window.desktopAPI.pathToFileUrl(path).then(url=>{if(ref.current?.matches(':hover'))setPreview(url);}).catch(()=>{});
    },480);
  }} onMouseLeave={()=>{clearTimeout(timer.current);setPreview('');}}>
    {img?<img draggable={false} src={img.thumb} alt=""/>:<Icon name="play" size={22}/>}
    {preview&&<video src={preview} muted playsInline autoPlay loop preload="none"
      onLoadedMetadata={e=>{e.currentTarget.muted=true;e.currentTarget.currentTime=e.currentTarget.duration*.18;}}
      onError={()=>setPreview('')}/>}
    {img?.duration?<time>{clock(img.duration)}</time>:null}
    {item?.position&&item.duration?<i style={{width:Math.min(100,item.position/item.duration*100)+'%'}}/>:null}
  </div>;
}

function QueueEntry({path,item,onPlay,current,detail,remove}:{path:string;item?:MediaItem;onPlay:(file:string)=>void;current:boolean;detail:boolean;remove?:()=>void}){
  const [info,set]=useState<CoverInfo>();
  return <div className="queue-line" data-current={current}>
    <button title={path} onClick={()=>onPlay(path)} disabled={item?.online===0}>
      <Cover path={path} item={item} report={set}/>
      <span><b>{short(path)}</b>
      <small>{current?'正在预览　':''}{item?(item.online?item.axes.length+' 轴':'离线'):'同目录'} {item?.score?' · ★ '+item.score:''}
      {info?.height?' · '+info.height+'p':''}</small>
      {detail&&<small>{info?.fps?info.fps+' fps　':''}{item?sizeLabel(item.size):''} {item?.scriptScore?'脚本 '+item.scriptScore+' 星':''}</small>}
      {detail&&<small>{path}</small>}</span>
    </button>
    {remove&&<button title="移出播放列表" onClick={remove}>×</button>}
  </div>;
}
export function PlayQueue({paths,items,current,play,kind,change,remove}:{
  paths:string[];items:Map<string,MediaItem>;current?:string;play:(file:string)=>void;
  kind:boolean;change:(saved:boolean)=>void;remove:(item:MediaItem)=>void;
}){
  const [q,setQ]=useState('');
  const [detail,setDetail]=useState(()=>localStorage.getItem('queue.details')==='true');
  const rows=paths.filter(p=>short(p).toLowerCase().includes(q.toLowerCase()));
  const [page,go]=useState(0);
  useEffect(()=>{go(Math.max(0,Math.floor(rows.indexOf(current||'')/60)));},[current,q,kind]);
  const shown=Math.min(page,Math.max(0,Math.ceil(rows.length/60)-1));
  return <section className="play-queue">
    <div className="queue-tabs"><button aria-pressed={!kind} onClick={()=>change(false)}>同一目录</button>
      <button aria-pressed={kind} onClick={()=>change(true)}>我的列表</button>
      <button title="切换缩略图与详细信息" onClick={()=>{localStorage.setItem('queue.details',String(!detail));setDetail(!detail);}}>{detail?'缩略图':'详细信息'}</button>
    </div>
    <input placeholder={'筛选 '+paths.length+' 部视频'} value={q} onChange={e=>setQ(e.target.value)}/>
    {!rows.length&&<p>{q?'没有匹配的片名':kind?'在媒体库选中视频后点「加入列表」。':'先打开视频，自动列出同一文件夹的影片。'}</p>}
    {rows.length>60&&<div className="queue-tabs"><button disabled={!shown} onClick={()=>go(shown-1)}>上一页</button>{shown+1} / {Math.ceil(rows.length/60)}<button disabled={(shown+1)*60>=rows.length} onClick={()=>go(shown+1)}>下一页</button></div>}
    {rows.slice(shown*60,shown*60+60).map(path=><QueueEntry key={path} path={path} current={path===current}
      item={items.get(path)} detail={detail} onPlay={play} remove={kind&&items.has(path)?()=>remove(items.get(path)!):undefined}/>)}
  </section>;
}
