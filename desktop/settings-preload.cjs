'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('speechSettings',Object.freeze({request:request=>ipcRenderer.invoke('reader:speech-settings',request),onTab:callback=>ipcRenderer.on('reader:settings-tab',(_event,value)=>callback(value))}));
