import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const remuxExtensions = new Set(['.flv', '.ts', '.m2ts', '.mts', '.vob', '.mpg', '.mpeg', '.wmv', '.asf']);
const pending = new Map<string, Promise<PlayableVideo>>();
const workers = new Set<ReturnType<typeof spawn>>();
export function stopPreviewWorkers() {
  for (const child of workers) child.kill();
  workers.clear();
}
type PlayableVideo = {name:string; path:string; url:string; previewPath:string; converted:boolean; previewReason?:string};

export const hasBrokenTimestamps = (log: string) => /CTTS invalid|Invalid (?:DTS|PTS)|invalid STTS|DTS .*out of order/i.test(log);

export function ffmpegRun(ffmpeg: string, args: string[], allowProbeExit = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', ...args], {windowsHide:true, stdio:['ignore','ignore','pipe']});
    workers.add(child);
    const timeout = allowProbeExit ? setTimeout(() => child.kill(), 15000) : undefined;
    let output = '';
    child.stderr.on('data', chunk => { output = (output + String(chunk)).slice(-65536); });
    child.on('error', error => { workers.delete(child); clearTimeout(timeout); reject(error); });
    child.on('close', code => {
      workers.delete(child); clearTimeout(timeout);
      code === 0 || (allowProbeExit && code === 1) ? resolve(output) : reject(new Error(output.slice(-3000) || `FFmpeg ${code}`));
    });
  });
}

/** Compatibility copies only. The source path stays authoritative for scripts/analysis/export. */
export async function prepareVideoPreview(filePath: string, cacheDir: string, ffmpeg: string): Promise<PlayableVideo> {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error('请选择视频文件');
  const key = createHash('sha256').update(JSON.stringify(['preview-v3',path.resolve(filePath),stat.size,stat.mtimeMs])).digest('hex');
  if (pending.has(key)) return pending.get(key)!;
  const run = async (): Promise<PlayableVideo> => {
    const direct = {name:path.basename(filePath),path:filePath,url:pathToFileURL(filePath).href,previewPath:filePath,converted:false};
    const previewPath = path.join(cacheDir, key + '.mp4');
    const markerPath = path.join(cacheDir, key + '.json');
    try {
      const marker = JSON.parse(await fs.readFile(markerPath,'utf8')) as {converted:boolean; reason?:string};
      if (!marker.converted) return direct;
      if ((await fs.stat(previewPath)).size > 0) return {...direct,url:pathToFileURL(previewPath).href,previewPath,converted:true,previewReason:marker.reason};
    } catch { /* missing/interrupted/old cache: inspect again */ }
    await fs.mkdir(cacheDir, {recursive:true});
    // Probe reads headers, not the whole movie. A known malformed CTTS requires decode/re-encode;
    // stream-copy retains invalid frame reordering even with a normal track timescale.
    const probe = await ffmpegRun(ffmpeg, ['-i',filePath], true);
    if (!/Stream .*Video:/.test(probe)) throw new Error('文件没有可读取的视频轨道');
    const broken = hasBrokenTimestamps(probe);
    if (!broken && !remuxExtensions.has(path.extname(filePath).toLowerCase())) {
      await fs.writeFile(markerPath, JSON.stringify({converted:false}), 'utf8');
      return direct;
    }
    const temporary = path.join(cacheDir, key + '.' + randomUUID() + '.part.mp4');
    const transcode = () => ffmpegRun(ffmpeg, ['-y','-i',filePath,'-map','0:v:0','-map','0:a:0?',
      '-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-fps_mode','vfr',
      '-video_track_timescale','90000','-c:a','aac','-b:a','192k','-movflags','+faststart',temporary]);
    try {
      if (broken) await transcode();
      else {
        try { await ffmpegRun(ffmpeg, ['-y','-i',filePath,'-map','0:v:0','-map','0:a:0?',
          '-c:v','copy','-c:a','aac','-movflags','+faststart',temporary]); }
        catch { await transcode(); }
      }
      await fs.rename(temporary, previewPath);
      const reason = broken ? '已修复异常时间戳的预览兼容副本（原视频未修改）' : '本地兼容预览副本（原视频未修改）';
      await fs.writeFile(markerPath, JSON.stringify({converted:true,reason}), 'utf8');
      return {...direct,url:pathToFileURL(previewPath).href,previewPath,converted:true,previewReason:reason};
    } finally { await fs.rm(temporary,{force:true}).catch(()=>{}); }
  };
  const task = run(); pending.set(key,task);
  try { return await task; } finally { pending.delete(key); }
}
