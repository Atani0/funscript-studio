// Use project-relative paths. Do not mistake TypeScript source for MPEG-TS video.
const fs = require('node:fs');
const path = require('node:path');
const { isUtf8 } = require('node:buffer');

const userDocs = ['6.0媒体库与本地助手.md', '个人版6.0操作说明.md', 'learning-guide.html', 'third-party.md'];
const developerDocs = ['dependency_notes.md','device_output_stage2.md','device_unscripted_hold_fix.md',
  'github_release_checklist.md','hybrid_learned_generator.md','learning_library_stage4.md',
  'legacy_notes.md','perception_engine.md','preview_release.md'];

function forbidden(rel) {
  const p = rel.replaceAll('\\','/');
  if (/^(?:\/|[a-z]:)|(?:^|\/)(?:\.{1,2}|\.env[^/]*|\.git|\.ssh|\.venv|\.npmrc|\.netrc|__pycache__|\.?\w+_cache|training_datasets|perception_outputs|generated|covers|preview-cache|media|data)(?:\/|$)/i.test(p)) return true;
  return /(?:^|\/)(?:batch-[^/]+|perception_[^/]+|last-project-state)\.json$|\.(?:sqlite\S*|db(?:-.*)?|log|bak|pyc|pyo|key|pem|pfx|p12|jks|crt|ovpn|dmp|zip|rar|7z|funscript|mp4|mkv|webm|avi|mov|m4v|flv|m2ts|mts|vob|mpg|mpeg|wmv|asf|mp3|wav|jpe?g)$/i.test(p);
}
function backendFile(rel) {
  return /^backend\/(?:(?:director|learning|perception|generation)\/)?[a-zA-Z0-9_]+\.py$/.test(rel)
    || /^backend\/requirements(?:-optional)?\.txt$/.test(rel);
}
// Explicit parents prevent empty, unreviewed directory names from leaking into archives.
const backendDirs = ['backend','backend/director','backend/learning','backend/generation','backend/perception'];
const sourceDirs = new Set([...backendDirs, '.github','.github/workflows','build','docs','electron',
  'electron/engine','public','scripts','src','src/app','src/core','src/learning','src/perception','src/ui','tests']);
const portableDirs = new Set([...backendDirs,'docs','dist','dist/assets','dist-electron',
  'dist-electron/engine','dist-electron/engine/electron','dist-electron/engine/electron/engine',
  'dist-electron/engine/src','dist-electron/engine/src/app','dist-electron/engine/src/core']);
function sourceFile(rel) {
  if (forbidden(rel)) return false;
  if (rel.startsWith('docs/')) return [...userDocs,...developerDocs].includes(rel.slice(5));
  return backendFile(rel) || [
    /^\.github\/workflows\/ci\.yml$/,
    /^build\/(?:README\.md|electron-builder\.json|studio-icon\.ico|pyinstaller\.spec)$/,
    /^public\/studio-icon\.(?:svg|png)$/,
    /^electron\/(?:engine\/)?(?:[\w.-]+\.ts|tsconfig\.json)$/,
    /^src\/(?:[\w-]+\/)*[\w.-]+\.(?:ts|tsx|css)$/,
    /^scripts\/[\w-]+\.(?:cjs|bat|ps1|py|sh)$/,
    /^tests\/[\w-]+\.(?:py|cjs)$/,
  ].some(pattern=>pattern.test(rel));
}
function portableFile(rel) {
  if (forbidden(rel)) return false;
  return backendFile(rel) || (rel.startsWith('docs/') && userDocs.includes(rel.slice(5)))
    || /^dist\/(?:index\.html|studio-icon\.(?:png|svg)|assets\/[\w-]+\.(?:js|css))$/.test(rel)
    || /^dist-electron\/(?:(?:[\w-]+\/)*[\w-]+\.js|preview\.html)$/.test(rel);
}
function fileFilter(root, allow) {
  return file => {
    const rel = path.relative(root, file).split(path.sep).join('/');
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || forbidden(rel)) return false;
    if (stat.isDirectory()) {
      if (allow === sourceFile) return sourceDirs.has(rel);
      if (allow === portableFile) return portableDirs.has(rel);
      return false;
    }
    if (!stat.isFile() || !allow(rel)) return false;
    if (/\.(?:ts|tsx)$/.test(rel)) {
      if (stat.size > 8*1024*1024) throw Error('Unexpectedly large TypeScript file: '+rel);
      const contents=fs.readFileSync(file);
      if (!isUtf8(contents) || contents.includes(0)) throw Error('Not TypeScript source: '+rel);
    }
    return true;
  };
}
module.exports = { sourceFile, portableFile, fileFilter, forbidden, userDocs };
