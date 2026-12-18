import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('desktopAPI', {
  deviceOpen: (mode: string) => ipcRenderer.invoke('device-open', mode),
  deviceClose: (token: number) => ipcRenderer.invoke('device-close',token),
  deviceSend: (token:number,msg:unknown) => ipcRenderer.send('device-send',token,msg),
  onDeviceEvent: (callback:(event:unknown)=>void) => {
    const fn=(_:unknown,value:unknown)=>callback(value);
    ipcRenderer.on('device-event',fn);
    return ()=>ipcRenderer.removeListener('device-event',fn);
  },
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  analyzeVideo: (path: string, durationMs: number) =>
    ipcRenderer.invoke('analyze-video', { path, durationMs }),
  analyzePerception: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('analyze-perception', payload),
  generateFromPerception: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('generate-from-perception', payload),
  generateHybrid: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('generate-hybrid', payload),
  learningDatasetAdd: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('learning-dataset-add', payload),
  learningDatasetScan: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('learning-dataset-scan', payload),
  learningTrain: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('learning-train', payload),
  learningStatus: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('learning-status', payload),
  learningLibrary: (action: string, payload: Record<string, unknown>) => ipcRenderer.invoke('learning-library', action, payload),
  learningBackupDialog: (mode: string, datasetName: string) => ipcRenderer.invoke('learning-backup-dialog', mode, datasetName),
  learningHelp: () => ipcRenderer.invoke('learning-help'),
  learningExport: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('learning-export', payload),
  learningImport: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('learning-import', payload),
  pickDirectory: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('pick-directory', payload),
  loadPerceptionFile: (path: string, videoPath:string) =>
    ipcRenderer.invoke('load-perception-file', path, videoPath),
  savePerceptionFile: (perception: unknown) =>
    ipcRenderer.invoke('save-perception-file', perception),
  backendHealth: () => ipcRenderer.invoke('backend-health'),
  loadAppState: () => ipcRenderer.invoke('load-app-state'),
  saveAppState: (state: unknown) => ipcRenderer.invoke('save-app-state', state),
  pathToFileUrl: (path: string) => ipcRenderer.invoke('path-to-file-url', path),
  stepFrame:(path:string,ms:number,step:number)=>ipcRenderer.invoke('step-frame',path,ms,step),
  media:(p:Record<string,unknown>)=>ipcRenderer.invoke('media-shelf',p),
  scriptRating:(p:Record<string,unknown>)=>ipcRenderer.invoke('script-rating',p),
  styleLibrary:(p:Record<string,unknown>)=>ipcRenderer.invoke('style-library',p),
  studioTask:(p:Record<string,unknown>)=>ipcRenderer.invoke('studio-task',p),
  cacheStats:()=>ipcRenderer.invoke('studio-cache'),
  cancelTask:()=>ipcRenderer.invoke('studio-cancel'),
  onProgress:(callback:(data:unknown)=>void)=>{
    const fn=(_:unknown,data:unknown)=>callback(data);
    ipcRenderer.on('studio-progress',fn);
    return ()=>{ipcRenderer.removeListener('studio-progress',fn);};
  },
  getVideoFileInfo: (path: string) => ipcRenderer.invoke('get-video-file-info', path),
  loadSiblingScripts: (path: string) => ipcRenderer.invoke('load-sibling-scripts', path),
  listSiblingVideos: (path: string) => ipcRenderer.invoke('list-sibling-videos', path),
  openVideoPreview: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('open-video-preview', payload),
  sendPreviewState: (payload: Record<string, unknown>) =>
    ipcRenderer.send('preview-state', payload),
  sendPreviewControl: (payload: Record<string, unknown>) =>
    ipcRenderer.send('preview-control', payload),
  onPreviewState: (callback: (payload: Record<string, unknown>) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: Record<string, unknown>) => callback(payload);
    ipcRenderer.on('preview-state', listener);
    return () => ipcRenderer.removeListener('preview-state', listener);
  },
  onPreviewControl: (callback: (payload: Record<string, unknown>) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: Record<string, unknown>) => callback(payload);
    ipcRenderer.on('preview-control', listener);
    return () => ipcRenderer.removeListener('preview-control', listener);
  },
  exportScripts: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('export-scripts', payload),
  batchGenerateScripts: (payload: Record<string, unknown>) =>
    ipcRenderer.invoke('batch-generate-scripts', payload)
});
