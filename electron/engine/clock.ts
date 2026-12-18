import {runSampler} from '../../src/app/output_scheduler';
import {UPDATE_MS} from '../../src/core/device_output';

// No global timer-resolution change. One auto-reset timer per active output process.
// https://learn.microsoft.com/windows/win32/api/synchapi/nf-synchapi-createwaitabletimerexw
export function startClock(tick:()=>void, fault:(e:Error)=>void) {
  if(process.platform!=='win32')return {kind:'node',close:runSampler(tick)};
  const kernel=(require('koffi') as typeof import('koffi')).load('kernel32.dll');
  const create=kernel.func('void * __stdcall CreateWaitableTimerExW(void *, void *, uint32_t, uint32_t)');
  const set=kernel.func('int __stdcall SetWaitableTimer(void *, int64_t *, int, void *, void *, int)');
  const wait=kernel.func('uint32_t __stdcall WaitForSingleObject(void *, uint32_t)');
  const close=kernel.func('int __stdcall CloseHandle(void *)');
  const handle=create(null,null,2,0x100002); // high resolution; SYNCHRONIZE | TIMER_MODIFY_STATE
  if(!handle)return {kind:'node',close:runSampler(tick)};
  const due=Buffer.alloc(8);
  let stopped=false,pending=false,closed=false,next=performance.now()+UPDATE_MS;
  function release(){if(!closed){closed=true;close(handle);}}
  function schedule(){
    if(stopped)return release();
    const delay=next-performance.now();
    due.writeBigInt64LE(-BigInt(Math.max(10000,Math.round(delay*10000))));
    if(!set(handle,due,0,null,null,0)){release();return fault(new Error('定时器设置失败'));}
    pending=true;
    wait.async(handle,150,(err:Error|null,result:number)=>{
      pending=false;
      if(stopped)return release();
      if(err||result!==0){release();return fault(err||new Error('独立输出时钟超时'));}
      tick();
      next+=UPDATE_MS;
      const now=performance.now();
      if(next-now<2)next=now+UPDATE_MS;
      schedule();
    });
  }
  schedule();
  return {kind:'waitable',close:()=>{stopped=true;if(!pending)release();}};
}

