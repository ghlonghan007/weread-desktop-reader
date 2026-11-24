'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('precache',Object.freeze({
 request:payload=>ipcRenderer.invoke('reader:precache',payload),
 openSettings:section=>ipcRenderer.invoke('reader:open-speech-settings',section),
 onState:callback=>{ipcRenderer.on('reader:precache-state',(_event,value)=>callback(value));}
}));
