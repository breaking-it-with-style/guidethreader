import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity, fixtureObjective, installFixtureGuide } from '../app/example-guide.mjs';
import { createWholeGuide } from '../app/whole-guide.mjs';
import { companionResearch, eligibleResearch } from '../app/companion-research.mjs';

const player={name:'Assignment 24 fixture',passphrase:'fixture-only-password-24'};
const answer=value=>({model:'gpt-6.2-sol',effort:'high',text:JSON.stringify(value)});
const none={kind:'none',subject:'',value:''};
const create=api=>api('guide.create',{name:'Independent start',region:'Lantern Harbor',identity:fixtureIdentity});
const open=(directory,provider,extra={})=>startApp({directory,port:0,provider,...extra});
const requestScope={useModel:true,attachmentScope:'entire',message:'Review the entire file and keep checklist status as written.'};

async function eventually(check){
  for(let i=0;i<160;i++){
    const value=await check();
    if(value)return value;
    await delay(15);
  }
  throw Error('Timed out waiting for completed fixture work.');
}

test('the full-file player request reviews sequential portions and reopens the unfinished part after interruption',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc24-file-'));
  const provider=demoProvider();
  let authorCalls=0, reviewCalls=0, dispatched=false, block=true;
  provider.infer=async input=>{
    if(input.jsonSchema.name==='grounded_companion_review'){
      reviewCalls++;
      return answer({paragraphs:[{index:0,judgment:'supported',reason:'The selected file portion contains a note.'}],research:''});
    }
    authorCalls++;
    if(authorCalls===2&&block){
      dispatched=true;
      await delay(8000,null,{signal:input.signal});
    }
    return answer({intent:'reference',actions:[],research:'',change:none,
      paragraphs:[{kind:'attachment',text:'Your file contains a recorded note for this portion.',evidence:['attachment:0']}]});
  };
  let app=await open(directory,provider);
  try{
    app.db.register(player.name,player.passphrase);
    let api=await demoClient(app,player);
    const {id:campaign}=await create(api);
    installFixtureGuide(app,campaign);
    const objective=fixtureObjective('fix.room').title;
    const original='Current area: Lantern Harbor\nStanding instruction: [2026-01-01] Use numbered routes.\n- [x] '+objective+'\n'+
      ('Training notes and unfinished routes remain in this rehearsal.\n'.repeat(160))+
      'Current area: Copper Bay\nCorrection: [2026-02-01] Replace "Use numbered routes." with "Use nearby landmarks."\n'+
      '- [ ] '+objective+'\n- [?] My optional photo route\n[Reference](https://example.test/files#route)\n';
    const upload=await api('guide.attachment.upload',{campaign,name:'Long session record.md',content:Buffer.from(original).toString('base64')});
    const input={campaign,attachment:upload.id,...requestScope,workId:randomUUID()};
    const query={campaign,id:upload.id};
    const reviewed=await api('guide.attachment.process',{...query,purpose:'resume'});
    assert.equal(reviewed.conflicts.length,2);
    assert.equal(app.db.observations(campaign).length,0);
    const offered=await api('player.turn',input);
    const started=offered.approval?await api('player.approve',{id:offered.approval.id,approve:true,cap:90,creditsDisabled:true}):offered;
    assert.ok(started.plan.text>=2);
    assert.equal(started.run.state,'reading');
    await eventually(()=>dispatched);
    await api('player.cancelWork',{id:input.workId});
    const paused=await eventually(async()=>{
      const {run}=await api('guide.attachment.analysis',query);
      return run.state==='paused'?run:null;
    });
    assert.equal(paused.parts[0].status,'reviewed');
    assert.equal(paused.parts[1].status,'pending');
    assert.equal(reviewCalls,1);
    const context=paused.configuration;
    await api('campaign.change',{campaign,mode:'audit'});
    await app.close();
    block=false;
    app=await open(directory,provider);
    api=await demoClient(app,player);
    const startedAgain=await api('player.turn',{...input,workId:randomUUID()});
    assert.equal(startedAgain.run.state,'reading');
    const finished=await eventually(async()=>{
      const {run}=await api('guide.attachment.analysis',query);
      return run.state==='complete'?run:null;
    });
    assert.ok(finished.parts.every(part=>part.status==='reviewed'));
    assert.notEqual(finished.configuration,context);
    assert.equal(finished.parts[0].configuration,context);
    assert.equal(finished.reconciliation.conflicts.length,2);
    const instructions=finished.reconciliation.fileRows.filter(row=>row.type==='instruction');
    assert.equal(instructions[0].supersededBy,instructions[1].index);
    assert.equal(instructions[0].eligible,false);
    assert.equal(instructions[1].label,'Use nearby landmarks.');
    assert.equal(instructions[1].recordedAt,'2026-02-01');
    assert.ok(finished.reconciliation.fileRows.some(row=>row.label==='My optional photo route'&&row.state===null&&!row.match));
    assert.equal(finished.reconciliation.links[0].url,'https://example.test/files#route');
    assert.equal(finished.reconciliation.notes[0].sources.length,finished.parts.length);
    assert.equal(authorCalls,finished.parts.length+1);
    assert.equal(reviewCalls,finished.parts.length);
    assert.equal(app.db.observations(campaign).length,0);
    assert.deepEqual(Buffer.from((await api('guide.attachment.original',query)).content,'base64'),Buffer.from(original));
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('one full-file request automatically reviews each supported visual range and preserves the original',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc24-pdf-'));
  const provider=demoProvider(), ranges=[];
  provider.supportsInlineMedia=true;
  provider.infer=async input=>{
    const media=input.input.at(-1).content;
    if(input.jsonSchema.name==='grounded_companion_review'){
      assert.match(media[1].file_data,/^data:application\/pdf;base64,/u);
      return answer({paragraphs:[{index:0,judgment:'supported',reason:'The mock review received the selected original page range.'}],research:''});
    }
    ranges.push(media[0].text.match(/Pages \d+–\d+/u)?.[0]);
    assert.equal(media[1].type,'input_file');
    return answer({intent:'reference',actions:[],research:'',change:none,paragraphs:[
      {kind:'attachment',text:'Your file contains the selected page range.',evidence:['attachment:visual']},
    ]});
  };
  const app=await open(directory,provider);
  try{
    app.db.register(player.name,player.passphrase);
    const api=await demoClient(app,player);
    const {id:campaign}=await create(api);
    const {execFileSync}=await import('node:child_process');
    const pdf=execFileSync('python',['-c',`from pypdf import PdfWriter
import io,base64
writer=PdfWriter()
for i in range(53): writer.add_blank_page(width=300,height=300)
out=io.BytesIO()
writer.write(out)
print(base64.b64encode(out.getvalue()).decode())
`]).toString().trim();
    const file=await api('guide.attachment.upload',{campaign,name:'Scanned export.pdf',content:pdf});
    const query={campaign,id:file.id};
    await api('guide.attachment.process',{...query,purpose:'resume'});
    const whole=await api('player.turn',{campaign,attachment:file.id,...requestScope,workId:randomUUID()});
    if(whole.approval)await api('player.approve',{id:whole.approval.id,approve:true,cap:90,creditsDisabled:true});
    const completed=await eventually(async()=>{
      const {run}=await api('guide.attachment.analysis',query);
      return run.state==='complete'?run:null;
    });
    assert.deepEqual(ranges,['Pages 1–12','Pages 13–24','Pages 25–36','Pages 37–48','Pages 49–53']);
    assert.ok(completed.parts.every(row=>row.status==='reviewed'));
    assert.deepEqual(app.db.observations(campaign),[]);
    assert.equal((await api('guide.attachment.original',query)).content,pdf);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('whole guide automatically revisits only held sections with newly available sources',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc24-whole-'));
  const app=await open(directory,demoProvider());
  try{
    const profile=app.db.register(player.name,player.passphrase);
    const api=await demoClient(app,player),{id:campaign}=await create(api);
    const names=['Cargo Bay','Outer Yard','Lookout Tower'];
    const calls=[], probes=[];
    const generate=async (_profile,input)=>{
      calls.push([input.section,input.researchRefresh]);
      return input.section!=='Cargo Bay'&&!input.researchRefresh?
        {state:'source-gap'}:{state:'ready',published:[input.section]};
    };
    generate.prepareHeld=async (_profile,input)=>{
      probes.push(input.section);
      return input.section==='Outer Yard';
    };
    const guide=createWholeGuide({db:app.db,gate:{forPlayer:()=>({send:async()=>({callId:randomUUID(),
      text:JSON.stringify({sections:names.map(title=>({title,group:'Route',topic:title,sources:[title]})),gaps:[],more:false,nextTopic:''})})})},
    generate,discover:async()=>({documents:[{title:'Fixture',url:'https://example.com/path',passages:names.map(title=>({
      id:title,text:title,locator:{section:title},
    }))}]})});
    const result=await guide.run(profile.id,{campaign},{signal:new AbortController().signal,active(){},activate(){},work:randomUUID()});
    assert.deepEqual(calls,[[names[0],false],[names[1],false],[names[2],false],[names[1],true]]);
    assert.deepEqual(probes,names.slice(1));
    assert.deepEqual(result.sections.map(row=>row.state),['ready','ready','source-gap']);
    assert.equal(result.exhaustive,false);
    assert.deepEqual(app.db.observations(campaign),[]);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('player carryover evidence excludes computer-side or scenario-author rules unless explicitly relevant',async()=>{
  const identity={...fixtureIdentity,title:'Campaign Example',patch:'1.18.0'};
  const entry=(id,text,section)=>({id,text,locator:{section,line:1}});
  const document=(label,url,title,passages)=>({origin:label,url,title,digest:label,passages});
  const evidence=[
    document('Player guide','https://wiki.example.org/Player','Campaign Example play guide',[entry('carry','The player can keep leftover starting gold after a campaign scenario.','Carryover')]),
    document('Scenario manual','https://strategywiki.org/Config','Scenario design and configuration',[entry('cfg','The carryover_add option changes starting gold in scenario configuration.','Scenario design')]),
    document('Computer-side guide','https://theportalwiki.com/AI','Campaign Example technology notes',[entry('ai','AI starting gold and income should be chosen for the computer side.','AI starting gold')]),
  ];
  const research=companionResearch({discover:async()=>({installation:identity,documents:evidence,scans:[]})});
  const ordinary=await research({game:{identity},topic:'Campaign carryover starting gold'});
  assert.equal(ordinary.count,1);
  assert.match(ordinary.passages[0].fact,/player can keep/u);
  const technical=await research({game:{identity},topic:'WML scenario configuration starting gold'});
  assert.ok(technical.passages.some(row=>row.source.appliesTo==='configuration reference'));
  assert.equal(eligibleResearch({text:'The player keeps gold after a scenario.',evidence:technical.passages.map(row=>row.id)},
    new Map(technical.passages.map(row=>[row.id,row]))),false);
});
