// Keeps the pages, the place where somebody stopped reading, and what is shown now.
import { decode, demand, hash, json, text, MODES } from '../base/contracts.mjs';

export function installWorkspace(db){
  db.run(`CREATE TABLE IF NOT EXISTS guide_sections (
    campaign TEXT NOT NULL REFERENCES campaigns(id), id TEXT NOT NULL, revision INTEGER NOT NULL,
    title TEXT NOT NULL, chapter TEXT NOT NULL, objective TEXT, content TEXT NOT NULL, digest TEXT NOT NULL, saved INTEGER NOT NULL,
    PRIMARY KEY(campaign,id,revision)
  )`);
  db.run(`CREATE TABLE IF NOT EXISTS guide_section_messages (
    message INTEGER PRIMARY KEY REFERENCES history(id), section TEXT NOT NULL
  )`);
}

export const wholeGuideKey=campaign=>'phase4c.whole-guide.'+campaign;

export function savedWholeChapter(db,campaign,id){
  const guide=db.setting(wholeGuideKey(campaign));
  const chapter=typeof id==='string'&&guide?.sections?.find(row=>row.id===id);
  demand(chapter?.reader,'guide_section','Choose a readable chapter from this adventure.',404);
  return {guide,chapter};
}

export function readerPassage(reader,anchor){
  if(anchor==='entry'||anchor==='discoveries')return reader[anchor];
  const route=typeof anchor==='string'&&/^route-(\d{1,4})$/u.exec(anchor);
  return route?reader.route?.[Number(route[1])]:null;
}

const positionKey=(campaign,mode)=>'guide.reader.'+campaign+'.'+mode;
const latest=(db,campaign,id)=>db.get('SELECT id,revision,title,chapter,objective,content,digest,saved FROM guide_sections WHERE campaign=? AND id=? ORDER BY revision DESC LIMIT 1',campaign,id);

export const liveKey=campaign=>'guide.live.'+campaign;
export function sections(db,campaign){
  const rows=db.all(`SELECT id,revision,title,chapter,objective,digest,saved,json_extract(content,'$.kind') AS kind,
    json_extract(content,'$.area') AS area FROM guide_sections AS section WHERE campaign=?
    AND revision=(SELECT max(revision) FROM guide_sections WHERE campaign=section.campaign AND id=section.id)
    ORDER BY saved,rowid`,campaign);
  const order=new Map((db.setting(liveKey(campaign))?.list?.steps??[]).filter((step,n)=>step.page||!n).map((step,n)=>['live-'+(step.page?.id??0),n]));
  const live=rows.filter(row=>order.has(row.id)).sort((a,b)=>order.get(a.id)-order.get(b.id));
  return rows.map(row=>order.has(row.id)?live.shift():row);
}

export const pageNow=(db,campaign,id)=>{const live=db.setting(liveKey(campaign));return live?.took&&live.took===id?'live-1':id;};
export function findSection(db,campaign,id,revision){
  demand(typeof id==='string','guide_section','Choose an existing guide section.');
  const now=pageNow(db,campaign,id);
  if(now!==id){id=now;revision=undefined;}
  const row=revision===undefined?latest(db,campaign,id):db.get(
    'SELECT id,revision,title,chapter,objective,content,digest,saved FROM guide_sections WHERE campaign=? AND id=? AND revision=?',
    campaign,id,revision);
  demand(row,'guide_section','This guide section is unavailable.',404);
  return {...row,content:decode(row.content),history:db.all(
    'SELECT revision,saved FROM guide_sections WHERE campaign=? AND id=? ORDER BY revision DESC',campaign,id)};
}

export function saveSection(db,campaign,message,response){
  if(response.routeDocument){
    const {chapter,area,markdown,citations,page}=response.routeDocument;
    if(page){const row=latest(db,campaign,page);return {id:row.id,revision:row.revision,title:row.title,chapter:row.chapter,objective:row.objective};}
    const current=db.get('SELECT mode,region FROM campaigns WHERE id=?',campaign);
    if(!current||current.region!==chapter)return null;
    const title=markdown.match(/^#{1,6}\s+(.+)$/mu)?.[1]?.slice(0,1_000)??chapter;
    const latestPage=response.routeDocument.revise?db.get(`SELECT id FROM guide_sections WHERE campaign=? AND chapter=?
      AND json_extract(content,'$.kind')='interactive-prose' ORDER BY saved DESC,rowid DESC LIMIT 1`,campaign,chapter)?.id:null;
    const id=latestPage??'route-'+hash([chapter,title,markdown]).slice(0,20);
    return writeSection(db,campaign,{id,title,chapter,objective:response.checkpoint??null,
      content:{kind:'interactive-prose',markdown,citations,...(area?{area}:{})}});
  }
  if(!['plan','resume'].includes(response.intent)||
    !/\b(?:next|continue|resume|walk me through|walkthrough|where we left off)\b/i.test(message))return null;
  const guide=response.checkpointGuide;
  const actions=guide?[]:response.plan?.actions??[];
  const fallback=guide?.route[0]??guide?.preparation[0]??guide?.farming??actions[0];
  if(!fallback)return null;
  const title=guide?.stop?.title??fallback.title;
  const chapter=guide?.audit.area??fallback.region;
  const objective=guide?.stop?.objective??fallback.id;
  const id='section-'+hash([chapter,objective]).slice(0,20);
  const content=guide?{kind:'checkpoint',guide}:{kind:'walkthrough',actions,customizations:response.customizations??null,
    blockers:response.plan?.blockers??[],warnings:response.plan?.warnings??[]};
  return writeSection(db,campaign,{id,title,chapter,objective,content});
}

export function putLivePage(db,campaign,{id,title,chapter,area,markdown,citations,blocks}){
  const content={kind:'interactive-prose',markdown,citations,...(area?{area}:{}),...(blocks?{blocks}:{})},digest=hash(content),prior=latest(db,campaign,id);
  if(prior?.digest===digest)return false;
  if(prior)db.run('UPDATE guide_sections SET title=?,content=?,digest=? WHERE campaign=? AND id=? AND revision=?',title,json(content),digest,campaign,id,prior.revision);
  else db.run('INSERT INTO guide_sections VALUES(?,?,?,?,?,?,?,?,?)',campaign,id,1,title,chapter,null,json(content),digest,Date.now());
  return true;
}
export const dropLivePage=(db,campaign,id)=>db.run('DELETE FROM guide_sections WHERE campaign=? AND id=?',campaign,id);

function writeSection(db,campaign,{id,title,chapter,objective,content}){
  const guide=content.kind==='checkpoint'?content.guide:null;
  const digest=hash(guide?{...content,guide:{...guide,audit:{...guide.audit,checkedAt:null}}}:content);
  const prior=latest(db,campaign,id);
  if(prior?.digest===digest)return {id,revision:prior.revision,title,chapter,objective};
  const revision=(prior?.revision??0)+1;
  db.run('INSERT INTO guide_sections VALUES(?,?,?,?,?,?,?,?,?)',campaign,id,revision,title,chapter,objective,json(content),digest,Date.now());
  return {id,revision,title,chapter,objective};
}

export function readerPosition(db,campaign,mode){return db.setting(positionKey(campaign,mode));}

export function saveReaderPosition(db,profile,campaign,input){
  const row=db.campaign(profile,campaign);
  demand(MODES.includes(input.mode),'bad_mode','Choose a guide mode.');
  const chapter=input.chapter?text(input.chapter,'Chapter',2_000):null;
  const objective=input.objective??null;
  const section=input.section??null;
  const revision=input.revision??null;
  if(objective)demand(db.get('SELECT 1 FROM objectives WHERE game=? AND id=?',row.game,objective),
    'objective_missing','Choose an objective in the current guide.',404);
  if(section)findSection(db,campaign,section,revision??undefined);
  const numeric=value=>typeof value==='number'&&Number.isFinite(value)?Math.round(value):0;
  const position={chapter,objective,section,revision:section?revision:null,offset:numeric(input.offset),top:Math.max(0,numeric(input.top))};
  if(typeof input.readingAnchor==='string'&&/^(entry|discoveries|route-\d{1,4})$/u.test(input.readingAnchor))position.readingAnchor=input.readingAnchor;
  db.set(positionKey(campaign,input.mode),position);
  return position;
}

export function validateReference(db,profile,campaign,id){
  if(!id)return null;
  const row=db.campaign(profile,campaign);
  demand(typeof id==='string'&&db.get('SELECT 1 FROM objectives WHERE game=? AND id=?',row.game,id),
    'objective_missing','Choose an objective in this adventure.',404);
  return id;
}
