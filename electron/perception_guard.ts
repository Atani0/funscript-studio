import path from 'node:path';
import fs from 'node:fs/promises';

export async function verifyPerception(value:Record<string,unknown>, videoPath:string) {
  if (!Array.isArray(value.segments) || !value.segments.length || !value.summary || !value.style ||
      !value.segments.every(s=>s && Number.isFinite(s.start) && Number.isFinite(s.end) && s.start>=0 && s.end>s.start &&
        s.visual && s.audio && s.interaction && s.suggested_motion)) throw new Error('感知数据结构不完整，请重新分析');
  const fp=value.source_fingerprint as {path?:string;size?:number;mtime_ns?:number}|undefined;
  const error=new Error('感知数据与视频不匹配或缺少来源指纹，请对当前视频重新分析');
  if(!videoPath || !fp?.path)throw error;
  const normalize=(p:string)=>process.platform==='win32'?p.toLowerCase():p;
  const source=await fs.realpath(videoPath);
  const st=await fs.stat(source,{bigint:true});
  if(normalize(path.resolve(fp.path))!==normalize(source) || Number(st.size)!==fp.size ||
     !Number.isFinite(fp.mtime_ns) || Math.abs(Number(st.mtimeNs)-Number(fp.mtime_ns))>1024)throw error;
}

