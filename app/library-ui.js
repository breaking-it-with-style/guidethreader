// In the browser: most of the app. One big file of 2,000 lines, sorry.
import { api, by, line, loadLibrary, renderMarkdown, renderTurn, requestPlayer, run, selected, sendPlayerTurn, setTickHandler, showCheckpoint, showCustomizations } from '/companion.js';
import { openCalibration } from '/guide-calibration.js';
import { captureReading, loadWorkspace, newestPageId, persistReading, referenceChapter, referenceObjective, resumeReading, suspendReading, useChapter } from '/guide-workspace.js';
import { loadHomeLibrary, renderHome, selectHome } from '/guide-home.js';
import { setupFiles } from '/guide-files.js';
import { setupChecklists } from '/guide-checklists.js';
import { hideTracker, homeTracker, setupTracker, showTracker } from '/guide-tracker.js';
import { setupAddGame } from '/guide-add-game.js';
import { setupAdventureLifecycle } from '/guide-lifecycle.js';
import { setupPresentation } from '/guide-presentation.js';

const statuses={COMPLETE:'Complete',ELIGIBLE:'Available',LOCKED:'Locked',UNKNOWN:'Needs verification',MISSED:'Window closed',LATER:'Available later',DEFERRED:'Set aside'};
const modes={complete:'Complete walkthrough',interactive:'Interactive walkthrough',audit:'Free play & audit'};
const lists=value=>String(value??'').split(',').map(word=>word.trim()).filter(Boolean);
const fields=form=>Object.fromEntries(new FormData(form));
let activeCampaign, generation=0, selectedPassage=null, selectedMemory=null;
let currentChapter=null, working=false;
let renderedCampaign=null, renderedMode=null, pageCount=0;
let referenceOpen=false, referenceRequest=0, referenceTop=0, referenceOffset=0;
let openSnapshot=null;
let editingInstruction=null;
let checkpointRevision=0, observeOptions=[];
const demo=Boolean(document.body.dataset.preview);
const privateGuide=Boolean(document.body.dataset.privateGuide);
const privatePlan=Boolean(document.body.dataset.privatePlan);
const planAvailable=!privateGuide||privatePlan;
let waiting=null, pairToResume=null, resumeInProgress=false, previousPlanState;
let collapsedChat=null;
let wholeTimer, wholeRun, wholeSignature;
function setupGuideTicks(){
  const id=(context,label)=>[context,label].map(value=>String(value??'').normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase()).join(' | ');
  const boxId=box=>id(box.dataset.tickContext,box.dataset.tickLabel);
  let campaign=null, ticked=new Set(), saving=Promise.resolve();
  const lastClick=new Map();
  const shown=()=>document.querySelectorAll('.guide-markdown input[data-tick-label]');
  const load=current=>{
    campaign=current;ticked=new Set();
    api('guide.ticks',{campaign:current}).then(({ticks})=>{
      if(campaign!==current)return;
      ticked=new Set(ticks.map(row=>id(row.context,row.label)));
      for(const box of shown())if(ticked.has(boxId(box))&&!box.closest('[data-section^="live-"]'))box.checked=true;
    }).catch(()=>{});
  };
  document.addEventListener('guide-campaign',({detail})=>{if(detail&&detail!==campaign)load(detail);});
  setTickHandler((box,{context,label})=>{
    const current=by('campaign').value;
    if(!current||!label)return;
    if(current!==campaign)load(current);
    box.dataset.tickContext=context;box.dataset.tickLabel=label;
    box.disabled=false;box.title='Tick when done. Your ticks are kept with this adventure.';
    if(ticked.has(boxId(box)))box.checked=true;
    box.addEventListener('change',()=>{
      const section=box.closest('[data-section^="live-"]'),page=section?.dataset.section;
      const at=section?[...section.querySelectorAll('.guide-markdown input[type="checkbox"]')].indexOf(box):-1;
      const done=box.checked,name=boxId(box),key=page?page+' | '+at+' | '+name:name,click=Symbol(key);
      lastClick.set(key,click);
      const show=value=>{if(page)box.checked=value;else for(const other of shown())if(boxId(other)===key)other.checked=value;};
      show(done);
      const item=box.closest('li');
      item?.querySelector(':scope > .tick-problem')?.remove();
      saving=saving.then(async()=>{
        let problem=null;
        try{
          const {ticks}=await api('guide.tick',{campaign:current,context,label,done,...(page?{page,at}:{})});
          if(campaign===current)ticked=new Set(ticks.map(row=>id(row.context,row.label)));
        }catch(error){problem=error?.message??'The app could not be reached.';}
        if(campaign!==current||lastClick.get(key)!==click)return;
        show(page?done!==Boolean(problem):ticked.has(key));
        if(!problem){document.dispatchEvent(new CustomEvent('guide-ticked'));return;}
        const note=document.createElement('small');
        note.className='tick-problem';note.setAttribute('role','alert');
        note.textContent=' Not saved: '+problem;
        item?.append(note);
      });
    });
  });
}
let following=null;
async function followTurn(campaign,turn){
  const composer=by('chat');
  if(following||composer.getAttribute('aria-busy')==='true')return;
  following=turn.id;
  const panel=by('history'),send=by('send-message'),status=by('guide-work-status');
  const sent=document.createElement('p');
  sent.textContent='You · '+turn.message;
  sent.className='chat-sent';sent.dataset.submitted=turn.message;
  const live=document.createElement('div');
  live.className='guide-live-reply';
  const liveStatus=line(live,'Still working on this answer…','small');
  const keepLast=()=>{
    if(panel.lastElementChild===live&&live.previousElementSibling===sent)return;
    panel.append(sent,live);panel.scrollTop=panel.scrollHeight;
  };
  keepLast();
  composer.setAttribute('aria-busy','true');send.disabled=true;
  if(status)status.textContent='Companion is responding…';
  let body=null,text='';
  const ended=note=>{delete sent.dataset.submitted;line(sent,note,'small');};
  try{
    while(by('campaign').value===campaign){
      let state=null;
      try{state=await api('player.turnProgress',{id:turn.id});}catch{ }
      if(by('campaign').value!==campaign)return;
      keepLast();
      if(state?.state==='done'){
        live.remove();
        if(state.result)await renderTurn(state.result,campaign,turn.message,{submitted:sent});
        else ended('That answer didn’t finish. Ask again when you’re ready.');
        return;
      }
      if(state?.state==='unknown'){ended('That answer didn’t finish. Ask again when you’re ready.');return;}
      if(state){
        liveStatus.textContent=(state.note?state.note+' ':'')+(state.state==='writing'?'Writing… ':'Researching… ')+state.seconds+'s';
        if(state.text&&state.text!==text){
          text=state.text;body?.remove();body=renderMarkdown(live,text);
          panel.scrollTop=panel.scrollHeight;
        }
      }
      await new Promise(resolve=>setTimeout(resolve,900));
    }
  }finally{
    live.remove();following=null;
    composer.removeAttribute('aria-busy');send.disabled=false;
    if(status)status.textContent='';
    document.dispatchEvent(new CustomEvent('guide-turn-ended',{detail:{campaign}}));
  }
}
function setupBackgroundNotice(){
  const notice=document.createElement('p');
  notice.className='guide-background-notice';notice.hidden=true;notice.setAttribute('role','status');
  const words=notice.appendChild(document.createElement('span'));
  const stop=notice.appendChild(document.createElement('button'));
  stop.type='button';stop.textContent='Stop reading';
  composer.before(notice);
  let shown=null;
  const draw=(campaign,review)=>{
    shown=review?campaign:null;
    notice.hidden=!review;
    if(review)words.textContent='Still reading '+review.name+' for you: '+review.done+' of '+review.total+' parts done. You can keep chatting. ';
  };
  const check=async()=>{
    const campaign=by('campaign').value;
    if(!campaign||document.hidden){if(!campaign)draw(null,null);return;}
    try{
      const {fileReview,turn}=await api('guide.work',{campaign});
      if(by('campaign').value!==campaign)return;
      draw(campaign,fileReview);
      if(turn)void followTurn(campaign,turn);
    }catch{}
  };
  stop.addEventListener('click',run(async()=>{
    if(!shown)return;
    stop.disabled=true;
    try{const {fileReview}=await api('guide.work',{campaign:shown,stop:'fileReview'});draw(shown,fileReview);}
    finally{stop.disabled=false;}
    words.textContent='Stopped. The parts already read are kept; open the file to resume. ';notice.hidden=false;
    setTimeout(check,6000);
  }));
  document.addEventListener('guide-campaign',()=>void check());
  setInterval(()=>void check(),5000);
  void check();
}
const pane=by('companion-chat');
for(const id of ['history','guide-work-status','guide-cancel-turn','chat','accept','adopt'])pane.append(by(id));
const composer=by('chat'), messageField=by('message');
setupFiles(composer);
setupChecklists();
setupGuideTicks();
setupBackgroundNotice();
setupTracker();
setupAdventureLifecycle();
setupPresentation();
messageField.placeholder='Ask what’s next, how to get somewhere, or which gear to use…';
messageField.rows=3;
messageField.closest('label').firstChild.textContent='Ask the companion ';
by('guide-chat-options').insertBefore(by('live').closest('label'),by('guide-preparation-options'));
for(const id of ['prepare','background'])by('guide-preparation-options').append(by(id));
by('prepare').textContent='Prepare the current draft';
let nextPageOffered=false;
const quickNext=control(composer,'What’s next?',()=>sendPlayerTurn('What’s next?',nextPageOffered?{prepared:true,newest:newestPageId()}:{}));
quickNext.className='companion-next';
quickNext.id='companion-whats-next';
if(privateGuide)pane.insertBefore(quickNext,composer);
const continueButton=control(composer,'Next page ›',()=>{
  continueButton.hidden=true;
  return sendPlayerTurn('Continue the adventure',{prepared:true,newest:newestPageId()});
});
continueButton.className='companion-next';
continueButton.id='companion-continue';
continueButton.hidden=true;
pane.insertBefore(continueButton,composer);
document.addEventListener('guide-next-state',({detail})=>{
  nextPageOffered=detail.state!=='none';
  continueButton.hidden=!nextPageOffered;
});
document.addEventListener('guide-campaign',()=>{continueButton.hidden=true;nextPageOffered=false;});
by('guide-chat-player-settings').addEventListener('click',()=>showScreen('settings'));
const chatStatus=()=>{
  const state=by('connection').dataset.planState;
  if(!demo&&planAvailable&&state!==previousPlanState){
    if(state==='ready')by('live').checked=true;
    else if(previousPlanState==='ready')by('live').checked=false;
    previousPlanState=state;
  }
  const enabled=by('live').checked&&planAvailable;
  if(privateGuide){
    composer.hidden=state!=='ready'||!privatePlan;
    by('live').closest('label').hidden=true;
    by('guide-chat-capability').hidden=!composer.hidden;
  }
  const available={ready:'ChatGPT connected',approval_required:'Plan approval needed',connect_required:'Connect ChatGPT',
    permission_required:'Reconnect ChatGPT',quota_stop:'ChatGPT usage paused',connection_busy:'Connecting ChatGPT',
    provider_ineligible:'ChatGPT plan unavailable',connection_uncertain:'Check ChatGPT connection'}[state]??'Check ChatGPT connection';
  const status=by('guide-plan-status');
  const connect=['connect_required','permission_required','approval_required'].includes(state)&&planAvailable;
  status.textContent=demo?'Local preview · demo plan':connect?available:enabled&&state==='ready'?available:
    state==='ready'?'Reviewed guide only':planAvailable&&state?available:'Reviewed guide only';
  status.dataset.connect=String(connect);
  status.disabled=!planAvailable;
  status.hidden=state==='ready';
  by('guide-chat-connection').textContent=enabled&&state==='ready'?'Connected questions use your own ChatGPT plan.':
    'You can use reviewed routes, record progress and browse source references while ChatGPT is unavailable.';
  renderWaiting();
  if(waiting?.id===pairToResume&&['ready','approval_required'].includes(state)&&!resumeInProgress)
    resumeWaiting().catch(error=>by('feedback').textContent=error.message);
};
by('live').addEventListener('change',chatStatus);
by('feedback').addEventListener('click',event=>{event.currentTarget.textContent='';});
by('guide-plan-status').addEventListener('click',run(async()=>{
  if(by('guide-plan-status').dataset.connect!=='true'){companionTab(true);return;}
  if(waiting&&by('connection').dataset.planState==='approval_required'){await resumeWaiting();return;}
  if(waiting)pairToResume=waiting.id;
  by('signin').click();
}));
document.addEventListener('guide-plan-status',chatStatus);
let speedLoaded=false;
const showTurbo=({enabled,refused})=>{by('guide-turbo').checked=enabled;by('guide-turbo-refused').hidden=!refused;};
const percent=part=>Number.isFinite(part)?Math.round(part*100)+'%':'unknown';
const showClaude=({allowed,enabled,problem,plan})=>{
  by('guide-claude-choice').hidden=!allowed;
  by('guide-claude').checked=enabled;
  const time=at=>new Date(at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
  by('guide-claude-note').textContent=!enabled?'':problem?.limit?'Claude reached its plan limit'+(document.body.dataset.ownAi?', until ':'. ChatGPT writes until ')+time(problem.until)+'.':
    problem?(document.body.dataset.ownAi?'':'The last page went to ChatGPT. ')+'Claude said: '+problem.reason:
      plan?'Claude plan used: '+percent(plan.fiveHour)+' of the 5-hour limit, '+percent(plan.week)+' of the week (at '+time(plan.at)+').':'';
};
document.addEventListener('guide-plan-status',()=>{
  if(speedLoaded)return;
  speedLoaded=true;
  api('guide.answerSpeed').then(({speed})=>{by('guide-answer-speed').value=speed;},()=>{speedLoaded=false;});
  api('guide.turbo').then(showTurbo,()=>{});
  api('guide.claude').then(showClaude,()=>{});
  api('guide.prepareContinue').then(({enabled})=>{by('guide-prepare-continue').checked=enabled;},()=>{});
});
by('guide-prepare-continue').addEventListener('change',run(async()=>{
  const {enabled}=await api('guide.prepareContinue',{enabled:by('guide-prepare-continue').checked});
  by('guide-prepare-continue').checked=enabled;
}));
by('guide-turbo').addEventListener('change',run(async()=>showTurbo(await api('guide.turbo',{enabled:by('guide-turbo').checked}))));
by('guide-claude').addEventListener('change',run(async()=>showClaude(await api('guide.claude',{enabled:by('guide-claude').checked}))));
by('guide-answer-speed').addEventListener('change',run(async()=>{
  const {speed}=await api('guide.answerSpeed',{speed:by('guide-answer-speed').value});
  by('guide-answer-speed').value=speed;
}));
by('guide-journal').addEventListener('toggle',run(async()=>{
  const panel=by('guide-journal-notes');
  if(!by('guide-journal').open)return;
  panel.replaceChildren();
  const campaign=by('campaign').value;
  if(!campaign)return;
  const {notes}=await api('guide.journal',{campaign});
  if(notes)renderMarkdown(panel,notes);
  else line(panel,'Nothing yet. As you chat, the companion keeps notes on your progress, build, plans and preferences here.','p');
}));
queueMicrotask(chatStatus);
document.addEventListener('guide-pairing',({detail})=>{
  waiting={...detail,campaign:selected()};
  pairToResume=waiting.id;
  renderWaiting();
});
function renderWaiting(){
  const panel=by('guide-waiting');
  panel.replaceChildren();
  panel.hidden=!waiting;
  if(!waiting)return;
  line(panel,waiting.kind==='guide'?'Guide section paused while connecting':'Question paused while connecting','strong');
  line(panel,waiting.label);
  if(['ready','approval_required'].includes(by('connection').dataset.planState))
    control(panel,'Continue saved request',resumeWaiting);
  control(panel,'Discard request',async()=>{
    const {campaign,id}=waiting;
    await api('player.discardWaiting',{campaign,id});
    if(waiting?.id===id)waiting=null;
    pairToResume=null;
    renderWaiting();
  });
}
async function resumeWaiting(){
  if(!waiting||resumeInProgress)return;
  const {campaign,id,kind,label}=waiting;
  if(campaign!==selected())return;
  resumeInProgress=true;
  pairToResume=null;
  try{
    await requestPlayer('player.resume',{campaign,id},async result=>{
      if(waiting?.id===id)waiting=null;
      renderWaiting();
      if(campaign!==selected())return;
      if(kind==='chat')await renderTurn(result,campaign,label);
      else{
        if(typeof result.changed==='boolean'&&result.anchor)await showPassageRevision(result,campaign);
        else{renderGeneration(result);await refresh(campaign);}
      }
    });
  }catch(error){
    if(['waiting_changed','guide_state_changed','guide_revision_stale'].includes(error.code))waiting=null;
    renderWaiting();
    throw error;
  }finally{resumeInProgress=false;}
}
const reader=by('guide-reader');
const options=by('game-options'), optionPanels=by('game-option-panels');
for(const id of ['customizations-panel','generation-panel','adventure-memory-details','research-details','guide-journal','checkpoint-panel','guide-location'])
  optionPanels.append(by(id));
const savedNavigation=by('saved-sections');
reader.prepend(by('guide-chapters'),savedNavigation,by('saved-section'));
function openGameOptions(panel){
  if(!options.open)options.showModal();
  if(panel){by(panel).open=true;by(panel).scrollIntoView({block:'nearest'});}
}
by('game-options-memory').addEventListener('click',()=>openGameOptions('adventure-memory-details'));
by('checklists-open').addEventListener('click',()=>options.close(),{capture:true});
by('owner').append(by('practice'));
if(document.body.dataset.playerLibrary)by('practice').style.display='none';
if(privateGuide){
  for(const id of ['practice','test-approval','background','prepare','guide-awaiting','guide-start-review'])
    by(id).style.display='none';
  if(!privatePlan){
    for(const id of ['signin','status','revoke','disconnect','plan-approval','generation-author-option'])
      by(id).style.display='none';
    by('live').closest('label').style.display='none';
  }
  by('status').textContent='Refresh connection';
  by('switch-player').textContent='Sign out of my guide';
}

if(document.body.dataset.openAccounts){
  by('switch-player').textContent='Sign out';
  await import('/guide-account.js');
}

const layout=by('guide-reader').parentElement;
const shell=by('adventure-guide');
const owner=by('owner');
owner.open=true;
by('settings-connection').append(owner);
for(const id of ['guide-chat-connection'])by('settings-connection').append(by(id));
for(const id of ['guide-answer-speed','guide-claude','guide-turbo','guide-prepare-continue','live'])by('settings-answers').append(by(id).closest('label'));
by('settings-answers').append(by('guide-preparation-options'));
by('settings-player').append(by('switch-player'),by('practice'));
by('guide-chat-player-settings').hidden=false;
const screens=['home','library','guide','tracker','settings','help'];
let initialScreen=null;
try{initialScreen=sessionStorage.getItem('guide-current-screen');}catch{}
function showScreen(screen){
  if((screen==='guide'||screen==='tracker')&&by('adventure-current').hidden)screen='home';
  if(shell.dataset.screen!==screen){
    if(shell.dataset.screen==='guide'){
      suspendReading();
      const history=by('history');
      if(activeCampaign&&history.clientHeight)try{sessionStorage.setItem('guide-chat-'+activeCampaign,history.scrollTop);}catch{}
    }
    shell.dataset.screen=screen;
    try{sessionStorage.setItem('guide-current-screen',screen);}catch{}
    if(screen==='guide'){
      resumeReading();
      const history=by('history');
      let top=null;
      if(activeCampaign)try{top=sessionStorage.getItem('guide-chat-'+activeCampaign);}catch{}
      history.scrollTop=top===null?history.scrollHeight:Number(top);
    }
  }
  for(const name of screens)by('screen-'+name).setAttribute('aria-current',name===screen?'page':'false');
  if(screen==='guide')fitWorkspace();
  if(screen==='home'&&activeCampaign)void homeTracker(activeCampaign).catch(()=>{});
  if(screen==='tracker'&&activeCampaign)void showTracker(activeCampaign).catch(error=>{by('feedback').textContent=error.message;});
  else hideTracker();
}
for(const screen of screens)by('screen-'+screen).addEventListener('click',()=>showScreen(screen));
by('welcome-add-game').addEventListener('click',()=>{
  showScreen('library');
  by('new-adventure').open=true;
});
by('rail-overview').addEventListener('click',()=>showScreen('home'));
by('rail-objectives').addEventListener('click',()=>focusWorkspace('guide'));
by('rail-audit').addEventListener('click',()=>{
  showScreen('guide');
  by('guide-modes').querySelector('[data-mode=audit]').click();
});
by('rail-tracker').addEventListener('click',()=>showScreen('tracker'));
by('rail-memory').addEventListener('click',()=>{
  openGameOptions('adventure-memory-details');
});
owner.addEventListener('toggle',()=>{if(!owner.open)owner.open=true;});
document.addEventListener('adventure-selected',()=>showScreen('home'));
function fitWorkspace(){
  if(by('adventure-current').hidden||shell.dataset.screen!=='guide')return;
  const top=layout.getBoundingClientRect().top;
  const pageTop=top+window.scrollY;
  layout.style.setProperty('--workspace-top',Math.round(Math.max(0,pageTop))+'px');
}
const workspaceSize=new ResizeObserver(fitWorkspace);
workspaceSize.observe(by('owner'));
workspaceSize.observe(document.querySelector('.workspace-heading'));
workspaceSize.observe(document.querySelector('.guide-toolbar'));
workspaceSize.observe(by('guide-chapters'));
window.addEventListener('resize',fitWorkspace);
function focusWorkspace(side){
  showScreen('guide');
  const chat=by('history');
  const leaving=layout.dataset.focus==='companion'&&side!=='companion';
  if(leaving)collapsedChat={campaign:by('campaign').value,top:chat.scrollTop};
  if(layout.dataset.focus!==side)suspendReading();
  layout.dataset.focus=side;
  for(const name of ['guide','companion'])by(name+'-tab').setAttribute('aria-pressed',String(side===name));
  try{sessionStorage.setItem('guide-focus',side);}catch{}
  if(side==='companion'){
    if(collapsedChat?.campaign===by('campaign').value)chat.scrollTop=collapsedChat.top;
    collapsedChat=null;
  }else resumeReading();
}
try{if(sessionStorage.getItem('guide-focus')==='companion')layout.dataset.focus='companion';}catch{}
for(const name of ['guide','companion'])by(name+'-tab').setAttribute('aria-pressed',String((layout.dataset.focus??'guide')===name));
function companionTab(settings){
  if(settings){openGameOptions();return;}
  focusWorkspace('companion');
  pane.hidden=false;
}
by('guide-tab').addEventListener('click',()=>referenceOpen?showReference(false):focusWorkspace('guide'));
by('companion-tab').addEventListener('click',()=>companionTab(false));
by('companion-chat-tab').addEventListener('click',()=>companionTab(false));
by('companion-config-tab').addEventListener('click',()=>companionTab(true));
if(demo){
  document.querySelector('main h1').after(Object.assign(document.createElement('p'),{
    className:'preview-notice',textContent:'Local preview · Pretend AI · No ChatGPT calls',
  }));
  by('name').value='Preview player';
  by('passphrase').value='guide-demo-only';
  by('login').querySelector('button').textContent='Open preview';
  const toggle=by('live');
  toggle.checked=true;
  toggle.closest('label').lastChild.textContent=' Use the pretend AI';
  by('generation-author-option').lastChild.textContent=' Write and review with the demo';
  by('guide-generation').elements.author.checked=true;
}

function source(parent,url,label){
  if(!/^https:\/\//.test(url??''))return;
  if(demo&&new URL(url).hostname.endsWith('.invalid')){line(parent,label,'small');return;}
  const link=line(parent,label,'a');
  link.href=url;
  link.target='_blank';
  link.rel='noopener noreferrer';
  return link;
}

function control(parent,label,operation){
  const button=line(parent,label,'button');
  button.type='button';
  button.addEventListener('click',run(operation));
  return button;
}

function card(parent,title){
  const entry=line(parent,'','article');
  entry.className='adventure-card';
  line(entry,title,'h4');
  return entry;
}

function route(parent,access){
  if(!access?.route)return;
  if(access.location)line(parent,'Start at '+access.location);
  const stops=access.route.split(/\s*>\s*/).filter(Boolean);
  const map=line(parent,'','ol');
  map.className='adventure-route';
  map.setAttribute('aria-label','Landmarks in travel order');
  for(const stop of stops)line(map,stop,'li');
  line(parent,'Route schematic · landmarks in travel order','small');
  if(access.menu)line(parent,access.menu);
}

function landingVisual(parent,visual){
  if(!visual?.url||!visual.title)return;
  const frame=line(parent,'','figure');
  frame.className='guide-landmark-visual';
  if(/^\/guide-art\/[a-z0-9][a-z0-9.-]+\.(?:webp|png|jpg)$/iu.test(visual.image??'')&&visual.alt&&visual.credit){
    const full=line(frame,'','a');
    full.href=visual.image;full.target='_blank';full.rel='noopener noreferrer';
    const image=line(full,'','img');
    image.src=visual.image;image.alt=visual.alt;image.loading='lazy';
    full.title='Open full-size image';
  }
  const caption=line(frame,'','figcaption');
  const description=[visual.caption??visual.locator,visual.credit].filter(Boolean).join(' · ');
  if(description)line(caption,description,'span');
  source(caption,visual.url,visual.title)?.classList.add('chapter-visual');
  if(visual.revisionUrl)source(caption,visual.revisionUrl,'Source revision');
}

const evidenceLabels={
  'official-model-review':'Guide written and reviewed through the connected ChatGPT provider',
  'editorial-mock-review':'Editorial rehearsal · pretend AI',
  'unverified-model-review':'Earlier review · provider evidence unavailable',
  'editorial-public-evidence':'Editor-reviewed public evidence',
};
function drawSources(entry,row){
  const label=evidenceLabels[row.source?.evidenceClass];
  if(label)line(entry,label,'small').className='guide-evidence';
  if(row.sourceRefs){
    const details=line(entry,'','details');
    line(details,'Sources for this objective','summary');
    const unique=new Map();
    for(const [field,refs] of Object.entries(row.sourceRefs))for(const ref of refs){
      const key=JSON.stringify([ref.url,ref.locator]);
      if(!unique.has(key))unique.set(key,{ref,fields:[]});
      unique.get(key).fields.push(field);
    }
    const list=line(details,'','ul');
    for(const {ref,fields:applies} of unique.values()){
      const group=line(list,'','li');
      source(group,ref.url,ref.title+' · '+ref.locator);
      line(group,' '+applies.join(' / '),'small');
      source(group,ref.revisionUrl,' Revision record');
    }
  }else if(row.sourceRef)source(entry,row.sourceRef.url,row.sourceRef.title+' · '+row.sourceRef.locator);
  else if(row.source?.fixture)line(entry,'Practice reference','small');
  if(row.sourceRef?.revisionUrl)source(entry,row.sourceRef.revisionUrl,' · revision record');
}

function showReference(open){
  if(open===referenceOpen)return;
  if(open)showScreen('guide');
  referenceOpen=open;
  const reader=by('guide-reader');
  if(open){persistReading();referenceTop=reader.scrollTop;}
  reader.hidden=open;
  by('game-reference').hidden=!open;
  by('game-reference-open').setAttribute('aria-expanded',String(open));
  by('game-reference-open').textContent=open?'Return to guide':'Game reference';
  focusWorkspace('guide');
  if(!open){referenceRequest++;reader.scrollTop=referenceTop;}
}

async function loadReference(offset=0,{keepPosition=false}={}){
  const campaign=selected(),serial=++referenceRequest,form=by('game-reference-search');
  const reference=by('game-reference'),top=keepPosition?reference.scrollTop:0;
  const results=by('game-reference-entries'),pages=by('game-reference-pages'),count=by('game-reference-count');
  count.textContent='Finding matching objectives…';
  const found=await api('guide.reference',{campaign,...fields(form),offset});
  if(serial!==referenceRequest||campaign!==selected())return;
  referenceOffset=offset;
  const categories={story:'Main story',unlock:'Unlocks',optional:'Optional activities',collectible:'Collectibles',
    checkpoint:'Checkpoints',navigation:'Navigation',preparation:'Preparation',shop:'Shops',farming:'Repeatable encounters'};
  for(const [select,options,title] of [[form.elements.area,found.areas,'All areas'],[form.elements.category,found.categories,'All categories']]){
    const value=select.value;
    select.replaceChildren(new Option(title,''),...options.map(option=>new Option(select===form.elements.category?categories[option]??option:option,option)));
    select.value=options.includes(value)?value:'';
  }
  count.textContent=found.total===1?'1 matching objective':found.total?
    (offset+1)+'–'+(offset+found.entries.length)+' of '+found.total+' objectives':'No reviewed objectives match this search.';
  results.replaceChildren();pages.replaceChildren();
  for(const row of found.entries){
    const entry=card(results,row.title);
    line(entry,[row.region,categories[row.category]??row.category,statuses[row.status.state]].filter(Boolean).join(' · '),'small');
    const note=routeNote(row);
    if(note)line(entry,note).className='adventure-note';
    for(const fact of row.facts)line(entry,fact);
    route(entry,row.access);
    drawSources(entry,row);
    control(entry,'Ask about this objective',async()=>referenceObjective(row.id,row.title));
  }
  if(offset)control(pages,'Previous page',()=>loadReference(Math.max(offset-24,0)));
  if(offset+found.entries.length<found.total)control(pages,'Next page',()=>loadReference(offset+found.entries.length));
  reference.scrollTop=top;
}
by('game-reference-open').addEventListener('click',run(async()=>{
  showReference(!referenceOpen);
  if(referenceOpen)await loadReference();
}));
by('game-reference-search').addEventListener('submit',run(()=>loadReference()));
document.addEventListener('guide-document',()=>showReference(false));

function renderInlineRoute(snapshot){
  const map=by('inline-route-map'), panel=by('inline-route-content'), overview=snapshot.edition?.routeOverview;
  map.hidden=!overview?.length;
  panel.replaceChildren();
  if(map.hidden)return;
  line(panel,'Travel order schematic','figcaption');
  const stops=line(panel,'','ol');
  stops.className='guide-overview-stops';
  for(const [label,description,id] of overview){
    const item=line(stops,'','li');
    line(item,label,'strong');
    const target=snapshot.rows.some(row=>row.id===id&&row.inScope);
    if(target)control(item,description,async()=>document.dispatchEvent(new CustomEvent('guide-open',{detail:id})));
    else line(item,description);
  }
  if(snapshot.edition.maps)source(panel,snapshot.edition.maps.url,snapshot.edition.maps.title);
}
const chapterOf=(_snapshot,row)=>row.chapter??row.region;
function routeNote(row){
  if(row.budgetReason)return row.budgetReason==='Cost requires fresh resource or discount evidence.'?
    'Check the ingredient or material counts before planning this step.':row.budgetReason;
  if(row.deferral?.active)return row.deferral.reason;
  if(row.requiredFirst?.length)return 'First: '+row.requiredFirst.join(' and ')+'.';
  if(row.status.reason==='A prerequisite needs fresh evidence.')return 'Confirm the required game event before attempting this step.';
  return row.status.reason;
}

function drawResourceCheck(parent,check,campaign,observations){
  const form=line(parent,'','form');
  form.className='adventure-inline route-resource';
  const condition=line(form,check.label,'label');
  const choice=line(condition,'','select');
  choice.append(new Option('Unverified',''),new Option('Confirmed','true'),new Option('Observed absent','false'));
  choice.value=String(check.condition??'');
  const stockLabel=line(form,'Current '+check.item,'label');
  const count=line(stockLabel,'','input');
  count.type='number';count.min='0';count.step='1';count.value=check.stock??'';
  line(form,'Save observations','button');
  form.addEventListener('submit',run(async()=>{
    const save=(kind,subject,value)=>api('guide.observe',{campaign,kind,subject,value,
      state:value===null?'UNKNOWN':'KNOWN',key:crypto.randomUUID(),expected:observations[JSON.stringify([subject,kind])]??null});
    if(choice.value!==String(check.condition??''))await save('flag',check.flag,choice.value===''?null:choice.value==='true');
    if(count.value!==String(check.stock??''))await save('inventory',check.item,count.value===''?null:Number(count.value));
    await refresh(campaign);
  }));
}

function activeChapter(snapshot,rows,position){
  const {campaign}=snapshot;
  const browsed=campaign.mode==='complete'?currentChapter:null;
  const selection=rows.find(row=>row.id===position?.objective&&row.region===campaign.region)??rows.find(row=>
    row.region===campaign.region&&row.inScope&&row.status.state==='ELIGIBLE'&&row.priority==='mandatory')??rows.find(row=>row.region===campaign.region);
  return browsed??selection?.chapter;
}

function chapterLead(panel,snapshot,rows,title){
  const chapter=snapshot.edition?.chapters?.[title];
  if(!title)return;
  const reviewed=rows.filter(row=>row.chapter===title&&row.inScope);
  if(chapter){
    const header=line(panel,'','section');
    header.className='chapter-lead';
    if(chapter.art){
      const img=line(header,'','img');
      img.src=chapter.art; img.alt='';
    }else header.classList.add('chapter-without-art');
    const caption=line(header,'','div');
    caption.className='chapter-caption';
    line(caption,chapter.area,'small');
    line(caption,title,'h4');
    line(caption,chapter.summary);
    line(caption,reviewed.filter(row=>row.status.state==='COMPLETE').length+' of '+reviewed.length+' reviewed objectives checked','small');
    if(chapter.art)line(caption,'Original atmosphere illustration','small').className='chapter-credit';
  }else if(snapshot.presentation)line(panel,title,'h4').className='generated-chapter-heading';
  else return;
  const {campaign}=snapshot;
  const saved=rows.find(row=>row.id===campaign.checkpoint.objective&&row.region===campaign.region&&row.status.state==='ELIGIBLE');
  const current=saved??rows.find(row=>row.id===snapshot.routeOrder[0]);
  const browsing=title!==current?.chapter&&Boolean(current);
  const context=line(panel,'','div');
  context.className='chapter-context';
  line(context,current?'Playing · '+snapshot.here+' · '+current.title:'Playing · '+snapshot.here,'p');
  if(browsing)line(context,'Reading a different chapter. What’s next? follows your confirmed progress.','p');
  const anchor=reviewed.find(row=>row.priority==='mandatory'&&row.status.state==='ELIGIBLE')??
    reviewed.find(row=>row.status.state==='ELIGIBLE')??reviewed.find(row=>row.priority==='mandatory')??reviewed[0];
  if(anchor)control(context,'Ask about this section',async()=>referenceObjective(anchor.id,title));
  if(snapshot.checkpointSettings?.prepareFirst&&chapter?.preparation){
    const prep=line(context,chapter.preparation,'p');
    prep.className='chapter-preparation';
  }
  if(!chapter)return;
  const map=line(panel,'','figure');map.className='chapter-map';
  line(map,'Route schematic · landmarks in travel order','figcaption');
  const landmarks=(parent,dialog)=>{
    const stops=line(parent,'','ol');
    for(const [label,objective] of chapter.waypoints){
      const item=line(stops,'','li');
      if(rows.some(row=>row.id===objective&&row.inScope))control(item,label,async()=>{
        dialog?.close();
        openObjective(objective);
      });
      else line(item,label,'span');
    }
  };
  landmarks(map);
  control(map,'Enlarge route',async()=>{
    const dialog=by('guide-route-dialog'), content=by('guide-route-dialog-content');
    content.replaceChildren();
    line(content,title,'h3');
    landmarks(content,dialog);
    source(content,chapter.source.url,chapter.source.title);
    landingVisual(content,chapter.visual);
    dialog.showModal();
  });
  source(map,chapter.source.url,chapter.source.title+' · '+chapter.source.locator);
  landingVisual(map,chapter.visual);
}

const chapterReadable=chapter=>Boolean(chapter?.reader||chapter?.published?.length);
function chapterDestinations(outline){
  const chapters=new Map();
  for(const section of outline)
    for(const id of section.published??[])
      if(!chapters.has(id))chapters.set(id,section.title);
  return chapters;
}
const readerChapterFor=(snapshot,row,destinations=chapterDestinations(snapshot.wholeGuide?.sections??[]))=>
  destinations.get(row.id)??chapterOf(snapshot,row);
const readerHeading=value=>String(value??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

function adventureChapterTitle(snapshot){
  const {campaign,wholeGuide,rows,routeOrder}=snapshot;
  const outline=wholeGuide?.sections??[];
  const checkpoint=[campaign.checkpoint?.objective,routeOrder[0]]
    .map(id=>rows.find(row=>row.id===id&&row.region===campaign.region)).find(Boolean);
  return outline.find(row=>row.title===campaign.region)?.title??(checkpoint?readerChapterFor(snapshot,checkpoint):null)??
    (wholeGuide?.context?.startedFrom===campaign.region?outline.find(chapterReadable)?.title:null);
}

function drawReaderSources(parent,entries,label='Sources'){
  if(!entries?.length)return;
  const references=line(parent,'','details');
  line(references,label,'summary');
  const list=line(references,'','ul');
  for(const ref of entries){
    const item=line(list,'','li');
    source(item,ref.url,ref.title);
    if(ref.locator)line(item,ref.locator,'small');
  }
}

function drawReturnNotes(parent,notes,spoilers){
  const relevant=(notes??[]).filter(note=>note.resumeWhen&&note.references?.length);
  if(!relevant.length||spoilers==='none'||spoilers===false)return;
  const details=line(parent,'','details');
  details.className='reader-return-notes';
  line(details,'Keep in mind for later','summary');
  line(details,'These are guide notes about later unlocks and return visits.','small');
  const list=line(details,'','ul');
  for(const note of relevant){
    const item=line(list,'','li');
    line(item,note.subject,'strong');
    renderMarkdown(item,note.notes);
    if(spoilers!=='limited')line(item,note.resumeWhen,'small');
    drawReaderSources(item,note.references);
  }
}

async function showPassageRevision(result,campaign){
  if(campaign!==activeCampaign)return;
  if(result.changed)await refresh(campaign);
  by('feedback').textContent=result.changed?'Passage updated. The earlier wording is under Change beside the passage.':
    'The passage already has this wording.';
}

function drawRevisionForm(parent,campaign,chapter,anchor){
  const form=line(parent,'','form');
  const label=line(form,'What should change in this passage?','label');
  const input=line(label,'','textarea');input.required=true;input.rows=2;
  const submit=line(form,'Revise this passage','button');submit.type='submit';
  const cancel=line(form,'Cancel revision','button');cancel.type='button';cancel.hidden=true;
  const notice=line(form,'','small');notice.setAttribute('role','status');
  form.addEventListener('submit',run(async event=>{
    event.preventDefault();
    const message=input.value.trim();
    if(!message)return;
    const controller=new AbortController(), workId=crypto.randomUUID();
    const stop=()=>{
      controller.abort();
      void api('player.cancelWork',{id:workId}).catch(()=>{});
    };
    cancel.addEventListener('click',stop,{once:true});
    submit.disabled=true;cancel.hidden=false;
    notice.textContent='Revising this passage…';
    try{
      await requestPlayer('player.generate',{campaign:campaign.id,scope:'revise-reader',useModel:true,message,workId,
        revisionTarget:{chapter:chapter.id,anchor,expected:chapter.reader.revision}},async result=>{
        notice.textContent=result.changed?'Passage updated.':'The passage already has this wording.';
        await showPassageRevision(result,campaign.id);
      },controller.signal);
      if(notice.textContent==='Revising this passage…')notice.textContent='Check the connection prompt to continue this revision.';
    }catch(error){
      notice.textContent=controller.signal.aborted?'Revision cancelled. The earlier wording is available.':error.message;
    }finally{
      cancel.removeEventListener('click',stop);
      submit.disabled=false;cancel.hidden=true;
    }
  }));
}

function completeReader(panel,snapshot){
  const {campaign,wholeGuide,presentation,rows,editable,observations}=snapshot;
  const outline=wholeGuide?.sections??[];
  const chapter=outline.find(row=>row.title===currentChapter);
  const destinations=chapterDestinations(outline);
  const objectives=rows.filter(row=>row.inScope&&readerChapterFor(snapshot,row,destinations)===currentChapter);
  const article=line(panel,'','article');
  article.className='complete-reader';
  const header=line(article,'','header');
  const art=presentation?.hero??presentation?.scenes?.[0]??presentation?.art;
  if(art){
    const image=line(header,'','img');
    image.src=art;image.alt='';image.referrerPolicy='no-referrer';
    image.addEventListener('error',()=>image.remove(),{once:true});
  }
  const title=line(header,'','div');
  if(chapter?.group&&chapter.group!==chapter.title)line(title,chapter.group,'p');
  line(title,currentChapter??'Complete Walkthrough','h4').tabIndex=-1;
  const actual=line(article,'','p');
  actual.className='reader-actual';
  line(actual,'Your adventure location','strong');
  actual.append(document.createTextNode(' '+snapshot.here));
  const savedChapter=adventureChapterTitle(snapshot);
  if(savedChapter&&savedChapter!==currentChapter){
    const matching=outline.find(row=>row.title===savedChapter);
    const pending=matching&&!chapterReadable(matching);
    chapterLink(actual,savedChapter,snapshot,pending?'Your route section (in preparation)':'Return to your route').className='reader-return';
  }
  const here=objectives.filter(row=>row.status.state==='COMPLETE').length;
  if(objectives.length)actual.append(document.createTextNode(' · '+here+' of '+objectives.length+' reviewed objectives complete in this section'));
  if(chapter?.reader)control(actual,'Ask about this chapter',async()=>referenceChapter(chapter.id,chapter.title)).className='reader-chapter-chat';

  const body=line(article,'','div');
  body.className='reader-body';
  const chapterSources=[];
  const addSources=entries=>{for(const ref of entries??[])if(ref?.url&&!chapterSources.some(row=>row.url===ref.url))chapterSources.push(ref);};
  const block=(parent,content,heading,anchor)=>{
    if(!content)return;
    const section=line(parent,'','section');
    section.dataset.readingAnchor=anchor;
    const chapterTitle=readerHeading(currentChapter);
    const blockTitle=readerHeading(content.heading);
    const label=blockTitle&&blockTitle!==chapterTitle?content.heading:heading;
    const markdown=renderMarkdown(section,content.markdown);
    const repeated=new Set([chapterTitle,readerHeading(label)]);
    while(markdown.firstElementChild?.matches('h3,h4,h5,h6')&&repeated.has(readerHeading(markdown.firstElementChild.textContent)))
      markdown.firstElementChild.remove();
    let headingNode=null;
    if(label){
      headingNode=line(section,label,'h5');
      headingNode.tabIndex=-1;
      section.insertBefore(headingNode,markdown);
    }
    addSources(content.references);
    const history=(chapter.readerHistory??[]).filter(prior=>prior.anchor===anchor);
    const canRevise=editable&&chapter.reader.revision&&planAvailable;
    if(canRevise||history.length){
      const toggle=document.createElement('button');
      toggle.type='button';toggle.className='reader-passage-edit';toggle.textContent=canRevise?'Change':'Earlier wording';
      toggle.setAttribute('aria-expanded','false');
      const panel=document.createElement('div');
      panel.className='reader-passage-options';panel.hidden=true;
      toggle.addEventListener('click',()=>{panel.hidden=!panel.hidden;toggle.setAttribute('aria-expanded',String(!panel.hidden));});
      if(headingNode)headingNode.append(' ',toggle);else section.insertBefore(toggle,markdown);
      section.insertBefore(panel,markdown);
      if(canRevise)drawRevisionForm(panel,campaign,chapter,anchor);
      for(const prior of history.toReversed()){
        const earlier=line(panel,'','details');
        line(earlier,'Earlier wording · '+new Date(prior.at).toLocaleString(),'summary');
        renderMarkdown(earlier,prior.block.markdown);
      }
    }
  };
  if(chapter?.reader){
    const {entry,discoveries,route}=chapter.reader;
    const context=line(body,'','div');
    context.className='reader-context';
    block(context,entry,'Entering this section','entry');
    block(context,discoveries,'New in this section','discoveries');
    for(const [index,content] of route.entries())block(body,content,index===0?'Route':null,'route-'+index);
    drawReturnNotes(body,chapter.reader.carryForward,campaign.preferences?.spoilers);
  }else if(objectives.length){
    for(const row of objectives){
      const section=line(body,'','section');
      section.dataset.objective=row.id;
      section.tabIndex=-1;
      line(section,row.title,'h5');
      for(const fact of row.facts??[])line(section,fact);
      route(section,row.access);
      landingVisual(section,row.visual);
      if(row.steps.length){
        const list=line(section,'','ol');
        for(const step of row.steps)line(list,step,'li');
      }
      drawSources(section,row);
    }
  }else{
    line(body,chapter?.state==='source-gap'?'This section still needs applicable sources.':
      chapter&&wholeGuide?.state==='paused'?'This section is still being prepared. Guide research is paused.':
      chapter?'This section will open when its research is ready.':'Your walkthrough will appear here as sections are written.');
    if(chapter){
      const index=outline.indexOf(chapter);
      const available=outline.slice(0,index).findLast(chapterReadable)??outline.slice(index+1).find(chapterReadable);
      if(available)chapterLink(line(body,'','p'),available.title,snapshot,'Read '+available.title);
    }
  }
  addSources(chapter?.outlineReferences);
  drawReaderSources(body,chapterSources,'Sources for this chapter · '+chapterSources.length);
  if(chapter?.gaps?.length){
    const gaps=line(body,'','details');
    line(gaps,'Open research questions','summary');
    const list=line(gaps,'','ul');
    for(const gap of chapter.gaps)line(list,gap,'li');
  }
  if(objectives.length){
    const checks=line(body,'','details');checks.className='reader-checklist';checks.id='reader-checklist';
    checks.open=Boolean(document.getElementById('guide-reader').dataset.checklistOpen);
    checks.addEventListener('toggle',()=>{document.getElementById('guide-reader').dataset.checklistOpen=checks.open?'1':'';});
    line(checks,'Checklist and reference','summary');
    for(const row of objectives){
      const item=line(checks,'','section');
      if(chapter?.reader){item.dataset.objective=row.id;item.tabIndex=-1;}
      line(item,row.title,'h6');
      const enabled=['ELIGIBLE','COMPLETE'].includes(row.status.state)&&!row.budgetReason;
      for(const criterion of row.status.criteria)
        drawConfirmation(item,criterion,row,campaign,observations,editable&&(enabled||criterion.value===true));
      const related=line(item,'','div');
      control(related,'Find in reference',async()=>{
        showReference(true);
        by('game-reference-search').elements.query.value=row.title;
        await loadReference(0);
      });
      control(related,'Ask about this',async()=>referenceObjective(row.id,row.title));
    }
  }else if(chapter?.reader){
    const tracking=line(body,'','details');
    line(tracking,'Optional checklists','summary');
    line(tracking,'This chapter is ready to read. Reviewed checkboxes are not available here yet.');
    control(tracking,'Open adventure checklists',async()=>by('checklists-open').click());
  }
  if(chapter){
    const index=outline.indexOf(chapter);
    const nav=line(article,'','nav');nav.setAttribute('aria-label','Adjacent guide sections');
    for(const [label,neighbor] of [['Previous',outline[index-1]],['Next',outline[index+1]]]){
      if(!neighbor)continue;
      const status=chapterReadable(neighbor)?'':neighbor.state==='source-gap'?' (needs sources)':' (in preparation)';
      chapterLink(nav,neighbor.title,snapshot,label+': '+neighbor.title+status);
    }
  }
}

function drawConfirmation(parent,criterion,row,campaign,observations,editable){
  if(!editable){
    line(parent,(criterion.value===true?'Done · ':'')+criterion.goal,'p');
    return;
  }
  const label=line(parent,'','label');
  const input=line(label,'','input');
  input.type='checkbox';input.checked=criterion.value===true;
  label.append(document.createTextNode(criterion.goal));
  input.addEventListener('change',run(async()=>{
    input.disabled=true;
    try{
      await api('guide.check',{campaign:campaign.id,key:crypto.randomUUID(),objective:row.id,stage:criterion.stage,done:input.checked,
        expected:observations[JSON.stringify([row.id,criterion.stage])]??null});
      await refresh(campaign.id);
    }catch(error){input.checked=!input.checked;input.disabled=false;throw error;}
  }));
}

function updateLocation(parent){
  control(parent,'Update my location',()=>{
    openGameOptions('guide-location');
    by('guide-location').elements.region.focus();
  });
}

function walkthrough(snapshot,position){
  const {campaign,rows,editable,observations}=snapshot;
  const panel=by('guide-walkthrough');
  panel.replaceChildren();
  const inScope=rows.filter(row=>row.inScope);
  const complete=inScope.filter(row=>row.status.state==='COMPLETE').length;
  const progressText=(inScope.length?complete+' of '+inScope.length+' reviewed objectives complete':'No reviewed objectives yet')+
    (campaign.preferences.policy==='story'?' · Story scope':'');
  by('guide-progress').textContent=progressText;
  by('workspace-progress').textContent=modes[campaign.mode]+' · '+progressText;
  const progress=by('adventure-progress');
  progress.max=Math.max(1,inScope.length);
  progress.value=complete;
  if(campaign.mode==='complete'){completeReader(panel,snapshot);return;}
  if(campaign.mode==='audit'){
    const location=line(panel,'','section');
    location.className='guide-next-checkpoint';
    line(location,'Current area · '+snapshot.here,'h4');
    if(editable)updateLocation(location);
  }
  if(campaign.mode==='audit'&&rows.length){
    const counts=Object.groupBy(inScope,row=>row.budgetReason?'RESOURCE_BLOCKED':row.status.state);
    const available=counts.ELIGIBLE?.length??0;
    const missed=counts.MISSED?.length??0;
    const summary=line(panel,'','section');
    summary.className='audit-counts';
    line(summary,'Remaining play','h4');
    const totals=line(summary,'','ul');
    for(const [value,label] of [[available,'available'],[inScope.length-complete,'remaining'],[missed,'missed']]){
      const item=line(totals,'','li');line(item,String(value),'strong');line(item,label,'span');
    }
    line(summary,'From your reviewed checklist. You can choose what to tackle next.','p');
  }
  if(campaign.mode==='interactive'){
    const next=rows.find(row=>row.id===snapshot.routeOrder[0]&&row.status.state==='ELIGIBLE'&&!row.budgetReason&&row.region===campaign.region);
    const checkpoint=line(panel,'','section');
    checkpoint.className='guide-next-checkpoint';
    line(checkpoint,next?'Next checkpoint · '+next.title:'Current area · '+snapshot.here,'h4');
    if(next){
      if(next.access?.location)line(checkpoint,'Start at '+next.access.location);
      if(next.steps[0])line(checkpoint,next.steps[0]);
      if(next.status.criteria[0])line(checkpoint,'Stop when '+next.status.criteria[0].goal,'small').className='checkpoint-stop';
      if(next.sourceRef?.url)source(checkpoint,next.sourceRef.url,next.sourceRef.title??'Checkpoint source');
      control(checkpoint,'Open checkpoint',async()=>openObjective(next.id));
    }else line(checkpoint,'Use your checklist or ask what’s next from your confirmed position.');
    if(editable)updateLocation(checkpoint);
  }
  const currentChapterTitle=adventureChapterTitle(snapshot);
  const currentReader=snapshot.wholeGuide?.sections?.find(section=>section.title===currentChapterTitle)?.reader;
  drawReturnNotes(panel,currentReader?.carryForward,campaign.preferences?.spoilers);
  const chapter=activeChapter(snapshot,rows,position);
  if(campaign.mode==='interactive'&&chapter){
    const landmarks=line(panel,'','details');landmarks.className='interactive-route-reference';
    line(landmarks,'Route and landmarks','summary');
    chapterLead(landmarks,snapshot,rows,chapter);
  }
  if(snapshot.collection&&campaign.mode==='audit'){
    const {region,storyCleared,groups}=snapshot.collection;
    const summary=line(panel,'','section');summary.className='collection-progress';
    line(summary,region+' checklist','h4');
    line(summary,storyCleared?'Story clear confirmed.':'Story clear still open.');
    for(const {label,checked,published,total} of groups)line(summary,label+' · '+checked+' checked · '+published+' of '+total+' published');
  }
  const list=line(panel,'','div');
  let visible=(campaign.mode==='audit'?rows:inScope).filter(row=>{
    if(campaign.mode==='interactive'&&(snapshot.edition?.chapters||snapshot.wholeGuide))return row.region===campaign.region;
    return true;
  });
  if(campaign.mode==='audit'){
    const order=row=>row.deferral?.active?1:row.status.state==='MISSED'?2:
      row.budgetReason?3:row.status.state==='ELIGIBLE'?0:row.status.state==='COMPLETE'?5:4;
    visible=visible.toSorted((left,right)=>order(left)-order(right));
  }
  const limit=campaign.mode==='interactive'?12:28;
  let index=0;
  const more=control(panel,'Show more objectives',page);
  function page(){
    const beforeAnchor=position?.objective?visible.findIndex(row=>row.id===position.objective)+1:0;
    const until=Math.min(Math.max(index+limit,pageCount,beforeAnchor),visible.length);
    while(index<until){
      const row=visible[index++];
      const entry=card(list,row.title);
      entry.dataset.objective=row.id;
      entry.dataset.category=row.category;
      entry.tabIndex=-1;
      const badges=[row.priority==='mandatory'?null:'Optional',row.status.state==='COMPLETE'?'Complete':null,
        !row.inScope?'Outside your selected scope':null].filter(Boolean);
      if(badges.length)line(entry,badges.join(' · ')).className='adventure-status';
      const note=routeNote(row);
      if(note)line(entry,note).className='adventure-note';
      if(row.status.reset)line(entry,'Repeatable · '+row.status.reset);
      if(row.status.observation)line(entry,'Observed '+row.status.observation.basis+' · '+(row.status.observation.value??row.status.observation.state),'small');
      showCustomizations(entry,row.customizations);
      const ready=['ELIGIBLE','COMPLETE'].includes(row.status.state)&&!row.budgetReason;
      if(editable&&row.inScope&&row.status.state==='ELIGIBLE'&&row.resourceChecks?.length){
        for(const check of row.resourceChecks)drawResourceCheck(entry,check,campaign.id,observations);
      }
      if(campaign.mode==='interactive'&&ready){
        for(const fact of row.facts??[])line(entry,fact);
        route(entry,row.access);
        landingVisual(entry,row.visual);
        if(row.steps.length)line(entry,'Steps','h5');
        const instructions=line(entry,'','ol');
        instructions.className='guide-steps';
        for(const step of row.steps)line(instructions,step,'li');
        for(const amount of row.costs??[]){
          const condition=row.resourceChecks?.find(check=>check.item===amount.item);
          line(entry,condition?.condition===true?'Cost waived · '+condition.label:
            'Cost · '+amount.amount+' '+amount.item+(condition&&condition.condition===undefined?' if the condition is unmet':''));
        }
        for(const amount of row.rewards??[])line(entry,'Reward · '+amount.amount+' '+amount.item+(amount.when?' · '+amount.when:''));
      }
      if(campaign.checkpoint.objective===row.id)line(entry,'Current walkthrough checkpoint','small');
      else if(editable&&campaign.mode==='interactive'&&row.status.state==='ELIGIBLE'&&!row.budgetReason)control(entry,'Follow this objective',async()=>{
        await api('guide.focus',{campaign:campaign.id,objective:row.id});
        await refresh(campaign.id);
      });
      if(editable&&campaign.mode!=='audit'&&row.region===campaign.region&&row.nextArea&&row.status.state==='COMPLETE'){
        control(entry,'Continue in '+row.nextArea,async()=>{
          await api('guide.travel',{campaign:campaign.id,objective:row.id});
          currentChapter=null;pageCount=0;
          await refresh(campaign.id);
          const arrival=openSnapshot.rows.find(item=>item.region===row.nextArea&&item.status.state==='ELIGIBLE'&&item.priority==='mandatory');
          if(arrival)document.dispatchEvent(new CustomEvent('guide-open',{detail:arrival.id}));
        });
      }
      if(row.inScope)control(entry,'Ask about this objective',async()=>referenceObjective(row.id,row.title)).className='guide-context-action';
      const deferred=row.deferral?.active;
      if(editable&&row.inScope&&!row.closes&&row.priority!=='mandatory'&&
        (row.status.state==='ELIGIBLE'||deferred&&row.deferral.manual)){
        control(entry,deferred?'Put back on route':'Set aside for later',async()=>{
          await api('guide.defer',{campaign:campaign.id,objective:row.id,deferred:!deferred});
          await refresh(campaign.id);
        });
        if(campaign.mode==='audit'&&!deferred)control(entry,'Missed on this visit',async()=>{
          await api('guide.defer',{campaign:campaign.id,objective:row.id,deferred:true,observedMissed:true});
          await refresh(campaign.id);
        });
      }
      const confirmation=line(entry,'Confirm in game','div');
      confirmation.className='guide-confirmation';
      confirmation.hidden=!row.status.criteria.length;
      for(const criterion of row.status.criteria)
        drawConfirmation(confirmation,criterion,row,campaign,observations,editable&&row.inScope&&(ready||criterion.value===true));
      drawSources(entry,row);
    }
    more.hidden=index>=visible.length;
    pageCount=index;
  }
  page();
}
function drawObservationForm(){
  const {elements}=by('checkpoint-observe');
  const row=observeOptions[Number(elements.field.value)];
  const math=row&&['level','xp'].includes(row.kind);
  by('observation-number').hidden=!math;
  by('observation-choice').hidden=!row||math;
  elements.number.required=Boolean(math);
  elements.number.min=row?.kind==='level'?'1':'0';
  elements.number.value=math&&row.observation.state==='KNOWN'?row.observation.value:'';
  const choices=row?.kind==='flag'?[['true','Confirmed'],['false','Observed absent'],['unknown','Unverified']]:
    [['available','Available'],['unavailable','Unavailable'],['cleared','Cleared'],['unknown','Unverified']];
  elements.choice.replaceChildren(...choices.map(([value,label])=>new Option(label,value)));
  elements.choice.value=math?'':String(row?.observation.value??'unknown');
}

function drawCheckpoint(snapshot){
  const panel=by('checkpoint-panel'), plan=by('checkpoint-plan');
  const rules=by('checkpoint-settings').elements, policy=snapshot.checkpointSettings;
  if(!policy)return;
  checkpointRevision=policy.revision;
  rules.style.value=policy.style;rules.target.value=policy.target??'';rules.prepareFirst.checked=policy.prepareFirst;
  plan.replaceChildren();
  panel.hidden=!snapshot.checkpoint;
  if(!snapshot.checkpoint)return;
  if(panel.dataset.campaign!==snapshot.campaign.id){
    panel.dataset.campaign=snapshot.campaign.id;
    panel.open=policy.prepareFirst&&!snapshot.edition?.chapters;
  }
  showCheckpoint(plan,snapshot.checkpoint);
  const audit=snapshot.checkpointObservations;
  observeOptions=[{kind:'level',subject:'primary',label:'Current level',observation:audit.level},
    {kind:'xp',subject:'primary',label:'Current total EXP',observation:audit.xp},
    ...audit.story.map(row=>({kind:'flag',subject:row.key,label:row.label,observation:row.observation})),
    ...audit.encounters.map(row=>({kind:'encounter',subject:row.key,label:row.label,observation:row.observation}))];
  by('checkpoint-observe').elements.field.replaceChildren(...observeOptions.map((row,index)=>new Option(row.label,index)));
  drawObservationForm();
}

function chapterLink(parent,chapter,snapshot,label=chapter,readingAnchor=null){
  const link=line(parent,label,'a');
  link.href='#read-'+encodeURIComponent(chapter)+(readingAnchor?'-'+readingAnchor:'');
  if(chapter===currentChapter&&!readingAnchor)link.setAttribute('aria-current','location');
  link.addEventListener('click',run(async event=>{
    event.preventDefault();
    currentChapter=chapter;
    pageCount=0;
    chapterNav(snapshot);
    walkthrough(snapshot);
    const destination=useChapter(chapter,{jump:true,readingAnchor});
    destination?.querySelector('h4,h5')?.focus({preventScroll:true});
  }));
  return link;
}

function drawGuideCoverage(parent,guide,wasOpen){
  if(!guide)return;
  const coverage=line(parent,'','details');
  coverage.className='reader-coverage';
  coverage.open=wasOpen===true;
  line(coverage,'Guide coverage','summary');
  const policy=guide.context?.preferences?.policy;
  const scope={exhaustive:'full completion',story:'main story',flexible:'flexible completion'}[policy];
  const chapters=guide.sections??[];
  const ready=chapters.filter(chapterReadable).length;
  line(coverage,[scope?'Selected goal: '+scope:null,ready+' of '+chapters.length+' outlined sections readable'].filter(Boolean).join(' · '));
  if(guide.nextTopic)line(coverage,'Next research: '+guide.nextTopic);
  if(guide.gaps?.length){
    const list=line(coverage,'','ul');
    for(const gap of guide.gaps)line(list,gap,'li');
  }
}

function chapterNav(snapshot){
  const panel=by('guide-chapters');
  const prior=panel.dataset.campaign===snapshot.campaign.id?panel.querySelector('.reader-contents'):null;
  const query=prior?.querySelector('input')?.value??'';
  const refocus=prior?.querySelector('input')===document.activeElement;
  panel.replaceChildren();
  if(snapshot.campaign.mode!=='complete')return;
  panel.dataset.campaign=snapshot.campaign.id;
  const scoped=snapshot.rows.filter(row=>row.inScope);
  const outline=snapshot.wholeGuide?.sections??[];
  const destinations=chapterDestinations(outline);
  const extra=[...new Map(scoped.map(row=>[readerChapterFor(snapshot,row,destinations),row.region])).entries()]
    .filter(([title])=>!outline.some(row=>row.title===title)).map(([title,group])=>({title,group}));
  const chapters=[...outline,...extra];
  if(!chapters.length&&!snapshot.wholeGuide)return;
  if(chapters.length&&!chapters.some(row=>row.title===currentChapter))currentChapter=
    chapters.find(row=>row.title===snapshot.campaign.region)?.title??chapters.find(row=>row.reader)?.title??chapters[0].title;
  const contents=line(panel,'','details');
  contents.className='reader-contents';
  contents.open=prior?.open??(chapters.length<=5&&!matchMedia('(max-width: 780px)').matches);
  line(contents,'Table of contents · '+chapters.length+' sections','summary');
  drawGuideCoverage(contents,snapshot.wholeGuide,prior?.querySelector('.reader-coverage')?.open);
  const label=line(contents,'Find a section','label');
  label.className='reader-chapter-search';
  const search=line(label,'','input');search.type='search';search.value=query;
  const status=line(contents,'','small');status.setAttribute('role','status');
  const nav=line(contents,'','nav');nav.setAttribute('aria-label','Guide chapters');
  const groups=[];
  const runs=[];
  for(const row of chapters){
    if(runs.at(-1)?.title!==row.group)runs.push({title:row.group,sections:[]});
    runs.at(-1).sections.push(row);
  }
  for(const {title:group,sections} of runs){
    const block=line(nav,'','details');
    block.open=sections.some(row=>row.title===currentChapter)||chapters.length<=6;
    line(block,group,'summary');
    const list=line(block,'','ol');
    const items=[];
    for(const row of sections){
      const item=line(list,'','li');
      const text=readerHeading([group,row.title,row.topic].join(' '));
      const anchors=[];
      items.push({item,text,anchors});
      chapterLink(item,row.title,snapshot);
      if(row.state==='source-gap'&&!row.reader&&!row.published?.length)line(item,'Needs sources','small');
      else if(['queued','researching'].includes(row.state)&&!row.reader)line(item,'In preparation','small');
      const route=(row.reader?.route??[]).map(({heading},index)=>({heading,index})).filter(({heading})=>heading);
      if(!route.length)continue;
      const sub=line(item,'','details');
      sub.className='reader-chapter-stops';
      line(sub,'In this chapter','summary');
      const stops=line(sub,'','ol');
      for(const {heading,index} of route){
        const stop=line(stops,'','li');
        chapterLink(stop,row.title,snapshot,heading,'route-'+index);
        anchors.push({sub,stop,text:readerHeading(heading)});
      }
    }
    groups.push({block,items,open:block.open});
  }
  function filter(){
    const phrase=readerHeading(search.value);
    let matches=0;
    for(const {block,items,open} of groups){
      let found=0;
      for(const {item,text,anchors} of items){
        const chapterMatch=text.includes(phrase);
        const stopMatch=Boolean(phrase)&&anchors.some(stop=>stop.text.includes(phrase));
        item.hidden=!chapterMatch&&!stopMatch;
        if(!item.hidden)found++;
        for(const {sub,stop,text} of anchors){
          stop.hidden=Boolean(phrase)&&!chapterMatch&&!text.includes(phrase);
          if(phrase)sub.open=stopMatch;
        }
      }
      matches+=found;
      block.hidden=!found;
      block.open=phrase?found>0:open;
    }
    status.textContent=phrase?(matches===1?'1 matching section':matches?matches+' matching sections':'No matching sections'):'';
  }
  search.addEventListener('input',filter);
  if(query)filter();
  if(refocus){search.focus({preventScroll:true});search.setSelectionRange(search.value.length,search.value.length);}
}

const hasHeldSections=result=>result?.state==='complete'&&result.sections.some(row=>['review','source-gap'].includes(row.state));
function showWhole(result,campaign){
  if(campaign!==activeCampaign)return;
  const status=by('guide-whole-status'), form=by('guide-whole-form');
  form.hidden=!planAvailable;
  wholeRun=result;
  const running=['outlining','researching'].includes(result?.state);
  const readingStatus=by('guide-reader-build');
  const count=result?.sections.filter(row=>row.reader||row.published?.length).length??0;
  const paused=result?.state==='paused'||result?.state==='source-gap';
  readingStatus.hidden=openSnapshot?.campaign.mode!=='complete'||!running&&!paused;
  readingStatus.textContent=paused?(count?'Research paused · '+count+' sections available':'Research paused') :
    count?'Writing more sections · '+count+' available':'Researching the walkthrough…';
  by('guide-whole-build').disabled=running;
  by('guide-whole-stop').hidden=!running;
  by('guide-whole-build').textContent=['paused','source-gap'].includes(result?.state)?'Resume whole guide':
    hasHeldSections(result)?'Research remaining sections':'Build whole guide';
  const gaps=by('guide-whole-gaps');
  gaps.replaceChildren();
  gaps.hidden=!result?.gaps?.length;
  if(!result){status.textContent='';return;}
  for(const gap of result.gaps??[])line(gaps,gap,'li');
  const checked=result.sections.filter(row=>row.reader||row.published?.length).length;
  const missing=result.sections.filter(row=>row.state==='review'||row.state==='source-gap').length;
  const processed=result.sections.filter(row=>['ready','review','source-gap'].includes(row.state)).length;
  const summary=processed+' of '+result.sections.length+' outlined sections researched'+(result.sections.length&&running?' ('+Math.floor(processed/result.sections.length*100)+'%)':'')+' · '+checked+' available to read'+
    (missing?' · '+missing+' need more evidence':'');
  status.textContent=({outlining:'Finding sources for the next part of the outline',researching:'Research in progress',
    complete:'Research pass finished',paused:'Research paused','source-gap':'More sources needed'}[result.state]??'Research')+
    ' · '+summary+'.'+(Number.isInteger(trackerBuild?.percent)&&trackerBuild.percent<100?' The save tracker is '+trackerBuild.percent+'% built.':'')+(result.notice?' '+result.notice:'')+
    (result.state==='source-gap'&&result.gaps?.length?' '+result.gaps.at(-1):'');
  showWork(campaign);
  if(running&&!wholeTimer){
    wholeTimer=setInterval(async()=>{
      try{
        const {guide}=await api('guide.whole.status',{campaign,summary:true});
        if(campaign!==activeCampaign)return;
        showWhole(guide,campaign);
        const revision=JSON.stringify(guide?.sections.map(({id,state,published,reader})=>[id,state,published,reader?.revision]));
        if(wholeSignature!==revision){wholeSignature=revision;await refresh(campaign);}
      }catch{ }
    },1400);
  }else if(!running&&wholeTimer){
    clearInterval(wholeTimer);
    wholeTimer=null;
  }
}
by('guide-whole-form').addEventListener('submit',run(async event=>{
  const entered=event.currentTarget.elements.goal.value.trim(), campaign=selected();
  const researchRemaining=hasHeldSections(wholeRun)&&(!entered||entered===wholeRun.goal);
  const goal=entered||(['paused','source-gap'].includes(wholeRun?.state)||researchRemaining?wholeRun.goal:undefined);
  const button=by('guide-whole-build');
  button.disabled=true;
  try{
    await requestPlayer('player.generate',{campaign,scope:'whole',goal,researchRemaining,useModel:true,workId:crypto.randomUUID()},
      result=>showWhole(result,campaign));
  }finally{if(!['outlining','researching'].includes(wholeRun?.state))button.disabled=false;}
}));
by('guide-whole-stop').addEventListener('click',run(async()=>{
  if(wholeRun?.workId)await api('player.cancelWork',{id:wholeRun.workId});
}));

function renderGeneration(result){
  const panel=by('guide-generation-status');
  panel.replaceChildren();
  by('guide-research-progress').textContent='';
  if(!result)return;
  const status={researching:'Finding public sources…',drafting:'Writing an evidence-linked guide…',
    reviewing:'Cross-checking routes, requirements and applicability…',ready:'Reviewed guide section added.',
    'sources-ready':'Public sources are ready to browse. Writing and review use a connected ChatGPT plan.',
    'source-gap':'This pass did not verify a new guide section. Published sections are still available.',
    incomplete:'The guide pass stopped before the section could be published.',cancelled:'Guide work was cancelled.',
    'needs-refresh':'Guide settings changed. Future guidance uses the new settings. Rebuild this section for fresh research notes.'};
  line(panel,result.section+' · '+(status[result.state]??result.state));
  if(['researching','drafting','reviewing','incomplete','cancelled','source-gap'].includes(result.state))
    by('guide-research-progress').textContent=status[result.state];
  const evidenceClass=result.evidenceClass??(result.state==='ready'?'unverified-model-review':null);
  if(evidenceLabels[evidenceClass])line(panel,evidenceLabels[evidenceClass],'small');
  if(result.continuation?.heading)line(panel,'Next source section: '+result.continuation.heading,'p');
  if(result.leadCount)line(panel,result.leadCount+' source leads'+(result.published?.length?' · '+result.published.length+' reviewed objectives':''));
  for(const item of result.withheld??[])line(panel,item.title+' · '+item.reason);
  if(result.customizations?.rows.some(row=>row.guidance)){
    const notes={...result.customizations,rows:result.customizations.rows.filter(row=>row.guidance)
      .map(row=>({...row,applicability:'applies'}))};
    showCustomizations(panel,notes);
  }
  if(result.gaps?.length){
    const details=line(panel,'','details');
    line(details,'What remains unverified','summary');
    for(const gap of result.gaps)line(details,gap);
  }
}

function resetInstructionEditor(){
  editingInstruction=null;
  const form=by('instruction-edit');
  form.reset();
  form.elements.scope.disabled=false;
  by('instruction-form-title').textContent='Add an instruction';
  by('instruction-reset').hidden=true;
}

function editInstruction(row,scope,override=false){
  const {elements}=by('instruction-edit');
  editingInstruction=override?{overrides:row.id}:{id:row.id,expected:row.revision};
  for(const key of ['title','instruction','area','topic','occasion','purpose'])elements[key].value=row[key];
  elements.scope.value=scope;
  elements.scope.disabled=true;
  by('instruction-form-title').textContent=override?'Override a personal default':'Edit instruction';
  by('instruction-reset').hidden=false;
  elements.title.focus();
}

async function renderInstructions(campaign){
  const settings=await api('guide.instructions',{campaign});
  if(campaign!==activeCampaign)return;
  by('instruction-use-defaults').checked=settings.useDefaults;
  const effective=by('instruction-effective'), personal=by('instruction-personal'), history=by('instruction-history');
  for(const node of [effective,personal,history])node.replaceChildren();
  const render=(parent,row)=>{
    const entry=card(parent,row.title);
    const when=row.occasion==='departure'?'Before leaving an area':'Throughout the guide';
    line(entry,[row.origin??'personal default',when,row.area,row.state==='disabled'?'Off':'On'].filter(Boolean).join(' · '),'small');
    line(entry,row.instruction);
    return entry;
  };
  const buttons=(entry,row,scope)=>{
    control(entry,'Edit',async()=>editInstruction(row,scope));
    for(const [label,state] of [[row.state==='disabled'?'Enable':'Disable',row.state==='disabled'?'active':'disabled'],['Remove','removed']]){
      control(entry,label,async()=>{
        await api('guide.instructions.save',{campaign,scope,id:row.id,expected:row.revision,state});
        resetInstructionEditor();
        await refresh(campaign);
      });
    }
  };
  const inherited=settings.active.filter(row=>row.origin==='personal default');
  if(!settings.guide.length&&!inherited.length)line(effective,'No instructions saved for this guide.');
  for(const row of settings.guide)buttons(render(effective,{...row,origin:row.overrides?'guide override':'this guide'}),row,'guide');
  for(const row of inherited){
    const entry=render(effective,row);
    control(entry,'Override in this guide',async()=>editInstruction(row,'guide',true));
  }
  if(!settings.personal.length)line(personal,'No reusable defaults saved.');
  for(const row of settings.personal)buttons(render(personal,row),row,'personal');
  for(const row of settings.history){
    line(history,row.title+' · revision '+row.revision+' · '+row.state);
    line(history,row.instruction,'small');
  }
}

function updateAnchors(editor,rows,selectedId){
  const area=editor.section.value.trim().toLocaleLowerCase();
  const candidates=rows.filter(row=>row.inScope&&row.region.toLocaleLowerCase()===area);
  editor.after.replaceChildren(new Option('Start a new section',''),...candidates.map(row=>new Option(row.title,row.id)));
  if(candidates.some(row=>row.id===selectedId))editor.after.value=selectedId;
}

async function buildGuide(campaign,section,useModel,after,{repairEvidence=false}={}){
  if(working)return;
  working=true;
  const button=by('guide-generation').querySelector('button');
  const stop=by('guide-cancel-generation'), quickStop=by('guide-stop-research');
  const controller=new AbortController();
  const workId=crypto.randomUUID();
  const cancel=()=>{
    controller.abort();
    api('player.cancelWork',{id:workId}).catch(()=>{});
  };
  for(const control of [stop,quickStop]){
    control.hidden=false;
    control.addEventListener('click',cancel);
  }
  button.disabled=true;
  const refreshProgress=()=>{
    if(activeCampaign===campaign)api('guide.generation.status',{campaign}).then(renderGeneration).catch(()=>{});
  };
  const stream=privateGuide?new EventSource('/guide-events?'+new URLSearchParams({campaign})):null;
  let interval;
  if(stream){
    stream.addEventListener('progress',event=>{
      if(activeCampaign===campaign)renderGeneration(JSON.parse(event.data));
    });
    stream.onerror=()=>{
      stream.close();
      if(!interval)interval=setInterval(refreshProgress,450);
    };
  }else interval=setInterval(refreshProgress,450);
  try{
    await requestPlayer('player.generate',{campaign,section,useModel,workId,...(after?{after}:{}),...(repairEvidence?{repairEvidence:true}:{})},async result=>{
      if(activeCampaign!==campaign)return;
      if(result.repairNote)by('feedback').textContent=result.repairNote;
      if(result.published?.length&&!result.continuation)currentChapter=result.section;
      renderGeneration(result);
      await refresh(campaign);
    },controller.signal);
  }catch(error){
    if(!controller.signal.aborted)throw error;
    if(activeCampaign===campaign)await refresh(campaign);
  }finally{
    stream?.close();clearInterval(interval);working=false;button.disabled=false;
    for(const control of [stop,quickStop]){
      control.hidden=true;
      control.removeEventListener('click',cancel);
    }
  }
}

function renderMemories(memory){
  const panel=by('guide-memories');
  panel.replaceChildren();
  if(!memory.length)line(panel,'Save preferences, decisions or corrections you want the guide to remember.');
  for(const row of memory){
    const item=card(panel,row.label+' · '+row.kind);
    line(item,row.value);
    control(item,'Correct memory',async()=>{
      selectedMemory=row;
      const {elements}=by('guide-memory');
      elements.kind.value=row.kind;elements.subject.value=row.label;
      elements.aliases.value=row.aliases.join(', ');elements.value.value=row.value;
      elements.value.focus();
    });
  }
}

const familyLabels={navigation:'Navigation',progression:'Story and progression',requirement:'Unlocks and conditions',
  collectible:'Collectibles',optional:'Optional activities',resource:'Resource use',reference:'Reference details'};
function renderCoverage(snapshot){
  const panel=by('coverage-plan'), study=snapshot.study;
  panel.hidden=!study&&!snapshot.edition;
  panel.replaceChildren();
  if(panel.hidden)return;
  line(panel,'Coverage plan','h4');
  if(snapshot.edition)line(panel,snapshot.edition.coverage);
  if(!study)return;
  const groups=Object.groupBy(study.candidateFamilies??[],family=>family.kind);
  line(panel,'Researched '+study.section+' for '+snapshot.game.platform+' · '+snapshot.game.edition+' · '+snapshot.game.patch+'.');
  const list=line(panel,'','ul');
  for(const [kind,items] of Object.entries(groups))
    line(list,(familyLabels[kind]??kind)+' · '+items.length+' '+(items.length===1?'section':'sections')+' with leads','li');
  const pinned=study.documents.filter(item=>item.revision).length;
  line(panel,pinned+' pinned '+(pinned===1?'source':'sources')+'. Leads can inform the next reviewed section.');
  const unknowns=study.unknowns??[];
  if(unknowns.length){
    const details=line(panel,'','details');
    line(details,'Coverage still open','summary');
    for(const item of unknowns)line(details,item,'p');
  }
}

function renderStudy(study,canStage){
  const panel=by('guide-study');
  panel.replaceChildren();
  if(!study)return;
  line(panel,'Public-source leads for '+study.section,'h4');
  line(panel,'Check the release, edition and difficulty before using these leads. Coverage is partial.');
  for(const scan of study.scans.filter(item=>item.state!=='found'&&!item.url))line(panel,scan.origin+' · '+scan.state+(scan.reason?' ('+scan.reason+')':''));
  for(const reference of study.references??[])source(panel,reference.url,reference.title+' · installation reference');
  for(const document of study.documents){
    const article=card(panel,document.origin+' · '+document.title);
    source(article,document.url,document.revision?'Open source revision '+document.revision:'Open captured source');
    source(article,document.revisionUrl,' · revision record');
    const preview=line(article,'','details');
    line(preview,'Review '+document.passages.length+' leads','summary');
    for(const passage of document.passages){
      const row=card(preview,passage.kind+' · '+passage.locator.section);
      line(row,passage.text);
      if(canStage)control(row,'Draft an objective from this lead',async()=>{
        selectedPassage=passage.id;
        by('guide-passage').textContent=passage.text;
        by('guide-stage').elements.supporting.replaceChildren(...document.passages.filter(item=>item.id!==passage.id)
          .map(item=>new Option('Line '+item.locator.line+' · '+item.text,item.id)));
        by('guide-stage').hidden=false;
        by('guide-stage').elements.title.focus();
      });
    }
  }
  for(const conflict of study.conflicts)line(panel,'Review differing '+conflict.field+' references'+
    (conflict.subject?' for '+conflict.subject:'')+' · '+[...new Set(conflict.entries.map(row=>row.origin))].join(', '));
  const unknowns=line(panel,'','ul');
  for(const item of study.unknowns)line(unknowns,item,'li');
}

function renderSourcesAtStart({campaign,rows,study,generation}){
  const panel=by('guide-start-sources');
  panel.replaceChildren();
  const latest=generation?.section===campaign.region?generation:null;
  const inArea=rows.some(row=>row.inScope&&row.region===campaign.region);
  panel.hidden=inArea&&(!latest||!latest.withheld?.length&&!['sources-ready','source-gap','incomplete','cancelled'].includes(latest.state));
  if(panel.hidden)return;
  const sameArea=Boolean(study&&(study.section===campaign.region||study.section===latest?.section));
  const documents=sameArea?study.documents:[];
  const references=sameArea?study.references??[]:[];
  const choices=sameArea?study.scopeChoices??[]:[];
  const section=latest?.section??campaign.region;
  line(panel,documents.length?'Source references for '+section:'Find references for '+section,'h4');
  if(documents.length){
    line(panel,'Public research leads. The guide adds playable steps after writing and review.');
    const links=line(panel,'','ul');
    for(const doc of documents)source(line(links,'','li'),doc.url,doc.title+' · '+doc.origin+
      (doc.revision?' · revision '+doc.revision:''));
  }else if(!choices.length)line(panel,sameArea?'This search found no matching walkthrough evidence. Try a specific area, chapter or landmark.':
    'Search public walkthroughs for this area. Your guide notes and manual progress stay available.');
  if(references.length){
    const links=line(panel,'','ul');
    for(const ref of references)source(line(links,'','li'),ref.url,ref.title+' · installation reference');
  }
  if(choices.length){
    line(panel,'Which opening route are you playing?');
    for(const choice of choices)control(panel,choice.label,async()=>{
      await api('guide.location',{campaign:campaign.id,region:choice.section});
      await refresh(campaign.id);
      await buildGuide(campaign.id,choice.section,false);
    });
  }
  if(!documents.length&&!choices.length)control(panel,'Find sources',()=>buildGuide(campaign.id,section,planAvailable,latest?.after)).className='primary-action';
  else if(documents.length&&planAvailable)control(panel,'Write and review this section',async()=>{
    companionTab(false);
    await buildGuide(campaign.id,section,true,latest?.after);
  }).className='primary-action';
  if(latest?.withheld?.length&&planAvailable)control(panel,'Find evidence for held steps',()=>
    buildGuide(campaign.id,section,true,latest.after,{repairEvidence:true}));
  control(panel,'Research a different area',async()=>{
    companionTab(true);
    by('generation-panel').open=true;
    by('guide-generation').elements.section.focus();
  });
  if(planAvailable&&campaign.mode==='complete')control(panel,'Build whole guide',()=>{
    companionTab(true);
    by('generation-panel').open=true;
    by('guide-whole-form').elements.goal.focus();
  });
}

async function refresh(campaign){
  if(campaign!==(by('campaign').value||null))return;
  if(campaign!==activeCampaign){
    clearInterval(wholeTimer);wholeTimer=null;wholeRun=null;wholeSignature=null;
    showReference(false);
    by('game-reference-search').reset();
    persistReading();
    activeCampaign=campaign;
    pane.hidden=false;
    by('companion-settings').hidden=true;
    by('companion-chat-tab').setAttribute('aria-pressed','true');
    by('companion-config-tab').setAttribute('aria-pressed','false');
    openSnapshot=null;
    waiting=null;pairToResume=null;renderWaiting();
    selectHome(campaign).catch(error=>{by('feedback').textContent=error.message;});
    currentChapter=null;
    resetInstructionEditor();
    selectedPassage=null;selectedMemory=null;
    by('guide-stage').hidden=true;
    by('guide-reviews').replaceChildren();
    by('guide-memory').reset();
    by('guide-stage').reset();
    by('guide-audit-report').reset();
    by('guide-audit-result').replaceChildren();
  }
  const request=++generation;
  if(!campaign){
    by('adventure-current').hidden=true;
    if(['guide','tracker'].includes(shell.dataset.screen))showScreen('home');
  }
  by('screen-guide').disabled=!campaign;
  by('screen-tracker').disabled=!campaign;
  by('adventure-rail').hidden=!campaign;
  by('adventure-welcome').hidden=Boolean(campaign);
  if(!campaign)return;
  const snapshot=await api('guide.view',{campaign});
  if(request!==generation)return;
  if(privatePlan){
    const paused=await api('player.waiting',{campaign});
    if(request!==generation)return;
    waiting=paused.waiting?{...paused.waiting,campaign}:null;
    renderWaiting();
  }
  const changed=renderedCampaign!==campaign||renderedMode!==snapshot.campaign.mode;
  const oldPosition=changed?null:captureReading();
  const position=changed?snapshot.position:oldPosition;
  if(changed){
    showReference(false);
    currentChapter=position?.chapter??null;
    pageCount=0;
  }
  renderedMode=snapshot.campaign.mode;
  renderedCampaign=campaign;
  openSnapshot=snapshot;
  by('adventure-current').hidden=false;
  by('adventure-current').dataset.mode=snapshot.campaign.mode;
  by('walkthrough-title').textContent={complete:'Complete Walkthrough',interactive:'Current route',audit:'Progress audit'}[snapshot.campaign.mode];
  by('guide-audit-report').hidden=snapshot.campaign.mode!=='audit'||!snapshot.editable;
  by('walkthrough-title').classList.toggle('chapter-title-label',Boolean(snapshot.edition?.chapters)&&snapshot.campaign.mode!=='audit');
  for(const button of by('guide-modes').querySelectorAll('button'))
    button.setAttribute('aria-pressed',String(button.dataset.mode===snapshot.campaign.mode));
  const displayName=snapshot.edition?.name===snapshot.campaign.name?
    snapshot.edition.displayName??snapshot.campaign.name:snapshot.campaign.name;
  by('adventure-title').textContent=displayName;
  by('workspace-title').textContent=displayName;
  const tracker=by('workspace-tracker');
  tracker.hidden=true;
  tracker.textContent='';
  trackerNotice(null,campaign);
  trackerBuild=null;
  by('rail-adventure').textContent=displayName;
  void watchTrackerBuild(campaign).catch(()=>{});
  const maps=by('workspace-map'), place=snapshot.edition?.maps;
  maps.hidden=!place;
  if(place){maps.href=place.url;maps.textContent=place.title;}
  else maps.removeAttribute('href');
  const game=snapshot.game;
  by('adventure-game').hidden=game.title===snapshot.campaign.name;
  by('adventure-game').textContent=game.title;
  by('adventure-identity').textContent=[...new Set([game.platform,game.launcher,game.edition,game.releaseRegion,game.release,
    /^(?:unknown|unreported(?: build)?)$/iu.test(game.patch)?'':/build/iu.test(game.patch)?game.patch:'Build '+game.patch,
    game.difficulty])].filter(value=>value&&!/^unknown$/iu.test(value)).join(' · ');
  renderHome(snapshot);
  void homeTracker(campaign).catch(()=>{});
  if(shell.dataset.screen==='tracker')void showTracker(campaign).catch(()=>{});
  renderInlineRoute(snapshot);
  by('guide-location').hidden=!snapshot.editable;
  const location=by('guide-location');
  if(location.dataset.campaign!==snapshot.campaign.id||location.dataset.region!==snapshot.here){
    location.elements.region.value=snapshot.here;
    location.dataset.campaign=snapshot.campaign.id;
    location.dataset.region=snapshot.here;
    by('guide-location-status').textContent='';
  }
  const settings=by('guide-settings').elements;
  const setting=snapshot.campaign.preferences.policy;
  settings.policy.querySelector('[data-current-policy]')?.remove();
  if(![...settings.policy.options].some(option=>option.value===setting)){
    const current=new Option(setting.replaceAll('-',' '),setting);
    current.dataset.currentPolicy='';
    settings.policy.add(current);
  }
  settings.policy.value=setting;
  settings.routing.value=snapshot.campaign.preferences.routing??'balanced';
  const editor=by('guide-generation').elements;
  const selection=editor.after.value||snapshot.generation?.after||'';
  editor.section.value=snapshot.generation?.section??snapshot.campaign.region;
  editor.section.oninput=()=>updateAnchors(editor,snapshot.rows,editor.after.value);
  updateAnchors(editor,snapshot.rows,selection);
  by('generation-note').textContent=snapshot.campaign.mode==='complete'?'Build a browsable chapter with routes, unlocks and optional objectives.':
    snapshot.campaign.mode==='interactive'?'Research the area you’re playing so the companion can help you with the next step.':
      'Research availability and completion checks for the area you are exploring.';
  by('guide-research').elements.section.value=snapshot.study?.section??snapshot.campaign.region;
  by('guide-awaiting').hidden=!snapshot.canStage;
  by('research-details').hidden=!snapshot.study&&!snapshot.canStage;
  by('guide-stage').elements.prerequisites.replaceChildren(...snapshot.rows.filter(row=>row.inScope).map(row=>new Option(row.title,row.id)));
  chapterNav(snapshot);
  useChapter(currentChapter);
  drawCheckpoint(snapshot);
  walkthrough(snapshot,position);
  fitWorkspace();
  await loadWorkspace(snapshot,oldPosition);
  if(request!==generation)return;
  if(initialScreen&&screens.includes(initialScreen)){
    const restoredScreen=initialScreen;
    initialScreen=null;
    showScreen(restoredScreen);
  }
  if(referenceOpen)await loadReference(referenceOffset,{keepPosition:true});
  renderMemories(snapshot.memory);
  renderStudy(snapshot.study,snapshot.canStage);
  renderCoverage(snapshot);
  renderGeneration(snapshot.generation);
  showWhole(snapshot.wholeGuide,campaign);
  renderSourcesAtStart(snapshot);
  if(by('customizations-panel').open)await renderInstructions(campaign);
}

let buildWatch=0, trackerBuild=null;
async function watchTrackerBuild(campaign){
  const ticket=++buildWatch, line=by('workspace-tracker');
  for(;;){
    const {build}=await api('guide.trackerBuild',{campaign});
    if(ticket!==buildWatch||selected()!==campaign||!build)return;
    line.hidden=false;
    trackerBuild=build;
    const text=build.line+(build.detail&&!build.queued&&['failed','unreadable','nosaves','nofullsave','repairing','ready','waiting'].includes(build.state)?' ('+build.detail.replace(/\.+$/u,'')+')':'');
    if(Number.isInteger(build.percent)&&build.percent<100){
      const bar=document.createElement('progress');
      bar.max=100;bar.value=build.percent;bar.setAttribute('aria-label','Tracker built');
      line.replaceChildren(text,bar,build.percent+'%');
    }else line.textContent=text;
    trackerNotice(build,campaign);
    showWork(campaign);
    if(wholeRun)showWhole(wholeRun,campaign);
    if(!build.queued&&!['locating','researching','writing','testing','repairing','verifying','waiting'].includes(build.state))return;
    await new Promise(resolve=>setTimeout(resolve,build.state==='waiting'?30000:5000));
  }
}

function showWork(campaign){
  if(campaign!==activeCampaign)return;
  const section=by('settings-work'), guideBox=by('settings-work-guide'), trackerBox=by('settings-work-tracker');
  const part=(tag,text)=>{const node=document.createElement(tag);node.textContent=text;return node;};
  const button=(text,action)=>{const node=part('button',text);node.type='button';node.addEventListener('click',run(action));return node;};
  const guide=wholeRun, sections=guide?.sections??[];
  const readable=sections.filter(row=>row.reader||row.published?.length).length;
  guideBox.hidden=!guide;
  if(guide){
    const stopped=['paused','source-gap'].includes(guide.state), working=['outlining','researching'].includes(guide.state);
    guideBox.dataset.kind=stopped?'delete':working?'building':'ready';
    guideBox.replaceChildren(
      part('strong',stopped?'The whole guide didn\'t finish':working?'The whole guide is being written':'The guide research pass finished'),
      part('p',readable+' of '+sections.length+' outlined sections are ready to read.'+(stopped&&guide.notice?' '+guide.notice:'')),
      ...stopped?[button('Resume whole guide',async()=>{showScreen('guide');by('guide-whole-form').requestSubmit();})]:[]);
  }
  const build=trackerBuild;
  trackerBox.hidden=!build;
  if(build){
    const failed=!build.queued&&['failed','unreadable','nosaves','nofullsave'].includes(build.state), skipped=build.skipped?.length?build.skipped:[];
    const working=Boolean(build.queued)||['locating','researching','writing','testing','repairing','verifying'].includes(build.state);
    trackerBox.dataset.kind=failed||skipped.length?'delete':working?'building':'ready';
    trackerBox.replaceChildren(
      part('strong',failed?'The tracker didn\'t finish':skipped.length?'The tracker finished, but some parts didn\'t':working?(build.queued?'The tracker is waiting in line':build.state==='verifying'?'The tracker is checking itself for gaps':'The tracker is being built'):build.complete?'✓ The tracker is verified and complete':'The tracker finished'),
      part('p',failed?(build.detail??build.line):skipped.length?'Not followed: '+skipped.join(', ')+'.':working?build.line+(Number.isInteger(build.percent)?' ('+build.percent+'%)':''):
        'It follows everything it was planned to.'),
      ...failed||skipped.length?[button(skipped.length?'Retry skipped parts':'Retry tracker',async()=>{
        await api('guide.trackerBuild.retry',{campaign});
        void watchTrackerBuild(campaign).catch(()=>{});
      })]:[]);
  }
  section.hidden=!guide&&!build;
}

function trackerNotice(build,campaign){
  const box=by('tracker-notice');
  const made=build&&String(build.campaign)===String(campaign);
  const working=build&&(Boolean(build.queued)||['locating','researching','writing','testing','verifying'].includes(build.state));
  const done=build&&['ready','waiting'].includes(build.state);
  let seen=false;
  try{seen=localStorage.getItem('guide-tracker-ok-'+campaign)==='1';}catch{}
  if(!working&&!(done&&(made||!seen))){box.hidden=true;box.replaceChildren();return;}
  const part=(tag,text,className)=>{const node=document.createElement(tag);node.textContent=text;if(className)node.className=className;return node;};
  const save=build.state==='waiting'?part('p','It\'s waiting for your own save: make any save in the game and it starts tracking it.'):null;
  box.dataset.kind=working?'building':made?'delete':'ready';
  if(working){
    if(build.queued)box.replaceChildren(part('strong','Your tracker is waiting in line'),part('p',build.line),
      part('p','Make sure the game has a save, any save, before it starts.'));
    else if(build.state==='verifying')box.replaceChildren(part('strong','Verifying your tracker'),
      part('p','Checking every part is in the tracker and reads your save. Anything missing is built again by itself.'));
    else box.replaceChildren(part('strong','Your tracker is being built'),
      part('p','This runs by itself and can take a while. You can keep playing and using the guide.'),
      part('p','Make sure the game has a save, any save. The tracker is tested with a 100% save found online, then follows yours.'),
      part('p','When it\'s done, this box tells you what to do next.'));
  }else if(made){
    const steps=document.createElement('ol');
    steps.append(part('li','Scroll down on Home and open Manage adventure.'),part('li','Choose Delete guide… and confirm. The tracker is kept.'),
      part('li','Go to Library, choose Add a game and add this game again, on your real difficulty.'));
    const show=part('button','Show me Manage adventure');
    show.type='button';
    show.addEventListener('click',()=>{const manage=by('adventure-manage');manage.open=true;manage.scrollIntoView({behavior:'smooth',block:'center'});
      by('adventure-manage-delete').focus({preventScroll:true});});
    box.replaceChildren(part('strong','Tracker done. One last step: delete this guide and add the game again'),
      part('p','This guide was set up while the tracker was being built from a 100% save found online. Adding the game again sets the new guide to your game and your save.'),
      steps,show,...save?[save]:[]);
  }else{
    const ok=part('button','Got it');
    ok.type='button';
    ok.addEventListener('click',()=>{try{localStorage.setItem('guide-tracker-ok-'+campaign,'1');}catch{}box.hidden=true;});
    box.replaceChildren(part('strong','Tracker ready. You\'re good to go'),
      part('p','This guide was added after the tracker was built, so it already follows your game. Don\'t delete it.'),
      ...save?[save]:[],ok);
  }
  box.hidden=false;
}

document.addEventListener('guide-campaign',event=>refresh(event.detail).catch(error=>{by('feedback').textContent=error.message;}));
document.addEventListener('guide-library',({detail})=>loadHomeLibrary(detail).catch(error=>{by('feedback').textContent=error.message;}));
const openObjective=detail=>document.dispatchEvent(new CustomEvent('guide-open',{detail}));
by('guide-audit-report').addEventListener('submit',run(async event=>{
  const campaign=selected(),form=event.currentTarget;
  const result=await api('guide.audit.report',{campaign,report:form.elements.report.value});
  if(campaign!==selected())return;
  const panel=by('guide-audit-result');
  panel.replaceChildren();
  if(result.note)line(panel,result.note);
  for(const match of result.matches??[])control(panel,'Open '+match.title,async()=>openObjective(match.id));
  if(!result.action)return;
  const action=result.action;
  control(panel,action.kind==='missed'?'Mark missed: '+action.label:'Confirm: '+action.label,async()=>{
    if(campaign!==selected())return;
    if(action.kind==='missed')await api('guide.defer',{campaign,objective:action.objective,deferred:true,observedMissed:true});
    else await api('guide.check',{campaign,objective:action.objective,stage:action.stage,expected:action.expected,
      done:true,key:crypto.randomUUID()});
    form.reset();
    panel.textContent='Progress saved.';
    await refresh(campaign);
  });
}));
let continuing=false;
document.addEventListener('guide-continue',({detail})=>{
  if(continuing||!openSnapshot)return;
  continuing=true;
  const button=by('continue-adventure');
  button.disabled=true;
  openObjective(detail);
  if(!detail)companionTab(false);
  sendPlayerTurn('Continue',{useModel:detail?false:by('live').checked,async onResult(result,campaign){
    await refresh(campaign);
    if(result.plan?.actions.length)openObjective(result.plan.actions[0].id);
  }}).catch(error=>by('feedback').textContent=error.message).finally(()=>{
    continuing=false;
    button.disabled=false;
  });
});
document.addEventListener('guide-resume-import',run(async()=>{
  if(!openSnapshot)return;
  const campaign=openSnapshot.campaign.id;
  await refresh(campaign);
  const next=openSnapshot.rows.find(row=>row.region===openSnapshot.campaign.region&&row.id===openSnapshot.routeOrder[0]);
  showScreen('guide');
  document.dispatchEvent(new CustomEvent('guide-open',{detail:next?.id}));
}));
document.addEventListener('guide-open',({detail})=>{
  if(!openSnapshot)return;
  showReference(false);
  focusWorkspace('guide');
  const row=openSnapshot.rows.find(item=>item.id===detail&&item.inScope);
  const reader=by('guide-reader');
  if(!row){reader.focus({preventScroll:true});return;}
  const chapter=readerChapterFor(openSnapshot,row);
  if(openSnapshot.campaign.mode==='complete'&&currentChapter!==chapter){
    currentChapter=chapter;
    pageCount=0;
    chapterNav(openSnapshot);
    walkthrough(openSnapshot,{objective:row.id});
    useChapter(currentChapter,{jump:true});
  }
  const getObjective=()=>[...reader.querySelectorAll('[data-objective]')].find(item=>item.dataset.objective===row.id);
  by('reader-route-details').open=true;
  if(!getObjective())walkthrough(openSnapshot,{objective:row.id});
  const target=getObjective();
  if(!target)return;
  const disclosure=target.closest('details');
  if(disclosure)disclosure.open=true;
  reader.scrollTop+=target.getBoundingClientRect().top-reader.getBoundingClientRect().top-12;
  target.focus({preventScroll:true});
  persistReading();
});
for(const button of by('guide-modes').querySelectorAll('button'))button.addEventListener('click',run(async()=>{
  by('mode').value=button.dataset.mode;
  by('mode').dispatchEvent(new Event('change'));
}));
by('workspace-customizations').addEventListener('click',()=>openGameOptions());
by('customizations-open').addEventListener('click',run(async()=>{
  showScreen('guide');
  openGameOptions('customizations-panel');
}));
by('guide-settings').addEventListener('submit',run(async event=>{
  const campaign=selected();
  await api('campaign.change',{campaign,preferences:fields(event.currentTarget)});
  await refresh(campaign);
  by('feedback').textContent='Guide settings saved.';
}));
by('recalibrate').addEventListener('click',run(async()=>{
  const campaign=selected();
  await openCalibration(campaign,{restart:true,onReady:()=>refresh(campaign)});
}));
by('customizations-panel').addEventListener('toggle',run(async()=>{
  if(by('customizations-panel').open&&activeCampaign)await renderInstructions(activeCampaign);
}));
by('instruction-use-defaults').addEventListener('change',run(async event=>{
  const campaign=selected();
  await api('guide.instructions.defaults',{campaign,enabled:event.currentTarget.checked});
  await refresh(campaign);
}));
by('instruction-edit').addEventListener('submit',run(async event=>{
  const campaign=selected(),form=event.currentTarget;
  await api('guide.instructions.save',{campaign,...fields(form),scope:form.elements.scope.value,...editingInstruction});
  resetInstructionEditor();
  await refresh(campaign);
  by('feedback').textContent='Guide instruction saved.';
}));
by('instruction-reset').addEventListener('click',run(async()=>resetInstructionEditor()));
by('checkpoint-settings').addEventListener('submit',run(async event=>{
  const form=event.currentTarget,campaign=selected(),fields=form.elements;
  await api('guide.checkpoint.settings',{campaign,style:fields.style.value,prepareFirst:fields.prepareFirst.checked,
    target:fields.target.value?Number(fields.target.value):null,expected:checkpointRevision});
  await refresh(campaign);
  by('feedback').textContent='Checkpoint settings saved.';
}));
by('checkpoint-observe').elements.field.addEventListener('change',drawObservationForm);
by('checkpoint-observe').addEventListener('submit',run(async event=>{
  const {elements}=event.currentTarget,campaign=selected(),row=observeOptions[Number(elements.field.value)];
  const measured=['level','xp'].includes(row.kind);
  const value=measured?Number(elements.number.value):row.kind==='flag'?elements.choice.value==='true':elements.choice.value;
  await api('guide.observe',{campaign,kind:row.kind,subject:row.subject,key:crypto.randomUUID(),
    state:!measured&&elements.choice.value==='unknown'?'UNKNOWN':'KNOWN',
    value:!measured&&elements.choice.value==='unknown'?null:value,expected:row.observation.id??null});
  await refresh(campaign);
  by('feedback').textContent='Current observation saved.';
}));
by('guide-generation').addEventListener('submit',run(async event=>{
  const {section,author,after}=event.currentTarget.elements;
  await buildGuide(selected(),section.value,author.checked,after.value);
}));
by('guide-generation').elements.author.addEventListener('change',event=>{
  by('guide-generation').querySelector('button').textContent=event.target.checked?'Find sources and write':'Find sources';
});
setupAddGame({onCreated:async result=>{
  if(!result.reused)await api('guide.setup',{campaign:result.id,action:'open'});
  await loadLibrary(result.id);
  await refresh(result.id);
  showScreen('guide');
  if(!result.reused){
    companionTab(false);
    by('message').focus({preventScroll:true});
  }
}});
by('guide-location').addEventListener('submit',run(async event=>{
  const campaign=selected();
  await api('guide.location',{campaign,...fields(event.currentTarget)});
  await refresh(campaign);
  by('guide-location-status').textContent='Location saved. Your existing checkmarks were kept.';
}));
by('guide-memory').addEventListener('submit',run(async event=>{
  const campaign=selected(),form=event.currentTarget;
  const {aliases,...memory}=fields(form);
  const expected=selectedMemory?.label===memory.subject&&selectedMemory.kind===memory.kind?selectedMemory.id:undefined;
  await api('guide.memory',{campaign,...memory,aliases:lists(aliases),expected});
  selectedMemory=null;
  form.reset();
  await refresh(campaign);
}));
by('guide-research').addEventListener('submit',run(async event=>{
  const campaign=selected(),form=event.currentTarget;
  const button=form.querySelector('button');
  button.disabled=true;
  by('feedback').textContent='Checking public sources…';
  try{
    const report=await api('guide.research',{campaign,...fields(form)});
    if(campaign!==activeCampaign)return;
    selectedPassage=null;
    by('guide-stage').hidden=true;
    await refresh(campaign);
    by('feedback').textContent=report.documents.length+' matching sources found.';
  }finally{button.disabled=false;}
}));
by('guide-stage').addEventListener('submit',run(async event=>{
  const form=event.currentTarget;
  const {applicable,optional,prerequisites,supporting,...draft}=fields(form);
  await api('guide.stage',{campaign:selected(),passage:selectedPassage,...draft,applicable:applicable==='on',optional:optional==='on',
    prerequisites:[...form.elements.prerequisites.selectedOptions].map(option=>option.value),
    supporting:[...form.elements.supporting.selectedOptions].map(option=>option.value)});
  form.reset();
  form.hidden=true;
  by('feedback').textContent='Draft saved. A separate local reviewer can verify it.';
}));
by('guide-start-review').addEventListener('click',run(async()=>{
  const campaign=selected();
  const result=await api('guide.review.start',{campaign});
  if(campaign!==activeCampaign)return;
  const panel=by('guide-reviews');
  panel.replaceChildren();
  const evidence=result.evidence.filter(row=>row.value?.libraryStudy);
  if(!evidence.length)line(panel,'There are no library drafts from another player to verify.');
  for(const row of evidence){
    const draft=row.value;
    const article=card(panel,draft.title);
    source(article,draft.sourceRef.url,draft.sourceRef.title+' · '+draft.sourceRef.locator);
    route(article,draft.access);
    for(const step of draft.steps)line(article,step);
    line(article,'Success · '+draft.criteria[0].goal);
    line(article,'Earliest access · '+(draft.guideFacts?.[0]??draft.facts?.[0]?.text??'Check the source'));
    control(article,'Confirm I verified this draft against the source',async()=>{
      await api('guide.review.seal',{campaign,review:result.id,findings:[row.id],confirmed:true});
      panel.replaceChildren();
      line(panel,'Review sealed. The operator can publish this objective.');
    });
  }
}));
by('guide-awaiting').addEventListener('click',run(async()=>{
  const campaign=selected();
  const reports=await api('guide.review.list',{campaign});
  if(campaign!==activeCampaign)return;
  const panel=by('guide-reviews');
  panel.replaceChildren();
  if(!reports.length)line(panel,'No sealed library reviews yet.');
  for(const report of reports){
    const article=card(panel,report.title);
    source(article,report.source.url,report.source.title);
    if(report.published){line(article,'Published');continue;}
    control(article,'Publish reviewed objective',async()=>{
      await api('guide.review.publish',{campaign,review:report.review,claim:report.claim});
      panel.replaceChildren();
      await refresh(campaign);
      by('feedback').textContent='Reviewed objective published.';
    });
  }
}));
