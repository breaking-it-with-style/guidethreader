// Where the player wants to stop: at a level, a task, a story point or an area.
import { demand, text } from './contracts.mjs';

const styles=['continuous','level','objective','story','area'];
const key=campaign=>'guide.checkpoint-policy.'+campaign;

export function checkpointPolicy(db,campaign){
  return db.setting(key(campaign),{style:'continuous',prepareFirst:true,target:null,revision:0});
}

export function saveCheckpointPolicy(db,profile,campaign,input,{transaction=true}={}){
  db.campaign(profile,campaign);
  const save=()=>{
    const previous=checkpointPolicy(db,campaign);
    const style=input.style??previous.style, prepareFirst=input.prepareFirst??previous.prepareFirst;
    const target=Object.hasOwn(input,'target')?input.target:previous.target;
    demand(styles.includes(style)&&typeof prepareFirst==='boolean','checkpoint_style','Choose a checkpoint style and preparation order.');
    demand(target===null||Number.isSafeInteger(target)&&target>0,'checkpoint_target','Enter a positive whole-number personal level target.');
    if(input.expected!==undefined)demand(input.expected===previous.revision,'checkpoint_changed','Checkpoint settings changed. Refresh before saving.',409);
    if(previous.style===style&&previous.prepareFirst===prepareFirst&&previous.target===target)return previous;
    const next={style,prepareFirst,target,revision:previous.revision+1};
    db.set(key(campaign),next);
    db.history(campaign,'player','checkpoint-settings',text('Checkpoint settings: '+style+(target?' · personal target '+target:''),'Checkpoint settings'));
    return next;
  };
  return transaction?db.tx(save):save();
}

export function checkpointRequest(message){
  if(message.includes('?'))return null;
  const match=message.match(/^(?:please\s+)?(?:from now on[, ]+)?(?:(?:use|switch to|set)\s+(?:(?:shorter|short|my|the)\s+)*)(level(?:[- ]based)?|objective(?:[- ]based)?|story(?:[- ]based)?|area(?:[- ]based)?|dungeon(?:[- ]based)?|continuous)\s+(?:guide\s+)?(?:checkpoints?|sections?)(?:\s+(?:for this guide|for this adventure))?[.!]*$/i);
  if(!match)return null;
  const choice=match[1].toLowerCase().split(/[- ]/)[0];
  return choice==='dungeon'?'area':choice;
}
