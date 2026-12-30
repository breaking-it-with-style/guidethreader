import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity, fixtureObjective, installFixtureGuide } from '../app/example-guide.mjs';
import { followResearchLeads } from '../app/library-research.mjs';
import { companionResearch } from '../app/companion-research.mjs';
import { trackerDevelopment, trackerRpc } from '../app/tracker-worker.mjs';
import { hash } from '../base/contracts.mjs';

const player={name:'Assignment 23 offline fixture',passphrase:'strictly-local-test-passphrase'};
const response=value=>({model:'gpt-6.2-sol',effort:'high',text:JSON.stringify(value)});
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const create=api=>api('guide.create',{name:'Offline fixture',region:'Lantern Harbor',identity:fixtureIdentity});
const appOptions=(directory,provider=demoProvider())=>({directory,port:0,provider});
const turnOptions={cap:90,creditsDisabled:true,approve:true};
const noChange={kind:'none',subject:'',value:''};
const until=async condition=>{
  for(let i=0;i<100;i++){if(await condition())return;await delay(15);}
  throw Error('Timed out waiting for a test state.');
};

test('focused public leads exclude sibling chapters, historical sections and duplicate facts',async()=>{
  const identity={...fixtureIdentity,title:'Test Chamber Game'};
  const u='https://example.com/one',v='https://example.org/other';
  const requested='Lower Vault 2 lever';
  const marker='The lower vault lever is behind a stone arch.';
  const fixture='<h1>Test Chamber Game</h1><h2 id="one">Lower Vault 1</h2><p>The lever is upstairs near a sibling shrine.</p>'+
    '<h2 id="two">Lower Vault 2</h2><h3 id="l">Lever</h3><p>'+marker+'</p><p>'+marker+'</p>'+
    '<h3>Version history</h3><p>The lower vault lever was moved to the bridge in an old version.</p>';
  const visited=[];
  const fetcher=async value=>{
    const url=new URL(value);visited.push(url.href);
    if(url.pathname==='/robots.txt')return new Response('User-agent: *\nAllow: /',{headers:{'content-type':'text/plain'}});
    return new Response(url.href===u?fixture:'<h1>Test Chamber Game Lower Vault 2</h1><h2>Lever</h2><p>The lower vault lever can be reached at the stone archway.</p>',
      {headers:{'content-type':'text/html'}});
  };
  const follows=await followResearchLeads(identity,requested,[{url:u}],{fetcher});
  assert.equal(follows.documents.length,1);
  assert.ok(follows.documents[0].passages.every(row=>row.locator.anchor==='l'||row.locator.anchor==='two'));
  const calls=[];
  const research=companionResearch({fetcher,discover:async()=>({installation:identity,documents:follows.documents,scans:[]})});
  const study=await research({game:{identity},topic:requested,discoverLeads:async (_game,_topic,scope)=>{
    calls.push(scope);
    return scope.pass===0?[{url:u,title:'duplicate'}]:[{url:v,title:'Independent route'}];
  }});
  assert.equal(calls.length,2);
  assert.ok(calls[1].origins.includes('example.com'));
  assert.equal(study.count,2);
  assert.ok(study.passages.every(item=>!item.historical&&!item.fact.includes('sibling shrine')));
  assert.ok(visited.includes(v));
});

test('large PDFs and Office images use explicit selections and retain exact coverage after restart',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc23-visual-'));
  const provider=demoProvider(), requests=[];
  provider.supportsInlineMedia=true;
  provider.infer=async request=>{
    requests.push(request);
    if(request.jsonSchema.name==='grounded_companion_review')return response({
      paragraphs:[{index:0,judgment:'supported',reason:'Visual detail is visible in the selected range.'}],research:''});
    return response({intent:'reference',actions:[],research:'',change:noChange,
      paragraphs:[{kind:'attachment',evidence:['attachment:visual'],text:'Your file shows a selected preview.'}]});
  };
  let app=await startApp(appOptions(directory,provider));
  try{
    app.db.register(player.name,player.passphrase);
    let api=await demoClient(app,player);
    const {id:campaign}=await create(api);
    execFileSync('python',['-c',`import pathlib, zipfile, base64, sys
from pypdf import PdfWriter
d=pathlib.Path(sys.argv[1])
writer=PdfWriter()
for index in range(53): writer.add_blank_page(width=100+index,height=100)
writer.write(d/'Checklist.pdf')
with zipfile.ZipFile(d/'Guide.docx','w') as doc:
    doc.writestr('word/document.xml','<document><body><p><r><t>First section</t></r></p></body></document>')
    doc.writestr('word/media/frame.png',base64.b64decode(sys.argv[2]))
    doc.writestr('word/media/closed.tiff',b'unknown format')
`,directory,png]);
    const ids=[];
    for(const [name,wanted,expected] of [['Checklist.pdf','pdf:48','Pages 49–53'],['Guide.docx','image:0','Embedded image 1']]){
      const content=(await readFile(join(directory,name))).toString('base64');
      const file=await api('guide.attachment.upload',{campaign,name,content});
      ids.push(file.id);
      const result=await api('guide.attachment.process',{campaign,id:file.id,purpose:'reference'});
      assert.equal(result.parts.length,name.endsWith('.pdf')?5:1);
      const params={campaign,message:'Describe the selected visual material',attachment:file.id,attachmentPart:wanted,useModel:true};
      const first=await api('player.turn',params);
      const reply=first.approval?await api('player.approve',{id:first.approval.id,...turnOptions}):first;
      assert.equal(reply.attachment.part.label,expected);
      assert.equal(reply.attachment.visualReviewed,true);
      assert.ok(requests.slice(-2).every(request=>request.input.at(-1).content[0].text.includes(expected)));
      const media=requests.at(-1).input.at(-1).content[1];
      if(name.endsWith('.pdf')){
        const pages=execFileSync('python',['-c','import sys,io; from pypdf import PdfReader; print([int(p.mediabox.width) for p in PdfReader(io.BytesIO(sys.stdin.buffer.read())).pages])'],
          {input:Buffer.from(media.file_data.split(',')[1],'base64')}).toString().trim();
        assert.equal(pages,'[148, 149, 150, 151, 152]');
      }else assert.match(media.image_url,/^data:image\/png;base64,/u);
      assert.equal((await api('guide.attachment.original',{campaign,id:file.id})).content,content);
    }
    assert.deepEqual(app.db.observations(campaign),[]);
    await app.close();
    app=await startApp(appOptions(directory,provider));
    api=await demoClient(app,player);
    const pdf=await api('guide.attachment.review',{campaign,id:ids[0]});
    assert.deepEqual(pdf.parts.map(row=>row.status),['unreviewed','unreviewed','unreviewed','unreviewed','details reviewed']);
    const office=await api('guide.attachment.review',{campaign,id:ids[1]});
    assert.equal(office.parts[0].status,'details reviewed');
    assert.ok(office.visuals.some(name=>name.endsWith('.tiff')));
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('a long import can reconcile reviewed batches without applying unchecked entries or replaying saved observations',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc23-import-'));
  const app=await startApp(appOptions(directory));
  try{
    app.db.register(player.name,player.passphrase);
    const api=await demoClient(app,player);
    const {id:campaign}=await create(api);
    installFixtureGuide(app,campaign);
    const objective=fixtureObjective('fix.room').title;
    const data='- [x] '+objective+'\n- [ ] A skipped item\n'+('A note for study.\n'.repeat(250))+
      '\nStanding instruction: Keep navigation landmark-based.\n- [?] Faded entry\n';
    const file=await api('guide.attachment.upload',{campaign,name:'Late checklist.md',content:Buffer.from(data).toString('base64')});
    const input={campaign,id:file.id};
    const original=await api('guide.attachment.process',{...input,purpose:'resume'});
    const first=original.entries.find(row=>row.type==='check'&&row.eligible);
    const second=original.entries.find(row=>row.type==='instruction'&&row.eligible);
    const progress={...input,rows:[first.index],expected:original.revision};
    const saved=await api('guide.attachment.apply',progress);
    assert.deepEqual(await api('guide.attachment.apply',progress),saved);
    const remaining=await api('guide.attachment.review',input);
    assert.deepEqual(remaining.entries.filter(row=>row.eligible).map(row=>row.index),[second.index]);
    assert.notEqual(remaining.revision,original.revision);
    const corrected=await api('guide.attachment.apply',{...input,rows:[second.index],expected:remaining.revision});
    assert.deepEqual([corrected.observations,corrected.instructions],[1,1]);
    assert.equal(app.db.observations(campaign).length,1);
    assert.deepEqual((await api('guide.attachment.review',input)).entries.filter(row=>row.type==='check').map(row=>row.state),[true,false,null]);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('remaining guide research revisits held sections and preserves reviewed chapters',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc23-remaining-guide-'));
  const app=await startApp(appOptions(directory));
  try{
    const actor=app.db.register(player.name,player.passphrase);
    const api=await demoClient(app,player), {id:campaign}=await create(api);
    const calls=[], gate={forPlayer:()=>({send:async()=>({callId:randomUUID(),text:JSON.stringify({
      sections:[
        {group:'Route',title:'Cargo Bay',topic:'Cargo Bay',sources:['cargo']},
        {group:'Route',title:'Outer Yard',topic:'Outer Yard',sources:['yard']},
      ],gaps:[],more:false,nextTopic:''})})})};
    const {createWholeGuide}=await import('../app/whole-guide.mjs');
    const guide=createWholeGuide({db:app.db,gate,discover:async()=>({documents:[{
      title:'Fixture',url:'https://example.com/path',revision:1,passages:[
        {id:'cargo',text:'Cargo Bay route notes.',locator:{section:'Cargo Bay'}},
        {id:'yard',text:'Outer Yard route notes.',locator:{section:'Outer Yard'}},
      ],
    }]}),generate:async (_actor,input)=>{
      calls.push(input.section);
      if(input.section==='Outer Yard'&&calls.length===2)return {state:'source-gap',gaps:['Second origin needed']};
      return {state:'ready',published:[input.section]};
    }});
    const control=()=>({active(){},activate(){},signal:new AbortController().signal,work:randomUUID()});
    const initial=await guide.run(actor.id,{campaign},control());
    assert.equal(initial.sections[1].state,'source-gap');
    await guide.run(actor.id,{campaign},control());
    assert.deepEqual(calls,['Cargo Bay','Outer Yard']);
    const revised=await guide.run(actor.id,{campaign,researchRemaining:true},control());
    assert.deepEqual(calls,['Cargo Bay','Outer Yard','Outer Yard']);
    assert.deepEqual(revised.sections.map(row=>row.id),initial.sections.map(row=>row.id));
    assert.ok(revised.sections.every(row=>row.state==='ready'));
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('tracker development uses scoped RPCs, retains the thread across cancellation, and stages a validated proposal for separate review',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc23-worker-'));
  const sample=join(directory,'authorized.json');
  await writeFile(sample,JSON.stringify({inventory:{ether:4}}));
  const commands=[];
  const jobs=join(directory,'jobs'), id=randomUUID(), thread='fixture_thread';
  let count=0;
  const connect=async ({workspace})=>{
    assert.equal(workspace,join(jobs,id,'samples'));
    const inbound=new PassThrough(),outbound=new PassThrough();
    const rpc=trackerRpc({readable:inbound,writable:outbound});
    const lines=createInterface({input:outbound});
    let turn;
    const send=value=>inbound.write(JSON.stringify(value)+'\n');
    const reply=(call,result)=>send({id:call.id,result});
    lines.on('line',line=>{
      const call=JSON.parse(line);
      commands.push(call.method);
      if(call.method==='initialize')reply(call,{});
      if(call.method==='thread/start'||call.method==='thread/resume'){
        assert.equal(call.params.cwd,workspace);assert.equal(call.params.sandbox,'read-only');
        reply(call,{thread:{id:thread}});
      }
      if(call.method==='turn/start'){
        assert.equal(call.params.sandboxPolicy.type,'readOnly');
        assert.deepEqual(call.params.sandboxPolicy.access.readableRoots,[workspace]);
        assert.equal(call.params.model,'gpt-6.2-sol');
        assert.equal(call.params.effort,'high');
        turn='fixture_turn_'+(++count);
        reply(call,{turn:{id:turn,status:'inProgress'}});
        if(count===2){
          const text=JSON.stringify({fields:[{sample:'authorized.json',pointer:'/inventory/ether',description:'Verified number of Ether items'}]});
          setImmediate(()=>{
            send({method:'item/completed',params:{threadId:thread,turnId:turn,item:{type:'agentMessage',text}}});
            send({method:'turn/completed',params:{threadId:thread,turn:{id:turn,status:'completed'}}});
            inbound.end();outbound.end();
          });
        }
      }
      if(call.method==='turn/interrupt'){
        assert.equal(call.params.turnId,turn);
        reply(call,{});
        send({method:'turn/completed',params:{threadId:thread,turn:{id:turn,status:'interrupted'}}});
        inbound.end();outbound.end();
      }
    });
    return rpc;
  };
  const args={root:jobs,connect,approveDispatch:(_job,approval)=>approval==='synthetic test approval'};
  try{
    const worker=trackerDevelopment(args);
    const ready=await worker.prepare({id,kind:'create',reason:'Inspect a copied sample.',capability:'read-only',scope:{
      identity:fixtureIdentity,slot:'Trial'},revision:'fixture-version'},[{name:'authorized.json',path:sample}]);
    assert.equal(ready.state,'awaiting authorization');
    await assert.rejects(worker.run(id,null),{code:'tracker_authorization'});
    assert.deepEqual(commands,[]);
    const first=worker.run(id,'synthetic test approval');
    await until(async()=>(await worker.status(id)).state==='running');
    await worker.cancel(id);
    assert.equal((await first).state,'paused');
    const restart=trackerDevelopment(args);
    const result=await restart.run(id,'synthetic test approval');
    assert.equal(result.thread,thread);
    assert.equal(commands.filter(method=>method==='thread/resume').length,1);
    assert.equal(result.state,'review required');
    assert.equal(result.proposal.fields[0].sampleType,'number');
    await assert.rejects(restart.approve(id,'wrong artifact'),{code:'tracker_artifact'});
    assert.equal((await restart.approve(id,hash(result.proposal))).state,'reviewed proposal');
    assert.equal(JSON.parse(await readFile(sample,'utf8')).inventory.ether,4);
  }finally{await rm(directory,{recursive:true,force:true});}
});
