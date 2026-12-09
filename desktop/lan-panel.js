'use strict';
const $=id=>document.getElementById(id);
function render(info){
 if(!info)return;
 $('off').hidden=info.running;$('on').hidden=!info.running;
 $('mute').checked=info.muted===true;
 if(!info.running)return;
 $('code').textContent=info.code;$('listeners').textContent=String(info.listeners||0);
 $('urls').replaceChildren(...info.urls.map(url=>{const item=document.createElement('li');item.textContent=url;return item;}));
 if(typeof info.qr==='string'&&info.qr.startsWith('data:image/'))$('qr').src=info.qr;else $('qr').removeAttribute('src');
}
async function request(payload){
 $('status').textContent='';
 try{const result=await window.lanListen.request(payload);if(!result?.ok)throw new Error(result?.error||'操作未完成。');render(result);}
 catch(error){$('status').textContent=error.message;}
}
$('start').onclick=()=>request({action:'start'});
$('stop').onclick=()=>request({action:'stop'});
$('mute').onchange=()=>request({action:'mute',value:$('mute').checked});
window.lanListen.onState(render);
void request({action:'get'});
