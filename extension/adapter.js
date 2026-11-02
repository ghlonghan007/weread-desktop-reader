(function(root){
 'use strict';
 const navigationLabel=/^(上一页|下一页|上一章|下一章|目录)$/u;
 const chapterLabel=/^第[零〇一二三四五六七八九十百千万两0-9０-９]+[章节回卷部篇集]$/u;
 function contentText(root,visible,bodyOnly=false){
  const parts=[];
  const blocks=new Set(['P','DIV','SECTION','ARTICLE','H1','H2','H3','H4','H5','H6','LI','BLOCKQUOTE','PRE']);
  const ignored=new Set(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','BUTTON','NAV','INPUT','SELECT','TEXTAREA']);
  function visit(node){
   if(node.nodeType===3){parts.push(node.nodeValue.replace(/\s+/gu,' '));return;}
   if(node.nodeType!==1||!visible(node)||ignored.has(node.tagName))return;
   if(node.getAttribute('role')==='button'||node.classList.contains('readerFooter_button'))return;
   if(node.tagName==='A'&&navigationLabel.test(node.textContent.trim()))return;
   if(bodyOnly&&(/^H[1-6]$/u.test(node.tagName)||node.getAttribute('role')==='heading'||node.classList.contains('readerChapterTitle')))return;
   if(node.tagName==='BR'){parts.push('\n');return;}
   const block=blocks.has(node.tagName);
   if(block)parts.push('\n');
   for(const child of node.childNodes)visit(child);
   if(block)parts.push('\n');
  }
  visit(root);
  return parts.join('').split('\n').map(line=>line.trim()).filter(Boolean).join('\n');
 }
 function ocrRect(root,visible=()=>true){
  if(!root)return null;
  const frame=root.getBoundingClientRect();
  const boxes=[...root.querySelectorAll('canvas')].filter(visible).map(el=>el.getBoundingClientRect()).filter(b=>['x','y','width','height'].every(k=>Number.isFinite(b[k]))&&b.width>0&&b.height>0);
  if(!boxes.length)return frame;
  const x=Math.max(frame.x,Math.min(...boxes.map(b=>b.x)));let y=Math.max(frame.y,Math.min(...boxes.map(b=>b.y)));
  const right=Math.min(frame.x+frame.width,Math.max(...boxes.map(b=>b.x+b.width))),bottom=Math.min(frame.y+frame.height,Math.max(...boxes.map(b=>b.y+b.height)));
  // Only skip a small running caption that exactly matches this chapter's title.
  // The large title painted in the body and intentional repeated prose remain.
  const chapter=(root.ownerDocument?.title||'').split(/\s+-\s+/u)[1]?.replace(/\s/gu,'');
  if(chapter)for(const caption of root.querySelectorAll('.readerChapterContent')){
   if(!visible(caption)||caption.querySelector('canvas')||caption.textContent.replace(/\s/gu,'')!==chapter)continue;
   const b=caption.getBoundingClientRect();
   if(Number.isFinite(b.y)&&Number.isFinite(b.height)&&b.height>0&&b.height<=(bottom-y)*.15&&b.y>=y&&b.y+b.height<=y+(bottom-y)*.25)y=b.y+b.height;
  }
  return right-x>=64&&bottom-y>=32?{x,y,width:right-x,height:bottom-y}:frame;
 }
 function inspect(doc,visible){
  const all=sel=>[...doc.querySelectorAll(sel)].filter(visible);
  const blocked=all('div,span,p,h1,h2').some(el=>el.children.length===0&&/^(试读结束|本书为付费会员卡可读|请先登录|登录已失效|安全验证|请完成验证|微信扫码登录)$/.test(el.textContent.trim()));
  const roots=all('.readerChapterContent');
  const candidates=all('button,a,.readerFooter_button').filter(el=>/^(下一页|下一章)$/.test(el.textContent.trim())&&!el.disabled&&el.getAttribute('aria-disabled')!=='true');
  // A wrapper and its nested control represent one button, not two choices.
  const next=candidates.filter(el=>!candidates.some(other=>other!==el&&el.contains(other)));
  const result={status:'loading',text:'',next:next.length===1?next[0]:null,nextFound:next.length===1,root:null};
  if(blocked)return {...result,status:'blocked'};
  if(roots.length>1)return {...result,status:'ambiguous'};
  if(roots.length===1){
   const el=roots[0];
   result.root=el;
   // The DOM text layer may contain only a plain div caption while the body is
   // painted on a canvas, including a sibling layer in the same page surface.
   // Do not accept that partial text as the complete page or crop only its title.
   const canvases=all('canvas').filter(canvas=>!canvas.closest('aside,nav,header,footer,button,[role="navigation"],[role="complementary"]'));
   for(let surface=el,depth=0;surface&&!['BODY','HTML'].includes(surface.tagName)&&depth<=2;surface=surface.parentElement,depth++){
    if(canvases.some(canvas=>surface.contains(canvas)))return {...result,status:'unsupported',root:surface};
   }
   const text=contentText(el,visible);
   // Heading or bare chapter/page labels do not establish readable DOM body.
   // Structural evidence preserves short poems without a character-count cutoff.
   const body=contentText(el,visible,true);
   const hasBody=body.split('\n').some(line=>line&&!chapterLabel.test(line)&&!navigationLabel.test(line));
   if(text&&hasBody)return {...result,status:'ready',text};
  }
  if(all('canvas,img').length)return {...result,status:'unsupported'};
  return result;
 }
 const api={inspect,ocrRect};if(typeof module!=='undefined')module.exports=api;else root.WeReadAdapter=api;
})(globalThis);
