import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { GuideDB } from '../phase4/store.mjs';
import { Catalogue } from '../phase4/research.mjs';
import { seed,fixtureCampaign } from '../phase4/seed.mjs';
import { OwnerAuthorization,APP_NAME } from '../phase4b/authorization.mjs';
import { context } from '../phase4b/companion.mjs';
import { IntelligentCompanion } from './intelligence.mjs';
import { makePackets,memoryFor } from './memory.mjs';
import { pinnedPublisherGuide, scanRegistered } from './research.mjs';
import { startPhase4C } from './server.mjs';

const record=(intent,paragraphs,extra={})=>({intent,paragraphs,actions:[],research:'',
  change:{kind:'none',subject:'',value:''},...extra});
const social=text=>({kind:'social',text,evidence:[]});
const factual=(text,...evidence)=>({kind:'factual',text,evidence});
const goodReview=payload=>({paragraphs:JSON.parse(payload.input[0].content).map((row,index)=>({
  index,judgment:row.kind==='social'?'social':'supported',reason:'Test verifier checked the provided assertions.',
}))});
const adapter=()=>({
  kind:'mock',requests:[],author:()=>record('chat',[social('That sounds like a rough run. We can regroup whenever you’re ready.')]),
  reviewer:goodReview,session:async()=>({status:'connected',sharing:true,profileId:'fixture-stable-account'}),
  models:async()=>[{slug:'gpt-6.2-sol'}],
  async infer(input){
    this.requests.push(input);
    const output=(input.jsonSchema.name==='grounded_companion_reply'?this.author:this.reviewer)(input);
    return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify(output)};
  },
});
const approved=async(gate,id)=>{
  const {challenge}=await gate.status(id);
  await gate.attest(id,{app:APP_NAME,challenge,cap:90,personalPlan:true,creditsDisabled:true,savedAndReopened:true,highestBelow100:true,authorize:true});
};
const prepare=(path=':memory:')=>{
  const db=new GuideDB(path);seed(db,new Catalogue(db));
  const owner=db.register('Phase4C test operator','synthetic-phase4c-admin');
  return {db,owner,campaign:fixtureCampaign(db,owner.id,'post-v1')};
};
const getCharge=(db,id)=>db.observations(id).find(row=>row.subject==='charge').value;

test('the author writes original sourced prose and casual turns send no gameplay audit',async()=>{
  const {db,owner,campaign}=prepare();
  try{
    const mock=adapter(),gate=new OwnerAuthorization(db,mock);
    await approved(gate,owner.id);
    const guide=new IntelligentCompanion(db,gate);
    const casual=await guide.turn(owner.id,campaign.id,{message:'I’m frustrated'.replace('’',"'"),useModel:true});
    assert.equal(casual.communication[0].text,'That sounds like a rough run. We can regroup whenever you’re ready.');
    assert.ok(casual.manifest.casual);
    assert.ok(!casual.manifest.included.some(key=>key.startsWith('candidate:')));
    mock.author=()=>record('strategy',[social('I get why you want to be careful with your charge.'),
      factual('The desk is still the relevant checkpoint, and it is recorded as available.','post.sign:state','session:checkpoint')]);
    db.change(owner.id,campaign.id,{checkpoint:{objective:'post.sign'}});
    const answer=await guide.turn(owner.id,campaign.id,{message:'Can we talk about strategy before I touch the routing desk?',useModel:true});
    assert.equal(answer.communication.length,2);assert.equal(answer.validation.paragraphs[1].judgment,'supported');
    assert.equal(answer.checkpoint,'post.sign');
    const saved=db.get('SELECT request,response FROM phase4c_transcripts WHERE campaign=? ORDER BY id DESC LIMIT 1',campaign.id);
    assert.ok(JSON.parse(saved.response).communication[1].text.includes('relevant checkpoint'));
  }finally{db.close();}
});

test('structured citation and separate entailment validation prevent publication of invented prose',async()=>{
  const {db,owner,campaign}=prepare();
  try{
    const mock=adapter(),gate=new OwnerAuthorization(db,mock);
    await approved(gate,owner.id);
    const guide=new IntelligentCompanion(db,gate);
    mock.author=()=>record('strategy',[factual('It costs 900 charge.','post.sign:state')]);
    const wrongAmount=await guide.turn(owner.id,campaign.id,{message:'What does opening the desk cost?',useModel:true});
    assert.equal(wrongAmount.answerStatus,'unanswered');
    assert.doesNotMatch(wrongAmount.text,/900|unsupported_quantity/);
    assert.deepEqual(wrongAmount.communication,[]);
    assert.equal(mock.requests.length,2);
    mock.author=()=>record('strategy',[factual('The station keeps a secret teleport shortcut.','post.sign:state')]);
    mock.reviewer=()=>({paragraphs:[{index:0,judgment:'unsupported',reason:'The citation does not describe a teleport shortcut.'}]});
    const invented=await guide.turn(owner.id,campaign.id,{message:'Is there a shortcut?',useModel:true});
    assert.equal(invented.answerStatus,'unanswered');
    assert.match(invented.text,/couldn’t verify/);
    assert.deepEqual(invented.communication,[]);
    assert.equal(mock.requests.length,6);
    const transcripts=db.all('SELECT response FROM phase4c_transcripts');
    assert.equal(transcripts.length,2);
    assert.ok(transcripts.every(row=>!/900|teleport/.test(row.response)));
  }finally{db.close();}
});

test('an unaffordable proposed instruction cannot publish or reserve a checkpoint',async()=>{
  const {db,owner,campaign}=prepare();
  try{
    const mock=adapter(),gate=new OwnerAuthorization(db,mock);
    await approved(gate,owner.id);
    const guide=new IntelligentCompanion(db,gate);
    db.observe(owner.id,campaign.id,{key:'register',kind:'registration',subject:'post.sign',state:'KNOWN',value:true});
    db.observe(owner.id,campaign.id,{key:'short',kind:'inventory',subject:'charge',state:'KNOWN',value:1});
    mock.author=()=>record('plan',[social('I can help you check the current route.')],{actions:['post.signal']});
    const result=await guide.turn(owner.id,campaign.id,{message:'Give me the fastest calibration plan.',useModel:true});
    assert.equal(result.plan.actions.length,0);
    assert.equal(result.plan.valid,false);
    assert.ok(result.plan.blockers.some(item=>item.id==='post.signal'));
    assert.equal(result.confirmation,undefined);
    assert.equal(getCharge(db,campaign.id),1);
    mock.author=()=>record('strategy',[factual('Spend your charge and calibrate the signal.','post.signal:budget')]);
    mock.reviewer=payload=>{
      const review=JSON.parse(payload.input[1].content);
      assert.equal(review.applicable.find(item=>item.id==='post.signal')?.actionable,false);
      return {paragraphs:[{index:0,judgment:'action_outside_plan',reason:'The current charge does not cover calibration.'}]};
    };
    const blocked=await guide.turn(owner.id,campaign.id,{message:'Can I try calibration?',useModel:true});
    assert.equal(blocked.answerStatus,'unanswered');
    assert.deepEqual(blocked.communication,[]);
    assert.equal(blocked.confirmation,undefined);
    assert.equal(getCharge(db,campaign.id),1);
  }finally{db.close();}
});

test('an older correction is retrieved whole after 60 unrelated exchanges, restart and a mode change',async()=>{
  const scratch=await mkdtemp(join(tmpdir(),'ggc4c-memory-'));
  const path=join(scratch,'memory.sqlite');
  let {db,owner,campaign}=prepare(path);
  try{
    db.observe(owner.id,campaign.id,{key:'old-confirmed',kind:'inventory',subject:'charge',state:'KNOWN',value:5,
      note:'Corrected the station charge to five after checking the inventory screen.'});
    const correction=db.get("SELECT id,body FROM history WHERE campaign=? AND kind='correction'",campaign.id);
    assert.ok(correction);
    for(let turn=0;turn<60;turn++){
      db.history(campaign.id,'player','phase4c.message','Unrelated observation about the weather on turn '+turn+'.');
      db.history(campaign.id,'guide','phase4c.chat','Thanks for sharing.');
    }
    db.close();db=new GuideDB(path);
    db.change(owner.id,campaign.id,{mode:'interactive'});
    assert.equal(getCharge(db,campaign.id),5);
    const mock=adapter(),gate=new OwnerAuthorization(db,mock);
    await approved(gate,owner.id);
    mock.author=()=>record('reference',[social('I’ll use the corrected record.')]);
    const guide=new IntelligentCompanion(db,gate);
    const result=await guide.turn(owner.id,campaign.id,{message:'Do you remember the correction about my station charge?',useModel:true});
    assert.ok(result.manifest.required.includes('history:'+correction.id));
    assert.ok(mock.requests[0].input.some(row=>row.content.includes(correction.body)));
    const another=db.register('Separate test player','synthetic-phase4c-other',owner.id);
    const separate=fixtureCampaign(db,another.id,'post-v1');
    assert.ok(!memoryFor(db,separate.id,'station charge').some(row=>row.id===correction.id));
  }finally{db.close();await rm(scratch,{recursive:true,force:true});}
});

test('context partitions preserve mandatory rows and surface mandatory overflow',()=>{
  const {db,owner,campaign}=prepare();
  try{
    const ctx=context(db,owner.id,campaign.id,'How do I progress?',null,{expand:true});
    const packet=makePackets(ctx,'How do I progress?',[],{packetBytes:550,totalBytes:6000});
    assert.ok(packet.batches.length>1);
    assert.ok(packet.manifest.required.includes('required:post.sign'));
    assert.ok(packet.manifest.required.every(id=>packet.manifest.included.includes(id)));
    const long='A message with 山, 💡, a newline\nand a "quote". '.repeat(35).trim();
    const split=makePackets(ctx,long,[],{packetBytes:650,totalBytes:12000});
    const parts=split.batches.flat().filter(row=>row.key.startsWith('player-message:'));
    assert.ok(parts.length>1);
    assert.equal(parts.map(row=>row.value).join(''),long);
    assert.ok(parts.every(row=>split.manifest.required.includes(row.key)));
    assert.throws(()=>makePackets(ctx,'How do I progress?',[],{packetBytes:300,totalBytes:400}),{code:'required_context_overflow'});
  }finally{db.close();}
});

test('an unfamiliar registered JSON family is found without item IDs in application code',async()=>{
  const config={scope:{patch:'f'.repeat(40),difficulty:'Standard'},provider:{repo:'example/content',folder:'game/chapters',format:'json'}};
  const fake=async url=>url.pathname==='/robots.txt'?new Response('User-agent: *\nAllow: /\n'):
    url.hostname==='api.github.com'?Response.json([{name:'strange-station.json',type:'file'},{name:'other-place.json',type:'file'}]):
    new Response(JSON.stringify({section:'Strange Station',objectives:[{title:'Open access gate',family:'progression'},
      {title:'Find the cache',family:'collectible',route:'Take the south steps to the landing.'},{title:'Upgrade sidearm',family:'equipment'}]}),{headers:{'content-type':'text/plain'}});
  const output=await scanRegistered(config,'strange station',{fetcher:fake});
  assert.deepEqual(output.families,['progression','collectible','equipment']);
  assert.equal(output.candidates.length,3);
  assert.equal(output.exhaustive,false);
  const evidence=await pinnedPublisherGuide(config,'Strange Station',{fetcher:fake});
  assert.equal(evidence.authority,undefined);
  assert.equal(evidence.revision,config.scope.patch);
  assert.deepEqual(evidence.passages.find(row=>row.kind==='navigation').locator,
    {section:'Strange Station',line:'$.objectives[1].route',anchor:''});
});

test('prepared authored guidance is reused without a call and rejected after a scoped state change',async()=>{
  const scratch=await mkdtemp(join(tmpdir(),'ggc4c-queue-'));
  const mock=adapter();
  const app=await startPhase4C({directory:scratch,provider:mock,port:0});
  try{
    const {db,queue}=app;
    const owner=db.register('Official test operator','synthetic-phase4c-queue');
    const campaign=fixtureCampaign(db,owner.id,'post-v1');
    await approved(queue.gate,owner.id);
    mock.author=()=>record('strategy',[factual('The routing desk is currently available.','post.sign:state')]);
    queue.control(owner.id,{enabled:true});
    const ready=async message=>{
      const {id}=queue.submit(owner.id,campaign.id,{activity:'companion',message,useModel:true,background:true});
      for(let i=0;i<100;i++){
        const work=queue.read(owner.id,campaign.id,id);
        if(work.status==='DONE')return id;
        if(!['RUNNING','QUEUED'].includes(work.status))throw new Error(JSON.stringify(work.error));
        await delay(10);
      }
      throw Error('Preparation did not complete');
    };
    const first=await ready('How should I approach the routing desk?');
    assert.equal(mock.requests.length,2);
    assert.equal((await queue.adoptCompanion(owner.id,campaign.id,first)).cache,'hit');
    assert.equal(mock.requests.length,2);
    const second=await ready('What about that routing desk again?');
    db.change(owner.id,campaign.id,{mode:'audit'});
    await assert.rejects(queue.adoptCompanion(owner.id,campaign.id,second),{code:'stale_cache'});
    assert.equal(getCharge(db,campaign.id),3);
  }finally{await app.close();await rm(scratch,{recursive:true,force:true});}
});

test('foreground preemption stays with its own player and retains the current owner approval',async()=>{
  const scratch=await mkdtemp(join(tmpdir(),'ggc4c-preempt-'));
  const mock=adapter();
  const infer=mock.infer.bind(mock);
  let dispatch;
  const started=new Promise(resolve=>{dispatch=resolve;});
  let cancelled=false;
  mock.infer=(input)=>{
    if(cancelled)return infer(input);
    cancelled=true;dispatch();
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(Object.assign(Error('SDK wrapped local cancellation'),{code:'request_cancelled'}));
      if(input.signal.aborted)abort(); else input.signal.addEventListener('abort',abort,{once:true});
    });
  };
  const app=await startPhase4C({directory:scratch,provider:mock,port:0});
  try{
    const {db,queue}=app;
    const owner=db.register('Foreground test operator','synthetic-phase4c-foreground');
    const guest=db.register('Other test player','synthetic-phase4c-other-player',owner.id);
    const campaign=fixtureCampaign(db,owner.id,'post-v1');
    await approved(queue.gate,owner.id);
    queue.control(owner.id,{enabled:true});
    const work=queue.submit(owner.id,campaign.id,{activity:'companion',message:'Prepare a route for the desk.',useModel:true,background:true,
      receipt:{batch:'test-preemption',scenario:'dispatched-background'}});
    await started;
    assert.equal(queue.read(owner.id,campaign.id,work.id).transport_calls,1);
    await queue.preemptBackground(guest.id);
    assert.equal(queue.read(owner.id,campaign.id,work.id).status,'RUNNING');
    assert.equal(queue.running.controller.signal.aborted,false);
    await queue.preemptBackground(owner.id);
    mock.author=()=>record('strategy',[factual('The routing desk is currently available.','post.sign:state')]);
    const response=await queue.workflow.turn(owner.id,campaign.id,{message:'What is known about the routing desk right now?',useModel:true});
    assert.equal(response.transport,'mock');
    assert.equal(queue.read(owner.id,campaign.id,work.id).status,'CANCELLED');
    assert.equal(queue.read(owner.id,campaign.id,work.id).result,null);
    const saved=db.get('SELECT data FROM companion_call_receipts WHERE profile=? AND batch=?',owner.id,'test-preemption');
    const receipt=JSON.parse(saved.data);
    assert.equal(receipt.scenario,'dispatched-background');
    assert.equal(receipt.dispatched,true);
    assert.equal(receipt.status,'cancelled');
    assert.equal(receipt.publication,'cancelled');
    assert.ok(Number.isFinite(receipt.authorizationMs)&&Number.isFinite(receipt.inferenceMs));
    assert.equal((await queue.gate.status(owner.id)).state,'owner_attested');
    assert.equal(getCharge(db,campaign.id),3);
  }finally{await app.close();await rm(scratch,{recursive:true,force:true});}
});
