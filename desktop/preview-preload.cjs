'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('readerPreview',Object.freeze({onText:callback=>ipcRenderer.on('reader:preview-text',(_event,value)=>callback(value)),confirm:()=>ipcRenderer.invoke('reader:confirm-preview')}));
