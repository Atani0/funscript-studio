// Local, muted diagnostic. No device permissions, network, or original file writes.
// electron tests/playback_probe.cjs /absolute/video.mp4 [seconds]
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'fs-playback-probe-')));
let win;
app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  win = new BrowserWindow({show:false, webPreferences:{backgroundThrottling:false, offscreen:true}});
  win.webContents.setFrameRate(60);
  win.webContents.on('paint', () => {});
  // file origin permits local media; page contains no project/user data.
  const page = path.join(app.getPath('userData'), 'probe.html');
  fs.writeFileSync(page, '<video muted style="width:960px;height:540px;object-fit:contain"></video>');
  await win.loadFile(page);
  let media = path.resolve(process.argv[2]);
  if (process.env.TEST_PREPARE_CACHE) {
    const {prepareVideoPreview} = require('../dist-electron/media_preview');
    const prepared = await prepareVideoPreview(media, process.env.TEST_PREPARE_CACHE, require('ffmpeg-static'));
    console.log(JSON.stringify({converted:prepared.converted,reason:prepared.previewReason}));
    media = prepared.previewPath;
  }
  const url = pathToFileURL(media).href;
  const seconds = Math.max(2, Number(process.argv[3]) || 12);
  const result = await win.webContents.executeJavaScript(`(async () => {
    const v=document.querySelector('video'); v.muted=true;
    const frames=[], waits=[]; let seeks=0;
    v.addEventListener('seeking',()=>seeks++);
    v.addEventListener('waiting',()=>waits.push(v.currentTime));
    function frame(now, meta){frames.push({wall:now,media:meta.mediaTime});v.requestVideoFrameCallback(frame);}
    v.requestVideoFrameCallback(frame); v.src=${JSON.stringify(url)};
    await Promise.race([v.play(),new Promise((_,reject)=>setTimeout(()=>reject(Error('play timeout')),15000))]);
    await new Promise(resolve=>setTimeout(resolve,${seconds * 1000}));v.pause();
    const q=v.getVideoPlaybackQuality();
    const gaps=frames.slice(1).map((f,i)=>f.wall-frames[i].wall).sort((a,b)=>a-b);
    return {duration:v.duration, time:v.currentTime, total:q.totalVideoFrames,dropped:q.droppedVideoFrames,
      presented:frames.length, seeks, waits, gapsOver100:gaps.filter(g=>g>100).length,
      p95FrameGapMs:gaps[Math.floor(gaps.length*.95)], maxFrameGapMs:gaps.at(-1),
      firstFrames:frames.slice(0,10).map(f=>f.media)};
  })()`, true);
  console.log(JSON.stringify(result)); win.destroy();app.exit(0);
}).catch(error=>{console.error(error);if(win&&!win.isDestroyed())win.destroy();app.exit(1);});
