(function(root){
 'use strict';
 function contentText(root,visible){
  const parts=[];
  const blocks=new Set(['P','DIV','SECTION','ARTICLE','H1','H2','H3','H4','H5','H6','LI','BLOCKQUOTE','PRE']);
  const ignored=new Set(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE']);
  function visit(node){
   if(node.nodeType===3){parts.push(node.nodeValue.replace(/\s+/gu,' '));return;}
   if(node.nodeType!==1||!visible(node)||ignored.has(node.tagName))return;
   if(node.tagName==='BR'){parts.push('\n');return;}
   const block=blocks.has(node.tagName);
   if(block)parts.push('\n');
   for(const child of node.childNodes)visit(child);
   if(block)parts.push('\n');
  }
  visit(root);
  return parts.join('').split('\n').map(line=>line.trim()).filter(Boolean).join('\n');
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
   const text=contentText(el,visible);
   if(text)return {...result,status:'ready',text,root:el};
  }
  if(all('canvas').length)return {...result,status:'unsupported'};
  return result;
 }
 const api={inspect};if(typeof module!=='undefined')module.exports=api;else root.WeReadAdapter=api;
})(globalThis);
