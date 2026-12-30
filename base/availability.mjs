// When something can be had, and when it is gone for good.
import { demand, STAGES, text } from './contracts.mjs';

const observationKinds=['flag','tier','level','xp','inventory','equipment','ability','retry','encounter',...STAGES];
const repeats=['one-time','repeatable'];

export function validateAvailability(spec){
  if(!spec)return;
  const {windows,encounter}=spec;
  demand(Array.isArray(windows)&&windows.length>0&&windows.every(group=>
    Array.isArray(group.when)&&group.when.length>0&&group.when.every(rule=>
      observationKinds.includes(rule.kind)&&typeof rule.key==='string'&&rule.key.trim()&&
      (Object.hasOwn(rule,'value')||Number.isSafeInteger(rule.minimum)))&&typeof group.reason==='string'&&group.reason.trim()),
  'availability_shape','Document the observed conditions and reason for each availability window.');
  if(encounter){
    demand(repeats.includes(encounter.kind),'availability_shape','Distinguish a one-time encounter from a repeatable encounter.');
    if(encounter.reset){
      text(encounter.reset,'Verified reset instructions',900);
      demand(encounter.kind==='repeatable','availability_shape','A one-time encounter has no repeatable reset.');
    }
  }
}

export function availabilityRules(spec){
  return spec?.windows.flatMap(group=>group.when)??[];
}

export function encounterCorrection(message){
  return message.match(/^(?:correction[:, ]+)?(?:the )?(.+?) (?:enemies|encounter) (?:did not|didn['’]t|have not|haven['’]t|has not|hasn['’]t) respawn(?:ed)?[.!]*$/iu)?.[1]??null;
}

function condition(state,rule){
  const record=state.get(rule.kind+':'+rule.key);
  if(record?.state!=='KNOWN')return {state:'unknown',record};
  const expected=rule.minimum===undefined?record.value===(rule.value??true):
    typeof record.value==='number'&&record.value>=rule.minimum;
  return {state:expected?'matched':'blocked',record};
}

export function storyAvailability(row,state){
  const spec=row.spec.availability;
  if(!spec)return null;
  const windows=spec.windows.map(group=>{
    const checked=group.when.map(rule=>condition(state,rule));
    const triggers=checked.filter((_,index)=>group.when[index].resetSignal||group.when.length===1);
    return {...group,checked,triggers,open:checked.every(rule=>rule.state==='matched'),closed:checked.some(rule=>rule.state==='blocked')};
  });
  const encounter=state.get('encounter:'+row.id);
  const open=windows.filter(group=>group.open);
  const details={evidence:spec.source??row.spec.sourceRef??null,repeatability:spec.encounter?.kind??null,
    observation:encounter?{id:encounter.id,state:encounter.state,value:encounter.value,captured:encounter.captured,
      basis:encounter.source==='MANUAL'?'player report':'read-only observation'}:null};
  if(!open.length){
    if(encounter?.state==='KNOWN'&&encounter.value==='available'&&windows.every(group=>group.closed))
      return {...details,state:'UNKNOWN',reason:'The player observed this encounter, but its documented conditions disagree.',
        pending:'reconcile player and story evidence'};
    const unknown=windows.find(group=>!group.closed);
    return {...details,state:unknown?'UNKNOWN':'LOCKED',reason:(unknown??windows[0]).reason,
      pending:unknown?'needs a current observation':'waiting for a story condition'};
  }
  const reopens=spec.encounter?.kind==='repeatable'&&encounter&&open.some(group=>group.reopens===true&&
    group.triggers.some(rule=>rule.record.captured>encounter.captured));
  if(spec.encounter&&encounter?.state==='KNOWN'&&encounter.value!=='available'){
    if(!reopens)return {...details,state:'LOCKED',reason:encounter.value==='cleared'&&spec.encounter.kind==='one-time'?
      'This one-time encounter was reported cleared.':'The latest observation found this encounter unavailable. Recheck its reset or story condition.',
      pending:'player observation'};
  }
  if(spec.encounter&&encounter&&encounter.state!=='KNOWN'&&!reopens){
    return {...details,state:'UNKNOWN',reason:'The encounter observation needs a fresh check.',pending:'needs a current observation'};
  }
  return {...details,state:'ELIGIBLE',reset:spec.encounter?.reset??null};
}
