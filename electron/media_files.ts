// No renderer-supplied paths for file mutations. Plan from the catalog and
// revalidate identity and association after the user finishes reading the dialog.
import fs from 'node:fs/promises';
import path from 'node:path';

export type CatalogRow={id:string;path:string;root:string|null;stamp:string;size:number;
  files:Record<string,[string,number,string]>};
type FileEntry={file:string;stamp:string;size:number;ino:string;dest?:string};
type Plan={row:CatalogRow;entries:FileEntry[]};
const axes=['stroke','pitch','roll','twist','surge','sway'];
const folded=(name:string)=>path.resolve(name).toLowerCase();

async function identity(file:string,size:number,stamp:string,ino?:string){
  const st=await fs.lstat(file,{bigint:true});
  if(!st.isFile() || st.isSymbolicLink() || st.size!==BigInt(size) || String(st.mtimeNs)!==stamp ||
    (ino!==undefined&&String(st.ino)!==ino) || folded(await fs.realpath(file))!==folded(file)){
    throw Error('文件已变化或为链接，已中止：'+file);
  }
  return String(st.ino);
}
export async function planFiles(rows:CatalogRow[],siblings:boolean,ext:Set<string>,destination?:string){
  const plans:Plan[]=[],seen=new Set<string>(),targets=new Set<string>();
  if(destination)destination=await fs.realpath(destination);
  const directories=new Map<string,string[]>();
  for(const row of rows){
    const video=row.path, parsed=path.parse(video);
    if(!ext.has(parsed.ext.toLowerCase())||!path.isAbsolute(video))throw Error('非视频条目');
    const group:FileEntry[]=[];
    const add=async(file:string,size:number,stamp:string)=>{
      const key=folded(file);
      if(seen.has(key))throw Error('所选文件存在共用脚本，请分开处理');
      seen.add(key);
      const dest=destination?path.join(destination,path.basename(file)):undefined;
      if(dest){
        if(folded(path.parse(dest).root)!==folded(parsed.root))throw Error('仅允许同一磁盘内移动');
        const existing=await fs.lstat(dest).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
        if(existing||targets.has(folded(dest)))throw Error('目标重名，不覆盖：'+dest);
        targets.add(folded(dest));
      }
      group.push({file,size,stamp,ino:await identity(file,size,stamp),dest});
    };
    await add(video,row.size,row.stamp);
    if(siblings && Object.keys(row.files).length){
      if(!directories.has(parsed.dir))directories.set(parsed.dir,(await fs.readdir(parsed.dir)).filter(n=>ext.has(path.extname(n).toLowerCase())));
      const videos=directories.get(parsed.dir)!;
      for(const [axis,[file,size,stamp]] of Object.entries(row.files)){
        const name=parsed.name+(axis==='stroke'?'':'.'+axis)+'.funscript';
        if(!axes.includes(axis)||folded(file)!==folded(path.join(parsed.dir,name)))throw Error('关联不明确');
        const matches=videos.filter(v=>axes.some(a=>(path.parse(v).name+(a==='stroke'?'':'.'+a)+'.funscript').toLowerCase()===name.toLowerCase()));
        if(matches.length!==1)throw Error('多个视频可能共用 '+name+'，请手动核对');
        await add(file,size,stamp);
      }
    }
    plans.push({row,entries:group});
  }
  return plans;
}

export async function applyFiles(plans:Plan[],trash:(file:string)=>Promise<void>,
    receipt:(id:string,dest?:string)=>Promise<unknown>) {
  const completed:string[]=[];
  try{
    for(const {row,entries} of plans){
      for(const f of entries)await identity(f.file,f.size,f.stamp,f.ino);
      if(entries[0].dest){
        // Same-volume hard links give us atomic, no-overwrite destination creation.
        const linked:FileEntry[]=[],removed:FileEntry[]=[];
        try{
          for(const f of entries){
            await fs.link(f.file,f.dest!);
            linked.push(f);
            await identity(f.dest!,f.size,f.stamp,f.ino);
          }
          for(const f of entries){
            await identity(f.file,f.size,f.stamp,f.ino);
            await fs.unlink(f.file);
            removed.push(f);
          }
          await receipt(row.id,entries[0].dest);
        }catch(e){
          for(const f of removed)await fs.link(f.dest!,f.file);
          for(const f of linked){
            await identity(f.file,f.size,f.stamp,f.ino);
            await identity(f.dest!,f.size,f.stamp,f.ino);
            await fs.unlink(f.dest!);
          }
          throw e;
        }
        completed.push(...entries.map(f=>f.file));
      }else{
        for(const f of [...entries].reverse()){
          await identity(f.file,f.size,f.stamp,f.ino);
          await trash(f.file);
          completed.push(f.file);
        }
        await receipt(row.id);
      }
    }
  }catch(e){
    throw Error('未全部完成，已处理 '+completed.length+' 个文件。请核对原目录、目标或回收站后刷新。'+String(e));
  }
  return completed.length;
}
