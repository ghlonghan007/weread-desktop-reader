'use strict';
const $=id=>document.getElementById(id),message=text=>{$('status').textContent=text;};let config={engine:'system',hasKey:false};
const presets={'gemini-3.8-flash-tts':{model:'gemini-3.8-flash-tts',voice:'Kore'},doubao:{model:'doubao',voice:'zh_male_beijingxiaoye_emo_v2_mars_bigtts'}};
function engine(value){$('engine').value=value;$('engine-cloud').checked=value==='302';$('engine-system').checked=value==='system';$('cloud-card').classList.toggle('selected',value==='302');$('system-card').classList.toggle('selected',value==='system');$('cloud-options').hidden=value!=='302';}
function show(value){config=value;engine(value.engine);$('model').value=value.model;$('voice').value=value.voice;$('key').value='';$('key').type='password';$('preset').value=presets[value.model]?value.model:'custom';$('custom-model').hidden=$('preset').value!=='custom';$('key-state').textContent=value.keyFromEnvironment?'正在使用本机环境变量中的密钥。':value.hasKey?'已保存密钥；留空不会替换。':'尚未配置 302 API Key。';$('rate').value=String(value.rate||1);$('rate-value').textContent=Number($('rate').value).toFixed(1)+'×';$('cache-size').textContent=value.cacheBytes>0?`(${(value.cacheBytes/1024/1024).toFixed(1)} MB)`:'';}
async function request(payload){const result=await window.speechSettings.request(payload);if(!result.ok)throw new Error(result.error||'操作未完成。');return result;}
async function run(button,task){if(button.disabled)return;button.disabled=true;try{await task();}catch(error){message(error.message||'操作未完成，请重试。');}finally{button.disabled=false;}}
async function save(){const apiKey=$('key').value.trim();$('key').value='';const result=await request({action:'save',engine:$('engine').value,model:$('model').value.trim(),voice:$('voice').value.trim(),apiKey,rate:Number($('rate').value)});show(result);return result;}
$('settings').onsubmit=event=>{event.preventDefault();return run(event.submitter||$('save'),async()=>{const result=await save();message(result.engine==='302'&&!result.hasKey?'设置已保存。请填写 302 API Key 后再试听。':'已保存。回到书页核对正文后即可朗读。');});};
$('engine-cloud').onchange=()=>engine('302');$('engine-system').onchange=()=>engine('system');
$('preset').onchange=()=>{const preset=presets[$('preset').value];$('custom-model').hidden=Boolean(preset);if(preset){$('model').value=preset.model;$('voice').value=preset.voice;}};
$('rate').oninput=()=>{$('rate-value').textContent=Number($('rate').value).toFixed(1)+'×';};
$('show-key').onclick=()=>{$('key').type=$('key').type==='password'?'text':'password';$('show-key').setAttribute('aria-label',$('key').type==='password'?'显示新输入的密钥':'隐藏新输入的密钥');};
$('sample').onclick=()=>run($('sample'),async()=>{const result=await save();if(result.engine!=='302')throw new Error('系统声音请在阅读控制条中选择并朗读。');if(!result.hasKey)throw new Error('请先填写 302 API Key 并保存。');message('正在生成试听音频，完成后播放…');await request({action:'sample'});message('试听播放完成。');});
$('clear-cache').onclick=()=>run($('clear-cache'),async()=>{const result=await request({action:'clear-cache'});$('cache-size').textContent=result.cacheBytes>0?`(${(result.cacheBytes/1024/1024).toFixed(1)} MB)`:'';message('音频缓存已清理，当前朗读已停止。');});
$('clear-key').onclick=()=>run($('clear-key'),async()=>{show(await request({action:'clear-key'}));message('已移除本机保存的密钥。');});
void request({action:'get'}).then(show).catch(error=>message(error.message));
