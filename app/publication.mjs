// Checks a written part against its sources before it is shown.
import { demand, json } from '../base/contracts.mjs';
import { plan } from '../base/planner.mjs';

const writtenAmount=/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|dozen|half|quarter)\b[\s-]+(?:turns?|hex(?:es)?|moves?|charges?|coins?|gold|ore|tokens?|damage|percent|levels?|points?)\b/iu;
const roles=new Set(['turn-limit','map-coordinate','resource-cost','inventory-quantity','level','damage','carryover-percent','starting-resources','income-per-turn','reward-quantity']);
const reference=/\{\{(q|r):([\w.:-]+)\}\}/gu;
const normalize=value=>String(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const contains=(hay,needle)=>needle.length>2&&(' '+hay+' ').includes(' '+needle+' ');
const observedPlayerState=/\b(?:you (?:already|currently) (?:have|own|completed|collected|unlocked|equipped|can afford)|your (?:current|recorded) (?:inventory|stock|progress) (?:has|shows|contains))\b/iu;
const spendInstruction=/(?:^|[.!?]\s+)(?:(?:first|then|next),?\s+)?(?:go\s+)?(?:buy|purchase|spend|craft|synthesi[sz]e|trade in|upgrade)\b/iu;

const labels={
  'turn-limit':q=>q.subject+' has a limit of '+q.value+' turns'+(q.condition?' on '+q.condition:''),
  'map-coordinate':q=>q.subject+' is at hex ('+q.value.join(', ')+')',
  'resource-cost':q=>q.subject+' costs '+q.value+' '+q.unit+(q.condition?' '+q.condition:''),
  'inventory-quantity':q=>'the recorded inventory contains '+q.value+' '+q.unit,
  level:q=>q.subject+' is at level '+q.value,
  damage:q=>q.subject+' deals '+q.value+' '+q.unit+' damage'+(q.condition?' '+q.condition:''),
  'carryover-percent':q=>q.subject+' carries over '+q.value+'% of eligible gold',
  'starting-resources':q=>q.subject+' starts with '+q.value+' '+q.unit,
  'income-per-turn':q=>q.subject+' has '+q.value+' '+q.unit+' per turn before other adjustments',
  'reward-quantity':q=>q.subject+' can award '+q.value+' '+q.unit+(q.condition?' only if '+q.condition:''),
};

function register(ctx, id, row, fact, detail){
  ctx.evidence.set(id,{id,row,fact,provenance:detail.provenance,...detail});
}

export function enrichEvidence(ctx){
  const known=[...ctx.snap.state.values()].filter(e=>e.state==='KNOWN');
  for(const row of ctx.rows){
    const costs=row.spec.costs.map(cost=>({role:'resource-cost',subject:row.title,value:cost.amount,unit:cost.item,condition:'at base price before applicable discounts'}));
    const facts=[...(row.spec.quantities??[]),...costs];
    for(const [index,q] of facts.entries()){
      if(!roles.has(q.role)||!q.subject||!(q.role==='map-coordinate'?
        Array.isArray(q.value)&&q.value.length===2&&q.value.every(Number.isSafeInteger):Number.isFinite(q.value)))continue;
      const id=row.id+':quantity:'+index;
      register(ctx,id,row.id,labels[q.role](q),{quantity:q,provenance:{...row.provenance,url:row.spec.sourceRef?.url,locator:q.locator}});
    }
    for(const [index,r] of (row.spec.conditionFacts??[]).entries()){
      if(!r.subject||!r.outcome||!r.condition)continue;
      register(ctx,row.id+':condition:'+index,row.id,r.subject+' '+r.outcome+' only if '+r.condition,{condition:r,
        provenance:{...row.provenance,url:row.spec.sourceRef?.url,locator:r.locator}});
    }
  }
  for(const e of known.filter(e=>e.kind==='inventory'&&Number.isSafeInteger(e.value))){
    const q={role:'inventory-quantity',subject:e.subject,value:e.value,unit:e.subject};
    register(ctx,'observation:'+e.id,null,labels[q.role](q),{quantity:q,provenance:{observation:e.id}});
  }
  return ctx;
}

const readable=(row,snap)=>snap.campaign.preferences.reveal==='all'||(!row.spec.spoiler&&row.tier<=snap.tier+1);

export function reviewerContext(ctx,paragraphs,packet,checked,casual,planObjective=plan){
  if(casual)return {scope:'social-only',applicable:[],inventory:{},warnings:[]};
  const rows=ctx.snap.scope.filter(row=>readable(row,ctx.snap)||row.inScope&&row.priority==='mandatory');
  const preliminary=rows.map(row=>readable(row,ctx.snap)?{id:row.id,title:row.title,availability:row.availability,
    requirements:row.spec.requirements,effectivePredicates:row.spec.requirements.map(req=>{
      const e=ctx.snap.state.get(req.kind+':'+req.key);
      return {kind:req.kind,state:e?.state??'UNKNOWN',value:e?.state==='KNOWN'?e.value:null};
    }),costs:row.spec.costs,discounts:(row.spec.discounts??[]).map(d=>({...d,active:ctx.snap.state.get('flag:'+d.flag)?.value??null})),
    conditionalRewards:row.spec.rewards.filter(r=>r.when),rewardConditions:row.spec.conditionFacts??[],
    reviewedMechanics:row.spec.guideFacts??[],
    completion:row.spec.criteria,channels:row.channels,priority:row.priority}:{
      id:null,title:'Spoiler-restricted requirement',availability:{state:'WITHHELD'},
      requirements:[],effectivePredicates:[],costs:[],discounts:[],conditionalRewards:[],rewardConditions:[],completion:[],
      channels:row.channels,priority:row.priority,
    });
  const review={scope:ctx.snap.game.identity,turnText:ctx.request,preference:ctx.snap.campaign.preferences,
    inventory:ctx.snap.current,warnings:ctx.snap.warnings,checkpoint:ctx.focus,
    equipment:[...ctx.snap.state.values()].filter(e=>['equipment','ability','equip','protected'].includes(e.kind)&&e.state==='KNOWN')
      .map(({kind,subject,value})=>({kind,subject,value})),applicable:preliminary,
    storyAvailability:ctx.snap.scope.filter(row=>row.spec.availability&&preliminary.some(candidate=>candidate.id===row.id))
      .map(({id,availability})=>({id,state:availability.state,reason:availability.reason??null,
        observed:availability.observation??null,repeatability:availability.repeatability??null,reset:availability.reset??null})),
    plan:checked?{accepted:checked.actions.map(a=>a.id),blocked:checked.blockers,validation:checked.validation}:null};
  const scopeMessage='This request covers too many objectives to verify safely. Ask about one area or one objective and try again.';
  demand(Buffer.byteLength(json(review))<=60000,'review_scope_overflow',scopeMessage,409);
  for(const constraint of preliminary){
    if(!constraint.id)continue;
    const verdict=planObjective(ctx.snap,[constraint.id]);
    constraint.actionable=verdict.actions.some(action=>action.id===constraint.id);
    constraint.blocker=verdict.blockers.find(item=>item.id===constraint.id)??null;
  }
  demand(Buffer.byteLength(json({review,paragraphs}))<=70000,'review_scope_overflow',scopeMessage,409);
  return review;
}

export function prepareParagraphs(raw,ctx,packet){
  const ghost=ctx.snap.scope.filter(row=>!readable(row,ctx.snap)).map(row=>normalize(row.title));
  return raw.paragraphs.map(p=>{
    const text=normalize(p.text);
    if(p.kind==='attachment'){
      demand(/^(?:the attachment|your file)\b/iu.test(p.text.trim()),'invalid_claim_reference',
        'Attribute this statement explicitly to the player’s file.',502);
      return {...p,template:p.text,typed:[]};
    }
    demand(!ghost.some(title=>contains(text,title)),'spoiler_leak','Do not name a spoiler-restricted objective.',502);
    if(p.kind==='research'){
      demand(!observedPlayerState.test(p.text)&&!spendInstruction.test(p.text),'research_evidence_missing',
        'Public references can explain gameplay. Confirmed player state and spending steps need separate adventure evidence.',502);
      return {...p,template:p.text,typed:[]};
    }
    if(p.kind==='social'){
      const known=ctx.rows.some(row=>contains(text,normalize(row.title)));
      demand(!known&&!/\{\{|\b(?:unlocks?|awards?|drops?|teleports?|deals? damage|costs?|spawns?|takes? damage)\b/i.test(p.text),
        'unsupported_social_claim','Keep empathy or humor free of gameplay facts or directives.',502);
      return {...p,template:p.text,typed:[]};
    }
    const typed=[];
    const prose=p.text.replace(reference,(_,kind,id)=>{
      const f=packet.evidence.get(id);
      demand(p.evidence.includes(id)&&f&&(kind==='q'?f.quantity:f.condition),'typed_reference_required',
        'Use a cited quantity or condition reference of the correct type.',502);
      typed.push({id,quantity:f.quantity,condition:f.condition});
      return f.fact.charAt(0).toUpperCase()+f.fact.slice(1);
    });
    const remainder=p.text.replace(reference,'');
    demand(!/\p{N}|\{\{|\}\}/u.test(remainder)&&!writtenAmount.test(remainder),'unsupported_quantity',
      'Use a typed evidence reference for numerical gameplay statements.',502);
    const restricted=/\b(?:joins?|recruits?|recruiting|awards?|earns?|receiv(?:e|es|ing)|loyal|rewards?|unlocks?|obtains?)\b/i.test(remainder)
      ? [...ctx.evidence.values()].filter(f=>f.condition&&contains(text,normalize(f.condition.subject))) : [];
    demand(restricted.every(f=>typed.some(t=>t.id===f.id)),'condition_reference_required',
      'Use the full cited outcome and condition when explaining a conditional reward.',502);
    return {...p,text:prose,template:p.text,typed};
  });
}

export function materialReviewInput(draft,ctx,packet,casual){
  const paragraphs=draft.paragraphs.map((p,index)=>({index,kind:p.kind,text:p.text,typed:p.typed,
    evidence:p.evidence.map(id=>{
      const item=packet.evidence.get(id);
      return {id,fact:item?.fact,...(item?.research?{source:item.source,field:item.field,subject:item.subject,
        authoritative:item.pinned,variantMatched:item.variantMatched}:{})};
    })}));
  const instructions=(packet.batches??[]).map(batch=>batch.filter(row=>row.key.startsWith('guide-instruction'))).filter(rows=>rows.length);
  return [
    {role:'user',content:json(paragraphs)},
    {role:'user',content:json(reviewerContext(ctx,paragraphs,packet,draft.checked,casual))},
    ...(ctx.publicResearch?.conflicts?.length?[{role:'user',content:json({sourceDisagreements:ctx.publicResearch.conflicts})}]:[]),
    ...instructions.map(records=>({role:'user',content:json({guideConfiguration:records})})),
  ];
}
