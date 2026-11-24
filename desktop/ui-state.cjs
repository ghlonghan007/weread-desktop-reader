'use strict';
const fs=require('node:fs');const path=require('node:path');const {randomUUID}=require('node:crypto');const {isBookURL,bookIdentity}=require('./policy.cjs');
function cleanBookURL(value){if(!isBookURL(value))throw new Error('书籍链接无效。');const clean=new URL(value);clean.search='';clean.hash='';return clean.href;}
function cleanChapter(value){return typeof value==='string'?value.trim().slice(0,200):'';}
function bookMetadata(value){if(typeof value!=='string')return null;const raw=value.replace(/\s*[-—|]\s*微信读书.*$/u,'').trim();if(!raw||/^(?:微信读书|(?:40[034]|50[023])(?:\s|$))/u.test(raw))return null;const pieces=raw.split(/\s+-\s+/u);return {title:pieces[0].slice(0,200),author:pieces.length>1?pieces.at(-1).slice(0,150):''};}
const ZOOM_STEPS=Object.freeze([.5,.67,.8,.9,1,1.1,1.25,1.5]);
function readerZoom(current,action){
 if(action==='reset')return 1;
 if(action==='out')return [...ZOOM_STEPS].reverse().find(value=>value<current-.001)||ZOOM_STEPS[0];
 if(action==='in')return ZOOM_STEPS.find(value=>value>current+.001)||ZOOM_STEPS.at(-1);
 if(typeof action!=='number'||!Number.isFinite(action)||action<.5||action>1.5)throw new Error('正文缩放比例须在 50% 到 150% 之间。');return Math.round(action*100)/100;
}
function readerBounds({width,height},mode){
 if(mode==='home')return {x:0,y:108,width:1,height:1};
 const top=109,bottom=mode==='reader'?148:38;
 return {x:17,y:top,width:Math.max(64,width-34),height:Math.max(32,height-top-bottom)};
}
function panelCommand(command){
 if(!command||typeof command.action!=='string')throw new Error('控制请求无效。');const {action,value}=command;
 if(['inspect','start','start-cached','pause','resume','stop','sample','check-ahead','snapshot','invalidate','play-now'].includes(action))return {action};
 if(['confirm','auto','prebuffer'].includes(action)&&typeof value==='boolean')return {action,value};
 if(action==='rate'&&Number.isFinite(value)&&value>=.5&&value<=2)return {action,value};
 if(action==='voice'&&Number.isSafeInteger(value)&&value>=0&&value<100)return {action,value};
 throw new Error('控制请求无效。');
}
function panelState(value){
 if(!value||!isBookURL(value.url)||typeof value.text!=='string'||value.text.length>50000)throw new Error('正文状态无效。');
 const short=(x,max=300)=>typeof x==='string'?x.slice(0,max):'';
 return {url:value.url,chapter:short(value.chapter,200),state:['idle','extracting','formatting','buffering','speaking','paused','turning'].includes(value.state)?value.state:'idle',ready:value.ready===true,text:value.ready===true?value.text:'',status:short(value.status,600),accessBlocked:value.accessBlocked===true,confirmed:value.ready===true&&value.confirmed===true,source:value.source==='ocr'?'ocr':'dom',automatic:value.automatic===true,prebuffer:value.prebuffer!==false,formatted:value.formatted===true,layoutAgent:value.layoutAgent===true,layoutFallback:value.layoutFallback===true,cloud:value.cloud===true,engine:['system','302','breeze','breeze-api','meoo'].includes(value.engine)?value.engine:value.cloud===true?'302':'system',hasKey:value.hasKey===true,model:short(value.model,150),voice:short(value.voice,150),voiceName:short(value.voiceName,100),rate:Number.isFinite(value.rate)&&value.rate>=.5&&value.rate<=2?value.rate:1,auto:value.auto===true,nextFound:value.nextFound===true,index:Number.isSafeInteger(value.index)?Math.max(0,value.index):0,count:Number.isSafeInteger(value.count)?Math.min(10000,Math.max(0,value.count)):0,voiceIndex:Number.isSafeInteger(value.voiceIndex)?value.voiceIndex:0,voices:(Array.isArray(value.voices)?value.voices:[]).slice(0,100).map(v=>({name:short(v.name,150),local:v.local===true}))};
}
class ReaderLibrary{
 constructor(file){this.file=file;this.books=[];this.bookmarks=[];this.rate=1;this.zoom=.5;this.auto=true;this.prebuffer=false;this.tail=Promise.resolve();try{const data=JSON.parse(fs.readFileSync(file,'utf8'));this.auto=data.auto!==false;this.prebuffer=false;if(Number.isFinite(data.zoom)&&data.zoom>=.5&&data.zoom<=1.5)this.zoom=data.zoom;this.rate=Number.isFinite(data.rate)&&data.rate>=.5&&data.rate<=2?data.rate:1;this.books=(Array.isArray(data.books)?data.books:[]).filter(b=>isBookURL(b?.url)&&typeof b.title==='string'&&b.title.length<=200&&bookMetadata(b.title)&&typeof b.author==='string'&&b.author.length<=150&&Number.isFinite(b.openedAt)).slice(0,12).map(b=>{const lastChapter=cleanChapter(b.lastChapter);return {url:cleanBookURL(b.url),title:b.title.trim(),author:b.author,openedAt:b.openedAt,...(lastChapter?{lastChapter}:{})};});const seenBookmarks=new Set();this.bookmarks=(Array.isArray(data.bookmarks)?data.bookmarks:[]).filter(b=>isBookURL(b?.url)&&typeof b.title==='string'&&b.title.trim()&&b.title.length<=200&&bookMetadata(b.title)&&typeof b.author==='string'&&b.author.length<=150&&Number.isFinite(b.savedAt)).reduce((list,b)=>{const url=cleanBookURL(b.url);if(seenBookmarks.has(url)||list.length>=100)return list;seenBookmarks.add(url);const chapter=cleanChapter(b.chapter);list.push({url,title:b.title.trim(),author:b.author,savedAt:b.savedAt,...(chapter?{chapter}:{})});return list;},[]);}catch{}}
 public(){return {books:this.books.map(b=>({...b})),bookmarks:this.bookmarks.map(b=>({...b})),rate:this.rate,zoom:this.zoom,auto:this.auto,prebuffer:this.prebuffer};}
 lastChapterFor(url){if(!isBookURL(url))return '';const cleanUrl=cleanBookURL(url),id=bookIdentity(cleanUrl);return this.books.find(b=>b.url===cleanUrl||bookIdentity(b.url)===id)?.lastChapter||'';}
 async remember({url,title,author='',lastChapter=''}){if(!isBookURL(url)||typeof title!=='string'||!title.trim()||title.length>200||typeof author!=='string'||author.length>150)throw new Error('书籍记录无效。');const cleanUrl=cleanBookURL(url),id=bookIdentity(cleanUrl),cleanTitle=title.trim();const prev=this.books.find(b=>b.url===cleanUrl||bookIdentity(b.url)===id||(b.title===cleanTitle&&b.author===author));const chapter=cleanChapter(lastChapter)||prev?.lastChapter||'';const book={url:cleanUrl,title:cleanTitle,author,openedAt:Date.now(),...(chapter?{lastChapter:chapter}:{})};this.books=[book,...this.books.filter(b=>b.url!==cleanUrl&&bookIdentity(b.url)!==id&&!(b.title===cleanTitle&&b.author===author))].slice(0,12);await this.persist();}
 async setLastChapter(url,chapter){if(!isBookURL(url))return false;const cleanUrl=cleanBookURL(url),id=bookIdentity(cleanUrl),next=cleanChapter(chapter);if(!next)return false;const index=this.books.findIndex(b=>b.url===cleanUrl||bookIdentity(b.url)===id);if(index<0||this.books[index].lastChapter===next)return false;this.books=this.books.map((b,i)=>i===index?{...b,lastChapter:next}:b);await this.persist();return true;}
 async toggleBookmark({url,title,author='',chapter=''}){const cleanUrl=cleanBookURL(url);if(this.bookmarks.some(b=>b.url===cleanUrl)){this.bookmarks=this.bookmarks.filter(b=>b.url!==cleanUrl);await this.persist();return {bookmarked:false};}if(typeof title!=='string'||!title.trim()||title.length>200||!bookMetadata(title)||typeof author!=='string'||author.length>150)throw new Error('收藏记录无效。');const cleanCh=cleanChapter(chapter);const entry={url:cleanUrl,title:title.trim(),author,savedAt:Date.now(),...(cleanCh?{chapter:cleanCh}:{})};this.bookmarks=[entry,...this.bookmarks].slice(0,100);await this.persist();return {bookmarked:true};}
 async removeBookmark(url){const cleanUrl=cleanBookURL(url);const next=this.bookmarks.filter(b=>b.url!==cleanUrl);if(next.length===this.bookmarks.length)return false;this.bookmarks=next;await this.persist();return true;}
 async setZoom(zoom){this.zoom=readerZoom(this.zoom,zoom);await this.persist();}
 async setOption(option,value){if(!['auto','prebuffer'].includes(option)||typeof value!=='boolean')throw new Error('续读偏好无效。');this[option]=value;await this.persist();}
 async setRate(rate){panelCommand({action:'rate',value:rate});this.rate=rate;await this.persist();}
 persist(){const content=JSON.stringify(this.public());const job=this.tail.then(async()=>{await fs.promises.mkdir(path.dirname(this.file),{recursive:true,mode:0o700});const temp=this.file+'.'+randomUUID()+'.tmp';try{await fs.promises.writeFile(temp,content,{mode:0o600});await fs.promises.rename(temp,this.file);}finally{await fs.promises.rm(temp,{force:true});}});this.tail=job.catch(()=>{});return job;}
}
module.exports={readerZoom,bookMetadata,readerBounds,panelCommand,panelState,ReaderLibrary};
