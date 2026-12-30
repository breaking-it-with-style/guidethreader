import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { startPhase4C } from './server.mjs';
import { demoClient, demoDiscovery, demoIdentity, demoProvider } from './preview.mjs';
import { eligibleResearch, publicTopic } from './companion-research.mjs';

const player={name:'Research rehearsal',passphrase:'test-private-guide-21'};
const change={kind:'none',subject:'',value:''};
const output=value=>({model:'gpt-6.2-sol',effort:'high',text:JSON.stringify(value)});
const social=text=>({kind:'social',text,evidence:[]});
const request=(paragraphs,research='')=>({intent:'strategy',paragraphs,actions:[],change,research});
const evidenceDocuments=installation=>['official-manual.invalid','independent-notes.invalid'].map((domain,index)=>({
  origin:domain,tier:'fixture source',title:'Lumen Lane',url:'https://'+domain+'/relay',revision:index+1,digest:'receipt-'+index,
  passages:[{id:'p'+index,kind:'resource',text:index?'A minimum of 12 arc cells is needed to power the relay.':
    'Activating the relay requires 12 arc cells in this scenario.',locator:{section:'Access',line:10+index,anchor:'relay'}}],
}));
const replyFor=(rows,text)=>({kind:'research',text,evidence:rows.map(row=>row.value.id)});
const recent=async check=>{
  for(let i=0;i<120;i++){const result=await check();if(result)return result;await delay(25);}
  throw Error('Guide work did not reach the expected state');
};
async function approve(api,result){
  return result.approval?api('player.approve',{id:result.approval.id}):result;
}

test('a research-only author and reviewer requests use retrieved excerpts, preserving scope and rejecting unsupported quantities',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc21-research-'));
  const provider=demoProvider();
  const identity={...demoIdentity,title:'Lumen Lane',launcher:'Steam',releaseRegion:'North America'};
  const queries=[];
  const app=await startPhase4C({directory,port:0,provider,directConversation:false,companionDiscovery:async(installation,topic)=>{
    queries.push(topic);
    return {installation,section:topic,documents:evidenceDocuments(installation),scans:[{state:'found'}],conflicts:[]};
  }});
  try{
    const profile=app.db.register(player.name,player.passphrase), api=await demoClient(app,player);
    const {id:campaign}=await api('guide.create',{identity,name:'Private scoped test',region:'Relay'});
    const phases=[];
    let procedure='author',amount=12;
    provider.infer=async input=>{
      phases.push(input.jsonSchema.name);
      if(input.jsonSchema.name==='grounded_companion_review'){
        const data=JSON.parse(input.input[0].content);
        if(procedure==='reviewer'&&!data.some(row=>row.kind==='research'))
          return output({paragraphs:[{index:0,judgment:'unsupported',reason:'Evidence does not cover the relay.'}],research:'relay arc cells'});
        const material=JSON.parse(input.input[1].content);
        assert.equal(material.scope.launcher,'Steam');
        assert.equal(material.scope.releaseRegion,'North America');
        assert.ok(data[0].evidence.every(row=>row.source.url.startsWith('https://')&&row.fact.includes('12')));
        return output({paragraphs:[{index:0,judgment:'supported',reason:'Both lines tie the amount to the relay.'}],research:''});
      }
      const records=input.input.flatMap(part=>JSON.parse(part.content).records??[]);
      const research=records.filter(row=>row.value.publicSource);
      if(!research.length&&procedure==='malformed')return output({intent:'reference',paragraphs:[]});
      if(!research.length)return procedure==='reviewer'?output(request([social('I can help verify that.')])):
        output(request([],'relay arc cells'));
      assert.equal(research.length,2);
      return output(request([replyFor(research,'The relay requires '+amount+' arc cells in this scenario.')]));
    };
    let reply=await approve(api,await api('player.turn',{campaign,useModel:true,message:'What powers the relay here?'}));
    assert.match(reply.communication[0].text,/12 arc cells/);
    assert.ok(reply.communication[0].citations.every(row=>row.url.endsWith('#relay')));
    assert.equal(reply.research.outcome,'reviewed public answer');
    assert.deepEqual(phases,['grounded_companion_reply','grounded_companion_reply','grounded_companion_review']);
    assert.equal(app.db.observations(campaign).length,0);
    assert.equal(JSON.parse(app.db.get('SELECT response FROM phase4c_transcripts WHERE campaign=?',campaign).response).research.count,2);
    procedure='reviewer';
    phases.length=0;
    reply=await api('player.turn',{campaign,useModel:true,message:'Then find out with research'});
    assert.match(reply.communication[0].text,/12 arc cells/);
    assert.deepEqual(queries,['relay arc cells','relay arc cells']);
    assert.deepEqual(phases,['grounded_companion_reply','grounded_companion_review','grounded_companion_reply','grounded_companion_review']);
    amount=13;procedure='author';phases.length=0;
    reply=await api('player.turn',{campaign,useModel:true,message:'So how many arc cells does it need?'});
    assert.equal(reply.research.outcome,'sources need corroboration or scope verification');
    assert.ok(reply.communication.every(row=>!row.text.includes('13')));
    assert.equal(phases.includes('grounded_companion_review'),false);
    assert.equal(app.db.observations(campaign).length,0);
    amount=12;procedure='malformed';phases.length=0;
    reply=await api('player.turn',{campaign,useModel:true,message:'Could you double check the relay requirement?'});
    assert.match(reply.communication[0].text,/12 arc cells/);
    assert.equal(queries.at(-1),'Lumen Lane');
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});
test('private inputs and mirror or incompatible version evidence cannot enable public claims',()=>{
  assert.equal(publicTopic('access token abcdef123'),null);
  assert.equal(publicTopic('D:\\saves\\file'),null);
  assert.equal(publicTopic('reward tokens'), 'reward tokens');
  const base={research:true,variantMatched:false,pinned:false,origin:'first',domain:'manual.invalid',lineage:'same manual',
    digest:'one',related:[],fact:'The ordinary prize is unlocked after the third timed arena round.'};
  const evidence=new Map([['a',base],['b',{...base,origin:'second',domain:'mirror.invalid',digest:'different',
    fact:'The ordinary prize unlocks after completing the third timed arena round.'}]]);
  const paragraph={evidence:['a','b'],text:'The ordinary prize unlocks after the third round.'};
  assert.equal(eligibleResearch(paragraph,evidence),false);
  evidence.set('b',{...evidence.get('b'),lineage:'separate witness'});
  assert.equal(eligibleResearch(paragraph,evidence),true);
  assert.equal(eligibleResearch({...paragraph,text:'This patch unlocks the prize after the third round.'},evidence),false);
});

test('whole guide returns promptly, saves a navigable outline and reuses verified sections across restart',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc21-whole-'));
  function readyProvider(){
    const provider=demoProvider(), original=provider.infer.bind(provider);
    provider.infer=async input=>{
      if(input.jsonSchema.name!=='guide_research_outline')return original(input);
      provider.calls++;
      const payload=JSON.parse(input.input[0].content);
      const pick=title=>payload.sources.find(row=>row.locator.section===title)?.id;
      return output({sections:[{group:'First circuit',title:'Depot Dispatch',topic:'Depot Dispatch',sources:[pick('Depot Dispatch')]},
        {group:'Second circuit',title:'Beacon Terrace',topic:'Beacon Terrace',sources:[pick('Beacon Terrace')]}],gaps:['Other regions need coverage.']});
    };
    return provider;
  }
  let holdSecond=true;
  const discover=async(identity,section,options)=>{
    if(section!==demoIdentity.title){
      if(holdSecond&&section==='Beacon Terrace')await delay(10_000,null,{signal:options.signal});
      return demoDiscovery(identity,section);
    }
    const chapters=await Promise.all(['Depot Dispatch','Beacon Terrace'].map(area=>demoDiscovery(identity,area)));
    return {...chapters[0],section,documents:chapters.flatMap(chapter=>chapter.documents.map(doc=>({...doc,
      passages:doc.passages.map(row=>({...row,id:chapter.section+':'+row.id}))})))};
  };
  let provider=readyProvider(),app=await startPhase4C({directory,port:0,provider,guideDiscovery:discover});
  try{
    const profile=app.db.register(player.name,player.passphrase);
    let api=await demoClient(app,player);
    const {id:campaign}=await api('guide.create',{identity:demoIdentity,name:'New game',region:'Depot Dispatch'});
    const started=await approve(api,await api('player.generate',{campaign,scope:'whole',goal:'Explore both circuits',useModel:true}));
    assert.equal(started.state,'outlining');
    const secondStarted=await recent(async()=>{
      const {guide}=await api('guide.whole.status',{campaign});
      return guide?.sections[1]?.state==='researching'?guide:null;
    });
    assert.equal(secondStarted.sections[0].state,'ready');
    await api('campaign.change',{campaign,mode:'audit'});
    assert.deepEqual(await api('player.cancelWork',{id:secondStarted.workId}),{cancelled:true});
    await recent(async()=>{
      const {guide}=await api('guide.whole.status',{campaign});
      return guide?.state==='paused';
    });
    holdSecond=false;
    await api('player.generate',{campaign,scope:'whole',goal:'Explore both circuits',useModel:true});
    const finished=await recent(async()=>{
      const {guide}=await api('guide.whole.status',{campaign});
      return ['complete','paused','source-gap'].includes(guide.state)?guide:null;
    });
    assert.equal(finished.state,'complete',JSON.stringify(finished));
    assert.deepEqual(finished.sections.map(row=>[row.group,row.state,row.published.length]),
      [['First circuit','ready',2],['Second circuit','ready',2]]);
    assert.match(finished.sections[0].reader.route[0].markdown,/blue ribbon/iu);
    assert.equal(finished.sections[0].reader.route[0].references[0].url,'https://guide-fixture-0.invalid/Depot%20Dispatch');
    const {guide:summary}=await api('guide.whole.status',{campaign,summary:true});
    assert.deepEqual(summary.sections[0].reader,{revision:finished.sections[0].reader.revision});
    await api('guide.reading.position',{campaign,mode:'complete',chapter:'Beacon Terrace',readingAnchor:'route-0',offset:-12,top:950});
    const installed=finished.sections.flatMap(row=>row.published);
    assert.equal(new Set(installed).size,4);
    assert.equal(app.db.observations(campaign).length,0);
    assert.equal(provider.calls,5);
    const snapshot=await api('guide.view',{campaign});
    assert.equal(snapshot.campaign.mode,'audit');
    assert.equal(snapshot.wholeGuide.revision,finished.revision);
    assert.ok(snapshot.rows.some(row=>installed.includes(row.id)));
    await app.close();
    provider=readyProvider();app=await startPhase4C({directory,port:0,provider,guideDiscovery:discover});
    api=await demoClient(app,player);
    const repeated=await api('player.generate',{campaign,scope:'whole',goal:'Explore both circuits',useModel:true});
    assert.deepEqual(repeated.sections,finished.sections);
    const restored=await api('guide.view',{campaign});
    assert.equal(restored.position,null);
    await api('campaign.change',{campaign,mode:'complete'});
    const current=await api('guide.view',{campaign});
    assert.equal(current.position.chapter,'Beacon Terrace');
    assert.equal(current.position.readingAnchor,'route-0');
    assert.equal(provider.calls,0);
    assert.equal(app.db.campaign(profile.id,campaign).region,'Depot Dispatch');
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});
