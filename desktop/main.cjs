'use strict';
const {app,BrowserWindow,WebContentsView,session,ipcMain,Menu}=require('electron');
const path=require('node:path');const {pathToFileURL}=require('node:url');
const {allowedURL,isBookURL}=require('./policy.cjs');
const {cropRect,recognizePNG}=require('./ocr-service.cjs');
const {createHash}=require('node:crypto');
const {installSpeechHost}=require('./speech-host.cjs');
const {ListeningView}=require('./listening-view.cjs');
const {ReaderLock}=require('./reader-lock.cjs');
const {installReaderZoom}=require('./reader-zoom.cjs');
const {readerBounds,ReaderLibrary,bookMetadata}=require('./ui-state.cjs');const {installReaderUI}=require('./ui-host.cjs');
const smoke=process.argv.includes('--smoke-test');
if(smoke)app.setPath('userData',path.join(process.cwd(),'work/smoke-profile'));
else if(!app.isPackaged&&process.env.WEREAD_DEV_PROFILE)app.setPath('userData',path.resolve(process.env.WEREAD_DEV_PROFILE));
else app.setPath('userData',path.join(app.getPath('appData'),'WereadReaderPreview'));
app.setName('微信读书朗读器 · 验证版');
const shellPath=path.join(__dirname,'shell.html'),shellURL=pathToFileURL(shellPath).href;
const library=new ReaderLibrary(path.join(app.getPath('userData'),'reader-ui.json'));
let listeningView,win,view,speechHost,uiHost,zoomHost,pageLock,previewWindow,previewSnapshot,ocrBusy=false,mode='home',loading=false,bookTitle='',layout=()=>{},rateAppliedURL='';
function trusted(event){return win&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===shellURL;}
function status(text){if(win&&!win.isDestroyed())win.webContents.send('reader:status',text);}
function context(){const wc=view?.webContents;return {...library.public(),locked:pageLock?.locked===true,listening:listeningView?.active===true,mode,loading,bookTitle,url:wc&&!wc.isDestroyed()?wc.getURL():'',canBack:Boolean(wc?.navigationHistory.canGoBack()),canForward:Boolean(wc?.navigationHistory.canGoForward())};}
function broadcast(){if(listeningView)listeningView.update({mode,locked:pageLock?.locked===true,cloud:uiHost?.current()?.cloud});if(win&&!win.isDestroyed())win.webContents.send('reader:ui-context',context());}
function closePreview(){previewSnapshot=null;if(previewWindow&&!previewWindow.isDestroyed())previewWindow.close();}
function showHome(){if(pageLock?.locked){status('书页已锁定，请先停止朗读。');return false;}speechHost?.stop();closePreview();uiHost?.clear();mode='home';loading=false;layout();broadcast();status('就绪 · 本机最近打开的书，登录请打开官方书架。');return true;}
async function changeRate(rate,send=true){await library.setRate(rate);broadcast();if(send&&mode==='reader'&&!loading&&isBookURL(view?.webContents.getURL()))uiHost?.send({action:'rate',value:rate});}
async function rememberBook(){const wc=view?.webContents;if(!wc||wc.isDestroyed()||!isBookURL(wc.getURL()))return;const metadata=bookMetadata(wc.getTitle());if(!metadata)return;bookTitle=metadata.title;try{await library.remember({url:wc.getURL(),...metadata});broadcast();}catch{status('本机书籍记录未保存，可继续在当前书页阅读。');}}
async function load(url){
 if(pageLock?.locked){status('书页已锁定，请先停止朗读。');return false;}
 if(isBookURL(url)){await library.setZoom(.5);view.webContents.setZoomFactor(.5);}
 speechHost?.stop();closePreview();uiHost?.clear();mode=isBookURL(url)?'reader':'official';loading=true;bookTitle='';layout();broadcast();
 status('正在打开官方页面…');
 try{await view.webContents.loadURL(url);status(isBookURL(url)?'书页已打开 · 点击“朗读本页”，自动识别、整理并播放。':'请在官方页面登录或打开书籍。');return true;}
 catch{status('官方页面加载失败。请检查网络后点击刷新。');return false;}
 finally{loading=false;broadcast();if(isBookURL(view.webContents.getURL()))try{uiHost?.send({action:'snapshot'});}catch{}}
}
ipcMain.handle('reader:ocr',async(event,request)=>{
 if(process.platform!=='darwin')return {ok:false,error:'本机 OCR 暂只支持 Mac 版。'};
 if(ocrBusy)return {ok:false,error:'正在识别，请稍候重试。'};
 const contents=view?.webContents;
 if(!contents||contents.isDestroyed()||event.sender!==contents||event.senderFrame!==contents.mainFrame||!isBookURL(event.senderFrame.url)||request?.url!==event.senderFrame.url)return {ok:false,error:'当前页面不支持识别。'};
 const url=event.senderFrame.url;
 try{
  const rect=cropRect(request.rect,view.getBounds(),contents.getZoomFactor());ocrBusy=true;
  const image=await contents.capturePage(rect,{stayHidden:true,stayAwake:true});
  if(!contents.isDestroyed())contents.send('reader:ocr-captured');
  if(contents.isDestroyed()||contents.getURL()!==url)return {ok:false,error:'页面已变化，请重新检查。'};
  const png=image.toPNG(),hash=createHash('sha256').update(png).digest('hex');
  if(request.verify===true)return {ok:true,hash};
  const binary=app.isPackaged?path.join(process.resourcesPath,'weread-ocr'):path.join(__dirname,'../work/native/weread-ocr');
  const lines=await recognizePNG(binary,png);
  if(contents.isDestroyed()||contents.getURL()!==url)return {ok:false,error:'页面已变化，请重新检查。'};
  return {ok:true,lines,hash};
 }catch{return {ok:false,error:'本机识别未完成，请刷新书页后重试。'};}
 finally{ocrBusy=false;}
});
ipcMain.handle('reader:open-book',async(event,url)=>{
 if(!trusted(event)||!isBookURL(url))return {ok:false,error:'请输入有效的微信读书书页 HTTPS 链接。'};
 return {ok:await load(url)};
});
ipcMain.handle('reader:navigate',async(event,command)=>{
 if(!trusted(event))return false;if(pageLock?.locked){status('书页已锁定，请先停止朗读。');return false;}
 const history=view.webContents.navigationHistory;
 if(command==='home')return showHome();
 if(command==='official')return load('https://weread.qq.com/');
 if(command==='back'&&history.canGoBack())history.goBack();
 else if(command==='back')return showHome();
 else if(command==='forward'&&history.canGoForward())history.goForward();
 else if(command==='reload')view.webContents.reload();
 return true;
});
ipcMain.handle('reader:open-preview',async event=>{
 if(!trusted(event))return {ok:false,error:'预览请求无效。'};const current=uiHost?.current();
 if(!current?.ready||!current.text)return {ok:false,error:'请先朗读或整理当前页正文。'};
 if(previewWindow&&!previewWindow.isDestroyed()){previewWindow.show();previewWindow.focus();return {ok:true};}
 previewSnapshot={url:current.url,text:current.text};
 previewWindow=new BrowserWindow({parent:win,width:680,height:620,minWidth:500,minHeight:420,title:'本页文字预览',backgroundColor:'#100E0C',...(process.platform==='darwin'?{titleBarStyle:'hiddenInset'}:{}),webPreferences:{preload:path.join(__dirname,'preview-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}});
 const owned=previewWindow;owned.webContents.on('will-navigate',event=>event.preventDefault());owned.webContents.setWindowOpenHandler(()=>({action:'deny'}));owned.on('closed',()=>{if(previewWindow===owned){previewWindow=null;previewSnapshot=null;}});
 await owned.loadFile(path.join(__dirname,'preview.html'));if(previewSnapshot&&!owned.isDestroyed())owned.webContents.send('reader:preview-text',{text:previewSnapshot.text});return {ok:true};
});
async function createWindow(){
 const ses=session.fromPartition(smoke?'reader-smoke':'persist:weread-reader');
 ses.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 ses.setPermissionCheckHandler(()=>false);
 ses.on('will-download',event=>event.preventDefault());
 win=new BrowserWindow({width:1240,height:860,minWidth:980,minHeight:650,title:'微信读书朗读器',backgroundColor:'#100E0C',...(process.platform==='darwin'?{titleBarStyle:'hiddenInset'}:{}),
  webPreferences:{preload:path.join(__dirname,'shell-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,autoplayPolicy:'no-user-gesture-required'}});
 view=new WebContentsView({webPreferences:{session:ses,preload:path.join(__dirname,'reader-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false}});
 view.webContents.setZoomMode('isolated');view.webContents.setZoomFactor(library.zoom);
 listeningView=new ListeningView({view});
 pageLock=new ReaderLock({contents:view.webContents,library,onChange:()=>broadcast()});const ownedLock=pageLock;
 win.contentView.addChildView(view);
 function resize(){const [width,height]=win.getContentSize();view.setBounds(readerBounds({width,height},mode));listeningView.update({mode,locked:pageLock?.locked===true,cloud:uiHost?.current()?.cloud});}
 layout=resize;
 resize();win.on('resize',()=>{speechHost?.stop();uiHost?.clear();resize();broadcast();});
 for(const event of ['will-navigate','will-redirect'])view.webContents.on(event,(e,url)=>{if(!allowedURL(url)){e.preventDefault();status('已停止离开微信读书的导航。');}});
 view.webContents.setWindowOpenHandler(({url})=>{if(allowedURL(url))void load(url);else status('该链接不在当前支持的官方站点范围内。');return {action:'deny'};});
 view.webContents.on('will-attach-webview',event=>event.preventDefault());
 view.webContents.on('render-process-gone',()=>{speechHost?.stop();pageLock.set(false);uiHost?.clear();status('阅读页面已停止，请刷新重试。');});
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const ownedView=view;
 uiHost=installReaderUI({ipcMain,win,view,getContext:context,onRate:rate=>changeRate(rate,false),onOption:async(option,value)=>{await library.setOption(option,value);broadcast();},onStart:async()=>{if(library.auto!==true)await library.setOption('auto',true);if(library.prebuffer!==false)await library.setOption('prebuffer',false);await pageLock.prepare();},onPanel:state=>{pageLock.update(state);broadcast();if(!state)rateAppliedURL='';if(previewSnapshot&&(!state?.ready||state.url!==previewSnapshot.url||state.text!==previewSnapshot.text))closePreview();if(state&&rateAppliedURL!==state.url){rateAppliedURL=state.url;uiHost.send({action:'rate',value:library.rate});}}});const ownedUI=uiHost;
 speechHost=installSpeechHost({app,win,view,readerSession:ses,status,getRate:()=>library.rate,setRate:changeRate,getPlaybackOptions:()=>({auto:library.auto,prebuffer:library.prebuffer}),onOpenCachedBook:async url=>{await load(url);}});const ownedSpeech=speechHost;
 zoomHost=installReaderZoom({ipcMain,win,view,library,getContext:context,beforeZoom:()=>{speechHost?.stop();closePreview();uiHost?.clear();uiHost?.send({action:'invalidate'});},afterZoom:value=>{broadcast();status(`正文缩放 ${Math.round(value*100)}% · 点击朗读重新识别当前页。`);}});const ownedZoom=zoomHost;
 view.webContents.on('did-navigate',(_event,url)=>{mode=isBookURL(url)?'reader':'official';uiHost.clear();layout();broadcast();});
 view.webContents.on('did-navigate-in-page',(_event,url,isMain)=>{if(isMain){mode=isBookURL(url)?'reader':'official';layout();broadcast();void rememberBook();}});
 view.webContents.on('did-finish-load',()=>{loading=false;mode=isBookURL(view.webContents.getURL())?'reader':'official';view.webContents.setZoomFactor(mode==='reader'?library.zoom:1);layout();broadcast();void rememberBook();});
 view.webContents.on('page-title-updated',()=>void rememberBook());
 win.on('closed',()=>{closePreview();ownedUI.dispose();ownedSpeech.dispose();ownedZoom.dispose();ownedLock.dispose();if(!ownedView.webContents.isDestroyed())ownedView.webContents.close();win=null;view=null;speechHost=null;uiHost=null;zoomHost=null;pageLock=null;listeningView=null;});
 await win.loadFile(shellPath);
 if(smoke){
  await view.webContents.loadFile(path.join(__dirname,'welcome.html'));
  // Startup check only. This does not inspect or operate a live browser or account.
  const prefs=view.webContents.getLastWebPreferences();
  if(!prefs.sandbox||!prefs.contextIsolation||prefs.nodeIntegration)throw new Error('unsafe reader preferences');
  console.log('Desktop startup smoke passed (local files only; no login or TTS validation).');app.quit();return;
 }
 broadcast();status('就绪 · 打开官方书架，或粘贴书页链接。');
}
app.whenReady().then(()=>{
 Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(process.platform==='darwin'?[{role:'appMenu'}]:[]),{role:'editMenu'},
  {label:'阅读',submenu:[{label:'最近打开的书',click:()=>showHome()},{label:'官方书架 / 登录',click:()=>void load('https://weread.qq.com/')},{label:'预缓存 · 下载器',accelerator:'CmdOrCtrl+Shift+D',click:()=>speechHost?.openPrecache()},{label:'语音设置',click:()=>speechHost?.openSettings()},{label:'正文 Agent 设置',click:()=>speechHost?.openSettings('layout')},{label:'缩小正文',accelerator:'CmdOrCtrl+-',click:()=>{if(win?.isFocused())void zoomHost?.set('out').catch(error=>status(error.message));}},{label:'放大正文',accelerator:'CmdOrCtrl+=',click:()=>{if(win?.isFocused())void zoomHost?.set('in').catch(error=>status(error.message));}},{label:'正文恢复 100%',accelerator:'CmdOrCtrl+0',click:()=>{if(win?.isFocused())void zoomHost?.set('reset').catch(error=>status(error.message));}},{label:'刷新阅读页',accelerator:'CmdOrCtrl+R',click:()=>{if(!pageLock?.locked)view?.webContents.reload();}}]},
  {role:'windowMenu'}
 ]));
 return createWindow();
}).catch(()=>{console.error('Desktop startup failed.');app.exit(1);});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
app.on('activate',()=>{if(!win)void createWindow();});
