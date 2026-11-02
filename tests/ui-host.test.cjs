'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');const {pathToFileURL}=require('node:url');const path=require('node:path');
function setup(){
 const {installReaderUI}=require('../desktop/ui-host.cjs');const ipc=new EventEmitter();ipc.handlers=new Map();ipc.handle=(k,fn)=>ipc.handlers.set(k,fn);ipc.removeHandler=k=>ipc.handlers.delete(k);
 const sent=[];const make=url=>({mainFrame:{url},getURL:()=>url,isDestroyed:()=>false,send:(channel,value)=>sent.push({channel,value})});
 const win={webContents:make(pathToFileURL(path.resolve('desktop/shell.html')).href),isDestroyed:()=>false};const view={webContents:make('https://weread.qq.com/web/reader/test')};
 const context={mode:'reader',loading:false};const host=installReaderUI({ipcMain:ipc,win,view,getContext:()=>context,onRate(){}});const event=wc=>({sender:wc,senderFrame:wc.mainFrame});return {ipc,win,view,host,event,sent,context};
}
test('只有可信本地主框架可控制朗读，网页和子帧不能发送控制命令',async()=>{
 const h=setup();try{const command=h.ipc.handlers.get('reader:panel-command');
 assert.equal((await command(h.event(h.view.webContents),{action:'start'})).ok,false);
 assert.equal((await command({sender:h.win.webContents,senderFrame:{url:h.win.webContents.mainFrame.url}},{action:'start'})).ok,false);
 assert.equal((await command(h.event(h.win.webContents),{action:'inspect'})).ok,true);
 assert.equal(h.sent.at(-1).channel,'reader:panel-command');assert.equal((await command(h.event(h.win.webContents),{action:'eval'})).ok,false);
 }finally{h.host.dispose();}
});
test('正文状态只接受当前阅读主框架，不转发凭据，清理后不留下权限',()=>{
 const h=setup();const payload={url:h.view.webContents.getURL(),ready:true,text:'自编测试正文。',apiKey:'secret-not-ui'};
 h.ipc.emit('reader:panel-state',h.event(h.win.webContents),payload);assert.equal(h.host.current(),null);
 h.ipc.emit('reader:panel-state',h.event(h.view.webContents),payload);assert.equal(h.host.current().text,'自编测试正文。');assert.equal(JSON.stringify(h.sent).includes('secret-not-ui'),false);
 h.host.clear();assert.equal(h.host.current(),null);h.host.dispose();assert.equal(h.ipc.handlers.size,0);assert.equal(h.ipc.listenerCount('reader:panel-state'),0);
});

test('加载中和返回书架后拒绝旧正文状态及旧页控制',async()=>{
 const h=setup();try{const p={url:h.view.webContents.getURL(),ready:true,text:'旧正文。'};h.context.loading=true;h.ipc.emit('reader:panel-state',h.event(h.view.webContents),p);assert.equal(h.host.current(),null);
 assert.equal((await h.ipc.handlers.get('reader:panel-command')(h.event(h.win.webContents),{action:'start'})).ok,false);h.context.loading=false;h.context.mode='home';h.ipc.emit('reader:panel-state',h.event(h.view.webContents),p);assert.equal(h.host.current(),null);
 }finally{h.host.dispose();}
});
