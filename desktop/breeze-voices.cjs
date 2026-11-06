'use strict';
const {createHash}=require('node:crypto');
const DEFAULT_ID='original';
const REFERENCE_TEXT='清晨的阳光洒进房间，桌上的书翻开了新的一页。我们用平稳自然的声音，慢慢读完这一段文字。';
const voices=Object.freeze(require('./breeze-voices.json').map(value=>Object.freeze({...value,cacheVoice:'breeze-ref-v2-'+createHash('sha256').update(JSON.stringify([REFERENCE_TEXT,value.instruct,value.seed])).digest('hex')})));
function getVoice(id=DEFAULT_ID){const voice=typeof id==='string'&&voices.find(v=>v.id===id);if(!voice)throw new Error('请选择有效的 Breeze 声音预设。');return voice;}
function voiceFromKey(key){const voice=typeof key==='string'&&voices.find(v=>v.cacheVoice===key);if(!voice)throw new Error('Breeze 声音配置已变化，请重新开始。');return voice;}
function publicVoices(){return voices.map(({id,name,group,description})=>({id,name,group,description}));}
module.exports={DEFAULT_ID,REFERENCE_TEXT,voices,getVoice,voiceFromKey,publicVoices};
