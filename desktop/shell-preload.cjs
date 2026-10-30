'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('reader',Object.freeze({
 openBook:url=>ipcRenderer.invoke('reader:open-book',url),
 navigate:command=>ipcRenderer.invoke('reader:navigate',command),
 openSpeechSettings:()=>ipcRenderer.invoke('reader:open-speech-settings'),
 onAudio:callback=>{ipcRenderer.on('reader:audio',(_event,command)=>callback(command));},
 audioComplete:result=>ipcRenderer.send('reader:audio-complete',result),
 onStatus:callback=>{ipcRenderer.on('reader:status',(_event,text)=>{if(typeof text==='string')callback(text);});}
}));
