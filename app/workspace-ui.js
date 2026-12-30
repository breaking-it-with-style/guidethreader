// In the browser: the page you read, its boxes, its tables, and the buttons on it.
import { api, by, line, renderMarkdown, run, sendPlayerTurn, showCheckpoint, showCustomizations, playerPlanNotes } from '/companion.js';
import { guidePages } from '/guide-pages.js';

const reader=by('guide-reader');
const archive=by('saved-section');
const routeDetails=by('reader-route-details');
let current=null, chapter=null, section=null, timer, opening=0, activeRevision=null, pendingReading=null;
let comingRoute=null, drawnKey=null;

function button(parent,label,operation){
  const item=line(parent,label,'button');
  item.type='button';
  item.addEventListener('click',run(operation));
  return item;
}

function anchor(id){
  return [...reader.querySelectorAll('[data-objective]')].find(row=>row.dataset.objective===id);
}

export function captureReading(){
  if(!current||reader.hidden)return null;
  const frame=reader.getBoundingClientRect();
  if(!frame.height)return pendingReading;
  const visible=[...reader.querySelectorAll('[data-objective], [data-reading-anchor]')]
    .find(row=>row.getClientRects().length&&row.getBoundingClientRect().bottom>frame.top+4&&row.getBoundingClientRect().top<frame.bottom);
  return {chapter,section,revision:section?activeRevision:null,objective:visible?.dataset.objective??null,top:reader.scrollTop,
    readingAnchor:visible?.dataset.readingAnchor??null,
    offset:visible?visible.getBoundingClientRect().top-frame.top:0};
}

export function persistReading(){
  const position=captureReading();
  if(!position)return;
  const {id,mode}=current;
  api('guide.reading.position',{campaign:id,mode,...position}).catch(()=>{});
}

document.addEventListener('guide-turn',()=>{
  for(const item of archive.querySelectorAll('.guide-waiting'))item.remove();
});
document.addEventListener('guide-turn-ended',()=>{
  for(const item of archive.querySelectorAll('.guide-waiting'))item.remove();
  if(stuckSent){stuckSent=false;showStuck();}
});
let stuckSent=false;
const showStuck=()=>{for(const item of reader.querySelectorAll('[data-step="stuck"]')){item.disabled=stuckSent;item.textContent=!stuckSent?'I’m stuck':livePages?'Finding a way out…':'Answering in the Companion…';}};
function askStuck(){
  if(by('chat').getAttribute('aria-busy')==='true')return;
  stuckSent=true;showStuck();
  return sendPlayerTurn('I’m stuck. I can’t get past where I am right now with what I have.',{stuck:true});
}

document.addEventListener('guide-turn-progress',({detail})=>{
  const waiting=detail.campaign===current?.id&&archive.querySelector('.guide-waiting');
  if(waiting)waiting.textContent=detail.note+' It opens here when it’s ready, usually in a few minutes. '+detail.seconds+'s so far.';
});

reader.addEventListener('scroll',()=>{
  clearTimeout(timer);
  timer=setTimeout(()=>{persistReading();askNext();},230);
},{passive:true});

const OFFERED=['offered','writing','ready','failed','busy','off'];
let nextState='none',lastTurn=0;
const nextOffered=()=>OFFERED.includes(nextState);
function newestPage(){
  const last=book.pages.at(-1),entry=last&&entryFor(last.id);
  if(!current||!entry?.element||entry.revision==null)return null;
  const boxes=[...entry.element.querySelectorAll('.guide-markdown input[type="checkbox"]')];
  const frame=reader.getBoundingClientRect(),box=entry.element.getBoundingClientRect();
  const within=distance=>!frame.height||shown===last.id&&!entry.element.hidden&&box.bottom-frame.bottom<=distance;
  return {boxes:boxes.length,ticked:boxes.filter(item=>item.checked).length,
    atEnd:within(frame.height*0.25),nearEnd:within(Math.max(frame.height,box.height*0.25))};
}
const using=()=>reader.getBoundingClientRect().height>0||by('chat').getBoundingClientRect().height>0;
export const newestPageId=()=>book.pages.at(-1)?.id;
function setNextState(state){
  const changed=state!==nextState;
  nextState=state;
  document.dispatchEvent(new CustomEvent('guide-next-state',{detail:{state}}));
  if(changed){
    drawPager(by('saved-sections'),{lists:true});
    drawPager(archive.querySelector('.page-turn'),{lists:false});
  }
}
let touched=0;
const here=()=>Date.now()-touched<60_000;
for(const kind of ['pointerdown','wheel','touchstart','keydown'])addEventListener(kind,()=>{touched=Date.now();},{passive:true,capture:true});
const cameBack=()=>{if(document.visibilityState==='visible'){touched=Date.now();catchUp();}};
const catchUp=()=>{if(asking&&Date.now()-asked>3_000)question.abort();else void askNext();};
addEventListener('focus',cameBack);
addEventListener('pageshow',event=>{if(event.persisted)cameBack();});
addEventListener('online',()=>catchUp());
document.addEventListener('visibilitychange',cameBack);
document.addEventListener('resume',()=>catchUp());
let version=null;
function renewed(now){
  version??=now;
  if(!now||now===version||Date.now()-touched<(now==='refused'||document.hidden?5_000:600_000)||by('chat').getAttribute('aria-busy')==='true'||document.querySelector('dialog[open]')||
    document.activeElement?.matches('input:not([type="checkbox"]),textarea,select')||by('message').value.trim()||[...document.querySelectorAll('textarea,input[type="text"]')].some(field=>field.getClientRects().length&&field.value!==field.defaultValue)||
    by('guide-file-draft')?.hidden===false)return;
  version=now;
  persistReading();
  setTimeout(()=>location.reload(),500);
}
async function goToTop(turnTo){
  if(!turnTo||!current)return;
  const key='guide-first:'+current.id,seen=localStorage.getItem(key),at=String(turnTo.at);
  if(!shown)return;
  const stayed=seen===null&&shown.startsWith('live-')&&(!boxed||!turnTo.at);
  if(stayed)localStorage.setItem(key,at);
  if(stayed||seen===at||!entryFor(turnTo.page)||!reader.getBoundingClientRect().height)return;
  const campaign=current.id;
  await openSection(turnTo.page);
  if(campaign!==current?.id||shown!==turnTo.page)return;
  localStorage.setItem(key,at);
  if(turnTo.box)toBox(turnTo.box);
}
let asking=false,asked=0,question=null,livePages=null,boxed=false;
function setBoxed(value){if(boxed!==value){boxed=value;if(shown)showPage(shown);}}
const NO_ANSWER=30_000;
async function askNext(){
  if(!current||asking||!livePages&&Date.now()-lastTurn<90_000)return;
  const page=newestPage();
  if(!page&&!livePages)return;
  const campaign=current.id;
  asking=true;asked=Date.now();question=new AbortController();
  const lost=setTimeout(()=>question.abort(),NO_ANSWER);
  try{
    const answer=await api('guide.prepareNext',{campaign,...(page?{page}:{start:false}),using:using(),here:here(),idle:Date.now()-touched,stamp:livePages},question.signal);
    if(campaign===current?.id){
      setBoxed(answer.boxed===true);
      livePages=!answer.live?null:answer.documents&&!updatePages(answer.documents)?'again':answer.stamp;
      const entry=entryFor(shown);
      if(livePages&&entry&&!entry.loading)loadEntry(entry).catch(()=>{});
      if(livePages)await goToTop(answer.turnTo);
      renewed(answer.version);
      setNextState(answer.state);
    }
  }catch(error){if(error.code==='local_origin')renewed('refused');}finally{clearTimeout(lost);asking=false;if(question.signal.aborted)void askNext();}
}
setInterval(()=>{if(livePages||Date.now()-asked>=30_000)void askNext();},2_000);
document.addEventListener('guide-ticked',()=>void askNext());
function toBox(name){
  const card=entryFor(shown)?.element.querySelector('.page-box[data-box="'+name+'"]');
  if(!card)return;
  reader.scrollTop+=card.getBoundingClientRect().top-reader.getBoundingClientRect().top-8;
  persistReading();
}
const pressed=new Map();
async function press(at,fields){
  const campaign=current?.id,page=at.closest('[data-section]')?.dataset.section,check=at.matches('input')?at:null,key=json(fields),click=Symbol(key);
  if(!campaign||!page)return;
  const holder=at.closest('.page-box,td');
  holder.querySelector('.tick-problem')?.remove();
  pressed.set(key,click);
  if(check?.dataset.tableRow)check.closest('tr').className=check.checked?'made':'';
  try{await api('guide.pageBox',{campaign,page,...fields,...(check?{done:check.checked}:{})},AbortSignal.timeout(NO_ANSWER));}
  catch(error){
    if(pressed.get(key)!==click)return;
    if(check){check.checked=!check.checked;if(check.dataset.tableRow)check.closest('tr').className=check.checked?'made':'';}
    const note=line(holder,'Not saved: '+(error?.message??'The app could not be reached.'),'small');
    note.className='tick-problem';note.setAttribute('role','alert');
    return;
  }
  document.dispatchEvent(new CustomEvent('guide-ticked'));
}
const json=JSON.stringify;
archive.addEventListener('change',({target})=>{
  if(target.dataset.pageBox)void press(target,{box:target.dataset.pageBox});
  else if(target.dataset.tableRow)void press(target,{step:Number(target.dataset.tableStep),row:Number(target.dataset.tableRow)});
});
archive.addEventListener('click',({target})=>{
  if('boxRetry' in target.dataset)void press(target,{retry:true});
  else if('toMiddle' in target.dataset)toBox('middle');
  else if('boxOff' in target.dataset){by('companion-chat-tab').click();by('message').focus({preventScroll:true});}
});
document.addEventListener('guide-turn',({detail})=>{
  if(!detail.result?.prepared&&!detail.result?.routeDocument)lastTurn=Date.now();
  setNextState(detail.result?.routeDocument?(detail.result.continueReady?'offered':'none'):nextState);
});

export function suspendReading(){
  pendingReading=captureReading();
  persistReading();
}

export function resumeReading(){
  restore(pendingReading);
}

function restore(position){
  if(!position)return;
  if(!reader.getBoundingClientRect().height){pendingReading=position;return;}
  pendingReading=null;
  const target=position.readingAnchor?[...reader.querySelectorAll('[data-reading-anchor]')]
    .find(row=>row.dataset.readingAnchor===position.readingAnchor):anchor(position.objective);
  if(target?.getClientRects().length){
    const offset=target.getBoundingClientRect().top-reader.getBoundingClientRect().top;
    reader.scrollTop+=offset-position.offset;
  }else reader.scrollTop=position.top??0;
}

function showAction(parent,action){
  const objective=line(parent,'','article');
  objective.className='adventure-card';
  line(objective,action.title,'h4');
  if(action.access?.location)line(objective,'Start at '+action.access.location);
  if(action.access?.route){
    const route=line(objective,'','ol');
    route.className='adventure-route';
    route.setAttribute('aria-label','Route landmarks');
    for(const stop of action.access.route.split(/\s*>\s*/u))line(route,stop,'li');
  }
  if(action.access?.menu)line(objective,action.access.menu);
  const steps=line(objective,'','ol');
  for(const step of action.steps??[])line(steps,step,'li');
  if(action.criteria?.length){
    const check=line(objective,'Confirm in game','div');
    check.className='guide-confirmation';
    for(const criterion of action.criteria)line(check,criterion.goal,'p');
  }
  for(const cost of action.costs??[])line(objective,'Cost · '+cost.amount+' '+cost.item);
  for(const reward of action.rewards??[])line(objective,'Reward · '+reward.amount+' '+reward.item+(reward.when?' · '+reward.when:''));
  if(action.count)line(objective,'Collectible '+action.count);
  showCustomizations(objective,action.customizations);
}

const entries=new Map();
let book={parts:[],pages:[]},shown=null;
const entryFor=id=>entries.get(id)??null;

function updatePages(documents){
  const turn=archive.querySelector('.page-turn');
  if(!turn)return false;
  for(const [id,entry] of entries)if(!documents.some(row=>row.id===id)){entry.element.remove();entries.delete(id);}
  for(const row of documents){
    const entry=entries.get(row.id);
    if(!entry)turn.before(addEntry(row));
    else if(entry.digest!==row.digest){entry.digest=row.digest;entry.loading=null;}
  }
  const page=entryFor(shown);
  book=guidePages(documents);
  drawnKey=current.id+'|'+documents.map(row=>row.id+':'+row.revision).join(',');
  showPage(page?shown:null);
  return true;
}
function patch(element,record){
  const old=element.querySelector('.saved-entry-body > .guide-markdown');
  if(!old)return false;
  const title=element.querySelector(':scope > h3'),fresh=renderPage(document.createElement('div'),record),blocks=[...fresh.children];
  const top=reader.getBoundingClientRect().top,reading=[...old.children].find(block=>block.getBoundingClientRect().bottom>top+1);
  const at=reading&&{n:[...old.children].indexOf(reading),text:reading.textContent,offset:reading.getBoundingClientRect().top};
  if(title.textContent!==record.title)title.textContent=record.title;
  blocks.forEach((block,n)=>{
    const before=old.children[n];
    if(!before)old.append(block);
    else if(!before.isEqualNode(block))before.replaceWith(block);
    else{const boxes=block.querySelectorAll('input[type="checkbox"]');before.querySelectorAll('input[type="checkbox"]').forEach((box,k)=>{box.checked=boxes[k].checked;});}
  });
  while(old.children.length>blocks.length)old.lastElementChild.remove();
  if(at&&at.offset<top+reader.clientHeight){
    const same=[...old.children].map((block,n)=>({block,n})).filter(row=>row.block.textContent===at.text).sort((a,b)=>Math.abs(a.n-at.n)-Math.abs(b.n-at.n))[0]?.block??old.children[Math.min(at.n,old.children.length-1)];
    const moved=same?same.getBoundingClientRect().top-at.offset:0;
    if(Math.abs(moved)>=1)reader.scrollTop+=moved;
  }
  if((record.content.citations?.length??0)!==old.parentElement.querySelectorAll(':scope > details li').length)drawSources(old.parentElement,record);
  return true;
}
function drawSources(body,record){
  body.querySelector(':scope > details')?.remove();
  if(record.content.citations?.length){
    const sources=line(body,'','details');
    line(sources,'Sources','summary');
    const list=line(sources,'','ul');
    for(const {url,label,excerpt} of record.content.citations){
      if(!url?.startsWith('https://'))continue;
      const link=line(line(list,'','li'),excerpt||label||url,'a');
      link.href=url;link.target='_blank';link.rel='noopener noreferrer';
    }
  }
}
function renderBlocks(parent,record){
  const page=line(parent,'','div');page.className='guide-markdown';
  for(const block of record.content.blocks){
    if(typeof block.markdown==='string')page.append(...renderMarkdown(document.createElement('div'),block.markdown,{title:record.title}).children);
    else if(block.table)page.append(drawTable(block.table));
    else if(block.box)page.append(drawBox(block));
    else if(block.reminder){
      const note=line(page,'','p');note.className='page-reminder';
      line(note,'Did you check the middle box? The guide can’t continue without it.','span');
      const jump=line(note,'Take me there','button');jump.type='button';jump.dataset.toMiddle='';
    }
  }
  return page;
}
function drawBox({box,title,note,done,missing,retry}){
  const card=document.createElement('div');card.className='page-box';card.dataset.box=box;card.dataset.done=String(done);
  const label=line(card,'','label'),check=line(label,'','input');check.type='checkbox';check.checked=done;check.dataset.pageBox=box;
  const words=line(label,'','span');line(words,title,'b');line(words,note,'small');
  if(retry){const again=line(card,'Try again','button');again.type='button';again.dataset.boxRetry='';}
  const off=line(card,'Something off?','button');off.type='button';off.dataset.boxOff='';
  if(missing){
    const lost=line(card,'','div');lost.className='page-box-missing';
    line(lost,'Your last save doesn’t show:','b');
    const list=line(lost,'','ul');for(const name of missing)line(list,name,'li');
    line(lost,'It goes away once a save has it.','small');
  }
  return card;
}
const NOT_TRACKED='Your save doesn’t show this, so the guide can’t count it.';
function drawTable({step,title,rows}){
  const table=document.createElement('table');table.className='live-table';
  line(table,title,'caption');
  const head=table.createTHead().insertRow();for(const name of ['','Item','Materials you have / need'])line(head,name,'th');
  const body=table.createTBody();
  for(const row of rows){
    const item=body.insertRow();item.className=row.mine?'made':'';
    const check=line(item.insertCell(),'','input');check.type='checkbox';check.checked=row.mine;check.dataset.tableStep=step;check.dataset.tableRow=row.id;check.setAttribute('aria-label',row.name);
    const name=item.insertCell();line(name,row.name,'span');
    if(!row.seen)untracked(name);
    if(row.note)line(name,row.note,'small');
    const needs=item.insertCell();
    if(row.level)line(needs,'Now '+(row.level.have??0)+' / '+row.level.need,'div');
    for(const need of row.needs){
      const amount=line(needs,need.name+(need.have!==null?' '+need.have+(need.need?' / '+need.need:''):need.need?' × '+need.need:''),'div');
      if(need.have===null)untracked(amount);
      if(need.note)line(amount,need.note,'small');
    }
  }
  return table;
}
function untracked(parent){const tag=line(parent,'not tracked','span');tag.className='not-tracked';tag.title=NOT_TRACKED;}
function renderPage(parent,record){
  if(record.content.blocks)return renderBlocks(parent,record);
  const markdown=record.content.markdown,heading=markdown.match(/^#{1,6}[ \t]+([^\n]+)(?:\n|$)/mu);
  const page=renderMarkdown(parent,heading?.[1].trim()===record.title?
    (markdown.slice(0,heading.index)+markdown.slice(heading.index+heading[0].length)).trim():markdown,{title:record.title});
  if(record.id.startsWith('live-')){
    const marks=[...markdown.matchAll(/^\s*[-*+] \[([ xX])\]/gmu)];
    page.querySelectorAll('input[type="checkbox"]').forEach((box,n)=>{box.checked=marks[n]?.[1]!==' ';});
  }
  return page;
}

function drawEntry(entry,record){
  const {element}=entry;
  if(record.digest&&entry.revision===record.revision&&patch(element,record))return;
  entry.revision=record.revision;
  element.dataset.kind=record.content.kind;
  element.replaceChildren();
  line(element,record.title,'h3').dataset.readingAnchor='section:'+record.id;
  const actions=line(element,'','div');actions.className='section-actions';
  if(record.objective)button(actions,'Ask about this section',()=>referenceObjective(record.objective,record.title));
  if(record.history.length>1){
    const label=line(actions,'Saved revision ','label');
    const select=line(label,'','select');
    select.replaceChildren(...record.history.map(row=>new Option(String(row.revision),String(row.revision))));
    select.value=String(record.revision);
    select.addEventListener('change',run(async()=>{
      await openSection(record.id,{jump:false,revision:Number(select.value)});
      persistReading();
    }));
  }
  const body=line(element,'','div');body.className='saved-entry-body';
  if(record.content.kind==='interactive-prose'){
    renderPage(body,record);
    drawSources(body,record);
  }else if(record.content.kind==='checkpoint')showCheckpoint(body,record.content.guide);
  else{
    for(const action of record.content.actions)showAction(body,action);
    for(const note of playerPlanNotes(record.content))line(body,note).className='adventure-note';
    if(!record.content.actions.some(action=>action.customizations))showCustomizations(body,record.content.customizations);
  }
}

async function loadEntry(entry,revision){
  if(entry.loading&&revision===undefined)return entry.loading;
  const campaign=current?.id;
  const loading=api('guide.document',{campaign,id:entry.id,revision},AbortSignal.timeout(NO_ANSWER)).then(record=>{
    if(campaign===current?.id&&entries.get(entry.id)===entry&&entry.loading===loading)drawEntry(entry,record);
    return record;
  }).catch(error=>{if(entry.loading===loading)entry.loading=null;throw error;});
  entry.loading=loading;
  return loading;
}

function drawPager(container,{lists}){
  container.replaceChildren();
  const page=book.pages.find(row=>row.id===shown);
  const newest=page&&page.index===book.pages.length-1;
  const stuck=()=>{
    const item=button(container,'I’m stuck',askStuck);
    item.className='page-step';item.dataset.step='stuck';
    item.title='Stuck with what you have? The guide looks at your save as it is now and finds the way out.';
    showStuck();
  };
  if(!page)return;
  if(book.pages.length<2&&!(newest&&nextOffered())){if(!boxed)stuck();return;}
  const step=(label,target,name)=>{
    const item=button(container,label,async()=>{if(target)await openSection(target.id);});
    item.className='page-step';item.dataset.step=name;item.disabled=!target;
    return item;
  };
  step('‹ Previous',book.pages[page.index-1],'previous');
  const where=line(container,'Page '+page.number,'span');where.className='page-where';
  where.title='Page '+(page.index+1)+' of '+book.pages.length;
  if(lists){
    const part=book.parts[page.part-1];
    if(book.parts.length>1){
      const label=line(container,'','label');label.className='page-list';
      line(label,'Part ','span');
      const select=line(label,'','select');select.dataset.list='part';
      select.replaceChildren(...book.parts.map(row=>new Option(row.number+' · '+row.name+' ('+row.pages.length+')',String(row.number))));
      select.value=String(part.number);
      select.addEventListener('change',run(async()=>{
        const chosen=book.parts[Number(select.value)-1];
        if(chosen)await openSection((chosen===book.parts.at(-1)?chosen.pages.at(-1):chosen.pages[0]).id);
      }));
    }
    if(part.pages.length>1){
      const label=line(container,'','label');label.className='page-list';
      line(label,'Page ','span');
      const select=line(label,'','select');select.dataset.list='page';
      select.replaceChildren(...part.pages.map(row=>new Option(row.number+' · '+row.label,row.id)));
      select.value=page.id;
      select.addEventListener('change',run(async()=>{await openSection(select.value);}));
    }
  }
  if(!boxed)stuck();
  if(newest&&nextOffered()){
    const item=button(container,'Next page ›',async()=>{archive.querySelector('[data-section-continue]')?.click();});
    item.className='page-step';item.dataset.step='next';
  }else step('Next ›',book.pages[page.index+1],'next');
}

function showPage(id){
  shown=entries.has(id)?id:book.pages.at(-1)?.id??null;
  reader.dataset.page=shown??'';
  for(const entry of entries.values())entry.element.hidden=entry.id!==shown;
  const last=shown===book.pages.at(-1)?.id;
  archive.querySelector('.section-next')?.toggleAttribute('hidden',!last);
  drawPager(by('saved-sections'),{lists:true});
  drawPager(archive.querySelector('.page-turn'),{lists:false});
  const entry=entryFor(shown);
  if(entry&&!entry.loading)loadEntry(entry).catch(error=>{if(entry.revision===null)by('feedback').textContent=error.message;});
}

function addEntry(row){
  const element=document.createElement('article');
  element.className='saved-entry';element.dataset.section=row.id;element.dataset.kind=row.kind??'';element.hidden=true;
  line(element,row.title,'h3').dataset.readingAnchor='section:'+row.id;
  line(element,'Loading this section…').className='saved-entry-loading';
  entries.set(row.id,{id:row.id,element,revision:null,loading:null,digest:row.digest});
  return element;
}

function drawGuide(documents){
  entries.clear();
  archive.replaceChildren();
  archive.hidden=!documents.length;
  archive.dataset.kind=documents.some(row=>row.kind==='interactive-prose')?'interactive-prose':documents[0]?.kind??'';
  routeDetails.open=!documents.some(row=>row.kind==='interactive-prose');
  book=guidePages(documents);
  for(const row of documents)archive.append(addEntry(row));
  const turn=line(archive,'','nav');turn.className='page-turn';turn.setAttribute('aria-label','Guide pages');
  const next=line(archive,'','div');next.className='section-next';
  const waitHere=text=>{
    next.querySelector('.guide-waiting')?.remove();
    line(next,text,'p').className='guide-waiting';
  };
  const whatsNext=button(next,'What’s next?',()=>{by('companion-whats-next')?.click();waitHere('Working out what’s next. The answer appears in the Companion.');});
  whatsNext.className='companion-next';
  const carryOn=button(next,'Next page ›',()=>{
    carryOn.hidden=true;
    by('companion-continue')?.click();
    waitHere(nextState==='ready'?'Opening the next page.':'Finishing the next page. It opens here when it’s ready.');
  });
  carryOn.className='companion-next';carryOn.dataset.sectionContinue='';
  carryOn.hidden=true;
  shown=null;
  by('saved-sections').replaceChildren();
}

export async function openSection(id,{jump=true,revision}={}){
  if(!current)return;
  const entry=entryFor(id);
  if(!entry)return;
  const request=++opening;
  section=id;
  showPage(id);
  const record=await loadEntry(entry,revision);
  if(request!==opening)return;
  activeRevision=record.revision;
  archive.hidden=false;
  if(jump){
    const top=by('saved-sections').childElementCount?by('saved-sections'):entry.element;
    reader.scrollTop+=top.getBoundingClientRect().top-reader.getBoundingClientRect().top;
    persistReading();
  }
  void askNext();
}

let drawnSettings=null;
function drawRunSettings(view,campaign){
  const box=by('run-settings'),text=view?.settings?.text??'';
  box.hidden=!text;
  const key=campaign+'|'+text;
  if(drawnSettings!==key){
    const body=by('run-settings-text');body.replaceChildren();
    if(text)renderMarkdown(body,text);
    drawnSettings=key;
  }
  by('run-setup-note').hidden=view?.setup!=='open';
}

export async function loadWorkspace(snapshot,oldPosition){
  drawRunSettings(snapshot.runSetup,snapshot.campaign.id);
  const previous=current;
  const changed=!previous||previous.id!==snapshot.campaign.id||previous.mode!==snapshot.campaign.mode;
  const manualReading=snapshot.campaign.mode==='complete'&&Boolean(oldPosition?.chapter&&!oldPosition?.section);
  const moved=!changed&&previous.region!==snapshot.campaign.region&&!manualReading;
  if(changed||moved){
    opening++;
    pendingReading=null;
    section=null;activeRevision=null;
    archive.hidden=true;
    routeDetails.open=true;
    drawnKey=null;
    if(previous?.id!==snapshot.campaign.id)clearReference();
  }
  current=snapshot.campaign;
  if(changed){
    nextState='none';livePages=null;
    const campaign=current.id;
    api('guide.prepareNext',{campaign,start:false,using:using()}).then(({state,stamp,boxed:two})=>{if(campaign===current?.id){livePages=stamp?'new':null;setBoxed(two===true);setNextState(state);}},()=>{});
  }
  const key=snapshot.campaign.id+'|'+snapshot.documents.map(row=>row.id+':'+row.revision).join(',');
  const grew=drawnKey!==key;
  if(grew){
    const keep=drawnKey&&!changed?reader.scrollTop:null;
    drawGuide(snapshot.documents);
    drawnKey=key;
    showPage(section);
    if(keep!==null)reader.scrollTop=keep;
  }
  const position=changed?snapshot.position:moved?null:oldPosition;
  const visibleSection=position?.section??section;
  const coming=comingRoute?.campaign===snapshot.campaign.id?snapshot.documents.find(row=>row.id===comingRoute.id):null;
  if(coming)comingRoute=null;
  const readingChapter=snapshot.campaign.mode==='complete'&&Boolean(position?.chapter&&!visibleSection);
  const record=coming??snapshot.documents.find(row=>row.id===visibleSection)??(readingChapter?null:snapshot.documents.at(-1));
  if(record&&(changed||!section||coming))await openSection(record.id,{jump:Boolean(coming)||changed&&!position,
    revision:!coming&&record.id===visibleSection?position?.revision??undefined:undefined});
  if(!coming&&current?.id===snapshot.campaign.id&&current?.mode===snapshot.campaign.mode)restore(position);
}

export function useChapter(value,{jump=false,readingAnchor=null}={}){
  chapter=value;
  if(jump){
    section=null;archive.hidden=true;
    routeDetails.open=true;
    const content=by('guide-walkthrough');
    const destination=[...content.querySelectorAll('[data-reading-anchor]')].find(row=>row.dataset.readingAnchor===readingAnchor)??content;
    reader.scrollTop+=destination.getBoundingClientRect().top-reader.getBoundingClientRect().top;
    persistReading();
    return destination;
  }
}

function clearReference(){
  const marker=by('chat-reference');
  marker.hidden=true;
  marker.replaceChildren();
  delete marker.dataset.objective;
  delete marker.dataset.chapter;
  delete marker.dataset.anchor;
}
function referenceInChat(title,reference){
  clearReference();
  const marker=by('chat-reference');
  Object.assign(marker.dataset,reference);
  marker.hidden=false;
  line(marker,'About '+title,'span');
  button(marker,'Clear',async()=>clearReference());
  by('companion-chat-tab').click();
  by('message').focus({preventScroll:true});
}
export function referenceObjective(objective,title){
  referenceInChat(title,{objective});
}
export function referenceChapter(chapter,title,anchor){
  referenceInChat(title,{chapter,...(anchor?{anchor}:{})});
}

document.addEventListener('guide-document',event=>{
  if(current?.id!==event.detail.campaign)return;
  by('guide-tab').click();
  openSection(event.detail.id,{revision:event.detail.revision}).catch(error=>{by('feedback').textContent=error.message;});
});

document.addEventListener('guide-turn',({detail:{result,campaign}})=>{
  if(result.routeDocument&&result.documentSection)comingRoute={campaign,id:result.documentSection.id};
});
