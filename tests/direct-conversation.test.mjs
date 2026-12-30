import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity, fixtureObjective, installFixtureGuide } from '../app/example-guide.mjs';
import { randomUUID } from 'node:crypto';
import { companionInstructions, setupInstructions, turnProgress } from '../app/conversation.mjs';

const actor={name:'Direct conversation fixture',passphrase:'fixture-passphrase-only'};

async function setup(t,reply,options={}){
  const directory=await mkdtemp(join(tmpdir(),'ggc-direct-'));
  const provider=demoProvider(), calls=[];
  const infer=async request=>{
    calls.push(request);
    return {model:'gpt-6.2-sol',effort:request.effort??'high',text:await reply(request,calls.length),
      searchSources:[{url:'https://www.example-wiki.org/chests',title:'Chest list'},{url:'https://guides.example.com/emberfall',title:'Emberfall guide'}]};
  };
  provider.infer=infer;
  const forProfile=provider.forProfile;
  provider.forProfile=id=>{const account=forProfile(id);account.infer=infer;return account;};
  const app=await startApp({port:0,directory,provider,...options});
  t.after(async()=>{await app.close();await rm(directory,{recursive:true,force:true});});
  const profile=app.db.register(actor.name,actor.passphrase);
  const api=await demoClient(app,actor);
  const {id:campaign}=await api('guide.create',{name:'Direct chat adventure',region:'Lantern Harbor',character:'Wren',identity:fixtureIdentity});
  const ask=async (message,extra={})=>{
    const offered=await api('player.turn',{campaign,message,useModel:true,...extra});
    return offered.approval?api('player.approve',{id:offered.approval.id,approve:true,cap:90,creditsDisabled:true}):offered;
  };
  return {app,api,ask,calls,campaign,profile,provider};
}

test('an ordinary question reaches GPT with web search, free prose and the adventure state, and returns Markdown with sources',async t=>{
  const {ask,calls}=await setup(t,()=>'## Copper Bay chests\n\n- [ ] **Chest 1** by the tower\n\nThere are **28** in total.');
  const reply=await ask('how many chests are in copper bay as wren in emberfall');
  assert.equal(calls.length,1);
  const request=calls[0];
  assert.equal(request.webSearch,true);
  assert.equal(request.jsonSchema,null);
  assert.equal(request.instructions,setupInstructions);
  assert.match(setupInstructions,/write no "- \[ \]" or "- \[x\]" line in it/u);
  assert.match(setupInstructions,/Never add a list to a step that names again/u);
  assert.equal(request.input.at(-2).role,'developer');
  assert.match(request.input.at(-2).content,/Direct chat adventure/u);
  assert.deepEqual(request.input.at(-1),{role:'user',content:'how many chests are in copper bay as wren in emberfall'});
  assert.equal(reply.communication[0].format,'markdown');
  assert.match(reply.communication[0].text,/28/u);
  assert.deepEqual(reply.communication[0].citations.map(row=>row.label),['example-wiki.org','guides.example.com']);
  assert.equal(reply.model,'gpt-6.2-sol');
});

test('follow-ups carry the recent conversation and greetings are answered by GPT, not a canned line',async t=>{
  const {ask,calls}=await setup(t,(request,n)=>n===1?'Hey! Ready when you are.':'In the Caribbean there are 39.');
  const hello=await ask('hey');
  assert.equal(calls.length,1);
  assert.equal(hello.communication[0].text,'Hey! Ready when you are.');
  await ask('no, I meant the caribbean world');
  const second=calls[1].input;
  assert.deepEqual(second.map(row=>row.role),['user','assistant','developer','user']);
  assert.match(second[0].content,/hey/u);
  assert.match(second[1].content,/Ready when you are/u);
});

test('a follow-up receives the complete previous route explanation, including decisions near the end',async t=>{
  const tail='Take the copper pulley, then meet Ilan at the loading gate.';
  const reply=('The northern fork follows the canal past the dim lanterns. ').repeat(48)+tail;
  const {ask,calls}=await setup(t,(_request,n)=>n===1?reply:'The copper pulley.');
  await ask('where is the northern fork');
  await ask('and what item did you say i should take at the end');
  const prior=calls[1].input.find(row=>row.role==='assistant');
  assert.equal(prior.content,reply);
});

test('a build follow-up remembers the saved screenshot and its review status without resending pixels',async t=>{
  const {app,api,ask,calls,campaign}=await setup(t,()=> 'I need to see that specific detail clearly.');
  const content='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const file=await api('guide.attachment.upload',{campaign,name:'Equipment at the dock.png',content});
  await api('guide.attachment.process',{campaign,id:file.id,purpose:'build'});
  const prior=await api('player.turn',{campaign,message:'help with my build from this',useModel:false,attachment:file.id});
  assert.equal(prior.attachment.visualReviewed,false);
  await ask('ok but what shield was on that screen');
  assert.equal(calls.length,1);
  const input=calls[0].input;
  const context=input.find(row=>row.role==='developer').content;
  assert.match(context,/Equipment at the dock\.png/u);
  assert.match(context,/"visualReviewed":false/u);
  assert.ok(input.every(row=>typeof row.content==='string'&&!row.content.includes(content)&&!row.content.includes(file.id)));
  assert.equal(app.db.observations(campaign).length,0);
});

test('interactive route prose also appears in the guide without another model call or a progress write',async t=>{
  const {ask,api,app,calls,campaign}=await setup(t,(_request,n)=>n===1?
    '## Cross the Tide Gate\n\nUse the sloping path beside the tide gauge.\n\n<<<WALKTHROUGH>>>\n<<<JOURNAL>>>\nUNCHANGED':
    'The other dock has a separate entrance.\n<<<JOURNAL>>>\nUNCHANGED');
  await api('campaign.change',{campaign,mode:'interactive'});
  const reply=await ask('k where do i head now');
  const record=await api('guide.document',{campaign,id:reply.documentSection.id});
  assert.equal(record.content.kind,'interactive-prose');
  assert.equal(record.chapter,'Lantern Harbor');
  assert.match(record.content.markdown,/tide gauge/u);
  assert.doesNotMatch(record.content.markdown,/<<</u);
  assert.equal(record.content.citations.length,2);
  assert.equal(calls.length,1);
  await ask('and the other dock?');
  const snapshot=await api('guide.view',{campaign});
  assert.equal(snapshot.documents.length,1);
  assert.equal(snapshot.campaign.region,'Lantern Harbor');
  assert.deepEqual(app.db.observations(campaign),[]);
});

test('a build or audit the guide marks to keep goes to the guide pane in every guide type',async t=>{
  assert.match(companionInstructions,/<<<KEEP: part of the game>>>/u);
  for(const mode of ['audit','interactive','complete']){
    const {ask,api,campaign}=await setup(t,(_request,n)=>n===1?
      '## Build for the Saltworks boss\n\n| Slot | Pick |\n|---|---|\n| Weapon | Ember Blade +3 |\n\n<<<KEEP>>>\n<<<JOURNAL>>>\nUNCHANGED':
      'It hits harder at night.\n<<<JOURNAL>>>\nUNCHANGED');
    await api('campaign.change',{campaign,mode});
    const reply=await ask('wat build shud i run for the next boss, im kinda squishy');
    assert.ok(reply.documentSection,mode+': the build is kept in the guide pane');
    const record=await api('guide.document',{campaign,id:reply.documentSection.id});
    assert.match(record.content.markdown,/Ember Blade \+3/u,mode);
    assert.doesNotMatch(record.content.markdown+reply.communication[0].text,/<<</u,mode);
    assert.equal((await ask('does it matter if its night')).documentSection??null,null,mode+': a quick answer is not');
  }
});

test('every guide type keeps a marked walkthrough section in the guide pane, and quick answers stay in the chat',async t=>{
  for(const mode of ['complete','audit','interactive']){
    const {ask,api,calls,campaign}=await setup(t,(_request,n)=>n===1?
      '## Clear the Saltworks\n\nTake the rope lift past the brine vats, then loop back for the 2 missing **Salt Seals**.\n\n<<<WALKTHROUGH>>>\n<<<JOURNAL>>>\nUNCHANGED':
      'Yeah, the brine vats respawn after you rest.\n<<<JOURNAL>>>\nUNCHANGED');
    await api('campaign.change',{campaign,mode});
    const reply=await ask('ok im done with the harbor whats left for me to do');
    assert.ok(reply.documentSection,mode+': the written section is saved to the guide pane');
    const record=await api('guide.document',{campaign,id:reply.documentSection.id});
    assert.match(record.content.markdown,/Salt Seals/u,mode);
    assert.doesNotMatch(record.content.markdown,/<<</u,mode);
    const quick=await ask('do the vats come back?');
    assert.equal(quick.documentSection??null,null,mode+': a quick answer is not added to the guide pane');
    assert.match(quick.communication[0].text,/respawn/u,mode+': the quick answer is still answered in chat');
    assert.equal((await api('guide.view',{campaign})).documents.length,1,mode);
    assert.equal(calls.length,2,mode);
  }
});

test('each written section is its own page, named by the part of the game the guide says it covers',async t=>{
  const replies=[
    '## Before moving on: gear check\n\nEquip the **Tide Charm** on Wren.\n\n<<<KEEP: Lantern Harbor>>>\n<<<JOURNAL>>>\nUNCHANGED',
    '## 2.1 — The Rope Bridge\n\nCross the bridge and open the chest under it.\n\n<<<WALKTHROUGH:  Saltworks  >>>\n<<<JOURNAL>>>\nUNCHANGED',
    '## Before moving on: gear check\n\nSwap to the **Brine Ring** before the vats.\n\n<<<KEEP>>>\n<<<JOURNAL>>>\nUNCHANGED',
    'Yes, the chest respawns.\n<<<JOURNAL>>>\nUNCHANGED',
  ];
  const {ask,api,calls,campaign}=await setup(t,(_request,n)=>replies[n-1]);
  await api('campaign.change',{campaign,mode:'interactive'});
  const first=await ask('k what shud i wear b4 i leave');
  const second=await ask('ok next part');
  const third=await ask('yes and the gear for the next bit?');
  assert.deepEqual([first,second,third].map(reply=>Boolean(reply.documentSection)),[true,true,true]);
  assert.notEqual(third.documentSection.id,first.documentSection.id,'the same heading again is a new page, not a revision');
  const {documents}=await api('guide.view',{campaign});
  assert.deepEqual(documents.map(row=>[row.title,row.area,row.revision]),[
    ['Before moving on: gear check','Lantern Harbor',1],['2.1 — The Rope Bridge','Saltworks',1],['Before moving on: gear check',null,1]]);
  for(const reply of [first,second,third])assert.doesNotMatch(reply.communication[0].text,/<<<|>>>/u);
  const quick=await ask('does that chest come back');
  assert.match(quick.communication[0].text,/respawns/u);
  assert.equal((await api('guide.view',{campaign})).documents.length,3);
  const context=calls[3].input.find(row=>row.role==='developer'&&row.content.startsWith('Current adventure state')).content;
  const state=JSON.parse(context.split('\n\nAdventure journal')[0].replace(/^[^{]*/u,''));
  assert.deepEqual(state.guideAreasSoFar,['Lantern Harbor','Saltworks']);
});
test('the adventure journal is kept out of the reply, saved, fed back and only replaced when it changes',async t=>{
  const replies=[
    'Got it, sword upgraded.\n<<<JOURNAL>>>\n## Build and gear\n- Ember Blade upgraded to +3',
    'Sure, here is the next area.\n<<<JOURNAL>>>\nUNCHANGED',
    'Noted.',
  ];
  const {api,ask,calls,campaign}=await setup(t,(request,n)=>replies[n-1]);
  const first=await ask('I upgraded the Ember Blade to +3');
  assert.equal(first.communication[0].text,'Got it, sword upgraded.');
  assert.match(calls[0].input.at(-2).content,/empty: this is the start of the journal/u);
  await ask('what next');
  assert.match(calls[1].input.at(-2).content,/Ember Blade upgraded to \+3/u);
  assert.doesNotMatch(JSON.stringify(calls[1].input.slice(0,-2)),/<<<JOURNAL>>>/u);
  await ask('ok');
  assert.match(calls[2].input.at(-2).content,/Ember Blade upgraded to \+3/u);
  assert.match((await api('guide.journal',{campaign})).notes,/Ember Blade upgraded/u);
});

test('older messages beyond the recent window are found again when the player brings the topic back',async t=>{
  const {ask,calls}=await setup(t,(request,n)=>n===1?'Noted: the Ice Glide medal needs the frost crystal shard.':'Okay.');
  await ask('what does the Ice Glide medal need again? remind me later');
  for(let n=0;n<14;n++)await ask('filler question number '+n);
  assert.doesNotMatch(JSON.stringify(calls.at(-1).input.slice(0,-2)),/frost crystal shard/u);
  await ask('what did we say about the Ice Glide medal?');
  const state=calls.at(-1).input.at(-2).content;
  assert.match(state,/Earlier messages that may be relevant/u);
  assert.match(state,/frost crystal shard/u);
});

test('Balanced answers every turn at medium reasoning with no keyword routing, and Thorough uses high for every turn',async t=>{
  const {api,ask,calls}=await setup(t,()=>'Answer.');
  await ask('how many treasures in the coliseum');
  await ask('walk me through the next section of Copper Bay');
  await ask('what build should I use for the boss?');
  assert.deepEqual(calls.map(call=>call.effort),['medium','medium','medium']);
  assert.equal((await api('guide.answerSpeed')).speed,'balanced');
  assert.equal((await api('guide.answerSpeed',{speed:'thorough'})).speed,'thorough');
  await ask('ok keep going');
  await ask('how many treasures in the coliseum');
  assert.deepEqual(calls.slice(3).map(call=>call.effort),['high','high']);
});

test('a blank mod list is left out of the game record instead of being presented as "no mods"',async t=>{
  const {ask,calls,api}=await setup(t,()=>'Answer.');
  const {id:modded}=await api('guide.create',{name:'Modded run',region:'Sky Citadel',character:'Wren',
    identity:{...fixtureIdentity,title:'Emberfall Chronicles II',mods:['4K textures','Map markers']}});
  await ask('which mods do i have');
  assert.doesNotMatch(calls[0].input.at(-2).content,/"mods":\[\]/u);
  assert.doesNotMatch(calls[0].input.at(-2).content,/"mods"/u);
  await api('player.turn',{campaign:modded,message:'which mods do i have',useModel:true}).then(offered=>
    offered.approval?api('player.approve',{id:offered.approval.id,approve:true,cap:90,creditsDisabled:true}):offered);
  assert.match(calls[1].input.at(-2).content,/4K textures/u);
});

test('sources come from the links in the reply when the provider sends no source list, without tracking tags',async t=>{
  const {ask,provider,profile}=await setup(t,()=>'There are **29**. ([guides.example.net](https://guides.example.net/harbor/?utm_source=openai)) '+
    'Also see [the wiki](https://wiki.example.net/Lantern_Harbor) and ![Chest on the shelf](https://img.example.org/chest.jpg?utm_medium=x).');
  for(const account of [provider,provider.forProfile(profile.id)]){
    const infer=account.infer;
    account.infer=async request=>({...await infer(request),searchSources:[]});
  }
  const reply=await ask('how many treasures in the harbor');
  const {text,citations}=reply.communication[0];
  assert.doesNotMatch(text,/utm_/u);
  assert.match(text,/\]\(https:\/\/guides\.example\.net\/harbor\/\)/u);
  assert.deepEqual(citations.map(row=>row.url),['https://guides.example.net/harbor/','https://wiki.example.net/Lantern_Harbor']);
});

test('pictures a walkthrough names are shown from the guide page that has them, in the chat and the saved section',async t=>{
  const page='https://guides.example/emberfall/copper-bay';
  const html='<h2>Copper Bay</h2><p>Chest 3 hides behind the waterfall.</p><a href="/img/CopperBayChest3.jpg"><img src="/img/CopperBayChest3-300x169.jpg" alt=""></a>'+
    '<a href="/img/CopperBayChest4.jpg"><img src="/img/CopperBayChest4-300x169.jpg" alt=""></a>';
  const publicFetcher=async url=>String(url).endsWith('/robots.txt')?new Response('',{status:404,headers:{'content-type':'text/plain'}}):
    String(url)===page?new Response(html,{status:200,headers:{'content-type':'text/html'}}):new Response('',{status:404,headers:{'content-type':'text/html'}});
  const {ask}=await setup(t,()=>'## 1.3 — Copper Bay\n\n![Chest 3 behind the waterfall]('+page+')\n\n**Chest 03/28 — Ember shard**\n'+
    'Walk behind the waterfall. ([guides.example]('+page+'))\n- [ ] Collected\n\n<<<WALKTHROUGH>>>',{publicFetcher,publicHost:async host=>host.endsWith('.example')});
  const reply=await ask('ok wats next in copper bay');
  assert.match(reply.communication[0].text,/!\[Chest 3 behind the waterfall\]\(https:\/\/guides\.example\/img\/CopperBayChest3\.jpg\)/u);
  assert.match(reply.routeDocument.markdown,/CopperBayChest3\.jpg/u,'the saved guide section has the picture too');
});

test('checkboxes the player ticks in answers are kept for the adventure and the model is told what is done',async t=>{
  const {api,ask,calls,campaign}=await setup(t,()=>'**Chest 05/28 — Tide charm**\nUnder the pier.\n- [ ] Collected');
  await api('guide.tick',{campaign,context:'Chest 05/28 — Tide charm',label:'Collected',done:true});
  await api('guide.tick',{campaign,context:'Chest 06/28 — Rope ladder',label:'Collected',done:true});
  const {ticks}=await api('guide.tick',{campaign,context:'chest 06/28 —  Rope ladder ',label:'collected',done:false});
  assert.deepEqual(ticks.map(row=>[row.context,row.label]),[['Chest 05/28 — Tide charm','Collected']]);
  assert.deepEqual((await api('guide.ticks',{campaign})).ticks.map(row=>row.label),['Collected']);
  await assert.rejects(api('guide.tick',{campaign,context:'Chest 07/28',label:'',done:true}),/checkbox/u);
  await ask('ok wat do i still need round here');
  const context=calls[0].input.find(row=>row.role==='developer').content;
  assert.match(context,/ticked[\s\S]*Chest 05\/28 — Tide charm — Collected/u);
  assert.doesNotMatch(context,/Rope ladder/u,'an unticked box is not reported as done');
  const {id:other}=await api('guide.create',{name:'Second adventure',region:'Copper Bay',character:'Wren',identity:fixtureIdentity});
  assert.deepEqual((await api('guide.ticks',{campaign:other})).ticks,[]);
});

test('a checkbox with a whole paragraph beside it is kept like any other, and the model gets its opening words',async t=>{
  const {api,ask,calls,campaign}=await setup(t,()=>'Sure.');
  const label='Photograph the lighthouse mural. '+'Check the album page for the harbour before you move on. '.repeat(40)+'LASTWORDS';
  const context='The harbour '+'and its long title '.repeat(20).trim();
  assert.ok(label.length>1000&&context.length>300);
  assert.deepEqual((await api('guide.tick',{campaign,context,label,done:true})).ticks.map(row=>[row.context,row.label]),[[context,label]]);
  assert.deepEqual((await api('guide.ticks',{campaign})).ticks.map(row=>row.label),[label],'kept whole, so the page finds its box again');
  await ask('wat next');
  const told=calls[0].input.find(row=>row.role==='developer').content;
  assert.match(told,/Photograph the lighthouse mural/u);
  assert.doesNotMatch(told,/LASTWORDS/u);
  assert.deepEqual((await api('guide.tick',{campaign,context,label,done:false})).ticks,[]);
});

test('with nothing ticked the model is not told about ticks',async t=>{
  const {ask,calls}=await setup(t,()=>'Sure.');
  await ask('hey wheres the next chest');
  assert.doesNotMatch(calls[0].input.find(row=>row.role==='developer').content,/Checkboxes the player ticked/u);
});

test('the reply text is visible while it streams, without the journal block',async t=>{
  const workId=randomUUID();
  let seen;
  const {ask,profile}=await setup(t,async request=>{
    request.onDelta('**Copper Bay** has 28 chests.');
    request.onDelta('\n<<<JOURNAL>>>\n- secret notes');
    seen=turnProgress(profile.id,workId);
    return '**Copper Bay** has 28 chests.\n<<<JOURNAL>>>\n- secret notes';
  });
  await ask('how many chests in copper bay',{workId});
  assert.equal(seen.state,'writing');
  assert.equal(seen.text.trim(),'**Copper Bay** has 28 chests.');
  assert.equal(turnProgress('someone-else',workId).state,'unknown');
});

test('a page reloaded while an answer is written finds it, follows it and gets the finished answer',async t=>{
  const workId=randomUUID();
  let during,release;
  const gate=new Promise(resolve=>{release=resolve;});
  const {ask,api,campaign,profile}=await setup(t,async request=>{
    request.onDelta('## The Rope Bridge\n\nCross it');
    during=(await api('guide.work',{campaign})).turn;
    await gate;
    return '## The Rope Bridge\n\nCross it and open the chest.\n\n<<<WALKTHROUGH: Saltworks>>>\n<<<JOURNAL>>>\nUNCHANGED';
  });
  await api('campaign.change',{campaign,mode:'interactive'});
  const asked=ask('k whats next after the vats',{workId});
  for(let tries=0;!during&&tries<200;tries++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(during.id,workId);
  assert.equal(during.message,'k whats next after the vats');
  assert.equal(during.state,'writing');
  assert.match(during.text,/Cross it/u);
  const other=await api('guide.create',{name:'Second run',region:'Glass Docks',identity:fixtureIdentity});
  assert.equal((await api('guide.work',{campaign:other.id})).turn,null,'only the adventure it belongs to');
  release();
  const reply=await asked;
  assert.equal((await api('guide.work',{campaign})).turn,null,'a finished answer is no longer in progress');
  const done=turnProgress(profile.id,workId);
  assert.equal(done.state,'done');
  assert.equal(done.result.communication[0].text,reply.communication[0].text);
  assert.equal(done.result.documentSection.id,reply.documentSection.id,'the new page opens for the reloaded page too');
  assert.equal(turnProgress('someone-else',workId).state,'unknown');
});

test('a leftover error from the previous request no longer blocks the next one',async t=>{
  const {ask,calls,provider,profile}=await setup(t,()=>'First answer.');
  await ask('where is the first chest');
  for(const account of [provider,provider.forProfile(profile.id)]){
    const session=account.session.bind(account);
    account.session=async()=>({...await session(),error:{code:'unexpected_provider_failure',status:500}});
  }
  const next=await ask('and the second one?');
  assert.equal(next.communication?.[0]?.text,'First answer.',JSON.stringify(next));
  assert.equal(calls.length,2);
});

test('discussion uses the selected guide chapter without editing it or publishing a different route',async t=>{
  const {app,api,ask,calls,campaign}=await setup(t,()=> 'Try the stone doorway.\n<<<WALKTHROUGH>>>\n<<<CONTINUE>>>');
  const reader={entry:null,discoveries:null,route:[{heading:'After the ferry',markdown:'Meet the boatman by the stone doorway.',references:[]}],revision:'chapter-revision'};
  const key='phase4c.whole-guide.'+campaign;
  const record={state:'paused',goal:'Follow the original route',sections:[{id:'harbor',title:'Harbor approach',group:'Opening',reader}]};
  app.db.set(key,record);
  await api('campaign.change',{campaign,mode:'interactive'});
  const output=await ask('where did u mean by the boat', {chapterReference:{chapter:'harbor',anchor:'route-0'}});
  const context=calls[0].input.find(row=>row.role==='developer').content;
  assert.match(context,/Harbor approach/u);
  assert.match(context,/Meet the boatman by the stone doorway/u);
  assert.equal(output.continueReady,undefined);
  assert.equal(output.documentSection,undefined);
  assert.deepEqual(app.db.setting(key),record);
  assert.equal(app.db.observations(campaign).length,0);
});
