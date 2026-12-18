/** One authoritative clock lives in the main player. This window only sends user intent. */
export function createPreviewDocument(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>Funscript Studio · 预览</title><style>
* { box-sizing: border-box; } html,body { margin:0; width:100%; height:100%; background:#000; color:#eee; font:14px system-ui; }
body { display:flex; flex-direction:column; overflow:hidden; }
video { display:block; width:100%; height:0; flex:1 1 0; min-height:0; object-fit:contain; background:#000; cursor:pointer; }
#controls { flex:none; display:flex; align-items:center; gap:12px; padding:12px; background:#151b25; }
button { color:white; background:#49416d; border:1px solid #70658d; border-radius:6px; padding:8px 16px; white-space:nowrap; }
#position { min-width:40px; flex:1; accent-color:#9285dd; touch-action:none; }
#clock { white-space:nowrap; font-variant-numeric:tabular-nums; }
#toast { position:fixed; left:15px; top:12px; background:#18252bdd; padding:8px; border-radius:6px; pointer-events:none; }
#toast:empty { display:none; } #dropHint { display:none; position:fixed; inset:12px; place-items:center; background:#002228c9; border:2px dashed #60d5c6; pointer-events:none; }
body.dragging #dropHint { display:grid; }
@media(max-width:480px) { #clock { font-size:11px; } #controls { gap:6px; padding:8px; } }
</style></head><body>
<video id="preview" muted playsinline aria-label="点击画面播放或暂停"></video>
<div id="controls"><button id="toggle" type="button">播放</button><input id="position" aria-label="播放进度" type="range" min="0" max="0" step="1" value="0"><span id="clock">0:00 / 0:00</span></div>
<div id="toast"></div><div id="dropHint">松开导入视频和同名脚本</div>
<script>(${previewClient.toString()})();</script></body></html>`;
}

function previewClient() {
  type State = { videoUrl?: string; currentTimeMs?: number; durationMs?: number; playing?: boolean; seeking?: boolean; playbackRate?: number; seekRevision?: number };
  const api = (window as unknown as { desktopAPI: {
    onPreviewState(callback: (state: State) => void): () => void;
    sendPreviewControl(control: Record<string, unknown>): void;
    getPathForFile(file: File): string;
  } }).desktopAPI;
  const video = document.getElementById('preview') as HTMLVideoElement;
  const toggle = document.getElementById('toggle') as HTMLButtonElement;
  const position = document.getElementById('position') as HTMLInputElement;
  const clock = document.getElementById('clock')!;
  const toast = document.getElementById('toast')!;
  let state: State = { playing: false };
  let dragging = false;
  let pendingSeek: { time: number; until: number } | undefined;
  let lastSeekSent = -Infinity;
  let toastTimer = 0;
  let lastCorrection = -Infinity;
  let requestedSeek = false;
  const message = (text: string) => {
    toast.textContent = text;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => { toast.textContent = ''; }, 3500);
  };
  const format = (ms: number) => {
    const seconds = Math.floor(Math.max(0, ms) / 1000);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  };
  const clockText = (ms: number) => { clock.textContent = format(ms) + ' / ' + format(Number(position.max)); };
  const render = () => {
    const now = performance.now();
    const time = Math.max(0, Number(state.currentTimeMs) || 0);
    // Hold the thumb until the master acknowledges this seek. Incoming old frames must not snap it back.
    if (pendingSeek && (Math.abs(time - pendingSeek.time) < 150 || now > pendingSeek.until)) pendingSeek = undefined;
    const desiredTime = dragging ? Number(position.value) : pendingSeek?.time ?? time;
    const duration = Number(state.durationMs) || (Number.isFinite(video.duration) ? video.duration * 1000 : 0);
    position.max = String(Math.max(0, duration));
    position.disabled = duration <= 0;
    if (!dragging) position.value = String(desiredTime);
    clockText(desiredTime);
    toggle.textContent = state.playing ? '暂停' : '播放';
    const drift = desiredTime - video.currentTime * 1000;
    const rate = Number(state.playbackRate) || 1;
    // Small transport/decode jitter is corrected gradually, not by flushing the decoder every frame.
    video.playbackRate = state.playing && !dragging && !pendingSeek
      ? Math.max(0.1, Math.min(4, rate * (1 + Math.max(-0.05, Math.min(0.05, drift / 2000))))) : rate;
    const hardSeek = !state.playing || requestedSeek || state.seeking ? Math.abs(drift) > 15
      : Math.abs(drift) > 350 && (now - lastCorrection > 750 || state.seeking);
    if (video.readyState >= 1 && !video.seeking && hardSeek) {
      lastCorrection = now;
      requestedSeek = false;
      video.currentTime = Math.min(duration || desiredTime, desiredTime) / 1000;
    }
    if (state.playing && video.paused && video.readyState >= 2) void video.play().catch(error => {
      if (error.name !== 'AbortError') message('预览画面播放失败：' + error.message);
    });
    if (!state.playing && !video.paused) video.pause();
  };
  video.muted = true;
  video.defaultMuted = true;
  video.volume = 0;
  video.addEventListener('volumechange', () => {
    if (!video.muted) video.muted = true;
    if (video.volume !== 0) video.volume = 0;
  });
  video.addEventListener('loadedmetadata', render);
  video.addEventListener('canplay', render);
  video.addEventListener('seeked', render);
  video.addEventListener('error', () => message('预览视频无法读取，请在主界面重新导入。'));
  const dispose = api.onPreviewState(next => {
    if (!next) return;
    if (typeof next.seekRevision === 'number' && next.seekRevision !== state.seekRevision) requestedSeek = true;
    if (next.videoUrl && next.videoUrl !== state.videoUrl) {
      dragging = false;
      pendingSeek = undefined;
      video.src = next.videoUrl;
    }
    state = next;
    render();
  });
  const requestToggle = () => api.sendPreviewControl({ type: 'toggle' });
  video.addEventListener('click', requestToggle);
  toggle.addEventListener('click', requestToggle);
  const seek = (final: boolean) => {
    const timeMs = Number(position.value);
    clockText(timeMs);
    if (video.readyState >= 1) video.currentTime = timeMs / 1000;
    pendingSeek = { time: timeMs, until: performance.now() + 1500 };
    if (final || performance.now() - lastSeekSent >= 40) {
      lastSeekSent = performance.now();
      api.sendPreviewControl({ type: 'seek', timeMs });
    }
  };
  position.addEventListener('pointerdown', () => { dragging = true; });
  position.addEventListener('input', () => seek(false));
  position.addEventListener('change', () => { seek(true); dragging = false; });
  window.addEventListener('pointerup', () => { if (dragging) { seek(true); dragging = false; } });
  window.addEventListener('pointercancel', () => { if (dragging) { seek(true); dragging = false; } });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') { api.sendPreviewControl({type:'emergencyStop'});window.close(); }
    if (event.code === 'Space' && event.target !== toggle && event.target !== position) {
      event.preventDefault();
      if (!event.repeat) requestToggle();
    }
  });
  window.addEventListener('dragover', event => { event.preventDefault(); document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', event => { if (!event.relatedTarget) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', event => {
    event.preventDefault();
    document.body.classList.remove('dragging');
    const file = Array.from(event.dataTransfer?.files || []).find(file => /^video\//i.test(file.type) || /\.(mp4|mkv|webm|mov|avi|m4v|flv|ts|m2ts|mts|vob|mpg|mpeg|wmv|asf)$/i.test(file.name));
    if (!file) return message('请拖入视频文件。');
    const videoPath = api.getPathForFile(file);
    if (!videoPath) return message('无法读取文件路径。');
    api.sendPreviewControl({ type: 'importVideo', videoPath });
    message('正在导入视频和同名脚本…');
  });
  window.addEventListener('beforeunload', dispose);
}
