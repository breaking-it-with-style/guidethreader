// Looks through wikis for a game.
import { BoundedSources } from './research.mjs';
import { hash, normalize, text } from '../base/contracts.mjs';
import { relevantInstructions } from '../base/customizations.mjs';

const indexes=[
  {origin:'https://strategywiki.org',api:'/w/api.php',label:'StrategyWiki',tier:'community walkthrough',qualified:true},
];
const broadIndex={origin:'https://en.wikibooks.org',api:'/w/api.php',label:'Wikibooks',tier:'community reference',qualified:true};
const topicIndexes=[];
const installationIndex={origin:'https://www.pcgamingwiki.com',api:'/w/api.php',label:'PCGamingWiki'};
const words=value=>normalize(value).match(/[\p{L}\p{N}]+/gu)??[];
const fold=value=>words(value).join(' ');
const scopeMatch=(title,section)=>fold(title).includes(fold(section))||
  (words(section).length>1&&words(section).every(word=>words(title).includes(word)));
const historical=value=>/\b(?:version history|history|release notes|changelog|changes in)\b/iu.test(value);
const historicalRequest=value=>/\b(?:history|historical|patch notes|used to|old versions|before patch)\b/iu.test(value);
const exactNumberedTopic=(section,identity)=>{
  const value=fold(section), title=fold(identity.title);
  return (value.startsWith(title+' ')?value.slice(title.length+1):value).match(/^(.+?\s+\d+)(?=\s|$)/u)?.[1]??null;
};
const numberedScope=section=>section.match(/^(.+?)\s+[-–·]\s+(Stage\s+\d+)$/iu);
const cleanup=value=>value.replace(/<ref\b[^>]*>[\s\S]*?<\/ref>|<ref\b[^>]*\/>/gi,'')
  .replace(/\[\[(?:File|Image|Category):[^\]]*\]\]/gi,'')
  .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g,'$1').replace(/\[\[([^\]]+)\]\]/g,'$1')
  .replace(/\{\{[^{}]*\}\}/g,'').replace(/'{2,}|<[^>]+>|&nbsp;/g,' ').replace(/\s+/g,' ').trim();
const filler=new Set(['collect','find','take','gather','obtain','the','a','an','from','upgrade','tank','capacity','your']);
const ordinals=new Map([['first','1'],['second','2'],['third','3'],['fourth','4'],['fifth','5']]);
const routeWords=value=>words(value).join(' ').replace(/\b(?:carry|carried|carries)\s+over\b/gu,'carryover').split(' ').filter(Boolean).map(word=>ordinals.get(word)??word)
  .map(word=>word.replace(/(?<=.{4})s$/u,'')).filter(word=>!filler.has(word));
const fields=/^\|\s*(location|boss|mini-boss|item|quest|game)\s*=\s*(.+)/i;
const destinations=/^[\p{L}\p{N}][\p{L}\p{N} ’'&.,()!–-]{1,100}$/u;
const exclusions=/^(?:references|gallery|trivia|nomenclature|see also|external links|notes|languages|names in other languages)$/i;

function endpoint(index,query){
  return new URL(index.api+'?'+new URLSearchParams({...query,format:'json',formatversion:'2'}),index.origin);
}

function namedGame(index,title,body,identity){
  if(index.qualified)return fold(title).includes(fold(identity.title));
  if(fold(title+' '+body).includes(fold(identity.title)))return true;
  const pieces=identity.title.split(':');
  const marker=words(pieces.at(-1)).map(word=>word[0]).join('');
  const gameField=body.match(/^\|\s*game\s*=([^\n]+)/im)?.[1];
  return Boolean(marker.length>=3&&gameField&&words(cleanup(gameField)).includes(marker));
}

function category(value){
  if(/\b(?:requires?|must|only if|after|before|until|unless|unlock)\b/i.test(value))return 'requirement';
  if(/\b(?:go|head|return|enter|exit|walk|travel|door|stairs|room|bridge|screen|jump|climb|roll|throw|run|deck|hover|waterfalls?|yards?|warp star|lead|doorway|place|grab|press)\b/i.test(value))return 'navigation';
  if(/\b(?:costs?|gold|resources?|buy|recruit|ingredients?|craft|cook|recipe|materials?)\b/i.test(value))return 'resource';
  if(/\b(?:chests?|collectibles?|pieces?|treasure|rupees?|coins?|items?|tokens?|kremkoins?|collect)\b/i.test(value))return 'collectible';
  if(/\b(?:optional|side quests?|bonus|secrets?|mini.?game)\b/i.test(value))return 'optional';
  if(/\b(?:boss|defeat|win|victory|complete|progress|eliminate|target|finish line)\b/i.test(value))return 'progression';
  return null;
}

export function extractWikiPassages(body,sections,identity){
  const anchors=new Map(sections.map(row=>[cleanup(row.line),row.anchor]));
  const patch=identity.patch?.match(/\b\d+(?:\.\d+){1,3}\b/)?.[0];
  const result=[], seen=new Set(), passagesBySection=new Map();
  const finishMarkers=[];
  let heading='Overview', anchor='', gallery=false;
  for(const [index,raw] of body.split(/\r?\n/).entries()){
    if(/^\s*<gallery\b/i.test(raw)){gallery=!/<\/gallery>/i.test(raw);continue;}
    if(gallery){if(/<\/gallery>/i.test(raw))gallery=false;continue;}
    const header=raw.match(/^\s*={2,}\s*(.*?)\s*={2,}\s*$/);
    if(header){heading=cleanup(header[1]);anchor=anchors.get(heading)??'';continue;}
    if(exclusions.test(heading))continue;
    const meta=raw.match(fields);
    const locator={line:index+1,section:heading,anchor};
    const next=raw.match(/^\|\s*(?:next(?:stage)?|after)\s*=\s*(\[\[[^\r\n]+?\]\])/iu)?.[1]??
      raw.match(/^\{\{\s*footer nav\b[^\r\n]*?\|\s*nextpage\s*=\s*([^|}]+)/iu)?.[1];
    const destination=next&&cleanup(next);
    if(destination&&destinations.test(destination))result.push({kind:'reference',field:'next section',text:destination,locator});
    if(meta){
      const value=cleanup(meta[2]);
      if(value&&fold(meta[1])!=='game')result.push({kind:'reference',field:fold(meta[1]),text:value.slice(0,140),locator});
      continue;
    }
    if(/^\s*(?:\{|\||\[\[(?:File|Category)|<gallery|<!--)/i.test(raw))continue;
    const line=cleanup(raw.replace(/^\s*[*#;:]+\s*/, ''));
    for(const part of line.split(/(?<=[.!?])\s+(?=[A-Z])/)){
      const kind=category(part);
      if(!kind||part.length<23||part.length>380||seen.has(fold(part)))continue;
      seen.add(fold(part));
      if(!passagesBySection.has(heading))passagesBySection.set(heading,new Map());
      const byKind=passagesBySection.get(heading);
      if(!byKind.has(kind))byKind.set(kind,[]);
      const passage={kind,field:null,text:part,locator,
        patchMention:Boolean(patch&&part.match(/\b\d+(?:\.\d+){1,3}\b/gu)?.includes(patch)),
        difficultyMention:fold(part).includes(fold(identity.difficulty))};
      byKind.get(kind).push(passage);
      if(/\b(?:end[- ]of[- ]level target|goal door|stage exit|finish line)\b/iu.test(part)&&finishMarkers.length<6)finishMarkers.push(passage);
    }
  }
  const queues=[...passagesBySection.values()].flatMap(byKind=>[...byKind.values()]);
  result.push(...finishMarkers);
  for(let index=0;index<12&&result.length<52;index++)
    for(const queue of queues){
      if(queue[index]&&!finishMarkers.includes(queue[index]))result.push(queue[index]);
      if(result.length>=52)break;
    }
  return result.sort((a,b)=>a.locator.line-b.locator.line);
}

function stagePassages(page,section,identity){
  const scope=numberedScope(section);
  if(!scope||fold(page.title.split('/').at(-1))!==fold(scope[1]))return null;
  const lines=page.wikitext.split(/\r?\n/u);
  const headings=lines.flatMap((line,index)=>{
    const match=line.match(/^\s*(={2,})\s*(Stage\s+\d+)\s*\1\s*$/iu);
    return match?[{name:match[2],depth:match[1].length,index}]:[];
  });
  const heading=headings.find(row=>fold(row.name)===fold(scope[2]));
  if(!heading)return [];
  const close=lines.findIndex((line,i)=>i>heading.index&&new RegExp('^\\s*={2,'+heading.depth+'}[^=]').test(line));
  const boundary=close<0?lines.length:close;
  const anchor=(page.sections??[]).find(row=>fold(cleanup(row.line))===fold(heading.name))?.anchor??'';
  const passages=extractWikiPassages(lines.slice(heading.index,boundary).join('\n'),page.sections??[],identity)
    .map(row=>({...row,locator:{...row.locator,line:row.locator.line+heading.index}}));
  const next=headings.find(row=>row.index===boundary&&row.depth===heading.depth);
  if(next&&Number(next.name.match(/\d+/u)[0])===Number(heading.name.match(/\d+/u)[0])+1){
    passages.push({kind:'reference',field:'next section',text:scope[1]+' - '+next.name,
      locator:{line:next.index+1,section:next.name,anchor:(page.sections??[]).find(row=>fold(cleanup(row.line))===fold(next.name))?.anchor??anchor}});
  }
  return passages;
}

function continuationPassages(body,sections,after){
  const headings=[];
  for(const [index,raw] of body.split(/\r?\n/u).entries()){
    const match=raw.match(/^\s*(={2,})\s*(.*?)\s*\1\s*$/u);
    if(match)headings.push({title:cleanup(match[2]),depth:match[1].length,index});
  }
  const wanted=routeWords(after.title);
  if(!wanted.length)return null;
  const rank=heading=>{
    const found=new Set(routeWords(heading.title));
    const number=wanted.find(word=>/^\d+$/u.test(word));
    if(number&&!found.has(number))return 0;
    const hits=wanted.filter(word=>found.has(word));
    return hits.some(word=>!/^[0-9]+$/u.test(word))?hits.length:0;
  };
  const candidates=headings.map((heading,index)=>({heading,index,score:rank(heading)})).filter(row=>row.score>0);
  candidates.sort((a,b)=>b.score-a.score);
  const exact=after.sourceHeading&&headings.findIndex(heading=>fold(heading.title)===fold(after.sourceHeading));
  const previous=Number.isInteger(exact)&&exact>=0?{heading:headings[exact],index:exact}:candidates[0];
  if(!previous||previous===candidates[0]&&candidates[1]?.score===previous.score)return null;
  const next=headings[previous.index+1], end=headings[previous.index+2];
  if(!next||next.depth<previous.heading.depth||exclusions.test(next.title))return null;
  const rawLines=body.split(/\r?\n/u);
  const retained=rawLines.slice(previous.heading.index+1,next.index)
    .map((raw,i)=>({raw,i:previous.heading.index+2+i,section:previous.heading.title}))
    .filter(row=>cleanup(row.raw).length>=24).slice(-2)
    .concat(rawLines.slice(next.index+1,end?.index??rawLines.length)
      .map((raw,i)=>({raw,i:next.index+2+i,section:next.title})).filter(row=>cleanup(row.raw).length>=24).slice(0,6));
  const anchors=new Map(sections.map(row=>[cleanup(row.line),row.anchor]));
  return {matched:previous.heading.title,heading:next.title,passages:retained.map(row=>({
    kind:category(cleanup(row.raw))??'reference',field:null,text:cleanup(row.raw),
    locator:{line:row.i,section:row.section,anchor:anchors.get(row.section)??''},
  }))};
}
const htmlPlain=value=>cleanup(value.replace(/&(?:#x[0-9a-f]+|#\d+|rarr|amp|ldquo|rdquo|rsquo);/giu,token=>token==='&amp;'?'&':' '));
function htmlFields(source,heading,tag,markup,whole){
  if(!source.recordLabel)return [{text:whole}];
  const pattern=new RegExp('^'+source.recordLabel+' (\\d+)\\b','iu');
  const number=heading.match(pattern)?.[1];
  const explicit=whole.match(/^(location|rewards?|difficulty):\s*(.+)$/iu);
  if(number&&explicit)return [{text:explicit[2],field:normalize(explicit[1]).replace(/s$/u,''),subject:source.recordLabel+' '+number}];
  if(tag!=='tr')return [{text:whole}];
  const cells=[...markup.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/giu)]
    .map(cell=>htmlPlain(cell[1].replace(/<br\s*\/?\s*>/giu,' ')));
  if(cells.length!==3||!/^\d+$/u.test(cells[0])||!/^Location:/iu.test(cells[1]))return [{text:whole}];
  const subject=source.recordLabel+' '+cells[0];
  const [where,difficulty]=cells[1].replace(/^Location:\s*/iu,'').split(/\s+Difficulty:\s*/iu);
  return [{text:where,field:'location',subject,column:2},
    ...(difficulty?[{text:difficulty,field:'difficulty',subject,column:2}]:[]),
    {text:cells[2],field:'reward',subject,column:3}];
}
function navigationReferences(markup,pageUrl,heading){
  const page=URL.parse(pageUrl??'');
  if(!page)return [];
  const refs=new Map();
  const attribute=(attrs,name)=>{
    const match=attrs.match(new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27)','iu'));
    return match?.[1]??match?.[2]??'';
  };
  const address=(attrs,name)=>{
    const raw=attribute(' '+attrs,name);
    const url=raw&&URL.parse(raw.replace(/&amp;/giu,'&'),page);
    return url?.protocol==='https:'&&!url.username&&!url.password&&!url.port?url:null;
  };
  const imageFile=url=>url&&/\.(?:avif|jpe?g|png|webp)$/iu.test(url.pathname);
  const linkedImages=new Set();
  for(const [,attrs,image] of markup.matchAll(/<a\b([^>]*)>\s*(<img\b[^>]*>)\s*<\/a>/giu)){
    const url=address(attrs,'href');
    if(url?.origin!==page.origin||!imageFile(url))continue;
    const label=htmlPlain(attribute(image,'alt'))||heading;
    refs.set(url.href,{type:'image',label,url:url.href});
    linkedImages.add(image);
  }
  for(const [image,attrs] of markup.matchAll(/<img\b([^>]*)>/giu)){
    if(linkedImages.has(image))continue;
    const label=htmlPlain(attribute(' '+attrs,'alt'));
    const url=address(attrs,'data-src')??address(attrs,'src');
    if(!label||/^:\w+:$/u.test(label)||!imageFile(url))continue;
    if(url.origin===page.origin)refs.set(url.href,{type:'image',label,url:url.href});
    else if(/<figcaption\b/iu.test(markup))refs.set(url.href,{type:'image link',label,url:url.href});
  }
  for(const [,attrs,content] of markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/giu)){
    const url=address(attrs,'href');
    const label=htmlPlain(content);
    const timestamp=url&&(url.searchParams.get('t')??url.searchParams.get('start')??new URLSearchParams(url.hash.slice(1)).get('t'));
    if(label&&timestamp&&/^(?:\d+|(?:\d+h)?(?:\d+m)?\d+s|\d+m|\d+h)(?:,\d+)?$/iu.test(timestamp))
      refs.set(url.href,{type:'timestamped link',label,url:url.href});
  }
  return [...refs.values()];
}
function htmlWalkthrough(body,identity,section,continuation,source,needs){
  const title=htmlPlain(body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/iu)?.[1]??'');
  const pageTitle=htmlPlain(body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)?.[1]??'');
  const linked=source.ordered&&body.includes('href="'+source.url+'"');
  const infobox=source.dynamic?body.match(/<table\b[^>]*class=["'][^"']*\binfobox\b[^"']*["'][^>]*>[\s\S]*?<\/table>/iu)?.[0]:null;
  if(!linked&&!scopeMatch(title+' '+pageTitle,source.pageTitle??identity.title)&&
    !(infobox&&scopeMatch(htmlPlain(infobox),identity.title)))return null;
  const exact=source.dynamic?exactNumberedTopic(section,identity):null;
  const wholeTarget=exact&&scopeMatch(title+' '+pageTitle,exact);
  const sections=[];
  const hasScope=()=>!exact||wholeTarget||sections.some(row=>scopeMatch(row.label,exact));
  const completeChapter=source.dynamic&&fold(section)!==fold(identity.title)&&scopeMatch(title+' '+pageTitle,section);
  const wholePage=completeChapter||Boolean(source.pageTitle||source.ordered)&&scopeMatch(title+' '+pageTitle,source.sectionHeading??section);
  if((source.pageTitle||source.ordered)&&!wholePage)return null;
  const candidates=[],focus=new Set(routeWords(continuation?.heading??section).filter(word=>!/^[0-9]+$/u.test(word)));
  const priorities=new Set(needs.flat().filter(word=>word.length>2));
  let heading='',anchor='',block=0;
  let safe=body.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/giu,(match)=>match.replace(/[^\n]/gu,' '));
  const target=source.ordered&&continuation?.heading.match(/(?:chamber|stage)\s+(\d+)$/iu);
  if(source.ordered){
    safe=safe.replace(/<p>\s*<(?:strong|b)>\s*(\d+-\d+)\s*<\/(?:strong|b)>\s*<\/p>/giu,'<h3>$1</h3>');
    heading=section;
  }
  const elements=source.table?/<(h[2-4]|p|li|tr|figure)\b([^>]*)>([\s\S]*?)<\/\1>/giu:
    /<(h[2-4]|p|li|figure)\b([^>]*)>([\s\S]*?)<\/\1>/giu;
  for(const match of safe.matchAll(elements)){
    if(match[1][0].toLowerCase()==='h'){
      heading=htmlPlain(match[3]).replace(/\[\s*edit\s*\]/giu,'').trim();
      const level=Number(match[1].slice(1));
      while(sections.at(-1)?.level>=level)sections.pop();
      sections.push({level,label:heading});
      anchor=match[2].match(/\bid=["']([^"']+)["']/iu)?.[1]??
        match[3].match(/class="mw-headline"\s+id="([^"]+)"/iu)?.[1]??'';block=0;continue;
    }
    if(!heading||wholePage&&/^(?:map|individual maps|related links|comments|recent posts|quick guide menu|next stage|previous stage|video|top)$/iu.test(heading)||
      source.topicArticle&&(exclusions.test(heading)||/^(?:contents|video walkthrough|glitches|navigation menu|personal tools)$/iu.test(heading)))continue;
    if(!hasScope()||source.dynamic&&!historicalRequest(section)&&sections.some(row=>historical(row.label)))continue;
    if(target&&(!/^\d+-\d+$/u.test(heading)||Number(heading.split('-')[1])!==Number(target[1])))continue;
    const line=safe.slice(0,match.index).split('\n').length;
    block++;
    const content=htmlPlain(source.table?match[3].replace(/<\/t[dh]>/giu,' '):match[3]);
    const references=navigationReferences(match[3],source.pageUrl,heading);
    if(references.length&&!content){
      candidates.push({score:1,kind:'reference',field:'route illustration',text:'Illustration under the source heading: '+heading,
        navigationReferences:references,sectionPath:sections.map(part=>part.label),locator:{line,section:heading,anchor,element:match[1],block}});
    }
    for(const row of htmlFields(source,heading,match[1],match[3],content)){
      for(const fragment of row.text.split(/(?<=[.!?])\s+(?=[A-Z])/u)){
        if(fragment.length<(row.field?3:wholePage?14:24)&&!references.length)continue;
        if(!fragment)continue;
        const tokens=new Set(routeWords([heading,row.subject,fragment].filter(Boolean).join(' ')));
        const score=[...focus].filter(word=>tokens.has(word)).length*3+
          [...priorities].filter(word=>tokens.has(word)).length*4+Number(scopeMatch(heading,section))+
          Number(wholePage&&Boolean(category(heading+' '+fragment)||/\bwarp\b/iu.test(heading)));
        if(score)candidates.push({score,kind:row.field==='reward'?'resource':category(fragment)??'reference',text:fragment,
          field:row.field,subject:row.subject,sectionPath:sections.map(part=>part.label),
          ...(references.length?{navigationReferences:references}:{}),
          locator:{line,section:heading,anchor,element:match[1],block,column:row.column}});
      }
    }
  }
  const selected=completeChapter?candidates.sort((a,b)=>a.locator.line-b.locator.line):
    candidates.sort((a,b)=>b.score-a.score||a.locator.line-b.locator.line).slice(0,source.ordered?32:source.recordLabel?22:14);
  const passages=selected.map(({score,...row})=>row);
  return passages.length?{title:pageTitle||title,passages}:null;
}

async function publicWikiArticle(sources,index,title,identity,section,signal){
  const path=(index.pagePath??'/wiki/')+title.replaceAll(' ','_').split('/').map(encodeURIComponent).join('/');
  const page=await sources.get(new URL(path,index.origin),{signal,kind:'html',robots:true,modelEvidence:true,limit:850_000});
  const heading=htmlPlain(page.body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/iu)?.[1]??'');
  if(!heading||!scopeMatch(heading,title))return null;
  const revision=Number(page.body.match(/"wgRevisionId"\s*:\s*(\d+)/u)?.[1])||null;
  const article=page.body.match(/<div\b[^>]*class="[^"]*\bmw-parser-output\b[^"]*"[^>]*>([\s\S]*)/iu)?.[1]??'';
  if(!article)return null;
  let excerpt=article.split(/<div\b[^>]*(?:class="printfooter|id="catlinks")/iu)[0];
  if(!scopeMatch(heading,identity.title)){
    const headings=[...excerpt.matchAll(/<h([2-5])\b[^>]*>([\s\S]*?)<\/h\1>/giu)];
    const scoped=headings.find(row=>{
      const label=htmlPlain(row[2]).replace(/\[\s*edit\s*\]/giu,'').trim();
      return fold(label)===fold(identity.title);
    });
    if(!scoped)return null;
    const end=headings.find(row=>row.index>scoped.index&&Number(row[1])<=Number(scoped[1]))?.index;
    excerpt=excerpt.slice(scoped.index,end);
  }
  const result=htmlWalkthrough('<h1>'+heading+'</h1><h2>Overview</h2>'+excerpt,identity,section,null,
    {pageTitle:heading,sectionHeading:heading,table:true,topicArticle:true,pageUrl:page.url},[]);
  if(!result)return null;
  return {origin:index.label,tier:index.tier,title:heading,url:page.url,revision,digest:page.digest,license:index.license,
    applicability:'Matching game article or scoped game subsection. Installation-specific claims need separate evidence.',
    passages:result.passages.map(row=>({...row,locator:{...row.locator,line:undefined},
      id:hash([page.url,page.digest,row.locator,row.text]).slice(0,24)}))};
}

export const pagesField={type:'array',items:{type:'object',properties:{title:{type:'string'},url:{type:'string'}},
  required:['title','url'],additionalProperties:false}};
export const pagesInstruction='In pages, list the pages you read that cover it, best first, with their full https addresses exactly as found.';
export function searchLeads(searchSources,pages){
  const found=new Map();
  for(const row of [...(Array.isArray(searchSources)?searchSources:[]),...(Array.isArray(pages)?pages:[])]){
    const link=URL.parse(String(row?.url??'').trim());
    if(!link||link.protocol!=='https:'||link.port||link.username||link.password||link.href.length>600)continue;
    link.hash='';
    if(!found.has(link.href))found.set(link.href,{url:link.href,title:String(row?.title||link.hostname).slice(0,160)});
    if(found.size>=12)break;
  }
  return [...found.values()];
}

export async function followResearchLeads(identity,section,leads,{fetcher=fetch,signal,known=[],publicHost}={}){
  const sources=new BoundedSources(fetcher,{limit:12,...(publicHost?{publicHost}:{})}), visited=new Map();
  const knownURLs=new Set(known.map(url=>url.split('#')[0]));
  const knownDomains=new Set(known.map(url=>new URL(url).hostname.replace(/^www\./u,'')));
  const priority=lead=>Number(knownDomains.has(new URL(lead.url).hostname.replace(/^www\./u,'')));
  const documents=[], scans=[];
  for(const lead of leads.slice(0,12).sort((a,b)=>priority(a)-priority(b))){
    if(scans.length>=5)break;
    const url=new URL(lead.url), domain=url.hostname.replace(/^www\./u,'');
    if((visited.get(domain)??0)>=2||knownURLs.has(url.href.split('#')[0]))continue;
    visited.set(domain,(visited.get(domain)??0)+1);
    if(url.search&&!/^\?oldid=\d+$/u.test(url.search)||/\.(?:pdf|zip|exe|jpe?g|png|mp4|webm)$/iu.test(url.pathname)){
      scans.push({origin:domain,state:'reference link',reason:'unsupported lead format'});continue;
    }
    url.hash='';
    try{
      const page=await sources.get(url,{signal,kind:'html',robots:true,modelEvidence:true,articleRedirect:true,limit:850_000,open:true});
      const result=htmlWalkthrough(page.body,identity,section,null,{table:true,topicArticle:true,dynamic:true,pageUrl:page.url},[]);
      if(!result){scans.push({origin:domain,state:'reference link',reason:'game or topic not established'});continue;}
      const revision=Number(page.body.match(/"wgRevisionId"\s*:\s*(\d+)/u)?.[1])||null;
      const canonical=page.body.match(/<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["']/iu)?.[1];
      const lineage=canonical?URL.parse(canonical,url)?.hostname.replace(/^www\./u,''):null;
      documents.push({origin:domain,tier:'search-discovered public guide',title:result.title,url:page.url,revision,digest:page.digest,lineage,
        applicability:'Game and topic matched. Installation and prerequisites need separate review.',
        passages:result.passages.map(row=>({...row,id:hash([page.url,page.digest,row.locator,row.text]).slice(0,24)}))});
      scans.push({origin:domain,state:'followed public lead'});
    }catch(error){
      signal?.throwIfAborted();
      scans.push({origin:domain,state:'reference link',reason:error.code??'fetch_failed',
        ...(error.code==='source_unavailable'?{detail:error.message}:{} )});
    }
  }
  return {documents,scans};
}

export function disagreements(documents){
  const values=new Map();
  for(const doc of documents)for(const fact of doc.passages.filter(row=>row.field)){
    const subject=fact.subject??fact.locator.section;
    const key=JSON.stringify([fold(subject),fact.field]);
    if(!values.has(key))values.set(key,{field:fact.field,subject,entries:[]});
    values.get(key).entries.push({value:fact.text,origin:doc.origin,locator:fact.locator,url:doc.url});
  }
  return [...values.values()].filter(({entries})=>new Set(entries.map(entry=>entry.origin)).size>1&&
    new Set(entries.map(entry=>fold(entry.value))).size>1);
}

export async function discoverLibrary(identity,area,{fetcher=fetch,signal,expanded=false,customizations,after,topic=false}={}){
  const section=text(area,'Area, chapter or objective to research',180);
  const needs=customizations?relevantInstructions(customizations).map(row=>words(row.topic)).filter(parts=>parts.length):[];
  const sources=new BoundedSources(fetcher,{limit:expanded||topic?32:14});
  const applicable=topic?[...indexes,broadIndex,...topicIndexes]:expanded?[...indexes,broadIndex]:indexes;
  const topicTerms=routeWords(section);
  const topicScore=value=>topicTerms.filter(word=>routeWords(value).includes(word)).length;
  const installation=expanded&&/\b(?:pc|windows|linux|mac(?:os)?)\b/i.test(identity.platform)?(async()=>{
    try{
      const search=await sources.get(endpoint(installationIndex,{action:'query',list:'search',srwhat:'title',
        srsearch:identity.title,srlimit:'4',srprop:''}),{kind:'json',robots:true,signal});
      const page=JSON.parse(search.body).query?.search?.find(row=>fold(row.title)===fold(identity.title));
      return page?{origin:installationIndex.label,state:'reference link',title:page.title,
        url:installationIndex.origin+'/wiki/'+encodeURIComponent(page.title.replaceAll(' ','_'))}:
        {origin:installationIndex.label,state:'no matching installation reference'};
    }catch(error){
      signal?.throwIfAborted();
      return {origin:installationIndex.label,state:'source unavailable',reason:error.code??'fetch_failed'};
    }
  })():Promise.resolve(null);
  const scans=await Promise.all(applicable.map(async index=>{
    try{
      const parent=numberedScope(section)?.[1]??null;
      const query=index.qualified?fold(identity.title)+' '+(parent??section):section;
      const search=async value=>{
        const page=await sources.get(endpoint(index,{action:'query',list:'search',srsearch:value,srlimit:expanded?'8':'4'}),
          {kind:'json',robots:true,signal,modelEvidence:true});
        return JSON.parse(page.body).query?.search??[];
      };
      const results=await search(query);
      const matches=title=>scopeMatch(title,section)||index.qualified&&parent&&fold(title.split('/').at(-1))===fold(parent);
      if(expanded&&index.qualified&&!results.some(row=>matches(row.title))){
        for(const alternative of await search(parent??section)){
          if(!results.some(row=>row.pageid===alternative.pageid))results.push(alternative);
        }
      }
      const selected=results.filter(row=>Number.isSafeInteger(row.pageid)&&typeof row.title==='string'&&
        (topic?(topicScore(row.title)>0||topicScore(cleanup(row.snippet??''))>=Math.min(2,topicTerms.length)):
          matches(row.title)))
        .sort((a,b)=>topic?topicScore(b.title)-topicScore(a.title):0).slice(0,topic?3:2);
      for(const hit of selected){
        if(topic&&index.htmlArticle){
          const article=await publicWikiArticle(sources,index,hit.title,identity,section,signal);
          if(article)return {state:'found',origin:index.label,source:article};
          continue;
        }
        const raw=await sources.get(endpoint(index,{action:'parse',pageid:String(hit.pageid),prop:'wikitext|sections|revid',redirects:'1'}),
          {kind:'json',robots:true,signal,modelEvidence:true});
        const page=JSON.parse(raw.body).parse;
        if(!Number.isSafeInteger(page?.revid)||typeof page.wikitext!=='string'||!namedGame(index,page.title,page.wikitext,identity))continue;
        const title=page.title;
        const url=index.origin+(index.pagePath??'/wiki/')+title.replaceAll(' ','_').split('/').map(encodeURIComponent).join('/')+'?oldid='+page.revid;
        const revisionUrl=endpoint(index,{action:'parse',oldid:String(page.revid),prop:'wikitext|sections|revid'}).href;
        const scoped=stagePassages(page,section,identity);
        const continuation=after&&scoped===null?continuationPassages(page.wikitext,page.sections??[],after):null;
        const sourcePassages=scoped??continuation?.passages??extractWikiPassages(page.wikitext,page.sections??[],identity);
        const passages=sourcePassages.map(row=>({
          ...row,id:hash([url,row.locator.line,row.text]).slice(0,24),
        }));
        const seen=new Set(passages.map(row=>normalize(row.text)));
        if(topic){
          const sections=new Map((page.sections??[]).map(row=>[cleanup(row.line),row.anchor]));
          let heading='Overview', anchor='';
          for(const [i,line] of page.wikitext.split(/\r?\n/u).entries()){
            if(passages.length>=70)break;
            const header=line.match(/^\s*={2,}\s*(.*?)\s*={2,}\s*$/u);
            if(header){heading=cleanup(header[1]);anchor=sections.get(heading)??'';continue;}
            if(/^\s*(?:\||\{\{|<!--|\[\[(?:File|Category))/iu.test(line)||exclusions.test(heading))continue;
            const excerpt=cleanup(line);
            const value=normalize(excerpt);
            if(excerpt.length<28||excerpt.length>425||seen.has(value)||!topicScore(heading+' '+excerpt))continue;
            seen.add(value);
            passages.push({kind:category(excerpt)??'reference',field:null,text:excerpt,locator:{line:i+1,section:heading,anchor},
              id:hash([url,i+1,excerpt]).slice(0,24)});
          }
        }
        for(const [i,line] of (scoped===null?page.wikitext.split(/\r?\n/):[]).entries()){
          if(!needs.length||passages.length>=56)break;
          const excerpt=cleanup(line);
          const value=normalize(excerpt);
          if(excerpt.length<24||excerpt.length>280||seen.has(value)||
            !needs.some(need=>need.every(token=>words(value).includes(token))))continue;
          seen.add(value);
          passages.push({kind:'reference',field:null,text:excerpt,locator:{line:i+1,section:'Source text',anchor:''},
            id:hash([url,i+1,excerpt]).slice(0,24)});
        }
        if(!passages.length)continue;
        return {state:'found',origin:index.label,source:{origin:index.label,tier:index.tier,title,url,revisionUrl,revision:page.revid,
          ...(index.license?{license:index.license}:{}),
          digest:hash(page.wikitext),search:{query,results:results.length},
          applicability:'Game identity matched. Check the selected release, edition and difficulty before using a passage.',
          linkedGuideOrigins:indexes.filter(peer=>peer!==index&&page.wikitext.toLowerCase().includes(peer.label.toLowerCase())).map(peer=>peer.label),
          passages,...(continuation?{continuation:{matched:continuation.matched,heading:continuation.heading}}:{})}};
      }
      return {state:'no matching evidence',origin:index.label};
    }catch(error){
      signal?.throwIfAborted();
      return {state:'source unavailable',origin:index.label,reason:error.code??'fetch_failed'};
    }
  }));
  const documents=scans.flatMap(result=>result.source?[result.source]:[]);
  const continuation=documents.find(doc=>doc.continuation)?.continuation??null;
  const extra=[];
  const reference=await installation;
  const scopeChoices=[];
  const families=new Map();
  for(const doc of documents)for(const passage of doc.passages){
    const key=JSON.stringify([passage.locator.section,passage.kind]);
    if(!families.has(key))families.set(key,{section:passage.locator.section,kind:passage.kind,evidence:[]});
    families.get(key).evidence.push(passage.id);
  }
  const links=documents.flatMap(doc=>doc.passages.filter(row=>row.field==='next section').map(row=>({
    heading:row.text,origin:doc.origin,url:doc.url,revision:doc.revision,locator:row.locator,
  })));
  const successor=links.length&&new Set(links.map(row=>fold(row.heading))).size===1&&
    new Set(links.map(row=>new URL(row.url).hostname.replace(/^www\./u,''))).size>=2&&fold(links[0].heading)!==fold(section)?
    {heading:links[0].heading,evidence:links}:null;
  return {section,installation:identity,documents,candidateFamilies:[...families.values()],continuation,successor,scans:[...scans.map(({source,...row})=>row),...extra,...(reference?[reference]:[])],
    references:reference?.url?[reference]:[],scopeChoices,conflicts:disagreements(documents),
    ...(customizations?.rows.length?{instructionRevision:customizations.revision,
      instructionCoverage:customizations.rows.map(({id,applicability,status})=>({id,applicability,status}))}:{}),
    unknowns:[...(scopeChoices.length?['Choose which campaign’s opening route you are playing.']:[]),
      'Unvisited sources and hidden objectives','Unsupported version or difficulty changes','Exact routes and prerequisites lacking reviewed evidence'],
    exhaustive:false};
}
