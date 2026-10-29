'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('reader',Object.freeze({
 openBook:url=>ipcRenderer.invoke('reader:open-book',url),
 navigate:command=>ipcRenderer.invoke('reader:navigate',command),
 onStatus:callback=>{ipcRenderer.on('reader:status',(_event,text)=>{if(typeof text==='string')callback(text);});}
}));
