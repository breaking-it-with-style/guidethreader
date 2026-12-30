// What runs on that page.
const get=id=>document.getElementById(id);
const token=document.querySelector('meta[name="guide-token"]').content;
let current=null,games=[],campaigns=[],review=null;
const notice=(message,error=false)=>{get('notice').textContent=message;get('notice').classList.toggle('err',error);};
const api=async (op,payload={})=>{
  const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Guide-Token':token},body:JSON.stringify({op,...payload})});
  let result=await response.json(),status=response.status;
  if(result&&typeof result==='object'&&'heldStatus' in result){status=result.heldStatus;result=result.body;}
  if(status<200||status>299)throw Error(result?.error?.message??'Local request failed.');
  return result;
};
function run(fn){Promise.resolve().then(fn).catch(e=>notice(e.message,true));}
function click(id,fn){get(id).addEventListener('click',()=>run(fn));}
function submit(id,fn){get(id).addEventListener('submit',event=>{event.preventDefault();run(()=>fn(Object.fromEntries(new FormData(event.target))));});}
const selected=()=>get('game').value;
const forCampaign=()=>{if(!current)throw Error('Continue a campaign first.');return current;};
const chunks=value=>(value??'').split(',').map(s=>s.trim()).filter(Boolean);
const jsonShow=(id,result)=>{get(id).textContent=JSON.stringify(result,null,2);};
const create=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;return n;};

async function refreshLibrary(){
  const library=await api('library');
  games=library.games;campaigns=library.campaigns;
  get('identity').hidden=true;get('workspace').hidden=false;get('operator').hidden=!library.profile.admin;
  get('compare').hidden=!library.profile.admin;get('promote').hidden=!library.profile.admin;
  get('profile').textContent=library.profile.name;
  const game=get('game'), previous=game.value;
  game.replaceChildren(...games.map(row=>new Option(row.identity.title,row.id)));
  if(games.some(g=>g.id===previous))game.value=previous;
  const picker=get('campaign-picker');
  picker.replaceChildren(...campaigns.map(row=>new Option(row.name+' · '+row.character,row.id)));
  if(campaigns.some(row=>row.id===current))picker.value=current;
  get('games').replaceChildren(...games.map(row=>create('p',row.identity.title+' · '+row.identity.edition+' · knowledge revision '+row.knowledge_revision)));
  if(!current&&picker.value)await view(picker.value);
}
function renderRows(rows){
  const cards=[]; let stage;
  for(const row of rows){
    if(stage!==row.stage){
      stage=row.stage;
      cards.push(create('h3',{arrival:'Arrival and exploration',main:'Main route',cleanup:'Post-story reconciliation'}[stage]??stage));
    }
    const card=create('article','');
    card.append(create('h3',row.title),create('small',row.region+' · '+row.status.state+' · '+row.priority+(row.inScope?'':' · outside current goal')));
    if(row.status.reason)card.append(create('p',row.status.reason));
    if(row.access)card.append(create('p',[row.access.location,row.access.route,row.access.menu].filter(Boolean).join(' · ')));
    if(row.count)card.append(create('p','Collectible '+row.count+' · '+(row.access?.location??'Location unresolved')));
    if(row.steps?.length){
      const steps=create('ol','');steps.append(...row.steps.map(step=>create('li',step)));card.append(steps);
    }
    if(row.visual)card.append(create('p',(row.visual.approximate?'Approximate schematic · ':'Source visual reference · ')+String(row.visual.text??'')));
    const evidence=create('details','');evidence.append(create('summary','Source and opportunity'),create('pre',JSON.stringify({source:row.source,channels:row.channels},null,2)));card.append(evidence);
    for(const entry of row.status.criteria??[]) {
      const label=create('label',entry.goal+' · '+(entry.value===true?'Confirmed':entry.value===false?'Known incomplete':'Unconfirmed')+' ');
      label.className='check';
      const check=document.createElement('input');check.type='checkbox';check.checked=entry.value===true;
      check.addEventListener('change',()=>run(async()=>{
        await api('observation',{campaign:forCampaign(),kind:entry.stage,subject:row.id,state:'KNOWN',value:check.checked,key:crypto.randomUUID()});
        await view(current);
      }));
      label.prepend(check);card.append(label);
    }
    const checkpoint=create('button','Set current objective');
    checkpoint.addEventListener('click',()=>run(async()=>{
      await api('campaign.change',{campaign:forCampaign(),checkpoint:{objective:row.id},region:row.region});
      await view(current);
    }));
    card.append(checkpoint);
    if(row.deferral){
      const remove=create('button','Clear deferral');
      remove.addEventListener('click',()=>run(async()=>{await api('defer.clear',{campaign:forCampaign(),objective:row.id});await view(current);}));
      card.append(remove);
    }
    cards.push(card);
  }
  get('objectives').replaceChildren(...cards);
}
async function view(campaign,query){
  const state=await api('campaign.view',{campaign,...(query?{query}:{})});
  current=campaign;
  get('adventure').hidden=false;
  get('chapter').textContent=state.game.title+' · '+state.campaign.mode+(state.campaign.paused?' · paused':'');
  get('pause').textContent=state.campaign.paused?'Resume campaign':'Pause at current checkpoint';
  get('pause').dataset.paused=String(state.campaign.paused);
  for(const button of document.querySelectorAll('[data-mode]'))button.setAttribute('aria-pressed',String(button.dataset.mode===state.campaign.mode));
  const form=get('settings');
  for(const key of ['policy','reveal'])form.elements[key].value=state.campaign.preferences[key];
  for(const key of ['priorities','excluded','categories'])form.elements[key].value=state.campaign.preferences[key].join(', ');
  form.elements.shopBeforeSave.checked=state.campaign.preferences.shopBeforeSave;
  get('alerts').replaceChildren(...state.warnings.map(w=>create('p','Before progressing · '+w.title+' · '+w.state)));
  get('history').replaceChildren(...state.history.map(row=>create('li',row.role+' · '+row.body)));
  get('equipment').replaceChildren(create('pre',JSON.stringify({parties:state.party.party,inventory:state.inventory},null,2)));
  renderRows(state.rows);
}
async function jobs(){
  const rows=await api('job.list',{campaign:forCampaign()});
  get('jobs').replaceChildren(...rows.map(row=>{
    const block=create('article',row.activity+' · '+row.status+(row.error?' · '+row.error:''));
    if(row.status==='DONE'&&row.activity==='plan'){
      const publish=create('button','Use this prepared plan');
      publish.addEventListener('click',()=>run(()=>showPlan({job:row.id})));block.append(publish);
    }else if(row.status==='DONE'&&row.activity==='research'){
      const source=create('button','Open retrieved capture');
      source.addEventListener('click',()=>run(async()=>{const job=await api('job.get',{campaign:current,job:row.id});get('extract').elements.capture.value=job.result.id;jsonShow('research-result',job.result);}));
      block.append(source);
    }else if(['QUEUED','RUNNING'].includes(row.status)){
      const cancel=create('button','Cancel');
      cancel.addEventListener('click',()=>run(async()=>{await api('job.cancel',{campaign:current,job:row.id});await jobs();}));block.append(cancel);
    }
    return block;
  }));
}
async function showPlan(options={}){
  const result=await api('plan.publish',{campaign:forCampaign(),...options});
  get('plan-result').replaceChildren(create('p',result.mode+' · cache '+result.cache));
  const section=create('div','');
  section.innerHTML=result.html;
  get('plan-result').append(section);
}
const installation=['title','release','platform','edition','patch','difficulty','dlc','mods'];
for(const field of installation){
  const label=create('label',field+' '), input=document.createElement('input');
  input.name=field;input.required=!['dlc','mods'].includes(field);label.append(input);
  get('installation-fields').append(label);
}
get('settings').elements.policy.replaceChildren(...['story','optional','exhaustive','all-campaigns','achievements','maximum','specialized','custom','flexible'].map(p=>new Option(p,p)));
submit('login',async data=>{await api('login',data);get('login').reset();await refreshLibrary();notice('Profile loaded.');});
click('register',async()=>{const data=Object.fromEntries(new FormData(get('login')));await api('profile.create',data);await api('login',data);await refreshLibrary();get('login').reset();});
submit('add-profile',async data=>{await api('profile.create',data);get('add-profile').reset();notice('Separate profile created.');});
click('logout',async()=>{await api('logout');location.reload();});
submit('onboard',async data=>{await api('onboard',{identity:{...data,dlc:chunks(data.dlc),mods:chunks(data.mods)}});await refreshLibrary();notice('Installation registered for research.');});
submit('campaign-form',async data=>{const c=await api('campaign.create',{...data,game:selected(),practice:data.practice==='on'});current=c.id;await refreshLibrary();await view(current);});
click('continue',()=>view(get('campaign-picker').value));
for(const button of document.querySelectorAll('[data-mode]'))button.addEventListener('click',()=>run(async()=>{await api('campaign.change',{campaign:forCampaign(),mode:button.dataset.mode});await view(current);}));
click('pause',async()=>{await api('campaign.change',{campaign:forCampaign(),paused:get('pause').dataset.paused!=='true'});await view(current);});
submit('search',data=>view(forCampaign(),data.query));
submit('ask',async data=>{const result=await api('ask',{campaign:forCampaign(),...data});get('answer').textContent=result.text;await view(current);});
submit('settings',async data=>{await api('campaign.change',{campaign:forCampaign(),preferences:{...data,priorities:chunks(data.priorities),excluded:chunks(data.excluded),categories:chunks(data.categories),shopBeforeSave:data.shopBeforeSave==='on'}});await view(current);});
submit('deferral',async data=>{await api('defer',{...data,campaign:forCampaign()});await view(current);});
submit('actor',async data=>{await api('campaign.actor',{...data,campaign:forCampaign()});await view(current);});
submit('xp',async data=>{jsonShow('equipment',await api('prepare',{campaign:forCampaign(),xpTarget:{total:Number(data.total),deadline:data.deadline}}));});
submit('observation',async data=>{await api('observation',{...data,campaign:forCampaign(),key:crypto.randomUUID(),value:data.state==='KNOWN'?JSON.parse(data.value):null});await view(current);});
submit('issue',async data=>{const issue=await api('issue',{...data,campaign:forCampaign()});notice('Issue saved · '+issue.id);});
click('plan',()=>showPlan());
click('prepare',async()=>{await api('job.submit',{campaign:forCampaign(),background:true});await jobs();notice('Preparation queued.');});
click('high',async()=>{await api('job.submit',{campaign:forCampaign(),useModel:true});await jobs();notice('High-effort job submitted. Check its status for eligibility.');});
click('refresh-jobs',jobs);
const getSource=(data)=>api('source.register',{...data,game:selected(),applicable:games.find(g=>g.id===selected())?.identity});
submit('source',async({content,...data})=>{
  if(!content.trim())throw Error('Enter a permitted excerpt or choose bounded retrieval.');
  const {id}=await getSource(data);const capture=await api('source.capture',{source:id,content});
  get('extract').elements.capture.value=capture.id;
  let parsed;try{parsed=JSON.parse(content);}catch{   }
  const claims=Array.isArray(parsed?.claims)?await api('source.extract',{capture:capture.id,records:parsed.claims}):null;
  jsonShow('research-result',{source:id,capture,claims});
});
submit('extract',async data=>jsonShow('research-result',await api('source.extract',{capture:data.capture,
  ...(data.records.trim()?{records:JSON.parse(data.records)}:{})})));
click('source-fetch',async()=>{const {content,...data}=Object.fromEntries(new FormData(get('source')));const source=await getSource(data);
  const queued=await api('job.submit',{campaign:forCampaign(),activity:'research',source:source.id});jsonShow('research-result',queued);await jobs();});
click('compare',async()=>jsonShow('research-result',await api('source.compare',{game:selected()})));
click('blind',async()=>{review=await api('review.start',{game:selected()});jsonShow('research-result',review);get('review').hidden=false;});
submit('review',async data=>{jsonShow('research-result',await api('review.seal',{review:review.id,findings:chunks(data.findings)}));get('review').hidden=true;});
submit('promote',async data=>jsonShow('research-result',await api('review.promote',data)));
click('connect',async()=>jsonShow('operator-result',await api('connection.signin')));
click('check-model',async()=>jsonShow('operator-result',await api('connection.status')));
click('enable-work',async()=>jsonShow('operator-result',await api('settings.jobs',{enabled:true,paused:false})));
click('pause-work',async()=>jsonShow('operator-result',await api('settings.jobs',{paused:true})));
submit('backup',async()=>{const copy=await api('backup.create');get('backup').elements.name.value=copy.name;jsonShow('operator-result',copy);});
click('restore',async()=>jsonShow('operator-result',await api('backup.rehearse',{name:get('backup').elements.name.value})));
run(async()=>{const boot=await api('bootstrap');get('register').hidden=boot.initialized;try{await refreshLibrary();}catch(error){if(!boot.initialized)notice('Create the first local profile to begin.');}});
