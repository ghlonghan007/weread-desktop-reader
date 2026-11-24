'use strict';
// Switching the surface never changes the book viewport or its pagination.
class ListeningView{
 constructor({view}){this.view=view;this.active=false;this.blockedStage=false;this.blockedDismissed=false;this.overlayOpen=false;}
 update({mode,locked,accessBlocked=false,overlayOpen}){
  if(typeof overlayOpen==='boolean')this.overlayOpen=overlayOpen;
  if(mode!=='reader'||!accessBlocked){this.blockedStage=false;this.blockedDismissed=false;}
  else if(!this.blockedDismissed&&(this.active||locked===true))this.blockedStage=true;
  this.active=mode==='reader'&&(locked===true||this.blockedStage);
  this.view.setVisible(mode!=='home'&&!this.active&&!this.overlayOpen);
  return this.active;
 }
 revealBlockedPage(){this.blockedStage=false;this.blockedDismissed=true;}
}
module.exports={ListeningView};
