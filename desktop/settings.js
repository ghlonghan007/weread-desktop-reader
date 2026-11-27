'use strict';
const $=id=>document.getElementById(id),message=text=>{$('status').textContent=text;if($('cache-status-message'))$('cache-status-message').textContent=text;};
let config={engine:'system',hasKey:false},breezeVoices=[],voiceSaving=false;
const presets={'gemini-3.8-flash-tts':{model:'gemini-3.8-flash-tts',voice:'Kore'},doubao:{model:'doubao',voice:'zh_male_beijingxiaoye_emo_v2_mars_bigtts'}};
const defaultMeooModels=[
 {id:'qwen-audio-3.0-tts-plus',label:'Qwen TTS 3.0 Plus',defaultVoice:'female-warm',voices:[{id:'female-warm',name:'温暖女声',description:'龙安灵心 · 知心温暖音'},{id:'male-bright',name:'开朗男声',description:'龙安鲁风 · 明亮开朗音'}]},
 {id:'qwen-audio-3.0-tts-flash',label:'Qwen TTS 3.0 Flash',defaultVoice:'female-natural',voices:[{id:'female-natural',name:'自然女声',description:'龙安风悦 · 自然亲切音'},{id:'female-proud',name:'御姐音',description:'龙安元妃 · 高傲妃子音'},{id:'female-sweet',name:'甜美女声',description:'龙安灵希 · 可爱甜美音'},{id:'female-lively',name:'活泼女声',description:'龙安小昕 · 亲切活泼音'},{id:'female',name:'标准女声',description:'龙安欢'},{id:'boy',name:'男童声',description:'龙杰力豆 · 天真男童'},{id:'girl',name:'女童声',description:'龙泡泡 · 软糯可爱音'},{id:'boy-playful',name:'顽皮男童',description:'龙火火 · 顽皮少年音'},{id:'male-sichuan',name:'四川男声',description:'龙川叔 · 川普大叔音'},{id:'english-female',name:'英文女声',description:'LoongMary · 温暖英音'},{id:'english-male',name:'英文男声',description:'LoongJohn · 沉稳亲切美音'}]}
];
let meooModels=defaultMeooModels;

function formatCacheSize(bytes){
 if(!Number.isFinite(bytes)||bytes<0)return '暂无法读取';
 if(bytes===0)return '已缓存约 0 MB';
 if(bytes>=1024*1024*1024)return `已缓存约 ${(bytes/1024/1024/1024).toFixed(2)} GB`;
 return `已缓存约 ${Math.max(0.1,bytes/1024/1024).toFixed(1)} MB`;
}

function engine(value){
 $('engine').value=value;
 $('engine-cloud').checked=value==='302';
 $('engine-system').checked=value==='system';
 $('engine-breeze').checked=value==='breeze';
 $('engine-breeze-api').checked=value==='breeze-api';
 if($('engine-meoo'))$('engine-meoo').checked=value==='meoo';
 $('breeze-api-card').classList.toggle('selected',value==='breeze-api');
 $('breeze-api-options').hidden=value!=='breeze-api';
 if($('meoo-card'))$('meoo-card').classList.toggle('selected',value==='meoo');
 if($('meoo-options'))$('meoo-options').hidden=value!=='meoo';
 $('breeze-card').classList.toggle('selected',value==='breeze');
 $('breeze-options').hidden=value!=='breeze';
 $('cloud-card').classList.toggle('selected',value==='302');
 $('system-card').classList.toggle('selected',value==='system');
 $('cloud-options').hidden=value!=='302';
 for(const card of document.querySelectorAll('.channel')){const badge=card.querySelector('.current-badge');if(badge)badge.textContent=value===config.engine?'当前使用':'待保存';}
}

function renderMeooVoices(preferredVoice){
 if(!$('meoo-model')||!$('meoo-voice'))return;
 const currentModel=meooModels.find(m=>m.id===$('meoo-model').value)||meooModels[0];
 if(!currentModel)return;
 const voices=currentModel.voices||[];
 $('meoo-voice').replaceChildren();
 for(const v of voices){
  const opt=document.createElement('option');
  opt.value=v.id;
  opt.textContent=v.name;
  $('meoo-voice').append(opt);
 }
 const target=voices.some(v=>v.id===preferredVoice)?preferredVoice:(currentModel.defaultVoice||voices[0]?.id||'');
 $('meoo-voice').value=target;
 showMeooVoice();
}

function showMeooVoice(){
 if(!$('meoo-model')||!$('meoo-voice')||!$('meoo-voice-description'))return;
 const currentModel=meooModels.find(m=>m.id===$('meoo-model').value);
 const voice=currentModel?.voices?.find(v=>v.id===$('meoo-voice').value);
 $('meoo-voice-description').textContent=voice?.description||'选择音色后可试听。';
}
if($('meoo-model'))$('meoo-model').onchange=()=>renderMeooVoices($('meoo-voice').value);
if($('meoo-voice'))$('meoo-voice').onchange=showMeooVoice;

function showBreezeVoice(){
 const voice=breezeVoices.find(v=>v.id===$('breeze-voice').value);
 $('breeze-voice-description').textContent=voice?.description||'选择声音预设后可试听。';
}
$('breeze-voice').onchange=showBreezeVoice;

function show(value){
 config=value;
 $('app-version').textContent=typeof value.version==='string'&&value.version.trim()?value.version:'暂无法读取';
 breezeVoices=value.breeze?.voices||[];
 $('breeze-voice-label').textContent=`声音预设（${breezeVoices.length}款）`;
 $('breeze-voice').replaceChildren();
 for(const voice of breezeVoices){
  const option=document.createElement('option');
  option.value=voice.id;
  option.textContent=voice.name;
  $('breeze-voice').append(option);
 }
 $('breeze-voice').value=value.breeze?.voiceId||'original';
 showBreezeVoice();
 engine(value.engine);

 $('breeze-api-voice').value=value.breezeAPI?.voice||'voc_xeh3w54cqvnp';
 $('breeze-api-key').value='';
 $('breeze-api-key-state').textContent=value.breezeAPI?.keyFromEnvironment?'正在使用本机环境变量密钥':value.breezeAPI?.hasKey?'独立密钥已保存':'尚未配置 Breeze 云端 API Key';
 if($('breeze-api-lamp'))$('breeze-api-lamp').className='status-lamp '+(value.breezeAPI?.hasKey?'ok':'');

 if($('meoo-model')){
  meooModels=Array.isArray(value.meoo?.models)&&value.meoo.models.length?value.meoo.models:defaultMeooModels;
  $('meoo-model').replaceChildren();
  for(const m of meooModels){
   const opt=document.createElement('option');
   opt.value=m.id;
   opt.textContent=m.label;
   $('meoo-model').append(opt);
  }
  $('meoo-model').value=value.meoo?.model||'qwen-audio-3.0-tts-plus';
  renderMeooVoices(value.meoo?.voice||'female-warm');
  $('meoo-cookie').value='';
  $('meoo-cookie').type='password';
  $('meoo-key-state').textContent=value.meoo?.keyFromEnvironment?'正在使用 MEOO_COOKIE 环境变量':value.meoo?.hasKey?'独立 Cookie 已加密保存':'尚未配置 Meoo Cookie';
  if($('meoo-lamp'))$('meoo-lamp').className='status-lamp '+(value.meoo?.hasKey?'ok':'');
 }

 $('breeze-root').value=value.breeze?.root||'';
 $('breeze-state').textContent=value.breeze?.detail||'未加载';
 if($('breeze-lamp'))$('breeze-lamp').className='status-lamp '+(value.breeze?.ready?'ok':'');

 $('model').value=value.model;
 $('voice').value=value.voice;
 $('key').value='';
 $('key').type='password';
 $('preset').value=presets[value.model]?value.model:'custom';
 $('custom-model').hidden=$('preset').value!=='custom';
 $('key-state').hidden=false;
 document.querySelector('#cloud-card .channel-desc').textContent=value.hasKey?'云端朗读 · 按用量扣费':'云端朗读 · 请配置密钥 · 按用量扣费';
 $('key-state').textContent=value.keyFromEnvironment?'正在使用本机环境变量密钥':value.hasKey?'密钥已保存':'尚未配置 302 API Key';
 if($('cloud-lamp'))$('cloud-lamp').className='status-lamp '+(value.hasKey?'ok':'');

 $('rate').value=String(value.rate||1);
 $('rate-value').textContent=Number($('rate').value).toFixed(1)+'×';
 $('cache-size').textContent=formatCacheSize(value.cacheBytes);
}

async function request(payload){const result=await window.speechSettings.request(payload);if(!result.ok)throw new Error(result.error||'操作未完成。');return result;}
async function run(button,task){if(button.disabled)return;button.disabled=true;try{await task();}catch(error){message(error.message||'操作未完成，请重试。');}finally{button.disabled=false;}}

async function save(){
 if(voiceSaving)throw new Error('声音设置正在保存，请稍候。');voiceSaving=true;
 try{
 const prepared=await request({action:'prepare-voice'});
 const apiKey=$('key').value.trim(),breezeAPIKey=$('breeze-api-key').value.trim(),meooCookie=$('meoo-cookie')?$('meoo-cookie').value.trim():'';
 $('key').value='';$('breeze-api-key').value='';if($('meoo-cookie'))$('meoo-cookie').value='';
 const result=await request({
  action:'save',prepareToken:prepared.prepareToken,engine:$('engine').value,breezeAPIKey,breezeAPIVoice:$('breeze-api-voice').value.trim(),
  meooCookie,meooModel:$('meoo-model')?.value||'qwen-audio-3.0-tts-plus',meooVoice:$('meoo-voice')?.value||'female-warm',
  model:$('model').value.trim(),voice:$('voice').value.trim(),apiKey,
  breezeRoot:$('breeze-root').value.trim(),breezeVoiceId:$('breeze-voice').value||undefined,rate:Number($('rate').value)
 });
 show(result);
 return result;
 }finally{voiceSaving=false;}
}

$('settings').onsubmit=event=>{event.preventDefault();return run(event.submitter||$('save'),async()=>{const result=await save();message(result.engine==='302'&&!result.hasKey?'设置已保存。请填写 302 API Key 后再试听。':result.engine==='meoo'&&!result.meoo?.hasKey?'设置已保存。请粘贴 Meoo Cookie 后再试听。':'已保存。返回书页即可使用新声音。');});};
$('engine-breeze').onchange=()=>engine('breeze');
$('check-breeze').onclick=()=>run($('check-breeze'),async()=>{const result=await request({action:'check-breeze',breezeRoot:$('breeze-root').value.trim()});$('breeze-state').textContent=result.breeze.detail;if($('breeze-lamp'))$('breeze-lamp').className='status-lamp ok';message('本地资源检查通过。');});
$('engine-breeze-api').onchange=()=>engine('breeze-api');
$('check-breeze-api').onclick=()=>run($('check-breeze-api'),async()=>{await save();const result=await request({action:'check-breeze-api'});message('Breeze 云端连接通过 · '+result.name);});
if($('engine-meoo'))$('engine-meoo').onchange=()=>engine('meoo');
if($('check-meoo'))$('check-meoo').onclick=()=>run($('check-meoo'),async()=>{await save();const result=await request({action:'check-meoo'});message('Meoo 连接通过 · '+result.name);});
$('engine-cloud').onchange=()=>engine('302');
$('engine-system').onchange=()=>engine('system');
$('preset').onchange=()=>{const preset=presets[$('preset').value];$('custom-model').hidden=Boolean(preset);if(preset){$('model').value=preset.model;$('voice').value=preset.voice;}};
$('rate').oninput=()=>{$('rate-value').textContent=Number($('rate').value).toFixed(1)+'×';};
$('show-key').onclick=()=>{$('key').type=$('key').type==='password'?'text':'password';$('show-key').setAttribute('aria-label',$('key').type==='password'?'显示新输入的密钥':'隐藏新输入的密钥');};
if($('show-meoo-cookie'))$('show-meoo-cookie').onclick=()=>{$('meoo-cookie').type=$('meoo-cookie').type==='password'?'text':'password';$('show-meoo-cookie').setAttribute('aria-label',$('meoo-cookie').type==='password'?'显示新输入的 Cookie':'隐藏新输入的 Cookie');};

function systemSample(){
 return new Promise((resolve,reject)=>{
  const synth=window.speechSynthesis,voices=(synth?.getVoices()||[]).filter(v=>/^zh|^cmn/i.test(v.lang)),voice=voices.find(v=>v.localService)||voices[0];
  if(!synth||!voice){reject(new Error('尚未发现中文系统声音，请在系统设置中配置后重试。'));return;}
  const utterance=new SpeechSynthesisUtterance('你好，这是微信读书朗读器的系统声音试听。');
  utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=Number($('rate').value);
  utterance.onend=resolve;utterance.onerror=()=>reject(new Error('系统声音试听未完成，请重试。'));
  synth.cancel();synth.resume();synth.speak(utterance);
 });
}

$('sample').onclick=()=>run($('sample'),async()=>{
 const result=await save();
 if(result.engine==='system'){message('正在试听系统声音…');await systemSample();message('试听播放完成。');return;}
 if(result.engine==='302'&&!result.hasKey)throw new Error('请先填写 302 API Key 并保存。');
 if(result.engine==='breeze-api'&&!result.breezeAPI?.hasKey)throw new Error('请先填写 Breeze 云端 API Key 并保存。');
 if(result.engine==='meoo'&&!result.meoo?.hasKey)throw new Error('请先填写 Meoo Cookie 并保存。');
 message(result.engine==='breeze'?'本地 Breeze 正在加载并生成试听音频，完成后播放…':result.engine==='breeze-api'?'Breeze 云端正在生成试听音频，完成后播放…':result.engine==='meoo'?'Meoo 云端正在生成试听音频，完成后播放…':'正在生成试听音频，完成后播放…');
 await request({action:'sample'});
 show(await request({action:'get'}));
 message('试听播放完成。');
});
$('clear-cache').onclick=()=>{if(!window.confirm('清空所有本地音频和正文缓存？当前朗读和预缓存任务会停止。'))return;return run($('clear-cache'),async()=>{const result=await request({action:'clear-cache'});$('cache-size').textContent=formatCacheSize(result.cacheBytes);message('音频缓存已清理，当前朗读已停止。');});};
$('clear-key').onclick=()=>{const target=$('clear-key-target').value,labels={'302':'302 API Key','breeze-api':'Breeze 云端 API Key',meoo:'Meoo Cookie',layout:'正文 Agent API Key'};if(!Object.hasOwn(labels,target)||!window.confirm(`从本机删除${labels[target]}？`))return;return run($('clear-key'),async()=>{const result=await request(target==='layout'?{action:'clear-layout-key'}:{action:'clear-key',engine:target});if(target==='layout')showAgent(result);else show(result);message(`已移除本机保存的${labels[target]}；环境变量中的凭据不会被删除。`);});};
void request({action:'get'}).then(show).catch(error=>message(error.message));

function showMobileAutoStatus(value){
 if(!$('mobile-auto-status')||!value)return;
 const {enabled,running,uploaded,failed,error}=value;
 $('mobile-auto-status').textContent=!enabled?'自动同步已关闭。'
  :failed?`已检查 ${uploaded} 本 · ${failed} 本待重试 · ${error}`
  :running?`正在同步 · 已检查 ${uploaded} 本`
  :`已开启 · 本次已检查 ${uploaded} 本`;
}
function showMobileAuto(value){
 $('mobile-auto-origin').value=value.origin||'';
 $('mobile-auto-enabled').checked=value.status?.enabled===true;
 $('mobile-auto-key').value='';
 $('mobile-auto-key').placeholder=value.hasKey?'已有密钥，留空保留':'输入服务端上传密钥';
 showMobileAutoStatus(value.status);
}
if($('mobile-auto-form'))$('mobile-auto-form').onsubmit=async event=>{
 event.preventDefault();
 const button=$('mobile-auto-save');
 if(button.disabled)return;
 button.disabled=true;
 try{
  const result=await request({
   action:'save-mobile-auto',enabled:$('mobile-auto-enabled').checked,
   origin:$('mobile-auto-origin').value,key:$('mobile-auto-key').value
  });
  showMobileAuto(result);
 }catch(error){$('mobile-auto-status').textContent=error.message;}
 finally{$('mobile-auto-key').value='';button.disabled=false;}
};
window.speechSettings.onMobileAutoStatus?.(showMobileAutoStatus);

function pane(name){
 const agent=name==='layout',cache=name==='cache';
 $('speech-pane').hidden=agent||cache;
 $('agent-pane').hidden=!agent;
 $('cache-pane').hidden=!cache;
 if(cache&&$('mobile-auto-form'))void request({action:'get-mobile-auto'}).then(showMobileAuto)
  .catch(error=>{$('mobile-auto-status').textContent=error.message;});
 for(const [id,selected] of [['tab-speech',!agent&&!cache],['tab-agent',agent],['tab-cache',cache]]){
  $(id).classList.toggle('selected',selected);
  $(id).setAttribute('aria-pressed',String(selected));
 }
}
$('tab-speech').onclick=()=>pane('speech');
$('tab-agent').onclick=()=>pane('layout');
$('tab-cache').onclick=()=>pane('cache');
$('open-cache-manager').onclick=()=>{if(window.speechSettings.openPrecache)window.speechSettings.openPrecache();else message('请从书架打开预缓存管理。');};
window.speechSettings.onTab?.(pane);
$('settings-close').onclick=()=>window.close();

let agentBusy=false;
function showAgent(value){
 $('agent-enabled').checked=value.enabled===true;
 $('agent-base').value=value.baseURL||'';
 $('agent-model').value=value.model||'';
 $('agent-key').value='';
 $('agent-key-state').textContent=value.hasKey?'独立密钥已加密保存；留空保留，不会回显。':'尚未保存独立密钥；不会使用 302 语音密钥。';
 $('test-agent').disabled=agentBusy||!value.enabled;
 if(typeof value.readingFallback==='boolean')$('agent-fallback').hidden=!value.readingFallback;
}
window.speechSettings.onLayoutFallback?.(value=>{$('agent-fallback').hidden=value!==true;});
const agentMessage=text=>{$('agent-status').textContent=text;};
async function agentRun(button,task){
 if(button.disabled||agentBusy)return;
 agentBusy=true;
 for(const id of ['save-agent','test-agent','clear-agent-key'])$(id).disabled=true;
 try{await task();}catch(error){agentMessage(error.message||'Agent 操作未完成。');}
 finally{agentBusy=false;$('save-agent').disabled=false;$('clear-agent-key').disabled=false;$('test-agent').disabled=!$('agent-enabled').checked;}
}
async function saveAgent(){
 const apiKey=$('agent-key').value.trim();$('agent-key').value='';
 const result=await request({action:'save-layout',enabled:$('agent-enabled').checked,baseURL:$('agent-base').value.trim(),model:$('agent-model').value.trim(),apiKey});
 showAgent(result);return result;
}
$('agent-enabled').onchange=()=>{$('test-agent').disabled=agentBusy||!$('agent-enabled').checked;};
$('agent-form').onsubmit=event=>{event.preventDefault();return agentRun(event.submitter||$('save-agent'),async()=>{const value=await saveAgent();agentMessage(value.enabled?'Agent 已启用。返回书页点击朗读即可自动整理。':'Agent 已关闭，使用本地自动排版。');});};
$('test-agent').onclick=()=>agentRun($('test-agent'),async()=>{const value=await saveAgent();if(!value.enabled)throw new Error('请先启用 Agent。');agentMessage('正在向当前服务发送示例断行，可能产生文本模型费用…');const result=await request({action:'test-layout'});$('agent-result').hidden=false;$('agent-result').value=result.text;agentMessage('连接与排版计划校验通过。');});
$('agent-fallback-test').onclick=()=>$('test-agent').onclick();
$('clear-agent-key').onclick=()=>{if(!window.confirm('从本机删除正文 Agent API Key？'))return;return agentRun($('clear-agent-key'),async()=>{showAgent(await request({action:'clear-layout-key'}));agentMessage('已清除独立 Agent 密钥，302 语音设置保留。');});};
void request({action:'get-layout'}).then(showAgent).catch(error=>agentMessage(error.message));
