'use strict';
const path=require('node:path');const {pathToFileURL}=require('node:url');const {panelCommand,panelState}=require('./ui-state.cjs');const {isBookURL}=require('./policy.cjs');
function installReaderUI({ipcMain,win,view,getContext,onPanel=()=>{},onRate=()=>{},onOption=()=>{},onStart=async()=>{}}){
 const shellURL=pathToFileURL(path.join(__dirname,'shell.html')).href;let current=null,disposed=false;
 const trustedShell=event=>!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===shellURL;
 const trustedReader=(event,payload)=>!view.webContents.isDestroyed()&&event.sender===view.webContents&&event.senderFrame===view.webContents.mainFrame&&isBookURL(event.senderFrame.url)&&payload?.url===event.senderFrame.url;
 function send(command){const context=getContext();if(context.mode!=='reader'||context.loading||view.webContents.isDestroyed()||!isBookURL(view.webContents.getURL()))throw new Error('请等待当前书页加载完成后再操作。');view.webContents.send('reader:panel-command',panelCommand(command));}
 function clear(){current=null;if(!win.isDestroyed())win.webContents.send('reader:panel-state',null);onPanel(null);}
 function receive(event,payload){const context=getContext();if(context.mode!=='reader'||context.loading||!trustedReader(event,payload))return;try{current=panelState(payload);if(!win.isDestroyed())win.webContents.send('reader:panel-state',current);onPanel(current);}catch{}}
 ipcMain.on('reader:panel-state',receive);
 ipcMain.handle('reader:ui-context',event=>trustedShell(event)?{ok:true,...getContext(),panel:current}:{ok:false,error:'界面请求无效。'});
 async function command(request){const command=panelCommand(request);const context=getContext();if(context.mode!=='reader'||context.loading)throw new Error('请先打开书页。');if(['start','start-cached'].includes(command.action))await onStart();if(command.action==='rate')await onRate(command.value);if(['auto','prebuffer'].includes(command.action))await onOption(command.action,command.value);send(command);}
 ipcMain.handle('reader:panel-command',async(event,request)=>{if(!trustedShell(event))return {ok:false,error:'控制请求无效。'};try{await command(request);return {ok:true};}catch(error){return {ok:false,error:error.message};}});
 return {current:()=>current,send,command,clear,dispose(){if(disposed)return;disposed=true;ipcMain.removeListener('reader:panel-state',receive);for(const name of ['reader:ui-context','reader:panel-command'])ipcMain.removeHandler(name);current=null;}};
}
module.exports={installReaderUI};
