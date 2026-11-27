'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('speechSettings',Object.freeze({openPrecache:()=>ipcRenderer.invoke('reader:open-precache'),request:request=>ipcRenderer.invoke('reader:speech-settings',request),onTab:callback=>ipcRenderer.on('reader:settings-tab',(_event,value)=>callback(value)),onMobileAutoStatus:callback=>ipcRenderer.on('reader:mobile-auto-status',(_event,value)=>callback(value)),onLayoutFallback:callback=>ipcRenderer.on('reader:layout-fallback',(_event,value)=>callback(value))}));
