import {contextBridge,ipcRenderer,webUtils} from 'electron';
contextBridge.exposeInMainWorld('desktopAPI',{
  getPathForFile:(f:File)=>webUtils.getPathForFile(f),
  sendPreviewControl:(control:unknown)=>ipcRenderer.send('preview-control',control),
  onPreviewState:(callback:(state:unknown)=>void)=>{
    const fn=(_:unknown,state:unknown)=>callback(state);
    ipcRenderer.on('preview-state',fn);
    return ()=>ipcRenderer.removeListener('preview-state',fn);
  }
});
