// Works out what a player can do now from what a game's tasks need. No AI in it.
import { performance } from 'node:perf_hooks';
import { decode, json, hash, demand, RULE_VERSION, normalize, STAGES } from './contracts.mjs';
import { instructionCoverage, isDeparture, resolveInstructions } from './customizations.mjs';
import { availabilityRules, storyAvailability } from './availability.mjs';
import { checkpointPolicy } from './checkpoint-policy.mjs';

const stageOrder = new Map([['arrival',0],['main',1],['cleanup',2]]);
const channels = ['immediate','unlocked','deferred','irreversible','equipment','preparation','priority','interrupted','recurring'];
const known = (node) => node?.state==='KNOWN' ? node.value : undefined;
const isVisible = (row,c,tier)=>c.preferences.reveal==='all' || (!row.spec.spoiler && row.tier<=tier+1);
const scopeAccepts = (node,prefs) => !prefs.excluded.includes(node.id) && (
  prefs.policy==='story' ? node.category==='story'||node.priority==='mandatory'&&['equipment','unlock'].includes(node.category) :
  prefs.policy==='achievements' ? node.category==='achievement' :
  ['custom','specialized'].includes(prefs.policy)&&prefs.categories.length ? prefs.categories.includes(node.category) : true
);
const rowValue = (row)=>({...row, spec:decode(row.spec), provenance:decode(row.provenance)});
const hydrate = (db,game,ids) => db.all('SELECT o.* FROM json_each(?) j CROSS JOIN objectives o ON o.game=? AND o.id=j.value',json(ids),game).map(rowValue);
const available = (o,kind,key)=>known(o.get(kind+':'+key));

function assess(objective,state,now,tier) {
  const spec=objective.spec;
  const completed=available(state,'completed',objective.id);
  const criteria=(spec.criteria??[]).map(item=>({stage:item.stage,value:available(state,item.stage,objective.id),goal:item.goal}));
  if(criteria.length ? criteria.every(item=>item.value===true) : completed===true)return {state:'COMPLETE',criteria};
  if(objective.close_at!==null && tier>objective.close_at)return {state:'MISSED',reason:'Opportunity window has closed.',criteria};
  if(objective.next_at!==null&&now<objective.next_at) return {state:'LATER',reason:'Recurring window has not opened.',criteria};
  if(objective.provenance.freshUntil && objective.provenance.freshUntil<=now) return {state:'UNKNOWN',reason:'Source is stale.',criteria};
  if(objective.tier>tier)return {state:'LOCKED',reason:'Progression tier is not yet reached.',criteria};
  if((spec.requirements??[]).some(requirement=>available(state,requirement.kind,requirement.key)===undefined))
    return {state:'UNKNOWN',reason:'A prerequisite needs fresh evidence.',criteria};
  if((spec.requirements??[]).some(requirement=>requirement.minimum!==undefined ?
    available(state,requirement.kind,requirement.key)<requirement.minimum :
    available(state,requirement.kind,requirement.key)!==(requirement.value??true)))
    return {state:'LOCKED',reason:'A prerequisite is unsatisfied.',criteria};
  const story=storyAvailability(objective,state);
  if(story&&story.state!=='ELIGIBLE')return {...story,criteria};
  if(spec.type==='recipe'&&!spec.access?.menu)return {state:'UNKNOWN',reason:'Player-visible recipe label is unresolved.',criteria};
  if(!spec.access?.location||!spec.access?.route||!spec.steps?.length||!criteria.length)
    return {state:'UNKNOWN',reason:'Verified route, execution, and completion criteria are required.',criteria};
  return {...story,state:'ELIGIBLE',criteria};
}
function select(db,c,state,tier,now,full) {
  const ids=new Map();
  const add=(reason, rows)=>{ for(const {id} of rows){if(!ids.has(id))ids.set(id,new Set());ids.get(id).add(reason);} };
  const g=c.game;
  if(full)add('audit',db.all('SELECT id FROM objectives WHERE game=?',g));
  add('immediate',db.all('SELECT id FROM objectives WHERE game=? AND region=? AND tier<=?',g,c.region,tier));
  const triggers=[...state].filter(([,entry])=>entry.state==='KNOWN').map(([key])=>key);
  add('unlocked',db.all('SELECT d.objective AS id FROM json_each(?) j CROSS JOIN dependencies d ON d.game=? AND d.trigger=j.value',json(triggers),g));
  add('deferred',db.all('SELECT objective AS id FROM deferrals WHERE campaign=?',c.id));
  add('irreversible',db.all('SELECT id FROM objectives WHERE game=? AND close_at>=? AND close_at<=?',g,tier,tier+1));
  add('preparation',db.all('SELECT id FROM objectives WHERE game=? AND prep_at BETWEEN ? AND ?',g,tier,tier+1));
  add('preparation',c.preferences.preparations.map(id=>({id})));
  add('priority',c.preferences.priorities.map(id=>({id})));
  if(c.checkpoint.objective)add('interrupted',[{id:c.checkpoint.objective}]);
  if(c.checkpoint.interrupted)add('interrupted',[{id:c.checkpoint.interrupted}]);
  add('recurring',db.all('SELECT id FROM objectives WHERE game=? AND next_at<=?',g,now+24*60*60_000));
  const first=hydrate(db,g,[...ids.keys()]);
  const desired=first.filter(row=>assess(row,state,now,tier).state==='ELIGIBLE').flatMap(row=>row.spec.costs.map(x=>x.item));
  const gear=first.flatMap(row=>row.spec.preparation?.items??[]);
  add('equipment',db.all('SELECT p.objective AS id FROM json_each(?) j CROSS JOIN producers p ON p.game=? AND p.item=j.value',json([...new Set([...desired,...gear])]),g));
  const seen=new Set();
  let queue=[...ids.keys()];
  while(queue.length) {
    const unchecked=queue.filter(id=>!seen.has(id));
    if(!unchecked.length)break;
    unchecked.forEach(id=>seen.add(id));
    queue=hydrate(db,g,unchecked).flatMap(row=>[...row.spec.requirements,...availabilityRules(row.spec.availability)]
      .filter(r=>STAGES.includes(r.kind)).map(r=>r.key));
    add('dependency',queue.map(id=>({id})));
  }
  return ids;
}
function indexedNotes(rows,state,tier,c) {
  const all=rows.filter(row=>row.close_at!==null && row.close_at<=tier && scopeAccepts(row,c.preferences) && !['COMPLETE','MISSED'].includes(row.availability.state));
  return all.map(row=>isVisible(row,c,tier)?{id:row.id,title:row.title,state:row.availability.state}:{id:null,title:'Unrevealed required preparation',state:row.availability.state});
}
export function opportunities(db,profile,id,options={}) {
  const start=performance.now();
  const c=db.campaign(profile,id), game=db.game(c.game), now=options.now??Date.now();
  const records=db.observations(id,now);
  const state=new Map(records.map(r=>[r.kind+':'+r.subject,r]));
  const tier=available(state,'tier','progression')??0;
  const byId=select(db,c,state,tier,now,options.full===true);
  for(const key of options.references??[]) {
    if(!byId.has(key))byId.set(key,new Set());
    byId.get(key).add('reference');
  }
  const deferrals=new Map(db.all('SELECT objective,details FROM deferrals WHERE campaign=?',c.id).map(row=>[row.objective,decode(row.details)]));
  const scope=hydrate(db,c.game,[...byId.keys()]).map(row=>{
    let availability=assess(row,state,now,tier);
    const deferral=deferrals.get(row.id), condition=deferral?.condition;
    const deferred=Boolean(deferral&&(!condition||typeof condition!=='object'||
      available(state,condition.kind,condition.key)!==(condition.value??true)));
    if(deferred&&availability.state==='ELIGIBLE')
      availability={...availability,state:'DEFERRED',reason:deferral.reason??'Waiting for the recorded revisit condition.'};
    const sources=[...byId.get(row.id)];
    return {...row,channels:sources,inScope:sources.some(channel=>channel!=='reference')&&scopeAccepts(row,c.preferences),
      availability,deferral:deferral?{...deferral,active:deferred}:null};
  });
  const eligible=scope.filter(row=>row.inScope&&row.availability.state==='ELIGIBLE');
  const current=Object.fromEntries(records.filter(r=>r.kind==='inventory').map(r=>[r.subject,r.state==='KNOWN'?r.value:null]));
  const parties=db.all('SELECT id,name,slot FROM actors WHERE campaign=? ORDER BY id',id);
  const window=scope.map(row=>[row.id,row.availability.state]);
  const instructions=resolveInstructions(db,profile,id);
  const checkpoint=checkpointPolicy(db,id);
  const signature=hash({id,profile,installation:game.identity,knowledge:game.knowledge_revision,policy:RULE_VERSION,revision:c.revision,preferences:c.preferences,mode:c.mode,
    observations:records.map(r=>[r.id,r.state]).sort((a,b)=>a[0]-b[0]),window,paused:c.paused,customizations:instructions.revision,
    checkpoint:checkpoint.revision});
  if(options.timing!==false)db.timing(id,'query',performance.now()-start,{candidates:scope.length,full:Boolean(options.full)});
  return {campaign:c,game,state,scope,eligible,tier,current,parties,signature,now,warnings:indexedNotes(scope,state,tier,c),channels,instructions,checkpoint};
}
export function coverageFor(snapshot,row,area=snapshot.campaign.region){
  const resolution=snapshot.instructions;
  if(!resolution?.active.length)return null;
  const visible=row&&isVisible(row,snapshot.campaign,snapshot.tier);
  return instructionCoverage(resolution,{area:visible?row.region:area,occasion:visible?(isDeparture(row)?'departure':'ordinary'):'unknown',
    advice:visible?row.spec.guideAdvice??[]:[],
    target:visible?[row.title,row.category,...row.spec.steps??[],...row.spec.guideFacts??[]].join(' '):null});
}
function expense(row,state) {
  const costs=new Map();
  for(const item of row.spec.costs) costs.set(item.item,(costs.get(item.item)??0)+item.amount);
  for(const discount of row.spec.discounts??[]) {
    const active=available(state,'flag',discount.flag);
    if(active===undefined&&!discount.assumeFullCost)return null;
    if(active)costs.set(discount.item,Math.max(0,(costs.get(discount.item)??0)-discount.amount));
  }
  return [...costs].map(([item,amount])=>({item,amount}));
}
function ordered(a,b,c) {
  const due=(x)=>x.close_at??Number.MAX_SAFE_INTEGER;
  const save=(x)=>x.category==='checkpoint' ? 2 : x.category==='shop' ? 0 : 1;
  if(c.preferences.shopBeforeSave&&a.region===b.region&&[a.category,b.category].includes('checkpoint')&&[a.category,b.category].includes('shop'))return save(a)-save(b);
  const routing=c.preferences.routing==='unlocks'?
    Number(b.channels.includes('unlocked'))-Number(a.channels.includes('unlocked')):
    c.preferences.routing==='local'?Number(b.region===c.region)-Number(a.region===c.region):0;
  return Number(b.priority==='mandatory')-Number(a.priority==='mandatory') || due(a)-due(b) ||
    (stageOrder.get(a.stage)??1)-(stageOrder.get(b.stage)??1) || routing ||
    Number(b.region===c.region)-Number(a.region===c.region) || a.id.localeCompare(b.id);
}
export function walkthroughChoices(snapshot,{region=snapshot.campaign.region}={}){
  const {campaign,tier}=snapshot;
  const local=snapshot.eligible.filter(row=>row.region===region&&isVisible(row,campaign,tier));
  const priorities=new Set(campaign.preferences.priorities);
  const sequence=row=>row.spec.sequence??Number.MAX_SAFE_INTEGER;
  const deadline=row=>row.close_at??Number.MAX_SAFE_INTEGER;
  return local.sort((a,b)=>deadline(a)-deadline(b)||Number(priorities.has(b.id))-Number(priorities.has(a.id))||
    sequence(a)-sequence(b)||ordered(a,b,campaign));
}

export function nextWalkthrough(snapshot,{focus,explicit=false}={}){
  const rows=walkthroughChoices(snapshot);
  const target=explicit&&rows.find(row=>row.id===focus);
  let firstBlocker;
  for(const row of target?[target,...rows.filter(item=>item!==target)]:rows){
    const checked=plan(snapshot,[row.id],{coverageIds:new Set([row.id])});
    if(checked.actions.length)return {row,checked};
    firstBlocker??={row,checked};
  }
  return firstBlocker??null;
}

export function plan(snapshot,requested,{coverageIds}={}) {
  const { scope,eligible,campaign,state,current,tier,warnings }=snapshot;
  const candidate=new Map(eligible.map(x=>[x.id,x]));
  const defaultOrder=[...eligible].sort((a,b)=>ordered(a,b,campaign));
  const proposed=requested??defaultOrder.map(row=>row.id);
  const validation=[], blockers=[], actions=[], seen=new Set(), ledger=new Map(Object.entries(current)), forecastInputs=new Set();
  const unspentObserved=new Map(Object.entries(current));
  const reservations=new Map(), branch=new Map();
  for(const evidence of state.values()){
    if(evidence.kind!=='equipment'||evidence.state!=='KNOWN'||!evidence.value?.protected)continue;
    const item=evidence.value.instance??evidence.value.item;
    if(typeof item==='string')reservations.set(item,(reservations.get(item)??0)+1);
  }
  for(const item of scope)if(item.spec.exclusiveGroup&&item.availability.state==='COMPLETE')
    branch.set(item.spec.exclusiveGroup,item.id);
  const projected={};
  const feasible=(costs,amounts)=>costs.every(({item,amount})=>amount===0 || (Number.isSafeInteger(amounts.get(item))&&amounts.get(item)-(reservations.get(item)??0)>=amount));
  const reserve=eligible.filter(row=>row.priority==='mandatory'&&row.category!=='transition');
  for(const id of proposed) {
    const row=candidate.get(id);
    if(!row||seen.has(id)){validation.push({id,rule:'GGC-002',status:'FAIL',reason:'Unknown, duplicate, completed or unavailable objective.'});continue;}
    seen.add(id);
    if(!isVisible(row,campaign,tier)&&!row.spec.safeGuidance) {
      const reason='Required guidance is withheld pending a spoiler-safe route or the player’s reveal choice.';
      validation.push({id,rule:'GGC-022',status:'UNKNOWN',reason}); blockers.push({id,reason}); continue;
    }
    if(row.spec.exclusiveGroup&&branch.has(row.spec.exclusiveGroup)&&branch.get(row.spec.exclusiveGroup)!==id){
      const reason='An incompatible objective is already confirmed or selected on this route.';
      validation.push({id,rule:'GGC-009',status:'FAIL',reason});blockers.push({id,reason});continue;
    }
    const costs=expense(row,state);
    const unknown=!costs||costs.some(({item,amount})=>amount>0&&ledger.get(item)==null);
    if(unknown||!feasible(costs,ledger)){
      const shortages=costs?.filter(({item,amount})=>amount>(ledger.get(item)??0)-(reservations.get(item)??0)).map(x=>({item:x.item,amount:x.amount-Math.max(0,(ledger.get(x.item)??0)-(reservations.get(x.item)??0)),
        acquisitions:eligible.filter(source=>source.spec.rewards.some(reward=>reward.item===x.item&&!reward.when)).map(source=>({id:source.id,access:source.spec.access}))}))??[];
      validation.push({id,rule:'GGC-007',status:unknown?'UNKNOWN':'FAIL',reason:unknown?'Cost requires fresh resource or discount evidence.':'Cumulative sequence is unaffordable.'});
      blockers.push({id,reason:validation.at(-1).reason,shortages}); continue;
    }
    if(row.category==='transition'&&warnings.some(x=>x.id!==id)){
      const reason='Confirm the outstanding requirements before crossing this irreversible transition.';
      validation.push({id,rule:'GGC-043',status:'FAIL',reason}); blockers.push({id,reason}); continue;
    }
    const next=new Map(ledger);
    for(const {item,amount} of costs)if(amount)next.set(item,next.get(item)-amount);
    for(const {item,amount,when} of row.spec.rewards)if(!when&&next.get(item)!=null)next.set(item,next.get(item)+amount);
    if(row.priority!=='mandatory'&&reserve.some(other=>!actions.some(a=>a.id===other.id)&&
      expense(other,state)&&feasible(expense(other,state),ledger)&&!feasible(expense(other,state),next))) {
      validation.push({id,rule:'GGC-007',status:'FAIL',reason:'Optional purchase displaces a mandatory requirement.'});
      blockers.push({id,reason:validation.at(-1).reason});continue;
    }
    for(const [k,v] of next)ledger.set(k,v);
    for(const {item,amount} of costs){
      const observed=unspentObserved.get(item)??0;
      if(amount>observed)forecastInputs.add(item);
      unspentObserved.set(item,Math.max(0,observed-amount));
    }
    if(row.spec.exclusiveGroup)branch.set(row.spec.exclusiveGroup,id);
    const shown=isVisible(row,campaign,tier);
    const guide=shown?row.spec:row.spec.safeGuidance;
    const customizations=coverageFor(snapshot,shown?row:null);
    actions.push({id,title:shown?row.title:'Required preparation',access:guide.access,steps:guide.steps,criteria:guide.criteria,
      priority:row.priority,category:row.category,stage:row.stage,region:row.region,costs,rewards:row.spec.rewards,source:row.provenance,
      ...(guide.sourceRef?{reference:guide.sourceRef}:{}),
      count:row.category==='collectible'?actions.filter(a=>a.count).length+1:null,
      ...(customizations?{customizations}:{}) });
    projected[id]=Object.fromEntries(ledger);
    validation.push({id,rule:'GGC-013',status:'PASS',reason:'Applicable facts, current access, evidence, resource sequence and source permitted.'});
  }
  for(const row of eligible.filter(x=>x.priority==='mandatory'&&(!coverageIds||coverageIds.has(x.id))&&!actions.some(a=>a.id===x.id))){
    validation.push({id:row.id,rule:'GGC-041',status:'FAIL',reason:'Known achievable mandatory objective remains outstanding.'});
    if(!blockers.some(b=>b.id===row.id))blockers.push({id:row.id,reason:validation.at(-1).reason});
  }
  for(const row of scope.filter(x=>x.inScope&&x.priority==='mandatory'&&(!coverageIds||coverageIds.has(x.id))&&['UNKNOWN','MISSED','LATER','LOCKED','DEFERRED'].includes(x.availability.state)))
    if(!blockers.some(b=>b.id===row.id))blockers.push({id:row.id,reason:row.availability.reason});
  return {actions, projected, initial:current, validation, blockers, warnings, speculative:true,
    ...(forecastInputs.size?{forecastInputs:[...forecastInputs]}:{})};
}
export function preparation(snapshot,{xpTarget=null}={}) {
  const {parties,state,eligible}=snapshot;
  const gear=eligible.flatMap(o=>(o.spec.offers??[]).map(offer=>({...offer,route:o.spec.access})));
  const result=parties.map(actor=>{
    const equipment=[...state.values()].filter(e=>e.kind==='equipment'&&e.subject.startsWith(actor.id+':')&&e.state==='KNOWN').map(e=>({slot:e.subject.split(':')[1],record:e.value}));
    const abilities=available(state,'ability',actor.id)??null;
    const recommendations=gear.filter(offer=>(!offer.actor||offer.actor===actor.id)&&offer.slot&&
      Number.isFinite(offer.power)&&offer.power>(equipment.find(x=>x.slot===offer.slot)?.record?.power??0));
    return {actor:actor.id,name:actor.name,equipment,abilities,recommendations,
      collection:gear.filter(offer=>offer.collection===true&&!hasOwnStock(snapshot.current,offer.item))};
  });
  let xp=null;
  if(xpTarget) {
    demand(typeof xpTarget.deadline==='string'&&((Number.isSafeInteger(xpTarget.total)&&xpTarget.total>=0)||
      (Number.isSafeInteger(xpTarget.level)&&xpTarget.level>=1)),
      'level_target','Supply an exact cumulative EXP or level target and a progression boundary.');
    const actual=available(state,'xp','primary');
    const gate=snapshot.scope.find(row=>row.id===xpTarget.deadline&&row.category==='transition');
    const total=xpTarget.total??gate?.spec.experienceCurve?.find(row=>row.level===xpTarget.level)?.cumulative??null;
    const guaranteed=eligible.filter(row=>row.id!==xpTarget.deadline&&(!gate||row.tier<=gate.tier)).flatMap(row=>row.spec.rewards.filter(r=>r.item==='xp'&&!r.when).map(r=>r.amount)).reduce((a,b)=>a+b,0);
    const deficit=actual===undefined||!gate||total===null?null:Math.max(0,total-actual-guaranteed);
    xp={target:total,level:xpTarget.level??null,actual:actual??null,deadline:xpTarget.deadline,guaranteed,deficit,
      kind:'recommended readiness',farms:eligible.filter(x=>x.category==='farming').map(x=>({id:x.id,access:x.spec.access}))};
  }
  const customizations=coverageFor(snapshot,snapshot.scope.find(row=>row.id===snapshot.campaign.checkpoint.objective));
  return {party:result,xp,...(customizations?{customizations}:{})};
}
function hasOwnStock(inventory,item){return typeof item==='string'&&Number.isFinite(inventory[item])&&inventory[item]>0;}
export function answer(snapshot,question) {
  const query=normalize(question);
  const candidates=snapshot.scope.filter(row=>row.inScope && isVisible(row,snapshot.campaign,snapshot.tier));
  const hit=candidates.find(row=>query.includes(normalize(row.title)))??candidates.find(row=>query.length>=3&&normalize(row.title).includes(query));
  if(hit) return {kind:'reference',objective:hit.id,text:hit.title+' — '+hit.availability.state.toLowerCase()+'. '+(hit.availability.reason??'The exact route and confirmation are available in the reference.'),access:hit.spec.access};
  if(/\b(resume|continue|where were we|return)\b/i.test(query))return {kind:'resume',objective:snapshot.campaign.checkpoint.interrupted??snapshot.campaign.checkpoint.objective??null,
    text:'Let’s pick up at your saved checkpoint. I’ll use the current observations and available actions.'};
  if(/\b(equipment|ability|loadout|weapon|resources)\b/i.test(query))return {kind:'preparation',text:'Here’s the current party and the accessible upgrades for this checkpoint.',details:preparation(snapshot)};
  return {kind:'unresolved',text:'I don’t have a verified answer in this campaign’s evidence yet. We can keep your current objective open and record this question for research.'};
}
export function auditView(snapshot){
  const visible=snapshot.scope.filter(row=>isVisible(row,snapshot.campaign,snapshot.tier)).
    sort((a,b)=>a.tier-b.tier||(stageOrder.get(a.stage)??1)-(stageOrder.get(b.stage)??1)||
      (a.spec.sequence??Number.MAX_SAFE_INTEGER)-(b.spec.sequence??Number.MAX_SAFE_INTEGER)||a.region.localeCompare(b.region)||a.id.localeCompare(b.id));
  const byId=new Map(visible.map(row=>[row.id,row]));
  let collectible=0;
  return visible.map(row=>({id:row.id,title:row.title,region:row.region,category:row.category,
    chapter:row.spec.guideChapter??row.region,priority:row.priority,stage:row.stage,closes:row.close_at!==null,
    status:row.availability,nextArea:row.spec.nextArea??null,chapterStop:row.spec.chapterStop===true,requiredFirst:row.spec.requirements.filter(rule=>STAGES.includes(rule.kind)&&
      available(snapshot.state,rule.kind,rule.key)!==(rule.value??true))
      .map(rule=>byId.get(rule.key)?.title).filter(Boolean),channels:row.channels,inScope:row.inScope,access:row.spec.access,source:row.provenance,
    steps:row.spec.steps??[],sourceRef:row.spec.sourceRef??null,sourceRefs:row.spec.sourceRefs??null,
    facts:row.spec.guideFacts??[],costs:row.spec.costs,rewards:row.spec.rewards,
    resourceChecks:(row.spec.discounts??[]).filter(discount=>discount.assumeFullCost).map(discount=>({
      ...discount,condition:available(snapshot.state,'flag',discount.flag),
      stock:available(snapshot.state,'inventory',discount.item),
    })),
    visual:row.spec.visual??null,deferral:row.deferral??null,orderedCriteria:row.spec.orderedCriteria===true,
    ...(snapshot.instructions?.active.length?{customizations:coverageFor(snapshot,row)}:{}),
    count:row.category==='collectible'?++collectible:null}));
}
