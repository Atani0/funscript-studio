const {test}=require('node:test')
const assert=require('node:assert/strict')
const {OutputScheduler,MAX_CLOCK_AGE}=require('../dist-electron/engine/src/app/output_scheduler')
const {deviceAxes,defaultLimits}=require('../dist-electron/engine/src/core/device_output')
const settle=()=>new Promise(r=>setImmediate(r))
function fixture(data,device='OSR2'){
 let t=0,seq=0
 const out=[],faults=[]
 const engine=new OutputScheduler(async s=>out.push(s),()=>t,msg=>faults.push(msg))
 const scripts=Object.fromEntries(deviceAxes.map(a=>[a,{actions:data}]))
 const config={scripts,sync:true,limits:defaultLimits(),enabled:Object.fromEntries(deviceAxes.map(a=>[a,true])),mode:'pchip'}
 engine.handle({type:'configure',device,revision:1,config})
 const send=(pos=t,rev=1,age=0,sequence=++seq)=>engine.handle({type:'clock',packet:{clock:{source:'synthetic',currentTimeMs:pos,playing:true},revision:rev,sequence,stamped:t-age}},t)
 const step=async(time,feed=true)=>{t=time;if(feed)send();engine.tick();await settle()}
 return {engine,config,out,faults,send,step}
}
test('OSR2 capability mask, version fence, stale clock rejection and deadman latch',async()=>{
 const f=fixture([{at:0,pos:12},{at:4010,pos:87}])
 f.send(10,0);f.send(20,1,MAX_CLOCK_AGE+1);await f.step(0,false);assert.equal(f.out.length,0)
 await f.step(1);assert.equal(f.out.length,1)
 assert.doesNotMatch(f.out[0],/L1|L2/);assert.match(f.out[0],/R2/)
 f.send(4500,1,0,1)
 await f.step(11,false)
 assert.equal(f.engine.controller.previous.currentTimeMs,11)
 await f.step(MAX_CLOCK_AGE+2,false);assert.equal(f.faults.length,1)
 const n=f.out.length
 await f.step(240);assert.equal(f.out.length,n)
})
test('a frozen media position cannot keep the output alive',async()=>{
 const f=fixture([{at:0,pos:100}])
 for(let n=0;n<=260;n+=10){f.send(0);await f.step(n,false)}
 assert.equal(f.faults.length,1)
})
test('six axes, 6001 nodes each: synthetic half hour, compare all steady samples and peaks at 10ms resolution',async()=>{
 const data=Array.from({length:6001},(_,i)=>({at:i*300,pos:i%2?90:10})),f=fixture(data,'SR6')
 let max=0, peaks=0, w=0
 for(let time=0;time<1800000;time+=10){
   await f.step(time,time%20===0)
   if(time<4000)continue
   // Reference: adjacent opposite slopes -> zero tangent at each turning point.
   const k=Math.floor(time/300),u=(time%300)/300,y=u*u*(3-2*u)
   const expected=20+.6*(k%2?90-80*y:10+80*y)
   const cmds=f.out[w=time/10].trim().split(' ')
   assert.equal(cmds.length,6)
   for(const cmd of cmds)max=Math.max(max,Math.abs(parseInt(cmd.slice(2,6),10)*100/9999-expected))
   if(time%300===0){
     const values=[f.out[w-1],f.out[w]].map(c=>+c.slice(2,6))
     assert.equal(values[1]>values[0],!!(k%2));peaks++
   }
 }
 assert.equal(f.faults.length,0);assert.equal(w+1,180000)
 assert.ok(max<=0.0051)
 console.log({maxPositionError:max,onTimePeaks:peaks,recordLimit:f.engine.log().records.length})
})
