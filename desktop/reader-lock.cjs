'use strict';
const ACTIVE=new Set(['extracting','formatting','buffering','speaking','paused','turning']);
class ReaderLock{
 constructor({contents,library,onChange=()=>{},settle=()=>new Promise(resolve=>setTimeout(resolve,350))}){Object.assign(this,{contents,library,onChange,settle,locked:false,disposed:false});this.guard=event=>{if(this.locked)event.preventDefault();};this.gone=()=>this.set(false);contents.on('render-process-gone',this.gone);contents.on('before-input-event',this.guard);contents.on('before-mouse-event',this.guard);}
 set(value){value=value===true;if(this.disposed||this.locked===value)return;this.locked=value;this.onChange(value);}
 update(panel){if(panel)this.set(ACTIVE.has(panel.state));}
 async prepare(){if(this.disposed||this.contents.isDestroyed())throw new Error('阅读窗口已关闭。');if(this.library.zoom!==.5){await this.library.setZoom(.5);this.contents.setZoomMode('isolated');this.contents.setZoomFactor(.5);await this.settle();}if(this.disposed||this.contents.isDestroyed())throw new Error('阅读窗口已关闭。');this.set(true);}
 dispose(){this.set(false);this.disposed=true;this.contents.removeListener('render-process-gone',this.gone);this.contents.removeListener('before-input-event',this.guard);this.contents.removeListener('before-mouse-event',this.guard);}
}
module.exports={ReaderLock};
