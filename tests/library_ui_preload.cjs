const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desktopAPI',{
  loadAppState:async()=>null,saveAppState:async()=>({ok:true}),
  learningStatus:async()=>({ok:true,examples:0,trained:false,indexed:false,directory:''}),
  learningLibrary:(action,payload)=>ipcRenderer.invoke('library-test-api',action,payload),
  learningBackupDialog:(mode,name)=>ipcRenderer.invoke('library-test-backup',mode,name),
  learningHelp:()=>ipcRenderer.invoke('library-test-help'),
  pickDirectory:()=>ipcRenderer.invoke('library-test-folder'),
  onPreviewState:()=>()=>{},onPreviewControl:()=>()=>{},sendPreviewState:()=>{},
});
