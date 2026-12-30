// Start over and Delete guide, without losing the tracker.
import { demand, hash, json, text, uid } from '../base/contracts.mjs';
import { replaceRun } from './runs.mjs';

const retainedSettings=['phase4c.library-campaign.','phase4c.library-origin.','guide.checkpoint-policy.','guide.use-defaults.'];
const expiredMessage='This confirmation expired or the adventure changed. Open the confirmation again.';
const startKey=id=>'phase4c.library-start.'+id;

export function recordAdventureStart(db,campaign){
  db.set(startKey(campaign.id),campaign.region);
}

function version(db,campaign){
  return hash([campaign.revision,campaign.mode,campaign.game,campaign.region,campaign.name,
    db.get('SELECT MAX(id) AS id FROM history WHERE campaign=?',campaign.id).id,
    db.get('SELECT MAX(rowid) AS id FROM guide_attachments WHERE campaign=?',campaign.id).id]);
}

function resetInto(db,old,region){
  const id=uid();
  db.run('INSERT INTO campaigns(id,profile,game,name,character,slot,mode,region,checkpoint,preferences) VALUES(?,?,?,?,?,?,?,?,?,?)',
    id,old.profile,old.game,old.name,old.character,old.slot,old.mode,region,'{}',json(old.preferences));
  db.run('INSERT INTO actors VALUES(?,?,?,?)',id,'primary',old.character,old.slot);
  db.run('UPDATE guide_instructions SET scope=? WHERE scope=? AND profile=?',id,old.id,old.profile);
  db.run('UPDATE phase4c_memory SET campaign=?,supersedes=NULL WHERE campaign=? AND kind=?',id,old.id,'preference');
  db.run('UPDATE guide_attachments SET campaign=?,applied=NULL WHERE campaign=?',id,old.id);
  for(const prefix of retainedSettings){
    const value=db.setting(prefix+old.id);
    if(value!==null)db.set(prefix+id,value);
  }
  const whole=db.setting('phase4c.whole-guide.'+old.id);
  if(whole?.sections?.some(section=>section.published?.length)){
    db.set('phase4c.whole-guide.'+id,{
      whole:true,section:whole.section,goal:whole.goal,state:'complete',exhaustive:false,at:Date.now(),current:null,workId:null,
      gaps:whole.gaps??[],sections:whole.sections.filter(section=>section.published?.length)
        .map(({id,title,group,topic,published,gaps,state})=>({id,title,group,topic,published,gaps,state:state==='review'?'review':'ready'})),
    });
  }
  const library='guide.library.'+old.profile;
  const saved=db.setting(library,{pinned:[],recent:[]});
  for(const key of ['pinned','recent'])saved[key]=saved[key].map(value=>value===old.id?id:value);
  db.set(library,saved);
  replaceRun(db,old.id,id);
  const campaign=db.campaign(old.profile,id);
  recordAdventureStart(db,campaign);
  return campaign;
}

const tablesWith=(db,column)=>db.all("SELECT name FROM sqlite_master WHERE type='table'").map(row=>row.name)
  .filter(name=>db.all('PRAGMA table_info("'+name+'")').some(row=>row.name===column));

function eraseGame(db,game){
  if(db.get('SELECT 1 FROM campaigns WHERE game=?',game))return;
  const tables=tablesWith(db,'game').filter(name=>name!=='campaigns');
  if(tables.includes('guide_checklists')){
    for(const table of tablesWith(db,'list').filter(name=>name.startsWith('guide_checklist_')))
      db.run('DELETE FROM '+table+' WHERE list IN (SELECT id FROM guide_checklists WHERE game=?)',game);
    db.run('DELETE FROM guide_checklists WHERE game=?',game);
  }
  if(db.setting('guide.tracker.build.'+game)||tables.some(name=>db.get('SELECT 1 FROM "'+name+'" WHERE game=?',game)))return;
  db.run('DELETE FROM meta WHERE instr(key,?)>0',game);
  db.run('DELETE FROM games WHERE id=?',game);
}

function eraseProgress(db,adventure,{restart}){
  const {id,profile,game}=adventure;
  db.run('PRAGMA defer_foreign_keys=ON');
  db.run('DELETE FROM guide_attachment_review WHERE attachment IN (SELECT id FROM guide_attachments WHERE campaign=?)',id);
  db.run('DELETE FROM guide_section_messages WHERE message IN (SELECT id FROM history WHERE campaign=?)',id);
  db.run('DELETE FROM guide_message_sources WHERE message IN (SELECT id FROM history WHERE campaign=?)',id);
  const tracker=db.all('SELECT value FROM meta WHERE key GLOB ?', 'guide.tracker.'+id+'.*');
  const jobIds=[...new Set(tracker.flatMap(row=>{
    const job=JSON.parse(row.value)?.job?.id;
    return typeof job==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(job)?[job]:[];
  }))];
  for(const table of tablesWith(db,'campaign'))db.run('DELETE FROM "'+table+'" WHERE campaign=?',id);
  db.run('DELETE FROM guide_instructions WHERE profile=? AND scope=?',profile,id);
  const currentKey=db.setting('phase4c.generation-current.'+id);
  const buckets=db.setting('phase4c.generation-index.'+id,[]);
  for(const key of new Set([currentKey,...buckets])){
    if(typeof key==='string'&&/^phase4c\.generation\.[a-f0-9]{64}$/u.test(key)){
      for(const suffix of ['','.study','.prepared'])db.run('DELETE FROM meta WHERE key=?',key+suffix);
    }
  }
  db.run('DELETE FROM meta WHERE instr(key,?)>0',id);
  if(jobIds.length)db.set('phase4c.tracker-cleanup.'+id,jobIds);
  if(!restart){
    const library='guide.library.'+profile;
    const saved=db.setting(library,{pinned:[],recent:[]});
    db.set(library,{pinned:saved.pinned.filter(item=>item!==id),recent:saved.recent.filter(item=>item!==id)});
  }
  db.run('DELETE FROM campaigns WHERE id=? AND profile=?',id,profile);
  if(!restart)eraseGame(db,game);
}

export function adventureLifecycle(db,{retireTracker,stopWriting}={}){
  const confirming=new Map();
  const cleanup=async campaign=>{
    const key='phase4c.tracker-cleanup.'+campaign;
    const ids=db.setting(key);
    if(!ids||!retireTracker)return;
    try{
      await Promise.all(ids.map(retireTracker));
      db.run('DELETE FROM meta WHERE key=?',key);
    }catch{ }
  };
  for(const {key} of db.all("SELECT key FROM meta WHERE key GLOB 'phase4c.tracker-cleanup.*'"))
    void cleanup(key.slice('phase4c.tracker-cleanup.'.length));
  return async function handle({input,actor,sessionKey,output,retireAdventure}){
    if(!['guide.lifecycle.prepare','guide.lifecycle.commit'].includes(input.op))return false;
    const campaign=db.campaign(actor.id,input.campaign);
    demand(['delete','restart'].includes(input.action),'guide_lifecycle','Choose Delete guide or Start over.');
    if(input.op==='guide.lifecycle.prepare'){
      const now=Date.now();
      for(const [key,intent] of confirming)if(intent.expires<=now)confirming.delete(key);
      const id=uid(), original=db.setting(startKey(campaign.id));
      confirming.set(sessionKey,{id,action:input.action,campaign:campaign.id,profile:actor.id,original,
        revision:version(db,campaign),expires:now+120_000});
      output(200,{id,name:campaign.name,startingArea:original??campaign.region,knownStartingArea:Boolean(original)});
      return true;
    }
    const intent=confirming.get(sessionKey);
    demand(input.confirmed===true&&intent?.id===input.confirmation&&intent?.action===input.action&&
      intent?.campaign===campaign.id&&intent?.profile===actor.id&&intent.expires>Date.now()&&intent.revision===version(db,campaign),
      'guide_confirmation',expiredMessage,409);
    const restart=input.action==='restart';
    const region=restart?text(input.startingArea??intent.original,'Starting area',200):null;
    confirming.delete(sessionKey);
    const replacement=db.tx(()=>{
      const current=db.campaign(actor.id,campaign.id);
      demand(intent.revision===version(db,current),'guide_confirmation',expiredMessage,409);
      stopWriting?.(campaign.id);
      const next=restart?resetInto(db,current,region):null;
      eraseProgress(db,current,{restart});
      return next;
    });
    retireAdventure?.(actor.id,campaign.id);
    void cleanup(campaign.id);
    output(200,{action:input.action,campaign:replacement?.id??null});
    return true;
  };
}
