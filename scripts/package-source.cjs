#!/usr/bin/env node
/*
 * Creates a review-friendly source archive.
 * This intentionally uses a whitelist rather than filtering by file extension:
 * TypeScript source files (*.ts / *.tsx) must never be mistaken for MPEG-TS media.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const outputs = path.join(root, 'outputs');
const archiveBaseName = `FunscriptStudio-Source-${process.env.SOURCE_PACKAGE_LABEL || 'Review'}`;
if (!/^[a-zA-Z0-9._-]+$/.test(archiveBaseName)) throw new Error('Unsafe source package label');
const stage = path.join(outputs, archiveBaseName);
const archive = path.join(outputs, `${archiveBaseName}.zip`);

const directories = ['.github', 'backend', 'build', 'docs', 'electron', 'public', 'scripts', 'src', 'tests'];
const files = [
  '.gitignore', 'AGENTS.md', 'CHANGELOG.md', 'build-preview.bat', 'CONTRIBUTING.md', 'index.html', 'install.bat',
  'install.sh', 'LICENSE', 'package.json', 'package-lock.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'README.md', 'SECURITY.md', 'start-app.bat', 'start-app.sh', 'start.bat',
  'tsconfig.app.json', 'tsconfig.json', 'tsconfig.node.json',
  'vite.config.ts',
];
const { fileFilter, sourceFile } = require('./package-policy.cjs');
const shouldCopy = fileFilter(root,sourceFile);
const rootFile = fileFilter(root,rel=>files.includes(rel));

fs.mkdirSync(outputs, { recursive: true });
const relativeStage = path.relative(fs.realpathSync(outputs), path.resolve(stage));
if (!relativeStage || relativeStage.startsWith('..') || path.isAbsolute(relativeStage)) throw new Error('Unsafe source stage path');
if (fs.existsSync(stage) && fs.lstatSync(stage).isSymbolicLink()) throw new Error('Refusing to remove a linked stage');
fs.rmSync(stage, { recursive: true, force: true });
fs.rmSync(archive, { force: true });
fs.mkdirSync(stage, { recursive: true });

for (const directory of directories) {
  const source = path.join(root, directory);
  if (fs.existsSync(source)) fs.cpSync(source, path.join(stage, directory), { recursive: true, filter: shouldCopy });
}
for (const file of files) {
  const source = path.join(root, file);
  if (fs.existsSync(source) && rootFile(source)) fs.copyFileSync(source, path.join(stage, file));
}

const archiveParent = path.dirname(stage);
const stageName = path.basename(stage);
if (process.platform === 'win32') {
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root,'scripts','zip-folder.ps1'), '-Source', stage, '-Destination', archive], { cwd: root, stdio: 'inherit', windowsHide:true });
} else {
  execFileSync('zip', ['-qr', archive, stageName], { cwd: archiveParent, stdio: 'inherit' });
}

console.log(`[source] output: ${archive}`);
