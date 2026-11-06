'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),{pathToFileURL}=require('node:url');
function setup(){const {installReaderZoom}=require('../desktop/reader-zoom.cjs'),handlers=new Map(),calls=[],win={isDestroyed:()=>false,webContents:{mainFrame:{url:pathToFileURL(path.resolve('desktop/shell.html')).href}}},view={webContents:{isDestroyed:()=>false,setZoomMode:x=>calls.push(['mode',x]),setZoomFactor:x=>calls.push(['factor',x])}},context={mode:'reader',loading:false},library={zoom:1,async setZoom(value){this.zoom=value;calls.push(['saved',value]);}};const host=installReaderZoom({ipcMain:{handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)},win,view,library,getContext:()=>context,beforeZoom:()=>calls.push(['invalidate']),afterZoom:()=>calls.push(['publish'])});const event={sender:win.webContents,senderFrame:win.webContents.mainFrame};return {handlers,host,event,context,library,calls,view};}
test('缩放仅接受本地主框架，先使旧作业失效再改变正文，随后发布比例',async()=>{
 const h=setup(),request=h.handlers.get('reader:set-zoom');assert.equal((await request({sender:h.view.webContents,senderFrame:{}},'out')).ok,false);assert.equal(h.calls.length,0);
 const result=await request(h.event,'out');assert.equal(result.ok,true);assert.equal(h.library.zoom,.9);assert.deepEqual(h.calls.map(c=>c[0]),['invalidate','saved','mode','factor','publish']);assert.deepEqual(h.calls.find(c=>c[0]==='mode'),['mode','isolated']);h.host.dispose();assert.equal(h.handlers.size,0);
});
test('非法比例与非阅读状态不写偏好；快速缩放按顺序执行',async()=>{
 const h=setup(),request=h.handlers.get('reader:set-zoom');assert.equal((await request(h.event,0)).ok,false);h.context.mode='home';assert.equal((await request(h.event,.8)).ok,false);assert.equal(h.calls.length,0);h.context.mode='reader';await Promise.all([request(h.event,'out'),request(h.event,'out')]);assert.equal(h.library.zoom,.8);h.host.dispose();
});
test('页面锁定期间禁止缩放且不取消现有朗读缓存',async()=>{const h=setup();h.context.locked=true;assert.equal((await h.handlers.get('reader:set-zoom')(h.event,'out')).ok,false);assert.equal(h.calls.length,0);h.host.dispose();});
