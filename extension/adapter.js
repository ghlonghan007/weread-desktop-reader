(function(root){
 'use strict';
 const navigationLabel=/^(上一页|下一页|上一章|下一章|目录)$/u;
 const chapterLabel=/^第[零〇一二三四五六七八九十百千万两0-9０-９]+[章节回卷部篇集]$/u;
 function contentText(root,visible,bodyOnly=false){
  const parts=[];
  const blocks=new Set(['P','DIV','SECTION','ARTICLE','H1','H2','H3','H4','H5','H6','LI','BLOCKQUOTE','PRE']);
  const ignored=new Set(['SCRIPT','STYLE','NOSCRIPT','TEMPLATE','BUTTON','NAV','INPUT','SELECT','TEXTAREA']);
  const uiIgnored=['readerControls','readerCatalog','readerNotePanel','readerNotePanel_scroll_container','reader_float_font_panel','preRenderContainer'];
  function visit(node){
   if(node.nodeType===3){parts.push(node.nodeValue.replace(/\s+/gu,' '));return;}
   if(node.nodeType!==1||!visible(node)||ignored.has(node.tagName))return;
   if(node.getAttribute('role')==='button'||['navigation','complementary'].includes(node.getAttribute('role'))||node.classList.contains('readerFooter_button')||uiIgnored.some(c=>node.classList.contains(c)))return;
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
 function catalogObscures(doc,root,visible){
  const page=root.getBoundingClientRect();if(!page.width||!page.height)return false;
  return [...doc.querySelectorAll('.readerCatalog')].some(el=>{if(!visible(el))return false;const box=el.getBoundingClientRect();return box.width>0&&box.height>0&&box.left<page.right&&box.right>page.left&&box.top<page.bottom&&box.bottom>page.top;});
 }
 function inspect(doc,visible){
  const all=sel=>[...doc.querySelectorAll(sel)].filter(visible);
  const blocked=all('div,span,p,h1,h2').some(el=>el.children.length===0&&/^(试读结束|本书为付费会员卡可读|请先登录|登录已失效|安全验证|请完成验证|微信扫码登录)$/.test(el.textContent.trim()));
  const roots=all('.readerChapterContent');
  const labels={next:/^(下一页|下一章)$/u,previous:/^(上一页|上一章)$/u};
  const identify=(element,direction)=>[element.getAttribute('aria-label'),element.textContent]
   .some(label=>labels[direction].test(label?.trim()||''));
  const allControls=[...doc.querySelectorAll('button,a,.readerFooter_button')];
  function navigation(direction){
   const candidates=allControls.filter(element=>identify(element,direction));
   // A wrapper and its nested control represent one choice.
   const controls=candidates.filter(el=>!candidates.some(other=>other!==el&&el.contains(other)));
   const disabled=el=>el.disabled||el.hasAttribute('disabled')||el.getAttribute('aria-disabled')==='true'
    ||/(?:^|[-_])(?:disabled|disable)(?:$|[-_])/iu.test(String(el.className))
    ||/(?:^|[-_])(?:disabled|disable)(?:$|[-_])/iu.test(String(el.parentElement?.className));
   const available=controls.filter(el=>visible(el)&&!disabled(el));
   return {target:available.length===1?available[0]:null,edge:controls.length===1&&disabled(controls[0]),present:controls.length===1};
  }
  const next=navigation('next'),previous=navigation('previous');
  const toc=(!previous.target||!next.target)?catalog(doc):null;
  const first=toc?.status==='ready'&&toc.chapters[0].selected;
  const last=toc?.status==='ready'&&toc.chapters.at(-1).selected;
  const result={status:'loading',text:'',next:next.target,nextFound:Boolean(next.target),previous:previous.target,
   bookStart:previous.edge||Boolean(first&&!previous.target&&(previous.present||next.target)),
   bookEnd:next.edge||Boolean(last&&!next.target&&(next.present||previous.target)),root:null};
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
    if(canvases.some(canvas=>surface.contains(canvas)))return {...result,status:catalogObscures(doc,surface,visible)?'obscured':'unsupported',root:surface};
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
 function catalog(doc){
  const lists=[...doc.querySelectorAll('.readerCatalog .readerCatalog_list')];
  if(lists.length!==1)return {status:'unavailable',chapters:[]};
  const root=lists[0].closest('.readerCatalog'),search=root?.querySelector('.readerCatalog_searchBar input');
  if(search&&typeof search.value==='string'&&search.value.trim())return {status:'filtered',chapters:[]};
  const rows=[...lists[0].children];if(!rows.length||rows.length>1500||rows.some(row=>!row.classList.contains('readerCatalog_list_item')))return {status:'unavailable',chapters:[]};
  const chapters=[];
  for(const [index,row] of rows.entries()){
   const inner=row.querySelector('.readerCatalog_list_item_inner'),titles=row.querySelectorAll('.readerCatalog_list_item_title_text');
   const title=titles.length===1?titles[0].textContent.replace(/\s+/gu,' ').trim():'';
   const level=inner&&[1,2,3].find(n=>inner.classList.contains('readerCatalog_list_item_level_'+n));
   if(!title||title.length>200||!level)return {status:'unavailable',chapters:[]};
   chapters.push({index,title,level,selected:row.classList.contains('readerCatalog_list_item_selected'),locked:row.classList.contains('readerCatalog_list_item_disabled')||Boolean(row.querySelector('.readerCatalog_list_item_lock'))});
  }
  if(chapters.filter(item=>item.selected).length>1)return {status:'unavailable',chapters:[]};
  return {status:'ready',chapters};
 }
 function chapterTarget(doc,snapshot,index){
  if(!snapshot||snapshot.status!=='ready'||!Array.isArray(snapshot.chapters)||!Number.isSafeInteger(index)||index<0||index>=snapshot.chapters.length)return null;
  const now=catalog(doc);if(now.status!=='ready'||JSON.stringify(now.chapters)!==JSON.stringify(snapshot.chapters)||now.chapters[index].locked||now.chapters[index].selected)return null;
  const list=doc.querySelector('.readerCatalog .readerCatalog_list');return list?.children[index]?.querySelector('.readerCatalog_list_item_inner')||null;
 }
 function currentChapter(doc){
  const raw=(doc.title||'').replace(/\s*[-—|]\s*微信读书.*$/u,'').trim();
  const titleParts=raw.split(/\s+-\s+/u).map(s=>s.trim()).filter(Boolean);
  const bookName=titleParts[0]||'';
  const cat=catalog(doc);
  if(cat.status==='ready'){
   const selIndex=cat.chapters.findIndex(item=>item.selected);
   if(selIndex>=0){
    const trail=[];let need=cat.chapters[selIndex].level;
    trail.unshift(cat.chapters[selIndex].title);
    for(let i=selIndex-1;i>=0&&need>1;i--){
     if(cat.chapters[i].level<need){trail.unshift(cat.chapters[i].title);need=cat.chapters[i].level;}
    }
    const cleaned=bookName&&trail[0]===bookName?trail.slice(1):trail;
    const text=cleaned.join(' ').trim().slice(0,200);
    if(text)return text;
   }
  }
  if(titleParts.length>=3)return titleParts.slice(1,-1).join(' ').slice(0,200);
  const domChapter=doc.querySelector?.('.readerTopBar_title_chapter')?.textContent?.replace(/\s+/gu,' ').trim()||'';
  return domChapter&&domChapter!==bookName?domChapter.slice(0,200):'';
 }
 const api={inspect,catalog,chapterTarget,currentChapter};if(typeof module!=='undefined')module.exports=api;else root.WeReadAdapter=api;
})(globalThis);
