// Checks who Cloudflare let through, for the server. Not used on one PC.
import { createPublicKey, verify } from 'node:crypto';
import { isIP } from 'node:net';
import { demand } from '../base/contracts.mjs';

const allowed=new Set([
  'bootstrap','profile.enroll','login','logout','library','campaign.view','campaign.change',
  'guide.create','guide.identify','guide.installed','guide.installed.files','guide.installed.pick','guide.device.browse','guide.device.recent','guide.trackerBuild.saveFolder','guide.trackerBuild','guide.trackerBuild.retry','guide.trackerBuild.recheck','guide.trackerBuild.fullSave','guide.trackerBuild.delete','guide.device.link','guide.device.report','guide.device.watch','guide.device.live','guide.device.memory','guide.device.save','guide.lifecycle.prepare','guide.lifecycle.commit','guide.view','guide.location','guide.focus','guide.check','guide.observe','guide.travel','guide.defer',
  'guide.library','guide.edition.open','guide.library.use','guide.library.pin','guide.run.suggest','guide.run.new','guide.run.rename',
  'guide.calibration','guide.calibration.begin','guide.calibration.answer','guide.setup','guide.reading.position',
  'guide.document','guide.messages','guide.instructions','guide.instructions.save','guide.instructions.defaults',
  'guide.checkpoint.settings','guide.memory','guide.research','guide.generation.status','guide.whole.status','guide.reference','guide.audit.report',
  
  'guide.attachment.list','guide.attachment.upload','guide.attachment.process','guide.attachment.review','guide.attachment.unit',
  'guide.attachment.original','guide.attachment.apply','guide.attachment.analysis',
  'guide.journal','guide.ticks','guide.tick','guide.pageBox','guide.work','guide.answerSpeed','guide.turbo','guide.claude','guide.prepareContinue','guide.prepareNext','guide.presentation','player.turnProgress',
  'checklist.summary','checklist.items','checklist.mark','checklist.import','checklist.research','checklist.research.status',
  'player.turn','player.generate','player.prepare','player.cancelWork','companion.confirm','job.get','job.cancel','companion.adopt',
]);
const normalized=value=>typeof value==='string'?value.trim().toLowerCase():'';
const denied=()=>demand(false,'private_access','Sign in through the private guide address.',403);
const parse=value=>JSON.parse(Buffer.from(value,'base64url').toString('utf8'));

const planOperations=new Set(['player.connect','player.approve','player.cancelApproval','player.connectionStatus',
  'player.pair.complete','player.pair.cancel',
  'player.waiting','player.resume','player.discardWaiting',
  'player.revoke','player.disconnect','player.resetQuota']);

export function cloudflareAccess({hostname,team,audience,players},{fetcher=fetch,now=Date.now,planEnabled=false,tunnel='127.0.0.1'}={}){
  demand(isIP(tunnel)===4,'private_configuration','The tunnel address must be an IPv4 address.');
  const fromTunnel=address=>address===tunnel||address==='::ffff:'+tunnel;
  demand(typeof hostname==='string'&&/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(hostname)&&
    typeof team==='string'&&/^[a-z0-9-]+$/.test(team)&&typeof audience==='string'&&/^[a-f0-9]{64}$/.test(audience),
  'private_configuration','Configure an exact private hostname, Cloudflare team and application audience.');
  const roster=new Map((players??[]).map(({email,name})=>[normalized(email),name?.trim()]));
  demand(roster.size===2&&players.length===2&&new Set([...roster.values()].map(normalized)).size===2&&
    [...roster].every(([email,name])=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&name&&name.length<=60),
  'private_configuration','Configure two distinct approved players.');
  const issuer='https://'+team+'.cloudflareaccess.com';
  const origin='https://'+hostname;
  let keys=new Map(), fetched=Number.NEGATIVE_INFINITY, pending;

  async function refresh(){
    const result=await fetcher(issuer+'/cdn-cgi/access/certs',{redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!result.ok)throw Error('Signing keys unavailable');
    const set=await result.json();
    const next=new Map();
    for(const jwk of set.keys??[]){
      if(jwk.kty==='RSA'&&typeof jwk.kid==='string')next.set(jwk.kid,createPublicKey({key:jwk,format:'jwk'}));
    }
    if(!next.size)throw Error('Signing keys unavailable');
    keys=next;
  }
  async function keyFor(id){
    const age=now()-fetched;
    if(pending)await pending;
    else if(age>=300_000||!keys.has(id)&&age>=30_000){
      fetched=now();
      pending=refresh().catch(()=>{keys=new Map();}).finally(()=>{pending=null;});
      await pending;
    }
    return keys.get(id);
  }
  return {
    origin,cookieName:'__Host-ggc-private',
    async authorize(request){
      const headers=request.headers;
      if(!fromTunnel(request.socket.remoteAddress)||headers.host!==hostname||headers['x-forwarded-proto']!=='https'||
        headers['x-forwarded-host']&&headers['x-forwarded-host']!==hostname||headers.origin&&headers.origin!==origin)denied();
      const token=headers['cf-access-jwt-assertion'];
      if(typeof token!=='string'||token.length>12_288||!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token))denied();
      const [header,body,signature]=token.split('.');
      let protectedHeader,claims;
      try{protectedHeader=parse(header);claims=parse(body);}catch{denied();}
      if(protectedHeader?.alg!=='RS256'||typeof protectedHeader.kid!=='string')denied();
      const key=await keyFor(protectedHeader.kid);
      if(!key||!verify('RSA-SHA256',Buffer.from(header+'.'+body),key,Buffer.from(signature,'base64url')))denied();
      const seconds=now()/1000;
      const email=normalized(claims?.email), name=roster.get(email);
      if(!name||claims.iss!==issuer||claims.type!=='app'||!Array.isArray(claims.aud)||!claims.aud.includes(audience)||
        !Number.isFinite(claims.exp)||claims.exp<=seconds||
        claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>seconds))denied();
      return {name,expires:claims.exp*1000};
    },
    assertOperation(input){
      demand((allowed.has(input.op)||planEnabled&&planOperations.has(input.op))&&
        (input.useModel!==true||planEnabled),
        'private_operation','This operation is unavailable on the private development guide.',404);
    },
    isPlayer:name=>[...roster.values()].some(player=>normalized(player)===normalized(name)),
    assertProfile(identity,name){
      if(!this.isPlayer(name))denied();
    },
  };
}
