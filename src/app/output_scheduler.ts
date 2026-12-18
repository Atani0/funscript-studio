import { DeviceController, LatestFrameWriter, type DeviceConfig, type MediaClock } from './device_controller';
import { deviceAxes, UPDATE_MS } from '../core/device_output';

export const MAX_CLOCK_AGE=180;
export const hardwareAxes=(kind:'OSR2'|'SR6')=>deviceAxes.filter(a=>kind==='SR6'||(a!=='surge'&&a!=='sway'));
export type ClockPacket={ clock:MediaClock|null; stamped:number; sequence:number; revision:number };
export type OutputMessage=
  | {type:'configure'; config:DeviceConfig;revision:number;device:'OSR2'|'SR6'}
  | {type:'clock'; packet:ClockPacket}
  | {type:'test'; axes:(typeof deviceAxes)[number][]; value:number; stamped:number}
  | {type:'stop'|'log'|'suspend'};

class IntervalStats {
  private bins=new Uint32Array(252);
  private count=0;
  private late=0;
  private worst=0;
  private last?:number;
  private gaps:{time:number;gap:number}[]=[];
  add(now:number){
    if(this.last!==undefined){
      const delta=now-this.last;
      this.bins[Math.min(251,Math.ceil(delta))]++;
      this.count++;
      this.worst=Math.max(this.worst,delta);
      if(delta>50){
        this.late++;
        if(this.gaps.length===500)this.gaps.shift();
        this.gaps.push({time:Math.round(now),gap:+delta.toFixed(2)});
      }
    }
    this.last=now;
  }
  summary(){
    let n=0,p99=0;
    for(;p99<this.bins.length;p99++){
      n+=this.bins[p99];
      if(n>=this.count*.99)break;
    }
    return {ticks:this.count,p99Ms:p99,maxMs:+this.worst.toFixed(2),over50:this.late};
  }
  log(){return {...this.summary(),recentGaps:this.gaps};}
}

/** Runs outside Chromium's UI thread. No timer replays missed samples. */
export class OutputScheduler {
  readonly controller:DeviceController;
  readonly stats=new IntervalStats();
  private anchor?:{value:MediaClock;received:number};
  private seen=-1;
  private revision=-1;
  private config?:DeviceConfig;
  private stopped=false;
  private manually=false;
  private heartbeat?:number;
  private expired=false;
  private lastPosition?:number;
  private advancedAt=0;
  private kind:'OSR2'|'SR6'='OSR2';
  private writes=0;
  constructor(write:(s:string)=>Promise<void>,private now:()=>number,private fault:(message:string)=>void) {
    this.controller=new DeviceController(new LatestFrameWriter(async s=>{await write(s);this.writes++;},now,fault));
  }
  suspend(){
    this.anchor=undefined;this.manually=false;
    this.controller.hold(this.now());
  }
  handle(message:OutputMessage,receivedWall=Date.now()){
    if(this.stopped)return;
    const now=this.now();
    if(message.type==='suspend'){this.suspend();return;}
    if(message.type==='configure'){
      if(!Number.isSafeInteger(message.revision)||message.revision<=this.revision)return;
      this.revision=message.revision;
      const config=message.config;
      if(!['SR6','OSR2'].includes(message.device)||!['pchip','editor'].includes(config.mode)||typeof config.sync!=='boolean')
        throw new Error('配置无效');
      const permitted=hardwareAxes(message.device);
      for(const axis of deviceAxes){
        const limit=config.limits[axis];
        if(!limit || !Number.isFinite(limit.min)||!Number.isFinite(limit.max)||limit.min<0||limit.max>100||limit.max-limit.min<5 ||
          !Array.isArray(config.scripts[axis]?.actions))throw new Error('轴或限位无效');
        config.enabled[axis]=config.enabled[axis]===true && permitted.includes(axis);
      }
      if(this.config?.sync!==config.sync){this.suspend();this.expired=false;}
      this.kind=message.device;this.config=config;
      this.controller.configure(config,now);
      if(this.controller.blocked)this.fault(this.controller.blocked);
      return;
    }
    if(message.type==='test'){
      if(!this.config || this.config.sync || Math.abs(receivedWall-message.stamped)>MAX_CLOCK_AGE || ![15,50,85].includes(message.value))return;
      this.manually=true;this.heartbeat=now;
      for(const a of message.axes)if(deviceAxes.includes(a))this.controller.manualPosition(a,message.value,now);
      return;
    }
    if(message.type!=='clock')return;
    const {clock,sequence,revision,stamped}=message.packet;
    const age=receivedWall-stamped;
    if(!Number.isSafeInteger(sequence)||sequence<=this.seen||revision!==this.revision||!Number.isFinite(age)||age>MAX_CLOCK_AGE||age< -30)return;
    this.seen=sequence;
    this.heartbeat=now-Math.max(age,0);
    if(!this.config?.sync)return;
    if(!clock||!clock.playing||clock.seeking||!Number.isFinite(clock.currentTimeMs)||clock.currentTimeMs<0||
      !Number.isFinite(clock.playbackRate??1)||(clock.playbackRate??1)<=0){
      this.suspend();this.lastPosition=undefined;return;
    }
    if(this.lastPosition!==clock.currentTimeMs){this.lastPosition=clock.currentTimeMs;this.advancedAt=now;}
    if(this.anchor && this.anchor.value.source!==clock.source)this.suspend();
    this.anchor={value:clock,received:this.heartbeat};
  }
  tick(){
    if(this.stopped)return;
    const now=this.now();
    this.stats.add(now);
    if((this.anchor||this.manually)&&this.heartbeat!==undefined &&
      (now-this.heartbeat>MAX_CLOCK_AGE || (this.anchor && now-this.advancedAt>MAX_CLOCK_AGE))){
      this.suspend();
      if(!this.expired){this.expired=true;this.fault('播放时钟已超时，输出已停止。请确认状态后重新开启同步。');}
      return;
    }
    if(this.expired||(!this.anchor&&!this.manually))return;
    const a=this.anchor;
    const clock=a?{...a.value,currentTimeMs:a.value.currentTimeMs+(now-a.received)*(a.value.playbackRate??1)}:null;
    this.controller.tick(clock,now);
  }
  view(){
    const w=this.controller.writer;
    return {positions:w.estimate(),raw:this.controller.raw,command:w.records.at(-1)?.command.trim()||'',
      count:this.writes,replaced:w.replaced,stats:this.stats.summary()};
  }
  log(){
    const w=this.controller.writer;
    return {version:2,device:this.kind,mode:this.config?.mode,limits:this.config?.limits,
      inverted:this.config?.inverted,enabledAxes:this.config?.enabled,targetIntervalMs:UPDATE_MS,
      resyncMs:this.controller.resyncMs,positionMeaning:'command estimate, not hardware telemetry',
      replacedPendingFrames:w.replaced,failure:w.failure||this.controller.blocked,
      stats:this.stats.log(),count:this.writes,records:w.records};
  }
  stop(){this.suspend();this.stopped=true;}
}

export function runSampler(tick:()=>void){
  let deadline=performance.now()+UPDATE_MS;
  let timer:ReturnType<typeof setTimeout>;
  let running=true;
  const step=()=>{
    if(!running)return;
    tick();
    deadline+=UPDATE_MS;
    const now=performance.now();
    if(deadline<now+1)deadline=now+UPDATE_MS;
    timer=setTimeout(step,Math.max(1,Math.round(deadline-now)));
  };
  timer=setTimeout(step,UPDATE_MS);
  return ()=>{running=false;clearTimeout(timer);};
}
