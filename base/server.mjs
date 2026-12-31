// The web server: sessions, addresses, and who gets in.
import { createServer } from 'node:http';
import { mkdir, readFile, copyFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { GuideDB } from './store.mjs';
const COOKIE_MAX_AGE = 400 * 24 * 60 * 60;
import { Catalogue, Research } from './research.mjs';
import { seed, fixtureCampaign } from './seed.mjs';
import { opportunities, auditView, preparation, answer } from './planner.mjs';
import { WorkQueue } from './work.mjs';
import { ModelGate, officialBackend } from './model.mjs';
import { demand, text, decode, json, uid, hash, safeError, SUBSTANTIVE_MODEL } from './contracts.mjs';

const location=fileURLToPath(new URL('.',import.meta.url));
const home=fileURLToPath(new URL('../data/base',import.meta.url));
const assets=new Map([['/',['index.html','text/html']],['/ui.js',['ui.js','text/javascript']],['/style.css',['style.css','text/css']]]);
async function body(request,limit=32_000_000){
  demand(request.headers['content-type']?.split(';')[0]==='application/json','json_required','JSON request required.',415);
  const chunks=[];let bytes=0;
  for await(const chunk of request){bytes+=chunk.length;demand(bytes<=limit,'request_size','Request is too large.',413);chunks.push(chunk);}
  let value;try{value=decode(Buffer.concat(chunks).toString('utf8'));}catch{demand(false,'invalid_json','Request is not valid JSON.');}
  demand(value&&typeof value==='object'&&!Array.isArray(value),'invalid_json','Expected a JSON object.');
  return value;
}
const HELD_KEY='heldStatus';
export async function startBase({directory=home,port=18766,listenHost='127.0.0.1',provider,fetcher,allowedHosts,extend,boundary,seedFixtures=true,
  openAccounts=false,holdAfter=20_000,beatEvery=10_000}={}){
  await mkdir(directory,{recursive:true});
  const db=new GuideDB(join(directory,'development.sqlite'));
  const catalogue=new Catalogue(db);
  if(seedFixtures)seed(db,catalogue);
  const research=new Research(db,catalogue,fetcher,allowedHosts);
  const adapter=provider??officialBackend();
  const extension=extend?.({db,catalogue,research,adapter,directory});
  const cookieName=boundary?.cookieName??extension?.cookieName??'guide-base';
  const cookieFlags='; HttpOnly; SameSite=Strict; Path=/'+(boundary?'; Secure':'');
  const cookie=request=>request.headers.cookie?.split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
  const queue=new WorkQueue(db,extension?.gate??new ModelGate(db,adapter),research,extension?.workflow);
  queue.kick();
  const guard=db.setting('page.key')??randomBytes(32).toString('base64url');
  db.set('page.key',guard);
  let loginWindow=0, loginCount=0;
  const server=createServer(async(req,res)=>{
    const origin=boundary?.origin??'http://127.0.0.1:'+server.address().port;
    res.setHeader('Cache-Control',boundary?'private, no-store':'no-store');
    if(boundary)res.setHeader('CDN-Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Content-Type-Options','nosniff');
    const images=extension?.imageSources?.length?"; img-src 'self' "+extension.imageSources.join(' '):'';
    const connect=extension?.connectSources?.length?"; connect-src 'self' "+extension.connectSources.join(' '):'';
    res.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"+images+connect);
    let held=false,holding=null,beating=null;
    const stopHolding=()=>{clearTimeout(holding);clearInterval(beating);};
    res.once('close',stopHolding);
    const hold=()=>{
      holding=setTimeout(()=>{
        if(res.headersSent||res.writableEnded)return;
        held=true;
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','X-Accel-Buffering':'no'});
        res.write(' ');
        beating=setInterval(()=>{if(!res.writableEnded)res.write(' ');},beatEvery);
      },holdAfter);
    };
    const output=(status,data)=>{
      stopHolding();
      if(held){res.end(json({[HELD_KEY]:status,body:data}));return;}
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(json(data));
    };
    try{
      const privateIdentity=boundary?await boundary.authorize(req):null;
      if(!boundary)demand(req.headers.host==='127.0.0.1:'+server.address().port,'local_only','Use the phase 4 loopback address.',403);
      if(privateIdentity&&extension?.guideProgress&&req.method==='GET'&&/^\/guide-events(?:\?|$)/.test(req.url)){
        const authenticate=()=>{
          const actor=db.authenticate(cookie(req));
          boundary.assertProfile(privateIdentity,actor.name);
          return actor;
        };
        const actor=authenticate();
        const campaign=new URL(req.url,origin).searchParams.get('campaign');
        if(campaign!==null)db.campaign(actor.id,campaign);
        res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no'});
        res.flushHeaders();
        let previous;
        const publish=()=>{
          try{
            if(Date.now()>=privateIdentity.expires){res.end();return;}
            authenticate();
            const update=json(campaign===null?{state:'ready'}:extension.guideProgress(actor.id,campaign));
            if(update!==previous){res.write('event: progress\ndata: '+update+'\n\n');previous=update;}
          }catch{res.end();}
        };
        const interval=setInterval(publish,850);
        const deadline=setTimeout(()=>res.end(),30_000);
        res.once('close',()=>{clearInterval(interval);clearTimeout(deadline);});
        publish();return;
      }
      const added=req.method==='GET'?extension?.assets?.get(req.url)??extension?.pictureAsset?.(req.url):null;
      const coreAsset=(!boundary||req.url==='/style.css')&&assets.has(req.url);
      if(req.method==='GET'&&(added||coreAsset)){
        const [file,mime,decorate]=added??assets.get(req.url);
        const binary=mime.startsWith('image/')||mime==='application/zip';
        let data=await readFile(added?file:join(location,file),binary?undefined:'utf8');
        if(decorate)data=await decorate(data);
        if(mime==='text/html'){
          data=data.replace('__GUIDE_TOKEN__',guard);
          const seen='guide-page='+extension?.pageVersion;
          if(extension?.pageVersion&&!req.headers.cookie?.split(';').some(x=>x.trim()===seen)){
            res.setHeader('Clear-Site-Data','"cache"');
            res.setHeader('Set-Cookie',seen+cookieFlags+'; Max-Age='+COOKIE_MAX_AGE);
          }
        }
        if(mime==='application/zip')res.setHeader('Content-Disposition','attachment; filename="'+req.url.split('/').at(-1)+'"');
        res.writeHead(200,{'Content-Type':mime+(binary?'':'; charset=utf-8')});res.end(data);return;
      }
      const upload=extension?.attachmentUpload&&req.url==='/guide-file';
      demand(req.method==='POST'&&(req.url==='/api'||upload)&&req.headers.origin===origin&&req.headers['x-guide-token']===guard,
        'local_origin','Use the authorized localhost interface.',403);
      const input=await body(req,upload?200_000_000:undefined); const {op}=input;
      demand(!upload||['guide.attachment.upload','guide.device.save','guide.device.memory','guide.trackerBuild.fullSave'].includes(op),'action_unavailable','This address receives guide files only.',404);
      boundary?.assertOperation(input);
      if(op==='bootstrap') {
        const initialized=privateIdentity?db.get('SELECT 1 FROM profiles WHERE name=? COLLATE NOCASE',privateIdentity.name):
          db.get('SELECT 1 FROM profiles LIMIT 1');
        output(200,{initialized:initialized!==undefined,...(privateIdentity?{player:privateIdentity.name}:{})});
        return;
      }
      if(op==='profile.enroll'&&privateIdentity){
        const first=db.get('SELECT id FROM profiles WHERE admin=1');
        output(200,db.register(privateIdentity.name,input.passphrase,first?.id));return;
      }
      if(op==='login'){
        if(Date.now()-loginWindow>60_000){loginCount=0;loginWindow=Date.now();}
        demand(++loginCount<=30,'login_throttled','Wait before trying another profile sign-in.',429);
        if(privateIdentity&&!boundary.isPlayer(input.name))demand(false,'login_unknown_profile',
          'There\'s no guide profile called "'+String(input.name??'').trim().slice(0,60)+'". Check the name.',401);
        const authorized=db.login(input.name,input.passphrase);
        res.setHeader('Set-Cookie',cookieName+'='+authorized.token+cookieFlags+'; Max-Age='+COOKIE_MAX_AGE);
        output(200,{profile:authorized.profile});return;
      }
      if(op==='profile.create'){
        const existing=db.get('SELECT id FROM profiles LIMIT 1');
        // On somebody's own PC anybody at it can make an account, and each one gets this PC's games, trackers and AI.
        if(openAccounts){
          const made=db.register(input.name,input.passphrase,db.get('SELECT id FROM profiles WHERE admin=1')?.id);
          db.run('UPDATE profiles SET admin=1 WHERE id=?',made.id);
          output(200,db.profile(made.id));return;
        }
        if(existing)demand(db.authenticate(cookie(req)).admin,'admin_required','Only the operator can create another profile.',403);
        output(200,db.register(input.name,input.passphrase,existing?db.authenticate(cookie(req)).id:undefined));return;
      }
      const session=cookie(req), actor=db.authenticate(session), p=actor.id;
      if(privateIdentity)boundary.assertProfile(privateIdentity,actor.name);
      const sessionKey=hash(session);
      if(op==='library')res.setHeader('Set-Cookie',cookieName+'='+session+cookieFlags+'; Max-Age='+COOKIE_MAX_AGE);
      if(op!=='logout')hold();
      if(extension?.handle){
        const controller=new AbortController();
        const closed=()=>{if(!res.writableEnded)controller.abort();};
        res.once('close',closed);
        try{
          if(await extension.handle({input,actor,queue,output,sessionKey,signal:controller.signal,signedInAs:privateIdentity?.name??null}))return;
        }finally{res.removeListener('close',closed);}
      }
      if(op==='logout'){
        db.run('DELETE FROM sessions WHERE digest=?',sessionKey);
        res.setHeader('Set-Cookie',cookieName+'='+cookieFlags+'; Max-Age=0');output(200,{ok:true});return;
      }
      if(op==='library'){
        const campaigns=db.all('SELECT id,name,game,character,slot,mode,region,paused FROM campaigns WHERE profile=? ORDER BY rowid DESC',p);
        output(200,{profile:actor,campaigns,games:db.all('SELECT id,identity,knowledge_revision FROM games ORDER BY id').map(row=>({...row,identity:decode(row.identity)})),controls:queue.controls()});
        return;
      }
      if(op==='onboard'){output(200,db.addGame(input.identity));return;}
      if(op==='campaign.create'){
        demand(input.practice!==true||seedFixtures,'fixture_disabled','Practice games are available in the isolated developer preview.',404);
        const c=input.practice===true?fixtureCampaign(db,p,input.game,input.name):null;
        output(200,c??db.addCampaign(p,input));return;
      }
      if(op==='connection.status'||op==='connection.signin'){
        demand(actor.admin,'admin_required','Only the operator can authorize the official runtime.',403);
        const s=op==='connection.signin'?await adapter.signin():await adapter.session();
        output(200,{status:s.status,sharing:Boolean(s.sharing),includedEligibility:Boolean(await adapter.includedProof(s)),model:SUBSTANTIVE_MODEL,reasoning:'high',
          quotaStopped:Boolean(db.setting('subscription.stop')),transport:adapter.kind});return;
      }
      if(op==='settings.jobs'){output(200,queue.control(p,input));return;}
      if(op==='source.register'){output(200,{id:research.register(p,input.game,input)});return;}
      if(op==='source.capture'){output(200,research.capture(p,input.source,input.content));return;}
      if(op==='source.extract'){output(200,{claims:research.extract(p,input.capture,input.records)});return;}
      if(op==='source.compare'){
        demand(actor.admin,'research_access','The structural comparison is restricted to the operator so blind reviewers cannot access the candidate manifest.',403);
        demand(input.categories===undefined||Array.isArray(input.categories),'categories','Supply an array of expected categories.');
        output(200,research.compare(input.game,input));return;
      }
      if(op==='source.alias'){research.alias(p,input.game,input.alias,input.canonical);output(200,{ok:true});return;}
      if(op==='review.start'){output(200,research.blind(p,input.game));return;}
      if(op==='review.seal'){output(200,research.seal(p,input.review,input.findings));return;}
      if(op==='review.promote'){output(200,{id:research.promote(p,input.review,input.claim)});return;}
      if(op==='backup.create'||op==='backup.rehearse'){
        demand(actor.admin,'admin_required','Only the operator can back up the household database.',403);
        const backups=join(directory,'backups');
        if(op==='backup.create'){output(200,{name:await db.snapshot(backups)});return;}
        demand(/^guide-[0-9a-f-]{36}\.sqlite$/.test(input.name??''),'backup_name','Select an existing backup name.');
        const target=join(backups,'restore-'+uid()+'.sqlite');
        await copyFile(join(backups,input.name),target,constants.COPYFILE_EXCL);
        const check=new GuideDB(target);
        try{demand(check.integrity(),'restore_failed','The restored database did not pass integrity checks.',409);
          output(200,{status:'verified-copy',profiles:check.get('SELECT COUNT(*) AS n FROM profiles').n,
            campaigns:check.get('SELECT COUNT(*) AS n FROM campaigns').n,published:check.get('SELECT COUNT(*) AS n FROM publications').n});}
        finally{check.close();}
        return;
      }
      const c=db.campaign(p,input.campaign), id=c.id;
      if(op==='campaign.view'||op==='campaign.continue'){
        const snapshot=opportunities(db,p,id,{full:c.mode!=='interactive'});
        const rows=auditView(snapshot), query=input.query===undefined?'':text(input.query,'Search',200).toLowerCase();
        const references=query?rows.filter(r=>(r.title+' '+r.region).toLowerCase().includes(query)):rows;
        output(200,{campaign:c,game:snapshot.game.identity,rows:references,inventory:snapshot.current,warnings:snapshot.warnings,
          party:preparation(snapshot),history:db.all('SELECT role,kind,body,at FROM history WHERE campaign=? ORDER BY id DESC LIMIT 60',id).reverse()});return;
      }
      if(op==='campaign.change'){output(200,db.change(p,id,input));return;}
      if(op==='campaign.actor'){db.addActor(p,id,input);output(200,{ok:true});return;}
      if(op==='observation'){output(200,db.observe(p,id,input));return;}
      if(op==='defer'||op==='defer.clear'){
        const key=text(input.objective,'Objective');
        demand(db.get('SELECT 1 FROM objectives WHERE game=? AND id=?',c.game,key),'objective_missing','Choose a known objective.');
        db.tx(()=>{
          if(op==='defer.clear')db.run('DELETE FROM deferrals WHERE campaign=? AND objective=?',id,key);
          else {
            const details={reason:text(input.reason,'Deferral reason'),condition:{kind:'flag',key:text(input.condition,'Revisit flag'),value:true}};
            db.run('INSERT INTO deferrals VALUES(?,?,?) ON CONFLICT(campaign,objective) DO UPDATE SET details=excluded.details',id,key,json(details));
          }
          db.history(id,'player',op,op+' '+key);
          db.run('UPDATE campaigns SET revision=revision+1 WHERE id=?',id);
        });output(200,{ok:true});return;
      }
      if(op==='ask'){
        const question=text(input.question,'Question',1000);
        const snapshot=opportunities(db,p,id);
        const reply=answer(snapshot,question);
        if(reply.kind!=='resume'&&c.checkpoint.objective&&!c.checkpoint.interrupted)
          db.change(p,id,{checkpoint:{...c.checkpoint,interrupted:c.checkpoint.objective}});
        db.tx(()=>{db.history(id,'player','question',question);db.history(id,'guide',reply.kind,reply.text);});
        output(200,reply);return;
      }
      if(op==='prepare'){output(200,preparation(opportunities(db,p,id),{xpTarget:input.xpTarget}));return;}
      if(op==='job.submit'){output(202,queue.submit(p,id,input));return;}
      if(op==='job.list'){output(200,queue.status(p,id));return;}
      if(op==='job.get'){output(200,queue.read(p,id,input.job));return;}
      if(op==='job.cancel'){output(200,queue.cancel(p,id,input.job));return;}
      if(op==='plan.publish'){output(200,queue.publish(p,id,input));return;}
      if(op==='metrics'){
        output(200,db.all('SELECT stage,ms,at,detail FROM metrics WHERE campaign=? ORDER BY id DESC LIMIT 300',id).map(r=>({...r,detail:decode(r.detail)})));return;
      }
      if(op==='issue'){
        const category=text(input.category,'Issue category'), detail=text(input.detail,'Issue detail',6000), key=uid();
        const latest=db.get('SELECT id,revision,signature FROM publications WHERE campaign=? ORDER BY at DESC LIMIT 1',id)??null;
        const sources=db.get('SELECT knowledge_revision FROM games WHERE id=?',c.game);
        const recentJob=db.get('SELECT id FROM jobs WHERE campaign=? ORDER BY rowid DESC LIMIT 1',id)??null;
        db.run('INSERT INTO issues VALUES(?,?,?,?,?,?)',key,id,category,detail,json({revision:c.revision,checkpoint:c.checkpoint,latest,sources,recentJob}),Date.now());
        output(200,{id:key});return;
      }
      if(op==='issues'){output(200,db.all('SELECT id,category,detail,at FROM issues WHERE campaign=? ORDER BY at DESC LIMIT 80',id));return;}
      demand(false,'operation_missing','Operation not available.',404);
    }catch(error){
      const info=safeError(error);
      if(info.code==='operation_failed')console.error('Something broke in the app: '+(error?.stack??error));
      if(!res.headersSent||held)output(info.status,{error:info});else res.end();
    }
  });
  await new Promise((ready,reject)=>{server.once('error',reject);server.listen(port,listenHost,ready);});
  async function close(){await new Promise(resolveClose=>server.close(resolveClose));await queue.close();db.close();}
  return {server,db,queue,research,catalogue,close,port:server.address().port};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const app=await startBase({port:process.env.GGC_BASE_PORT?Number(process.env.GGC_BASE_PORT):18766});
  console.log('GuideThreader is listening at http://127.0.0.1:'+app.port+'/');
}
