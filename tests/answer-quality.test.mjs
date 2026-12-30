import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { GuideDB } from '../base/store.mjs';
import { Catalogue } from '../base/research.mjs';
import { fixtureCampaign, seed } from '../base/seed.mjs';
import { APP_NAME, OwnerAuthorization } from '../page/authorization.mjs';
import { counterfactualFixture, experienceLedger, experiencePrompts as prompts, mutationFixture, revisedExperienceLedger } from '../app/example-questions.mjs';
import { IntelligentCompanion } from '../app/intelligence.mjs';
import { fixtureStudy } from '../app/example-study.mjs';

const readReceipt=name=>JSON.parse(readFileSync(new URL('../verification/'+name,import.meta.url)));
const publicStudy=fixtureStudy;
const factual=(text,...evidence)=>({kind:'factual',text,evidence});
const social=text=>({kind:'social',text,evidence:[]});
const condition=(text,...evidence)=>({...factual(text,...evidence),kind:'hypothetical'});
const key='saltmarsh-keep';
const clear=key+'.clear';
const knight=key+'.bonus.knight';
const saved='saved-workshop';

function replayDefinitions(db,owner,catalogue){
  const game=db.addGame(publicStudy.installation);
  const names=publicStudy.scope.promoted;
  for(const [index,id] of [key+'.opening-ally',clear,knight,key+'.next-map'].entries()){
    const {title,facts,quantities,conditions}=publicStudy.walkthrough.scopeNotes[index];
    const category=names.find(row=>row.id===id).category;
    const source=publicStudy.receipts.at(-1);
    catalogue.install(game.id,{id,title,region:publicStudy.section,priority:id===clear?'mandatory':'optional',category,
      access:{location:publicStudy.section,route:publicStudy.walkthrough.actions[0].access.route},steps:['Use the reviewed scope notes.'],
      criteria:[{stage:'completed',goal:'Confirm this objective in game.'}],guideFacts:facts,quantities,conditionFacts:conditions,
      sourceRef:{url:source.url}}, {url:source.url,digest:source.digest});
  }
  catalogue.revise(game.id);
  const publicCampaign=db.addCampaign(owner,{game:game.id,name:'Phase 4C public-source study',character:'Wren',slot:'Research fixture',region:publicStudy.section});
  const kh=db.addGame({title:'Emberfall Chronicles',release:'Saved-stock replay',platform:'Steam',edition:'Historical acceptance fixture',
    patch:'Steam build 1001',difficulty:'Not linked to capture',dlc:[],mods:[]});
  catalogue.install(kh.id,{id:saved,title:'Workshop saved-stock comparison',region:'Workshop',category:'equipment',priority:'mandatory',
    access:{location:'Workshop',route:'Historical saved-stock replay only'},steps:['Apply cumulative affordability.'],
    criteria:[{stage:'completed',goal:'Reconcile individually affordable and cumulative recipes.'}],
    guideFacts:['Checking each recipe on its own and crafting a sequence use different stock assumptions.',
      'In this replay, individually affordable recipes outnumbered the recipes accepted as a sequence.'],
  },{fixture:true,source:'invented saved-stock fixture'});
  catalogue.revise(kh.id);
  const khCampaign=db.addCampaign(owner,{game:kh.id,name:'Saved Workshop replay',character:'Wren',slot:'Sanitized fixture',region:'Workshop'});
  return {publicCampaign,khCampaign};
}

const correctReview=paragraphs=>paragraphs.map((p,index)=>({index,judgment:p.kind==='social'?'social':'supported',reason:'Preverified fixture paragraph.'}));

test('representative companion answers publish through normal validation and retain the player checkpoint',async()=>{
  const db=new GuideDB(':memory:');
  try{
    const catalogue=new Catalogue(db);
    seed(db,catalogue);
    const owner=db.register('Companion experience tester','synthetic-experience-test');
    const practice=fixtureCampaign(db,owner.id,'post-v1','Phase 4C companion experience acceptance');
    const {publicCampaign,khCampaign}=replayDefinitions(db,owner.id,catalogue);
    const counterfactual=counterfactualFixture(db,catalogue,owner.id,publicCampaign);
    db.change(owner.id,practice.id,{checkpoint:{objective:'post.signal'},preferences:{policy:'exhaustive'}});
    const earlier=db.get("SELECT id FROM history WHERE campaign=? AND kind='scope' ORDER BY id DESC LIMIT 1",practice.id);
    for(let n=0;n<60;n++)db.history(practice.id,'player','phase4c.message','Unrelated weather observation '+n+'.');
    db.change(owner.id,practice.id,{mode:'interactive'});
    db.observe(owner.id,practice.id,{key:'registered',kind:'registration',subject:'post.sign',state:'KNOWN',value:true});
    db.observe(owner.id,practice.id,{key:'short-charge',kind:'inventory',subject:'charge',state:'KNOWN',value:1});
    const study=[factual('If the fight is going badly, I’d hold. On Challenging, holding through the time limit and defeating the enemy leader are both paths to victory.',clear+':fact:0'),
      factual('If you hold, you can win, but you give up the early-finish bonus. {{r:'+clear+':condition:0}}.',clear+':fact:3',clear+':condition:0'),
      factual('{{q:'+clear+':quantity:2}}. That part stays the same whichever path you choose.',clear+':quantity:2',clear+':fact:4'),
      factual('If you want the optional ally, the choice does matter. {{r:'+knight+':condition:0}}.',knight+':condition:0')];
    const routeId='post.sign:route';
    const requirement='post.signal:requirement:0';
    const budget='post.signal:budget';
    const cases=[
      {id:'counterfactual',message:prompts.counterfactual,campaign:publicCampaign,intent:'strategy',expect:/give up.*bonus.*Sir Corwin/s,
        paragraphs:[study[1],study[3]]},
      {id:'counterfactual-fixture',message:'In this practice scenario, can I earn Sir Corwin by holding?',campaign:counterfactual.campaign,
        intent:'strategy',expect:/Sir Corwin joins.*holds until time expires and leaves the enemy leader alive/i,
        paragraphs:[factual('In this practice scenario the reward follows the hold route. {{r:'+knight+':condition:0}}.',knight+':condition:0')]},
      {id:'older-preference',message:prompts['older-preference'],intent:'reference',expect:/optional content/,
        paragraphs:[factual('You asked for the completionist run. We’re accounting for the optional content alongside the main route.','session:preference')]},
      {id:'routing',message:prompts.routing,intent:'explain',expect:/registration.*calibration/,
        firstDraft:[factual('The routing desk unlocks everything you need for calibration.',requirement)],
        paragraphs:[factual('The routing desk handles registration, which is a prerequisite for calibration. Stamping the route log clears the desk part of the job.','post.sign:step:0',requirement)]},
      {id:'siege',message:prompts.siege,campaign:publicCampaign,intent:'strategy',expect:/40%.*Sir Corwin/s,paragraphs:study},
      {id:'strategy',message:prompts.strategy,intent:'strategy',expect:/would wait/,
        paragraphs:[factual('I would wait. Your charge is short of what the bench needs, and opening the desk has already cleared the registration requirement.',budget,requirement),
          condition('If a discount brings the price within your balance, calibration is worth revisiting.',budget,'post.signal:quantity:0')]},
      {id:'resume',message:prompts.resume,intent:'resume',expect:/left off at the signal/,
        paragraphs:[factual('We left off at the signal bench. The desk is registered, and calibration is still the current objective.','session:checkpoint',requirement)]},
      {id:'equipment',message:'Would you put the iron guard or the wind charm on for this run?',intent:'equipment',expect:/protection.*mobility/,
        paragraphs:[factual('For protection, I’d equip the iron guard. The wind charm is the better choice when mobility matters more.','equipment-trial:fact:0')]},
      {id:'route',message:'I’m still at the Dock. How do I get to the routing desk?',intent:'reference',expect:/blue walkway.*Depot desk/,
        paragraphs:[factual('From the Dock, take the blue walkway to the Depot desk. That’s where you stamp the route log.',routeId,'post.sign:step:0')]},
      {id:'hypothetical',message:'Would more charge make it worth getting back to calibration?',intent:'strategy',expect:/If the charge.*still/,
        paragraphs:[condition('If the charge covers the bench cost, calibration makes sense. The routing desk registration and clear weather still matter.',
          'post.signal:quantity:0',requirement,'post.signal:requirement:1')]},
      {id:'vent',message:'I’m so frustrated right now.',intent:'chat',expect:/frustrating/,paragraphs:[social('That sounds frustrating. We can take a breath and pick it up whenever you’re ready.')]},
      {id:'follow-up',message:'So can I dispatch right after that?',intent:'explain',expect:/calibration.*confirmed/,
        paragraphs:[factual('Dispatch still depends on calibration being confirmed. Make sure the calibration result is recorded before counting a route card as ready.',
          'post.dispatch:requirement:0')]},
      {id:'long',message:'Can you give me a detailed Saltmarsh Keep decision guide on Challenging, from the opening to the next map?',
        campaign:publicCampaign,intent:'strategy',expect:/The Ashen Isle/,
        paragraphs:[...study,
          factual('At the opening, Bram is the loyal Horseman and Wren can recruit Horsemen here. Keep this opening ally separate in your planning from the loyal Knight reward. Getting the opening ally does not establish that you earned the optional reward tied to the other victory path.',key+'.opening-ally:fact:0',key+'.opening-ally:fact:1',knight+':fact:0'),
          factual('When deciding how hard to push, protect Wren, Odo and Dame Ilsa. Losing any of them ends the attempt. If the fight is going badly, holding is still a valid way to clear the map, and that can be worth more to your run than gambling on the optional reward.',clear+':fact:0',clear+':fact:1',knight+':fact:1'),
          factual('After the victory, the campaign goes to The Ashen Isle. That transition belongs to either victory path, so decide between them based on the battle you are actually looking at and whether the conditional gold and ally are worth pursuing.',
            key+'.next-map:fact:0',clear+':fact:0',clear+':fact:3',knight+':fact:0')]},
      {id:'historical-workshop',message:'If some recipes are affordable in the Workshop, can I make them all with the same stock?',
        campaign:khCampaign,intent:'equipment',expect:/price each one separately.*next recipe/,
        paragraphs:[factual('Check the recipes as a sequence. The saved-stock replay showed more recipes you could afford if you price each one separately. Crafting changes what’s left for the next recipe.',
          saved+':fact:0',saved+':fact:1')]},
      {id:'useful-partial',message:'What does the desk do, and is there a shortcut through a hidden tunnel?',intent:'explain',expect:/registration/,
        status:'partial',reject:[1],paragraphs:[factual('The routing desk handles registration for calibration.',requirement),
          factual('There is a shortcut through a hidden tunnel.',requirement)]},
      {id:'split-caveat',message:'Can I calibrate now and where does the desk fit?',intent:'strategy',expect:/registration/,
        status:'partial',paragraphs:[factual('Go ahead and calibrate now.',budget),
          factual('That advice applies only once you have enough charge. Take the hidden tunnel to pick up more.',budget),
          factual('The routing desk handles registration for calibration.',requirement)]},
      {id:'unsupported-only',message:'Is there a secret teleport shortcut?',intent:'reference',expect:/couldn’t verify/,
        status:'unanswered',reject:[0],paragraphs:[factual('There is a teleport shortcut.',requirement)]},
    ];
    catalogue.install(practice.game,{id:'equipment-trial',title:'Iron guard and wind charm test comparison',region:practice.region,
      category:'equipment',priority:'optional',access:{location:'Practice depot',route:'Fixture comparison'},
      steps:['Compare gear.'],criteria:[{stage:'completed',goal:'Check each role.'}],
      guideFacts:['In this equipment fixture, the iron guard improves protection and the wind charm improves mobility.']},{fixture:true});
    catalogue.revise(practice.game);
    const calls=[];
    let current, attempts;
    const adapter={kind:'mock',session:async()=>({status:'connected',sharing:true,profileId:'experience-fixture-account'}),
      models:async()=>[{slug:'gpt-6.2-sol'}],async infer(input){
        const name=input.jsonSchema.name;
        calls.push(name);
        if(name==='grounded_companion_reply'){
          attempts++;
          if(current.id==='older-preference')assert.ok(input.input.some(part=>part.content.includes('history:'+earlier.id)));
          if(current.firstDraft&&attempts===2)assert.match(input.input.at(-1).content,/clear-weather prerequisite/);
          return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify({intent:current.intent,
            paragraphs:attempts===1&&current.firstDraft?current.firstDraft:current.paragraphs,
            actions:[],change:{kind:'none',subject:'',value:''},research:''})};
        }
        const paragraphs=JSON.parse(input.input[0].content);
        const judgments=correctReview(paragraphs);
        if(current.id==='split-caveat'){
          if(input.instructions.includes('Do not borrow a qualifying condition'))judgments[0]={index:0,judgment:'condition_missing',
            reason:'The standalone advice omits the required charge.'};
          judgments[1]={index:1,judgment:'unsupported',reason:'The supplied evidence does not establish the tunnel. https://example.invalid/private-evidence'};
        }
        if(current.firstDraft&&attempts===1)judgments[0]={index:0,judgment:'condition_missing',
          reason:'Registration is only part of preparation. Do not imply it replaces the clear-weather prerequisite.'};
        for(const index of current.reject??[])judgments[index]={index,judgment:'unsupported',reason:'The cited prerequisite gives no evidence for that shortcut.'};
        return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify({paragraphs:judgments})};
      }};
    const batch=randomUUID();
    const diagnosticCampaigns=new Set([practice.id,publicCampaign.id,counterfactual.campaign.id]);
    const gate=new OwnerAuthorization(db,adapter), guide=new IntelligentCompanion(db,gate,null,
      {captureDiagnostics:(campaign,id)=>id===batch&&diagnosticCampaigns.has(campaign)});
    const approve=async()=>gate.attest(owner.id,{app:APP_NAME,challenge:(await gate.status(owner.id)).challenge,
      cap:90,personalPlan:true,creditsDisabled:true,savedAndReopened:true,highestBelow100:true,authorize:true});
    const observations=[];
    for(const [index,item] of cases.entries()){
      if(index%7===0)await approve();
      current=item;
      attempts=0;
      const start=calls.length;
      const answer=await guide.turn(owner.id,(item.campaign??practice).id,{message:item.message,useModel:true,
        receipt:{batch,captureRejected:true,allowRepair:Boolean(item.firstDraft)}});
      const paragraphs=answer.communication.map(p=>p.text);
      const visible=[answer.text,...paragraphs,answer.question].filter(Boolean).join('\n\n');
      assert.equal(answer.answerStatus,item.status??'full',item.id+' did not have the expected publication status: '+visible);
      assert.match(visible,item.expect,item.id);
      assert.doesNotMatch(visible,/action_outside_plan|unverified_paragraph|hidden tunnel|teleport shortcut/);
      assert.ok(!answer.plan&&!answer.confirmation,item.id);
      if(item.id==='vent')assert.ok(answer.manifest.casual&&!answer.manifest.included.some(id=>id.startsWith('candidate:')));
      if(item.reject)assert.match(answer.diagnostics[0].reason,/no evidence/);
      if(item.id==='split-caveat'){
        assert.deepEqual(paragraphs,['The routing desk handles registration for calibration.']);
        assert.deepEqual(answer.diagnostics.map(record=>record.judgment),['condition_missing','unsupported']);
        assert.match(answer.diagnostics[1].reason,/\[redacted\]/);
        assert.doesNotMatch(answer.diagnostics[1].reason,/example\.invalid/);
      }
      if(item.id==='counterfactual-fixture'){
        assert.notEqual(counterfactual.conditions.source,counterfactual.conditions.fixture);
        assert.equal(answer.communication[0].citations[0].label,'Practice source');
        assert.equal(answer.communication[0].citations[0].url,null);
      }
      if(item.firstDraft){
        assert.match(answer.diagnostics[0].reason,/clear-weather prerequisite/);
        assert.doesNotMatch(visible,/unlocks everything/);
        assert.equal(calls.length-start,4);
      }
      if(item.id==='long'){
        assert.ok(paragraphs.length>6);
        assert.ok(visible.split(/\s+/u).length>180);
      }
      observations.push({id:item.id,player:item.message,guide:visible,status:answer.answerStatus,
        calls:calls.length-start,elapsedMs:answer.elapsedMs,validation:answer.validation,diagnostics:answer.diagnostics??[]});
    }
    const actual=db.campaign(owner.id,practice.id);
    assert.equal(actual.checkpoint.objective,'post.signal');
    assert.equal(actual.preferences.policy,'exhaustive');
    assert.equal(db.observations(practice.id).find(row=>row.kind==='inventory'&&row.subject==='charge').value,1);
    const known=observations.filter(row=>!['useful-partial','split-caveat','unsupported-only'].includes(row.id));
    const totals={playerTurns:observations.length,knownAnswerable:known.length,knownPublished:known.filter(row=>row.status==='full').length,
      useful:observations.filter(row=>row.status!=='unanswered').length,falseRefusals:known.filter(row=>row.status!=='full').length,
      partial:observations.filter(row=>row.status==='partial').length,unanswered:observations.filter(row=>row.status==='unanswered').length,
    };
    assert.equal(totals.knownPublished,totals.knownAnswerable);
    if(process.env.GGC_EXPERIENCE_RECEIPT)writeFileSync(process.env.GGC_EXPERIENCE_RECEIPT,
      JSON.stringify({transport:'mock (scripted author and reviewer)',totals,observations},null,2)+'\n');
  }finally{db.close();}
});

test('live experience ledger puts the counterfactual and older preference first and reserves two complete repairs',()=>{
  const rows=experienceLedger.scenarios;
  assert.deepEqual(rows.slice(0,2).map(r=>r.id),['counterfactual','older-preference']);
  assert.deepEqual(rows.filter(r=>r.repairReserve>0).map(r=>[r.id,r.repairReserve]),[['routing',2],['siege',2]]);
  assert.equal(rows.reduce((sum,r)=>sum+r.author+r.review+r.repairReserve,0),experienceLedger.maximumLease);
});

test('assignment 02 remeasures blindly and keeps four baseline answers plus complete repair reserves',()=>{
  const {scenarios,maximumLease,optional}=revisedExperienceLedger;
  assert.deepEqual(scenarios.map(row=>row.id),['mutation','counterfactual','older-preference','routing','siege']);
  assert.deepEqual(optional,['strategy','resume']);
  assert.equal(scenarios.reduce((sum,row)=>sum+(row.author??0)+row.review+(row.repairReserve??0),0),maximumLease);
  const groups=[0,1,2,3].map(index=>mutationFixture(index,{revised:true}));
  const types=groups.flatMap(g=>g.cases);
  assert.equal(types.filter(type=>type==='unaffordable').length,4);
  assert.equal(types.filter(type=>type==='control').length,4);
  assert.ok(groups.every(group=>JSON.parse(group.input[0].content).every(row=>!Object.hasOwn(row,'expected'))));
});
