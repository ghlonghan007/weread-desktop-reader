'use strict';
// Local, silent integration test. No account, API key, or book is opened.
const {app,BrowserWindow,ipcMain}=require('electron');const path=require('node:path');const fs=require('node:fs');const {AudioPlayer}=require('../desktop/audio-player.cjs');
app.setPath('userData',path.resolve(__dirname,'../work/audio-smoke-profile'));
let win,player;const timeout=setTimeout(()=>{console.error('Local audio smoke timed out.');app.exit(1);},12000);
app.whenReady().then(async()=>{
 win=new BrowserWindow({show:false,webPreferences:{preload:path.resolve(__dirname,'../desktop/shell-preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,autoplayPolicy:'no-user-gesture-required'}});
 win.webContents.setAudioMuted(true);player=new AudioPlayer(command=>win.webContents.send('reader:audio',command));
 ipcMain.on('reader:audio-complete',(event,result)=>{if(event.sender===win.webContents&&event.senderFrame===win.webContents.mainFrame)player.complete(result);});
 await win.loadFile(path.resolve(__dirname,'../desktop/shell.html'));
 const audio=fs.readFileSync(path.resolve(__dirname,'../work/audio-smoke.mp3'));player.pause();
 const started=Date.now(),playing=player.play(audio,{rate:1});setTimeout(()=>player.resume(),200);await playing;
 if(Date.now()-started<500)throw new Error('Audio completed before playback drained.');
 clearTimeout(timeout);console.log('Local MP3 decode, CSP/blob playback, paused start and real ended IPC passed (muted; no cloud synthesis).');app.quit();
}).catch(()=>{clearTimeout(timeout);console.error('Local audio smoke failed.');app.exit(1);});
