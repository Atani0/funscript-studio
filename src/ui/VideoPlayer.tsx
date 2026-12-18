import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { formatTime } from '../app/video_controller';

export interface VideoPlayerHandle {
  snapshot(): { currentTimeMs: number; durationMs: number; playing: boolean; seeking: boolean; source: string; playbackRate: number; seekRevision: number } | null;
  seek(ms: number): void;
  toggle(): void;
  play(): void;
  pause(): void;
  step(frames: number): void;
}

interface Props {
  src?: string;
  file?:string;
  rate:number;
  notify(message:string):void;
  playing: boolean;
  onPlayingChange(playing: boolean): void;
  onTime(ms: number): void;
  onFullscreen?:()=>void;
  onDuration(ms: number): void;
  onVideoSize?(width: number, height: number): void;
  onImportVideo?(): void;
  onVideoFileDrop?(file: File): void;
  onVideoContextMenu?(x: number, y: number): void;
  onEndedPlayback?(): void;
}

const isVideoFile = (file: File) =>
  file.type.startsWith('video/') || /\.(mp4|mkv|webm|mov|avi|m4v|flv|ts|m2ts|mts|vob|mpg|mpeg|wmv|asf)$/i.test(file.name);

export const VideoPlayer = forwardRef<VideoPlayerHandle, Props>(function VideoPlayer(
  { src, file, rate, notify, onFullscreen, playing, onPlayingChange, onTime, onDuration, onVideoSize, onImportVideo, onVideoFileDrop, onVideoContextMenu, onEndedPlayback },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const frameRequest = useRef<number | null>(null);
  const steps=useRef(Promise.resolve());
  const intent=useRef(0);
  useEffect(()=>{if(videoRef.current)videoRef.current.playbackRate=rate;},[src,rate]);
  const clickDelay=useRef(0);
  useEffect(()=>()=>clearTimeout(clickDelay.current),[]);
  const seekRevision = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    setError(null);
  }, [src]);

  const cancelFrameLoop = () => {
    if (frameRequest.current === null) return;
    // IDs come from requestAnimationFrame; they must be cancelled with cancelAnimationFrame.
    cancelAnimationFrame(frameRequest.current);
    frameRequest.current = null;
  };

  const startFrameLoop = () => {
    const video = videoRef.current;
    if (!video) return;
    cancelFrameLoop();
    const update = () => {
      onTime(video.currentTime * 1000);
      if (!video.paused) {
        frameRequest.current = requestAnimationFrame(update);
      }
    };
    update();
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    const file = [...event.dataTransfer.files].find(isVideoFile);
    if (file) onVideoFileDrop?.(file);
  };

  const dragProps = {
    onDragEnter: (event: React.DragEvent<HTMLElement>) => {
      event.preventDefault();
      setDragging(true);
    },
    onDragOver: (event: React.DragEvent<HTMLElement>) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    },
    onDragLeave: (event: React.DragEvent<HTMLElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop: handleDrop,
  };

  useImperativeHandle(ref, () => ({
    snapshot() {
      const video = videoRef.current;
      return video && video.readyState >= 1 ? {
        currentTimeMs: video.currentTime * 1000,
        durationMs: Number.isFinite(video.duration) ? video.duration * 1000 : 0,
        playing: !video.paused && !video.ended && video.readyState >= 3,
        seeking: video.seeking,
        source: video.currentSrc,
        playbackRate: video.playbackRate,
        seekRevision: seekRevision.current,
      } : null;
    },
    seek(ms) {
      intent.current++;
      const video = videoRef.current;
      if (!video) return;
      const seconds = Math.max(0, ms / 1000);
      if (!Number.isFinite(seconds)) return;
      video.currentTime = seconds;
      onTime(ms);
    },
    toggle() {
      const video = videoRef.current;
      if (!video) {
        onImportVideo?.();
        return;
      }
      if (video.paused) void video.play();
      else video.pause();
    },
    play() {
      const video = videoRef.current;
      if (!video) {
        onImportVideo?.();
        return;
      }
      void video.play();
    },
    pause() {
      clearTimeout(clickDelay.current);
      videoRef.current?.pause();
    },
    step(frames) {
      const video = videoRef.current;
      if (!video) return;
      video.pause();
      if(!file)return notify('逐帧需要本地视频路径');
      const current=intent.current;
      steps.current=steps.current.then(async()=>{
        if(current!==intent.current||video!==videoRef.current)return;
        const ms=await window.desktopAPI.stepFrame(file,video.currentTime*1000,frames);
        if(current===intent.current&&video===videoRef.current&&video.paused){
          video.currentTime=ms/1000;
          onTime(ms);
        }
      }).catch(()=>notify('当前容器无法建立帧索引，请用进度条定位'));
    },
  }));

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (playing && video.paused) void video.play();
    if (!playing && !video.paused) video.pause();
  }, [playing]);

  useEffect(() => cancelFrameLoop, []);

  if (!src) {
    return (
      <button
        className={dragging ? 'video-empty video-empty-button dragging' : 'video-empty video-empty-button'}
        type="button"
        onClick={onImportVideo}
        {...dragProps}
      >
        <div className="empty-icon">▶</div>
        <strong>将视频拖到这里</strong>
        <span>或点击选择本地文件，自动匹配同名脚本</span>
        <em>MP4　 MKV　 WebM　 MOV　 FLV　 TS</em>
      </button>
    );
  }

  if (error) {
    return (
      <div className={dragging ? 'video-empty dragging' : 'video-empty'} {...dragProps}>
        <div className="empty-icon warning">!</div>
        <strong>视频加载失败</strong>
        <span>{error}</span>
        <button className="button secondary" type="button" onClick={onImportVideo}>重新导入视频</button>
      </div>
    );
  }

  return (
    <div className={dragging ? 'video-shell dragging' : 'video-shell'} {...dragProps}>
      <video
        ref={videoRef}
        src={src}
        onSeeking={() => { seekRevision.current += 1; }}
        onSeeked={event => {
          // Paused media has no frame loop. Commit the actual decoded time too,
          // including seeks initiated by the browser rather than our transport.
          const media=event.currentTarget;
          if(media.paused && !media.seeking && media.readyState>=1) onTime(media.currentTime*1000);
        }}
        onLoadedMetadata={event => {
          event.currentTarget.playbackRate=rate;
          const durationSeconds = event.currentTarget.duration;
          const durationMs = Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds * 1000 : 0;
          onDuration(durationMs);
          onVideoSize?.(event.currentTarget.videoWidth, event.currentTarget.videoHeight);
          onTime(0);
        }}
        onPlay={() => {
          intent.current++;
          onPlayingChange(true);
          startFrameLoop();
        }}
        onPause={() => {
          onPlayingChange(false);
          onTime((videoRef.current?.currentTime ?? 0) * 1000);
          cancelFrameLoop();
        }}
        onEnded={() => {
          onPlayingChange(false);
          onEndedPlayback?.();
        }}
        onError={event => {
          const mediaError = event.currentTarget.error;
          const message = mediaError?.message || '当前内置播放器无法解码这个视频格式；FLV/TS/WMV 会在本地自动生成临时 MP4 预览，请重新用“导入视频”选择原文件。';
          setError(message);
          onPlayingChange(false);
        }}
        onClick={event => {
          const video = videoRef.current;
          if (!video||event.detail>1) return;
          const toggle=()=>{
            if(video===videoRef.current&&video.isConnected&&!video.closest('[hidden]')){
              intent.current++;if(video.paused)void video.play();else video.pause();
            }
          };
          clearTimeout(clickDelay.current);
          if(onFullscreen&&event.detail)clickDelay.current=window.setTimeout(toggle,235);
          else toggle();
        }}
        onDoubleClick={()=>{clearTimeout(clickDelay.current);onFullscreen?.();}}
        onContextMenu={event => {
          event.preventDefault();
          onVideoContextMenu?.(event.clientX, event.clientY);
        }}
        style={{ objectFit: 'contain', objectPosition: 'center center' }}
      />
      <div className="video-time">{formatTime((videoRef.current?.currentTime ?? 0) * 1000)}</div>
      <div className="drop-hint">松开鼠标导入视频</div>
    </div>
  );
});
