// Local benchmark of production UI + popup. Never connects hardware or uploads media.
// TEST_APP_ROOT=baseline optional, TEST_PREPARE_CACHE enables production compatibility preparation.
const {app,BrowserWindow,ipcMain,session}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const root=process.env.TEST_APP_ROOT||path.resolve(__dirname,'..');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'fs-app-probe-'));
app.setPath('userData',temp);
const windows=[];
app.whenReady().then(async()=>{
  session.defaultSession.setPermissionCheckHandler(()=>false);
  session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  const media=path.resolve(process.argv[2]);
  let playable={name:path.basename(media),path:media,url:pathToFileURL(media).href};
  if(process.env.TEST_PREPARE_CACHE) playable=await require('../dist-electron/media_preview').prepareVideoPreview(media,process.env.TEST_PREPARE_CACHE,require('ffmpeg-static'));
  const create=()=>{
    const win=new BrowserWindow({show:false,width:1400,height:1000,webPreferences:{
      offscreen:true,backgroundThrottling:false,contextIsolation:true,preload:path.join(__dirname,'device_ui_test_preload.cjs')}});
    win.webContents.setFrameRate(60);win.webContents.on('paint',()=>{});windows.push(win);return win;
  };
  const main=create();let preview;
  ipcMain.handle('test-video-info',()=>playable);
  ipcMain.handle('test-scripts',()=>[{name:'probe.funscript',content:JSON.stringify({version:'1.0',actions:Array.from({length:180},(_,i)=>({at:i*250,pos:i%2?80:20}))})}]);
  ipcMain.on('test-master-state',(_e,s)=>preview?.webContents.send('test-state',s));
  ipcMain.on('test-preview-control',(_e,c)=>main.webContents.send('test-control',c));
  ipcMain.handle('test-open-preview',async(_e,r)=>{
    preview=create();const page=path.join(temp,'preview.html');
    fs.writeFileSync(page,require(path.join(root,'dist-electron/preview_document')).createPreviewDocument('Local benchmark',playable.url,r.currentTimeMs));
    await preview.loadFile(page);return {ok:true};
  });
  await main.loadFile(path.join(root,'dist/index.html'));
  const js=code=>main.webContents.executeJavaScript(code,true);
  const ready=async predicate=>{for(let i=0;i<300;i++){if(await js(predicate))return;await wait(50);}throw Error('Timeout '+predicate);};
  await ready('document.body.textContent.includes("离线模拟")');await wait(200);
  main.webContents.send('test-control',{type:'importVideo',videoPath:media});
  await ready('document.querySelector("video")?.readyState>=2');
  await js('document.querySelector("video").muted=true;document.querySelector("video").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:100,clientY:100}))');
  await wait(100);
  await js('Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="窗口化视频预览")?.click()');
  for(let i=0;i<100&&!preview;i++)await wait(50);
  if(!preview)throw Error('No preview window');await wait(300);
  const measure=`(()=>{const v=document.querySelector('video');window.__bench={seeks:0};v.addEventListener('seeking',()=>window.__bench.seeks++);return true})()`;
  await js(measure);await preview.webContents.executeJavaScript(measure);
  await js('document.querySelector("video").play()');
  await wait(12000);
  const sample=`(()=>{const v=document.querySelector('video'),q=v.getVideoPlaybackQuality();return {time:v.currentTime,total:q.totalVideoFrames,dropped:q.droppedVideoFrames,seeks:window.__bench.seeks}})()`;
  const result={main:await js(sample),preview:await preview.webContents.executeJavaScript(sample),compatibilityCopy:!!playable.converted};
  await js('document.querySelector("video").pause()');
  console.log(JSON.stringify(result));windows.forEach(w=>w.webContents.stopPainting());app.exit(0);
}).catch(e=>{console.error(e);windows.forEach(w=>{if(!w.isDestroyed())w.destroy()});app.exit(1)});
