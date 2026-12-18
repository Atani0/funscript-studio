import {useEffect,useLayoutEffect,useMemo,useRef,useState,type PointerEvent,type CSSProperties} from 'react';
import {axes,axisDisplayName} from '../core/axis_manager';
import type {AxisName,AxisScripts,FunscriptAction as Key,CurveMode} from '../core/types';
import {clamp,mapLimit,sampleActions,axisToTCode} from '../core/device_output';
import {boxSelectActions,moveSelectedActions,selectAction} from '../app/timeline_controller';
import {hardwareAxes} from '../app/output_scheduler';
import type {LinkedMove,AxisFlags} from '../app/linked_edit';
import type {OutputView} from './DevicePanel';
import {formatTime} from '../app/video_controller';

type Props={
  actions:Key[];scripts:AxisScripts;active:AxisName;enabled:AxisFlags;locked:AxisFlags;linked:AxisFlags;output?:OutputView;
  durationMs:number;currentTimeMs:number;zoom:number;viewStartMs:number;curveMode:CurveMode;
  onFocus:(axis:AxisName)=>void;onLock:(a:AxisName)=>void;onLink:(a:AxisName)=>void;
  onZoom:(z:number)=>void;onViewStart:(t:number)=>void;onSeek:(ms:number)=>void;
  onPreview:(a:Key[])=>void;onCommit:(a:Key[],move?:LinkedMove)=>void;onCancel:()=>void;onDeleteSelected:()=>void;
  reference?:Key[];
  layout:string;compact:boolean;onCompact:()=>void;disabled?:boolean;tools:React.ReactNode;rating:React.ReactNode;
};
type Point={at:number;pos:number;x:number;y:number};
type Gesture={kind:'keys'|'box'|'seek';start:Point;base:Key[];shift:boolean;move?:LinkedMove;result?:Key[]};
const icons={
 visible:'M2 12Q12 -2 22 12Q12 26 2 12 M15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12',
 locked:'M5 10H19V21H5Z M8 10V6a4 4 0 0 1 8 0v4 M12 14V17',
 open:'M5 10H19V21H5Z M8 10V6a4 4 0 0 1 8 0 M12 14V17',
 link:'M9 14L15 8 M7 10L5 12A5 5 0 0 0 12 19L14 17 M10 7L12 5A5 5 0 0 1 19 12L17 14',
 pin:'M6 3H18L16 5V10L20 14H4L8 10V5Z M12 14V22'
};
const icon=(name:keyof typeof icons)=><svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={icons[name]}/></svg>;
function draw(canvas:HTMLCanvasElement,keys:Key[],a:AxisName,focus:boolean,start:number,span:number,
  target:OutputView|undefined,reverse:boolean,reference?:Key[]){
  const w=canvas.clientWidth,h=canvas.clientHeight,d=window.devicePixelRatio||1;
  if(!w||!h)return;
  canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
  const g=canvas.getContext('2d')!;g.scale(d,d);
  const pad=focus?5:3,X=(at:number)=>(at-start)*w/span,Y=(pos:number)=>pad+(h-pad*2)*(1-pos/100);
  g.lineWidth=1;g.strokeStyle='#32404b88';
  for(let i=0;i<12;i++)g.fillStyle='#303c4655',g.fillRect(Math.round(i*w/12),0,1,h);
  g.setLineDash([3,5]);g.beginPath();g.moveTo(0,h/2);g.lineTo(w,h/2);g.stroke();g.setLineDash([]);
  if(!keys.length&&!reference?.length)return;
  function line(data:Key[],color:string,limited=false){
    if(!data.length)return;
    const points:number[]=[];
    for(let x=0;x<=w;x+=2)points.push(start+span*x/w);
    for(const k of data)if(k.at>=start&&k.at<=start+span)points.push(k.at);
    points.push(start+span);points.sort((a,b)=>a-b);
    g.beginPath();
    for(const time of points){
      const p=sampleActions(data,time,limited?target!.mode:'editor');
      g.lineTo(X(time),Y(limited?mapLimit(reverse?100-p:p,target!.limits[a]):p));
    }
    g.strokeStyle=color;g.lineWidth=limited?1.3:focus?1.7:1.1;g.stroke();
    if(focus&&!limited&&data===keys){
      g.lineTo(w,h);g.lineTo(0,h);g.closePath();
      const grad=g.createLinearGradient(0,0,0,h);
      grad.addColorStop(0,'#54e1c32b');grad.addColorStop(1,'#54e1c302');g.fillStyle=grad;g.fill();
    }
  }
  if(reference)line(reference,'#8797b0');
  line(keys,focus?'#5fe2c5':'#6c9bad');
  if(target)line(keys,'#f6b861',true);
  if(focus){
    let last=-8;
    for(const k of keys){
      const x=X(k.at);
      if(x<0||x>w||(!k.selected&&x-last<6))continue;
      last=x;g.beginPath();g.arc(x,Y(k.pos),k.selected?4:2.7,0,2*Math.PI);
      g.fillStyle=k.selected?'#fdf9c2':'#132a2f';g.strokeStyle=k.selected?'#ffcc6e':'#67ddc4';g.fill();g.stroke();
    }
  }
}

export function TimelineEditor(p:Props){
  const {actions,active,scripts,durationMs:duration,zoom,viewStartMs,output}=p;
  const [hidden,hide]=useState<Partial<AxisFlags>>({}),[pins,pin]=useState<AxisName[]>([]);
  const [solo,setSolo]=useState(false),[overlay,setOverlay]=useState(false);
  const [box,setBox]=useState<CSSProperties>();
  const root=useRef<HTMLDivElement>(null),gesture=useRef<Gesture|null>(null);
  const span=duration/zoom, start=clamp(viewStartMs,0,duration-span),pos=(p.currentTimeMs-start)/span;
  const maxZoom=Math.max(1,Math.min(1024,duration/500));
  const watching=p.layout==='观影';
  const visible:AxisName[]=p.compact?['stroke']:solo?[active]:axes;
  useEffect(()=>{setSolo(false);gesture.current=null;setBox(undefined);p.onCancel();},[p.layout,p.compact]);
  const rows=visible.map(a=>a===active?'minmax(25px,3.7fr)':pins.includes(a)?'minmax(18px,2fr)':'minmax(17px,1fr)').join(' ');
  const enabled=output&&hardwareAxes(output.device).includes(active)&&p.enabled[active];
  const count=useMemo(()=>actions.filter(k=>k.selected).length,[actions]);
  const changeZoom=(next:number,x=.5)=>{
    const z=clamp(next,1,maxZoom);
    p.onViewStart(clamp(start+x*(span-duration/z),0,duration-duration/z));p.onZoom(z);
  };
  useLayoutEffect(()=>{
    const el=root.current!;
    const redraw=()=>{
      for(const c of el.querySelectorAll<HTMLCanvasElement>('canvas')){
        const a=c.dataset.axis as AxisName,focus=a===active;
        draw(c,hidden[a]?[]:focus?actions:scripts[a].actions,a,focus,start,span,
          focus&&overlay&&enabled?output:undefined,!!output?.inverted[a]!==!!scripts[a].inverted,
          focus&&!hidden[a]?p.reference:undefined);
      }
    };
    redraw();const observer=new ResizeObserver(redraw);observer.observe(el);
    return ()=>observer.disconnect();
  },[start,span,actions,active,scripts,hidden,rows,overlay,enabled,output,p.reference]);
  useEffect(()=>{
    const el=root.current!;
    const wheel=(e:WheelEvent)=>{
      if(!e.ctrlKey&&!e.metaKey)return;
      e.preventDefault();const r=el.querySelector('canvas')!.getBoundingClientRect();
      changeZoom(zoom*(e.deltaY<0?1.32:1/1.32),clamp((e.clientX-r.left)/r.width,0,1));
    };
    el.addEventListener('wheel',wheel,{passive:false});
    return ()=>el.removeEventListener('wheel',wheel);
  },[start,zoom,duration]);
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if((e.target as HTMLElement)?.closest('input,textarea,select,.learning-workbench,[contenteditable]'))return;
      if(e.key==='Escape'){p.onCancel();gesture.current=null;setBox(undefined);}
      if(p.disabled||watching||p.locked[active]||hidden[active])return;
      if(e.key==='Delete'&&count){e.preventDefault();p.onDeleteSelected();}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){
        e.preventDefault();p.onCommit(actions.map(k=>({...k,selected:true})));
      }
    };
    window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key);
  });
  const locate=(e:{currentTarget:HTMLElement;clientX:number;clientY:number}):Point=>{
    const r=e.currentTarget.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
    return {x,y,at:Math.round(clamp(start+span*x/r.width,0,duration)),pos:Math.round(clamp(100*(1-(y-5)/Math.max(1,r.height-10))))};
  };
  const down=(e:PointerEvent<HTMLElement>,axis?:AxisName)=>{
    if(e.button!==0)return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const q=locate(e),w=e.currentTarget.clientWidth,h=e.currentTarget.clientHeight;
    const can=axis===active&&!p.locked[active]&&!hidden[active];
    const i=can?actions.findIndex(k=>Math.abs(k.at-q.at)*w/span<6&&Math.abs(k.pos-q.pos)*(h-10)/100<7):-1;
    const kind=i>=0?'keys':!can||Math.abs(q.x-pos*w)<7?'seek':'box';
    const base=i>=0&&(e.shiftKey||!actions[i].selected)?selectAction(actions,i,e.shiftKey):actions;
    gesture.current={start:q,base,kind,shift:e.shiftKey};
    if(kind==='seek')p.onSeek(q.at);
    if(kind==='keys')p.onPreview(base);
  };
  function move(e:PointerEvent<HTMLElement>){
    const d=gesture.current;if(!d)return;
    const q=locate(e),s=d.start;
    if(d.kind==='seek'){p.onSeek(q.at);return;}
    if(Math.hypot(q.x-s.x,q.y-s.y)<3&&!d.result)return;
    if(d.kind==='keys'){
      const sel=d.base.filter(k=>k.selected);
      const time=q.at-s.at,delta=q.pos-s.pos;
      d.move={from:sel[0].at,to:sel.at(-1)!.at,time,pos:delta};
      d.result=moveSelectedActions(d.base,time,delta,duration);
    }else{
      setBox({left:Math.min(q.x,s.x),top:Math.min(q.y,s.y),width:Math.abs(q.x-s.x),height:Math.abs(q.y-s.y)});
      d.result=boxSelectActions(d.base,s.at,q.at,s.pos,q.pos,d.shift);
    }
    p.onPreview(d.result);
  }
  const up=(e:PointerEvent<HTMLElement>)=>{
    const d=gesture.current;if(!d)return;
    gesture.current=null;setBox(undefined);
    if(d.result)p.onCommit(d.result,d.move);
    else if(d.kind==='keys'){p.onCommit(d.base);p.onSeek(locate(e).at);}
    else if(d.kind==='box'){p.onSeek(locate(e).at);if(count&&!d.shift)p.onCommit(actions.map(k=>({...k,selected:false})));}
  };
  const pointer={onPointerMove:move,onPointerUp:up,onPointerCancel:()=>{gesture.current=null;setBox(undefined);p.onCancel();}};
  return <section className="tracks">
    <div className="track-tools">
      {p.tools}
      {!watching&&<button className="fold-track" title={p.compact?'恢复六轨':'只看升降，收起其他五轨（不影响输出）'} aria-expanded={!p.compact} onClick={p.onCompact}>{p.compact?'＋ 展开':'− 收起'}</button>}
      <b>{axisDisplayName(active)} · {actions.length}</b>
      {!watching&&<span className="gesture-hint">{count?'已选 '+count+' 个节点':'拖动框选　双击加点　Ctrl + 滚轮缩放'}</span>}
      <i/>
      {p.rating}
      {!watching&&<>
      {p.reference&&<span>灰色 · 原稿</span>}
      <button disabled={!enabled} aria-pressed={overlay} className="show-target" title="限位及方向映射后目标；不是实机位置" onClick={()=>setOverlay(!overlay)}>限位目标</button>
      {!p.compact&&<button aria-pressed={solo} onClick={()=>setSolo(!solo)}>{solo?'六轨总览':'单轨专注'}</button>}
      <button title="放大" onClick={()=>changeZoom(zoom*1.5,clamp(pos,0,1))}>＋</button>
      <button title="恢复全片" onClick={()=>changeZoom(1)}>{zoom.toFixed(1)}×</button>
      <button title="缩小" onClick={()=>changeZoom(zoom/1.5,clamp(pos,0,1))}>−</button>
      </>}
    </div>
    <div className="track-space" ref={root} style={{gridTemplateRows:'21px '+rows}}>
      <div className="ruler-label">{formatTime(p.currentTimeMs)}</div>
      <div className="track-ruler" onPointerDown={e=>down(e)} {...pointer}>
        {Array.from({length:12},(_,i)=><span key={i}>{formatTime(start+i*span/12).slice(0,span<12000?undefined:-4)}</span>)}
      </div>
      {visible.map(a=><div className={'track-pair'+(a===active?' is-focus':'')} key={a}>
        <div className="track-title">
          <button className="track-name" onClick={()=>{gesture.current=null;setBox(undefined);p.onFocus(a);}}><small>{axisToTCode[a]}</small>{axisDisplayName(a)}</button>
          <button title="显示曲线（不影响输出）" aria-pressed={!hidden[a]} onClick={()=>hide({...hidden,[a]:!hidden[a]})}>{icon('visible')}</button>
          <button title="锁定本轨编辑" aria-pressed={p.locked[a]} onClick={()=>p.onLock(a)}>{icon(p.locked[a]?'locked':'open')}</button>
          <button title="联编：勾选多条轨，拖动所选节点会同步移动其他已联编轨道在所选时段内的节点" aria-pressed={p.linked[a]} onClick={()=>p.onLink(a)}>{icon('link')}</button>
          <button title="固定展开（可额外固定两轨）" aria-pressed={pins.includes(a)} onClick={()=>pin(pins.includes(a)?pins.filter(k=>k!==a):[...pins.slice(-1),a])}>{icon('pin')}</button>
        </div>
        <div className="track-draw" data-name={a}>
          <canvas data-axis={a} onPointerDown={e=>down(e,a)} {...pointer}
            onDoubleClick={e=>{
              if(a!==active){p.onFocus(a);return;}
              if(!p.locked[a]&&!hidden[a]){
                const {at,pos}=locate(e);p.onCommit([...actions,{at,pos,easing:p.curveMode}]);
              }
            }}/>
          {a===active&&box&&<div className="selection-rect" style={box}/>}
          {(hidden[a]||!scripts[a].actions.length||!p.enabled[a])&&<small>{hidden[a]?'已隐藏':!p.enabled[a]?'输出屏蔽':'空轨'}</small>}
        </div>
      </div>)}
      {pos>=0&&pos<=1&&<div className="red-needle"><div style={{left:100*pos+'%'}}/></div>}
    </div>
    <div className="time-window">
      <button title="将播放头置于视图中央" onClick={()=>p.onViewStart(clamp(p.currentTimeMs-span/2,0,duration-span))}>定位播放头</button>
      <input aria-label="水平移动时间轴" type="range" min={0} max={Math.ceil(duration-span)} value={start} disabled={zoom<=1}
        style={{'--thumb':Math.max(2,100/zoom)+'%'} as CSSProperties} onChange={e=>p.onViewStart(+e.target.value)}/>
    </div>
  </section>;
}
