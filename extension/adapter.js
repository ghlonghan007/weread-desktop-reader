(function(root){
 'use strict';
 function inspect(doc,visible){
  const all=sel=>[...doc.querySelectorAll(sel)].filter(visible);
  const blocked=all('div,span,p,h1,h2').some(el=>el.children.length===0&&/^(试读结束|本书为付费会员卡可读|请先登录|登录已失效|安全验证|请完成验证|微信扫码登录)$/.test(el.textContent.trim()));
  const roots=all('.readerChapterContent');
  const next=all('button,a,.readerFooter_button').filter(el=>/^(下一页|下一章)$/.test(el.textContent.trim())&&!el.disabled&&el.getAttribute('aria-disabled')!=='true');
  const result={status:'loading',text:'',next:next.length===1?next[0]:null,nextFound:next.length===1,root:null};
  if(blocked)return {...result,status:'blocked'};
  if(roots.length>1)return {...result,status:'ambiguous'};
  if(roots.length===1){
   const el=roots[0];
   const paragraphs=[...el.querySelectorAll('p')].filter(visible);
   const text=paragraphs.length?paragraphs.map(p=>p.textContent.trim()).filter(Boolean).join('\n'):(el.innerText||el.textContent||'').trim();
   if(text)return {...result,status:'ready',text,root:el};
  }
  if(all('canvas').length)return {...result,status:'unsupported'};
  return result;
 }
 const api={inspect};if(typeof module!=='undefined')module.exports=api;else root.WeReadAdapter=api;
})(globalThis);
