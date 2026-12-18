const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');
const {hasBrokenTimestamps,prepareVideoPreview}=require('../dist-electron/media_preview');
test('timestamp diagnosis is specific to stream timing, not every decoder warning',()=>{
  assert.ok(hasBrokenTimestamps('[mov] CTTS invalid'));
  assert.equal(hasBrokenTimestamps('Duration: 00:00:10.00 Video: h264'),false);
});
test('normal video stays original, source remains unchanged, cache keys distinguish directories',async()=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'fs-media-unit-'));
  const ffmpeg=require('ffmpeg-static');
  for(const dir of ['one','two']) await fs.mkdir(path.join(root,dir));
  const first=path.join(root,'one','same.mp4'),second=path.join(root,'two','same.mp4');
  const generated=spawnSync(ffmpeg,['-hide_banner','-loglevel','error','-nostdin','-y','-f','lavfi','-i','color=size=160x90:rate=30','-t','1','-c:v','libx264',first],{windowsHide:true});
  assert.equal(generated.status,0,String(generated.stderr));await fs.copyFile(first,second);
  const original=await fs.readFile(first),cache=path.join(root,'cache');
  const [a,b]=await Promise.all([prepareVideoPreview(first,cache,ffmpeg),prepareVideoPreview(first,cache,ffmpeg)]);
  assert.equal(a.previewPath,first);assert.equal(b.converted,false);
  await prepareVideoPreview(second,cache,ffmpeg);
  assert.equal((await fs.readdir(cache)).filter(x=>x.endsWith('.json')).length,2);
  // Cached normal files do not launch FFmpeg again.
  assert.equal((await prepareVideoPreview(first,cache,'nonexistent-ffmpeg')).converted,false);
  assert.deepEqual(await fs.readFile(first),original);
});
