// This fixture must never call list() or open() on a physical port.
const path=require('node:path')
const {runService}=require(path.join(process.env.TEST_APP_ROOT||path.resolve(__dirname,'..'),'dist-electron/engine/electron/engine/service.js'))
runService(async file=>{
 if(file!=='test-only')throw Error('No USB in tests')
 return {
   isOpen:true,
   read:()=>new Promise((_,reject)=>setTimeout(()=>reject(Error('mock unplug')),2200)),
   write:async b=>{if(!Buffer.isBuffer(b)||!b.toString().endsWith('\n'))throw Error('missing newline')},
   close:async function(){this.isOpen=false}
 }
})
