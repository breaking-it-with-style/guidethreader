// A small test of looking things up, with public recipe data. Early days, hardly used.
import { hash, demand, json } from '../base/contracts.mjs';

export const REVISION = '15701fa9c13923f12662984c32c124327e40e3d3';
export const IDENTITY = { title:'Minecraft Bedrock public recipe sample', release:'Mojang sample repository',
  platform:'Bedrock data pack', edition:'Bedrock samples, English', patch:REVISION,difficulty:'Survival',dlc:[],mods:[] };
const publisher = 'https://raw.githubusercontent.com/Mojang/bedrock-samples/' + REVISION + '/behavior_pack/recipes/';
const wiki = 'https://minecraft.wiki';
const agent = 'GuideThreader/4B (bounded deterministic recipe verification)';
const registry = [
  { name:'Torch', topic:/\b(?:torch|light|coal|charcoal|stick|lighting)\b/i, pools:['initial'] },
  { name:'Campfire', topic:/\b(?:campfire|light|logs|cooking|lighting)\b/i, pools:['independent'] },
];

async function retrieve(url, expected, { fetcher, signal, limit }) {
  const response = await fetcher(url,{redirect:'error',headers:{'user-agent':agent},signal:AbortSignal.any([
    AbortSignal.timeout(10_000),...(signal?[signal]:[]),
  ])});
  demand(response.ok && response.body && response.headers.get('content-type')?.includes(expected),
    'public_source_unavailable','An approved source is unavailable or changed format.',502);
  const reader = response.body.getReader();
  const fragments = [];
  let length = 0;
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.length;
      demand(length <= limit,'public_source_limit','An approved source exceeded its retrieval limit.',502);
      fragments.push(value);
    }
  } finally {
    await reader.cancel().catch(()=>{});
  }
  const bytes = Buffer.concat(fragments);
  return { body:bytes.toString('utf8'), digest:hash(bytes) };
}

function wikiPermission(robots, path) {
  const groups = [];
  let agents = [];
  let rules = [];
  for (const line of robots.split(/\r?\n/)) {
    const pair = line.split('#')[0].match(/^\s*(User-agent|Disallow|Allow)\s*:\s*(.*?)\s*$/i);
    if (!pair) continue;
    const directive = pair[1].toLowerCase(), value = pair[2];
    if (directive === 'user-agent') {
      if (rules.length) {groups.push({agents,rules}); agents=[];rules=[];}
      agents.push(value.toLowerCase());
    } else if (agents.length && value) {
      const exact = value.endsWith('$');
      const pattern = (exact?value.slice(0,-1):value).split('*')
        .map(segment => [...segment].map(char => '\\^$.*+?()[]{}|'.includes(char) ? '\\'+char : char).join('')).join('.*');
      rules.push({test:new RegExp('^'+pattern+(exact?'$':'')), length:value.length, allow:directive==='allow'});
    }
  }
  if (agents.length) groups.push({agents,rules});
  const scores = group => Math.max(0,...group.agents.map(name=>name==='*'?1:agent.toLowerCase().includes(name)?name.length+1:0));
  const rank = Math.max(0,...groups.map(scores));
  const matches = groups.filter(group=>rank>0&&scores(group)===rank).flatMap(group=>group.rules).filter(rule=>rule.test.test(path))
    .sort((a,b)=>b.length-a.length||Number(b.allow)-Number(a.allow));
  demand(rank>0 && matches[0]?.allow!==false,'public_source_denied','The source does not allow this deterministic retrieval path.',403);
}

function officialFacts(body, name) {
  const record = JSON.parse(body);
  const row = record['minecraft:recipe_shaped'];
  const key = 'minecraft:' + name.toLowerCase();
  demand(row?.description?.identifier===key && row.result?.item===key && row.tags?.includes('crafting_table') &&
    Array.isArray(row.pattern) && row.pattern.length<=3 && row.pattern.every(line=>typeof line==='string'&&line.length<=3),
    'public_recipe_format','Publisher recipe no longer matches the pinned extractor.',502);
  const recognized = {'minecraft:stick':'stick','minecraft:logs':'logs','minecraft:coals':'coal_or_charcoal'};
  const ingredients = {};
  for (const symbol of row.pattern.join('').replaceAll(' ','')) {
    const ingredient = recognized[row.key[symbol]?.tag??row.key[symbol]?.item];
    demand(ingredient,'public_recipe_key','An ingredient cannot be mapped from publisher data.',502);
    ingredients[ingredient]=(ingredients[ingredient]??0)+1;
  }
  const output = row.result.count??1;
  demand(Number.isSafeInteger(output)&&output>0,'public_recipe_count','Unknown publisher recipe output count.',502);
  return { ingredients:Object.keys(ingredients).sort(), quantities:ingredients, output, format:record.format_version,
    unlock:row.unlock?.map(item=>item.item).filter(Boolean)??[] };
}

function wikiFacts(body, name) {
  const revision = body.match(/"wgRevisionId"\s*:\s*(\d+)/)?.[1];
  const start = body.indexOf('id="Crafting"');
  const end = body.indexOf('</table>', start);
  const table = body.slice(start,end);
  const row = table.match(/<\/th><\/tr>\s*<tr>\s*<td>([\s\S]*?)<\/td>/)?.[1];
  const outputIcon = table.match(/class="mcui-output"[\s\S]*?<span title="([^"]+)"><img/);
  demand(revision && start>=0 && end>start && end-start<100000 && table.includes('Crafting</a> recipe') &&
    row && outputIcon?.[1]===name,'wiki_recipe_format','The wiki recipe table no longer matches the bounded extractor.',502);
  const links = new Set([...row.matchAll(/href="\/w\/([^"#]+)"/g)].map(match=>match[1]));
  const allowed = new Set(['Coal','Charcoal','Stick','Log','Stem','Stripped_Log','Wood','Hyphae','Stripped_Wood']);
  demand(links.has('Coal') && links.has('Charcoal') && links.has('Stick') && [...links].every(link=>allowed.has(link)),
    'wiki_ingredients','The wiki recipe has an unrecognized ingredient group.',502);
  const ingredients = ['coal_or_charcoal','stick',...(links.has('Log')?['logs']:[])].sort();
  const output = Number(table.match(/class="invslot-stacksize" title="[^"]+">(\d+)<\/span>/)?.[1]??1);
  demand(Number.isSafeInteger(output)&&output>0,'wiki_recipe_count','Unknown wiki recipe output count.',502);
  return { ingredients, output, revision };
}

export class PublicDiscovery {
  constructor(db,research,fetcher=fetch) {
    this.db=db;
    this.research=research;
    this.fetcher=fetcher;
    this.pending=new Map();
  }

  async scan(profile, game, query, pool = 'initial', signal) {
    const installed=this.db.game(game);
    demand(hash(installed.identity)===hash(IDENTITY),'public_scope','The recipe connectors require the pinned Bedrock data-pack scope.',409);
    this.db.profile(profile);
    demand(['initial','independent'].includes(pool),'public_pool','Choose an approved discovery pool.');
    const entries=registry.filter(entry=>entry.pools.includes(pool)&&entry.topic.test(query));
    const captures=[];
    for (const {name} of entries) {
      const key=game+'/'+pool+'/'+name;
      const old=this.db.setting('phase4b.public.'+key);
      if (old) {captures.push(...old);continue;}
      let work=this.pending.get(key);
      if (!work) {
        work=this.collect(profile,installed,pool,name,signal);
        this.pending.set(key,work);
      }
      try { captures.push(...await work); } finally { if(this.pending.get(key)===work)this.pending.delete(key); }
    }
    const gathered=new Set(captures.map(item=>item.objective));
    const ledger=this.research.compare(game,{ categories:['recipe'] });
    return { captures, candidates:ledger.candidates.filter(item=>gathered.has(item)), gaps:ledger.gaps,
      fields:ledger.fields.filter(field=>gathered.has(field.objective)), origins:ledger.origins, exhaustive:false };
  }

  async collect(profile, game, pool, name, signal) {
    const item=name.toLowerCase(), objective='minecraft:'+item, path='/w/'+name;
    const fetcher=this.fetcher, config={fetcher,signal};
    const {body:robots}=await retrieve(wiki+'/robots.txt','text/plain',{...config,limit:15000});
    wikiPermission(robots,path);
    const [official, community]=await Promise.all([
      retrieve(publisher+item+'.json','text/plain',{...config,limit:20_000}),
      retrieve(wiki+path,'text/html',{...config,limit:1_048_576}),
    ]);
    const fromPublisher=officialFacts(official.body,name);
    const fromWiki=wikiFacts(community.body,name);
    const crossChecked = hash(fromPublisher.ingredients)===hash(fromWiki.ingredients) && fromPublisher.output===fromWiki.output;
    const definition = { id:objective,title:'Craft '+name.toLowerCase(),region:'Survival crafting',type:'recipe',
      category:'recipe',priority:'optional',stage:'main',tier:0,requirements:[],
      access:{ location:'Crafting grid',route:'Use the crafting recipe for '+name.toLowerCase()+'.',menu:'Crafting' },
      costs:Object.entries(fromPublisher.quantities).map(([key,amount])=>({item:key==='coal_or_charcoal'?'coal':key,amount})),
      rewards:[{item:objective,amount:fromPublisher.output}],
      steps:['Use the crafting recipe with the listed ingredients and collect the output.'],
      criteria:[{stage:'acquired',goal:'Confirm that you collected the crafted output.'}],
      guideFacts:['Coal and charcoal are alternative ingredients. This plan budgets the coal option.'] };
    const entries=[
      {origin:'Mojang public recipe samples',kind:'game-data',url:publisher+item+'.json', digest:official.digest,data:fromPublisher,
        locator:'$.minecraft:recipe_shaped',permission:'Publisher public recipe samples. Record normalized factual recipe attributes with a pinned path.'},
      {origin:'Minecraft Wiki community',kind:'wiki',url:wiki+path+'#Crafting',digest:community.digest,data:fromWiki,
        locator:'#Crafting · first Ingredients / Crafting recipe row',permission:'Minecraft Wiki CC BY-NC-SA 3.0. Local deterministic fact extraction under robots.txt. No page text sent to models or redistributed.'},
    ];
    return this.db.tx(()=>{
      const receipts=entries.map(entry=>{
        const source=this.research.register(profile,game.id,{origin:entry.origin,kind:entry.kind,locator:entry.url,
          permission:entry.permission,pool,applicable:game.identity});
        const capture=this.research.capture(profile,source,json({ fullPageDigest:entry.digest, facts:entry.data }));
        this.research.extract(profile,capture.id,[
          {objective,field:'category',value:'recipe',locator:entry.locator},
          {objective,field:'prerequisites',value:entry.data.ingredients,locator:entry.locator},
          {objective,field:'rewards',value:[{item:objective,amount:entry.data.output}],locator:entry.locator},
          ...(entry.kind==='game-data'?[{objective,field:'mechanic',value:{quantities:entry.data.quantities,unlock:entry.data.unlock},
            locator:entry.locator+' · pattern, key, unlock'},...(crossChecked&&pool==='independent'?[{
              objective,field:'definition',value:definition,locator:entry.locator+' · matched prerequisites and result in Minecraft Wiki #Crafting',
            }]:[])]:[]),
        ],{transaction:false});
        return { url:entry.url, objective, origin:entry.origin, digest:entry.digest, captureDigest:capture.digest,
          locator:entry.locator, upstreamRevision:entry.data.revision??REVISION,
          applicability:entry.kind==='wiki'?'Shared recipe attributes compared to the pinned Bedrock sample only':'Pinned publisher snapshot',
          extracted:entry.data };
      });
      this.db.set('phase4b.public.'+game.id+'/'+pool+'/'+name,receipts);
      return receipts;
    });
  }
}
