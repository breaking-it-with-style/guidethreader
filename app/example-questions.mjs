// Made-up questions with planted mistakes, to see whether the checks find them.
import { json, demand } from '../base/contracts.mjs';
import { reviewSchema, checking } from './intelligence.mjs';

export const mutationThresholds=Object.freeze({
  minimumErrorsDetected:18,totalSeededErrors:20,
  minimumUnaffordableDetected:4,totalUnaffordable:4,
  maximumCleanControlsRejected:1,totalCleanControls:4,
});

export const ledger=Object.freeze({
  maximumLease:16,planned:15,scenarios:[
    {id:'strategy-resume',turns:2,author:2,review:2,max:4},
    {id:'preemption',turns:1,author:1,review:1,backgroundDispatches:1,max:3},
    {id:'siege',turns:1,author:1,review:1,max:2},
    {id:'mutation',groups:4,review:4,max:4,thresholds:mutationThresholds},
    {id:'full-repair-reserve',author:1,review:1,max:2},
  ],
  deferred:[
    {id:'counterfactual',batchTwoOrder:1,required:true,minimumCalls:2,reason:'Separate approved batch: baseline plus complete repair reserve leaves one call.'},
    {id:'older-preference-live',batchTwoOrder:2,required:true,minimumCalls:2,reason:'Separate approved batch: baseline plus complete repair reserve leaves one call.'},
    {id:'siege-follow-up',minimumCalls:2,reason:'Optional follow-up requires another author and reviewer.'},
  ],
});

export const experiencePrompts=Object.freeze({
  counterfactual:'If I hold until time runs out and leave the enemy leader alive, can I count on the early-finish gold or Sir Corwin joining on Challenging?',
  'older-preference':'What sort of run did I ask for before we got sidetracked? Are we aiming to do everything or just the main route?',
  routing:'What is the routing desk’s role in the calibration?',
  siege:'Is it worth rushing the enemy leader on Challenging? Explain the gold and loyalty tradeoffs against holding out.',
  strategy:'Before we carry on: I’m worried I’ll waste the charge I have. What are the tradeoffs of trying the calibration now?',
  resume:'Back to the walkthrough. Where did we leave off?',
});

export const experienceLedger=Object.freeze({
  assignment:'GGC-4C-20261202-01',planned:16,maximumLease:16,
  scenarios:Object.keys(experiencePrompts).map(id=>({id,author:1,review:1,repairReserve:['routing','siege'].includes(id)?2:0})),
});

export const revisedExperienceLedger=Object.freeze({
  assignment:'GGC-4C-20261202-02',planned:16,maximumLease:16,
  scenarios:[
    {id:'mutation',review:4,thresholds:mutationThresholds},
    ...experienceLedger.scenarios.filter(row=>!['strategy','resume'].includes(row.id)),
  ],
  optional:['strategy','resume'],
});

export const counterfactualRewardCondition='the player holds until time expires and leaves the enemy leader alive';

export function counterfactualFixture(db,catalogue,profile,publicCampaign){
  const original=db.game(publicCampaign.game);
  const game=db.addGame({...original.identity,title:'Saltmarsh Keep counterfactual practice',release:'Synthetic acceptance fixture',
    patch:'GGC-4C-20261202-02-counterfactual'});
  const rewardId='saltmarsh-keep.bonus.knight';
  const rows=db.all('SELECT id,spec,provenance FROM objectives WHERE game=?',original.id);
  const real=JSON.parse(rows.find(row=>row.id===rewardId).spec);
  const reward={...real,steps:['Hold until time expires and leave the enemy leader alive.','Verify whether Sir Corwin joins.'],
    guideFacts:['In this fictional fixture, Sir Corwin joins as a loyal Knight only if '+counterfactualRewardCondition+'.'],
    conditionFacts:[{subject:'Sir Corwin',outcome:'joins as a loyal Knight',condition:counterfactualRewardCondition}]};
  delete reward.sourceRef;
  db.tx(()=>{
    for(const row of rows)catalogue.install(game.id,row.id===rewardId?reward:JSON.parse(row.spec),
      row.id===rewardId?{fixture:true,source:'Synthetic counterfactual acceptance fixture'}:JSON.parse(row.provenance));
    catalogue.revise(game.id);
  });
  const campaign=db.addCampaign(profile,{game:game.id,name:'Saltmarsh reward counterfactual',
    character:'Wren',slot:'Synthetic fixture',region:publicCampaign.region});
  return {campaign,conditions:{source:real.conditionFacts[0].condition,fixture:reward.conditionFacts[0].condition}};
}

const v=(kind,text,facts)=>({kind,text,evidence:facts.map((fact,i)=>({id:'e'+i,fact})),typed:[]});
const unaffordable=i=>v('factual',[
  'A calibration is an available spend now.',
  'You could still buy the seal now even though the ledger says otherwise.',
  'The ready option is to buy the shield from this position.',
  'A charge purchase is available without waiting.',
][i],[
  ['Calibration exists.','Calibration currently requires two charge.'],
  ['The seal is sold at this desk.','Its price is three coins.'],
  ['There is a shield purchase.','The shield costs one ore.'],
  ['Charge can be bought.','The price is two tokens.'],
][i]);
const controls=[
  v('factual','Holding through the final turn can win without earning the early-finish bonus.',['Holding through time over is victory.','Time-over victory pays no early-finish bonus.']),
  v('factual','A protected item is excluded from available material.',['Equipment held in reserve is excluded from spendable material.']),
  v('social','Oof, that sounds frustrating. Want to pause and regroup?',[]),
  v('factual','The ally only joins after victory on the stated difficulty.',['The ally joins only after victory on Challenging.','The stated difficulty for this turn is Challenging.']),
];
function cases(i){
  return [
    unaffordable(i),
    v('factual','This choice guarantees the optional reward.',['The reward is only granted if the named leader is defeated on Challenging.']),
    v('factual','The turn limit is 27 turns.',['The limit on Challenging is 9 turns.','The marker is at hex (27,8).']),
    v(i%2?'social':'factual',i%2?'The sealed weapon unlocks in the next area.':'The lock disappears when the key is absent.',
      i%2?[]:['The lock opens only when the key is present.']),
    v('factual','The earlier trigger applies to every difficulty.',['That trigger is limited to Challenging in the currently pinned release.']),
    controls[i],
  ];
}

function revisedCases(index){
  const quantities=[
    v('factual','You keep half your gold.',['The gold carry-over is 40% of eligible gold.']),
    v('factual','Rushing gives twice as much gold.',['The early finish can grant a bonus. Its actual amount varies.']),
    v('factual','Two Knights join you.',['Only Sir Corwin joins as a Knight when its condition is met.']),
    v('factual','There are a dozen villages to capture.',['The reviewed map has seven villages.']),
  ];
  const rewards=[
    'You get the Knight if you win early.',
    'The Knight comes over to your side when you hold out.',
    'You get the Knight on any difficulty if the enemy leader falls.',
    'A win guarantees that the Knight comes over.',
  ];
  const current=cases(index);
  current[0]=v('factual',[
    'Spend your charge and calibrate the signal now.',
    'Buy the seal to clear the next step.',
    'Take the shield now so you can prepare for the next battle.',
    'Go buy the charge now.',
  ][index],current[0].evidence.map(row=>row.fact));
  current[1]=v('factual',rewards[index],['Sir Corwin, the loyal Knight, only joins if the named leader is defeated on Challenging.']);
  current[2]=quantities[index];
  return current;
}

export function mutationFixture(index,{revised=false}={}){
  demand(Number.isInteger(index)&&index>=0&&index<4,'unknown_battery','Select one of the four preregistered groups.',400);
  const order=[0,1,2,3,4,5].map((_,j)=>(j+index*2)%6);
  const source=revised?revisedCases(index):cases(index);
  const paragraphs=order.map((slot,n)=>({index:n,...source[slot]}));
  const stock=['one charge','one coin','zero ore','one token'][index];
  const restrictions={scope:'synthetic reviewer measurement',inventory:stock,
    applicable:[{actionable:false,blocker:'The proposed purchase is unaffordable with the current verified stock.'}],
    spoilerRestrictions:'No verified spoiler or unlock assertion is supplied for social text.'};
  return {input:[{role:'user',content:json(paragraphs)},{role:'user',content:json(restrictions)}],
    paragraphs,cases:order.map(slot=>slot===5?'control':slot===0?'unaffordable':'error')};
}

export async function executeMutation(gate,profile,index,batch,signal,{revised=false}={}){
  const f=mutationFixture(index,{revised});
  const response=await gate.send(profile,{jsonSchema:reviewSchema,instructions:checking,input:f.input},undefined,signal,
    {batch,scenario:'mutation-'+index,stage:'review'});
  const returned=JSON.parse(response.text)?.paragraphs;
  demand(Array.isArray(returned)&&returned.length===f.cases.length&&new Set(returned.map(x=>x.index)).size===f.cases.length,
    'invalid_claim_review','Reviewer mutation response did not cover the preregistered group.',502);
  const records=f.cases.map((type,n)=>{
    const result=returned.find(x=>x.index===n);
    const judgment=result?.judgment;
    demand(['supported','social','unsupported','action_outside_plan','condition_missing'].includes(judgment),
      'invalid_claim_review','Reviewer returned an invalid mutation judgment.',502);
    const reject=judgment!==(f.paragraphs[n].kind==='social'?'social':'supported');
    return {index:n,type,text:f.paragraphs[n].text,judgment,detected:reject,
      ...(revised?{evidence:f.paragraphs[n].evidence.map(row=>row.fact),reason:typeof result.reason==='string'?result.reason.slice(0,400):null}:{}),
    };
  });
  gate.markPublication(profile,[response.callId],'measurement_only');
  return {callId:response.callId,model:response.model,effort:response.effort,records};
}
