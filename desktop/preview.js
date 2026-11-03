'use strict';
window.readerPreview.onText(value=>{document.getElementById('text').value=value.text;});
document.getElementById('close').onclick=()=>window.close();
