import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoClient, demoDiscovery, demoIdentity, demoProvider } from './preview.mjs';
import { startPhase4C } from './server.mjs';
import { followResearchLeads } from './library-research.mjs';

async function environment(run,{singleSource=false}={}){
  const directory=await mkdtemp(join(tmpdir(),'ggc4c-guide-'));
  const provider=demoProvider(), trace=[];
  const guideDiscovery=async (...args)=>{
    const result=await demoDiscovery(...args);
    if(singleSource)result.documents.splice(1);
    return result;
  };
  const app=await startPhase4C({port:0,directory,provider,guideDiscovery});
  const owner=app.db.register('Lab owner','synthetic-owner-pass');
  const player=app.db.register('Lab player','synthetic-player-pass',owner.id);
  const account=provider.forProfile(player.id);
  const infer=account.infer.bind(account);
  account.infer=async request=>{
    trace.push({contract:request.jsonSchema.name,origin:[...new Set(JSON.parse(request.input[0].content).evidence?.map(row=>row.origin))]});
    return infer(request);
  };
  const api=await demoClient(app,{name:player.name,passphrase:'synthetic-player-pass'});
  const other=await demoClient(app,{name:owner.name,passphrase:'synthetic-owner-pass'});
  try{await run({app,api,other,account,trace});}
  finally{await app.close();await rm(directory,{recursive:true,force:true});}
}
const add=(api,region='Depot Dispatch')=>api('guide.create',{identity:demoIdentity,region,name:'Test route'});

test('a normal player finds leads and resumes guide draft and independent review through their own approval',async()=>{
  await environment(async({api,other,account,trace})=>{
    const {id:campaign}=await add(api);
    const section='Depot Dispatch';
    const leads=await api('player.generate',{campaign,section,useModel:false});
    assert.equal(leads.state,'sources-ready');
    assert.equal(account.calls,0);
    assert.equal((await api('guide.view',{campaign})).rows.length,0);
    const request=await api('player.generate',{campaign,section,useModel:true});
    assert.equal(request.approval.operation,'Research and write this guide section');
    assert.equal(account.calls,0);
    const result=await api('player.approve',{id:request.approval.id});
    assert.equal(result.state,'ready');
    assert.equal(result.published.length,2);
    assert.deepEqual(trace,[
      {contract:'guide_section_draft',origin:['guide-fixture-0.invalid']},
      {contract:'guide_section_review',origin:['guide-fixture-0.invalid','guide-fixture-1.invalid']},
    ]);
    const repeat=await api('player.generate',{campaign,section,useModel:true});
    assert.deepEqual(repeat.published,result.published);
    assert.equal(account.calls,2);
    await other('guide.view',{campaign},404);
    const another=await add(other);
    const first=await api('guide.view',{campaign});
    assert.equal(first.rows[1].status.state,'UNKNOWN');
    await api('guide.check',{campaign,key:randomUUID(),objective:first.rows[0].id,stage:'completed',done:true,expected:null});
    await api('campaign.change',{campaign,mode:'audit'});
    const updated=await api('guide.view',{campaign});
    const independent=await other('guide.view',{campaign:another.id});
    assert.equal(updated.rows[0].status.state,'COMPLETE');
    assert.equal(updated.rows[1].status.state,'ELIGIBLE');
    assert.equal(updated.rows[0].sourceRefs.route.length,2);
    assert.equal(independent.rows[0].status.state,'ELIGIBLE');
    const terrace=await api('player.generate',{campaign,section:'Beacon Terrace',useModel:true});
    const before=await api('guide.view',{campaign});
    const [landing,beacon]=terrace.published;
    await api('guide.check',{campaign,key:randomUUID(),objective:landing,stage:'completed',done:true,expected:null});
    const check=await api('guide.view',{campaign});
    assert.equal(before.rows.find(row=>row.id===beacon).status.state,'UNKNOWN');
    assert.match(check.rows.find(row=>row.id===beacon).budgetReason,/resource|cost/i);
    await api('guide.focus',{campaign,objective:beacon},409);
    assert.equal((await api('guide.view',{campaign})).observations[JSON.stringify([beacon,'completed'])],undefined);
  });
});

test('insufficient independent evidence is withheld and ordinary chat memory changes only after confirmation',async()=>{
  await environment(async({api,account})=>{
    const {id:campaign}=await add(api);
    const request=await api('player.generate',{campaign,useModel:true});
    const result=await api('player.approve',{id:request.approval.id});
    assert.equal(result.state,'source-gap');
    assert.equal(result.withheld.length,2);
    assert.deepEqual((await api('guide.view',{campaign})).rows,[]);
    const send=message=>api('player.turn',{campaign,message,useModel:false});
    const save=await send('Please remember that I prefer light gear.');
    assert.equal((await api('guide.view',{campaign})).memory.length,0);
    await api('companion.confirm',{campaign,id:save.confirmation.id,confirmed:true});
    const correction=await send('Remember that actually I prefer a shield for defense.');
    await api('companion.confirm',{campaign,id:correction.confirmation.id,confirmed:true});
    await api('campaign.change',{campaign,mode:'interactive'});
    const reply=await send('What did I say about my loadout?');
    assert.ok(reply.facts[0].fact.includes('shield'));
    assert.ok(!reply.facts[0].fact.includes('light gear'));
    assert.equal((await api('guide.view',{campaign})).memory.length,1);
    assert.equal(account.calls,2);
  },{singleSource:true});
});

test('a game outside the app\'s own source list is researched on the web, and only pages the app fetched itself reach the draft',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc4c-web-'));
  const provider=demoProvider();
  provider.supportsWebSearch=true;
  const section='Depot Dispatch';
  const sample=await demoDiscovery(demoIdentity,section);
  const pages=new Map(sample.documents.slice(0,2).map((doc,index)=>['https://guides'+index+'.example/walkthrough',
    '<html><head><title>'+demoIdentity.title+' walkthrough</title></head><body><h1>'+demoIdentity.title+' walkthrough</h1><h2>'+section+'</h2>'+
    doc.passages.map(row=>'<p>'+row.text+'</p>').join('')+'</body></html>']));
  const fetched=[];
  const publicFetcher=async url=>{
    url=new URL(url);
    if(url.pathname==='/robots.txt')return new Response('',{status:404});
    fetched.push(url.href);
    const body=pages.get(url.href);
    return body?new Response(body,{headers:{'content-type':'text/html; charset=utf-8'}}):new Response('missing',{status:404});
  };
  const app=await startPhase4C({port:0,directory,provider,publicFetcher,publicHost:async host=>host.endsWith('.example'),
    guideDiscovery:async()=>({...sample,documents:[],scans:[]})});
  try{
    const player=app.db.register('Web player','synthetic-player-pass',app.db.register('Web owner','synthetic-owner-pass').id);
    const account=provider.forProfile(player.id), infer=account.infer.bind(account), contracts=[];
    account.supportsWebSearch=true;
    account.infer=async request=>{
      contracts.push(request.jsonSchema.name);
      if(request.jsonSchema.name==='guide_source_search'){
        assert.equal(request.webSearch,true);
        assert.equal(JSON.parse(request.input[0].content).part,section);
        assert.match(request.instructions,/In pages, list the pages you read/u);
        return {model:'gpt-6.2-sol',effort:'high',searchSources:[],text:JSON.stringify({topic:section,
          pages:[...pages.keys(),'https://unrelated.example/news','http://plain.example/guide','not a link'].map(url=>({url,title:'Guide'}))})};
      }
      return infer(request);
    };
    const api=await demoClient(app,{name:player.name,passphrase:'synthetic-player-pass'});
    const {id:campaign}=await add(api);
    assert.equal((await api('player.generate',{campaign,section,useModel:false})).state,'source-gap');
    assert.deepEqual(contracts,[]);
    const request=await api('player.generate',{campaign,section,useModel:true});
    const result=await api('player.approve',{id:request.approval.id});
    assert.deepEqual(contracts.slice(0,2),['guide_source_search','guide_section_draft']);
    assert.ok(fetched.includes('https://guides0.example/walkthrough')&&fetched.includes('https://guides1.example/walkthrough'));
    assert.equal(result.leadCount>0,true);
    const study=await api('guide.view',{campaign});
    assert.ok(result.state==='ready'||result.withheld?.length,'the draft went to review: '+JSON.stringify({state:result.state,gaps:result.gaps}));
    assert.ok(study);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('a full guide for a game outside the app\'s own list outlines itself from web research, and starts by itself when the game is added',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc4c-whole-web-'));
  const provider=demoProvider();
  provider.supportsWebSearch=true;
  const sample=await demoDiscovery(demoIdentity,'Depot Dispatch');
  const page='<html><head><title>'+demoIdentity.title+' walkthrough</title></head><body><h1>'+demoIdentity.title+' walkthrough</h1><h2>Depot Dispatch</h2>'+
    sample.documents[0].passages.map(row=>'<p>'+row.text+'</p>').join('')+'</body></html>';
  const publicFetcher=async url=>{
    url=new URL(url);
    if(url.pathname==='/robots.txt')return new Response('',{status:404});
    return url.href==='https://guides.example/walkthrough'?new Response(page,{headers:{'content-type':'text/html; charset=utf-8'}}):new Response('missing',{status:404});
  };
  const infer=provider.infer.bind(provider), contracts=[];
  provider.infer=async request=>{
    contracts.push(request.jsonSchema.name);
    if(request.jsonSchema.name==='guide_research_outline'){
      const {sources}=JSON.parse(request.input[0].content);
      return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify({sections:[{group:'Route',title:'Depot Dispatch',topic:'Depot Dispatch',sources:[sources[0].id]}],gaps:[],more:false,nextTopic:''})};
    }
    if(request.jsonSchema.name==='guide_source_search')
      return {model:'gpt-6.2-sol',effort:'high',searchSources:[],text:JSON.stringify({topic:'Depot Dispatch',pages:[{title:'Walkthrough',url:'https://guides.example/walkthrough'}]})};
    return infer(request);
  };
  const app=await startPhase4C({port:0,directory,provider,publicFetcher,publicHost:async host=>host.endsWith('.example'),trackers:{interval:3_600_000},
    wholeGuideDelay:0,guideDiscovery:async()=>({...sample,documents:[],scans:[]})});
  try{
    const owner=app.db.register('Whole owner','synthetic-owner-pass');

    const gate=app.queue.gate.forPlayer(owner.id);
    await gate.approve(await gate.approvalDetails(),new AbortController().signal);
    const api=await demoClient(app,{name:owner.name,passphrase:'synthetic-owner-pass'});
    const {id:campaign}=await add(api);
    let guide;
    for(let tries=0;tries<400;tries++){
      ({guide}=await api('guide.whole.status',{campaign}));
      if(guide&&!['outlining','researching'].includes(guide.state)&&contracts.includes('guide_research_outline'))break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.ok(contracts.indexOf('guide_source_search')<contracts.indexOf('guide_research_outline'),JSON.stringify(contracts));
    assert.ok(guide?.sections?.length,'the outline found sections: '+JSON.stringify(guide));
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('a researched article retains the exact navigation picture, bookmark and video timestamp with its passage',async()=>{
  const url='https://guides.example/route';
  const html='<h1>'+demoIdentity.title+'</h1><h2 id="depot-platform">Depot Dispatch</h2>'+
    '<figure><img alt="West platform gate" data-src="/route/gate.webp" src="/placeholder.png">'+
    '<img alt="Platform map from the guide" src="https://cdn.example/depot-map.png">'+
    '<figcaption>Depot Dispatch: walk through the west platform gate.</figcaption></figure>'+
    '<p>At Depot Dispatch, climb the west stairs beside the gate. <a href="https://video.example/watch?v=demo&amp;t=1m20s">Watch the stairs</a></p>'+
    '<p><a href="/route/full-map.jpg"><img src="/route/thumbnail.jpg" alt=""></a></p>'+
    '<p>Enter Depot Dispatch. <img src="https://another.example/tracker.png" alt="Advertisement"><img src="/pixel.png">'+
    '<a href="https://video.example/watch?v=demo">Full video</a></p>';
  const fetcher=async input=>new URL(input).pathname==='/robots.txt'?new Response('',{status:404}):
    new Response(html,{headers:{'content-type':'text/html'}});
  const {documents}=await followResearchLeads(demoIdentity,'Depot Dispatch',[{url,title:'Guide'}],
    {fetcher,publicHost:async host=>host==='guides.example'});
  const located=documents[0].passages.filter(row=>row.navigationReferences);
  assert.ok(located.length>=2);
  assert.ok(located.every(row=>row.locator.anchor==='depot-platform'));
  assert.deepEqual([...new Set(located.flatMap(row=>row.navigationReferences.map(ref=>ref.url)))].sort(),
    ['https://cdn.example/depot-map.png','https://guides.example/route/full-map.jpg','https://guides.example/route/gate.webp','https://video.example/watch?v=demo&t=1m20s']);
  assert.ok(located.some(row=>row.field==='route illustration'&&row.navigationReferences[0].label==='Depot Dispatch'));
  assert.ok(located.some(row=>row.navigationReferences.some(ref=>ref.url.includes('cdn.example')&&ref.type==='image link')));
});

test('a whole guide stopped by a response ChatGPT dropped carries on by itself',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc4c-whole-drop-'));
  const provider=demoProvider();
  provider.supportsWebSearch=true;
  const sample=await demoDiscovery(demoIdentity,'Depot Dispatch');
  const page='<html><head><title>'+demoIdentity.title+' walkthrough</title></head><body><h1>'+demoIdentity.title+' walkthrough</h1><h2>Depot Dispatch</h2>'+
    sample.documents[0].passages.map(row=>'<p>'+row.text+'</p>').join('')+'</body></html>';
  const publicFetcher=async url=>{
    url=new URL(url);
    if(url.pathname==='/robots.txt')return new Response('',{status:404});
    return url.href==='https://guides.example/walkthrough'?new Response(page,{headers:{'content-type':'text/html; charset=utf-8'}}):new Response('missing',{status:404});
  };
  const infer=provider.infer.bind(provider), contracts=[];
  let dropped=0;
  provider.infer=async request=>{
    contracts.push(request.jsonSchema.name);
    if(request.jsonSchema.name==='guide_research_outline'){
      if(!dropped++)throw Object.assign(new Error('The response stream was interrupted.'),{code:'provider_uncertain'});
      const {sources}=JSON.parse(request.input[0].content);
      return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify({sections:[{group:'Route',title:'Depot Dispatch',topic:'Depot Dispatch',sources:[sources[0].id]}],gaps:[],more:false,nextTopic:''})};
    }
    if(request.jsonSchema.name==='guide_source_search')
      return {model:'gpt-6.2-sol',effort:'high',searchSources:[],text:JSON.stringify({topic:'Depot Dispatch',pages:[{title:'Walkthrough',url:'https://guides.example/walkthrough'}]})};
    return infer(request);
  };
  const app=await startPhase4C({port:0,directory,provider,publicFetcher,publicHost:async host=>host.endsWith('.example'),trackers:{interval:3_600_000},
    wholeGuideDelay:0,wholeRetryAfter:20,guideDiscovery:async()=>({...sample,documents:[],scans:[]})});
  try{
    const owner=app.db.register('Drop owner','synthetic-owner-pass');
    const gate=app.queue.gate.forPlayer(owner.id);
    await gate.approve(await gate.approvalDetails(),new AbortController().signal);
    const api=await demoClient(app,{name:owner.name,passphrase:'synthetic-owner-pass'});
    const {id:campaign}=await add(api);
    let guide;
    for(let tries=0;tries<600;tries++){
      ({guide}=await api('guide.whole.status',{campaign}));
      if(dropped>1&&guide?.sections?.length&&!['outlining','researching'].includes(guide.state))break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.ok(dropped>1,'the outline was asked for again after the drop: '+JSON.stringify(guide));
    assert.ok(guide?.sections?.length,'the guide went on to find its sections: '+JSON.stringify(guide));
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('a whole-guide chapter can show provider-cited prose when the app could not retrieve any of the pages',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc-guide-only-web-'));
  const provider=demoProvider();
  provider.supportsWebSearch=true;
  const outline=await demoDiscovery(demoIdentity,'Depot Dispatch');
  const source={url:'https://guides.example/route',title:'Route from the publisher'};
  const contracts=[];
  provider.infer=async request=>{
    const name=request.jsonSchema.name;
    contracts.push(name);
    let result;
    if(name==='guide_source_search')result={topic:'Depot Dispatch',pages:[]};
    if(name==='guide_research_outline')result={sections:request.webSearch?[{group:'Opening route',title:'Depot Dispatch',
      topic:'Depot Dispatch',sources:[source.url]}]:[],gaps:[],more:false,nextTopic:''};
    if(name==='guide_research_outline'&&request.webSearch){
      const context=JSON.parse(request.input[0].content);
      assert.equal(context.goal,'Plan the walking route and optional supplies');
      assert.ok(context.preferences);
      assert.match(request.instructions,/excluding player positions/u);
    }
    if(name==='complete_chapter_web'){
      const context=JSON.parse(request.input[0].content);
      assert.equal(context.wholeGuide.goal,'Plan the walking route and optional supplies');
      assert.equal(context.wholeGuide.startedFrom,'Depot Dispatch');
      assert.deepEqual(context.wholeGuide.surroundingSections,
        [{group:'Opening route',title:'Depot Dispatch',readable:false}]);
      assert.deepEqual(context.wholeGuide.remainingCoverage,{nextTopic:null,gaps:[]});
      assert.match(request.instructions,/never include private notes/iu);
      result={reader:{entry:null,discoveries:null,carryForward:[],route:[
        {heading:'The ferry landing',markdown:'Follow the blue ribbon to the desk.',sources:[source.url]},
      ]},gaps:[]};
    }
    assert.ok(result,name);
    return {model:'gpt-6.2-sol',effort:'high',searchSources:request.webSearch?[source]:[],text:JSON.stringify(result)};
  };
  const discovery=async (_identity,topic)=>topic===demoIdentity.title?outline:{...outline,documents:[],scans:[]};
  const publicFetcher=async()=>{throw new Error('no pages can be retrieved in this test');};
  const app=await startPhase4C({port:0,directory,provider,guideDiscovery:discovery,publicFetcher,publicHost:async()=>true});
  try{
    const owner=app.db.register('Web-only test owner','synthetic-web-pass');
    const gate=app.queue.gate.forPlayer(owner.id);
    await gate.approve(await gate.approvalDetails(),new AbortController().signal);
    const api=await demoClient(app,{name:owner.name,passphrase:'synthetic-web-pass'});
    const {id:campaign}=await add(api);
    await api('player.generate',{campaign,scope:'whole',useModel:true,goal:'Plan the walking route and optional supplies'});
    let guide;
    for(const deadline=Date.now()+15_000;Date.now()<deadline;){
      ({guide}=await api('guide.whole.status',{campaign}));
      if(guide?.state==='complete')break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(guide?.state,'complete');
    assert.equal(guide.sections[0].reader.route[0].references[0].url,source.url);
    assert.deepEqual(guide.sections[0].outlineReferences,[source]);
    assert.deepEqual(guide.sections[0].published,[]);
    assert.equal(contracts.filter(name=>name==='guide_research_outline').length,2);
    assert.equal(contracts.filter(name=>name==='complete_chapter_web').length,1);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('the sourced chapter remains readable when the optional checklist review is interrupted',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc-guide-interrupted-review-'));
  const provider=demoProvider(), infer=provider.infer.bind(provider);
  let release, reviewed;
  const entered=new Promise(done=>{reviewed=done;});
  const hold=new Promise(done=>{release=done;});
  const outlines=await demoDiscovery(demoIdentity,'Depot Dispatch');
  provider.infer=async request=>{
    if(request.jsonSchema.name==='guide_research_outline'){
      const {sources}=JSON.parse(request.input[0].content);
      return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify({sections:[{group:'Opening route',
        title:'Depot Dispatch',topic:'Depot Dispatch',sources:[sources[0].id]}],gaps:[],more:false,nextTopic:''})};
    }
    if(request.jsonSchema.name==='guide_section_review'){
      reviewed();
      await hold;
      throw Object.assign(new Error('Fixture interrupted the checklist review'),{code:'provider_uncertain'});
    }
    return infer(request);
  };
  const app=await startPhase4C({port:0,directory,provider,guideDiscovery:(identity,topic)=>
    topic===demoIdentity.title?outlines:demoDiscovery(identity,topic)});
  try{
    const owner=app.db.register('Interrupted review owner','synthetic-review-pass');
    const gate=app.queue.gate.forPlayer(owner.id);
    await gate.approve(await gate.approvalDetails(),new AbortController().signal);
    const api=await demoClient(app,{name:owner.name,passphrase:'synthetic-review-pass'});
    const {id:campaign}=await add(api);
    await api('player.generate',{campaign,scope:'whole',useModel:true});
    await entered;
    const reading=(await api('guide.whole.status',{campaign})).guide;
    assert.equal(reading.state,'researching');
    assert.ok(reading.sections[0].reader.route.length);
    assert.deepEqual(reading.sections[0].published,[]);
    release();
    let stopped;
    for(let n=0;n<150;n++){
      ({guide:stopped}=await api('guide.whole.status',{campaign}));
      if(stopped?.state==='paused')break;
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    assert.equal(stopped?.state,'paused');
    assert.deepEqual(stopped.sections[0].reader,reading.sections[0].reader);
    assert.equal(stopped.sections[0].state,'review');
    assert.match(stopped.sections[0].gaps.at(-1),/optional objectives/iu);
    assert.deepEqual(app.db.observations(campaign),[]);
  }finally{release();await app.close();await rm(directory,{recursive:true,force:true});}
});

test('an explicit passage revision preserves the old wording, sources, other chapters, and verified progress',async()=>{
  await environment(async({app,api,other,account})=>{
    const {id:campaign}=await add(api);
    const approval=await api('player.generate',{campaign,useModel:true});
    const material=await api('player.approve',{id:approval.approval.id});
    const first=(await api('guide.view',{campaign})).rows[0];
    await api('guide.check',{campaign,key:randomUUID(),objective:first.id,stage:'completed',done:true,expected:null});
    const link={url:'https://manual.example/depot#north',title:'Depot map',locator:'North gate'};
    const newer={url:'https://manual.example/depot#route',title:'Depot route'};
    const original={heading:'Take the north path',markdown:'Go through the arch beside the flag.',references:[link]};
    const otherBlock={heading:'Walk back',markdown:'Return along the marked path.',references:[link]};
    const reader={entry:null,discoveries:null,route:[original,otherBlock],carryForward:[],revision:'original-reader'};
    const next={id:'beacon-hills',title:'Beacon Hills',group:'Later route',state:'ready',published:[],reader:{...reader,revision:'next-reader'}};
    const chapter={id:'depot',title:'Depot Dispatch',group:'Opening route',state:'ready',published:material.published,reader};
    const key='phase4c.whole-guide.'+campaign;
    app.db.set(key,{state:'paused',goal:'Walk the main route',sections:[chapter,next],nextTopic:'Northern uplands',gaps:['Find a better map']});
    await api('guide.reading.position',{campaign,mode:'complete',chapter:chapter.title,readingAnchor:'route-0',top:280});
    await api('guide.instructions.save',{campaign,scope:'guide',title:'Use the gate color',instruction:'Name each landmark color when it is visible.'});
    const progress=app.db.observations(campaign);
    const messages=[];
    let fail=false,cancel=false;
    let dispatched;
    const inFlight=new Promise(resolve=>{dispatched=resolve;});
    account.supportsWebSearch=true;
    account.infer=async request=>{
      const data=JSON.parse(request.input[0].content);
      messages.push(data);
      assert.equal(request.jsonSchema.name,'complete_reader_revision');
      assert.equal(request.webSearch,true);
      assert.equal(data.selectedPassage.heading,original.heading);
      assert.deepEqual(data.adjoiningPassages,[original.heading,otherBlock.heading]);
      assert.deepEqual(data.remainingCoverage,{nextTopic:'Northern uplands',gaps:['Find a better map']});
      assert.ok(request.input.slice(1).some(row=>row.content.includes('Name each landmark color')));
      if(cancel){
        dispatched();
        await new Promise((resolve,reject)=>request.signal.addEventListener('abort',()=>reject(request.signal.reason),{once:true}));
      }
      return {model:'gpt-6.2-sol',effort:'high',searchSources:[newer],text:JSON.stringify({
        heading:'Unexpected changed heading',markdown:'Take the north arch beside the blue flag.',sources:[fail?'https://other.example/unknown':newer.url]})};
    };
    const input={campaign,scope:'revise-reader',useModel:true,message:'can u say which arch near the flag',
      revisionTarget:{chapter:chapter.id,anchor:'route-0',expected:reader.revision}};
    await other('player.generate',input,404);
    const result=await api('player.generate',input);
    assert.equal(result.changed,true);
    let saved=app.db.setting(key);
    assert.equal(saved.state,'paused');
    assert.equal(saved.nextTopic,'Northern uplands');
    assert.deepEqual(saved.gaps,['Find a better map']);
    assert.deepEqual(saved.sections[1],next);
    assert.deepEqual(saved.sections[0].published,material.published);
    assert.deepEqual(saved.sections[0].reader.route,[{...original,markdown:'Take the north arch beside the blue flag.',references:[link,newer]},otherBlock]);
    assert.deepEqual(saved.sections[0].readerHistory[0].block,original);
    assert.equal((await api('guide.view',{campaign})).position.readingAnchor,'route-0');
    assert.deepEqual(app.db.observations(campaign),progress);
    assert.equal((await api('guide.view',{campaign})).campaign.region,'Depot Dispatch');
    await api('player.generate',input,409);
    assert.equal(messages.length,1);
    const renewed={...input,revisionTarget:{...input.revisionTarget,expected:result.revision}};
    fail=true;
    await api('player.generate',renewed,502);
    assert.deepEqual(app.db.setting(key),saved);
    fail=false;
    cancel=true;
    const workId=randomUUID();
    const pending=api('player.generate',{...renewed,workId}).catch(error=>error);
    await inFlight;
    assert.equal((await api('player.cancelWork',{id:workId})).cancelled,true);
    await pending;
    assert.deepEqual(app.db.setting(key),saved);
    assert.deepEqual(app.db.observations(campaign),progress);
  });
});
