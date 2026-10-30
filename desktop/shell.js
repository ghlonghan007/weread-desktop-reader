'use strict';
const status=document.getElementById('status');
window.reader.onStatus(text=>{status.textContent=text;});
document.getElementById('book').onsubmit=async event=>{
 event.preventDefault();
 try{const result=await window.reader.openBook(document.getElementById('url').value.trim());if(!result.ok)status.textContent=result.error||'页面加载失败，请稍后重试。';}
 catch{status.textContent='暂时无法打开书页，请重试。';}
};
for(const command of ['home','back','reload'])document.getElementById(command).onclick=()=>window.reader.navigate(command).catch(()=>{status.textContent='操作失败，请重试。';});
const speechButton=document.createElement('button');speechButton.type='button';speechButton.textContent='语音设置 / 302';document.getElementById('book').append(speechButton);
speechButton.onclick=()=>window.reader.openSpeechSettings().catch(()=>{status.textContent='无法打开语音设置，请重试。';});
