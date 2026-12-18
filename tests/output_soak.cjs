// True elapsed-time run in a real Electron utility process, simulated sink only.
const {app,utilityProcess}=require('electron')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const root=path.resolve(__dirname,'..')
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'fs-output-soak-')))
const duration=Number(process.env.SOAK_SECONDS||60)*1000
const report=process.env.SOAK_REPORT
app.whenReady().then(()=>{
 const p=utilityProcess.fork(path.join(root,'dist-electron/engine/electron/engine/host.js'))
 const axes=['stroke','surge','sway','twist','roll','pitch']
 const record=fn=>Object.fromEntries(axes.map((a,i)=>[a,fn(i)]))
 const config={scripts:record(k=>({version:'1.0',actions:Array.from({length:6001},(_,i)=>({at:i*300,pos:Math.round(50+40*Math.sin(i*2.6+k))}))})),sync:true,mode:'pchip',limits:record(()=>({min:20,max:80})),enabled:record(()=>true)}
 let sequence=0, started, pulse, ok=false, lastReport=-1
 const dump=(type,data)=>{
   const result={type,elapsed:Date.now()-started,...data}
   console.log(JSON.stringify(result))
   if(report)fs.appendFileSync(report,JSON.stringify(result)+'\n')
 }
 p.on('spawn',()=>p.postMessage({type:'start'})) // no serial path
 p.on('message',({type,data})=>{
   if(type==='ready'){
     p.postMessage({type:'configure',device:'SR6',config,revision:1})
     started=Date.now()
     pulse=setInterval(()=>{
       const now=Date.now()
       p.postMessage({type:'clock',packet:{sequence:sequence++,revision:1,stamped:now,clock:{currentTimeMs:now-started,source:'synth',playing:true}}})
       if(now-started>=duration){clearInterval(pulse);p.postMessage({type:'stop'})}
     },18)
   }
   if(type==='view'){
     const minute=Math.floor((Date.now()-started)/60000)
     if(minute>lastReport){dump('progress',{...data.stats,writes:data.count});lastReport=minute}
   }
   if(type==='fault'){dump('fault',{data});clearInterval(pulse)}
   if(type==='closed'){
     const {stats}=data
     ok=stats.ticks>=duration/11&&stats.p99Ms<=20&&data.count>duration/11&&!data.failure
     dump('complete',{clock:data.clockType,...stats,count:data.count,replaced:data.replacedPendingFrames,ok})
   }
 })
 p.once('exit',()=>app.exit(ok?0:1))
 setTimeout(()=>{p.kill();app.exit(1)},duration+18000)
}).catch(e=>{console.error(e);app.exit(1)})
