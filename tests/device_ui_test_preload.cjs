const { contextBridge, ipcRenderer } = require('electron');
const subscribe = (channel, callback) => {
  const listener = (_event, value) => callback(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};
contextBridge.exposeInMainWorld('desktopAPI', {
  stepFrame: (...args)=>ipcRenderer.invoke('test-step',...args),
  deviceOpen: (mode) => ipcRenderer.invoke('device-open', mode),
  deviceClose: (token) => ipcRenderer.invoke('device-close',token),
  deviceSend: (token,msg) => ipcRenderer.send('device-send',token,msg),
  onDeviceEvent: (callback) => {
    const fn=(_,value)=>callback(value);
    ipcRenderer.on('device-event',fn);
    return ()=>ipcRenderer.removeListener('device-event',fn);
  },
  loadAppState: async () => null,
  saveAppState: async () => ({ ok: true }),
  learningStatus: async () => ({ ok: true, examples: 0, trained: false, indexed: false, directory: '' }),
  learningLibrary: async () => ({ok:true,datasets:['default'],datasetName:'default',revision:0,examples:[],total:0,counts:{train:0,validation:0},tasks:[],stale:false,directory:'synthetic',database:'synthetic'}),
  getVideoFileInfo: value => ipcRenderer.invoke('test-video-info', value),
  loadSiblingScripts: () => ipcRenderer.invoke('test-scripts'),
  listSiblingVideos: async () => [],
  getPathForFile: file => file.name,
  openVideoPreview: value => ipcRenderer.invoke('test-open-preview', value),
  sendPreviewState: state => ipcRenderer.send('test-master-state', state),
  sendPreviewControl: control => ipcRenderer.send('test-preview-control', control),
  onPreviewState: callback => subscribe('test-state', callback),
  onPreviewControl: callback => subscribe('test-control', callback),
});
