import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startPhase4C } from './server.mjs';
import { demoClient, demoDiscovery, demoIdentity, demoProvider } from './preview.mjs';

const first={name:'Lifecycle rehearsal owner',passphrase:'rehearsal-only-password-one'};
const second={name:'Lifecycle rehearsal second player',passphrase:'rehearsal-only-password-two'};
const identity={title:'Starfall Odyssey',platform:'Windows PC',edition:'Steam',release:'March 3, 2026',
  launcher:'Steam',patch:'Unknown',difficulty:'Standard',dlc:[],mods:[]};
const openGuide=(api,name)=>api('guide.create',{name,identity,region:'The Waking Hall'});
const prep=(api,campaign,action)=>api('guide.lifecycle.prepare',{campaign,action});
const commit=(api,campaign,action,confirmation,extra={},code=200)=>
  api('guide.lifecycle.commit',{campaign,action,confirmation,confirmed:true,...extra},code);

test('confirmed guide restart and deletion isolate both profiles, preserve retained data and retire scoped work',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ggc26-lifecycle-'));
  const app=await startPhase4C({directory:root,port:0,provider:demoProvider()});
  const {db}=app;
  try{
    const owner=db.register(first.name,first.passphrase);
    const peer=db.register(second.name,second.passphrase,owner.id);
    const ownerApi=await demoClient(app,first), peerApi=await demoClient(app,second);
    const {id:old,game}=await openGuide(ownerApi,'My Starfall Route');
    const {id:other}=await openGuide(ownerApi,'Other guide');
    const {id:unrelated}=await openGuide(peerApi,'Second player guide');
    const original=await ownerApi('guide.attachment.upload',{campaign:old,name:'Source Notes.md',
      content:Buffer.from('Notes to review again.').toString('base64')});
    for(const [api,campaign] of [[ownerApi,old],[ownerApi,other],[peerApi,unrelated]])
      await api('observation',{campaign,kind:'inventory',subject:'test receipt',key:randomUUID(),state:'KNOWN',value:3});
    await ownerApi('guide.instructions.save',{campaign:old,scope:'guide',title:'Use landmarks',instruction:'Describe the nearest landmark'});
    await ownerApi('guide.memory',{campaign:old,kind:'preference',subject:'Tone',value:'Short and calm'});
    await ownerApi('guide.memory',{campaign:old,kind:'campaign fact',subject:'Location',value:'Old run exit'});
    await ownerApi('guide.checkpoint.settings',{campaign:old,style:'objective'});
    await ownerApi('guide.library.pin',{campaign:old,pinned:true});
    await ownerApi('guide.location',{campaign:old,region:'The Quiet Engine'});
    const gate=app.queue.gate.forPlayer(owner.id), grant=await gate.approvalDetails();
    await gate.approve(grant,new AbortController().signal);
    const connection=db.setting('phase4b.player.'+owner.id);
    const job=randomUUID();
    db.set('guide.tracker.'+old+'.'+randomUUID(),{job:{id:job}});
    const staged=join(root,'tracker-development',job);
    await mkdir(staged,{recursive:true});
    const fixture=new Uint8Array([4,6,12]);
    await writeFile(join(staged,'sample.bin'),fixture);
    await prep(peerApi,old,'restart').then(()=>assert.fail('another profile prepared a destructive action')).catch(error=>{
      assert.match(error.message,/404/u);
    });
    const dismissed=await prep(ownerApi,old,'delete');
    assert.equal(dismissed.name,'My Starfall Route');
    assert.equal(db.observations(old).length,1);
    await commit(ownerApi,old,'delete',dismissed.id,{confirmed:false},409);
    await commit(ownerApi,old,'restart',dismissed.id,{startingArea:'The Waking Hall'},409);
    const stale=await prep(ownerApi,old,'restart');
    await ownerApi('observation',{campaign:old,kind:'inventory',subject:'later receipt',key:randomUUID(),state:'KNOWN',value:4});
    await commit(ownerApi,old,'restart',stale.id,{startingArea:'The Waking Hall'},409);
    app.queue.control(owner.id,{enabled:true});
    const queued=app.queue.submit(owner.id,old,{activity:'companion',message:'Remember the former checkpoint',background:true});
    const prompt=await prep(ownerApi,old,'restart');
    assert.equal(prompt.startingArea,'The Waking Hall');
    assert.equal(prompt.knownStartingArea,true);
    const fresh=await commit(ownerApi,old,'restart',prompt.id,{startingArea:'The Waking Hall'});
    assert.notEqual(fresh.campaign,old);
    await ownerApi('guide.view',{campaign:old},404);
    await commit(ownerApi,old,'restart',prompt.id,{},404);
    assert.equal(db.get('SELECT id FROM jobs WHERE id=?',queued.id),undefined);
    const guide=await ownerApi('guide.view',{campaign:fresh.campaign});
    assert.equal(guide.campaign.region,'The Waking Hall');
    assert.equal(db.observations(fresh.campaign).length,0);
    assert.equal(db.campaign(owner.id,fresh.campaign).game,game);
    assert.equal((await ownerApi('guide.instructions',{campaign:fresh.campaign})).guide[0].title,'Use landmarks');
    assert.equal(db.setting('guide.checkpoint-policy.'+fresh.campaign).style,'objective');
    assert.deepEqual(await ownerApi('guide.attachment.original',{campaign:fresh.campaign,id:original.id}),
      {name:'Source Notes.md',content:Buffer.from('Notes to review again.').toString('base64')});
    assert.deepEqual(db.all('SELECT kind FROM phase4c_memory WHERE campaign=?',fresh.campaign).map(row=>row.kind),['preference']);
    for(let index=0;index<20&&db.setting('phase4c.tracker-cleanup.'+old);index++)await delay(25);
    await assert.rejects(readFile(join(staged,'sample.bin')),{code:'ENOENT'});
    assert.equal(db.setting('phase4c.tracker-cleanup.'+old),null);
    assert.equal((await ownerApi('guide.library')).pinned[0],fresh.campaign);
    const remove=await prep(ownerApi,fresh.campaign,'delete');
    await commit(ownerApi,fresh.campaign,'delete',remove.id);
    assert.equal(db.get('SELECT id FROM guide_attachments WHERE id=?',original.id),undefined);
    assert.equal((await ownerApi('library')).campaigns[0].id,other);
    assert.equal((await peerApi('library')).campaigns[0].id,unrelated);
    assert.equal(db.observations(other).length,1);
    assert.equal(db.observations(unrelated).length,1);
    assert.deepEqual(db.setting('phase4b.player.'+owner.id),connection);
    assert.equal((await app.queue.gate.forPlayer(owner.id).status()).state,'ready');
    assert.equal(db.profile(peer.id).name,second.name);
    assert.ok(db.game(game));
    assert.deepEqual(db.all('PRAGMA foreign_key_check'),[]);
  }finally{await app.close();await rm(root,{recursive:true,force:true});}
});

test('a provider response arriving after a confirmed restart cannot refill the retired adventure',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc26-retired-work-'));
  let entered, unblock, calls=0;
  const dispatched=new Promise(resolve=>{entered=resolve;});
  const released=new Promise(resolve=>{unblock=resolve;});
  const provider=demoProvider(), infer=provider.infer.bind(provider);
  provider.infer=async input=>{
    calls++;
    entered();
    await released;
    return infer(input);
  };
  const app=await startPhase4C({directory,port:0,provider,guideDiscovery:demoDiscovery});
  try{
    const player=app.db.register(first.name,first.passphrase);
    const api=await demoClient(app,first);
    const {id}=await api('guide.create',{name:'Disposable guide with a delayed draft',region:'Depot Dispatch',identity:demoIdentity});
    const gate=app.queue.gate.forPlayer(player.id);
    await gate.approve(await gate.approvalDetails(),new AbortController().signal);
    const pending=api('player.generate',{campaign:id,section:'Depot Dispatch',useModel:true,workId:randomUUID()})
      .then(value=>({value}),error=>({error}));
    await Promise.race([dispatched,delay(2500).then(()=>{if(!calls)throw Error('No simulated draft dispatched.');})]);
    const prompt=await prep(api,id,'restart');
    const replacement=await commit(api,id,'restart',prompt.id);
    unblock();
    const result=await pending;
    assert.ok(result.error);
    assert.equal(calls,1);
    assert.equal(app.db.get('SELECT id FROM campaigns WHERE id=?',id),undefined);
    assert.equal(app.db.setting('phase4c.generation-current.'+id),null);
    assert.deepEqual(app.db.all('SELECT id FROM objectives WHERE game=?',app.db.campaign(player.id,replacement.campaign).game),[]);
    assert.deepEqual(app.db.observations(replacement.campaign),[]);
    assert.equal((await gate.status()).state,'ready');
  }finally{unblock();await app.close();await rm(directory,{recursive:true,force:true});}
});

