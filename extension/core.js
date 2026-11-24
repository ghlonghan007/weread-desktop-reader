(function(root){
 'use strict';
 function split(text){
  return (String(text).match(/[^。！？!?\n]+[。！？!?]+[”’」』"]*|[^。！？!?\n]+/gu)||[]).map(s=>s.trim()).filter(Boolean);
 }
 class Playback {
  constructor(){this.generation=0;this.state='idle';this.index=0;this.sentences=[];this.pending=false;}
  start(sentences){
   if(!sentences.length)throw new Error('empty content');
   this.generation++;this.sentences=sentences;this.index=0;this.pending=false;this.state='speaking';return this.generation;
  }
  stop(){this.generation++;this.state='idle';this.pending=false;}
  pause(){if(this.state==='speaking')this.state='paused';}
  resume(){
   if(this.state!=='paused')return 'ignore';
   this.state='speaking';
   if(!this.pending)return 'resume';
   this.pending=false;return this.advance();
  }
  end(token,index){
   if(token!==this.generation||index!==this.index||!['speaking','paused'].includes(this.state)||this.pending)return 'ignore';
   this.index++;
   if(this.state==='paused'){this.pending=true;return 'hold';}
   return this.advance();
  }
  advance(){if(this.index<this.sentences.length)return 'next';this.state='turning';return 'turn';}
 }
 function splitAudioText(text,limit=600){
  if(!Number.isSafeInteger(limit)||limit<1||limit>600)throw new Error('Invalid audio segment limit');
  const parts=[];let current='';
  for(const line of String(text).split(/\n+/u).map(x=>x.trim()).filter(Boolean))for(const sentence of line.match(/[^。！？!?]+[。！？!?]*|[。！？!?]+/gu)||[]){
   for(let chars=[...sentence];chars.length;){const piece=chars.splice(0,limit).join('');if([...current,...piece].length>limit){parts.push(current);current='';}current+=piece;}
  }
  if(current)parts.push(current);return parts.filter(Boolean);
 }
 function mapSegmentIndex(previous,next,index){
  if(!Array.isArray(previous)||!Array.isArray(next)||!previous.length||!next.length||!previous.every(x=>typeof x==='string')||!next.every(x=>typeof x==='string')||!Number.isSafeInteger(index)||index<0||index>previous.length)return null;
  const compact=x=>x.replace(/\s/gu,'');
  if(compact(previous.join(''))!==compact(next.join('')))return null;
  const offset=compact(previous.slice(0,index).join('')).length;
  if(offset===compact(previous.join('')).length)return next.length;
  let end=0;for(let i=0;i<next.length;i++){end+=compact(next[i]).length;if(offset<end)return i;}return null;
 }
 function samePageText(a,b){
  if(typeof a!=='string'||typeof b!=='string'||!a.trim()||!b.trim())return false;
  if(a.replace(/\s/gu,'')===b.replace(/\s/gu,''))return true;
  const clean=value=>value.normalize('NFKC').replace(/(?<=\p{N})[.,:;](?=\p{N})/gu,char=>String.fromCharCode(0xe000+char.charCodeAt(0))).replace(/[\s，,。.!！?？；;:：“”‘’"'「」『』、（）()【】\[\]《》〈〉…·]/gu,'');
  const x=clean(a),y=clean(b);return x.length>=32&&x===y;
 }
 const api={split,splitAudioText,mapSegmentIndex,samePageText,Playback};
 if(typeof module!=='undefined')module.exports=api;else root.WeReadCore=api;
})(globalThis);
