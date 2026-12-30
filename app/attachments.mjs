// Takes a file and keeps it with the adventure.
import { execFile } from 'node:child_process';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, demand, hash, json, normalize, stages, text, uid } from '../base/contracts.mjs';
import { resolveInstructions, saveInstruction } from '../base/customizations.mjs';
import { auditView, opportunities } from '../base/planner.mjs';
import { attachmentLinks, instructionHistory } from './attachment-reconcile.mjs';

const formats=new Set(['md','markdown','txt','csv','tsv','json','docx','xlsx','pdf','png','jpg','jpeg','webp','gif']);
const purposes=new Set(['reference','resume','build']);
const reader=fileURLToPath(new URL('./attachment-reader.py',import.meta.url));
const maxBytes=48*1024*1024;
const label={md:'Markdown guide or notes',markdown:'Markdown guide or notes',txt:'plain text notes',csv:'CSV spreadsheet',
  tsv:'tab-separated spreadsheet',json:'JSON data',docx:'Word document',xlsx:'Excel workbook',pdf:'PDF document',
  png:'PNG image',jpg:'JPEG image',jpeg:'JPEG image',webp:'WebP image',gif:'GIF image'};
const view=row=>({id:row.id,name:row.name,kind:row.kind,description:label[row.kind],purpose:row.purpose,
  size:row.size,digest:row.digest,at:row.at,applied:row.applied?decode(row.applied):null});
const shorten=(value,length)=>Array.from(value).slice(0,length).join('');

function appearance(kind,bytes){
  const prefix=bytes.subarray(0,12);
  if(kind==='pdf')return prefix.toString('latin1').startsWith('%PDF-');
  if(['docx','xlsx'].includes(kind))return prefix.toString('hex').startsWith('504b0304');
  if(kind==='png')return prefix.toString('hex').startsWith('89504e470d0a1a0a');
  if(['jpg','jpeg'].includes(kind))return prefix.toString('hex').startsWith('ffd8ff');
  if(kind==='gif')return prefix.toString('ascii').startsWith('GIF8');
  if(kind==='webp')return prefix.toString('ascii').startsWith('RIFF')&&prefix.toString('ascii').endsWith('WEBP');
  return true;
}

function parse(kind,bytes,signal,args=[]){
  return new Promise((resolve,reject)=>{
    const parser=execFile(process.env.GGC_ATTACHMENT_PYTHON??(process.platform==='win32'?'python':'python3'),['-I',reader,kind,...args],
      {signal,timeout:300_000,maxBuffer:400_000_000,windowsHide:true},(error,stdout)=>{
        if(signal?.aborted){reject(signal.reason);return;}
        if(error){resolve({error:['ENOENT',9009].includes(error.code)?'Reading attached files needs Python with pypdf and Pillow. The manual says how, under When something goes wrong. The original is saved.':
          'The file exceeded a parser limit or could not finish processing. The original is saved.'});return;}
        try{resolve(decode(stdout));}catch{resolve({error:'The parser did not return readable results. The original is saved.'});}
      });
    parser.stdin.on('error',()=>{});
    parser.stdin.end(bytes);
  });
}

function reviewRows(parsed){
  const rows=[];
  for(const entry of parsed.checks??[])if(entry.label?.trim())rows.push({type:'check',...entry});
  let fenced=false;
  for(const part of parsed.units){
    const lines=part.text.split('\n');
    for(const [offset,line] of lines.entries()){
      if(/^\s*(?:```|~~~)/u.test(line)){fenced=!fenced;continue;}
      if(fenced)continue;
      const check=line.match(/^\s*[-*+]\s+\[([ xX?])\](?:\s+(.+))?\s*$/u);
      const field=line.match(/^\s*(?:[-*]\s+)?(?:\*\*)?(current area|current location|current checkpoint|standing instruction|preference|rule|correction)(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/iu);
      const locator=part.line?'Line '+(part.line+offset):part.label;
      if(check){
        const nearby=lines.slice(offset+1,offset+4).find(value=>value.trim());
        const next=nearby?.match(/^\s*\*\*(.+?)\*\*\s*$/u)?.[1];
        const label=check[2]?.trim()||next||'Unnamed checklist entry';
        const unavailable=/current selection unavailable/iu.test(label);
        rows.push({type:'check',label,state:check[1]==='?'||unavailable?null:check[1]!==' ',locator});
      }
      else if(field){
        const key=normalize(field[1]);
        rows.push({type:key.startsWith('current ')?'location':'instruction',label:field[2].trim(),kind:key,locator});
      }
    }
    const table=part.rows??[];
    const heading=table[0];
    const headings=Object.entries(heading??{}).map(([column,item])=>[
      Array.isArray(heading)?column:column.replace(/\d+$/u,''),normalize(item)]);
    const titleColumn=headings.find(([,item])=>/^(?:item|objective|name|task|collectible|title)$/u.test(item))?.[0];
    const stateColumn=headings.find(([,item])=>/^(?:status|complete|completed|done|checked|collected|found)$/u.test(item))?.[0];
    for(const [index,cells] of table.entries()){
      if(!Array.isArray(cells)&&(!titleColumn||!stateColumn)||index===0&&titleColumn&&stateColumn)continue;
      const find=column=>Object.entries(cells).find(([key])=>key.replace(/\d+$/u,'')===column)?.[1];
      const [name,checked]=Array.isArray(cells)?[cells[titleColumn??0],cells[stateColumn??1]]:[find(titleColumn),find(stateColumn)];
      const value=normalize(checked);
      if(name&&/^(?:yes|no|true|false|checked|unchecked|complete|completed|pending|unknown)$/u.test(value)){
        rows.push({type:'check',label:String(name),state:value==='unknown'?null:/^(?:yes|true|checked|complete|completed)$/u.test(value),
          locator:part.label+' · row '+(index+1)});
      }
    }
  }
  return rows.map((row,index)=>({...row,index}));
}

function fileChunks(units){
  return units.flatMap(unit=>unit.text.match(/[^]{1,1150}/gu)?.map((content,index)=>({label:unit.label+' · part '+(index+1),content}))??[]);
}

function positionConflicts(rows){
  const seen=new Map();
  for(const row of rows){
    const key=row.type==='location'&&row.kind!=='current checkpoint'?'current area':row.type==='check'?'check:'+normalize(row.label):null;
    if(!key)continue;
    if(!seen.has(key))seen.set(key,[]);
    seen.get(key).push(row);
  }
  return [...seen.values()].filter(rows=>new Set(rows.filter(row=>row.type==='location'||row.state!==null)
    .map(row=>row.type==='location'?normalize(row.label):row.state)).size>1).map(rows=>({
    subject:rows[0].type==='location'?'Current area':rows[0].label,
    entries:rows.map(({label,locator,state,index})=>({label,locator,state,index})),
  }));
}

function planImport(db,profile,campaign,parsed,confirmed=[]){
  const extracted=reviewRows(parsed), history=instructionHistory(extracted);
  const objectivesByTitle=new Map(), labels=new Set(extracted.filter(row=>row.type==='check').map(row=>normalize(row.label)));
  for(const row of labels.size?db.all('SELECT id,title,spec FROM objectives WHERE game=?',campaign.game):[]){
    const key=normalize(row.title);
    if(!labels.has(key))continue;
    const group=objectivesByTitle.get(key)??[];
    group.push(row);objectivesByTitle.set(key,group);
  }
  const instructions=resolveInstructions(db,profile,campaign.id).active;
  const current=new Map(db.observations(campaign.id).map(row=>[row.kind+'\n'+row.subject,row]));
  const used=new Set(confirmed);
  const disputed=new Set(positionConflicts(extracted).flatMap(group=>group.entries.map(entry=>entry.index)));
  const withConflict=row=>disputed.has(row.index)?'The file contains a different value elsewhere. Confirm this against your current game. ':'';
  const report=extracted.map(original=>{
    const row=history.get(original.index)??original;
    if(used.has(row.index))return {...row,eligible:false,note:'Confirmed in an earlier import review.'};
    if(row.type==='location')return {...row,eligible:row.label.length<=2_000&&row.kind!=='current checkpoint',
      note:row.kind==='current checkpoint'?'Saved as a reference. Confirm an actual current area to move the walkthrough.':withConflict(row)+'Use this only if it is your current area.'};
    if(row.type==='instruction'){
      if(row.supersededBy!==null)return {...row,eligible:false,note:'A later explicit correction replaces this file instruction.'};
      if(row.unresolved)return {...row,eligible:false,note:'The correction did not identify one earlier instruction. Review it manually.'};
      const duplicate=instructions.some(item=>normalize(item.instruction)===normalize(row.label));
      return {...row,eligible:!duplicate&&row.label.length<=200_000,note:duplicate?'Already saved in your guide.':'Adds a guide-only instruction when selected.'};
    }
    const matches=objectivesByTitle.get(normalize(row.label))??[];
    const criterion=matches.length===1?decode(matches[0].spec).criteria:null;
    const checks=criterion?.filter(item=>!item.actor)??[];
    const stage=criterion?.length===1&&checks.length===1?stages(checks[0].stage):null;
    const match=stage?{objective:matches[0].id,stage}:null;
    const existing=match&&current.get(stage+'\n'+match.objective);
    const existingState=existing?.state==='KNOWN'?existing.value:null;
    const eligible=Boolean(match)&&row.state===true&&!existing;
    const note=existing?'Existing progress kept. Review any disagreement in the guide.':eligible?withConflict(row)+'Exact objective match. Select only if you actually completed it.':
      row.state!==true?'Kept in the file review as pending or unknown.':'Kept as an unmatched checklist entry.';
    return {...row,eligible,note,match,existingState};
  });
  return report;
}

const mediaTypes={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',pdf:'application/pdf'};
function visualParts(row,parsed,{entire=false}={}){
  if((!entire&&!['reference','build'].includes(row.purpose))||parsed.inlineMedia===false)return [];
  if(row.kind==='pdf'){
    const count=parsed.units.length;
    if(count<=40)return count?[{id:'original',label:'Pages 1–'+count,kind:'original',start:0,count}]:[];
    return Array.from({length:Math.ceil(count/12)},(_,index)=>{
      const start=index*12, length=Math.min(count-start,12);
      return {id:'pdf:'+start,label:'Pages '+(start+1)+'–'+(start+length),kind:'pdf-part',start,count:length};
    });
  }
  if(Object.hasOwn(mediaTypes,row.kind))return [{id:'original',label:'Original image',kind:'original'}];
  return (parsed.visuals??[]).flatMap((name,index)=>/^(?:word|xl)\/media\/[^/]+\.(?:png|jpe?g|webp|gif)$/iu.test(name)?[
    {id:'image:'+index,label:'Embedded image '+(index+1),kind:'office-image',name},
  ]:[]);
}

export function attachmentHandlers(db){
  db.run(`CREATE TABLE IF NOT EXISTS guide_attachments(
    id TEXT PRIMARY KEY, campaign TEXT NOT NULL REFERENCES campaigns(id), digest TEXT NOT NULL, name TEXT NOT NULL,
    kind TEXT NOT NULL, at INTEGER NOT NULL, original BLOB NOT NULL, purpose TEXT, parsed TEXT, applied TEXT,
    UNIQUE(campaign,digest,name))`);
  db.run(`CREATE TABLE IF NOT EXISTS guide_attachment_review(
    attachment TEXT NOT NULL REFERENCES guide_attachments(id), part TEXT NOT NULL, status TEXT NOT NULL,
    at INTEGER NOT NULL, PRIMARY KEY(attachment,part))`);
  const columns='id,campaign,digest,name,kind,at,length(original) AS size,purpose,applied';
  const lookup=(campaign,id,fields=columns)=>{
    const item=db.get('SELECT '+fields+' FROM guide_attachments WHERE campaign=? AND id=?',campaign.id,typeof id==='string'?id:'');
    demand(item,'attachment_scope','This file is unavailable for this adventure.',404);
    return item;
  };
  async function handle({input,actor,output,signal}){
    if(!input.op?.startsWith?.('guide.attachment.'))return false;
    const profile=actor.id;
    const campaign=db.campaign(profile,input.campaign);
    if(input.op==='guide.attachment.list'){
      output(200,{files:db.all('SELECT '+columns+' FROM guide_attachments WHERE campaign=? ORDER BY at DESC',campaign.id).map(view)});return true;
    }
    if(input.op==='guide.attachment.upload'){
      const name=text(input.name,'File name',2_000), kind=extname(name).slice(1).toLowerCase();
      demand(formats.has(kind),'attachment_format','Choose Markdown, text, CSV, TSV, JSON, DOCX, XLSX, PDF or a common image file.',415);
      demand(typeof input.content==='string'&&input.content.length<=Math.ceil(maxBytes/3)*4&&
        /^[A-Za-z0-9+/]+={0,2}$/u.test(input.content),'attachment_size','Choose a file up to 48 MB.',413);
      const original=Buffer.from(input.content,'base64');
      demand(original.length&&original.length<=maxBytes&&original.toString('base64')===input.content,
        'attachment_size','Choose a nonempty file up to 48 MB.',413);
      demand(appearance(kind,original),'attachment_format','The file contents don’t match its filename format.',415);
      const digest=hash(original);
      const prior=db.get('SELECT id FROM guide_attachments WHERE campaign=? AND digest=? AND name=?',campaign.id,digest,name);
      const id=prior?.id??uid();
      if(!prior)db.run('INSERT INTO guide_attachments(id,campaign,digest,name,kind,at,original) VALUES(?,?,?,?,?,?,?)',
        id,campaign.id,digest,name,kind,Date.now(),original);
      output(200,view(lookup(campaign,id)));return true;
    }
    if(input.op==='guide.attachment.original'){
      const row=lookup(campaign,input.id,'name,original');
      output(200,{name:row.name,content:Buffer.from(row.original).toString('base64')});return true;
    }
    if(input.op==='guide.attachment.process'){
      demand(purposes.has(input.purpose),'attachment_intent','Choose how you want the guide to use this file.');
      const row=lookup(campaign,input.id,'id,kind,parsed,original,applied');
      demand(!row.applied||input.purpose==='resume','attachment_applied','This file already has a saved import review.',409);
      const parsed=row.parsed?decode(row.parsed):await parse(row.kind,row.original,signal);
      signal?.throwIfAborted();
      db.campaign(profile,campaign.id);
      if(parsed.error){output(200,{...view(lookup(campaign,row.id)),error:parsed.error});return true;}
      db.run('UPDATE guide_attachments SET purpose=?,parsed=? WHERE id=?',input.purpose,json(parsed),row.id);
      output(200,metadata(campaign,lookup(campaign,row.id),parsed));return true;
    }
    const row=lookup(campaign,input.id,columns+',parsed');
    const parsed=row.parsed?decode(row.parsed):null;
    demand(parsed,'attachment_intent','Confirm how you want to use this file before opening its contents.',409);
    if(input.op==='guide.attachment.review'){
      output(200,metadata(campaign,row,parsed));return true;
    }
    if(input.op==='guide.attachment.unit'){
      const part=parsed.units[input.unit];
      demand(Number.isSafeInteger(input.unit)&&part,'attachment_unit','Choose a file section from the review.',404);
      const start=input.offset??0;
      demand(Number.isSafeInteger(start)&&start>=0&&start<=part.text.length,'attachment_unit','Choose a valid reading position.');
      const content=part.text.slice(start,start+16_000);
      output(200,{label:part.label,text:content,links:part.links??[],next:start+content.length<part.text.length?start+content.length:null});
      return true;
    }
    if(input.op==='guide.attachment.apply'){
      demand(row.purpose==='resume','attachment_intent','Choose Import or resume before confirming guide changes.');
      const previous=row.applied?decode(row.applied):null;
      demand(db.setting('phase4c.library-campaign.'+campaign.id),'attachment_guide','Open a personal adventure to apply imported observations.',409);
      demand(Array.isArray(input.rows)&&input.rows.length&&input.rows.length<=50_000&&input.rows.every(Number.isSafeInteger),
        'attachment_selection','Select confirmed entries from your file.');
      const indices=[...new Set(input.rows)].sort((a,b)=>a-b);
      const receipt=hash([input.expected,indices]);
      if(previous?.batches?.includes(receipt)){output(200,previous);return true;}
      const changes=planImport(db,profile,campaign,parsed,previous?.confirmed);
      if(previous&&!previous.batches&&indices.every(index=>changes[index]&&!changes[index].eligible)){
        output(200,previous);return true;
      }
      demand(input.expected===importRevision(campaign),'attachment_changed','Your adventure has changed. Reopen the review before applying.',409);
      const selected=indices.map(index=>changes[index]);
      demand(selected.every(entry=>entry?.eligible)&&selected.filter(entry=>entry.type==='location').length<=1,
        'attachment_selection','Choose available entries and at most one current area.');
      const result=db.tx(()=>{
        const saved={id:row.id,location:previous?.location??null,observations:previous?.observations??0,instructions:previous?.instructions??0,
          confirmed:[...(previous?.confirmed??[]),...indices],batches:[...(previous?.batches??[]),receipt]};
        const seen=new Set();
        for(const entry of selected){
          if(entry.type==='location'){
            if(entry.label!==campaign.region)db.change(profile,campaign.id,{region:entry.label,
              checkpoint:{...campaign.checkpoint,objective:null,interrupted:null}},{transaction:false});
            saved.location=entry.label;
          }else if(entry.type==='instruction'){
            const key=normalize(entry.label);
            if(seen.has(key))continue;
            seen.add(key);
            saveInstruction(db,profile,campaign.id,{scope:'guide',title:shorten(entry.label,100),instruction:entry.label},
              {transaction:false});
            saved.instructions++;
          }else{
            const {objective,stage}=entry.match, key='attachment.'+row.id+'.'+hash([objective,stage]).slice(0,24);
            if(seen.has(key))continue;
            seen.add(key);
            db.observe(profile,campaign.id,{key,subject:objective,kind:stage,state:'KNOWN',value:true,
              note:'Confirmed imported checklist entry · '+row.name+' · '+entry.locator},{transaction:false});
            saved.observations++;
          }
        }
        db.run('UPDATE guide_attachments SET applied=? WHERE id=?',json(saved),row.id);
        return saved;
      });
      output(200,result);return true;
    }
    return false;
  }

  function importRevision(campaign){
    return hash([campaign.revision,resolveInstructions(db,campaign.profile,campaign.id).revision]);
  }
  function metadata(campaign,row,parsed){
    const recorded=new Map(db.all('SELECT part, status FROM guide_attachment_review WHERE attachment=?',row.id).map(item=>[item.part,item.status]));
    const parts=visualParts(row,parsed).map(({id,label,start,count})=>({id,label,start,count,status:recorded.get(id)??'unreviewed'}));
    return {...view(row),description:parsed.description,visuals:parsed.visuals??[],limits:parsed.limits??[],
      links:parsed.links??[],inlineMedia:parts.length>0,parts,conflicts:row.purpose==='resume'?positionConflicts(reviewRows(parsed)):[],units:parsed.units.map((unit,index)=>({index,label:unit.label,characters:unit.text.length})),
      entries:row.purpose==='resume'?planImport(db,campaign.profile,campaign,parsed,row.applied?decode(row.applied).confirmed:undefined):[],revision:importRevision(campaign)};
  }
  const analysisFingerprint=row=>hash(['whole-file-review-1',row.digest,row.purpose]);
  function analysisRevision(profile,campaign,id){
    const row=lookup(db.campaign(profile,campaign),id,'id,digest,purpose');
    demand(row.purpose,'attachment_intent','Choose how you want to use the file first.',409);
    return analysisFingerprint(row);
  }
  function analysisPlan(profile,campaign,id){
    const row=lookup(db.campaign(profile,campaign),id,columns+',parsed');
    demand(row.purpose&&row.parsed,'attachment_intent','Choose how you want to use the file first.',409);
    const parsed=decode(row.parsed), chunks=fileChunks(parsed.units);
    const text=Array.from({length:Math.ceil(chunks.length/4)},(_,index)=>{
      const start=index*4;
      const end=Math.min(start+3,chunks.length-1);
      return {id:'text:'+start,kind:'text',start,count:end-start+1,label:[chunks[start].label,end===start?null:chunks[end].label].filter(Boolean).join(' through ')};
    });
    const visual=visualParts(row,parsed,{entire:true});
    const gaps=['docx','xlsx'].includes(row.kind)?(parsed.visuals??[]).filter(name=>!visual.some(part=>part.name===name)).map(name=>'Unsupported visual · '+name):[];
    if(Object.hasOwn(mediaTypes,row.kind)&&!visual.length)gaps.push('The original visual is unsupported by the connected file path.');
    return {id:row.id,name:row.name,purpose:row.purpose,revision:analysisFingerprint(row),parts:[...text,...visual],gaps,
      prepared:{parsed,chunks}};
  }
  function analysisNative(profile,id,prepared){
    const campaign=db.campaign(profile,id), parsed=prepared.parsed;
    const rows=planImport(db,profile,campaign,parsed);
    const snap=opportunities(db,profile,id,{timing:false});
    const scoped=auditView(snap).filter(row=>row.inScope&&row.status.state!=='COMPLETE');
    return {fileRows:rows,conflicts:positionConflicts(rows),links:attachmentLinks(parsed),
      guideRevision:campaign.revision,knowledgeRevision:snap.game.knowledge_revision,
      remaining:{basis:'Visible current and revisitable guide objectives',total:scoped.length,
        rows:scoped.slice(0,80).map(({id,title,region,status})=>({id,title,region,state:status.state}))}};
  }
  async function context(profile,id,attachment,message,{inline=false,partId,signal,analysisSelection,prepared}={}){
    const campaign=db.campaign(profile,id);
    const row=lookup(campaign,attachment,prepared?columns:columns+',parsed');
    demand(row.purpose&&(prepared||row.parsed),'attachment_intent','Confirm the attached file’s purpose first.',409);
    const parsed=prepared?.parsed??decode(row.parsed);
    const available=visualParts(row,parsed,{entire:Boolean(analysisSelection)});
    const part=analysisSelection??(partId===undefined?available[0]:available.find(item=>item.id===partId));
    demand(partId===undefined||part,'attachment_part','Choose an available part of this attachment.',409);
    const units=part?.kind==='pdf-part'?parsed.units.slice(part.start,part.start+part.count):parsed.units;
    const chunks=prepared&&units===parsed.units?prepared.chunks:fileChunks(units);
    const words=new Set((normalize(message).match(/[\p{L}\p{N}]{3,}/gu)??[]).filter(word=>!['what','with','have','this','from','tell','file','guide','show','find','about'].includes(word)));
    const selected=analysisSelection?.kind==='text'?chunks.slice(part.start,part.start+part.count):chunks.map((chunk,index)=>({chunk,index,score:[...words].filter(word=>normalize(chunk.content).includes(word)).length}))
      .sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,4).sort((a,b)=>a.index-b.index).map(row=>row.chunk);
    let media=null, gap=null;
    if(inline&&part&&part.kind!=='text'){
      const {original}=lookup(campaign,attachment,'original');
      const extracted=part.kind==='original'?{mime:mediaTypes[row.kind],bytes:Buffer.from(original).toString('base64')}:
        await parse(part.kind,original,signal,part.kind==='office-image'?[part.name]:[String(part.start),String(part.count)]);
      gap=extracted.error??null;
      if(extracted.bytes){
        const data='data:'+extracted.mime+';base64,'+extracted.bytes;
        media=extracted.mime==='application/pdf'?{type:'input_file',filename:'adventure.pdf',file_data:data}:
          {type:'input_image',image_url:data,detail:'high'};
      }
    }
    return {id:row.id,name:row.name,purpose:row.purpose,supplied:selected,totalChunks:chunks.length,limitations:parsed.limits??[],media,gap,
      part:part?{id:part.id,label:part.label,total:available.length,start:part.start,count:part.count}:null};
  }
  function hasConnectedInput(profile,campaign,id,inline,partId){
    const row=lookup(db.campaign(profile,campaign),id,'kind,purpose,parsed');
    demand(row.purpose&&row.parsed,'attachment_intent','Confirm the attached file’s purpose first.',409);
    if(row.purpose==='resume')return false;
    const parsed=decode(row.parsed);
    const parts=visualParts(row,parsed);
    demand(partId===undefined||parts.some(item=>item.id===partId),'attachment_part','Choose an available part of this attachment.',409);
    return inline&&parts.length>0||parsed.units.some(part=>part.text.trim());
  }
  function recordReview(attachment,status){
    if(!attachment?.part)return;
    db.run(`INSERT INTO guide_attachment_review(attachment,part,status,at) VALUES(?,?,?,?)
      ON CONFLICT(attachment,part) DO UPDATE SET status=excluded.status,at=excluded.at
      WHERE guide_attachment_review.status!='details reviewed' OR excluded.status='details reviewed'`,
    attachment.id,attachment.part.id,status,Date.now());
  }
  return {handle,context,hasConnectedInput,recordReview,analysisPlan,analysisRevision,analysisNative};
}
