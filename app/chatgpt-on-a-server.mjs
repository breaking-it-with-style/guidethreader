// The other half of that: the server takes the sign-in and keeps it locked.
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { inheritProviderEvidence } from '../page/provider-evidence.mjs';
import { demand, hash } from '../base/contracts.mjs';
import { pairingPort, receiver } from '../page/pairing-crypto.mjs';

const expiresAfter=5*60_000;
const normalized=value=>typeof value==='string'?value.trim().toLowerCase():'';
const loopback='127.0.0.1';

export function createHostedPlan({players,providerFor,port=18775,remote=false,helperPort=pairingPort,now=Date.now}){
  const identities=new Map(players.map(row=>[normalized(row.name),normalized(row.chatgptEmail??row.email)]));
  const pending=new Map(), active=new Map(), notes=new Map(), adapters=new Map(), providers=new Map();
  const guard=randomBytes(32).toString('base64url');
  let db, server;

  const binding=actor=>identities.get(normalized(actor.name));
  const ownsSession=record=>Boolean(db.get('SELECT 1 FROM sessions WHERE digest=? AND profile=? AND expires>?',
    record.sessionKey,record.actor.id,now()));
  const matches=(actor,session)=>session?.status==='connected'&&normalized(session.identity?.email)===binding(actor);
  const provider=id=>{
    if(!providers.has(id))providers.set(id,providerFor(id));
    return providers.get(id);
  };
  function adapterFor(actor){
    if(adapters.has(actor.id))return adapters.get(actor.id);
    const raw=provider(actor.id);
    const session=async()=>{
      if(active.has(actor.id))return {status:'connecting'};
      const saved=await raw.session();
      if(saved?.status!=='connected'||matches(actor,saved))return saved;
      return {status:'reauth_required'};
    };
    const adapter={...raw,session,
      async signin(){demand(false,'private_setup','Use Connect ChatGPT in the private guide.',409);},
      async infer(input){
        demand(matches(actor,await session()),'sign_in_required','Connect your own ChatGPT account before continuing.',409);
        return raw.infer(input);
      },
    };
    inheritProviderEvidence(adapter,raw);
    adapters.set(actor.id,adapter);
    return adapter;
  }
  async function issue(actor,sessionKey,reconsent,{legacy=false,signal}={}){
    demand(server?.listening&&binding(actor),'private_setup','Connection setup is unavailable.',409);
    demand(!active.has(actor.id),'connection_busy','Connection setup is already in progress.',409);
    for(const [digest,item] of pending)
      if(item.actor.id===actor.id||item.expires<=now())pending.delete(digest);
    if(remote&&!legacy){
      const id=randomUUID(), expires=now()+10*60_000;
      const record={actor,sessionKey,expires,remote:receiver(id),reconsent};
      record.registration=await provider(actor.id).prepareTransfer(signal);
      signal?.throwIfAborted();
      demand(ownsSession(record),'profile_required','Sign in to continue this request.',401);
      demand(!active.has(actor.id),'connection_busy','Connection setup is already in progress.',409);
      for(const [key,item] of pending)if(item.actor.id===actor.id)pending.delete(key);
      pending.set(id,record);
      notes.delete(actor.id);
      const port=typeof helperPort==='function'?helperPort():helperPort;
      return {id,expires,remote:{publicKey:record.remote.publicKey,location:'http://'+loopback+':'+port+'/',reconsent,
        registration:record.registration,
        download:'/guide-pairing/Guide-ChatGPT-Connection-Windows.zip'}};
    }
    const code=randomBytes(13).toString('base64url');
    const expires=now()+expiresAfter;
    pending.set(hash(code),{actor,sessionKey,expires,reconsent});
    return {code,expires,location:'http://'+loopback+':'+server.address().port};
  }
  function markConnected(actor){
    const state='phase4b.player.'+actor.id;
    db.set(state,{...db.setting(state,{}),blocker:null});
    notes.delete(actor.id);
  }
  async function acceptRemote(actor,sessionKey,id,envelope,signal){
    const record=pending.get(id);
    const assertActive=()=>{
      demand(record?.remote&&record.actor.id===actor.id&&record.sessionKey===sessionKey&&record.expires>now()&&ownsSession(record),
        'pairing_expired','This connection request expired. Select Connect ChatGPT to start again.',409);
    };
    assertActive();
    demand(!active.has(actor.id),'connection_busy','Connection setup is already in progress.',409);
    let selected;
    try{selected=record.remote.open(envelope);}
    catch{demand(false,'pairing_invalid','The connection reply did not match this setup. Start a fresh connection.',409);}
    demand(!record.registration||selected?.clientId===record.registration.clientId,'pairing_registration',
      'The helper returned a different ChatGPT registration. Start a fresh connection from this guide.',409);
    const controller=new AbortController(), combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal;
    const operation={controller,sessionKey,id};
    pending.delete(id);
    active.set(actor.id,operation);
    operation.promise=(async()=>{
      try{
        const verified=await provider(actor.id).acceptTransfer(selected,binding(actor),
          {signal:combined,allowReconnect:true,assertActive});
        demand(matches(actor,verified)&&verified.sharing,'pairing_permission','The selected account has yet to enable plan use.',409);
        markConnected(actor);
      }finally{active.delete(actor.id);}
    })();
    await operation.promise;
  }
  function discardRemote(actor,sessionKey,id){
    const record=pending.get(id);
    if(record?.remote&&record.actor.id===actor.id&&record.sessionKey===sessionKey)pending.delete(id);
    const operation=active.get(actor.id);
    if(operation?.id===id&&operation.sessionKey===sessionKey)operation.controller.abort();
  }
  async function complete(record,signal){
    try{
      const raw=provider(record.actor.id);
      const verified=await raw.signin({reconsent:record.reconsent,signal});
      signal.throwIfAborted();
      if(!matches(record.actor,verified)){
        await raw.disconnect();
        notes.set(record.actor.id,'The connected account did not match this player. Start again with your own ChatGPT account.');
        return;
      }
      markConnected(record.actor);
    }catch{
      if(!signal.aborted)notes.set(record.actor.id,'Sign-in did not finish. Check the development PC and request a new setup code if needed.');
    }finally{active.delete(record.actor.id);}
  }
  const setupPage=(message,form=false)=>'<!doctype html><html lang="en"><meta charset="utf-8"><title>GuideThreader · Connect ChatGPT</title>'+
    '<main><h1>Connect ChatGPT for your guide</h1><p>'+message+'</p>'+
    (form?'<form method="post"><input type="hidden" name="guard" value="'+guard+'">'+
      '<label>Guide setup code <input name="code" maxlength="32" autocomplete="off" required></label> '+
      '<button>Continue to ChatGPT</button></form>':'')+'</main></html>';
  async function start(store){
    db=store;
    server=createServer(async(req,res)=>{
      const local='http://'+loopback+':'+server.address().port;
      res.setHeader('Cache-Control','no-store');
      res.setHeader('Referrer-Policy','same-origin');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
      const send=(status,message,form=false)=>{
        res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});res.end(setupPage(message,form));
      };
      try{
        if(req.socket.remoteAddress!==loopback||req.headers.host!==local.slice(7)||req.url!=='/'){
          send(403,'Open the setup address directly on the development PC.');return;
        }
        if(req.method==='GET'){send(200,'Enter the one-time setup code from your signed-in private guide.',true);return;}
        if(req.method!=='POST'||req.headers.origin!==local||
          req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded'){
          send(403,'This browser blocked direct setup. Return to the guide and use the Windows connection helper.',true);return;
        }
        let body='';
        for await(const chunk of req){
          body+=chunk.toString();
          if(body.length>512){send(413,'The setup code is too long.');return;}
        }
        const fields=new URLSearchParams(body);
        const code=fields.get('code')?.trim()??'';
        const digest=hash(code), record=pending.get(digest);
        if(fields.get('guard')!==guard||!/^[\w-]{18}$/.test(code)||!record||record.expires<=now()||
          !ownsSession(record)||active.has(record.actor.id)){
          send(403,'This setup code expired or was already used. Request a new one from your guide.',true);return;
        }
        pending.delete(digest);
        const controller=new AbortController();
        const operation={controller,sessionKey:record.sessionKey};
        active.set(record.actor.id,operation);
        send(202,'Continue in the ChatGPT sign-in tab that opens on this PC. Then return to your private guide and select Refresh connection.');
        operation.promise=complete(record,controller.signal);
      }catch{if(!res.headersSent)send(500,'Setup could not start. Request a fresh code from your guide.');else res.end();}
    });
    await new Promise((done,fail)=>{server.once('error',fail);server.listen(port,loopback,done);});
    return server.address().port;
  }
  async function close(){
    pending.clear();
    if(server?.listening)await new Promise(done=>server.close(done));
    const operations=[...active.values()];
    for(const operation of operations)operation.controller.abort();
    await Promise.allSettled(operations.map(operation=>operation.promise));
  }
  function endSession(sessionKey){
    for(const [digest,entry] of pending)if(entry.sessionKey===sessionKey)pending.delete(digest);
    for(const operation of active.values())if(operation.sessionKey===sessionKey)operation.controller.abort();
  }
  function endPlayer(actor){
    for(const [digest,entry] of pending)if(entry.actor.id===actor.id)pending.delete(digest);
    active.get(actor.id)?.controller.abort();
  }
  return {start,close,issue,acceptRemote,discardRemote,adapterFor,endSession,endPlayer,note:actor=>notes.get(actor.id)};
}
