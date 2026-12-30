// The instructions a player gives their guide, with all older versions.
import { decode, demand, hash, json, normalize, text, uid } from './contracts.mjs';

const occasions=['throughout','departure'];
const purposes=['guidance','recommendation','personal goal'];

export function installCustomizations(db){
  db.run(`CREATE TABLE IF NOT EXISTS guide_instructions (
    profile TEXT NOT NULL REFERENCES profiles(id), scope TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
    previous INTEGER, data TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(profile,scope,id,revision)
  )`);
}

const defaultsKey=campaign=>'guide.use-defaults.'+campaign;
const latest=(db,profile,scope)=>db.all(`SELECT id,revision,previous,data,at FROM guide_instructions AS row
  WHERE profile=? AND scope=? AND revision=(SELECT MAX(revision) FROM guide_instructions
    WHERE profile=row.profile AND scope=row.scope AND id=row.id)
  ORDER BY at,id`,profile,scope).map(({data,...row})=>({...decode(data),...row}));
const current=row=>row.state!=='removed';
const optional=(value,label,limit)=>typeof value==='string'&&!value.trim()||value===undefined||value===null?'':text(value,label,limit);

export function resolveInstructions(db,profile,campaign){
  const defaults=Boolean(db.setting(defaultsKey(campaign)));
  const personal=defaults?latest(db,profile,'personal').filter(current):[];
  const guide=latest(db,profile,campaign).filter(current);
  const overrides=new Set(guide.map(row=>row.overrides).filter(Boolean));
  const settings=[...personal.filter(row=>!overrides.has(row.id)).map(row=>({...row,origin:'personal default'})),
    ...guide.map(row=>({...row,origin:row.overrides?'guide override':'this guide'}))];
  const active=settings.filter(row=>row.state==='active');
  return {useDefaults:defaults,active,revision:hash(active.map(row=>[row.id,row.revision]).sort((a,b)=>a[0].localeCompare(b[0])))};
}

export function instructionView(db,profile,campaign){
  db.campaign(profile,campaign);
  const read=scope=>latest(db,profile,scope);
  const history=db.all('SELECT scope,id,revision,previous,data,at FROM guide_instructions WHERE profile=? AND scope IN (?,?) ORDER BY at DESC,revision DESC',
    profile,campaign,'personal').map(({data,...row})=>({...decode(data),...row}));
  return {...resolveInstructions(db,profile,campaign),guide:read(campaign).filter(current),personal:read('personal').filter(current),history};
}

export function setPersonalDefaults(db,profile,campaign,enabled){
  db.campaign(profile,campaign);
  demand(typeof enabled==='boolean','instruction_defaults','Choose whether to use personal defaults.');
  db.set(defaultsKey(campaign),enabled);
  return resolveInstructions(db,profile,campaign);
}

export function saveInstruction(db,profile,campaign,input,{transaction=true}={}){
  db.campaign(profile,campaign);
  demand(['personal','guide'].includes(input.scope),'instruction_scope','Choose personal defaults or this guide.');
  const scope=input.scope==='personal'?'personal':campaign;
  const id=input.id??uid();
  const save=()=>{
    const existing=latest(db,profile,scope).find(row=>row.id===id);
    demand(input.id===undefined||existing&&current(existing),'instruction_missing','This instruction is no longer available.',404);
    if(typeof input.expected==='number')demand((existing?.revision??0)===input.expected,
      'instruction_changed','This instruction changed. Refresh before saving.',409);
    const overrides=existing?existing.overrides:input.overrides??null;
    if(overrides&&!existing){
      const base=latest(db,profile,'personal').find(row=>row.id===overrides&&current(row));
      demand(scope!=='personal'&&base,'instruction_override','Choose one of your own personal defaults to override.',409);
      demand(!latest(db,profile,scope).some(row=>current(row)&&row.overrides===overrides),
        'instruction_override','This guide already has an override for that default.',409);
    }
    const state=input.state??existing?.state??'active';
    demand(['active','disabled','removed'].includes(state)&&(state!=='removed'||existing),
      'instruction_state','Choose an active, disabled or existing removable instruction.');
    const instruction=input.instruction??existing?.instruction;
    demand(typeof instruction==='string'&&instruction.trim(),'instruction_text','Enter the standing instruction.');
    const data={title:text(input.title??existing?.title,'Instruction name',160),
      instruction:instruction.trim(),
      occasion:input.occasion??existing?.occasion??'throughout',purpose:input.purpose??existing?.purpose??'guidance',
      area:optional(input.area??existing?.area,'Area name',180),topic:optional(input.topic??existing?.topic,'Research subject',160),
      overrides,state};
    demand(occasions.includes(data.occasion)&&purposes.includes(data.purpose),
      'instruction_applicability','Choose when this instruction applies and how it should be presented.');
    const revision=(existing?.revision??0)+1;
    db.run('INSERT INTO guide_instructions VALUES(?,?,?,?,?,?,?)',profile,scope,id,revision,existing?.revision??null,json(data),Date.now());
    return {...data,id,revision,previous:existing?.revision??null,scope:input.scope};
  };
  return transaction?db.tx(save):save();
}

export function isDeparture(row){
  return row?.category==='transition'||row?.spec?.departure===true;
}

export function instructionCoverage(resolution,{area,occasion='unknown',advice=[],target}={}){
  return {revision:resolution.revision,rows:resolution.active.map(({id,revision,title,instruction,topic,area:limit,purpose,occasion:when,origin})=>{
    let applicability='applies';
    if(limit&&area&&normalize(limit)!==normalize(area)||when==='departure'&&occasion==='ordinary')applicability='elsewhere';
    else if(limit&&!area||when==='departure'&&occasion==='unknown')applicability='when relevant';
    const facts=applicability==='applies'&&topic?advice.filter(row=>normalize(row.topic)===normalize(topic)&&
      typeof row.statement==='string'&&row.statement.trim()&&(row.sourceRef?.url||row.fixture===true)): [];
    if(applicability==='applies'&&occasion==='ordinary'&&topic&&target&&!facts.length){
      const meaningful=normalize(topic).match(/[\p{L}\p{N}]{3,}/gu)??[];
      const contents=normalize(target);
      if(meaningful.length&&!meaningful.some(token=>contents.includes(token)))applicability='when relevant';
    }
    const states=new Set(facts.map(row=>normalize(row.statement)));
    const guidance=states.size===1?facts[0]:null;
    const status=applicability==='elsewhere'?'outside this step':applicability==='when relevant'?'waiting for the relevant step':
      guidance?'included':topic?(facts.length?'conflicting evidence':'needs verified guidance'):'ready for authoring';
    return {id,revision,title,instruction,topic,purpose,origin,occasion:when,area:limit,applicability,status,
      ...(guidance?{guidance:{text:guidance.statement,source:guidance.sourceRef??null,fixture:guidance.fixture===true}}:{})};
  })};
}

export function relevantInstructions(coverage){
  return coverage.rows.filter(row=>row.applicability!=='elsewhere');
}

function conversationalSettings(message){
  const normalized=message.trim().replace(/[.!]+$/u,'');
  if(normalized.includes('?'))return null;
  const edit=normalized.match(/^change\s+(?:the\s+)?(?:guide\s+)?(?:customization|rule|instruction)\s+["“](.+?)["”]\s+to\s*:?\s+(.+)$/is);
  if(edit)return {name:edit[1],body:edit[2]};
  const stop=normalized.match(/^(?:please\s+)?(?:disable|turn off|stop using)\s+(?:the\s+)?(?:guide\s+)?(?:customization|rule|instruction)\s+["“](.+?)["”]$/is);
  if(stop)return {name:stop[1],disabled:true};
  const add=normalized.match(/^(?:please\s+)?(?:from now on(?:\s+in this (?:guide|adventure))?\s*[, :]\s*|for this (?:guide|adventure),\s*(?=always\b|never\b)|(?=always\b|never\b))(.+)$/is);
  if(!add||!/(?:\binclude\b|\bshow\b|\badd\b|\bgive me\b|\btell me\b|\bmention\b|\bkeep\b|\buse\b|\btrack\b|\bavoid\b|\bsuggest\b|\bfocus\b|\blist\b|\bassume\b|\bskip\b|\bprioritize\b|\bexplain\b|\bwarn\b|\bremind\b)/i.test(add[1]))return null;
  return {body:add[1]};
}

export function isStandingChange(message){return Boolean(conversationalSettings(message));}

export function applyStandingChange(db,profile,campaign,message){
  const request=conversationalSettings(message);
  if(!request)return null;
  const guide=latest(db,profile,campaign).filter(current);
  const selected=request.name?guide.find(row=>normalize(row.title)===normalize(request.name)):null;
  if(request.name&&!selected)return {missing:request.name};
  if(request.disabled)return saveInstruction(db,profile,campaign,{id:selected.id,expected:selected.revision,scope:'guide',state:'disabled'});
  const body=request.body;
  const atDeparture=/\bbefore (?:leaving|exiting|departing)|\bat (?:each|every|an?) (?:area )?(?:departure|exit)\b/i.test(body);
  const subject=body.match(/\b(?:include|show|give me|mention|list)\s+(?:a |an |the )?(.+?)(?=\s+(?:before|whenever|when|at each|at every|for each|for every|in each)\b|$)/i)?.[1];
  const title=selected?.title??(subject&&subject.length<=160?subject:body.split(/\s+/u).slice(0,6).join(' '));
  const match=selected??guide.find(row=>normalize(row.title)===normalize(title));
  const purpose=/\b(?:personal goal|my goal|aim for)\b/i.test(body)?'personal goal':
    /\brecommend(?:ed|ations?)?\b/i.test(body)?'recommendation':'guidance';
  return saveInstruction(db,profile,campaign,{scope:'guide',id:match?.id,expected:match?.revision,title,instruction:body,
    state:'active',occasion:atDeparture?'departure':selected?.occasion??'throughout',purpose,
    topic:subject&&subject.length<=160?subject:selected?.topic??''});
}
