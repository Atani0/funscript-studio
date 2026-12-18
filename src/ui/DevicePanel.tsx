import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { axisDisplayName } from '../core/axis_manager';
import type { AxisName, AxisScripts } from '../core/types';
import { axisToTCode, defaultLimits, deviceAxes as axes, normalizeLimit, updateLimitEdge, type AxisLimits, type OutputMode, type Positions } from '../core/device_output';
import type { DeviceConfig, MediaClock } from '../app/device_controller';
import { hardwareAxes, type OutputMessage } from '../app/output_scheduler';

const LIMIT_KEY = 'funscript-studio.device-axis-limits.v1';
const OPTIONS_KEY = 'funscript-studio.device-output.v2';
export type OutputView=Parameters<NonNullable<Props['onOutputChange']>>[0];
interface Props { reviewing?: boolean; scripts: AxisScripts; enabledAxes: Record<AxisName, boolean>; getClock(): MediaClock | null; onToggleAxis?:(axis:AxisName)=>void;
  onOutputChange?:(state:{active:boolean;sync:boolean;type:string;limits:AxisLimits;mode:OutputMode;inverted:Partial<Record<AxisName,boolean>>;device:'OSR2'|'SR6'})=>void;
}
function loadLimits(kind='OSR2'): AxisLimits {
  const result = defaultLimits();
  try {
    const saved = JSON.parse(localStorage.getItem(LIMIT_KEY+'.'+kind)??(kind==='OSR2'?localStorage.getItem(LIMIT_KEY):null)??'{}');
    for (const axis of axes) if (saved[axis]) result[axis] = normalizeLimit({ min: Number(saved[axis].min), max: Number(saved[axis].max) });
  } catch { /* Invalid settings must not remove safe defaults. */ }
  return result;
}
function loadOptions(kind='OSR2'): { mode: OutputMode; inverted: Partial<Record<AxisName, boolean>> } {
  try {
    const saved = JSON.parse(localStorage.getItem(OPTIONS_KEY+'.'+kind)??(kind==='OSR2'?localStorage.getItem(OPTIONS_KEY):null)??'{}');
    return { mode: saved.mode === 'editor' ? 'editor' : 'pchip', inverted: Object.fromEntries(axes.map(axis => [axis, saved.inverted?.[axis] === true])) };
  } catch { return { mode: 'pchip', inverted: {} }; }
}
function LimitInput({label,value,onCommit}:{label:string;value:number;onCommit(value:number):void}) {
  const [draft,setDraft]=useState<string|null>(null);
  const discard=useRef(false);
  return <input className="limit-value limit-value-input" aria-label={label} type="number" min={0} max={100}
    value={draft??value} onChange={e=>setDraft(e.target.value)}
    onBlur={e=>{
      const v=e.target.valueAsNumber;
      if(!discard.current&&Number.isFinite(v)&&v>=0&&v<=100)onCommit(Math.round(v));
      setDraft(null);discard.current=false;
    }}
    onKeyDown={e=>{
      if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();discard.current=e.key==='Escape';e.currentTarget.blur();}
    }}/>;
}

export function DevicePanel({ reviewing, scripts, enabledAxes, getClock, onToggleAxis, onOutputChange }: Props) {
  const [deviceType, setDeviceType] = useState<'OSR2'|'SR6'>(()=>localStorage.getItem('studio-device')==='SR6'?'SR6':'OSR2');
  const [session, setSession] = useState<'none' | 'serial' | 'simulation'>('none');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('未连接；连接后需手动开启播放同步');
  const [sync, setSync] = useState(false);
  const [limits, setLimits] = useState(()=>loadLimits(deviceType));
  const [options, setOptions] = useState(()=>loadOptions(deviceType));
  const [positions, setPositions] = useState<Positions>({});
  const [detail, setDetail] = useState({ rate: 0, command: '', replaced: 0, count: 0 });
  const token=useRef<number|null>(null);
  const failure=useRef('');
  const [p99,setP99]=useState(0);
  const savedLog=useRef<unknown>(null);
  const revision=useRef(0);
  const sequence=useRef(0);
  const clockRef=useRef(getClock);
  clockRef.current=getClock;
  const fillsRef=useRef<Partial<Record<AxisName,HTMLDivElement|null>>>({});
  const allowed=useMemo(()=>hardwareAxes(deviceType),[deviceType]);
  const config:DeviceConfig=useMemo(()=>({scripts,enabled:enabledAxes,limits,mode:options.mode,
    inverted:options.inverted,sync}),[scripts,enabledAxes,limits,options,sync]);
  const send=(message:OutputMessage)=>{
    if(token.current!==null)window.desktopAPI.deviceSend(token.current,message);
  };
  const clock=()=>{
    if(token.current===null)return;
    send({type:'clock',packet:{clock:clockRef.current(),sequence:++sequence.current,revision:revision.current,stamped:Date.now()}});
  };
  useEffect(()=>{
    try{
      localStorage.setItem('studio-device',deviceType);
      localStorage.setItem(LIMIT_KEY+'.'+deviceType,JSON.stringify(limits));
      localStorage.setItem(OPTIONS_KEY+'.'+deviceType,JSON.stringify(options));
    }catch{setStatus('限位或设置保存失败');}
  },[deviceType,limits,options]);
  useLayoutEffect(()=>{
    if(session==='none'||token.current===null)return;
    send({type:'configure',config,device:deviceType,revision:++revision.current});
    clock();
  },[config,session,deviceType]);
  useEffect(()=>{onOutputChange?.({active:session!=='none',sync,type:session,device:deviceType,limits,mode:options.mode,inverted:options.inverted});},
    [session,sync,deviceType,limits,options,onOutputChange]);

  const saveLog=(data:unknown)=>{
    if(!data)return setStatus('当前还没有可导出的诊断');
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    const anchor=document.createElement('a');anchor.href=url;
    anchor.download='设备输出诊断-'+Date.now()+'.json';anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    setStatus('已导出调度统计与最近最多 6000 帧输出指令（非实测位置）');
  };
  const exportLog=()=>token.current===null ? saveLog(savedLog.current) : send({type:'log'});
  const disconnect=async()=>{
    const id=token.current;
    if(id===null)return;
    token.current=null;setBusy(true);setSync(false);
    try{savedLog.current=await window.desktopAPI.deviceClose(id);setStatus('已停止并断开（不自动回中）');}
    catch(e){setStatus('关闭状态待确认：'+String(e));}
    finally{setSession('none');setBusy(false);setPositions({});setDetail({rate:0,command:'',count:0,replaced:0});}
  };
  const drawTarget=useRef<Positions>({});
  useEffect(()=>{
    let displayTime=0;
    const dispose=window.desktopAPI.onDeviceEvent?.(m=>{
      if(token.current!==m.token)return;
      if(m.type==='view'){
        drawTarget.current=m.data.positions;
        if(performance.now()-displayTime>160){
          displayTime=performance.now();setP99(m.data.stats.p99Ms);
          setPositions(m.data.positions);setDetail(m.data);
        }
      }
      if(m.type==='log')saveLog(m.data);
      if(m.type==='fault'){failure.current=String(m.data);setStatus(failure.current);setSync(false);}
      if(m.type==='exit'){
        token.current=null;setSession('none');setBusy(false);setSync(false);setPositions({});
        setStatus(failure.current||'输出服务已结束，请检查后重新连接');
      }
    });
    const close=()=>{if(token.current!==null)void window.desktopAPI.deviceClose(token.current);token.current=null;};
    const suspend=()=>send({type:'suspend'});
    const stop=()=>{void disconnect();};
    const review=()=>{suspend();setSync(false);if(token.current!==null)setStatus('候选预览已暂停同步，结束后请手动开启');};
    window.addEventListener('studio-review',review);
    const control=()=>clock();
    const keys=(e:KeyboardEvent)=>{if(e.key==='Escape'&&token.current!==null)stop();};
    window.addEventListener('keydown',keys);
    window.addEventListener('studio-stop',stop);
    window.addEventListener('studio-suspend',suspend);
    window.addEventListener('pagehide',close);
    for(const name of ['pause','seeking','playing','waiting','ended'])document.addEventListener(name,control,true);
    return ()=>{
      window.removeEventListener('keydown',keys);
      window.removeEventListener('studio-stop',stop);
      window.removeEventListener('studio-suspend',suspend);
      window.removeEventListener('studio-review',review);
      window.removeEventListener('pagehide',close);
      for(const name of ['pause','seeking','playing','waiting','ended'])document.removeEventListener(name,control,true);
      dispose?.();close();
    };
  },[]);
  useEffect(()=>{
    drawTarget.current={};
    const display:Positions={};
    let frame=0;
    const paint=()=>{
      for(const a of axes){
        const el=fillsRef.current[a];if(!el)continue;
        const pos=drawTarget.current[a];
        display[a]=pos===undefined?undefined:pos*.65+(display[a]??pos)*.35;
        el.style.width=(display[a]??0)+'%';el.style.opacity=pos===undefined?'0':'.95';
      }
      if(session!=='none')frame=requestAnimationFrame(paint);
    };
    paint();
    const timer=session==='none'?undefined:setInterval(clock,16);
    return ()=>{clearInterval(timer);cancelAnimationFrame(frame);};
  },[session]);

  const begin=async(kind:'serial'|'simulation')=>{
    if(token.current!==null||busy)return;
    setBusy(true);setStatus(kind==='serial'?'请选择串口…':'正在启动模拟器…');
    try{
      const result=await window.desktopAPI.deviceOpen(kind);
      if(!result){setStatus('已取消连接');return;}
      failure.current='';savedLog.current=null;token.current=result.token;
      setSync(kind==='simulation');setSession(kind);
      setStatus(kind==='simulation'?'离线模拟 · 不连接硬件':deviceType+' 已连接 · 115200 / 8N1 · '+result.port+' · 输出未授权');
    }catch(e){setStatus('连接失败：'+String(e));}
    finally{setBusy(false);}
  };
  const connect=()=>begin('serial');
  const simulate=()=>begin('simulation');
  const confirmOutput=()=>session!=='serial'||window.confirm('设备没有实测位置回传。请先核对启用的轴、限位与初始位置，确认可以从各轴限位中点开始输出？');
  const changeSync=(value:boolean)=>{
    if(value&&!confirmOutput())return;
    if(!value)send({type:'suspend'});
    setSync(value);setStatus(value?'已开启同步 · 播放时输出':'已暂停同步');
  };
  const test=(selected:AxisName[],pos:number)=>{
    if(!confirmOutput())return;
    setSync(false);
    send({type:'configure',config:{...config,sync:false},device:deviceType,revision:++revision.current});
    send({type:'test',axes:selected.filter(a=>allowed.includes(a)),value:pos,stamped:Date.now()});
    setStatus('已暂停同步，手动测试启用轴；恢复请重新开启同步');
  };
  const updateLimit = (axis: AxisName, edge: 'min' | 'max', value: number) => setLimits(previous => ({ ...previous, [axis]: updateLimitEdge(previous[axis], edge, value) }));
  const active = session !== 'none';
  return (
    <section className="device-panel">
      <div className="device-heading"><strong>设备连接 / 调试</strong><span>{status}</span></div>
      <select aria-label="设备类型" value={deviceType} disabled={reviewing || active || busy} onChange={e => {const kind=e.target.value as 'OSR2'|'SR6';setDeviceType(kind);setLimits(loadLimits(kind));setOptions(loadOptions(kind));}}><option>OSR2</option><option>SR6</option></select>
      <button type="button" disabled={reviewing || active || busy} onClick={() => void connect()}>连接 USB 设备</button>
      <button type="button" disabled={reviewing || active || busy} onClick={simulate}>离线模拟</button>
      <button type="button" disabled={!active || busy} onClick={() => void disconnect()}>停止 / 断开</button>
      <label className="device-sync-toggle"><input type="checkbox" checked={sync} disabled={reviewing || !active || busy} onChange={e => changeSync(e.target.checked)} />播放时同步</label>
      <select aria-label="设备输出曲线" value={options.mode} onChange={e => setOptions(previous => ({ ...previous, mode: e.target.value as OutputMode }))}>
        <option value="pchip">MFP 兼容曲线（PCHIP）</option><option value="editor">跟随编辑器曲线</option>
      </select>
      <button type="button" disabled={reviewing || !active || busy} onClick={() => test(axes, 50)}>全部居中</button>
      <button type="button" disabled={reviewing || !active || busy} onClick={() => test(axes, 15)}>全部低位</button>
      <button type="button" disabled={reviewing || !active || busy} onClick={() => test(axes, 85)}>全部高位</button>
      <button type="button" onClick={exportLog}>导出输出诊断</button>
      <div className="device-output-note">
        固定采样目标 100 次/秒 · 实际调度 {detail.rate} 次/秒 · P99 {p99} ms · 已记录 {detail.count} 帧 · 替换过时待发帧 {detail.replaced} 次<br />
        播放 / 跳转后缓入 4 秒；首次位置未知，按限位中点估计，请先空载低幅测试。不自动扩大限位。PCHIP 是设备播放插值，不修改脚本或编辑器曲线。
        开启同步且有有效脚本时，无脚本的已启用轴保持在各自限位中点，暂停时不追随；若目标超出新限位请检查并重新连接；屏蔽轴不参与自动居中。限位最小跨度为 5。
        {detail.command ? <code>{detail.command}</code> : null}
      </div>
      <div className="device-limit-panel" aria-label="设备轴限位">
        <div className="device-limit-title">
          <strong>轴限位 / 命令位置估计</strong><span className="device-limit-note">无硬件回传 · 灰色表示未知 · 20–80 限位保留 60% 行程</span>
          <button type="button" onClick={() => setLimits(defaultLimits())}>重置限位</button>
        </div>
        {allowed.map(axis => {
          const limit = limits[axis];
          const position = positions[axis];
          return (
            <div className={'device-limit-row' + (enabledAxes[axis] ? '' : ' muted')} key={axis}>
              <button type="button" onClick={()=>onToggleAxis?.(axis)} className="limit-axis" aria-pressed={enabledAxes[axis]} title={axisToTCode[axis] + (enabledAxes[axis] ? ' 已启用' : ' 已屏蔽并保持')} >{axisDisplayName(axis)}<small>{axisToTCode[axis]}</small>{!enabledAxes[axis]?' · 已屏蔽':''}</button>
              <LimitInput label={axisDisplayName(axis)+'最低限位数值'} value={limit.min} onCommit={v=>updateLimit(axis,'min',v)} />
              <div className="dual-range" title={position === undefined ? '位置未知：尚无已发送命令' : '命令估计：' + position.toFixed(2) + '（不是实测）'}>
                <div className="limit-active-range" style={{ left: limit.min + '%', width: (limit.max - limit.min) + '%' }} />
                <div className="limit-position-fill" ref={element => { fillsRef.current[axis] = element; }} />
                <input aria-label={axisDisplayName(axis) + '最低限位'} type="range" min={0} max={100} value={limit.min} onChange={e => updateLimit(axis, 'min', Number(e.target.value))} />
                <input aria-label={axisDisplayName(axis) + '最高限位'} type="range" min={0} max={100} value={limit.max} onChange={e => updateLimit(axis, 'max', Number(e.target.value))} />
              </div>
              <LimitInput label={axisDisplayName(axis)+'最高限位数值'} value={limit.max} onCommit={v=>updateLimit(axis,'max',v)} />
              <div className="axis-test-buttons">
                <button disabled={reviewing || !active || busy || !enabledAxes[axis]} onClick={() => test([axis], 15)}>低</button>
                <button disabled={reviewing || !active || busy || !enabledAxes[axis]} onClick={() => test([axis], 50)}>中</button>
                <button disabled={reviewing || !active || busy || !enabledAxes[axis]} onClick={() => test([axis], 85)}>高</button>
              </div>
              <label className="axis-invert"><input type="checkbox" checked={!!options.inverted[axis]} onChange={e => setOptions(previous => ({ ...previous, inverted: { ...previous.inverted, [axis]: e.target.checked } }))} />反向</label>
            </div>
          );
        })}
      </div>
    </section>
  );
}
