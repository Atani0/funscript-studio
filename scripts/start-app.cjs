#!/usr/bin/env node
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const pythonVenv = isWin
  ? path.join(root, '.venv', 'Scripts', 'python.exe')
  : path.join(root, '.venv', 'bin', 'python');

let server,desktop;

function checkEnvironment() {
  const install = isWin ? 'install.bat' : './install.sh';
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('请使用 Node.js 24 或更高版本。');
  for (const dep of ['typescript/bin/tsc', 'vite', 'electron', 'ffmpeg-static']) {
    try { require.resolve(dep); }
    catch { throw Error('缺少 ' + dep + '，请先运行 ' + install); }
  }
  const python = process.env.FS_STUDIO_PYTHON || pythonVenv;
  const probe = spawnSync(python, ['-B', '-c', 'import cv2, numpy, sqlite3, sys; sys.exit(sys.version_info < (3, 12))'],
    { cwd: root, windowsHide: true, timeout: 30000, encoding: 'utf8' });
  if (probe.status !== 0) throw Error('请检查 Python 3.12+、OpenCV、NumPy 和 SQLite。启动不会安装依赖；请运行 ' + install + '。');
  return python;
}

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('Usage: node scripts/start-app.cjs');
    console.log('Starts Vite and Electron. Electron manages the authenticated Python backend.');
    return;
  }
  const python = checkEnvironment();
  for(const config of ['electron/tsconfig.json','electron/engine/tsconfig.json']) {
    const result=spawnSync(process.execPath,[require.resolve('typescript/bin/tsc'),'-p',config],{cwd:root,stdio:'inherit'});
    if(result.status!==0)throw new Error('桌面服务编译失败: '+config);
  }
  require('./build-preview-page.cjs');
  // Start the UI before Electron loads it. Only Electron receives the backend's ephemeral token.
  const {createServer}=await import('vite');
  server=await createServer({server:{host:'127.0.0.1',port:Number(process.env.VITE_PORT||5173),strictPort:false}});
  await server.listen();
  const url=server.resolvedUrls?.local[0];
  if(!url)throw new Error('本地界面地址不可用');
  desktop=spawn(require('electron'),['.'],{cwd:root,stdio:'inherit',
    env:{...process.env,VITE_DEV_SERVER_URL:url,FS_STUDIO_PYTHON:python}});
  desktop.once('error',err=>{console.error(err);void shutdown(1);});
  desktop.once('exit',code=>void shutdown(code||0));
}

let closing=false;
async function shutdown(code){
  if(closing)return;
  closing=true;
  if(desktop&&desktop.exitCode===null&&!desktop.killed)desktop.kill();
  await server?.close();
  process.exitCode=code;
}
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void shutdown(0));
main().catch(error=>{console.error(error);void shutdown(1);});
