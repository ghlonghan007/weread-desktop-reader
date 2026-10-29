(function(root){
 function split(){throw new Error('not implemented');}
 class Playback {start(){throw new Error('not implemented');}}
 const api={split,Playback};
 if(typeof module!=='undefined')module.exports=api;else root.WeReadCore=api;
})(globalThis);
