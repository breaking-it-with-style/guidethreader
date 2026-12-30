// Finds out which game it is, and gets its name and picture from Steam.
import { normalize, text } from '../base/contracts.mjs';
import { BoundedSources } from './research.mjs';

const store='https://store.steampowered.com';
const platforms={windows:'Windows PC',linux:'Linux PC',mac:'macOS'};
const artHosts=new Set(['shared.akamai.steamstatic.com','shared.fastly.steamstatic.com','cdn.akamai.steamstatic.com',
  'cdn.cloudflare.steamstatic.com','cdn.fastly.steamstatic.com']);
export const storefrontImages=[...artHosts].map(host=>'https://'+host);
const plain=value=>String(value??'').replace(/<[^>]*>/gu,'').replace(/&amp;/gu,'&').replace(/&quot;/gu,'"')
  .replace(/&#39;|&apos;/gu,"'").trim();

function appArt(value,id){
  try{
    const url=new URL(value);
    if(url.protocol==='https:'&&artHosts.has(url.hostname)&&!url.port&&!url.username&&!url.password&&
      url.pathname.includes('/apps/'+id+'/')&&/\.(?:jpg|jpeg|png|webp)$/iu.test(url.pathname))return url.href;
  }catch{}
  return null;
}

export const ART_VERSION=2;
function storeArt(record,id){
  const header=appArt(record.header_image,id);
  const hero=header?appArt('https://'+new URL(header).hostname+'/store_item_assets/steam/apps/'+id+'/library_hero.jpg',id):null;
  const scenes=(Array.isArray(record.screenshots)?record.screenshots:[]).map(shot=>appArt(shot?.path_full,id)).filter(Boolean).slice(0,6);
  return {art:header,hero,scenes,artVersion:ART_VERSION};
}

export async function storeArtFor(id,{fetcher,signal}={}){
  if(!/^\d{1,10}$/u.test(String(id)))return null;
  const source=new BoundedSources(fetcher,{limit:3});
  const url=new URL('/api/appdetails',store);
  url.search=new URLSearchParams({appids:id,l:'english',cc:'US'});
  const response=await source.get(url,{signal,robots:true,kind:'json',limit:140_000});
  const record=JSON.parse(response.body)[id]?.data;
  return record?.steam_appid===Number(id)?storeArt(record,id):null;
}

export async function identifyGames(title,{fetcher,signal}={}){
  const query=text(title,'Game title',120);
  const source=new BoundedSources(fetcher,{limit:5});
  const options={signal,robots:true};
  const search=new URL('/search/suggest',store);
  search.search=new URLSearchParams({term:query,f:'games',cc:'US',l:'english'});
  const {body}=await source.get(search,{...options,kind:'html',limit:5_000_000});
  const found=new Map();
  for(const match of body.matchAll(/<a\b[^>]*\bdata-ds-appid="(\d{1,10})"[^>]*>[\s\S]*?<div class="match_name">([^<]{1,180})<\/div>/gu)){
    const [,id,title]=match;
    if(normalize(plain(title)).includes(normalize(query)))found.set(id,plain(title));
  }
  const candidates=[...found].sort((a,b)=>Number(normalize(b[1])===normalize(query))-Number(normalize(a[1])===normalize(query))).slice(0,3);
  const checked=await Promise.allSettled(candidates.map(([id])=>steamApp(id,source,options)));
  signal?.throwIfAborted();
  return checked.flatMap(result=>result.status==='fulfilled'&&result.value?[result.value]:[]);
}

async function steamApp(id,source,options,{game=true}={}){
  const url=new URL('/api/appdetails',store);
  url.search=new URLSearchParams({appids:id,l:'english',cc:'US'});
  const response=await source.get(url,{...options,kind:'json',limit:140_000});
  const record=JSON.parse(response.body)[id]?.data;
  if(record?.steam_appid!==Number(id)||!record.name)return null;
  if(!game)return {id,title:plain(record.name),type:record.type};
  if(record.type!=='game'||record.release_date?.coming_soon)return null;
  const supported=Object.entries(platforms).flatMap(([key,label])=>record.platforms?.[key]===true?[label]:[]);
  if(!supported.length)return null;
  return {id,title:plain(record.name),release:plain(record.release_date?.date),platforms:supported,edition:'Steam',
    publisher:plain(record.publishers?.[0]),...storeArt(record,id),source:store+'/app/'+id+'/',
    sourceType:'Publisher storefront',capturedAt:new Date().toISOString()};
}

export async function describeSteamApps(installed,{fetcher,signal,known=()=>null}={}){
  const wanted=installed.filter(app=>!known(app.appId));
  const dlcIds=[...new Set(installed.flatMap(app=>app.dlc))].filter(id=>!known(id));
  const source=new BoundedSources(fetcher,{limit:wanted.length+dlcIds.length+8});
  const options={signal,robots:true};
  const fetched=new Map();
  const settle=async (id,game)=>{try{fetched.set(id,await steamApp(id,source,options,{game}));}catch{fetched.set(id,undefined);}};
  const queue=[...wanted.map(app=>[app.appId,true]),...dlcIds.map(id=>[id,false])];
  await Promise.all(Array.from({length:Math.min(6,queue.length)},async()=>{
    while(queue.length){signal?.throwIfAborted();await settle(...queue.shift());}
  }));
  signal?.throwIfAborted();
  const record=id=>known(id)??fetched.get(id);
  return {fetched,games:installed.flatMap(app=>{
    const game=record(app.appId);
    if(!game?.platforms)return [];
    return [{...game,build:app.build,installed:!app.installing,...(app.installing?{installing:true}:{}),dlc:app.dlc.map(id=>record(id)?.title).filter(Boolean).sort()}];
  }).sort((a,b)=>a.title.localeCompare(b.title))};
}

export const launcherRecord=app=>({id:app.appId,title:app.title,release:'Unknown',platforms:['Windows PC'],edition:app.launcher??'Unknown',
  launcher:app.launcher??null,build:app.build??null,installed:!app.installing,...(app.installing?{installing:true}:{}),dlc:[...(app.dlc??[])].sort(),
  art:null,sourceType:app.launcher?'Installed with '+app.launcher:'Installed on this PC',capturedAt:new Date().toISOString()});

export const trackerSkipKey=(profile,game)=>'guide.tracker-skip.'+profile+'.'+game;
export const trackerFolderKey=(profile,game)=>'guide.tracker-folder.'+profile+'.'+game;
export const shownNamesKey=(profile,path)=>'guide.shown-names.'+profile+'.'+String(path).toLowerCase();

export const identificationKey=(profile,id)=>'guide.identification.'+profile+'.'+id;
export const gamePresentationKey=game=>'guide.presentation.'+game;
