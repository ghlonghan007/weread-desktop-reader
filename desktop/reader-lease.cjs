'use strict';
const abort=()=>new DOMException('已取消','AbortError');
class ReaderLeasePool{
 constructor(){this.current=null;this.disposed=false;}
 close(entry=this.current){if(!entry)return;if(this.current===entry)this.current=null;entry.ownerSignal?.removeEventListener('abort',entry.stop);if(entry.reader&&!entry.reader.isDestroyed())entry.reader.destroy();}
 async acquire({key,ownerSignal,signal,create}){
  if(this.disposed||signal?.aborted||ownerSignal?.aborted)throw abort();
  const old=this.current;if(old?.reader&&!old.reader.isDestroyed()&&old.key===key&&ownerSignal&&old.ownerSignal===ownerSignal)return old.reader;
  this.close();const entry={key,ownerSignal,reader:null,stop:()=>this.close(entry)};this.current=entry;ownerSignal?.addEventListener('abort',entry.stop,{once:true});
  try{const reader=await create();entry.reader=reader;if(this.disposed||this.current!==entry||signal?.aborted||ownerSignal?.aborted){this.close(entry);throw abort();}reader.once('closed',()=>this.close(entry));return reader;}
  catch(error){this.close(entry);throw error;}
 }
 release(reader){const entry=this.current;if(entry?.reader===reader&&entry.ownerSignal&&!entry.ownerSignal.aborted&&!reader.isDestroyed())return;if(entry?.reader===reader)this.close(entry);else if(!reader.isDestroyed())reader.destroy();}
 dispose(){this.disposed=true;this.close();}
}
module.exports={ReaderLeasePool};
