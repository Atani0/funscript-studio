import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, type MenuItemConstructorOptions } from 'electron';
import { ChildProcessWithoutNullStreams, spawn, spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prepareVideoPreview, stopPreviewWorkers } from './media_preview';

import { frameTimes,stepFrame,closeFrameIndex } from './frame_times';
import { TaskSession } from './studio_tasks';
import { registerOutput } from './output_bridge';
import {planFiles,applyFiles,type CatalogRow} from './media_files';
import { exportGroup } from './script_export';
import { verifyPerception } from './perception_guard';

// Keep the experimental branch's Chromium storage, catalog and caches separate from 4.1.
const selfCheck = process.argv.includes('--studio-check');
const privateProfile = selfCheck
  ? fsSync.mkdtempSync(path.join(app.getPath('temp'),'studio-check-'))
  : path.join(app.getPath('appData'), app.isPackaged?'Funscript Studio Personal 5':'Funscript Studio Personal 5 Dev');
app.setPath('userData', privateProfile);
app.setPath('sessionData', privateProfile);

type AnalysisRequest = { path: string; durationMs: number };
type ExportRequest = {
  baseName?: string;
  videoPath?: string;
  scripts?: Record<string, unknown>;
};
type PreviewRequest = { videoPath?: string; fullscreen?: boolean; currentTimeMs?: number };
type PreviewState = { videoPath?: string; videoUrl?: string; currentTimeMs?: number; durationMs?: number; playing?: boolean };
type PreviewControl = { type?: 'play' | 'pause' | 'toggle' | 'seek' | 'time' | 'emergencyStop' | 'importVideo'; timeMs?: number; videoPath?: string };
type BackendState = { process?: ChildProcessWithoutNullStreams; endpoint?: string; token?: string; starting?: Promise<string> };
const backendState: BackendState = {};
let mainWindow: BrowserWindow | null = null;
const previewWindows = new Set<BrowserWindow>();
const windowIcon = () => {
  const builtIcon = path.join(app.getAppPath(), 'dist', 'studio-icon.png');
  return fsSync.existsSync(builtIcon) ? builtIcon : path.join(app.getAppPath(), 'public', 'studio-icon.png');
};

const isAllowedDevServerUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    return false;
  }
};

const attachWebContentsGuards = (win: BrowserWindow) => {
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
};

const getBackendDir = () => {
  const candidates = app.isPackaged
    ? [
      path.join(process.resourcesPath, 'backend'),
      path.join(process.resourcesPath, 'app', 'backend'),
      path.join(app.getAppPath(), 'backend'),
    ]
    : [path.join(app.getAppPath(), 'backend')];
  return candidates.find(candidate => fsSync.existsSync(candidate)) ?? candidates[0];
};

const getFfmpegPath = () => {
  if(app.isPackaged && process.platform==='win32') {
    return path.join(app.getAppPath().replace(/app\.asar$/, 'app.asar.unpacked'),'node_modules','ffmpeg-static','ffmpeg.exe');
  }
  const modulePath = require('ffmpeg-static') as string | null;
  if (!modulePath) throw new Error('FFmpeg binary is unavailable.');
  return modulePath.replace('app.asar', 'app.asar.unpacked');
};

const runFfmpegCommand = (args: string[]) => new Promise<void>((resolve, reject) => {
  const child = spawn(getFfmpegPath(), args, { windowsHide: true });
  let stderr = '';
  child.stderr.on('data', chunk => {
    stderr += String(chunk);
    if (stderr.length > 5000) stderr = stderr.slice(-5000);
  });
  child.on('error', reject);
  child.on('close', code => {
    if (code === 0) resolve();
    else reject(new Error(stderr.trim() || `FFmpeg failed with code ${code}`));
  });
});

const findPython = () => {
  const venvRelative = process.platform === 'win32'
    ? path.join('.venv', 'Scripts', 'python.exe')
    : path.join('.venv', 'bin', 'python');
  const roots = [
    app.getAppPath(),
    process.resourcesPath ? path.join(process.resourcesPath, 'app') : '',
    path.dirname(process.execPath),
    path.dirname(path.dirname(process.execPath)),
  ].filter(Boolean);
  // Zero-dependency portable builds ship an embeddable Python under resources/app/python.
  const bundledPython = path.join(app.getAppPath(), 'python', 'python.exe');
  const venvCandidates = [...roots.map(root => path.join(root, venvRelative)), bundledPython];
  if(app.isPackaged && fsSync.existsSync(bundledPython))return [bundledPython];
  const localPython = app.isPackaged?'':process.env.FS_STUDIO_PYTHON||'';
  const systemCandidates = process.platform === 'win32'
    ? ['python.exe', 'python', 'py.exe', 'py', path.join(process.env.SystemRoot || 'C:\\Windows', 'py.exe')]
    : ['python3', 'python'];
  return [...new Set([localPython, ...venvCandidates, ...systemCandidates].filter(candidate => candidate && (!path.isAbsolute(candidate) || fsSync.existsSync(candidate))))];
};

const findBackendExecutable = () => {
  const binary = process.platform === 'win32' ? 'funscript-backend.exe' : 'funscript-backend';
  const candidate = path.join(getBackendDir(), binary);
  return fsSync.existsSync(candidate) ? candidate : null;
};

const getBackendWorkingDir = () => app.getPath('temp');

const startBackend = async () => {
  if (backendState.endpoint) return backendState.endpoint;
  // Serialize concurrent callers so two IPC requests never spawn two backends.
  if (backendState.starting) return backendState.starting;
  backendState.starting = launchBackend().finally(() => {
    backendState.starting = undefined;
  });
  return backendState.starting;
};

const launchBackend = async () => {
  const backendBinary = findBackendExecutable();
  const backendMain = path.join(getBackendDir(), 'main.py');
  const ffmpeg = getFfmpegPath();

  const attempts = backendBinary
    ? [{ command: backendBinary, args: ['--host', '127.0.0.1', '--port', '0', '--ffmpeg', ffmpeg] }]
    : findPython().map(command => ({
      command,
      args: command === 'py'
        ? ['-3', backendMain, '--host', '127.0.0.1', '--port', '0', '--ffmpeg', ffmpeg]
        : [backendMain, '--host', '127.0.0.1', '--port', '0', '--ffmpeg', ffmpeg]
    }));

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const endpoint = await new Promise<string>((resolve, reject) => {
        const child = spawn(attempt.command, attempt.args, {
          windowsHide: true,
          cwd: getBackendWorkingDir(),
          env: { ...process.env, FFMPEG_PATH: ffmpeg, FUNSCRIPT_STUDIO_DATA_DIR: path.join(app.getPath('userData'), 'data') }
        });
        backendState.process = child;
        let stderr = '';
        let buffer = '';
        let settled = false;
        const timeout = setTimeout(() => {
          if (settled) return;
          settled = true;
          // Kill the timed-out child so a slow Python import cannot leave an orphan backend.
          try {
            child.kill();
          } catch {
            // Ignore: process may already be gone.
          }
          reject(new Error(`Backend startup timed out. ${stderr}`));
        }, 12_000);
        child.stdout.on('data', chunk => {
          if(settled)return;
          const lines=(buffer+String(chunk)).split(/\r?\n/);
          buffer=(lines.pop()||'').slice(-8192);
          for (const line of lines) {
            try {
              const data = JSON.parse(line) as { endpoint?: string; token?: string };
              if (!data.endpoint || !/^http:\/\/127\.0\.0\.1:\d+$/.test(data.endpoint) || !data.token)continue;
              settled = true;
              clearTimeout(timeout);
              backendState.token = data.token;
              resolve(data.endpoint);
              break;
            } catch { /* ignore diagnostic output */ }
          }
        });
        child.stderr.on('data', chunk => { stderr = (stderr+String(chunk)).slice(-5000); });
        child.on('error', error => {
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(error);
          }
        });
        child.on('close', code => {
          if(backendState.process===child){
            backendState.process=undefined;
            backendState.token=undefined;
            backendState.endpoint=undefined;
          }
          if (!settled) {
            settled = true;
            clearTimeout(timeout);
            reject(new Error(stderr || `Backend exited with ${code}`));
          }
        });
      });
      backendState.endpoint = endpoint;
      return endpoint;
    } catch (error) {
      errors.push(`${attempt.command}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new Error([
    '无法启动 Python 后端。',
    '便携版请重新完整解压；源码版请使用 Python 3.12+ 并运行 install.bat 初始化环境。',
    `尝试过的启动方式：${errors.join(' | ') || '无可用 Python 候选'}`,
  ].join(' '));
};

const backendFetch = async (route: string, payload: Record<string, unknown>) => {
  const endpoint = await startBackend();
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (backendState.token) headers['X-Funscript-Token'] = backendState.token;
  const response = await fetch(`${endpoint}${route}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...payload, ffmpeg: getFfmpegPath() })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error || `Backend request failed: ${response.status}`);
  return data;
};

const stopBackend = () => {
  const child = backendState.process;
  backendState.process = undefined;
  backendState.endpoint = undefined;
  backendState.token = undefined;
  if (!child || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    spawnSync('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 5000,
    });
    return;
  }
  child.kill();
};

const stopOutput=registerOutput(()=>mainWindow,selfCheck?async()=>undefined:undefined);
const configureDevicePermissions = () => {
  // No renderer has access to serial, camera, USB, microphone or capture.
  session.defaultSession.setPermissionCheckHandler(()=>false);
  session.defaultSession.setPermissionRequestHandler((_wc,_perm,cb)=>cb(false));
};
const runGenerator = async ({ path: videoPath, durationMs }: AnalysisRequest) => {
  try {
    return await backendFetch('/generate/funscript', { path: videoPath, durationMs });
  } catch {
    return runFfmpegFallback(videoPath, durationMs);
  }
};

const parseRms = (text: string) => {
  const values = [...text.matchAll(/RMS_level=([-\d.]+)/g)]
    .map(match => Number(match[1]))
    .filter(Number.isFinite)
    .map(db => Math.max(0, Math.min(1, (db + 60) / 60)));
  return values;
};

const parseScene = (text: string) =>
  [...text.matchAll(/pts_time:([\d.]+).*?lavfi\.scene_score=([\d.]+)/g)]
    .map(match => ({ time: Number(match[1]), value: Number(match[2]) }))
    .filter(point => Number.isFinite(point.time) && Number.isFinite(point.value));

const runProcess = (args: string[]) =>
  new Promise<string>((resolve, reject) => {
    const child = spawn(getFfmpegPath(), args, { windowsHide: true });
    let output = '';
    child.stderr.on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(output) : reject(new Error(output.slice(-1000))));
  });

const normalize = (values: number[]) => {
  if (!values.length) return values;
  const min = Math.min(...values);
  const max = Math.max(...values);
  return values.map(value => max === min ? 0.5 : (value - min) / (max - min));
};

const runFfmpegFallback = async (videoPath: string, durationMs: number) => {
  const [audioLog, videoLog] = await Promise.all([
    runProcess(['-i', videoPath, '-af', 'aresample=44100,asetnsamples=n=22050:p=0,astats=metadata=1:reset=1,ametadata=print', '-f', 'null', '-']),
    runProcess(['-i', videoPath, '-vf', "fps=4,select='gte(scene,0)',metadata=print", '-an', '-f', 'null', '-'])
  ]);
  const audio = normalize(parseRms(audioLog));
  const scenes = parseScene(videoLog);
  const stepMs = 250;
  const count = Math.max(2, Math.ceil(durationMs / stepMs));
  const motion = Array.from({ length: count }, (_, index) => {
    const time = index * stepMs / 1000;
    const scene = scenes.reduce((nearest, point) =>
      Math.abs(point.time - time) < Math.abs(nearest.time - time) ? point : nearest,
      scenes[0] ?? { time, value: 0 });
    const audioValue = audio[Math.min(audio.length - 1, Math.floor(index * audio.length / count))] ?? 0;
    return 0.6 * audioValue + 0.4 * Math.min(1, scene.value * 4);
  });
  const scaled = normalize(motion);
  let ema = scaled[0] ?? 0.5;
  const actions = scaled.map((value, index) => {
    ema = 0.35 * value + 0.65 * ema;
    return { at: Math.min(durationMs, index * stepMs), pos: Math.round(ema * 100) };
  });
  return { version: '1.0', actions, meta: { engine: 'ffmpeg-fallback', stepMs } };
};

const createWindow = () => {
  const win = new BrowserWindow({
    icon: windowIcon(),
    show: !selfCheck,
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 680,
    backgroundColor: '#0c1018',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  attachWebContentsGuards(win);
  const devUrl = app.isPackaged||selfCheck?undefined:process.env.VITE_DEV_SERVER_URL;
  if(selfCheck)win.webContents.once('did-finish-load',async()=>{
    let result:Record<string,unknown>;
    try{
      const {run}=await import('./offline_check');
      result=await run(win,privateProfile,getFfmpegPath());
    }catch(e){result={ok:false,error:String(e)};}
    finally {await stopOutput();}
    await fs.writeFile(path.join(privateProfile,'result.json'),JSON.stringify(result,null,2),'utf8');
    process.exitCode=result.ok?0:1;
    app.quit();
  });
  if (devUrl && isAllowedDevServerUrl(devUrl)) void win.loadURL(devUrl);
  else void win.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
  mainWindow = win;
  win.webContents.on('render-process-gone',()=>void stopOutput());
  win.webContents.on('did-start-navigation',(_event,_url,isInPlace,isMainFrame)=>{
    if(isMainFrame&&!isInPlace)void stopOutput();
  });
  win.once('closed', () => {
    if (mainWindow === win) {
      void stopOutput();mainWindow = null;
      for(const preview of previewWindows)if(!preview.isDestroyed())preview.destroy();
    }
  });
};

const createApplicationMenu = () => {
  const template: MenuItemConstructorOptions[] = [
    {
      label: '文件',
      submenu: [
        { label: '退出', role: 'quit' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { label: '撤销', role: 'undo' },
        { label: '重做', role: 'redo' },
        { type: 'separator' },
        { label: '剪切', role: 'cut' },
        { label: '复制', role: 'copy' },
        { label: '粘贴', role: 'paste' },
        { label: '全选', role: 'selectAll' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '重新加载', role: 'reload' },
        { label: '强制重新加载', role: 'forceReload' },
        { label: '开发者工具', role: 'toggleDevTools' },
        { type: 'separator' },
        { label: '实际大小', role: 'resetZoom' },
        { label: '放大', role: 'zoomIn' },
        { label: '缩小', role: 'zoomOut' },
        { type: 'separator' },
        { label: '全屏', role: 'togglefullscreen' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { label: '最小化', role: 'minimize' },
        { label: '关闭窗口', role: 'close' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '关于 Funscript Studio',
          click: () => {
            const focused = BrowserWindow.getFocusedWindow();
            if (!focused) return;
            void dialog.showMessageBox(focused, {
              type: 'info',
              title: '关于 Funscript Studio',
              message: `Funscript Studio ${app.getVersion()}`,
              detail: 'Alpha / Preview 本地优先 funscript 编辑、感知分析、混合生成、多轴导出与可选 T-Code 设备预览工具。',
            });
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

function mainHandle(channel:string,fn:Parameters<typeof ipcMain.handle>[1]){
  ipcMain.handle(channel,(event,...args)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents||event.senderFrame!==event.sender.mainFrame)
      throw new Error('仅主界面可调用该操作');
    return fn(event,...args);
  });
}

let work:TaskSession|null=null;
async function exclusive<T>(fn:(job:TaskSession)=>Promise<T>){
  if(work)throw new Error('已有任务运行中');
  work=new TaskSession(backendFetch,(progress,label)=>{
    if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('studio-progress',{progress,label});
  });
  try{return await fn(work);}finally{work=null;}
}
mainHandle('script-rating',(_,p)=>backendFetch('/api/ratings',p));
mainHandle('style-library',(_,payload)=>backendFetch('/api/style',payload));
mainHandle('studio-cancel',()=>work?.cancel());
mainHandle('studio-task',async(_,p:Record<string,unknown>)=>exclusive(async job=>{
  if(p.perceptionPath)await loadPerceptionFileSafe(String(p.perceptionPath),String(p.videoPath));
  return job.run(p);
}));
mainHandle('studio-cache',async()=>{
  const data=app.getPath('userData');
  const result:Record<string,number>={};
  for(const [key,dir] of [['预览缓存','preview-cache'],['感知文件','data'],['封面缩略图','data/covers']]){
    const location=path.join(data,dir);
    let bytes=0;
    for(const entry of await fs.readdir(location,{withFileTypes:true}).catch(()=>[])){
      if(!entry.isFile()||dir==='data'&&!/^perception_.*\.json$/.test(entry.name))continue;
      bytes+=(await fs.stat(path.join(location,entry.name)).catch(()=>({size:0}))).size;
    }
    result[key]=bytes;
  }
  return result;
});

mainHandle('analyze-video', (_event, request: AnalysisRequest) => runGenerator(request));
mainHandle('backend-health', async () => {
  const endpoint = await startBackend();
  const headers: Record<string, string> = {};
  if (backendState.token) headers['X-Funscript-Token'] = backendState.token;
  const response = await fetch(`${endpoint}/health`, { headers });
  return response.json();
});
mainHandle('analyze-perception', async (_event, payload: Record<string, unknown>) =>
  backendFetch('/api/perception/analyze', payload)
);
mainHandle('generate-from-perception', async (_event, payload: Record<string, unknown>) =>
  backendFetch('/api/generate/from-perception', payload)
);
mainHandle('generate-hybrid', async (_event, payload: Record<string, unknown>) => {
  if(payload.perceptionPath)await loadPerceptionFileSafe(String(payload.perceptionPath),String(payload.videoPath||''));
  return backendFetch('/api/generate/hybrid', payload);
});
mainHandle('learning-dataset-add', async (_event, payload: Record<string, unknown>) =>
  backendFetch('/api/learning/dataset/add', payload)
);
mainHandle('learning-dataset-scan', async (_event, payload: Record<string, unknown>) =>
  backendFetch('/api/learning/dataset/scan', payload)
);
mainHandle('learning-train', async (_event, payload: Record<string, unknown>) =>
  backendFetch('/api/learning/train', payload)
);

mainHandle('learning-status', async (_event, payload: Record<string, unknown>) => {
  const info = await backendFetch('/api/library/catalog', payload);
  const trained = Boolean(info.usableAxes?.includes('stroke'));
  return { ok:true, examples:info.total, trained, indexed:trained, directory:info.directory };
});

mainHandle('learning-library', async (_event, action: string, payload: Record<string, unknown>) => {
  if (!['catalog','create','submit','cancel','retry','split','remove'].includes(action)) throw new Error('未知学习操作');
  return backendFetch('/api/library/' + action, payload || {});
});

mainHandle('learning-backup-dialog', async (event, mode: string, datasetName: string) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  if (mode === 'backup') {
    const options: Electron.SaveDialogOptions = {
      title:'备份当前样本库（不包含原视频和脚本，请另取新文件名）',
      defaultPath:'Funscript-Learning-' + Date.now() + '.fslearn.zip',
      filters:[{name:'学习样本库备份',extensions:['zip']}],
    };
    const picked = owner ? await dialog.showSaveDialog(owner,options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return { canceled:true };
    return { canceled:false, ...await backendFetch('/api/library/submit',{datasetName,kind:'backup',file:picked.filePath}) };
  }
  if (mode !== 'restore') throw new Error('未知备份操作');
  const options: Electron.OpenDialogOptions = {title:'恢复备份到一个新样本库（不覆盖现有库）',properties:['openFile'],filters:[{name:'学习样本库备份 / 旧版 v2 学习包',extensions:['zip','json']}]};
  const picked = owner ? await dialog.showOpenDialog(owner,options) : await dialog.showOpenDialog(options);
  if (picked.canceled || !picked.filePaths[0]) return {canceled:true};
  return {canceled:false, ...await backendFetch('/api/library/submit',{datasetName,kind:'restore',file:picked.filePaths[0]})};
});

mainHandle('learning-help', async () => {
  const bundled = path.join(process.resourcesPath,'docs','learning-guide.html');
  const file = fsSync.existsSync(bundled) ? bundled : path.join(app.getAppPath(),'docs','learning-guide.html');
  if (!fsSync.existsSync(file)) throw new Error('操作说明文件缺失，请重新完整解压便携包');
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
  return {ok:true};
});

mainHandle('pick-directory', async (event, payload: Record<string, unknown>) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  const options: Electron.OpenDialogOptions = { title: typeof payload?.title === 'string' ? payload.title : '选择文件夹', properties:['openDirectory'] };
  const result = owner ? await dialog.showOpenDialog(owner,options) : await dialog.showOpenDialog(options);
  return {canceled:result.canceled,directory:result.filePaths[0] ?? ''};
});

// Obsolete catalog writers must not silently overwrite the SQLite source of truth.
for (const channel of ['learning-export','learning-import']) mainHandle(channel, () => {
  throw new Error('请使用学习工作台的「备份与说明」，旧版 JSON 清单在首次打开时会自动迁移。');
});
mainHandle('load-perception-file', (_event, filePath: string, videoPath:string) =>
  loadPerceptionFileSafe(filePath, videoPath)
);
async function loadPerceptionFileSafe(filePath:string,videoPath:string) {
  if (!filePath || path.extname(filePath).toLowerCase()!=='.json') throw new Error('请选择感知 JSON');
  const parsed=JSON.parse(await fs.readFile(filePath,'utf8'));
  await verifyPerception(parsed,videoPath);
  return parsed;
}
mainHandle('save-perception-file', async (_event, perception: unknown) => {
  const result = await dialog.showSaveDialog({ title: '导出感知数据（含本地视频路径，分享前请脱敏）', filters: [{ name: 'Perception JSON', extensions: ['json'] }], defaultPath: 'perception.json' });
  if (result.canceled || !result.filePath) return { canceled: true };
  await fs.writeFile(result.filePath, JSON.stringify(perception, null, 2), 'utf8');
  return { canceled: false, file: result.filePath };
});

const stateFile = () => path.join(app.getPath('userData'), 'last-project-state.json');
mainHandle('load-app-state', async () => {
  try {
    const state = JSON.parse(await fs.readFile(stateFile(), 'utf8')) as Record<string, unknown>;
    delete state.scripts;
    delete state.video;
    return state;
  } catch {
    return null;
  }
});
mainHandle('save-app-state', async (_event, state: unknown) => {
  await fs.mkdir(app.getPath('userData'), { recursive: true });
  const cleanState = state && typeof state === 'object' ? { ...(state as Record<string, unknown>) } : {};
  delete cleanState.scripts;
  delete cleanState.video;
  await fs.writeFile(stateFile(), JSON.stringify(cleanState, null, 2), 'utf8');
  return { ok: true };
});

mainHandle('path-to-file-url', (_event, filePath: string) => pathToFileURL(filePath).toString());
mainHandle('get-video-file-info', (_event, filePath: string) => getPlayableVideoInfo(filePath));
mainHandle('load-sibling-scripts', (_event, videoPath: string) => getSiblingScripts(videoPath));
mainHandle('list-sibling-videos', (_event, videoPath: string) => getSiblingVideos(videoPath));
mainHandle('open-video-preview', (_event, payload: PreviewRequest) => openPreviewWindow(payload));
ipcMain.on('preview-state', (event, payload: PreviewState) => {
  if (event.sender !== mainWindow?.webContents) return;
  for (const win of [...previewWindows]) {
    if (win.isDestroyed()) {
      previewWindows.delete(win);
      continue;
    }
    win.webContents.send('preview-state', payload);
  }
});
ipcMain.on('preview-control', (event, payload: PreviewControl) => {
  if (![...previewWindows].some(win => !win.isDestroyed() && win.webContents === event.sender)) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if(payload?.type==='emergencyStop'){void stopOutput();mainWindow.webContents.send('preview-control',{type:'emergencyStop'});return;}
  if(!['play','pause','toggle','importVideo','seek'].includes(String(payload?.type)))return;
  if(payload.type==='seek'&&!Number.isFinite(payload.timeMs))return;
  if(payload.type==='importVideo'&&(!payload.videoPath||!videoExtensions.has(path.extname(payload.videoPath).toLowerCase())))return;
  mainWindow.webContents.send('preview-control', payload);
});

const sanitizeFileName = (name: string) =>
  (name || 'funscript')
    .replace(/\.[^.]+$/, '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .trim()
    .slice(0, 120) || 'funscript';

const directPreviewVideoExtensions = new Set(['.mp4', '.mkv', '.webm', '.mov', '.avi', '.m4v']);
const remuxPreviewVideoExtensions = new Set(['.flv', '.ts', '.m2ts', '.mts', '.vob', '.mpg', '.mpeg', '.wmv', '.asf']);
const videoExtensions = new Set([...directPreviewVideoExtensions, ...remuxPreviewVideoExtensions]);
const axisScriptSuffixes = ['', '.surge', '.sway', '.twist', '.roll', '.pitch'];

const shelf=(p:Record<string,unknown>)=>backendFetch('/api/shelf',p);
const selectedMedia=(ids:unknown)=>shelf({action:'selected',ids}) as Promise<CatalogRow[]>;
let changingFiles=false;
const shelfCommands=new Set(['list','touch','play','update','cover','status','cancel','scan','audit','sample','metadata','duplicates','removeRoot']);
mainHandle('media-shelf',async (event,p)=>{
  const owner=BrowserWindow.fromWebContents(event.sender);
  if(!owner)throw Error('仅主界面可操作媒体库');
  if(p.action==='add'){
    const result=selfCheck?{filePaths:[path.join(privateProfile,'batch')]}:
      await dialog.showOpenDialog(owner,{title:'添加媒体目录（包含子文件夹）',properties:['openDirectory']});
    return result.filePaths[0]?shelf({action:'add',root:result.filePaths[0]}):{canceled:true};
  }
  if(p.action==='reveal'){
    const [row]=await selectedMedia([p.id]);
    shell.showItemInFolder(row.path);
    return {};
  }
  if(shelfCommands.has(p.action)){
    if(changingFiles&&['scan','sample','removeRoot','audit','touch'].includes(p.action))throw Error('正在整理文件');
    return shelf(p);
  }
  if(selfCheck||!['move','trash','trashGroup'].includes(p.action))throw Error('不支持此操作');
  if(changingFiles||work||!Array.isArray(p.ids)||p.ids.length>100)throw Error('请先完成其他任务，每次最多整理 100 部');
  changingFiles=true;
  try{
    if((await shelf({action:'status'})).busy)throw Error('请等待媒体索引完成');
    const moving=p.action==='move', withTracks=p.action!=='trash';
    const rows=await selectedMedia(p.ids);
    if(rows.some(r=>!r.root))throw Error('仅可整理已添加目录内的文件');
    if(!moving&&process.platform==='win32'){
      const getDrive=(require('koffi') as typeof import('koffi')).load('kernel32.dll').func('uint32_t __stdcall GetDriveTypeW(str16)');
      if(rows.some(r=>getDrive(path.parse(r.path).root)!==3))throw Error('回收站操作仅限本机固定磁盘');
    }
    let dest:string|undefined;
    if(moving){
      const folder=await dialog.showOpenDialog(owner,{properties:['openDirectory'],title:'移动视频及关联脚本（同盘、不覆盖）'});
      if(!folder.filePaths[0])return {canceled:true};
      dest=folder.filePaths[0];
    }
    const plans=await planFiles(rows,withTracks,videoExtensions,dest);
    const files=plans.flatMap(x=>x.entries);
    const verb=moving?'移动到所选文件夹':'移入系统回收站';
    const confirmed=await dialog.showMessageBox(owner,{type:'warning',buttons:['取消',verb],defaultId:0,cancelId:0,
      message:verb+'？共 '+files.length+' 个文件 · '+(files.reduce((a,b)=>a+b.size,0)/1048576).toFixed(1)+' MB',
      detail:(dest?'目标：'+dest+'\n':'')+(withTracks?'包含下列同名脚本。':'只处理视频，保留脚本。')+
      ' 旧样本路径可能失效。\n'+files.map(f=>f.file).join('\n')});
    if(confirmed.response!==1)return {canceled:true};
    const fresh=await planFiles(await selectedMedia(p.ids),withTracks,videoExtensions,dest);
    if(JSON.stringify(fresh)!==JSON.stringify(plans))throw Error('文件列表已改变，请重新选择');
    const count=await applyFiles(plans,file=>shell.trashItem(file),(id,dest)=>shelf({action:'relocate',id,dest}));
    return {message:verb+' · '+count+' 个文件'};
  } finally {changingFiles=false;}
});

mainHandle('step-frame',async(_,file:string,time:number,step:number)=>{
  if(!path.isAbsolute(file)||!videoExtensions.has(path.extname(file).toLowerCase())||!Number.isFinite(time)||!Number.isInteger(step)||Math.abs(step)>10)throw new Error('帧参数无效');
  return stepFrame(await frameTimes(file,getFfmpegPath()),time,step);
});
const getPlayableVideoInfo = (filePath: string) => prepareVideoPreview(filePath, path.join(app.getPath('userData'), 'preview-cache'), getFfmpegPath());

const scanVideoFiles = async (directory: string): Promise<string[]> => {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...await scanVideoFiles(fullPath));
    } else if (entry.isFile() && videoExtensions.has(path.extname(entry.name).toLowerCase())) {
      files.push(fullPath);
    }
  }
  return files;
};

const getSiblingVideos = async (videoPath: string) => {
  const directory = path.dirname(videoPath);
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries
    .filter(entry => entry.isFile() && videoExtensions.has(path.extname(entry.name).toLowerCase()))
    .map(entry => path.join(directory, entry.name))
    .sort((a, b) => path.basename(a).localeCompare(path.basename(b), 'zh-Hans-CN', { numeric: true }));
};

const getSiblingScripts = async (videoPath: string) => {
  const directory = path.dirname(videoPath);
  const base = path.basename(videoPath, path.extname(videoPath));
  const files: Array<{ name: string; path: string; content: string }> = [];
  for (const suffix of axisScriptSuffixes) {
    const candidate = path.join(directory, `${base}${suffix}.funscript`);
    if (!fsSync.existsSync(candidate)) continue;
    files.push({
      name: path.basename(candidate),
      path: candidate,
      content: await fs.readFile(candidate, 'utf8'),
    });
  }
  return files;
};

const openPreviewWindow = async ({ videoPath = '', fullscreen = false, currentTimeMs = 0 }: PreviewRequest) => {
  if (!videoPath || !fsSync.existsSync(videoPath)) throw new Error('视频文件不存在');
  const playable = await getPlayableVideoInfo(videoPath);
  const videoUrl = playable.url;
  const win = new BrowserWindow({
    icon: windowIcon(),
    width: fullscreen ? 1280 : 960,
    height: fullscreen ? 720 : 540,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    fullscreen,
    webPreferences: {
      preload: path.join(__dirname, 'preview_preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  previewWindows.add(win);
  attachWebContentsGuards(win);
  win.once('closed', () => {
    previewWindows.delete(win);
    // Let the renderer stop its per-frame preview-state push once no preview remains.
    if (previewWindows.size === 0 && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('preview-control', { type: 'previewClosed' });
    }
  });
  // Use a packaged file:// document so local playback works without leaking a media URL into temp HTML.
  try {
    await win.loadFile(path.join(__dirname, 'preview.html'));
    if (win.isDestroyed()) return { ok: false };
    win.setTitle(path.basename(videoPath));
    win.webContents.send('preview-state', {videoUrl, currentTimeMs: Math.max(0, Number(currentTimeMs) || 0), playing:false});
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
  return { ok: true };
};

mainHandle('export-scripts', async (_event, payload: ExportRequest | Record<string, unknown>) => {
  const videoPath = 'videoPath' in payload && typeof payload.videoPath === 'string' ? payload.videoPath : '';
  let directory = videoPath ? path.dirname(videoPath) : '';
  if (!directory || !fsSync.existsSync(directory)) {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    directory = result.filePaths[0];
  }
  const scripts = ('scripts' in payload && payload.scripts ? payload.scripts : payload) as Record<string, unknown>;
  const baseName=videoPath ? path.parse(videoPath).name : sanitizeFileName(String(payload.baseName || 'funscript'));
  return exportGroup(directory,baseName,scripts,async conflicts=>{
    const result=await dialog.showMessageBox({
      type:'warning',title:'保护已有脚本',message:'以下文件已存在，默认另存为新版本',
      detail:conflicts.join('\n')+'\n另存时保留文件名并创建独立子目录。替换前自动备份原稿，空轨道不会覆盖。',
      buttons:['另存新版本','取消','备份后替换'],cancelId:1,defaultId:0,
    });
    return result.response===0?'version':result.response===2?'replace':'cancel';
  });
});

mainHandle('batch-generate-scripts', async (event, payload: Record<string, unknown>) => {
  const owner = BrowserWindow.fromWebContents(event.sender);
  if(changingFiles)throw Error('文件整理中');
  const picks=Array.isArray(payload.mediaIds)?await selectedMedia(payload.mediaIds):null;
  const options: Electron.OpenDialogOptions = {
    title: picks?'为所选视频选择候选稿输出目录（不覆盖）':'选择需要批量生成脚本的视频文件夹',
    properties: ['openDirectory'],
  };
  const result = selfCheck ? {canceled:false,filePaths:[path.join(privateProfile,picks?'candidates':'batch')]} : owner
    ? await dialog.showOpenDialog(owner, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths[0]) return { canceled: true };
  const directory = result.filePaths[0];
  return exclusive(async job=>{
  const mode = typeof payload.mode === 'string' ? payload.mode : 'hybrid';
  const style = typeof payload.style === 'string' ? payload.style : 'balanced';
  const intensifyRounds = typeof payload.intensifyRounds === 'number' ? payload.intensifyRounds : undefined;
  const smoothRounds = typeof payload.smoothRounds === 'number' ? payload.smoothRounds : undefined;
  const videos = picks?picks.map(x=>x.path):await scanVideoFiles(directory);
  if(picks){
    const stems=new Set(videos.map(v=>path.parse(v).name.toLowerCase()));
    if(stems.size!==videos.length)throw Error('有同名视频，请分开生成');
    const realOutput=await fs.realpath(directory);
    if(videos.some(v=>path.dirname(v).toLowerCase()===realOutput.toLowerCase()))throw Error('请另选候选稿目录，不要选视频原目录');
  }
  const files: string[] = [];
  const failures: Array<{ video: string; error: string }> = [];
  // Batch exports never replace existing scripts.

  const audits:{name:string;audit:unknown}[]=[];
  const skipped:string[]=[];
  let canceled=false;
  for (const [index,videoPath] of videos.entries()) {
    try {
      const outputDir=picks?directory:path.dirname(videoPath);
      const outputPath = path.join(outputDir, `${path.parse(videoPath).name}.funscript`);
      if (fsSync.existsSync(outputPath)) {
        skipped.push(videoPath);
        continue;
      }
      const generated=await job.run({kind:'hybrid',videoPath,axis:'stroke',mode,style,intensifyRounds,smoothRounds},
        index,videos.length,(index+1)+'/'+videos.length+' '+path.basename(videoPath)+' · ');
      if(generated.summary?.fallbackReason)throw new Error('降级稿未自动导出：'+generated.summary.fallbackReason);
      if(!generated.funscript.actions?.length||generated.funscript.actions.every((k:{pos:number})=>k.pos===generated.funscript.actions[0].pos))
        throw new Error('没有可靠动作，未导出');
      job.check();
      const written=await exportGroup(outputDir,path.parse(videoPath).name,{stroke:generated.funscript});
      if(written.canceled) throw new Error('导出时文件已存在，未覆盖');
      files.push(...written.files);
      if(generated.summary?.quality?.audit)audits.push({name:path.basename(outputPath),audit:generated.summary.quality.audit});
    } catch (error) {
      if(String(error).includes('已取消任务')){canceled=true;break;}
      failures.push({ video: videoPath, error: error instanceof Error ? error.message : String(error) });
    }
  }

  const report={canceled,directory,mode,style,intensifyRounds,smoothRounds,audits,successCount:files.length,failedCount:failures.length,skipped,files,failures};
  const reportFile=path.join(app.getPath('userData'),'batch-'+randomUUID()+'.json');
  await fs.writeFile(reportFile,JSON.stringify(report,null,2),{encoding:'utf8',flag:'wx'});
  return {...report,reportFile};
  });
});

app.whenReady().then(async () => {
  app.setName('Funscript Studio');
  configureDevicePermissions();
  createApplicationMenu();
  try {
    await startBackend();
  } catch (error) {
    console.warn(error);
  }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopBackend();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void stopOutput();
  closeFrameIndex();stopPreviewWorkers();
  stopBackend();
});

app.on('will-quit', () => {
  stopBackend();
});
