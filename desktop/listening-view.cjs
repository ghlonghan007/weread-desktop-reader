'use strict';
// Switching the surface never changes the book viewport or its pagination.
class ListeningView{
 constructor({view}){this.view=view;this.active=false;this.cloud=true;}
 update({mode,locked,cloud}){
  if(typeof cloud==='boolean')this.cloud=cloud;
  this.active=mode==='reader'&&locked===true&&this.cloud;
  this.view.setVisible(mode!=='home'&&!this.active);
  return this.active;
 }
}
module.exports={ListeningView};
