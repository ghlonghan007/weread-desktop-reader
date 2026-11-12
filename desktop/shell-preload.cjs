'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('reader',Object.freeze({
 setZoom:value=>ipcRenderer.invoke('reader:set-zoom',value),
 openBook:url=>ipcRenderer.invoke('reader:open-book',url),
 navigate:command=>ipcRenderer.invoke('reader:navigate',command),
 openSpeechSettings:section=>ipcRenderer.invoke('reader:open-speech-settings',section),
 openPrecache:()=>ipcRenderer.invoke('reader:open-precache'),
 precache:payload=>ipcRenderer.invoke('reader:precache',payload),
 onPrecache:callback=>{ipcRenderer.on('reader:precache-state',(_event,value)=>callback(value));},
 openPreview:()=>ipcRenderer.invoke('reader:open-preview'),
 getContext:()=>ipcRenderer.invoke('reader:ui-context'),
 panelCommand:command=>ipcRenderer.invoke('reader:panel-command',command),
 onContext:callback=>{ipcRenderer.on('reader:ui-context',(_event,value)=>callback(value));},
 onCache:callback=>{ipcRenderer.on('reader:cache-state',(_event,value)=>callback(value));},
 onPanel:callback=>{ipcRenderer.on('reader:panel-state',(_event,value)=>callback(value));},
 onAudio:callback=>{ipcRenderer.on('reader:audio',(_event,command)=>callback(command));},
 onLyrics:callback=>{ipcRenderer.on('reader:lyrics',(_event,value)=>callback(value));},
 onTimeline:callback=>{ipcRenderer.on('reader:timeline',(_event,value)=>callback(value));},
 seekAudio:request=>ipcRenderer.invoke('reader:seek-audio',request),
 audioProgress:result=>ipcRenderer.send('reader:audio-progress',result),
 audioComplete:result=>ipcRenderer.send('reader:audio-complete',result),
 onStatus:callback=>{ipcRenderer.on('reader:status',(_event,text)=>{if(typeof text==='string')callback(text);});}
}));
