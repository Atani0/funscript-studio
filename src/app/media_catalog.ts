import {useCallback, useEffect, useRef, useState} from 'react';

export type MediaItem={
  id:string;root:string|null;path:string;name:string;source:string;size:number;stamp:string;added:number;
  duration:number;width:number;height:number;fps:number;axes:string[];online:number;hidden:number;
  score:number;scriptScore:number;favorite:number;tags:string[];note:string;last:number;plays:number;
  position:number;finished:number;queue:number;issues:{at:number;text:string;axis:string}[];
  duplicate:boolean;hash:string;sample:boolean;
};
export type Catalog={roots:{path:string;online:number}[];items:MediaItem[]};
export type Receipt=Pick<MediaItem,'id'|'source'|'position'|'finished'|'score'>;
export type JobResult={canceled?:boolean;message?:string;errors?:string[]};
export const media=<T=JobResult>(action:string,args:Record<string,unknown>={})=>
  window.desktopAPI.media!({...args,action}) as Promise<T>;
export const errorText=(e:unknown)=>String(e).split('Error: ').at(-1)||'操作失败';
export const short=(s:string)=>s.split(/[\\/]/).pop()||s;
export const sizeLabel=(n:number)=>n>=1073741824?(n/1073741824).toFixed(2)+' GB':(n/1048576).toFixed(1)+' MB';
export const clock=(ms:number)=>{
  const sec=Math.floor(ms/1000);
  return [sec>=3600?Math.floor(sec/3600):null,Math.floor(sec/60)%60,sec%60].filter(x=>x!==null)
    .map(x=>String(x).padStart(2,'0')).join(':');
};

export function useMediaCatalog(dataset:string,visible:boolean,notify:(t:string)=>void){
  const [data,set]=useState<Catalog>({roots:[],items:[]});
  const [task,show]=useState('');
  const [notice,tell]=useState('');
  const version=useRef(0), lock=useRef(false);
  const refresh=useCallback(async()=>{
    if(!window.desktopAPI.media)return;
    const n=++version.current;
    try{
      const result=await media<Catalog>('list',{datasetName:dataset});
      if(n===version.current)set(result);
    }catch(e){if(n===version.current)tell(errorText(e));}
  },[dataset]);
  useEffect(()=>{
    void refresh();
    const saved=()=>void refresh();
    window.addEventListener('studio-rating-saved',saved);
    if(visible)window.addEventListener('studio-progress-saved',saved);
    window.addEventListener('studio-rating-deleted',saved);
    return ()=>{version.current++;window.removeEventListener('studio-progress-saved',saved);window.removeEventListener('studio-rating-saved',saved);window.removeEventListener('studio-rating-deleted',saved);};
  },[refresh,visible]);
  const run=useCallback(async(action:string,params:Record<string,unknown>={},silent=false)=>{
    if(lock.current){if(!silent)tell('媒体任务进行中，请稍后再试');return false;}
    lock.current=true;
    const long=['scan','add','metadata','duplicates','audit','sample'].includes(action);
    const timer=long?window.setInterval(()=>{
      void media<{busy:boolean;label:string;count:number}>('status').then(info=>{
        if(info.busy&&lock.current)show(info.label+' · '+info.count);
      }).catch(()=>{});
    },600):null;
    if(!silent)show(long?'正在准备…':'正在更新…');
    try{
      const result=await media(action,{...params,datasetName:dataset});
      if(result.canceled)return false;
      if(!silent){
        const text=[result.message,...(result.errors||[]).slice(0,3)].filter(Boolean).join(' · ');
        tell(text);notify(text);
      }
      return true;
    }catch(e){
      tell(errorText(e));notify(errorText(e));return false;
    }finally{
      if(timer!==null)clearInterval(timer);
      await refresh();
      lock.current=false;show('');
    }
  },[dataset,refresh,notify]);
  const roots=data.roots.length;
  const firstScan=useRef(true);
  useEffect(()=>{
    if(!visible||!roots)return;
    const tick=()=>{if(!document.hidden)void run('scan',{},true);};
    const timer=setInterval(tick,90000);
    if(firstScan.current){
      firstScan.current=false;
      if(!lock.current)tick();
    }
    return ()=>clearInterval(timer);
  },[visible,roots,run]);
  return {data,task,notice,tell,refresh,run};
}
export type ShelfState=ReturnType<typeof useMediaCatalog>;

// Send only start, pause, periodic progress and end. Never signal hardware here.
export function useWatchLog(key:Receipt|undefined,playing:boolean,now:number,duration:number){
  const state=useRef<{key:Receipt;started:boolean;ended:boolean;now:number;duration:number}|undefined>(undefined);
  function flush(start=false,refresh=false){
    const row=state.current;
    if(!row?.started||!row.duration)return;
    void media('play',{id:row.key.id,source:row.key.source,ms:Math.round(row.now),duration:Math.round(row.duration),
      at:Date.now(),start,ended:row.ended}).then(()=>{
        if(refresh)window.dispatchEvent(new Event('studio-progress-saved'));
      }).catch(()=>{});
  }
  useEffect(()=>{
    state.current=key?{key,started:false,ended:false,now:0,duration:0}:undefined;
    const timer=setInterval(()=>{if(state.current?.started&&!state.current.ended&&playingRef.current)flush();},4000);
    const leave=()=>flush();
    window.addEventListener('pagehide',leave);
    return ()=>{clearInterval(timer);window.removeEventListener('pagehide',leave);flush();state.current=undefined;};
  },[key]);
  const playingRef=useRef(false);
  useEffect(()=>{
    const row=state.current;
    if(row){row.now=now;row.duration=duration;}
  },[now,duration,key]);
  useEffect(()=>{
    playingRef.current=playing;
    const row=state.current;
    if(!row||!duration)return;
    if(playing){
      const start=!row.started||row.ended;
      row.started=true;row.ended=false;flush(start);
    }else if(!row.ended)flush(false,true);
  },[playing,duration,key]);
  return ()=>{if(state.current){state.current.ended=true;flush();}};
}
