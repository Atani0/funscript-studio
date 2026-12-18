#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const outRoot = path.join(root, 'outputs');
const portableName = process.env.PORTABLE_NAME || 'FunscriptStudio-Portable';
if (!/^[a-zA-Z0-9._-]+$/.test(portableName) || portableName === '.' || portableName === '..') throw new Error('Unsafe portable name');
const portableDir = path.join(outRoot, portableName);
const appDir = path.join(portableDir, 'resources', 'app');
const isWin = process.platform === 'win32';

const clean = target => {
  const relative = path.relative(fs.realpathSync(outRoot), path.resolve(target));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Refusing to clean outside outputs');
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('Refusing to clean a linked directory');
  fs.rmSync(target, { recursive: true, force: true });
};
const ensure = target => fs.mkdirSync(target, { recursive: true });
const { fileFilter, portableFile, forbidden } = require('./package-policy.cjs');
const appFilter = fileFilter(root, portableFile);
const shouldCopy = source => {
  const normalized = source.replace(/\\/g, '/');
  if (fs.lstatSync(source).isSymbolicLink()) return false;
  if (/\/(?:f2py|numpy-config)\.exe$|\/resources\/default_app\.asar$/i.test(normalized)) return false;
  const platform = normalized.match(/\/bindings-cpp\/prebuilds\/([^/]+)/);
  if (platform && platform[1] !== process.platform+'-'+process.arch) return false;
  // cv2/data is a package, not the application profile. Only allow the Python stdlib ZIP.
  const name = path.basename(source);
  if (/^python3\d+\.zip$/i.test(name)) return path.dirname(source) === pythonRuntime;
  if (name === 'data' && path.basename(path.dirname(source)) === 'cv2') return true;
  return !forbidden(name) && !/\.ts$/i.test(name);
};
const copy = (from, to) => fs.cpSync(from, to, { recursive: true, force: true, dereference: true, filter: shouldCopy });
const writeJson = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');

const electronExe = require('electron');
const electronDist = path.dirname(electronExe);
const pythonRuntime = path.resolve(process.env.PYTHON_RUNTIME_DIR || path.join(root, 'python'));
if (!fs.existsSync(path.join(pythonRuntime, isWin ? 'python.exe' : 'bin/python3'))) {
  throw new Error('Provide a bundled Python runtime using PYTHON_RUNTIME_DIR; refusing to produce a portable archive without its backend runtime.');
}

ensure(outRoot);
const childPath = path.relative(portableDir, fs.realpathSync(pythonRuntime));
if(!childPath || (!childPath.startsWith('..'+path.sep)&&!path.isAbsolute(childPath)))throw new Error('Python runtime may not reside in the output being rebuilt');
clean(portableDir);
ensure(appDir);

console.log('[portable] copying Electron runtime...');
copy(electronDist, portableDir);

console.log('[portable] copying app files...');
for (const dir of ['dist','dist-electron','backend','docs']) {
  fs.cpSync(path.join(root,dir),path.join(appDir,dir),{recursive:true,filter:appFilter});
}
copy(pythonRuntime, path.join(appDir, 'python'));
const licenses = path.join(appDir, 'notices');
ensure(licenses);
fs.copyFileSync(path.join(root,'LICENSE'), path.join(licenses,'Funscript-Studio.txt'));
for (const name of ['react','react-dom','scheduler']) {
  const pkg = require.resolve(name + '/package.json', {paths: [path.dirname(require.resolve('react-dom/package.json'))]});
  fs.copyFileSync(path.join(path.dirname(pkg),'LICENSE'), path.join(licenses,name+'.txt'));
}
fs.copyFileSync(path.join(appDir, 'docs', 'third-party.md'), path.join(portableDir,'THIRD-PARTY.txt'));
for (const name of ['个人版6.0操作说明.md', '6.0媒体库与本地助手.md']) {
  const source = path.join(appDir, 'docs', name);
  fs.copyFileSync(source, path.join(portableDir, name.replace('.md','.txt')));
}

console.log('[portable] copying runtime node modules...');
ensure(path.join(appDir, 'node_modules'));
// Do not ship the npm installer or bundled signed-URL examples in the offline build.
const ffmpegModule = path.dirname(require.resolve('ffmpeg-static/package.json'));
const ffmpegTarget = path.join(appDir, 'node_modules', 'ffmpeg-static');
ensure(ffmpegTarget);
for (const file of [isWin ? 'ffmpeg.exe' : 'ffmpeg', 'package.json', 'index.js', 'LICENSE', 'README.md']) {
  fs.copyFileSync(path.join(ffmpegModule, file), path.join(ffmpegTarget, file));
}

// pnpm installs dependencies through links. Copy real package contents, never links into the workstation.
const installed = new Map();
function installRuntime(name, from = root) {
  let dir = from;
  let pkg;
  while (true) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) { pkg=fs.realpathSync(candidate); break; }
    if (dir===path.dirname(dir)) throw new Error('Missing runtime: '+name);
    dir=path.dirname(dir);
  }
  const meta=JSON.parse(fs.readFileSync(path.join(pkg,'package.json'),'utf8'));
  if (installed.has(name)) {
    if (installed.get(name)!==meta.version) throw new Error('Conflicting runtime versions: '+name);
    return;
  }
  installed.set(name,meta.version);
  fs.cpSync(pkg,path.join(appDir,'node_modules',name),{
    recursive:true,dereference:true,filter:f=>shouldCopy(f)&&!['node_modules','.git'].includes(path.basename(f))
  });
  for (const dep of Object.keys(meta.dependencies||{})) installRuntime(dep,pkg);
  if (name==='koffi') installRuntime('@koromix/koffi-'+process.platform+'-'+process.arch,pkg);
}
installRuntime('@serialport/bindings-cpp');
installRuntime('koffi');
for(const required of ['node_modules/ffmpeg-static/'+(isWin?'ffmpeg.exe':'ffmpeg'),'dist/index.html',
    'dist-electron/engine/electron/engine/host.js','dist-electron/preload.js','dist-electron/preview.html','backend/director/session.py','backend/studio_assistant.py','backend/media_shelf.py','backend/library_agent.py','dist-electron/media_files.js','backend/learning/ratings.py']) {
  if(!fs.existsSync(path.join(appDir,required))) throw new Error('Missing '+required);
}
const sourcePackage = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
writeJson(path.join(appDir, 'package.json'), {
  name: sourcePackage.name,
  version: sourcePackage.version,
  productName: 'Funscript Studio',
  main: 'dist-electron/main.js',
  dependencies: {
    'ffmpeg-static': sourcePackage.dependencies['ffmpeg-static'],
    '@serialport/bindings-cpp': sourcePackage.dependencies['@serialport/bindings-cpp'],
    koffi: sourcePackage.dependencies.koffi,
  },
});

if (isWin) {
  const electronBinary = path.join(portableDir, 'electron.exe');
  const targetBinary = path.join(portableDir, 'Funscript Studio.exe');
  const builderPackage = require.resolve('electron-builder/package.json');
  const builderLib = require.resolve('app-builder-lib/package.json', { paths: [path.dirname(builderPackage)] });
  const winInstaller = require.resolve('electron-winstaller/package.json', { paths: [path.dirname(builderLib)] });
  const rcedit = path.join(path.dirname(winInstaller), 'vendor', 'rcedit.exe');
  const packagedIcon = path.join(appDir, 'studio-icon.ico');
  fs.copyFileSync(path.join(root, 'build', 'studio-icon.ico'), packagedIcon);
  execFileSync(rcedit, ['electron.exe', '--set-icon', path.relative(portableDir, packagedIcon)], { cwd: portableDir, windowsHide:true });
  fs.renameSync(electronBinary, targetBinary);
}

console.log(`[portable] output: ${portableDir}`);
