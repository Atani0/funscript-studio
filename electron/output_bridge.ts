import { BrowserWindow,dialog,ipcMain,utilityProcess,type UtilityProcess,type IpcMainInvokeEvent } from 'electron';
import path from 'node:path';

async function selectSerial(owner:BrowserWindow):Promise<string|undefined> {
  const {autoDetect}=await import('@serialport/bindings-cpp');
  const ports=await autoDetect().list();
  if(!ports.length)throw new Error('未发现可用串口，请检查连接');
  const result=await dialog.showMessageBox(owner,{type:'question',title:'选择 USB 串口',
    message:'请先断开其他控制程序，仅选择本机已确认的设备。',buttons:[...ports.map(p=>p.path+' · '+(p.manufacturer||'USB 串口')),'取消'],
    defaultId:ports.length,cancelId:ports.length,noLink:true});
  return ports[result.response]?.path;
}

/** The UI cannot choose an executable or pass a COM path. The main process owns the sole child. */
export function registerOutput(getWindow:()=>BrowserWindow|null, select=selectSerial,
  host=path.join(__dirname,'engine/electron/engine/host.js')) {
  let child:UtilityProcess|undefined,starting=false,closing=false,serial=0;
  let log:unknown;
  let stopped:Promise<void>=Promise.resolve();
  const isMain=(event:Electron.IpcMainEvent|IpcMainInvokeEvent)=>{
    const win=getWindow();
    return !!win&&!win.isDestroyed()&&win.webContents===event.sender&&event.senderFrame===event.sender.mainFrame;
  };
  const end=async()=>{
    const p=child;if(!p)return;
    if(!closing){
      closing=true;
      try{p.postMessage({type:'stop'});}catch{/* process exiting */}
      const timer=setTimeout(()=>{if(child===p)p.kill();},2300);
      void stopped.then(()=>clearTimeout(timer));
    }
    await stopped;
  };
  ipcMain.handle('device-open',async(event,mode:string)=>{
    if(!isMain(event)||!['serial','simulation'].includes(mode))throw new Error('设备请求被拒绝');
    if(child||starting)throw new Error('输出会话尚未结束');
    starting=true;
    const token=++serial;
    const win=getWindow()!;
    try{
      const file=mode==='serial'?await select(win):undefined;
      if(mode==='serial'&&!file)return null;
      if(!isMain(event)||token!==serial)return null;
      const p=utilityProcess.fork(host,[],{serviceName:'Studio • 本地输出'});
      child=p;closing=false;log=undefined;
      const notify=(type:string,data?:unknown)=>{
        if(!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send('device-event',{type,token,data});
      };
      let done!:()=>void;
      stopped=new Promise<void>(r=>{done=r;});
      await new Promise<void>((resolve,reject)=>{
        let ready=false,fault=false;
        const timer=setTimeout(()=>{reject(new Error('启动输出服务超时'));void end();},9000);
        p.once('spawn',()=>{if(!closing)p.postMessage({type:'start',path:file});});
        p.on('message',m=>{
          if(child!==p)return;
          if(m.type==='ready'){clearTimeout(timer);ready=true;resolve();return;}
          if(m.type==='closed'){log=m.data;return;}
          if(m.type==='fault'){fault=true;if(!ready)reject(new Error(m.data));}
          if(!closing)notify(m.type,m.data);
        });
        p.once('exit',code=>{
          clearTimeout(timer);
          if(child===p){child=undefined;closing=false;}
          if(!ready)reject(new Error('设备服务启动失败：'+code));
          notify('exit',{code,fault});done();
        });
      });
      if(!isMain(event)||token!==serial){await end();return null;}
      return {token,port:file||''};
    }finally{starting=false;}
  });
  ipcMain.handle('device-close',async(event,token:number)=>{
    if(!isMain(event)||serial!==token)return null;
    await end();return log;
  });
  ipcMain.on('device-send',(event,token:number,message:{type:string})=>{
    if(isMain(event)&&child&&token===serial&&!closing &&
        ['clock','configure','suspend','log','test'].includes(message?.type))child.postMessage(message);
  });
  return ()=>{serial++;return end();};
}
