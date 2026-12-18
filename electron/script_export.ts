import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const axes = ['stroke', 'surge', 'sway', 'twist', 'roll', 'pitch'] as const;
export function normalizeScript(value: unknown) {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const byTime = new Map<number, {at:number;pos:number;easing?:string}>();
  for (const p of Array.isArray(raw.actions) ? raw.actions : []) {
    if (!p || !Number.isFinite(p.at) || !Number.isFinite(p.pos) || p.at < 0) continue;
    const at = Math.round(p.at);
    byTime.set(at, {at, pos:Math.round(Math.min(100,Math.max(0,p.pos))),
      ...(['linear','bezier','smooth'].includes(p.easing) ? { easing:p.easing } : {})});
  }
  return {
    actions:[...byTime.values()].sort((a,b)=>a.at-b.at), inverted:raw.inverted===true,
    metadata:raw.metadata && typeof raw.metadata==='object' ? raw.metadata : {},
    range:typeof raw.range==='number' && Number.isFinite(raw.range) ? raw.range : 100,
    version: typeof raw.version==='string' ? raw.version : '1.0'
  };
}

type Decision = 'version'|'replace'|'skip'|'cancel';
type Choose = (conflicts:string[]) => Promise<Decision>;
async function existing(file:string) {
  try {
    const st=await fs.lstat(file,{bigint:true});
    if(!st.isFile() || st.isSymbolicLink()) throw new Error('拒绝替换目录或链接：'+file);
    return [st.dev,st.ino,st.size,st.mtimeNs].join(':');
  } catch(e) { if((e as NodeJS.ErrnoException).code==='ENOENT') return ''; throw e; }
}

// Never truncate a destination, even if another process creates it while the dialog is open.
// New files are published with exclusive links; for non-NTFS volumes fall back to COPYFILE_EXCL.
async function publish(temp:string, dest:string) {
  try { await fs.link(temp,dest); }
  catch(e) {
    if(!['EPERM','ENOSYS','ENOTSUP','EOPNOTSUPP','EXDEV'].includes((e as NodeJS.ErrnoException).code||''))throw e;
    await fs.copyFile(temp,dest,fs.constants.COPYFILE_EXCL);
  }
}

export async function exportGroup(directory:string, base:string, scripts:Record<string,unknown>,
  choose:Choose=async()=>'skip', publishFile=publish) {
  if(!base || base==='.'||base==='..'||path.basename(base)!==base||/[\\/:\x00-\x1f]/.test(base)) throw new Error('无效文件名');
  const entries=axes.map(axis=>({ name:base+(axis==='stroke'?'':'.'+axis)+'.funscript', script:normalizeScript(scripts[axis]) }))
    .filter(e=>e.script.actions.length>0);
  if(!entries.length) throw new Error('没有可导出的节点，已保留原文件');
  const before=new Map<string,string>();
  for(const e of entries) {
    const id=await existing(path.join(directory,e.name));
    if(id)before.set(e.name,id);
  }
  const id=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
  const decision=before.size ? await choose([...before.keys()]) : 'version';
  if(decision==='skip'||decision==='cancel')return {canceled:true,files:[],directory,file:'',backup:''};
  if(decision==='version'&&before.size) {
    directory=path.join(directory,'Studio-版本-'+id);
    await fs.mkdir(directory);
    before.clear();
  }
  const work=await fs.mkdtemp(path.join(directory,'.studio-write-'));
  const backup=before.size ? path.join(directory,'Studio-原稿-'+id) : '';
  const files:string[]=[], moved:string[]=[];
  const published=new Map<string,string>();
  const journal=path.join(work,'transaction.json');
  try {
    for(const {name,script} of entries) {
      const h=await fs.open(path.join(work,name),'wx');
      try { await h.writeFile(JSON.stringify(script,null,2)); await h.sync(); }
      finally { await h.close(); }
    }
    if(backup)await fs.mkdir(backup);
    await fs.writeFile(journal, JSON.stringify({backup,files:entries.map(e=>e.name),originals:[...before.keys()]}),{flag:'wx'});
    for(const [name,expected] of before){
      const file=path.join(directory,name);
      if(await existing(file)!==expected)throw new Error('确认期间原稿发生变化：'+name);
      await fs.rename(file,path.join(backup,name));
      moved.push(name);
    }
    for(const {name} of entries){
      const file=path.join(directory,name);
      await publishFile(path.join(work,name),file);
      files.push(file);
      published.set(file,await existing(file));
    }
    await fs.rename(journal,path.join(work,'committed.json'));
  }catch(error) {
    const pending:string[]=[];
    for(const file of files.reverse()) {
      try {
        if(await existing(file)!==published.get(file))throw new Error('changed');
        await fs.unlink(file);
      } catch { pending.push(file); }
    }
    for(const name of moved){
      try { await publish(path.join(backup,name),path.join(directory,name)); }
      catch { pending.push(name); }
    }
    if(pending.length)throw new Error('导出中断，原稿与恢复记录已保留：'+(backup||work)+' / '+work);
    await fs.rm(work,{recursive:true,force:true});
    throw error;
  }
  await fs.rm(work,{recursive:true,force:true}).catch(()=>{});
  return {canceled:false,directory,file:files[0],files,backup};
}

