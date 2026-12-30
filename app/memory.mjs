// What the guide remembers about a playthrough, and how the player corrects it.
import { readFileSync } from 'node:fs';
import { demand, json, hash, normalize, text } from '../base/contracts.mjs';
import { relevantInstructions } from '../base/customizations.mjs';
import { saveSection } from './workspace.mjs';

const rules = new Map(JSON.parse(readFileSync(new URL('../base/ground-rules.json',import.meta.url))).rules.map(r=>[r.id,r]));
const baseRules = ['GGC-001','GGC-002','GGC-005','GGC-006','GGC-022','GGC-041','GGC-043','GGC-044','GGC-046'];
const omit = new Set('a about after and any can did for from have how into just more please should that the this was what when where which will with would you your before there then really remember said say told choose want were already'.split(' '));
export const words = value => [...new Set((String(value).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)??[]).filter(token=>!omit.has(token)))].slice(0,12);
const memoryKinds=new Set(['preference','correction','decision','campaign fact','note']);
const topics=[
  ['equipment','equip','gear','loadout','weapon','armor','armour','shield','defense','defence'],
  ['resources','resource','stock','inventory','materials','ingredients','supplies'],
  ['route','navigation','directions','path','way','entrance'],
  ['optional','sidequest','collectible','completion','completionist','checklist','extra'],
  ['checkpoint','resume','continue','savepoint','stopped'],
  ['preference','prefer','favorite','favourite','like'],
  ['spoiler','reveal','surprise','blind','hint','foreshadow'],
];
function concepts(value){
  const tokens=new Set((normalize(value).match(/[\p{L}\p{N}]{3,}/gu)??[]).map(token=>token.length>4&&token.endsWith('s')?token.slice(0,-1):token));
  for(const family of topics)if(family.some(token=>tokens.has(token)))tokens.add('topic:'+family[0]);
  return tokens;
}

export function installMemory(db){
  db.run(`CREATE TABLE IF NOT EXISTS phase4c_memory(
    id INTEGER PRIMARY KEY,campaign TEXT NOT NULL REFERENCES campaigns(id),kind TEXT NOT NULL,subject TEXT NOT NULL,
    label TEXT NOT NULL,value TEXT NOT NULL,aliases TEXT NOT NULL,supersedes INTEGER REFERENCES phase4c_memory(id),
    at INTEGER NOT NULL)`);
  db.run('CREATE INDEX IF NOT EXISTS phase4c_memory_subject ON phase4c_memory(campaign,kind,subject,id DESC)');
  db.run(`CREATE TABLE IF NOT EXISTS guide_message_sources(
    message INTEGER PRIMARY KEY REFERENCES history(id), citations TEXT NOT NULL, attachment TEXT)`);
}

export function currentMemory(db,campaign,query=''){
  const keys=concepts(query);
  const rows=db.all(`SELECT m.* FROM phase4c_memory m WHERE m.campaign=? AND NOT EXISTS (
    SELECT 1 FROM phase4c_memory n WHERE n.campaign=m.campaign AND n.kind=m.kind AND n.subject=m.subject AND n.id>m.id)
    ORDER BY m.id DESC`,campaign);
  return rows.map(({id,kind,label,value,aliases,supersedes,at})=>{
    const names=JSON.parse(aliases);
    const subjects=concepts([label,...names].join(' ')), details=concepts(value);
    const relevance=[...keys].filter(word=>!omit.has(word)).reduce((score,word)=>
      score+(subjects.has(word)?3:details.has(word)?1:0),0);
    return {id,kind,label,value,aliases:names,supersedes,at,relevance};
  }).filter(row=>!query||row.relevance>0).sort((a,b)=>b.relevance-a.relevance||b.id-a.id);
}

export function recordMemory(db,profile,campaign,input){
  db.campaign(profile,campaign);
  demand(memoryKinds.has(input.kind),'memory_kind','Choose a type of player memory.');
  const label=text(input.subject,'Memory subject',160), subject=normalize(label);
  const value=text(input.value,'Confirmed memory',6000);
  const aliases=input.aliases??[];
  demand(Array.isArray(aliases)&&aliases.length<=12,'memory_aliases','Supply related terms for this memory.');
  const names=[...new Set(aliases.map(alias=>text(alias,'Related term',100)))];
  return db.tx(()=>{
    const previous=db.get('SELECT id,value,aliases FROM phase4c_memory WHERE campaign=? AND kind=? AND subject=? ORDER BY id DESC LIMIT 1',
      campaign,input.kind,subject);
    if(input.expected!==undefined)demand((previous?.id??null)===input.expected,'memory_changed','This memory changed. Refresh before correcting it.',409);
    if(previous?.value===value&&previous.aliases===json(names))return {id:previous.id,unchanged:true};
    const id=Number(db.run('INSERT INTO phase4c_memory(campaign,kind,subject,label,value,aliases,supersedes,at) VALUES(?,?,?,?,?,?,?,?)',
      campaign,input.kind,subject,label,value,json(names),previous?.id??null,Date.now()).lastInsertRowid);
    db.run('UPDATE campaigns SET revision=revision+1 WHERE id=?',campaign);
    return {id,supersedes:previous?.id??null};
  });
}

export function memoryProposal(db,campaign,kind,subject,value,message){
  if(!memoryKinds.has(kind)||typeof value!=='string'||!value.trim()||value.length>200_000||
    typeof subject!=='string'||!subject.trim()||subject.length>2_000)return null;
  const sameSubject=currentMemory(db,campaign).find(row=>normalize(row.label)===normalize(subject)&&
    (row.kind===kind||kind==='correction'));
  const matches=currentMemory(db,campaign,subject+' '+message);
  const sameTopic=kind==='correction'?matches.find(row=>row.relevance>=3):null;
  const prior=sameSubject??sameTopic;
  const family=topics.find(group=>concepts(subject+' '+message).has('topic:'+group[0]));
  return {kind:prior?.kind??kind,subject:prior?.label??subject,value,
    aliases:[...new Set([...(prior?.aliases??[]),...(family?.slice(0,6)??[])])].slice(0,12),expected:prior?.id??null};
}

export function explicitMemory(message){
  const match=message.match(/^(?:please\s+)?(?:remember(?:\s+that)?|save this(?: preference| decision)?[,:]?|note(?:\s+that)?)\s+(.+)/is);
  if(!match||/\?\s*$/.test(match[1])||/^(?:what|where|when|whether|how|why|which)\b/i.test(match[1]))return null;
  const value=match[1].trim();
  const family=topics.find(group=>group[0]!=='preference'&&concepts(value).has('topic:'+group[0]));
  const kind=/^(?:actually|correction)\b/i.test(value)?'correction':
    /\b(?:i prefer|i like|i avoid|i want|my preference)\b/i.test(value)?'preference':
      /\b(?:i decided|we decided|we agreed)\b/i.test(value)?'decision':'note';
  const subject=family?.[0]??words(value).slice(0,5).join(' ');
  return subject?{kind,subject,value}:null;
}

export function memoryEvidence(ctx,rows){
  for(const row of rows){
    const id='session:memory:'+row.id;
    ctx.evidence.set(id,{id,row:null,memory:true,fact:'Player-confirmed '+row.kind+' about '+row.label+'. '+row.value,
      provenance:{basis:'Player-confirmed campaign memory',supersedes:row.supersedes}});
  }
}

export function memoryFor(db,campaign,query, subjects=[]) {
  const keys=[...new Set([...words(query),...subjects.flatMap(words)])].slice(0,300);
  const relevant=keys.length?db.all(`
    SELECT h.id, h.role, h.kind, h.body, count(*) AS relevance
    FROM history h JOIN json_each(?) t ON instr(lower(h.body),t.value)>0
    WHERE h.campaign=? AND h.kind NOT LIKE '%decision-shadow%'
    GROUP BY h.id ORDER BY relevance DESC,h.id DESC LIMIT 12`,json(keys),campaign):[];
  const important=db.all(`SELECT id,role,kind,body FROM history WHERE campaign=? AND
    kind IN ('correction','scope','phase4c.confirmed','defer','defer.clear') AND id IN (
      SELECT id FROM (SELECT id,row_number() OVER (PARTITION BY kind ORDER BY id DESC) AS rank
        FROM history WHERE campaign=?) WHERE rank<=3)
      ORDER BY id`,campaign,campaign);
  const recent=db.all(`SELECT id,role,kind,body FROM history
    WHERE campaign=? AND (kind LIKE 'phase4b.%' OR kind LIKE 'phase4c.%') ORDER BY id DESC LIMIT 6`,campaign);
  const all=new Map([...recent,...relevant,...important].map(row=>[row.id,row]));
  const essential=new Set(important.map(row=>row.id));
  for(const row of relevant)if (['correction','scope','defer','defer.clear','phase4c.confirmed'].includes(row.kind))essential.add(row.id);
  return [...all.values()].sort((a,b)=>a.id-b.id).map(({id,role,kind,body})=>({id,role,kind,body,required:essential.has(id)}));
}

export function rememberTurn(db,campaign,message,response) {
  const structure={
    text:response.text, communication:response.communication, facts:response.facts.map(({id,fact})=>({id,fact})),
    question:response.question, checkpoint:response.checkpoint,
    actions:response.plan?.actions??[], blockers:response.plan?.blockers??[],warnings:response.plan?.warnings??[],
    confirmation:response.confirmation??null,customizations:response.customizations??null,checkpointGuide:response.checkpointGuide??null,
    ...(response.research?.outcome?{research:response.research,transport:response.transport}:{}),
    ...(response.attachment?{attachment:response.attachment}:{}),
  };
  const prose=[structure.text,...(structure.communication??[]).map(item=>item.text),
    ...structure.facts.map(item=>item.fact),structure.question].filter(Boolean).join('\n');
  db.tx(()=>{
    const section=saveSection(db,campaign,message,response);
    if(section){response.documentSection=section;structure.documentSection=section;}
    db.history(campaign,'player',response.intent==='page-chat'?'phase4c.page-chat':'phase4c.message',message);
    const guideMessage=db.history(campaign,'guide','phase4c.'+response.intent,prose||'Guidance in the verified route.');
    if(section)db.run('INSERT INTO guide_section_messages VALUES(?,?)',guideMessage,json(section));
    if(response.research?.outcome||response.attachment){
      const citations=(structure.communication??[]).flatMap(part=>part.citations??[])
        .filter(item=>typeof item.url==='string'&&item.url.startsWith('https://'));
      db.run('INSERT INTO guide_message_sources VALUES(?,?,?)',guideMessage,json(citations),
        response.attachment?json(response.attachment):null);
    }
    db.run('INSERT INTO phase4c_transcripts(campaign,request,response,created) VALUES(?,?,?,?)',campaign,message,json(structure),Date.now());
  });
}

export function makePackets(ctx,message,history,{casual=false,packetBytes=9000,totalBytes=40000}={}) {
  const current=ctx.snap.campaign;
  const evidence=[...ctx.evidence.values()];
  const mandatory=casual?[]:ctx.snap.scope.filter(row=>row.inScope&&row.priority==='mandatory');
  const ids=new Set(casual?['GGC-046']:baseRules);
  if(!casual&&ctx.rows.some(row=>row.spec.costs.length||row.spec.discounts?.length))ids.add('GGC-007');
  if(!casual&&ctx.rows.some(row=>row.spec.rewards.length))ids.add('GGC-009');
  const turn={message,historicalRecordsAreNotCurrentEvidence:true,preference:current.preferences,
    checkpoint:ctx.focus,mode:current.mode,location:current.region};
  if(ctx.attachment)turn.attachment={name:ctx.attachment.name,purpose:ctx.attachment.purpose,
    passed:ctx.attachment.supplied.length,total:ctx.attachment.totalChunks};
  const messageParts=[];
  const split=(key,value)=>{
    const characters=Math.max(1,Math.floor((packetBytes-100)/6));
    const sequence=Array.from(value), result=[];
    for(let start=0;start<sequence.length;start+=characters){
      result.push({key:key+':'+result.length,value:sequence.slice(start,start+characters).join(''),required:true});
    }
    return result;
  };
  if(Buffer.byteLength(json({key:'turn',value:turn}))+2>packetBytes){
    messageParts.push(...split('player-message',message));
    turn.message=null;
    turn.messageParts=messageParts.length;
  }
  const customizations=ctx.customizations&&!casual?relevantInstructions(ctx.customizations):[];
  const instructionEntries=customizations.flatMap(row=>{
    const key='guide-instruction:'+row.id;
    if(Buffer.byteLength(json({key,value:row}))+2<=packetBytes)return [{key,value:row,required:true}];
    const parts=split(key+':text',row.instruction);
    return [{key,value:{...row,instruction:null,instructionParts:parts.length},required:true},...parts];
  });
  const entries=[
    {key:'turn',value:turn,required:true},...messageParts,
    ...(instructionEntries.length?[{key:'guide-instruction-revision',value:ctx.customizations.revision,required:true},...instructionEntries]:[]),
    ...[...ids].map(id=>({key:id,value:rules.get(id)?.validationCriteria,required:true})),
    ...mandatory.map(row=>({key:'required:'+row.id,value:{id:row.id,status:row.availability.state,
      channels:row.channels,why:row.availability.reason??null,prerequisites:row.spec.requirements},required:true})),
    ...(!casual?ctx.rows.map(row=>({key:'candidate:'+row.id,value:{
      id:row.id,title:row.title,state:row.availability.state,channels:row.channels,inScope:row.inScope,
      ...(row.spec.availability?{storyAvailability:{reason:row.availability.reason??null,reset:row.availability.reset??null,
        repeatability:row.availability.repeatability??null,evidence:row.availability.evidence??null}}:{}),
      costs:row.spec.costs,rewards:row.spec.rewards,priority:row.priority,
    },required:row.inScope&&row.priority==='mandatory'&&row.availability.state==='ELIGIBLE'})):[]),
    ...(!casual?evidence.map(item=>({key:'fact:'+item.id,value:{id:item.id,fact:item.fact,quantity:item.quantity,condition:item.condition,
      attachment:item.attachment,...(item.research?{publicSource:item.source,field:item.field,subject:item.subject,
        variantMatched:item.variantMatched,authoritative:item.pinned}:{})},
      required:item.memory===true||item.attachment===true||item.research===true})):[]),
    ...history.map(row=>({key:'history:'+row.id,value:row,required:row.required})),
  ];
  const batches=[],included=[],excluded=[];
  let packet=[],used=0,paid=0;
  for(const row of [...entries.filter(item=>item.required),...entries.filter(item=>!item.required)]) {
    const value={key:row.key,value:row.value};
    const bytes=Buffer.byteLength(json(value))+2;
    if(bytes>packetBytes||paid+bytes>totalBytes){
      demand(!row.required,'required_context_overflow','This request exceeds the bounded mandatory context. Narrow the route before using model guidance.',409);
      excluded.push(row.key); continue;
    }
    if(used+bytes>packetBytes){batches.push(packet);packet=[];used=0;}
    packet.push(value);included.push(row.key);paid+=bytes;used+=bytes;
  }
  if(packet.length)batches.push(packet);
  const required=entries.filter(row=>row.required).map(row=>row.key);
  const retained=new Set(included);
  demand(required.every(key=>retained.has(key)),'required_context_missing','A mandatory record was excluded.',500);
  return {batches, manifest:{digest:hash(batches),required,included,excluded,
    ...(instructionEntries.length?{instructions:{revision:ctx.customizations.revision,ids:customizations.map(row=>row.id)}}:{}),
    partitions:batches.map((rows,index)=>({
    index,records:rows.length,bytes:Buffer.byteLength(json(rows)),
  })),casual}, evidence:new Map(evidence.filter(row=>retained.has('fact:'+row.id)).map(row=>[row.id,row]))};
}
