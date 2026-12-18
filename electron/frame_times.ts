import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';

// Packet PTS, not decode order or average FPS. Keep at most one movie in memory.
let cache: {key:string; result:Promise<number[]>; stop():void} | undefined;
export function closeFrameIndex() { cache?.stop(); cache=undefined; }
export async function frameTimes(file:string,ffmpeg:string) {
  const info=await stat(file);
  const key=file+':'+info.size+':'+info.mtimeMs;
  if(cache?.key===key)return cache.result;
  closeFrameIndex();
  const child=spawn(ffmpeg,['-nostdin','-v','error','-protocol_whitelist','file,pipe','-i',file,
    '-map','0:v:0','-c:v','copy','-f','framecrc','-'],{windowsHide:true,stdio:['ignore','pipe','ignore']});
  const result=new Promise<number[]>((resolve,reject)=>{
    const times:number[]=[];
    let scale=0;
    const reader=createInterface({input:child.stdout});
    reader.on('line',line=>{
      const tb=line.match(/^#tb 0:\s*(\d+)\/(\d+)/);
      if(tb)scale=1000*Number(tb[1])/Number(tb[2]);
      if(!scale||line[0]!=='0')return;
      const ms=Number(line.split(',',3)[2])*scale;
      if(Number.isFinite(ms)&&ms>=0)times.push(ms);
      if(times.length>1500000)child.kill();
    });
    child.once('error',reject);
    child.once('close',code=>{
      if(code!==0||times.length===0)return reject(new Error('无法读取视频帧时间戳'));
      resolve(times.sort((a,b)=>a-b).filter((t,i,all)=>i===0||t>all[i-1]));
    });
  });
  cache={key,result,stop:()=>{if(child.exitCode===null)child.kill();}};
  try{return await result;}catch(e){if(cache?.key===key)cache=undefined;throw e;}
}
export function stepFrame(times:number[],ms:number,step:number) {
  let lo=0,hi=times.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(times[mid]<=ms+0.25)lo=mid+1;else hi=mid;}
  return times[Math.min(times.length-1,Math.max(0,lo-1+step))];
}
