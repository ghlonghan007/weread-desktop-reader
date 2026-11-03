'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const root=path.join(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,'extension',name+'.js'),'utf8');
function write(name,text){const file=path.join(root,'desktop',name),temp=file+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,text);fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}}
write('reader-preload.cjs',`// Generated; native functions exist only in the isolated preload world.
(()=>{
const module=undefined;
const nativeIPC=typeof require==='function'?require('electron').ipcRenderer:null;
if(nativeIPC){
 globalThis.WeReadNativeSpeech=request=>nativeIPC.invoke('reader:speech',request);
 globalThis.WeReadNativeLayout=request=>nativeIPC.invoke('reader:layout',request);
 globalThis.WeReadPublishPanel=state=>nativeIPC.send('reader:panel-state',state);
 nativeIPC.on('reader:panel-command',(_event,command)=>{void globalThis.WeReadApplyPanel?.(command);});
 nativeIPC.on('reader:speech-settings-changed',()=>globalThis.WeReadSpeechSettingsChanged?.());
 nativeIPC.on('reader:speech-stopped',()=>globalThis.WeReadSpeechStopped?.());
 globalThis.WeReadNativeOCR=async request=>{
  const captured=()=>{const panel=document.getElementById('weread-narration-probe');if(panel)panel.style.visibility='';};
  nativeIPC.once('reader:ocr-captured',captured);
  try{return await nativeIPC.invoke('reader:ocr',request);}finally{nativeIPC.removeListener('reader:ocr-captured',captured);captured();}
 };
}
if(location.origin!=='https://weread.qq.com')return;
function install(){
 if(!location.pathname.startsWith('/web/reader/')||!document.body||document.getElementById('weread-narration-probe'))return;
${['core','adapter','ocr-layout','probe'].map(read).join('\n')}
}
window.addEventListener('DOMContentLoaded',()=>{install();new MutationObserver(install).observe(document.body,{childList:true,subtree:true});});
})();\n`);
write('prefetch-preload.cjs',`// Generated isolated background reader; no page bridge.\n(()=>{const module=undefined;const nativeIPC=require('electron').ipcRenderer;\n${read('adapter')}\n${read('prefetch')}\n})();\n`);
