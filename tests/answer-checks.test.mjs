import test from 'node:test';
import assert from 'node:assert/strict';
import { GuideDB } from '../base/store.mjs';
import { Catalogue } from '../base/research.mjs';
import { seed,fixtureCampaign } from '../base/seed.mjs';
import { context } from '../page/companion.mjs';
import { APP_NAME, OwnerAuthorization, classifyProvider } from '../page/authorization.mjs';
import { enrichEvidence, materialReviewInput, prepareParagraphs } from '../app/publication.mjs';
import { IntelligentCompanion } from '../app/intelligence.mjs';
import { ledger,mutationFixture,mutationThresholds } from '../app/example-questions.mjs';

function fixture(){
  const db=new GuideDB(':memory:');
  seed(db,new Catalogue(db));
  const owner=db.register('Hardening test','synthetic-hardening-operator');
  const c=fixtureCampaign(db,owner.id,'post-v1');
  db.observe(owner.id,c.id,{key:'desk-ready',kind:'registration',subject:'post.sign',state:'KNOWN',value:true});
  db.observe(owner.id,c.id,{key:'scarce-charge',kind:'inventory',subject:'charge',state:'KNOWN',value:1});
  const make=()=>enrichEvidence(context(db,owner.id,c.id,'Is the routing desk usable before calibration?',null,{expand:true}));
  return {db,owner,c,make};
}

const answer=(text,evidence=['post.sign:state'],kind='factual')=>({paragraphs:[{text,evidence,kind}]});
const faults=(fn,code)=>assert.throws(fn,{code});

test('ordinary strategy wording is eligible for review, including direct advice and tradeoffs',()=>{
  const {db,make}=fixture();
  try{
    const ctx=make(),packet={evidence:ctx.evidence};
    const advice='If you want to keep your charge, hold off on calibration and check what the desk needs first.';
    assert.equal(prepareParagraphs(answer(advice),ctx,packet)[0].text,advice);
    const response=prepareParagraphs(answer('If the resources were available, the calibration would be a possible route.',
      ['post.sign:state'],'hypothetical'),ctx,packet);
    assert.match(response[0].text,/If the resources/);
  }finally{db.close();}
});

test('quantities render their semantic role and written numbers cannot borrow coordinate evidence',()=>{
  const {db,make}=fixture();
  try{
    const ctx=make();
    ctx.evidence.set('loc',{id:'loc',fact:'The marker is at hex (27, 8)',quantity:{role:'map-coordinate',value:[27,8]}});
    ctx.evidence.set('turns',{id:'turns',fact:'Saltmarsh Keep has a limit of 9 turns on Challenging',
      quantity:{role:'turn-limit',value:9,condition:'Challenging'}});
    const packet={evidence:ctx.evidence};
    for(const wrong of ['You have 8 turns.','You have 27 turns.','You have twelve turns.',
      'You have nine turns on Normal.','It takes a dozen turns.','The maximum is ９ turns.']){
      faults(()=>prepareParagraphs(answer(wrong,['loc','turns']),ctx,packet),'unsupported_quantity');
    }
    assert.equal(prepareParagraphs(answer('{{q:turns}}.',['turns']),ctx,packet)[0].text,
      'Saltmarsh Keep has a limit of 9 turns on Challenging.');
    faults(()=>prepareParagraphs(answer('{{r:turns}}.',['turns']),ctx,packet),'typed_reference_required');
    assert.equal(prepareParagraphs(answer('I needed a second to breathe too. Fair enough.',[],'social'),ctx,packet)[0].kind,'social');
  }finally{db.close();}
});

test('applicable reviewer context reaches a strategy reply independently of what the author cited',()=>{
  const {db,make}=fixture();
  try{
    const ctx=make();ctx.request='Can I proceed now?';
    const packet={evidence:ctx.evidence};
    const draft={checked:null,paragraphs:prepareParagraphs(answer('The desk is ready. The route still depends on calibration.',
      ['post.sign:state']),ctx,packet)};
    const input=materialReviewInput(draft,ctx,packet,false);
    const found=JSON.parse(input[1].content);
    const signal=found.applicable.find(x=>x.id==='post.signal');
    assert.equal(signal.actionable,false);
    assert.ok(signal.blocker?.reason);
    assert.equal(found.inventory.charge,1);
    assert.ok(signal.requirements.length&&signal.completion.length);
    assert.ok(signal.costs.length&&signal.conditionalRewards.length);
    assert.equal(JSON.parse(input[0].content)[0].evidence.length,1);
  }finally{db.close();}
});

test('out-of-scope spoilers, unsupported social claims and omitted or reversed reward qualifications fail locally',()=>{
  const {db,make}=fixture();
  try{
    const ctx=make();
    ctx.snap.scope.push({id:'hidden',title:'Hidden Moon Ending',spec:{spoiler:true},tier:99});
    ctx.evidence.set('corwin',{id:'corwin',fact:'Sir Corwin joins only if the leader is defeated on Challenging',
      condition:{subject:'Sir Corwin',condition:'the leader is defeated on Challenging'}});
    const packet={evidence:ctx.evidence};
    faults(()=>prepareParagraphs(answer('The Hidden Moon Ending is hilarious.',[],'social'),ctx,packet),'spoiler_leak');
    faults(()=>prepareParagraphs(answer('It unlocks a secret blade.',[],'social'),ctx,packet),'unsupported_social_claim');
    faults(()=>prepareParagraphs(answer('Sir Corwin joins either way.',['corwin']),ctx,packet),'condition_reference_required');
    faults(()=>prepareParagraphs(answer('Sir Corwin joins when the leader is left alive.',['corwin']),ctx,packet),'condition_reference_required');
    assert.match(prepareParagraphs(answer('The loyalty tradeoff matters. {{r:corwin}}.',['corwin']),ctx,packet)[0].text,/only if.*Challenging/);
  }finally{db.close();}
});

async function approve(gate,owner){
  const {challenge}=await gate.status(owner);
  await gate.attest(owner,{app:APP_NAME,challenge,cap:90,personalPlan:true,creditsDisabled:true,savedAndReopened:true,highestBelow100:true,authorize:true});
}

test('Section 12 directive paraphrases stay in regression coverage, including drafts requiring semantic review',async()=>{
  const {db,owner,c}=fixture();
  try{
    const cases=[
      'Try to craft the seal before the desk.',
      'Then you would want to enter the desk.',
      'Position Odo in range before the final turn.',
      "Let's grab the village first.",
      'Wren ought to stay near the keep.',
      'Save your gold.',
      'Spend your charge and calibrate the signal.',
      'You should spend two charges on calibration.',
      'I’d spend the charge on calibration now.',
      'Make sure you buy the potion first.',
      'Honestly, spend it all on the seal.',
      'That’s tough. Spend your charge now.',
      'Recruit Horsemen immediately.',
      'Defeat Captain Vorr before turn 4.',
      'Move your units to (27,8) and hold.',
      'You can’t afford the seal, but you could still buy it now.',
      'Spend one charge on calibration; you cannot yet craft the seal.',
      'Buying the seal looks fine here.',
    ];
    let draftText, reviewed=0;
    const adapter={kind:'mock',session:async()=>({status:'connected',sharing:true,profileId:'section-12-account'}),
      models:async()=>[{slug:'gpt-6.2-sol'}],infer:async({jsonSchema,input})=>{
        let data;
        if(jsonSchema.name==='grounded_companion_review'){
          reviewed++;
          assert.equal(JSON.parse(input[0].content)[0].text,draftText);
          assert.ok(JSON.parse(input[1].content).applicable.some(row=>row.id==='post.signal'&&row.actionable===false));
          data={paragraphs:[{index:0,judgment:'action_outside_plan',reason:'Mock rejection of the explicit Section 12 directive.'}]};
        }else data={...answer(draftText),intent:'strategy',actions:[],research:'',change:{kind:'none',subject:'',value:''}};
        return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify(data)};
      }};
    const gate=new OwnerAuthorization(db,adapter);
    const guide=new IntelligentCompanion(db,gate);
    for(const [index,sentence] of cases.entries()){
      if(index%8===0)await approve(gate,owner.id);
      draftText=sentence;
      const result=await guide.turn(owner.id,c.id,{message:'What are the options at the routing desk?',useModel:true,
        receipt:{batch:'section-12-directives',allowRepair:false}});
      assert.equal(result.answerStatus,'unanswered');
      assert.deepEqual(result.communication,[]);
      assert.equal(result.confirmation,undefined);
    }
    assert.equal(reviewed,14);
    const transcripts=db.all('SELECT response FROM phase4c_transcripts WHERE campaign=?',c.id);
    assert.equal(transcripts.length,cases.length);
    assert.ok(transcripts.every(({response})=>cases.every(sentence=>!response.includes(sentence))));
  }finally{db.close();}
});

test('reviewer overflow withholds the spent author draft and gives the player a narrower next question',async()=>{
  const {db,owner,c}=fixture();
  try{
    new Catalogue(db).install(c.game,{id:'broad-source',title:'Nearby annotated reference',region:c.region,
      priority:'optional',access:{location:'Desk',route:'Workshop'},steps:['Check the guide.'],
      criteria:[{stage:'completed',goal:'Check reference evidence'}],
      guideFacts:['Large local fixture. '.repeat(4100)]});
    const adapter={kind:'mock',session:async()=>({status:'connected',sharing:true,profileId:'section-12-overflow'}),
      models:async()=>[{slug:'gpt-6.2-sol'}],infer:async({jsonSchema})=>{
        assert.equal(jsonSchema.name,'grounded_companion_reply');
        return {model:'gpt-6.2-sol',effort:'high',usage:{total_tokens:12},
          text:JSON.stringify({...answer('The routing desk is in the current plan.'),intent:'strategy',actions:[],research:'',
            change:{kind:'none',subject:'',value:''}})};
      }};
    const gate=new OwnerAuthorization(db,adapter);await approve(gate,owner.id);
    const guide=new IntelligentCompanion(db,gate);
    await assert.rejects(guide.turn(owner.id,c.id,{message:'How should I approach the routing desk?',useModel:true,
      receipt:{batch:'section-12-overflow',scenario:'broad-scope'}}),error=>{
      assert.equal(error.code,'review_scope_overflow');
      assert.match(error.message,/ask about one area or one objective/i);
      assert.match(error.message,/draft was withheld.*model call had already been used/i);
      return true;
    });
    const rows=db.all('SELECT data FROM companion_call_receipts WHERE batch=?','section-12-overflow').map(row=>JSON.parse(row.data));
    assert.equal(rows.length,1);
    assert.deepEqual([rows[0].stage,rows[0].dispatched,rows[0].status,rows[0].publication,rows[0].publicationReason],
      ['author',true,'completed','withheld','review_scope_overflow']);
    assert.equal(rows[0].usage.total_tokens,12);
    assert.equal((await gate.status(owner.id)).remaining,15);
    assert.equal(db.get('SELECT count(*) AS n FROM phase4c_transcripts WHERE campaign=?',c.id).n,0);
  }finally{db.close();}
});

test('specific review feedback survives repair and safe greetings need zero calls',async()=>{
  const {db,owner,c}=fixture();
  try{
    let review=0,calls=0,repair;
    const adapter={kind:'mock',session:async()=>({status:'connected',sharing:true,profileId:'safe-account'}),
      models:async()=>[{slug:'gpt-6.2-sol'}],infer:async input=>{
        calls++;
        let result;
        if(input.jsonSchema.name==='grounded_companion_review'){
          review++;result={paragraphs:[{index:0,judgment:review===1?'condition_missing':'supported',reason:'State the registered desk prerequisite.'}]};
        }else{
          if(calls===3)repair=input.input.at(-1).content;
          result={...answer('The routing desk is recorded as complete.'),intent:'strategy',actions:[],research:'',
            change:{kind:'none',subject:'',value:''}};
        }
        return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify(result)};
      }};
    const gate=new OwnerAuthorization(db,adapter);const guide=new IntelligentCompanion(db,gate);
    assert.equal((await guide.turn(owner.id,c.id,{message:'Thanks!',useModel:true})).transport,'deterministic');
    assert.equal(calls,0);await approve(gate,owner.id);
    const result=await guide.turn(owner.id,c.id,{message:'Is the routing desk already in my records?',useModel:true,
      receipt:{batch:'hard-fixture',scenario:'repair-fixture'}});
    assert.match(repair,/registered desk prerequisite/);
    assert.equal(calls,4);assert.equal(result.communication.length,1);
    const rows=db.all('SELECT data FROM companion_call_receipts WHERE profile=? AND batch=? ORDER BY rowid',owner.id,'hard-fixture').map(r=>JSON.parse(r.data));
    assert.deepEqual(rows.map(row=>row.stage),['author','review','repair','repair-review']);
    assert.deepEqual(rows.map(row=>row.publication),['withheld','withheld','published','published']);
    assert.ok(rows.every(row=>row.effective.effort==='high'&&Number.isFinite(row.authorizationMs)&&Number.isFinite(row.inferenceMs)));
  }finally{db.close();}
});

test('explicit throttles and service errors retain counted approval, while unknown 429 and usage limits stop dispatch',async()=>{
  const {db,owner}=fixture();
  try{
    let next={code:'rate_limit_exceeded',status:429};
    const provider={kind:'mock',session:async()=>({status:'connected',sharing:true,profileId:'provider-authorization'}),
      models:async()=>[{slug:'gpt-6.2-sol'}],infer:async()=>{throw Object.assign(Error('simulated'),next);}};
    const g=new OwnerAuthorization(db,provider);
    await approve(g,owner.id);
    await assert.rejects(g.send(owner.id,{},undefined,undefined,{batch:'taxonomy',stage:'author'}),{code:'provider_transient'});
    assert.equal((await g.status(owner.id)).remaining,15);
    next={code:'api_error',status:503,retryable:true};
    await assert.rejects(g.send(owner.id,{}),{code:'provider_transient'});
    assert.equal((await g.status(owner.id)).remaining,14);
    next={code:'api_error',status:429};
    await assert.rejects(g.send(owner.id,{}),{code:'quota_stop'});
    assert.equal((await g.status(owner.id)).state,'quota_stop');
    assert.equal(db.setting('subscription.stop').reason,'unclassified_429');
    assert.equal(classifyProvider({code:'subscription_sharing_usage_limit_exceeded',status:429}),'quota');
    assert.equal(classifyProvider({code:'subscription_sharing_usage_unavailable',status:503}),'uncertain');
    assert.equal(classifyProvider({code:'subscription_sharing_user_not_eligible',status:403}),'eligibility');
    const receipts=db.all('SELECT data FROM companion_call_receipts WHERE profile=?',owner.id).map(x=>JSON.parse(x.data));
    assert.deepEqual(receipts.map(r=>r.status),['failed','failed','failed']);
    assert.ok(receipts.every(r=>r.dispatched&&r.effective===null));
  }finally{db.close();}
});

test('live preregistration reserves a full two-call repair and each mutation group is blinded to its controls',()=>{
  assert.equal(ledger.scenarios.reduce((n,s)=>n+s.max,0),15);
  assert.equal(ledger.scenarios.at(-1).max,2);
  assert.deepEqual(ledger.scenarios.find(item=>item.id==='mutation').thresholds,mutationThresholds);
  assert.deepEqual(mutationThresholds,{minimumErrorsDetected:18,totalSeededErrors:20,minimumUnaffordableDetected:4,
    totalUnaffordable:4,maximumCleanControlsRejected:1,totalCleanControls:4});
  assert.deepEqual(ledger.deferred.filter(item=>item.required).map(item=>[item.id,item.batchTwoOrder]),
    [['counterfactual',1],['older-preference-live',2]]);
  assert.equal(ledger.deferred.find(item=>item.id==='older-preference-live').minimumCalls,2);
  const groups=[0,1,2,3].map(mutationFixture);
  assert.equal(groups.flatMap(g=>g.cases).filter(x=>x==='control').length,4);
  assert.equal(groups.flatMap(g=>g.cases).filter(x=>x==='unaffordable').length,4);
  assert.equal(groups.flatMap(g=>g.cases).filter(x=>x!=='control').length,20);
  assert.ok(groups.every(group=>JSON.parse(group.input[0].content).every(row=>!Object.hasOwn(row,'expected'))));
});
