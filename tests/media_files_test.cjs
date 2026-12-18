// Synthetic fixtures only. The trash callback never calls the OS recycle bin.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {applyFiles,planFiles}=require('../dist-electron/media_files.js');
const ext=new Set(['.mp4','.mkv']);
async function setup(t) {
  const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'studio-move-')));
  const dest=path.join(root,'to');
  await fs.mkdir(dest);
  const base=path.join(root,'合成 [1]');
  async function add(suffix) {
    const file=base+suffix;
    await fs.writeFile(file,'fixture'+suffix,{flag:'wx'});
    const st=await fs.stat(file,{bigint:true});
    return [file, Number(st.size), String(st.mtimeNs)];
  }
  const [file,size,stamp]=await add('.mp4');
  const row={id:'f',path:file,root,size,stamp,files:{stroke:await add('.funscript'),pitch:await add('.pitch.funscript')}};
  t.after(async()=>{
    if(path.dirname(root)===(await fs.realpath(os.tmpdir())) && path.basename(root).startsWith('studio-move-')){
      await fs.rm(root,{recursive:true});
    }
  });
  return {row,base,dest,add};
}
test('group transfer refuses overwrite and rolls back a failed catalog receipt',async t=>{
  const {row,dest}=await setup(t);
  const plans=await planFiles([row],true,ext,dest);
  const entries=plans[0].entries;
  assert.equal(entries.length,3);
  await assert.rejects(applyFiles(plans,assert.fail,async()=>{throw Error('receipt');}),/receipt/);
  assert.deepEqual(await fs.readdir(dest),[]);
  for(const entry of entries)await fs.access(entry.file);
  assert.equal(await applyFiles(plans,assert.fail,async(id,target)=>{
    assert.equal(id,row.id);assert.equal(target,entries[0].dest);
  }),3);
  for(const entry of entries){
    assert.match(await fs.readFile(entry.dest,'utf8'),/^fixture/);
    await assert.rejects(fs.stat(entry.file),{code:'ENOENT'});
  }
});
test('shared scripts, later changes and a racing destination stop mutation',async t=>{
  const {row,dest,add}=await setup(t);
  const plan=await planFiles([row],true,ext,dest);
  const other=plan[0].entries[1].dest;
  await fs.writeFile(other,'collision');
  await assert.rejects(applyFiles(plan,assert.fail,assert.fail),/EEXIST/);
  assert.equal(await fs.readFile(other,'utf8'),'collision');
  await assert.rejects(planFiles([row],true,ext,dest),/不覆盖/);
  await add('.mkv');
  await assert.rejects(planFiles([row],true,ext),/共用/);
  const trash=await planFiles([row],false,ext);
  await fs.appendFile(row.path,'updated');
  await assert.rejects(applyFiles(trash,assert.fail,assert.fail),/已变化/);
});
test('video-only and associated-track recycle plans are distinct and opt-in',async t=>{
  const {row}=await setup(t);
  for(const group of [false,true]){
    const paths=[];
    const plans=await planFiles([row],group,ext);
    await applyFiles(plans,async file=>paths.push(file),async(id,target)=>{
      assert.equal(id,row.id);assert.equal(target,undefined);
    });
    assert.equal(paths.length,group?3:1);
    assert.equal(paths.at(-1),row.path);
    for(const file of paths)await fs.access(file);
  }
});
