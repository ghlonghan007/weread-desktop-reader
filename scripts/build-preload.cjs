'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const root=path.join(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,'extension',name+'.js'),'utf8');
function write(name,text){const file=path.join(root,'desktop',name),temp=file+'.'+randomUUID()+'.tmp';try{fs.writeFileSync(temp,text);fs.renameSync(temp,file);}finally{fs.rmSync(temp,{force:true});}}
write('reader-preload.cjs',`// Generated; native functions exist only in the isolated preload world.
(()=>{
const module=undefined;
const nativeIPC=typeof require==='function'?require('electron').ipcRenderer:null;
if(nativeIPC){
 let catalogSnapshot=null;
 globalThis.WeReadNativeSpeech=request=>nativeIPC.invoke('reader:speech',request);
 globalThis.WeReadNativeLayout=request=>nativeIPC.invoke('reader:layout',request);
 globalThis.WeReadPublishPanel=state=>nativeIPC.send('reader:panel-state',state);
 nativeIPC.on('reader:panel-command',(_event,command)=>{void globalThis.WeReadApplyPanel?.(command);});
 nativeIPC.on('reader:speech-settings-changed',(_event,value)=>globalThis.WeReadSpeechSettingsChanged?.(value));
 nativeIPC.on('reader:speech-settings-prepare',(_event,nonce)=>{let ready=false;try{if(typeof globalThis.WeReadPrepareSpeechSettingsChange==='function'){globalThis.WeReadPrepareSpeechSettingsChange();ready=true;}}finally{nativeIPC.send('reader:speech-settings-ready',{nonce,url:location.href,ready});}});
 nativeIPC.on('reader:catalog-request',(_event,nonce)=>{let result={status:'unavailable',chapters:[]};try{if(globalThis.WeReadAdapter&&location.origin==='https://weread.qq.com'&&location.pathname.startsWith('/web/reader/'))result=globalThis.WeReadAdapter.catalog(document);}catch{}catalogSnapshot=result.status==='ready'?{token:nonce,url:location.href,result}:null;nativeIPC.send('reader:catalog-response',{nonce,url:location.href,result});});
 nativeIPC.on('reader:chapter-check',(_event,request)=>{let ok=false;try{if(request&&catalogSnapshot&&request.token===catalogSnapshot.token&&catalogSnapshot.url===location.href&&Number.isSafeInteger(request.index))ok=Boolean(globalThis.WeReadAdapter?.chapterTarget(document,catalogSnapshot.result,request.index));}catch{}nativeIPC.send('reader:chapter-check-response',{nonce:request?.nonce,url:location.href,ok});});
 nativeIPC.on('reader:chapter-jump',async(_event,request)=>{let result={ok:false,error:'目录已变化，请重新打开目录。'};try{if(request&&catalogSnapshot&&request.token===catalogSnapshot.token&&catalogSnapshot.url===location.href&&Number.isSafeInteger(request.index)&&typeof globalThis.WeReadJumpChapter==='function')result=await globalThis.WeReadJumpChapter(catalogSnapshot.result,request.index,request.nonce);}catch{}nativeIPC.send('reader:chapter-jump-response',{nonce:request?.nonce,url:location.href,result});});
 nativeIPC.on('reader:chapter-abort',(_event,nonce)=>globalThis.WeReadAbortChapterJump?.(nonce));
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
