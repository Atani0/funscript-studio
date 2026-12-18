import {startClock} from './clock';
import { OutputScheduler, type OutputMessage } from '../../src/app/output_scheduler';
import type { BindingPortInterface } from '@serialport/bindings-cpp';

type Start={type:'start';path?:string};
type OpenPort=(file:string)=>Promise<BindingPortInterface>;
export const serialOpen:OpenPort=async file=>{
  const {autoDetect}=await import('@serialport/bindings-cpp');
  const port=await autoDetect().open({path:file,baudRate:115200,dataBits:8,stopBits:1,parity:'none',rtscts:false,lock:true});
  try {await port.set({dtr:true,rts:true});return port;}
  catch(error){await port.close();throw error;}
};

export function runService(openPort:OpenPort=serialOpen) {
  const parent=process.parentPort;
  let port:BindingPortInterface|undefined;
  let clockType='initializing';
  let closing=false,started=false;
  let lastMessage=performance.now();
  let halt=()=>{};
  let display:ReturnType<typeof setInterval>|undefined;
  const send=(type:string,data?:unknown)=>parent.postMessage({type,data});
  const delay=(ms:number)=>new Promise<void>(r=>setTimeout(r,ms));
  const scheduler=new OutputScheduler(async text=>{
    if(port)await port.write(Buffer.from(text,'ascii'));
  },()=>performance.now(),message=>{if(!closing){send('fault',message);void stop();}});
  async function stop(){
    if(closing)return;
    closing=true;halt();clearInterval(display);
    const timeout=setTimeout(()=>process.exit(2),1800);
    scheduler.stop();
    const start=performance.now();
    while(scheduler.controller.writer.busy&&performance.now()-start<950)await delay(5);
    scheduler.controller.writer.close();
    if(port?.isOpen)await port.close().catch(()=>{});
    send('closed',{...scheduler.log(),clockType});
    clearTimeout(timeout);
    setTimeout(()=>process.exit(0),40);
  }
  async function drain(p:BindingPortInterface){
    const bytes=Buffer.alloc(4096);
    while(!closing && p.isOpen){
      const {bytesRead}=await p.read(bytes,0,bytes.length);
      if(!bytesRead)await delay(5);
    }
    if(!closing)throw new Error('串口已断开');
  }
  function fail(e:unknown){if(!closing){send('fault',String(e));void stop();}}
  parent.on('message',async ({data}:{data:OutputMessage|Start})=>{
    if(closing)return;
    lastMessage=performance.now();
    try{
      if(data.type==='stop'){await stop();return;}
      if(data.type==='start'){
        if(started)throw new Error('重复连接');
        started=true;
        if(data.path){
          port=await openPort(data.path);
          if(closing){await port.close();return;}
          void drain(port).catch(fail);
        }
        const clock=startClock(()=>{try{scheduler.tick();}catch(e){fail(e);}},fail);
        halt=clock.close;clockType=clock.kind;
        let last=performance.now(),n=0,rate=0;
        display=setInterval(()=>{
          const now=performance.now();
          if(now-lastMessage>3000)return fail('主控已离线');
          const view=scheduler.view();
          if(now-last>=1000){rate=Math.round((view.stats.ticks-n)*1000/(now-last));last=now;n=view.stats.ticks;}
          send('view',{...view,rate,clockType});
        },33);
        send('ready');return;
      }
      if(!started)return;
      if(data.type==='log')send('log',scheduler.log());
      else scheduler.handle(data);
    }catch(error){fail(error);}
  });
  setTimeout(()=>{if(!started)void stop();},10000).unref();
}
