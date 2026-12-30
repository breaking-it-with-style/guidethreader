import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import assert from 'node:assert/strict';
import test from 'node:test';
import { startPrivateDevelopment } from '../app/own-server.mjs';
import { cloudflareAccess } from '../app/cloudflare-access.mjs';
import { demoDiscovery, demoIdentity, demoProvider } from '../app/demo.mjs';

const hostname='guides.example.test',origin='https://'+hostname,team='private-example',audience='a'.repeat(64);
const issuer='https://'+team+'.cloudflareaccess.com';
const first={email:'first@example.test',name:'First player'};
const second={email:'second@example.test',name:'Second player'};
const passphrase='local test passphrase';
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const keys=[{...publicKey.export({format:'jwk'}),kid:'test-key'}];
const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
const issue=(email,claims={})=>{
  const header=encode({alg:'RS256',kid:'test-key'});
  const body=encode({email,type:'app',iss:issuer,aud:[audience],exp:Date.now()/1000+300,...claims});
  return header+'.'+body+'.'+sign('RSA-SHA256',Buffer.from(header+'.'+body),privateKey).toString('base64url');
};

function sender(port){
  return function send(token,{path='/companion',data,session,guard,override={},event=false}={}){
    return new Promise((done,fail)=>{
      const body=data?JSON.stringify(data):null;
      const headers={host:hostname,'x-forwarded-proto':'https',...(token?{'cf-access-jwt-assertion':token}:{}),
        ...(session?{cookie:session}:{}),...(body?{origin,'content-type':'application/json','content-length':Buffer.byteLength(body),'x-guide-token':guard}:{}),...override};
      const req=request({host:'127.0.0.1',port,path,method:body?'POST':'GET',headers},res=>{
        res.setEncoding('utf8');
        let text='';
        res.on('data',chunk=>{
          text+=chunk;
          if(event&&text.includes('\n\n')){
            done({status:res.statusCode,headers:res.headers,text});
            res.destroy();
          }
        });
        res.on('end',()=>done({status:res.statusCode,headers:res.headers,text,json:()=>JSON.parse(text)}));
      });
      req.on('error',fail);req.end(body);
    });
  };
}

test('private development requires signed Access and a matching guide session without exposing owner operations',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc-private-test-'));
  let keyRequests=0;
  const helperArchive=join(directory,'fixture.zip');
  await writeFile(helperArchive,'pairing helper fixture');
  const app=await startPrivateDevelopment({directory,port:0,helperArchive,config:{hostname,team,audience,players:[first,second]},
    accessOptions:{fetcher:async(url,options)=>{
      assert.equal(url,issuer+'/cdn-cgi/access/certs');
      assert.equal(options.redirect,'error');
      keyRequests++;
      return Response.json({keys});
    }}});
  const firstToken=issue(first.email),secondToken=issue(second.email);
  const send=sender(app.port);
  try{
    assert.equal((await send(null)).status,403);
    assert.equal((await send(firstToken,{override:{'x-forwarded-proto':'http'}})).status,403);
    assert.equal((await send(firstToken,{override:{'x-forwarded-host':'unexpected.test'}})).status,403);
    assert.equal((await send(issue(first.email,{aud:['b'.repeat(64)]}))).status,403);
    assert.equal((await send(issue(first.email,{exp:1}))).status,403);
    assert.equal((await send(issue('stranger@example.test'))).status,403);
    assert.equal((await send(firstToken.slice(0,-4)+'aaaa')).status,403);
    const page=await send(firstToken);
    assert.equal(page.status,200);
    assert.match(page.text,/data-private-guide="true"/);
    assert.doesNotMatch(page.text,/data-preview|guide-demo-only/);
    assert.equal(page.headers['cache-control'],'private, no-store');
    assert.equal(page.headers['cdn-cache-control'],'no-store');
    assert.equal((await send(firstToken,{path:'/ui.js'})).status,403);
    const downloadPath='/guide-pairing/Guide-ChatGPT-Connection-Windows.zip';
    assert.equal((await send(null,{path:downloadPath})).status,403);
    const download=await send(secondToken,{path:downloadPath});
    assert.equal(download.status,200);
    assert.equal(download.headers['content-type'],'application/zip');
    assert.match(download.headers['content-disposition'],/^attachment;/);
    assert.equal(download.text,'pairing helper fixture');
    const guard=page.text.match(/name="guide-token" content="([^"]+)"/)[1];
    const post=(token,op,input={},session,override)=>send(token,{path:'/api',data:{op,...input},guard,session,override});
    assert.equal((await post(firstToken,'bootstrap',{},null,{origin:'https://wrong.test'})).status,403);
    assert.equal((await send(firstToken,{path:'/api',data:{op:'bootstrap'},guard:'wrong'})).status,403);
    assert.equal((await post(firstToken,'profile.create',{name:'Third player',passphrase})).status,404);
    assert.equal((await post(firstToken,'library')).status,401);
    for(const [player,token] of [[first,firstToken],[second,secondToken]]){
      assert.deepEqual((await post(token,'bootstrap')).json(),{initialized:false,player:player.name});
      assert.equal((await post(token,'profile.enroll',{name:'Ignored input',passphrase})).json().name,player.name);
    }
    const wrong=await post(firstToken,'login',{name:second.name,passphrase:'not-the-right-phrase'});
    assert.equal(wrong.status,401);
    assert.match(wrong.json().error.message,/passphrase isn't right for Second player/);
    const unknown=await post(firstToken,'login',{name:'Secnd playr',passphrase});
    assert.equal(unknown.status,401);
    assert.match(unknown.json().error.message,/no guide profile called "Secnd playr"/);
    const visiting=(await post(firstToken,'login',{name:'  second PLAYER ',passphrase})).headers['set-cookie'][0].split(';')[0];
    assert.equal((await post(firstToken,'library',{},visiting)).json().profile.name,second.name,'the other player\'s guide, opened from this sign-in');
    assert.equal((await post(firstToken,'logout',{},visiting)).status,200);
    const login=await post(firstToken,'login',{name:first.name,passphrase});
    const cookie=login.headers['set-cookie'][0];
    assert.match(cookie,/^__Host-ggc-private=/);
    assert.match(cookie,/HttpOnly; SameSite=Strict; Path=\/; Secure/);
    const ownerSession=cookie.split(';')[0];
    assert.equal((await post(secondToken,'profile.create',{name:'Third player',passphrase},ownerSession)).status,404);
    assert.equal((await post(firstToken,'connection.signin',{},ownerSession)).status,404);
    assert.equal((await post(firstToken,'player.turn',{useModel:true},ownerSession)).status,404);
    const campaign=(await post(firstToken,'guide.create',{name:'First private guide',region:'Depot',
      identity:{title:'Private fixture',platform:'Test',release:'1',edition:'Test',patch:'1',difficulty:'Standard',dlc:[],mods:[]}},ownerSession)).json();
    assert.ok(campaign.id,campaign.error?.message);
    const bob=(await post(secondToken,'login',{name:second.name,passphrase})).headers['set-cookie'][0].split(';')[0];
    assert.equal((await post(secondToken,'guide.view',{campaign:campaign.id},bob)).status,404);
    assert.equal((await post(secondToken,'library',{},bob)).json().campaigns.length,0);
    assert.equal((await post(firstToken,'library',{},ownerSession)).json().campaigns[0].id,campaign.id);
    const streamPath='/guide-events?campaign='+campaign.id;
    assert.equal((await send(null,{path:streamPath,session:ownerSession})).status,403);
    assert.equal((await send(firstToken,{path:streamPath})).status,401);
    assert.equal((await send(secondToken,{path:streamPath,session:bob})).status,404);
    const stream=await send(firstToken,{path:streamPath,session:ownerSession,event:true});
    assert.equal(stream.status,200);
    assert.match(stream.headers['content-type'],/^text\/event-stream/);
    assert.equal(stream.headers['cache-control'],'private, no-store');
    assert.match(stream.text,/event: progress\ndata: null\n\n/);
    assert.equal(keyRequests,1);
  }finally{await app.close();}
});

test('a hosted player pairs on loopback and approves only their own mock model use',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc-private-plan-'));
  const mock=demoProvider(), accounts=new Map(), choices=new Map(), signins=[], stateOverrides=new Map();
  const app=await startPrivateDevelopment({directory,port:0,config:{hostname,team,audience,players:[first,second]},
    guideDiscovery:demoDiscovery,isolatedDevelopment:true,directConversation:false,accessOptions:{fetcher:async()=>Response.json({keys})},
    hostedPlan:{port:0,providerFor:id=>{
      const raw=mock.forProfile(id);
      const snapshot=raw.session.bind(raw);
      raw.connected=false;
      raw.session=async()=>({...await snapshot(),identity:{email:choices.get(id)},...stateOverrides.get(id)});
      raw.signin=async()=>{signins.push(id);raw.connected=true;return raw.session();};
      accounts.set(id,raw);
      return raw;
    }}});
  const send=sender(app.port);
  try{
    const page=await send(issue(first.email));
    assert.match(page.text,/data-private-plan="true"/);
    const guard=page.text.match(/name="guide-token" content="([^"]+)"/)[1];
    const signInGuide=async player=>{
      const token=issue(player.email);
      let session;
      const post=(op,input={})=>send(token,{path:'/api',data:{op,...input},guard,session});
      const id=(await post('profile.enroll',{passphrase})).json().id;
      choices.set(id,player.email);
      const login=async()=>{session=(await post('login',{name:player.name,passphrase})).headers['set-cookie'][0].split(';')[0];};
      await login();
      return {id,post,login};
    };
    const alice=await signInGuide(first), bob=await signInGuide(second);
    assert.equal((await alice.post('guide.edition.open',{id:'no-such-guide'})).status,404);
    const campaign=(await alice.post('guide.create',{name:'Lantern Post test guide',region:'Depot Dispatch',identity:demoIdentity})).json();
    const requested={campaign:campaign.id,section:'Depot Dispatch',useModel:true};
    const {id:instruction}= (await alice.post('guide.instructions.save',{campaign:campaign.id,scope:'guide',title:'Show the exit',
      area:'Depot Dispatch',instruction:'Give the exit before optional stops.'})).json();
    const response=await alice.post('player.generate',requested);
    const setup=response.json().setup;
    const waiting=response.json().waiting;
    assert.equal(waiting.label,'Depot Dispatch');
    assert.equal(waiting.kind,'guide');
    assert.equal((await bob.post('player.waiting',requested)).status,404);
    assert.equal((await alice.post('player.generate',{...requested,section:'Other section'})).json().error.code,'waiting_exists');
    assert.equal(setup.location,'http://127.0.0.1:'+app.setupPort);
    assert.deepEqual(signins,[]);
    assert.equal(accounts.get(alice.id).calls,0);
    const setupPage=await (await fetch(setup.location)).text();
    const setupGuard=setupPage.match(/name="guard" value="([^"]+)"/)[1];
    const submit=async(code,from=setup.location)=>fetch(setup.location,{method:'POST',headers:{origin:from},
      body:new URLSearchParams({guard:setupGuard,code})});
    assert.equal((await submit(setup.code,'https://wrong.example')).status,403);
    assert.equal((await submit(setup.code)).status,202);
    assert.equal((await submit(setup.code)).status,403);
    assert.deepEqual(signins,[alice.id]);
    assert.equal((await bob.post('player.connectionStatus')).json().state,'connect_required');
    assert.equal((await bob.post('player.generate',requested)).status,404);
    assert.equal((await alice.post('logout')).status,200);
    await alice.login();
    assert.deepEqual((await alice.post('player.waiting',requested)).json().waiting,waiting);
    const approval=(await alice.post('player.resume',{campaign:campaign.id,id:waiting.id})).json().approval;
    assert.equal(approval.confirmSettings,true);
    assert.equal(accounts.get(alice.id).calls,0);
    const result=await alice.post('player.approve',{id:approval.id});
    assert.equal(result.status,200,result.text);
    assert.ok(result.json().published?.length>0,result.text);
    assert.ok(result.json().customizations.rows.some(row=>row.id===instruction));
    assert.equal((await alice.post('player.waiting',requested)).json().waiting,null);
    assert.equal((await alice.post('player.resume',{campaign:campaign.id,id:waiting.id})).status,409);
    assert.equal(accounts.get(alice.id).calls,2);
    const objective=result.json().published[0];
    assert.equal((await alice.post('guide.focus',{campaign:campaign.id,objective})).status,200);
    const foreground=await alice.post('player.turn',{campaign:campaign.id,message:'continue',useModel:true});
    assert.equal(foreground.status,200,foreground.text);
    assert.equal(foreground.json().approval,undefined);
    assert.equal(foreground.json().checkpoint,objective);
    assert.equal(foreground.json().plan?.actions[0]?.id,objective);
    assert.equal(foreground.json().model,'gpt-6.2-sol');
    assert.equal(foreground.json().effort,'high');
    assert.equal(accounts.get(alice.id).calls,4);
    assert.deepEqual(signins,[alice.id]);
    const settings=(await alice.post('player.connectionStatus')).json().settings;
    assert.deepEqual([settings.basis,settings.cap,settings.creditsDisabled],['player_attested',90,true]);
    stateOverrides.set(alice.id,{status:'reauth_required',error:{code:'storage_decryption_failed'}});
    const stored=(await alice.post('player.connectionStatus')).json();
    assert.equal(stored.state,'connection_uncertain');
    assert.equal(stored.issue,'storage');
    stateOverrides.set(alice.id,{status:'reauth_required',error:{code:'refresh_token_expired'}});
    const expired=(await alice.post('player.connectionStatus')).json();
    assert.equal(expired.issue,'expired');
    stateOverrides.delete(alice.id);
    assert.equal((await alice.post('player.connectionStatus')).json().state,'ready');
    choices.set(bob.id,first.email);
    const wrong=(await bob.post('player.connect')).json().setup;
    assert.equal((await submit(wrong.code)).status,202);
    const other=(await bob.post('player.connectionStatus')).json();
    assert.equal(other.state,'connect_required');
    assert.match(other.note,/did not match/);
    assert.equal(accounts.get(bob.id).calls,0);
    assert.equal((await alice.post('connection.signin')).status,404);
  }finally{await app.close();}
});

test('the app trusts only the address its tunnel connects from, and still checks every Access sign-in', async () => {
  const config = { hostname, team, audience, players: [first, second] };
  const fetcher = async () => Response.json({ keys });
  const asked = (address, token = issue(first.email)) => ({ socket: { remoteAddress: address },
    headers: { host: hostname, 'x-forwarded-proto': 'https', 'cf-access-jwt-assertion': token } });
  const server = cloudflareAccess(config, { fetcher, tunnel: '10.20.30.206' });
  assert.ok(await server.authorize(asked('10.20.30.206')), 'the tunnel container gets through with a real sign-in');
  assert.ok(await server.authorize(asked('::ffff:10.20.30.206')));
  for (const address of ['127.0.0.1', '10.20.30.99', '10.20.30.208'])
    await assert.rejects(server.authorize(asked(address)), address + ' is not the tunnel');
  await assert.rejects(server.authorize(asked('10.20.30.206', 'not.a.token')), 'the tunnel still needs a valid sign-in');
  const pc = cloudflareAccess(config, { fetcher });
  assert.ok(await pc.authorize(asked('127.0.0.1')));
  await assert.rejects(pc.authorize(asked('10.20.30.206')));
  assert.throws(() => cloudflareAccess(config, { fetcher, tunnel: 'proxy.home' }), /IPv4/u);
});
