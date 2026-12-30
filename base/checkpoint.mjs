// What to do before the next checkpoint: shopping, upgrades, gear.
import { auditView, plan } from './planner.mjs';
import { availabilityRules } from './availability.mjs';

const sequence=row=>row.spec.sequence??Number.MAX_SAFE_INTEGER;
const prepKind=row=>row.spec.preparationRole;
const prepOrder=new Map([['workshop',0],['upgrade',1],['shop',2],['equipment',3]]);
const observed=(state,kind,key)=>{
  const row=state.get(kind+':'+key);
  return row?{id:row.id,state:row.state,value:row.value,time:row.captured,basis:row.source==='MANUAL'?'player report':'read-only tracker'}:
    {state:'MISSING',value:null,time:null,basis:null};
};
const amount=value=>Number.isSafeInteger(value)&&value>=0;
const checkpointLevel=row=>{
  const value=row.spec.checkpoint?.readiness;
  return value&&(value.sourceRef?.url||row.provenance.fixture===true)&&Number.isSafeInteger(value.level)&&value.level>0&&
    amount(value.xp)?value:null;
};
const known=record=>record.state==='KNOWN'?record.value:null;
const workshopItem=(item,prefix)=>Object.keys(item).filter(key=>key.startsWith(prefix)&&item[key]!==null)
  .map(key=>({item:key.slice(prefix.length),amount:item[key]}));

export function checkpointObservations(snapshot){
  const {state,campaign,scope,current}=snapshot;
  const visible=new Set(auditView({...snapshot,scope:scope.filter(row=>row.region===campaign.region)})
    .filter(row=>row.inScope).map(row=>row.id));
  const local=scope.filter(row=>visible.has(row.id));
  const flags=new Map();
  for(const row of local)for(const rule of [...row.spec.requirements,...availabilityRules(row.spec.availability)]){
    if(rule.kind==='flag')flags.set(rule.key,{key:rule.key,label:rule.label??rule.key,observation:observed(state,'flag',rule.key)});
  }
  return {area:campaign.region,checkedAt:snapshot.now,level:observed(state,'level','primary'),xp:observed(state,'xp','primary'),
    story:[...flags.values()],encounters:local.filter(row=>row.spec.availability?.encounter).map(row=>({
      key:row.id,label:row.title,observation:observed(state,'encounter',row.id),
    })),materials:{deposited:workshopItem(current,'workshop:'),held:workshopItem(current,'held:')}};
}

export function planCheckpoint(snapshot){
  const settings=snapshot.checkpoint;
  if(!settings||settings.style==='continuous')return null;
  const audit=checkpointObservations(snapshot);
  const visible=new Map(auditView({...snapshot,scope:snapshot.scope.filter(row=>row.region===audit.area)})
    .filter(row=>row.inScope).map(row=>[row.id,row]));
  const local=snapshot.scope.filter(row=>visible.has(row.id)).sort((a,b)=>sequence(a)-sequence(b)||a.id.localeCompare(b.id));
  const unfinished=local.filter(row=>row.availability.state!=='COMPLETE');
  const ready=unfinished.filter(row=>row.availability.state==='ELIGIBLE'&&!prepKind(row)&&row.category!=='farming');
  const typeMatches=row=>{
    if(settings.style==='level')return Boolean(checkpointLevel(row));
    if(settings.style==='objective')return row.priority==='mandatory';
    return row.spec.checkpoint?.kind===settings.style||settings.style==='area'&&row.category==='transition';
  };
  const researchedBoundary=ready.find(typeMatches);
  const boundary=researchedBoundary??ready[0];
  const scoped=boundary?unfinished.filter(row=>sequence(row)<=sequence(boundary)):unfinished;
  const preparations=scoped.filter(row=>prepKind(row)&&row.availability.state==='ELIGIBLE')
    .sort((a,b)=>(prepOrder.get(prepKind(a))??10)-(prepOrder.get(prepKind(b))??10)||sequence(a)-sequence(b));
  const route=scoped.filter(row=>row.availability.state==='ELIGIBLE'&&!prepKind(row)&&row.category!=='farming');
  const reference=researchedBoundary&&settings.style==='level'?checkpointLevel(researchedBoundary):null;
  const curve=reference&&settings.target&&settings.target!==reference.level&&
    boundary.spec.experienceCurve?.find(row=>row.level===settings.target&&amount(row.cumulative));
  const target=reference?{level:settings.target??reference.level,
    xp:settings.target&&settings.target!==reference.level?curve?.cumulative??null:reference.xp,
    kind:settings.target?'personal goal':'recommendation',source:reference.sourceRef??null}:null;
  const xp=known(audit.xp), level=known(audit.level);
  const met=Boolean(target&&(level!==null&&level>=target.level||xp!==null&&target.xp!==null&&xp>=target.xp));
  const coverageIds=new Set(scoped.map(row=>row.id));
  const bounded=plan(snapshot,[...preparations,...route].map(row=>row.id),{coverageIds});
  const routeXp=bounded.actions.filter(action=>action.id!==boundary?.id&&action.priority==='mandatory')
    .flatMap(action=>action.rewards).filter(reward=>reward.item==='xp'&&!reward.when).reduce((sum,row)=>sum+row.amount,0);
  const deficit=!target||target.xp===null||xp===null?null:Math.max(0,target.xp-xp-routeXp);
  const farms=deficit>0&&!met?scoped.filter(row=>row.category==='farming'&&row.availability.state==='ELIGIBLE'&&
    row.spec.availability?.encounter?.kind==='repeatable'&&amount(row.spec.farming?.xpPerRun)&&row.spec.farming.xpPerRun>0)
    .sort((a,b)=>Number(Boolean(b.spec.farming.materialOverlap?.length))-Number(Boolean(a.spec.farming.materialOverlap?.length))||
      b.spec.farming.xpPerRun-a.spec.farming.xpPerRun):[];
  const farm=farms[0];
  const ordered=settings.prepareFirst?[...preparations,...(farm?[farm]:[]),...route]:
    [...(farm?[farm]:[]),...route.filter(row=>row.id!==boundary?.id),...preparations,...(boundary?[boundary]:[])];
  const checked=plan(snapshot,ordered.map(row=>row.id),{coverageIds});
  const accepted=new Map(checked.actions.map(action=>[action.id,action]));
  const availableFarm=farm&&accepted.get(farm.id);
  const pending=new Map(checked.blockers.filter(blocker=>coverageIds.has(blocker.id)).map(blocker=>[blocker.id,blocker.reason]));
  for(const row of scoped.filter(row=>row.availability.state!=='ELIGIBLE'))
    if(!pending.has(row.id))pending.set(row.id,row.availability.reason??'Waiting for a verified observation.');
  const outcomes={
    preparation:checked.actions.filter(action=>preparations.some(row=>row.id===action.id)),
    route:checked.actions.filter(action=>route.some(row=>row.id===action.id)),
  };
  return {
    audit,settings,signature:snapshot.signature,target,remainingXp:deficit,reached:met,projectedRouteXp:routeXp,
    farming:availableFarm?{...availableFarm,runs:Math.ceil(deficit/farm.spec.farming.xpPerRun),xpPerRun:farm.spec.farming.xpPerRun,
      materialOverlap:farm.spec.farming.materialOverlap??[],reset:farm.availability.reset}:null,
    farmingNote:met?'The target is already reached. No extra farming is suggested.':target&&deficit===0?
      'The planned route may cover this target. Check the actual EXP before farming.':
      target&&!availableFarm?'The guide needs more evidence for an available, repeatable route to this target.':null,
    ...outcomes,orderedIds:checked.actions.map(row=>row.id),projected:checked.projected,forecastInputs:checked.forecastInputs??[],
    pending:[...pending].map(([id,reason])=>({id,title:visible.get(id)?.title,state:visible.get(id)?.status.state,reason})),
    stop:boundary&&accepted.has(boundary.id)?{title:boundary.title,objective:boundary.id,region:boundary.region,
      criteria:boundary.spec.criteria.map(row=>row.goal),fallback:!researchedBoundary}:null,
    coverage:{inScope:scoped.length,planned:accepted.size,completed:local.filter(row=>row.availability.state==='COMPLETE').length,
      later:unfinished.filter(row=>!coverageIds.has(row.id)).map(({id,title})=>({id,title}))},
  };
}
