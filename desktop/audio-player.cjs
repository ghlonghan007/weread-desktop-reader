'use strict';
const {randomUUID}=require('node:crypto');
class AudioPlayer{
 constructor(send,onProgress=()=>{}){this.send=send;this.onProgress=onProgress;this.pending=null;this.paused=false;}
 play(audio,{rate=1,offset=0,meta=null}={}){
  if(!Buffer.isBuffer(audio)||!audio.length||audio.length>8*1024*1024||!Number.isFinite(rate)||rate<.5||rate>2||!Number.isFinite(offset)||offset<0||offset>3600)return Promise.reject(new Error('音频播放参数无效。'));
  if(this.pending){this.pending.reject(new DOMException('已取消','AbortError'));this.pending=null;}
  const id=randomUUID();
  const mimeType=audio.subarray(0,4).toString()==='RIFF'&&audio.subarray(8,12).toString()==='WAVE'?'audio/wav':'audio/mpeg';
  return new Promise((resolve,reject)=>{this.pending={id,resolve,reject,meta};this.send({type:'play',id,audio,mimeType,rate,offset,paused:this.paused});});
 }
 report(value){if(!value||typeof value!=='object')return;const {id,time,duration,paused}=value,p=this.pending;if(!p||p.id!==id||!Number.isFinite(time)||time<0||!Number.isFinite(duration)||duration<=0||duration>3600||time>duration+.25)return;this.onProgress({meta:p.meta,time:Math.min(time,duration),duration,paused:paused===true});}
 complete(value){if(!value||typeof value!=='object')return;const {id,ok}=value,pending=this.pending;if(!pending||pending.id!==id)return;this.pending=null;ok===true?pending.resolve():pending.reject(new Error('音频播放失败，请重试。'));}
 pause(){this.paused=true;this.send({type:'pause',id:this.pending?.id});}
 resume(){this.paused=false;this.send({type:'resume',id:this.pending?.id});}
 setRate(rate){if(!Number.isFinite(rate)||rate<.5||rate>2)throw new Error('语速设置无效。');if(this.pending)this.send({type:'rate',id:this.pending.id,rate});}
 interrupt(){if(this.pending){const pending=this.pending;this.pending=null;pending.reject(new DOMException('已取消','AbortError'));}this.send({type:'stop'});}
 stop(){this.interrupt();this.paused=false;}
}
module.exports={AudioPlayer};
