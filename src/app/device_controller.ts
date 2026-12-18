import {sameCurve} from './project_session';
import type { AxisName, AxisScripts, FunscriptAction } from '../core/types';
import { deviceAxes, clamp, encodeFrame, encodePosition, mapLimit, prepareActions, sampleActions, UPDATE_MS, type AxisLimits, type OutputMode, type Positions } from '../core/device_output';

export type MediaClock = { currentTimeMs: number; playing: boolean; seeking?: boolean; source?: string; playbackRate?: number };
export type DeviceConfig = { scripts: AxisScripts; enabled: Record<AxisName, boolean>; limits: AxisLimits; mode: OutputMode; sync: boolean; inverted?: Partial<Record<AxisName, boolean>> };
export type OutputFrame = { timeMs: number; raw: Positions; positions: Positions; reason: string; force?: boolean };
export type OutputRecord = OutputFrame & { command: string; elapsedMs: number; sendIntervalMs: number; queueDelayMs: number; writeMs: number };
type PendingFrame = OutputFrame & { sampleIntervalMs: number; queuedAt: number };

/** Single in-flight write plus ONE replaceable latest frame. Never queue old playback. */
export class LatestFrameWriter {
  private pending?: PendingFrame;
  private inFlight = false;
  private closed = false;
  private lastAt?: number;
  private lastTickAt?: number;
  private movement: Partial<Record<AxisName, { from: number; to: number; at: number; duration: number }>> = {};
  last: Positions = {};
  records: OutputRecord[] = [];
  replaced = 0;
  failure?: string;
  get busy() { return this.inFlight; }
  constructor(private write: (text: string) => Promise<void>, private now: () => number = () => performance.now(), private onError: (error: string) => void = () => {}) {}
  submit(frame: OutputFrame) {
    if (this.closed || this.failure) return;
    if (this.pending) this.replaced++;
    const now = this.now();
    this.pending = { ...frame, queuedAt: now, sampleIntervalMs: this.lastTickAt === undefined ? UPDATE_MS : Math.max(1, now - this.lastTickAt) };
    this.lastTickAt = now;
    if (!this.inFlight) void this.flush();
  }
  estimate(now = this.now()): Positions {
    const result = { ...this.last };
    for (const axis of deviceAxes) {
      const move = this.movement[axis];
      if (move) result[axis] = move.from + (move.to - move.from) * clamp((now - move.at) / move.duration, 0, 1);
    }
    return result;
  }
  discardPending() { this.pending = undefined; }
  close() { this.closed = true; this.pending = undefined; }
  private async flush() {
    const frame = this.pending;
    if (!frame || this.closed || this.failure) return;
    this.pending = undefined;
    const changed: Positions = {};
    for (const axis of deviceAxes) {
      const pos = frame.positions[axis];
      if (Number.isFinite(pos) && (frame.force || this.last[axis] === undefined || encodePosition(pos!) !== encodePosition(this.last[axis]!))) changed[axis] = pos;
    }
    const started = this.now();
    // A long unchanged plateau is NOT a long interpolation interval. MFP uses
    // the fixed-update tick interval, not time since the last dirty write.
    const elapsed = frame.sampleIntervalMs;
    const sendInterval = this.lastAt === undefined ? UPDATE_MS : Math.max(1, started - this.lastAt);
    // Fixed-update duration, never multi-second node lookahead. Cap after a stalled renderer.
    const interval = Math.min(50, elapsed);
    const command = encodeFrame(changed, interval);
    if (!command) return;
    const from = this.estimate(started);
    this.inFlight = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([this.write(command), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('串口写入超过 1000ms，已停止输出，请断开并检查设备。')), 1000); })]);
      if (this.closed) return;
      const done = this.now();
      for (const axis of deviceAxes) if (changed[axis] !== undefined) {
        this.movement[axis] = { from: from[axis] ?? changed[axis]!, to: changed[axis]!, at: done, duration: Math.max(1, Math.floor(interval + .75)) };
        this.last[axis] = changed[axis];
      }
      this.lastAt = started;
      this.records.push({ ...frame, positions: { ...frame.positions }, command, elapsedMs: elapsed, sendIntervalMs: sendInterval, queueDelayMs: started - frame.queuedAt, writeMs: done - started });
      if (this.records.length > 6000) this.records.shift();
    } catch (error) {
      this.failure = error instanceof Error ? error.message : '串口写入失败';
      this.pending = undefined;
      this.onError(this.failure);
    } finally {
      if (timer) clearTimeout(timer);
      this.inFlight = false;
      if (!this.closed && !this.failure && this.pending) void this.flush();
    }
  }
}

/** Pure-clock controller shared by real serial output and offline simulation. */
export class DeviceController {
  private config?: DeviceConfig;
  private actions = {} as Record<AxisName, FunscriptAction[]>;
  private transitions: Partial<Record<AxisName, { from: number; start: number }>> = {};
  private previous?: MediaClock & { wall: number };
  private active = false;
  blocked = '';
  private manual: Positions = {};
  private manualSource: Positions = {};
  readonly resyncMs = 4000;
  raw: Positions = {};
  output: Positions = {};
  constructor(readonly writer: LatestFrameWriter) {}

  configure(config: DeviceConfig, now: number) {
    const old=this.config;
    const estimate=this.writer.estimate(now);
    const changed=new Set<AxisName>();
    for(const axis of deviceAxes){
      const track=config.scripts[axis];
      const curveChanged=!old || !sameCurve(old.scripts[axis].actions,track.actions);
      if(curveChanged)this.actions[axis]=prepareActions(track.actions);
      const range=config.limits[axis];
      const rangeChanged=!old || old.limits[axis].min!==range.min || old.limits[axis].max!==range.max;
      if(!old || curveChanged || rangeChanged || old.enabled[axis]!==config.enabled[axis] ||
        old.sync!==config.sync || old.mode!==config.mode || old.inverted?.[axis]!==config.inverted?.[axis] ||
        old.scripts[axis].inverted!==track.inverted)changed.add(axis);
      if(config.enabled[axis] && (rangeChanged || !old?.enabled[axis])) {
        const outputs=[estimate[axis],this.writer.last[axis],this.output[axis]];
        if(!Number.isFinite(range.min)||!Number.isFinite(range.max)||range.min<0||range.max>100||range.max-range.min<5 ||
          outputs.some(p=>p!==undefined && (p<range.min || p>range.max))) {
          this.blocked='新限位不包含最近的指令位置，已暂停输出。请核对实际位置与限位后断开并重新连接。';
        }
      }
    }
    this.config={...config,enabled:{...config.enabled},inverted:{...config.inverted},
      limits:Object.fromEntries(deviceAxes.map(a=>[a,{...config.limits[a]}])) as AxisLimits};
    if(!changed.size)return;
    this.writer.discardPending();
    if(this.blocked){
      this.active=false;this.manual={};this.transitions={};this.previous=undefined;
      return;
    }
    if(old && old.sync!==config.sync)this.hold(now);
    for(const axis of changed){
      if(!config.enabled[axis] || config.sync){
        delete this.manual[axis];delete this.manualSource[axis];
      }
      if(!config.enabled[axis]){
        delete this.transitions[axis];
        continue;
      }
      if(this.manualSource[axis]!==undefined)this.manual[axis]=mapLimit(this.manualSource[axis]!,config.limits[axis]);
      if(this.active)this.transitions[axis]={from:estimate[axis]??mapLimit(50,config.limits[axis]),start:now};
    }
  }

  manualPosition(axis: AxisName, raw: number, now: number) {
    const config=this.config;
    if(!config || config.sync || this.blocked || !config.enabled[axis] || !Number.isFinite(raw))return;
    this.manualSource[axis]=raw;
    this.manual[axis]=mapLimit(raw,config.limits[axis]);
    this.transitions[axis]={from:this.writer.estimate(now)[axis]??mapLimit(50,config.limits[axis]),start:now};
    this.writer.discardPending();
  }

  tick(clock: MediaClock | null, now: number) {
    const config=this.config;
    if(!config || this.writer.failure || this.blocked)return;
    const playing=config.sync && clock && Number.isFinite(clock.currentTimeMs) && clock.playing && !clock.seeking &&
      deviceAxes.some(a=>config.enabled[a] && this.actions[a].length>0);
    if(!playing && (config.sync || !Object.keys(this.manual).length)){
      if(this.active)this.hold(now);
      return;
    }
    const previous=this.previous;
    const estimate=this.writer.estimate(now);
    const jump=playing && previous && (clock!.source!==previous.source ||
      Math.abs(clock!.currentTimeMs-previous.currentTimeMs-(now-previous.wall)*(clock!.playbackRate??1))>120);
    if(playing && (!previous||jump)){
      this.writer.discardPending();
      for(const a of deviceAxes)if(config.enabled[a]){
        this.transitions[a]={from:estimate[a]??mapLimit(50,config.limits[a]),start:now};
      }
    }
    const desired:Positions={},raw:Positions={};
    for(const axis of deviceAxes){
      if(!config.enabled[axis])continue;
      let target=this.manual[axis];
      if(playing){
        // An explicitly enabled axis without a track holds its own range midpoint.
        const value=sampleActions(this.actions[axis],clock!.currentTimeMs,config.mode);
        raw[axis]=Boolean(config.scripts[axis].inverted)!==Boolean(config.inverted?.[axis])?100-value:value;
        target=mapLimit(raw[axis]!,config.limits[axis]);
      }
      if(target===undefined)continue;
      const transition=this.transitions[axis];
      if(transition){
        const t=clamp((now-transition.start)/this.resyncMs,0,1);
        target=transition.from+(target-transition.from)*t;
        if(t>=1)delete this.transitions[axis];
      }
      desired[axis]=clamp(target,config.limits[axis].min,config.limits[axis].max);
    }
    this.raw=raw;this.output=desired;this.active=true;
    this.writer.submit({timeMs:clock?.currentTimeMs??0,raw,positions:desired,
      reason:!config.sync?'manual':jump?'seek/resync':'fixed-update'});
    this.previous=playing?{...clock!,wall:now}:undefined;
  }

  hold(now: number) {
    this.writer.discardPending();
    if(this.active&&!this.blocked){
      const positions=this.writer.estimate(now);
      for(const a of deviceAxes)if(!this.config?.enabled[a])delete positions[a];
      this.writer.submit({timeMs:this.previous?.currentTimeMs??0,raw:{},positions,reason:'stop/hold',force:true});
    }
    this.previous=undefined;this.active=false;
    this.transitions={};this.manual={};this.manualSource={};
  }
}
