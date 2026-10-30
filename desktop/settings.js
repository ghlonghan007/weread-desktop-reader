'use strict';
const $=id=>document.getElementById(id),message=text=>{$('status').textContent=text;};
function show(config){for(const key of ['engine','model','voice'])$(key).value=config[key];$('key').value='';$('key-state').textContent=config.keyFromEnvironment?'正在使用本机环境变量中的密钥。':config.hasKey?'已保存密钥；留空不会替换。':'尚未配置 302 API Key。';}
async function request(payload){const result=await window.speechSettings.request(payload);if(!result.ok)throw new Error(result.error||'操作未完成。');return result;}
async function run(button,task){button.disabled=true;try{await task();}catch(error){message(error.message||'操作未完成，请重试。');}finally{button.disabled=false;}}
$('settings').onsubmit=event=>{event.preventDefault();void run(event.submitter||$('settings').querySelector('button'),async()=>{
 const apiKey=$('key').value.trim();$('key').value='';const result=await request({action:'save',engine:$('engine').value,model:$('model').value.trim(),voice:$('voice').value.trim(),apiKey});show(result);message(result.engine==='302'&&!result.hasKey?'设置已保存。请填写 302 API Key 并保存后再试听。':'已保存。回到书页检查正文后即可朗读。');
});};
$('sample').onclick=()=>run($('sample'),async()=>{message('正在准备试听音频，完成后会播放…');await request({action:'sample'});message('试听播放完成。');});
$('clear-cache').onclick=()=>run($('clear-cache'),async()=>{await request({action:'clear-cache'});message('音频缓存已清理，当前朗读已停止。');});
$('clear-key').onclick=()=>run($('clear-key'),async()=>{show(await request({action:'clear-key'}));message('已移除保存的密钥。若配置了环境变量，需从本机环境中移除。');});
void request({action:'get'}).then(show).catch(error=>message(error.message));
