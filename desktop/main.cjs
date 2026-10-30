'use strict';
const {app,BrowserWindow,WebContentsView,session,ipcMain,Menu}=require('electron');
const path=require('node:path');const {pathToFileURL}=require('node:url');
const {allowedURL,isBookURL}=require('./policy.cjs');
const {cropRect,recognizePNG}=require('./ocr-service.cjs');
const {createHash}=require('node:crypto');
const {installSpeechHost}=require('./speech-host.cjs');
const smoke=process.argv.includes('--smoke-test');
if(smoke)app.setPath('userData',path.join(process.cwd(),'work/smoke-profile'));
else app.setPath('userData',path.join(app.getPath('appData'),'WereadReaderPreview'));
app.setName('微信读书朗读器 · 验证版');
const shellPath=path.join(__dirname,'shell.html'),shellURL=pathToFileURL(shellPath).href;
let win,view,speechHost,ocrBusy=false;
function trusted(event){return win&&!win.isDestroyed()&&event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame&&event.senderFrame.url===shellURL;}
function status(text){if(win&&!win.isDestroyed())win.webContents.send('reader:status',text);}
async function load(url){
 status('正在打开官方页面…');
 try{await view.webContents.loadURL(url);status('在官方页面扫码登录，打开书后使用右下角朗读面板。');return true;}
 catch{status('官方页面加载失败。请检查网络后点击刷新。');return false;}
}
ipcMain.handle('reader:ocr',async(event,request)=>{
 if(process.platform!=='darwin')return {ok:false,error:'本机 OCR 暂只支持 Mac 版。'};
 if(ocrBusy)return {ok:false,error:'正在识别，请稍候重试。'};
 const contents=view?.webContents;
 if(!contents||contents.isDestroyed()||event.sender!==contents||event.senderFrame!==contents.mainFrame||!isBookURL(event.senderFrame.url)||request?.url!==event.senderFrame.url)return {ok:false,error:'当前页面不支持识别。'};
 const url=event.senderFrame.url;
 try{
  const rect=cropRect(request.rect,view.getBounds());ocrBusy=true;
  const image=await contents.capturePage(rect);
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
 if(!trusted(event))return false;
 const history=view.webContents.navigationHistory;
 if(command==='home')return load('https://weread.qq.com/');
 if(command==='back'&&history.canGoBack())history.goBack();
 else if(command==='forward'&&history.canGoForward())history.goForward();
 else if(command==='reload')view.webContents.reload();
 return true;
});
async function createWindow(){
 const ses=session.fromPartition(smoke?'reader-smoke':'persist:weread-reader');
 ses.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
 ses.setPermissionCheckHandler(()=>false);
 ses.on('will-download',event=>event.preventDefault());
 win=new BrowserWindow({width:1280,height:900,minWidth:880,minHeight:650,title:'微信读书朗读器 · 验证版',backgroundColor:'#f5f7fa',
  webPreferences:{preload:path.join(__dirname,'shell-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,autoplayPolicy:'no-user-gesture-required'}});
 view=new WebContentsView({webPreferences:{session:ses,preload:path.join(__dirname,'reader-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:false}});
 win.contentView.addChildView(view);
 function resize(){const [width,height]=win.getContentSize();view.setBounds({x:0,y:130,width,height:Math.max(0,height-130)});}
 resize();win.on('resize',resize);
 for(const event of ['will-navigate','will-redirect'])view.webContents.on(event,(e,url)=>{if(!allowedURL(url)){e.preventDefault();status('已停止离开微信读书的导航。');}});
 view.webContents.setWindowOpenHandler(({url})=>{if(allowedURL(url))void load(url);else status('该链接不在当前支持的官方站点范围内。');return {action:'deny'};});
 view.webContents.on('will-attach-webview',event=>event.preventDefault());
 view.webContents.on('render-process-gone',()=>status('阅读页面已停止，请刷新重试。'));
 win.webContents.on('will-navigate',event=>event.preventDefault());
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 const ownedView=view;
 speechHost=installSpeechHost({app,win,view,readerSession:ses,status});const ownedSpeech=speechHost;
 win.on('closed',()=>{ownedSpeech.dispose();if(!ownedView.webContents.isDestroyed())ownedView.webContents.close();win=null;view=null;speechHost=null;});
 await win.loadFile(shellPath);
 if(smoke){
  await view.webContents.loadFile(path.join(__dirname,'welcome.html'));
  // Startup check only. This does not inspect or operate a live browser or account.
  const prefs=view.webContents.getLastWebPreferences();
  if(!prefs.sandbox||!prefs.contextIsolation||prefs.nodeIntegration)throw new Error('unsafe reader preferences');
  console.log('Desktop startup smoke passed (local files only; no login or TTS validation).');app.quit();return;
 }
 await load('https://weread.qq.com/');
}
app.whenReady().then(()=>{
 Menu.setApplicationMenu(Menu.buildFromTemplate([
  ...(process.platform==='darwin'?[{role:'appMenu'}]:[]),{role:'editMenu'},
  {label:'阅读',submenu:[{label:'我的书架 / 登录',click:()=>void load('https://weread.qq.com/')},{label:'语音设置 / 302',click:()=>speechHost?.openSettings()},{label:'刷新阅读页',accelerator:'CmdOrCtrl+R',click:()=>view?.webContents.reload()}]},
  {role:'windowMenu'}
 ]));
 return createWindow();
}).catch(()=>{console.error('Desktop startup failed.');app.exit(1);});
app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});
app.on('activate',()=>{if(!win)void createWindow();});
