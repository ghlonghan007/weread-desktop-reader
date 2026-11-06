'use strict';
const path=require('node:path'),{pathToFileURL}=require('node:url'),{readerZoom}=require('./ui-state.cjs');
function installReaderZoom({ipcMain,win,view,library,getContext,beforeZoom=()=>{},afterZoom=()=>{}}){
 const shellURL=pathToFileURL(path.join(__dirname,'shell.html')).href;let disposed=false,tail=Promise.resolve();
 const trusted=event=>!disposed&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===shellURL;
 async function apply(action){const context=getContext();if(disposed||win.isDestroyed()||view.webContents.isDestroyed()||context.mode!=='reader'||context.loading||context.locked)throw new Error('请先打开书页，再调整正文缩放。');const value=readerZoom(library.zoom,action);beforeZoom();await library.setZoom(value);if(disposed||win.isDestroyed()||view.webContents.isDestroyed())throw new Error('阅读窗口已关闭。');if(getContext().mode==='reader'){view.webContents.setZoomMode('isolated');view.webContents.setZoomFactor(value);}afterZoom(value);return {ok:true,zoom:value};}
 function set(action){const job=tail.then(()=>apply(action));tail=job.catch(()=>{});return job;}
 ipcMain.handle('reader:set-zoom',async(event,action)=>{if(!trusted(event))return {ok:false,error:'缩放请求无效。'};try{return await set(action);}catch(error){return {ok:false,error:error.message};}});
 return {set,dispose(){disposed=true;ipcMain.removeHandler('reader:set-zoom');}};
}
module.exports={installReaderZoom};
