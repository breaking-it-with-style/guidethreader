// Opens web pages for all of them. Keeps to robots.txt and never touches private addresses.
import { demand, hash, json, normalize } from '../base/contracts.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';

const service='GuideThreader/4C (bounded source extraction)';
const nativeFetch=fetch;
const allow=new Set([
  'api.github.com','raw.githubusercontent.com','strategywiki.org','en.wikibooks.org','www.pcgamingwiki.com','store.steampowered.com',
]);
const nextFetch=new Map();
const slug=value=>normalize(value).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const humanKey=value=>value.replace(/^\d+[_-]/,'').replace(/[_-]/g,' ');
const clean=value=>value.replace(/<[^>]+>/g,' ').replace(/&(?:nbsp|#160);/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"')
  .replace(/&(?:ndash|mdash|#8211|#8212);/g,'-').replace(/\s+/g,' ').trim();
const range=(start,end)=>'L'+start+(end&&end!==start?'-L'+end:'');
const typed=(objective,field,value,locator)=>({objective,field,value,locator});

function robotsPolicy(source,path) {
  const groups=[];
  let names=[],rules=[],seconds=null;
  for(const line of source.split(/\r?\n/)){
    const found=line.split('#')[0].match(/^\s*(user-agent|allow|disallow|crawl-delay)\s*:\s*(.*?)\s*$/i);
    if(!found)continue;
    const field=found[1].toLowerCase(),value=found[2];
    if(field==='user-agent'){
      if(rules.length||seconds!==null){groups.push({names,rules,seconds});names=[];rules=[];seconds=null;}
      names.push(value.toLowerCase());
    }else if(field==='crawl-delay'){
      if(/^\d+(?:\.\d+)?$/u.test(value))seconds=Number(value);
    }else if(value){
      const terminal=value.endsWith('$');
      const re=(terminal?value.slice(0,-1):value).split('*').map(part=>
        [...part].map(c=>'\\^$.*+?()[]{}|'.includes(c)?'\\'+c:c).join('')).join('.*');
      rules.push({length:value.length,allow:field==='allow',matches:new RegExp('^'+re+(terminal?'$':''))});
    }
  }
  if(names.length)groups.push({names,rules,seconds});
  const rank=g=>Math.max(0,...g.names.map(name=>name==='*'?1:service.toLowerCase().includes(name)?name.length+1:0));
  const best=Math.max(0,...groups.map(rank));
  const allowedGroups=best?groups.filter(group=>rank(group)===best):[];
  const matching=allowedGroups.flatMap(g=>g.rules).filter(r=>r.matches.test(path))
    .sort((a,b)=>b.length-a.length||Number(b.allow)-Number(a.allow));
  return {permit:matching[0]?.allow!==false,seconds:Math.max(0,...allowedGroups.map(group=>group.seconds??0))};
}

function publicAddress(address,family){
  if(family===4){
    const [a,b,c]=address.split('.').map(Number);
    return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&b===168||a===100&&b>=64&&b<=127||
      a===192&&(b===0&&[0,2].includes(c)||b===88&&c===99)||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113);
  }
  const value=address.toLowerCase();
  if(value.startsWith('::ffff:'))return /^\d+\.\d+\.\d+\.\d+$/u.test(value.slice(7))&&publicAddress(value.slice(7),4);
  return /^[23]/u.test(value)&&!/^200[12]:(?:db8:|0:|:)/u.test(value)&&!value.startsWith('2002:');
}
const resolvePublic=name=>lookup(name,{all:true,verbatim:true});
export async function isPublicHost(hostname,{resolve=name=>lookup(name,{all:true,verbatim:true})}={}){
  if(isIP(hostname)||!/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/iu.test(hostname)||
    /(?:^|\.)(?:localhost|local|internal|lan|home|corp|intranet|arpa|test|invalid)$/iu.test(hostname))return false;
  let addresses;
  try{addresses=await resolve(hostname);}catch{return false;}
  return addresses.length>0&&addresses.every(({address,family})=>publicAddress(address,family));
}

function publicFetch(url,{headers,signal}){
  return new Promise((resolve,reject)=>{
    const request=httpsRequest(url,{agent:false,headers,signal,lookup(host,options,done){
      resolvePublic(host).then(addresses=>{
        demand(addresses.length&&addresses.every(({address,family})=>publicAddress(address,family)),
          'source_not_permitted','This source did not resolve to public addresses.',403);
        if(options.all)done(null,addresses);
        else done(null,addresses[0].address,addresses[0].family);
      }).catch(done);
    }},response=>{
      const status=response.statusCode;
      const hasBody=![204,205,304].includes(status);
      if(!hasBody)response.resume();
      resolve(new Response(hasBody?Readable.toWeb(response):null,{status,headers:response.headers}));
    });
    request.once('error',reject);
    request.end();
  });
}

export class BoundedSources {
  constructor(fetcher=fetch,{limit=8,publicHost=isPublicHost}={}){
    this.fetcher=fetcher===nativeFetch?publicFetch:fetcher;
    this.limit=limit;this.count=0;this.robots=new Map();this.publicHost=publicHost;
  }
  async get(value,{signal,limit=300_000,kind='text',robots=false,canonical=false,modelEvidence=false,articleRedirect=false,open=false,timeoutMs=10_000,hops=0}={}){
    const url=new URL(value);
    demand(url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&url.href.length<=600&&
      (allow.has(url.hostname)||open&&await this.publicHost(url.hostname)),
      'source_not_permitted','This source has no approved retrieval connector.',403);
    let pause=0;
    if(robots){
      if(!this.robots.has(url.origin)){
        const entry=await this.get(url.origin+'/robots.txt',{signal,limit:40_000,kind:'robots',open});
        this.robots.set(url.origin,entry.body);
      }
      const policy=this.robots.get(url.origin);
      const selected=robotsPolicy(policy,url.pathname+url.search);
      demand(selected.permit,'robots_denied','Source policy rules exclude this address.',403);
      if(modelEvidence)demand(!/^Content-Signal\s*:.*(?:\bai-input\s*=\s*no\b|\buse\s*=\s*reference\b)/im.test(policy),
        'reference_only','The source provides a reference link for this use.',403);
      demand(selected.seconds<=20,'crawl_delay','The source spacing is outside this bounded research pass.',409);
      pause=selected.seconds*1000;
    }
    demand(this.count++<this.limit,'discovery_budget','The source scan reached its retrieval budget.',409);
    if(pause){
      const now=Date.now(), earliest=Math.max(now,nextFetch.get(url.origin)??0);
      nextFetch.set(url.origin,earliest+pause);
      if(earliest>now)await delay(earliest-now,null,{signal});
    }
    const response=await this.fetcher(url,{redirect:'manual',headers:{'user-agent':service},signal:AbortSignal.any([
      AbortSignal.timeout(timeoutMs),...(signal?[signal]:[]),
    ])});
    if(kind==='robots'&&!canonical&&response.status>=300&&response.status<=399&&response.headers.get('location')){
      const target=new URL(response.headers.get('location'),url);
      await response.body?.cancel();
      const site=host=>host.replace(/^www\./u,'');
      demand((target.origin===url.origin||open&&target.protocol==='https:'&&site(target.hostname)===site(url.hostname))&&target.pathname.toLowerCase()==='/robots.txt'&&!target.search,
        'robots_redirect','The robots path redirected outside its approved policy location.',403);
      return this.get(target.href,{signal,limit,kind,canonical:true,open});
    }
    if(articleRedirect&&kind==='html'&&response.status>=300&&response.status<=399&&response.headers.get('location')){
      const target=new URL(response.headers.get('location'),url);
      await response.body?.cancel();
      demand(target.origin===url.origin&&!target.username&&!target.password&&!target.hash&&
        (!target.search||/^\?oldid=\d+$/u.test(target.search)),
        'source_redirect','The source redirected outside its approved article path.',403);
      return this.get(target.href,{signal,limit,kind,robots,modelEvidence,open});
    }
    if((kind==='binary'||open&&kind==='html')&&response.status>=300&&response.status<=399&&response.headers.get('location')){
      const target=new URL(response.headers.get('location'),url);
      await response.body?.cancel();
      demand(hops<3,'source_redirect','The address redirected too many times.',403);
      return this.get(target.href,{signal,limit,kind,robots,modelEvidence,open,timeoutMs,hops:hops+1});
    }
    if(kind==='robots'&&(response.status===404||open&&response.status>=400&&response.status<500&&response.status!==429)){await response.body?.cancel();return {body:''};}
    const type=response.headers.get('content-type')??'';
    if(!response.ok||!response.body||kind!=='binary'&&!type.includes(kind==='html'?'text/html':kind==='json'?'json':kind==='wikitext'?'text/x-wiki':'text/plain')){
      await response.body?.cancel();
      demand(false,'source_unavailable','Source returned HTTP '+response.status+' or a changed format.',502);
    }
    const reader=response.body.getReader();
    const chunks=[];let count=0;
    try{
      for(;;){const {done,value}=await reader.read();if(done)break;count+=value.length;
        demand(count<=limit,'source_size','An approved source exceeded its byte limit.',502);chunks.push(value);}
    }finally{await reader.cancel().catch(()=>{});}
    const bytes=Buffer.concat(chunks);
    if(kind==='binary')return {url:url.href,bytes,digest:hash(bytes)};
    return {url:url.href,body:bytes.toString('utf8'),digest:hash(bytes)};
  }
}

export async function locatePublisher(config,query,sources,signal,{exactNameInTopic=false}={}) {
  const {repo,folder,format}=config.provider;
  const revision=config.scope.patch;
  demand(/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repo)&&!repo.split('/').some(part=>/^\.+$/.test(part))&&/^[a-z0-9_./-]+$/i.test(folder)&&
    !folder.split('/').includes('..')&&/^[a-f0-9]{40}$/i.test(revision)&&['wml','json'].includes(format),
  'invalid_source_connector','Give a public, version-pinned scenario or structured-data directory.');
  const index=await sources.get('https://api.github.com/repos/'+repo+'/contents/'+folder+'?ref='+revision,{kind:'json',signal});
  const items=JSON.parse(index.body);
  demand(Array.isArray(items)&&items.length<=500,'source_index','The publisher index is empty or too broad.',409);
  const tokens=slug(query).split('-').filter(Boolean);
  const suffix=format==='wml'?'.cfg':'.json';
  const matches=items.filter(item=>item?.type==='file'&&typeof item.name==='string'&&item.name.endsWith(suffix)&&
    /^[a-z0-9_.-]+$/i.test(item.name)).map(({name})=>{
      const key=slug(humanKey(name.slice(0,-suffix.length)));
      const score=exactNameInTopic?Number(('-'+slug(query)+'-').includes('-'+key+'-')):
        tokens.filter(token=>slug(name.slice(0,-suffix.length)).split('-').includes(token)).length;
      return {name,score};
    });
  const ranked=matches.filter(item=>item.score>0).sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name));
  demand(ranked.length&&ranked[0].score!==ranked[1]?.score,'source_ambiguous','No unique match was discovered in the pinned publisher index.',409);
  return {url:'https://raw.githubusercontent.com/'+repo+'/'+revision+'/'+folder+'/'+ranked[0].name,indexURL:index.url,indexDigest:index.digest,
    matched:ranked[0].name,candidates:matches.length};
}

function wmlTree(body){
  const root={kind:'root',children:[],values:{},line:1,guards:[]};
  const stack=[root],guards=[];
  for(const [index,value] of body.split(/\r?\n/).entries()){
    const source=value.trim();
    const conditional=source.match(/^#(ifdef|ifndef)\s+(\w+)/);
    if(conditional){guards.push((conditional[1]==='ifndef'?'!':'')+conditional[2]);continue;}
    if(source==='#else'&&guards.length){const was=guards.pop();guards.push(was.startsWith('!')?was.slice(1):'!'+was);continue;}
    if(source==='#endif'){guards.pop();continue;}
    const current=stack.at(-1);
    const tag=source.match(/^\[(\/?)([\w+]+)\]$/);
    if(tag){
      if(tag[1]){
        demand(current.kind===tag[2],'source_wml','Publisher structure is too complex for this extractor.',502);
        current.end=index+1;stack.pop();
      }else{
        const child={kind:tag[2],children:[],values:{},lines:{},macros:[],line:index+1,guards:[...guards]};
        current.children.push(child);stack.push(child);
      }
      continue;
    }
    const field=source.match(/^([\w,]+)=(.*)$/);
    if(field&&current!==root){
      const rawValue=field[2].trim();
      const match=rawValue.match(/^(?:_\s*)?"([^"]+)"/);
      const [key,val]=[field[1],match?.[1]??rawValue];
      current.values[key]=val;current.lines[key]=index+1;
    }else if(source.startsWith('{')&&current!==root)current.macros.push({source,line:index+1});
  }
  demand(stack.length===1,'source_wml','An incomplete publisher block was rejected.',502);
  return root;
}
const child=(node,kind)=>node?.children?.find(row=>row.kind===kind);
const children=(node,kind)=>node?.children?.filter(row=>row.kind===kind)??[];
const onHard=node=>!node.guards.includes('!HARD')&&!node.guards.includes('EASY')&&!node.guards.includes('NORMAL');
const at=node=>range(node.line,node.end);

export function extractPublisher(body,format,{difficulty,includeAwards=false}={}){
  if(format==='json'){
    const data=JSON.parse(body);
    const bounded=value=>typeof value==='string'&&value.trim()&&value.length<=800;
    const fields=['route','requirements','completion','resources'];
    demand(bounded(data?.section)&&Array.isArray(data.objectives)&&data.objectives.length<=80&&
      data.objectives.every(row=>bounded(row?.title)&&bounded(row.family)&&
        fields.every(field=>row[field]===undefined||bounded(row[field]))),
    'structured_data_shape','The publisher document lacks supported objective fields.',502);
    return {section:data.section,objectiveRows:data.objectives.map((row,index)=>({
      title:row.title,family:row.family,locator:'$.objectives['+index+']',
      details:fields.filter(field=>row[field]!==undefined).map(field=>({field,value:row[field]})),
    }))};
  }
  demand(difficulty==='Challenging (HARD)','wml_difficulty','This adapter can verify the declared HARD condition only.',409);
  const node=child(wmlTree(body),'scenario');
  const section=node?.values.name?.split('^').at(-1);
  demand(section&&node.values.next_scenario&&node.values.map_file,'source_wml','Scenario identity or navigation was missing.',502);
  const events=children(node,'event');
  const objectives=children(child(events.find(e=>e.values.name==='prestart'),'objectives'),'objective').filter(onHard);
  const turnLine=node.macros.find(x=>/^\{TURNS \d+ \d+ \d+\}/.test(x.source));
  const hardTurns=Number(turnLine?.source.match(/\d+/g)?.[2]);
  const label=children(node,'label').find(item=>item.values.text===section);
  const nav={next:humanKey(node.values.next_scenario),map:node.values.map_file,marker:label?.values['x,y'],
    markerLocator:label?at(label):null,locator:range(node.lines.next_scenario)};
  const start=events.find(e=>e.values.name==='start');
  const recruit=children(start,'allow_recruit').find(item=>item.values.side==='1');
  const loyal=item=>child(item,'modifications')?.macros.some(x=>/\{TRAIT_LOYAL(?:\s|\})/.test(x.source));
  const opening=children(start,'unit').filter(item=>item.values.side==='1'&&loyal(item)).map(u=>({
    name:u.values.name,type:u.values.type,hex:u.values.x+','+u.values.y,locator:at(u),
  }));
  const outcomes=events.filter(onHard).flatMap(event=>{
    const end=children(event,'endlevel').find(node=>onHard(node)&&node.values.result==='victory');
    if(!end)return [];
    const target=child(event,'filter')?.values.id;
    const carryover=end.macros.find(m=>/^\{NEW_GOLD_CARRYOVER \d+\}$/.test(m.source));
    return [{trigger:event.values.name,target,bonus:end.values.bonus==='yes',
      bonusDeclared:['yes','no'].includes(end.values.bonus),carryover:carryover?Number(carryover.source.match(/\d+/)[0]):null,
      locator:at(end),triggerLocator:at(event)}];
  });
  const awards=[];
  if(includeAwards)for(const event of events.filter(item=>item.values.name==='die')){
    const target=child(event,'filter')?.values.id;
    for(const unit of children(event,'unit').filter(item=>item.guards.includes('HARD')&&item.values.side==='1'&&loyal(item))){
      if(target&&unit.values.type&&unit.values.name)awards.push({type:unit.values.type,name:unit.values.name,target,
        hex:unit.values.x+','+unit.values.y,difficulty,locator:at(unit),triggerLocator:at(event)});
    }
  }
  demand(objectives.length&&Number.isSafeInteger(hardTurns)&&hardTurns>0,'wml_objectives','No verified victory rules for this difficulty.',502);
  return {section,nav,hardTurns,turnLocator:range(turnLine.line),
    objectiveRows:objectives.filter(row=>row.values.description).map(row=>({title:row.values.description,
      family:row.values.condition==='win'?'story':'loss-guard',locator:at(row)})),
    opening,recruit:recruit?{unit:recruit.values.type,locator:at(recruit)}:null,awards,outcomes};
}

export function extractGuide(body,section){
  const matched=[...body.matchAll(/<h[2-4]\b[\s\S]*?<\/h[2-4]>/gi)];
  const heading=matched.find(x=>slug(clean(x[0])).endsWith(slug(section))&&x[0].includes('id='));
  demand(heading,'guide_section_missing','No matching scenario section was found in the contributor guide.',502);
  const start=heading.index+heading[0].length;
  const next=matched.find(x=>x.index>=start&&x[0].slice(0,3)===heading[0].slice(0,3));
  const contents=body.slice(start,next?.index??start+20000).slice(0,30_000);
  const anchor=heading[0].match(/id="([^"]+)"/)?.[1];
  const lines=[...contents.matchAll(/<(li|p)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(x=>clean(x[2]));
  const opportunities=[];
  for(const [index,line] of lines.entries()){
    const reward=line.match(/\b(?:extra|additional) loyal ([a-z][a-z -]{1,35}?) unit as a bonus if the enemy leader is defeated on ([a-z]+) difficulty\b/i);
    if(reward)opportunities.push({type:reward[1],difficulty:reward[2],condition:'enemy leader defeated',locator:'#'+anchor+' · list entry '+(index+1)});
  }
  const size=clean(contents).match(/\b(\d+)\s*×\s*(\d+)\b/);
  return {anchor,revision:body.match(/"wgRevisionId"\s*:\s*(\d+)/)?.[1]??null,opportunities,
    playableSize:size?[Number(size[1]),Number(size[2])]:null,
    mechanics:{hold:lines.some(line=>/resist until the end|survive (?:for|until)|hold (?:out|off)/i.test(line)),
      enemy:lines.some(line=>/defeat the enemy leader|(?:kill|killing) the enemy leader/i.test(line)),
      recruit:lines.some(line=>/loyal horseman|can recruit horsemen|recruit.*horseman/i.test(line)),
      possibleTurnConflict:lines.some(line=>/lose if[\s\S]{0,140}turns run out/i.test(line))}};
}

export function stageCapture(research,author,game,config,claims){
  const src=research.register(author,game.id,{kind:config.kind,pool:config.pool,applicable:game.identity,
    locator:config.url,origin:config.origin,permission:config.permission});
  const capture=research.capture(author,src,json({sourceDigest:config.digest,normalizedFieldsOnly:true,claims}));
  const ids=research.extract(author,capture.id,claims);
  return {url:config.url,digest:config.digest,receiptDigest:capture.digest,origin:config.origin,
    revision:config.revision??game.identity.patch,fields:claims.map(({objective,field,locator})=>({objective,field,locator})),ids};
}

export const claim=typed;
export const identityKey=slug;

export async function scanRegistered(config,query,{fetcher=fetch,signal}={}){
  const sources=new BoundedSources(fetcher,{limit:4});
  const located=await locatePublisher(config,query,sources,signal);
  const document=await sources.get(located.url,{signal,robots:true});
  const extracted=extractPublisher(document.body,config.provider.format,{difficulty:config.scope.difficulty});
  const families=[...new Set(extracted.objectiveRows.map(row=>row.family))];
  return {source:{url:document.url,digest:document.digest,index:located.indexURL},
    section:extracted.section,candidates:extracted.objectiveRows.map(row=>row.title),families,
    gaps:['Independent review and promotion required'],exhaustive:false};
}

export async function pinnedPublisherGuide(config,section,{fetcher=fetch,signal,question=false}={}){
  const trusted=false;
  const sources=new BoundedSources(fetcher,{limit:5});
  const located=await locatePublisher(config,section,sources,signal,{exactNameInTopic:question&&trusted});
  const read=await sources.get(located.url,{signal,robots:true,modelEvidence:true});
  const parsed=extractPublisher(read.body,config.provider.format,{difficulty:config.scope.difficulty,includeAwards:trusted});
  const chapterMatches=question&&trusted?('-'+slug(section)+'-').includes('-'+slug(parsed.section)+'-'):
    normalize(parsed.section)===normalize(section);
  demand(chapterMatches,'publisher_scope','The publisher file is for a different chapter.',409);
  const kinds={route:'navigation',requirements:'requirement',completion:'progression',resources:'resource'};
  const entries=parsed.objectiveRows.flatMap(row=>[
    {kind:'progression',text:row.title+' ('+row.family+').',locator:row.locator,
      authoritativeFields:trusted?['objective','completion']:[]},
    ...(row.details??[]).map(({field,value})=>({kind:kinds[field],text:row.title+' · '+value,
      locator:row.locator+'.'+field,authoritativeFields:[]})),
  ]);
  if(trusted)entries.push(
    {kind:'navigation',text:'The next scenario is '+parsed.nav.next+'. The scenario uses '+parsed.nav.map+'.',locator:parsed.nav.locator,
      authoritativeFields:[]},
    {kind:'requirement',text:'This difficulty has a '+parsed.hardTurns+'-turn limit.',locator:parsed.turnLocator,authoritativeFields:[]},
    ...parsed.awards.map(row=>({kind:'optional',text:row.name+' ('+row.type+') joins when '+row.target+
      ' is defeated on '+row.difficulty+' at hex '+row.hex+'.',locator:row.locator,authoritativeFields:[]})),
    ...parsed.outcomes.filter(row=>row.bonusDeclared&&Number.isSafeInteger(row.carryover)&&row.carryover>=0&&row.carryover<=100&&
      (row.trigger==='time over'||row.trigger==='die'&&row.target)).map(row=>({kind:'resource',
      text:parsed.section+': '+(row.trigger==='time over'?'Winning by surviving the turn limit':'Winning by defeating '+row.target)+
        ' carries '+row.carryover+'% of eligible gold into the next scenario and '+(row.bonus?'grants':'does not grant')+' the early-finish gold bonus.',
      subject:parsed.section+' · '+(row.trigger==='time over'?'hold':row.target),field:'victory gold carryover',locator:row.locator,triggerLocator:row.triggerLocator,
      authoritativeFields:['victory gold carryover']})),
  );
  return {title:parsed.section+' · Registered objective data',
    origin:config.provider.repo,tier:'registered public evidence',
    url:read.url,revision:config.scope.patch,digest:read.digest,
    ...(trusted?{authority:{kind:'pinned publisher data',installation:config.scope}}:{}),
    passages:entries.map(row=>({...row,id:hash([read.url,row.locator,row.text]).slice(0,24),
      locator:{section:parsed.section,line:row.locator.replace(/^L/,''),anchor:'',
        ...(row.triggerLocator?{triggerLine:row.triggerLocator.replace(/^L/,'')}:{})},
      ...(trusted&&/^L\d+(?:-L\d+)?$/u.test(row.locator)?{citationURL:read.url.replace('raw.githubusercontent.com/'+config.provider.repo+'/',
        'github.com/'+config.provider.repo+'/blob/')+'#'+row.locator}:{})}))};
}
