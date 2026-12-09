'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('lanListen',Object.freeze({
 request:payload=>ipcRenderer.invoke('reader:lan-listen',payload),
 onState:callback=>ipcRenderer.on('reader:lan-listen-state',(_event,value)=>callback(value))
}));
