'use strict';
window.readerPreview.onText(value=>{document.getElementById('text').value=value.text;});
document.getElementById('confirm').onclick=async()=>{const result=await window.readerPreview.confirm();if(!result.ok)document.getElementById('status').textContent=result.error;};
