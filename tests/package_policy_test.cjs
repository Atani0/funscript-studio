const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {sourceFile,portableFile,userDocs,forbidden,fileFilter} = require('../scripts/package-policy.cjs');
const read = p => fs.readFileSync(path.resolve(__dirname,'..',p),'utf8');

test('preserve TypeScript and backend; only allow end-user documents in portable app',()=>{
  for (const f of ['src/app/generation_service.ts','src/core/types.ts','electron/main.ts','electron/preload.ts','src/App.tsx']) {
    assert.ok(sourceFile(f), f);
    assert.ok(!portableFile(f), f);
  }
  for(const f of ['backend/main.py','backend/learning/ratings.py',...userDocs.map(x=>'docs/'+x)]){
    assert.ok(sourceFile(f) && portableFile(f),f);
  }
  assert.ok(portableFile('dist-electron/preview.html'));
  assert.ok(!portableFile('docs/preview_release.md'));
  assert.ok(!portableFile('docs/device_output_stage2.md'));
  assert.ok(!sourceFile('docs/unreviewed-notes.md'));
});

test('folder policy excludes even the names of empty personal directories', t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'studio-policy-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  const source = fileFilter(root,sourceFile);
  const portable = fileFilter(root,portableFile);
  for (const [dir,src,app] of [
    ['src/app',true,false], ['docs',true,true], ['docs/private',false,false],
    ['backend/learning',true,true], ['backend/misc',false,false], ['src/other',false,false],
    ['dist-electron/engine/src/core',false,true], ['dist/extra',false,false],
  ]) {
    const location = path.join(root,dir);
    fs.mkdirSync(location,{recursive:true});
    assert.equal(source(location),src,dir);
    assert.equal(portable(location),app,dir);
  }
  assert.doesNotMatch(read('scripts/package-source.cjs'), /FIXES\.md|vite\.config\.sandbox\.mjs/);
});

test('exclude runtime and user artifacts even in nested directories',()=>{
  for (const f of ['backend/.env.dev','backend/learning/user.sqlite3-wal','tests/cache.db','docs/sample.fslearn.zip',
    'scripts/private.key','scripts/private.PFX','build/.env','backend/training_datasets/x.py','src/data/private.ts',
    'src/media/stream.ts','backend/covers/a.py','backend/record.funscript','backend/generated/video.py',
    'backend/dump.log','dist/assets/user.zip','backend/video.MP4','backend/private.pem','src/../private.ts']) {
    assert.ok(forbidden(f),f);
    assert.ok(!sourceFile(f) && !portableFile(f), f);
  }
  const builder = JSON.parse(read('build/electron-builder.json'));
  assert.ok(!builder.files.includes('backend/**/*'));
  assert.ok(!builder.extraResources.find(x=>x.from==='backend').filter.includes('**/*'));
});

test('no device preferences in release notes and no package installation at launch',()=>{
  for (const doc of fs.readdirSync(path.resolve(__dirname,'../docs'))) {
    if(sourceFile('docs/'+doc)) assert.doesNotMatch(read('docs/'+doc), /本机\s*(?:MFP|MultiFunPlayer)|Sync Duration\s*=\s*\d/i);
  }
  assert.doesNotMatch(read('scripts/start-app.cjs'), /['"](?:pip|install|venv|npm|pnpm)['"]/);
  assert.doesNotMatch(read('electron/main.ts'), /funscript-studio-preview|experimentalFeatures:\s*true/);
});
