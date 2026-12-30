import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startApp } from '../app/server.mjs';
import { addDeparturePreview, demoClient, demoDiscovery, demoIdentity, demoName, demoPassphrase, demoProvider, departureSetting } from '../app/demo.mjs';
import { reviewSection } from '../app/guide-generation.mjs';
import { hash } from '../base/contracts.mjs';

test('standing guide settings reach a fresh next turn, apply at departure and invalidate preparation independently',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc-instruction-'));
  const researchPackets=[], authorPackets=[];
  let app;
  const start=async()=>{
    const provider=demoProvider();
    const infer=provider.infer.bind(provider);
    provider.infer=async payload=>{
      if(payload.jsonSchema.name==='grounded_companion_reply'){
        authorPackets.push(payload.input.flatMap(item=>JSON.parse(item.content).records??[]));
      }
      return infer(payload);
    };
    return await startApp({directory,provider,port:0,directConversation:false,guideDiscovery:async(identity,section,options)=>{
      researchPackets.push(options.customizations);
      return demoDiscovery(identity,section);
    }});
  };
  try{
    app=await start();
    const owner=app.db.register(demoName,demoPassphrase);
    app.db.register('Other player','fixture-player-pass',owner.id);
    let api=await demoClient(app);
    const original=await addDeparturePreview(app,api);
    const another=await api('guide.create',{identity:demoIdentity,name:'Independent guide',region:'Depot Dispatch'});
    const other=await demoClient(app,{name:'Other player',passphrase:'fixture-player-pass'});
    const otherAdventure=await other('guide.create',{identity:{...demoIdentity,edition:'Departure demonstration'},
      name:'My crossing',region:'Stone Bridge'});
    const answer=await api('player.turn',{campaign:original.id,message:departureSetting,useModel:true});
    assert.match(answer.text,/Saved/);
    assert.equal(answer.confirmation,undefined);
    const initial=await api('guide.instructions',{campaign:original.id});
    assert.equal(initial.active[0].occasion,'departure');
    const first=await api('player.turn',{campaign:original.id,message:'next',useModel:false});
    assert.match(first.customizations.rows[0].guidance.text,/Level 8/);
    await api('guide.check',{campaign:original.id,key:randomUUID(),objective:'lantern.north-exit',stage:'completed',done:true,expected:null});
    await api('guide.location',{campaign:original.id,region:'Stone Bridge'});
    for(let i=0;i<35;i++)await api('player.turn',{campaign:original.id,message:'Hello!',useModel:false});
    const personal=await api('guide.instructions.save',{campaign:original.id,scope:'personal',title:'Route notes',
      instruction:'Use short directions beside the full route.'});
    assert.equal((await api('guide.instructions',{campaign:another.id})).active.length,0);
    await api('guide.instructions.defaults',{campaign:another.id,enabled:true});
    assert.deepEqual((await api('guide.instructions',{campaign:another.id})).active.map(row=>row.id),[personal.id]);
    const override=await api('guide.instructions.save',{campaign:another.id,scope:'guide',overrides:personal.id,title:'Route notes',
      instruction:'Use full landmark names.'});
    assert.deepEqual((await api('guide.instructions',{campaign:another.id})).active.map(row=>row.id),[override.id]);
    await api('guide.instructions.save',{campaign:another.id,scope:'guide',id:override.id,expected:1,state:'removed'});
    assert.deepEqual((await api('guide.instructions',{campaign:another.id})).active.map(row=>row.id),[personal.id]);
    assert.equal((await other('guide.instructions',{campaign:otherAdventure.id})).active.length,0);
    await other('guide.instructions',{campaign:original.id},404);
    await app.close();
    app=await start();
    api=await demoClient(app);
    await api('campaign.change',{campaign:original.id,mode:'interactive'});
    await api('guide.focus',{campaign:original.id,objective:'lantern.bridge-exit'});
    const request=await api('player.turn',{campaign:original.id,message:'next',useModel:true});
    const next=await api('player.approve',{id:request.approval.id});
    const id=initial.active[0].id;
    assert.equal(next.customizations.rows[0].id,id);
    assert.match(next.customizations.rows[0].guidance.text,/Level 12/);
    assert.ok(next.manifest.required.includes('guide-instruction:'+id));
    assert.ok(authorPackets[0].some(row=>row.key==='guide-instruction:'+id&&row.value.applicability==='applies'));
    assert.equal((await api('player.generate',{campaign:original.id,section:'Stone Bridge',useModel:false})).customizations.rows[0].id,id);
    assert.equal(researchPackets.at(-1).rows[0].id,id);
    await api('settings.jobs',{enabled:true});
    const job=await api('player.prepare',{campaign:original.id,message:'next',useModel:false});
    for(let i=0;i<50;i++){
      if(app.db.get('SELECT status FROM jobs WHERE id=?',job.id).status==='DONE')break;
      await delay(15);
    }
    assert.equal(app.db.get('SELECT status FROM jobs WHERE id=?',job.id).status,'DONE');
    const edit=await api('guide.instructions.save',{campaign:original.id,scope:'guide',id,expected:1,state:'disabled'});
    assert.equal(edit.revision,2);
    await api('companion.adopt',{campaign:original.id,job:job.id},409);
    assert.equal((await api('player.turn',{campaign:original.id,message:'next',useModel:false})).customizations,undefined);
    await api('campaign.change',{campaign:original.id,mode:'audit'});
    const audit=await api('guide.view',{campaign:original.id});
    assert.equal(audit.rows.find(row=>row.id==='lantern.north-exit').status.state,'COMPLETE');
    assert.equal(audit.rows.find(row=>row.id==='lantern.bridge-exit').status.state,'ELIGIBLE');
    assert.deepEqual((await api('guide.instructions',{campaign:original.id})).history.filter(row=>row.id===id).map(row=>row.state),['disabled','active']);
    await api('guide.instructions.save',{campaign:original.id,scope:'guide',id,expected:2,state:'active'});
    const missing=(await api('guide.view',{campaign:original.id})).rows.find(row=>row.id==='lantern.ford-exit').customizations.rows[0];
    assert.equal(missing.status,'needs verified guidance');
    assert.equal(missing.guidance,undefined);
  }finally{if(app)await app.close();await rm(directory,{recursive:true,force:true});}
});

test('separate review can accept a single definitive publisher origin for the matching installation',async()=>{
  const study=await demoDiscovery(demoIdentity,'Harbor Approach');
  study.documents.splice(1);
  const doc=study.documents[0];
  const fields=['objective','route','access','completion','resources'];
  doc.authority={kind:'pinned publisher data',installation:demoIdentity};
  doc.passages.forEach((row,index)=>row.authoritativeFields=[fields[index]]);
  const provider=demoProvider();
  const raw=await provider.infer({jsonSchema:{name:'guide_section_draft'},input:[{content:JSON.stringify({game:demoIdentity,section:study.section})}]});
  const [draft]=JSON.parse(raw.text).objectives;
  const key='researched-'+hash(['harbor approach','enter through the harbor wicket']).slice(0,22);
  const verdict={key,applicability:'verified',editionEvidence:['demo-0-0-0']};
  verdict.fields=fields.map((field,index)=>({field,verdict:'supported',evidence:['demo-0-0-'+index]}));
  const accepted=reviewSection([draft],[verdict],study,new Set());
  assert.equal(accepted.published[0].reviewBasis,'definitive publisher evidence');
  doc.passages[2].authoritativeFields=[];
  assert.equal(reviewSection([draft],[verdict],study,new Set()).published.length,0);
});
