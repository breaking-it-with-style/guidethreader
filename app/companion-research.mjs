// Looks up one question for the chat.
import { hash, normalize } from '../base/contracts.mjs';
import { discoverLibrary, disagreements, followResearchLeads } from './library-research.mjs';

const words=value=>normalize(value).match(/[\p{L}\p{N}]+/gu)??[];
const common=new Set(['about','after','before','best','can','does','for','find','how','research','the','what','where','with']);
const researchWords=value=>words(value).join(' ').replace(/\b(?:carry|carried|carries)\s+over\b/gu,'carryover').split(' ');
const broadTerms=new Set(['player','campaign','game','guide','scenario']);
const substantive=value=>[...new Set(researchWords(value).filter(word=>word.length>2&&!common.has(word))
  .map(word=>word.replace(/(?<=.{3})s$/u,'')))];
const sourceDomain=url=>new URL(url).hostname.toLowerCase().replace(/^www\./u,'');
function independent(left,right){
  if(left.domain===right.domain||left.lineage===right.lineage||left.digest===right.digest||
    normalize(left.fact)===normalize(right.fact)||left.related.includes(right.origin)||right.related.includes(left.origin))return false;
  const a=new Set(words(left.fact)),b=new Set(words(right.fact));
  const overlap=[...a].filter(token=>b.has(token)).length;
  return Math.min(a.size,b.size)<12||overlap/new Set([...a,...b]).size<.9;
}
const gameSensitive=/\b(?:dlc|expansion|exclusive|mods?|modded|platform|patch|latest|current version|updates?|steam|switch|playstation|xbox|gog|epic|launcher|difficulty|critical)\b/iu;
const historyScope=/\b(?:version history|history|release notes|changelog|changes in)\b/iu;
const historyTopic=/\b(?:history|historical|patch notes|used to|old versions|before patch)\b/iu;
const authoringTopic=/\b(?:scenario design|scenario author|scenario editor|scenario scripting|wml|configur(?:e|ation|ing)|mod author|building\s*scenarios)\b/iu;
const otherSide=/\b(?:ai|computer opponent|enemy side)\b/iu;
const actorEconomy=/\b(?:gold|resources|carryover|income|health|level|starting)\b/iu;
const otherSideOwned=/\b(?:(?:ai|computer|opponent|enemy)(?:['’]s)?\s+(?:(?:starting|base)\s+)?(?:gold|resources|income)|(?:gold|income)\s+(?:for|of)\s+(?:the\s+)?(?:ai|computer|enemy))\b/iu;
function audience(document,row){
  const heading=(row.sectionPath??[row.locator.section]).join(' ');
  if((otherSide.test(heading)&&actorEconomy.test(heading+' '+row.text))||
    otherSideOwned.test(row.text))return 'computer-side rule';
  const title=String(document.title??'').replace(/([a-z])([A-Z])/gu,'$1 $2');
  if(authoringTopic.test(title+' '+heading)||/\b(?:carryover_add|carryover_percentage|[a-z]+WML)\b/iu.test(document.title+' '+row.text))
    return 'configuration reference';
  return 'player-facing passage';
}
const quantitative=value=>(value.match(/\d+(?:[,.]\d+)*%?/gu)??[]).map(number=>number.replace(/,(?=\d{3}\b)/gu,''));

export function publicTopic(value){
  if(typeof value!=='string'||/[\\/@:\u0000-\u001f]|https?|password|passphrase|oauth|authorization bearer|session cookie|(?:access|refresh) token|\.sqlite|\.json\b/iu.test(value))return null;
  const topic=value.trim().replace(/\s+/gu,' ');
  if(topic.length<3||topic.length>140||/[^\p{L}\p{N} .,'’?!&+–-]/u.test(topic)||
    words(topic).some(word=>word.length>28)||!substantive(topic).length)return null;
  return topic;
}

function boundPassages(studies,installation,topic){
  const selected=[], gameTerms=new Set(substantive(installation.title));
  const exactTerms=substantive(topic), topicTerms=exactTerms.filter(token=>!gameTerms.has(token));
  const terms=topicTerms.length?topicTerms:exactTerms;
  const focus=terms.filter(term=>!broadTerms.has(term));
  const allowHistory=historyTopic.test(topic);
  const docs=studies.flatMap(study=>hash(study.installation)===hash(installation)?study.documents:[]);
  const variants=installation.mods?.length>0||gameSensitive.test(topic);
  const patch=installation.patch?.match(/\d+(?:\.\d+)+/u)?.[0];
  const seen=new Set();
  const ranks=new Map();
  for(const document of docs){
    const domain=sourceDomain(document.url);
    for(const row of document.passages){
      if(!row.text||!row.locator||row.text.length>480)continue;
      const print=domain+'\n'+normalize(row.text);
      const appliesTo=audience(document,row);
      const historical=(row.sectionPath??[row.locator.section]).some(part=>historyScope.test(part));
      if((historical&&!allowHistory)||seen.has(print))continue;
      const exacts=new Set(substantive([row.text,row.subject,row.locator.section,...(row.sectionPath??[])].filter(Boolean).join(' ')));
      const titleWords=new Set(substantive(document.title));
      const relevance=terms.filter(term=>exacts.has(term)).length;
      const score=relevance*3+focus.filter(term=>exacts.has(term)).length*4+terms.filter(term=>titleWords.has(term)).length;
      const pinned=document.authority?.kind==='pinned publisher data'&&
        document.authority.installation&&hash(document.authority.installation)===hash(installation)&&row.authoritativeFields?.length>0;
      if(appliesTo==='computer-side rule'&&!otherSide.test(topic)||appliesTo==='configuration reference'&&!authoringTopic.test(topic)&&!pinned)continue;
      if((!relevance&&!(score&&!topicTerms.length)||topicTerms.length&&focus.length&&!focus.some(term=>exacts.has(term)))&&!pinned)continue;
      const versionMatched=Boolean(patch&&quantitative(row.text).includes(patch)&&row.patchMention===true);
      const source={label:document.origin,url:document.url,revision:document.revision,locator:row.locator,digest:document.digest,
        license:document.license??null,basis:pinned?'Exact pinned publisher evidence':versionMatched?'Passage names selected version':'Game matched; applicability requires review',
        historical,appliesTo,installation:document.authority?.installation??null};
      const citationURL=row.citationURL??source.url+(row.locator.anchor?'#'+encodeURIComponent(row.locator.anchor):'');
      const item={id:'public:'+hash([document.url,document.digest,row.id]).slice(0,20),row:null,fact:row.text,research:true,
        source,domain,origin:document.origin,lineage:document.lineage??domain,digest:document.digest,
        related:document.linkedGuideOrigins??[],field:row.field??null,subject:row.subject??null,
        pinned:Boolean(pinned),historical,variantMatched:Boolean(pinned||versionMatched&&!installation.mods?.length),
        provenance:{url:citationURL,basis:source.label,locator:row.locator,revision:document.revision}};
      if(!ranks.has(domain))ranks.set(domain,[]);
      ranks.get(domain).push({item,score:score+(pinned?1:0)});
      seen.add(print);
    }
  }
  const queues=[...ranks.values()].map(rows=>{
    const ranked=rows.sort((a,b)=>b.score-a.score), locations=new Set(), first=[], extra=[];
    for(const row of ranked){
      const locator=JSON.stringify([row.item.source.url,row.item.source.locator]);
      (locations.has(locator)?extra:first).push(row);
      locations.add(locator);
    }
    return [...first,...extra];
  });
  for(let offset=0;offset<6&&selected.length<14;offset++)
    for(const queue of queues)if(queue[offset]&&selected.length<14)selected.push(queue[offset].item);
  return {passages:selected,variants,docs};
}

export function companionResearch({fetcher,discover=discoverLibrary,publisher,publicHost}={}){
  return async ({game,topic,signal,customizations,discoverLeads})=>{
    topic=publicTopic(topic);
    if(!topic||game.identity.release==='synthetic fixture')return null;
    let study;
    try{
      study=await discover(game.identity,topic,{fetcher,signal,topic:true,expanded:true,customizations});
    }catch(error){
      signal?.throwIfAborted();
      study={installation:game.identity,documents:[],scans:[{state:'source unavailable',reason:error.code??'fetch_failed'}],conflicts:[]};
    }
    const official=await publisher?.(game,topic,signal,{question:true});
    if(official?.document)study={...study,documents:[official.document,...study.documents]};
    let bounded=boundPassages([study],game.identity,topic);
    const leads=new Map(), followed=[];
    const corroborated=()=>eligibleResearch({evidence:bounded.passages.map(row=>row.id),text:topic},
      new Map(bounded.passages.map(row=>[row.id,row])),{variants:bounded.variants});
    for(let pass=0;discoverLeads&&pass<2;pass++){
      const conflict=disagreements(bounded.docs).length>0;
      if(corroborated()&&!conflict)break;
      const origins=[...new Set(bounded.docs.map(row=>sourceDomain(row.url)))];
      const found=(await discoverLeads(game.identity.title,topic,{pass,origins,reason:conflict?'conflicting passages':'missing independent corroboration'}))
        .filter(row=>!leads.has(row.url));
      if(!found.length)break;
      for(const row of found)leads.set(row.url,row);
      const result=await followResearchLeads(game.identity,topic,found,{fetcher,signal,publicHost,known:bounded.docs.map(row=>row.url)});
      followed.push(...result.scans);
      study={...study,documents:[...study.documents,...result.documents]};
      bounded=boundPassages([study],game.identity,topic);
    }
    const {passages,variants,docs}=bounded;
    const sources=docs.map(({origin,title,url,revision,digest,license})=>({label:origin,title,url,revision,digest,license}));
    const located=new Set(sources.map(row=>row.url.split('#')[0]));
    return {topic,passages,variants,scans:[...(study.scans??[]),...(official?.outcome?[official.outcome]:[]),...followed],sources,
      leads:[...leads.values()].filter(row=>!located.has(row.url.split('#')[0])).slice(0,5),
      conflicts:disagreements(docs).slice(0,12),count:passages.length};
  };
}

export function eligibleResearch(paragraph,evidence,{variants=false}={}){
  const rows=paragraph.evidence.map(id=>evidence.get(id));
  if(!rows.every(row=>row?.research))return false;
  const strict=variants||gameSensitive.test(paragraph.text);
  const eligible=rows.filter(row=>(!strict||row.variantMatched)&&(!row.historical||historyTopic.test(paragraph.text))&&
    (row.source?.appliesTo!=='computer-side rule'||otherSide.test(paragraph.text))&&
    (row.source?.appliesTo!=='configuration reference'||row.pinned||authoringTopic.test(paragraph.text)));
  const numbers=quantitative(paragraph.text);
  const exact=eligible.filter(row=>!numbers.length||numbers.every(value=>quantitative(row.fact).includes(value)));
  if(exact.some(row=>row.pinned&&row.field))return true;
  return exact.some(row=>exact.some(other=>independent(row,other)));
}
