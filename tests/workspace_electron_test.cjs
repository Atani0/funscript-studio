// Production React + real HTML video + real preview document, simulated output ONLY.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'funscript-device-ui-test-'));
app.setPath('userData', path.join(temp, 'profile'));
const root = process.env.TEST_APP_ROOT || path.resolve(__dirname, '..');
const { createPreviewDocument } = require(path.join(root, 'dist-electron/preview_document.js'));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const windows = [];
app.whenReady().then(async () => {
  // Fail closed: this test cannot acquire a real serial/USB device.
  session.defaultSession.setPermissionRequestHandler((_w, _p, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.on('will-download', event => event.preventDefault());
  const media = path.join(temp, 'synthetic-portrait.mp4');
  const result = spawnSync(process.env.TEST_FFMPEG || require('ffmpeg-static'), ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=180x320:rate=24','-vf','select=not(eq(n\\,3))','-vsync','0','-t','30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', media], { windowsHide: true });
  assert.equal(result.status, 0, String(result.stderr));
  const source = pathToFileURL(media).href;
  const create = () => {
    const win = new BrowserWindow({ show: false, useContentSize:true, width: 1280, height: 720, webPreferences: { preload: path.join(__dirname, 'device_ui_test_preload.cjs'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    windows.push(win);
    return win;
  };
  const main = create(); let preview;
  const {registerOutput}=require(path.join(root,'dist-electron/output_bridge.js'));
  const stop=registerOutput(()=>main,async()=> "test-only",path.join(__dirname,'mock_device_service.cjs'));
  ipcMain.handle('test-video-info', async () => ({ name: 'synthetic.mp4', path: media, url: source }));
  ipcMain.handle('test-scripts', async () => ['stroke','roll','pitch','sway','surge','twist'].map((axis, index) => ({
    name: 'synthetic' + (axis === 'stroke' ? '' : '.' + axis) + '.funscript',
    content: JSON.stringify({version:'1.0', actions: Array.from({length:601},(_,i)=>({at:i*50,pos:Math.round(50+Math.cos(i*.24+index)*Math.sin(i*.028)*38)}))}),
  })));
  ipcMain.on('test-master-state', (_event, state) => { if (preview && !preview.isDestroyed()) preview.webContents.send('test-state', state); });
  ipcMain.on('test-preview-control', (_event, control) => main.webContents.send('test-control', control));
  ipcMain.handle('test-open-preview', async (_event, request) => {
    preview = create();
    const page = path.join(temp, 'preview.html');
    fs.writeFileSync(page, createPreviewDocument());
    await preview.loadFile(page);
    preview.webContents.send('test-state',{videoUrl:source,currentTimeMs:request.currentTimeMs||0,playing:false});
    return { ok:true };
  });
  await main.loadFile(path.join(root, 'dist/index.html'));
  const js = code => main.webContents.executeJavaScript(code, true);
  const click = async text => js('Array.from(document.querySelectorAll("button")).find(x=>x.textContent===' + JSON.stringify(text) + ')?.click()');
  const ready = async predicate => { for (let i=0;i<120;i++) { if (await js(predicate)) return; await wait(50); } throw new Error('Timed out: '+predicate); };
  const frame=require(path.join(root,'dist-electron/frame_times.js'));
  ipcMain.handle('test-step',async(_,file,ms,step)=>frame.stepFrame(await frame.frameTimes(file,process.env.TEST_FFMPEG),ms,step));
  const capture=async name=>{
    await wait(250);
    if(process.env.TEST_SHOTS)fs.writeFileSync(path.join(process.env.TEST_SHOTS,'v60-'+name+'.png'),(await main.webContents.capturePage()).toPNG());
  };
  await ready('document.querySelectorAll(".track-pair").length===6');
  await capture('empty');
  main.webContents.send('test-control',{type:'importVideo',videoPath:media});
  await ready('document.querySelector("video")?.readyState>=2&&document.querySelector(".track-tools").textContent.includes("601")');
  await capture('workspace');
  const dimensions=await js('Array.from(document.querySelectorAll("canvas, .button.halt,video")).map(c=>c.getBoundingClientRect().toJSON())');
  assert.equal(dimensions.length,8);
  assert.ok(dimensions.every(c=>c.height>=14&&c.bottom<=720&&c.right<=1280&&c.y>=0));
  assert.ok(await js('getComputedStyle(document.querySelector("video")).objectFit==="contain"'));
  const size=()=>js('["video",".tracks"].map(s=>document.querySelector(s).getBoundingClientRect().height)');
  const compact=await size();
  assert.ok(compact[0]>360 && compact[1]<=192,JSON.stringify(compact));
  await click('观影');await ready('document.querySelector(".dock").hidden');
  const cinema=await size();await capture('cinema');
  assert.ok(await js('document.querySelector(".quick-rating .stars").clientWidth>80'));
  assert.ok(await js('localStorage.getItem("studio.playLayout")==="观影"'));
  await click('整稿评分');await ready('!document.querySelector(".dock").hidden');
  await click('观影');await ready('document.querySelector(".dock").hidden');
  assert.ok(cinema[0]>500&&cinema[1]<=40,JSON.stringify(cinema));
  await click('精修');await ready('!document.querySelector(".dock").hidden');
  const edit=await size();
  assert.ok(edit[1]>compact[1]+60);
  await click('六轨');
  console.log({compact,cinema,edit});
  for(const t of [1/24,2/24,4/24]){
    await click('|▶');
    await ready('Math.abs(document.querySelector("video").currentTime-'+t+')<.002');
  }
  await js('document.querySelector(".node-list").scrollTop=32*490;');
  await ready('document.querySelector(".node-list").textContent.includes("500")');
  await js('(()=>{let b=[...document.querySelectorAll("fieldset button")].find(b=>b.textContent==="500"),k=b.parentElement.lastChild;window.oldPos=k.value;k.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(k,"97");k.dispatchEvent(new Event("input",{bubbles:true}));k.dispatchEvent(new FocusEvent("focusout",{bubbles:true}))})()');
  const value='[...document.querySelectorAll("fieldset button")].find(b=>b.textContent==="500").parentElement.lastChild.value';
  await ready(value+'==="97"');
  await ready('!document.querySelector(".inspector-heading button").disabled');await click('↶ 撤销');await ready(value+'===window.oldPos');
  await click('↷ 重做');await ready(value+'==="97"');
  await click('＋');await ready('!document.querySelector(".time-window input").disabled');
  await js('document.querySelectorAll(".track-name")[5].click()');
  await ready('document.querySelector(".track-tools b").textContent.includes("俯仰")');
  await click('输出');await capture('output');
  await click('生成');await capture('generate');
  await click('风格');await capture('style');
  await click('导演');await capture('director');
  await js('document.querySelector(".dock nav button").click()');
  await main.webContents.setZoomFactor(1.25);await capture('small');
  assert.ok(await js('document.querySelector(".quick-rating .stars").clientWidth>=80&&document.querySelector(".track-tools").scrollWidth<=document.querySelector(".track-tools").clientWidth+1'));
  assert.ok(await js('Array.from(document.querySelectorAll("canvas")).every(c=>c.clientHeight>=13&&c.getBoundingClientRect().bottom<=innerHeight)'));
  console.log('PASS: 1280x720, 125%, six tracks, portrait, VFR frame skip, node 500, undo/redo, zoom & focus');
  await stop();frame.closeFrameIndex();main.destroy();app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
