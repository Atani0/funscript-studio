const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopAPI', {
  sendPreviewControl: value => ipcRenderer.send('test-control', value),
  onPreviewState: callback => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on('test-state', handler);
    return () => ipcRenderer.removeListener('test-state', handler);
  },
  getPathForFile: file => file.name,
});
