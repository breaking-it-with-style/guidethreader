// In the browser: Home and the row of games.
import { api, by, line, loadLibrary, run } from '/companion.js';
import { startDeviceRelay } from '/guide-device.js';
import { canAnimate } from '/guide-presentation.js';

const carousel=by('library-cards');
let library, selection, nextObjective;
let personal={pinned:[],recent:[],editions:[]};
let loadRevision=0;

function button(parent,label,action,className){
  const control=line(parent,label,'button');
  control.type='button';
  if(className)control.className=className;
  control.addEventListener('click',run(action));
  return control;
}

const openGuide=(objective=null)=>document.dispatchEvent(new CustomEvent('guide-open',{detail:objective}));
const identityKey=identity=>identity&&JSON.stringify(['title','release','platform','edition','patch','difficulty','dlc','mods']
  .map(field=>identity[field]));
const notifySelected=()=>document.dispatchEvent(new Event('adventure-selected'));
const changeCampaign=id=>{
  const select=by('campaign');
  select.value=id;
  select.dispatchEvent(new Event('change'));
  notifySelected();
};

by('open-guide').addEventListener('click',()=>openGuide());
by('continue-adventure').addEventListener('click',()=>document.dispatchEvent(new CustomEvent('guide-continue',{
  detail:nextObjective?.id??null,
})));
by('pin-adventure').addEventListener('click',run(async()=>{
  if(!selection)return;
  const pinned=!personal.pinned.includes(selection);
  const updated=await api('guide.library.pin',{campaign:selection,pinned});
  personal={...personal,...updated};
  renderLibrary();
}));
for(const [id,direction] of [['library-left',-1],['library-right',1]]){
  by(id).addEventListener('click',()=>carousel.scrollBy({left:direction*carousel.clientWidth,behavior:'smooth'}));
}
const timeline=by('adventure-timeline');
for(const [id,direction] of [['timeline-left',-1],['timeline-right',1]]){
  by(id).addEventListener('click',()=>timeline.scrollBy({left:direction*timeline.clientWidth*.85,behavior:'smooth'}));
}
function timelineControls(){
  const available=timeline.clientWidth>0;
  by('timeline-left').disabled=!available||timeline.scrollLeft<2;
  by('timeline-right').disabled=!available||timeline.scrollLeft+timeline.clientWidth>=timeline.scrollWidth-2;
}
timeline.addEventListener('scroll',timelineControls,{passive:true});
new ResizeObserver(timelineControls).observe(timeline);
by('library-filter').addEventListener('input',renderLibrary);
by('library-view').addEventListener('change',renderLibrary);

const backdrop=document.createElement('div');
backdrop.id='page-backdrop';
backdrop.setAttribute('aria-hidden','true');
backdrop.append(document.createElement('div'),document.createElement('div'));
document.body.prepend(backdrop);
let backdropWanted=null, backdropTimer;
const backdropArt=(presentation,editionArt)=>
  [editionArt,presentation?.hero,...(presentation?.scenes??[]).slice(0,3),presentation?.art].filter(Boolean);
const themeIdentity=(presentation,title)=>presentation?.id?'store-'+presentation.id:String(title??'').trim().toLowerCase();
function setTheme(game){
  const seed=Array.from(game??'').reduce((value,letter)=>(Math.imul(value,31)+letter.codePointAt(0))>>>0,0);
  const hue=seed?seed%360:348;
  document.body.style.setProperty('--game-hue',hue);
  document.body.style.setProperty('--game-accent','hsl('+hue+' 54% 73%)');
}
export function showBackdrop(choices,game){
  const list=[...new Set(choices)];
  const key=[game,...list].join(' ');
  if(key===backdropWanted)return;
  backdropWanted=key;
  clearTimeout(backdropTimer);
  setTheme(game);
  const [first,second]=backdrop.children;
  let shown=first.classList.contains('shown')?first:second.classList.contains('shown')?second:null;
  const clear=()=>{shown?.classList.remove('shown');document.body.classList.remove('has-backdrop');};
  const failed=new Set();
  const schedule=index=>{
    if(list.length-failed.size<2)return;
    backdropTimer=setTimeout(()=>{
      const screen=by('adventure-guide').dataset.screen;
      if(!document.hidden&&canAnimate()&&['home','library'].includes(screen))attempt((index+1)%list.length);
      else schedule(index);
    },18_000);
  };
  const attempt=(index,tries=0)=>{
    if(backdropWanted!==key)return;
    if(tries>=list.length||!list.length){clear();return;}
    if(failed.has(index)){attempt((index+1)%list.length,tries+1);return;}
    const probe=new Image();
    probe.referrerPolicy='no-referrer';
    probe.onload=()=>{
      if(backdropWanted!==key)return;
      const next=shown===first?second:first;
      next.style.backgroundImage='url("'+list[index].replaceAll('"','%22')+'")';
      next.classList.add('shown');
      shown?.classList.remove('shown');
      shown=next;
      document.body.classList.add('has-backdrop');
      schedule(index);
    };
    probe.onerror=()=>{failed.add(index);attempt((index+1)%list.length,tries+1);};
    probe.src=list[index];
  };
  attempt(0);
}

function image(parent,url){
  if(!url)return;
  const art=line(parent,'','img');
  art.alt='';
  art.src=url;
  art.loading='lazy';
  art.referrerPolicy='no-referrer';
}

function cover(tile,edition,identity,presentation){
  const art=edition?.art??presentation?.art;
  if(art){image(tile,art);return;}
  tile.dataset.cover='typographic';
  const platform=line(tile,identity?.platform??'','small');
  platform.className='tile-platform';
}

function renderLibrary(){
  if(!library)return;
  const pin=by('pin-adventure'), pinned=personal.pinned.includes(selection);
  pin.textContent=pinned?'Unpin adventure':'Pin adventure';
  pin.setAttribute('aria-pressed',String(pinned));
  const query=by('library-filter').value.trim().toLowerCase();
  const filter=by('library-view').value;
  const games=new Map(library.games.map(row=>[row.id,row.identity]));
  const matches=value=>value.toLowerCase().includes(query);
  const saved=library.campaigns
    .filter(row=>(filter==='all'||personal[filter].includes(row.id))&&matches(row.name+' '+games.get(row.game)?.title))
    .sort((a,b)=>Number(personal.pinned.includes(b.id))-Number(personal.pinned.includes(a.id))||
      (personal.recent.indexOf(a.id)+1||999)-(personal.recent.indexOf(b.id)+1||999));
  const side=by('library-games'),featured=by('featured-guides'),position=carousel.scrollLeft,welcome=by('welcome-guide');
  side.replaceChildren();featured.replaceChildren();carousel.replaceChildren();welcome.replaceChildren();
  for(const row of saved){
    const identity=games.get(row.game);
    const edition=personal.editions.find(copy=>identityKey(copy.identity)===identityKey(identity));
    const label=edition?.name===row.name?edition.displayName??row.name:row.name;
    const pick=async()=>{
      const art=personal.presentations?.[row.game];
      showBackdrop(backdropArt(art,edition?.art),themeIdentity(art,identity?.title));
      changeCampaign(row.id);
    };
    const control=button(side,label,pick);
    const ownName=identity?.title&&!label.toLowerCase().includes(identity.title.toLowerCase());
    line(control,ownName?identity.title:identity?.platform??row.region,'small');
    const tile=button(carousel,'',pick,'library-tile');
    cover(tile,edition,identity,personal.presentations?.[row.game]);
    const caption=line(tile,label,'span');
    if(ownName){line(caption,'','br');line(caption,identity.title,'small');}
    for(const item of [control,tile])item.setAttribute('aria-current',selection===row.id?'page':'false');
  }
  if(filter==='all'){
    const opened=new Set(library.campaigns.map(campaign=>identityKey(games.get(campaign.game))));
    const offers=personal.editions.filter(edition=>!opened.has(identityKey(edition.identity))&&
      matches(edition.name+' '+edition.identity.title));
    if(offers.length)line(featured,'Reviewed guides','h3');
    for(const edition of offers){
      const start=async()=>{
        await loadLibrary((await api('guide.edition.open',{id:edition.id})).id);
        notifySelected();
      };
      button(featured,'Start '+(edition.displayName??edition.name),start);
      const tile=button(carousel,'',start,'library-tile');
      cover(tile,edition,edition.identity);
      line(tile,edition.displayName??edition.name,'span');
      if(!library.campaigns.length){
        const entry=line(welcome,'','article');
        image(entry,edition.art);
        line(entry,edition.name,'h3');
        line(entry,edition.description);
        button(entry,'Start reviewed guide',start,'hero-action');
      }
    }
  }
  by('library-carousel').hidden=!carousel.childElementCount;
  carousel.scrollLeft=position;
}

const starter=by('starter-edition');
starter.addEventListener('change',()=>{
  const edition=personal.editions.find(row=>row.id===starter.value);
  if(!edition)return;
  document.dispatchEvent(new CustomEvent('guide-starter',{detail:edition}));
  starter.value='';
});
function renderStarters(){
  const current=starter.value;
  by('starter-edition-label').hidden=!personal.editions.length;
  starter.replaceChildren(new Option('Choose one',''),
    ...personal.editions.map(edition=>new Option(edition.name,edition.id)));
  if([...starter.options].some(option=>option.value===current))starter.value=current;
}

export async function loadHomeLibrary(data){
  library=data;
  by('library-profile').textContent=data.profile.name;
  by('settings-profile').textContent='Signed in as '+data.profile.name+'.';
  if(!data.campaigns.length)by('new-adventure').open=true;
  startDeviceRelay();
  const request=++loadRevision;
  const snapshot=await api('guide.library');
  if(request!==loadRevision)return;
  personal=snapshot;
  renderStarters();
  renderLibrary();
}

export async function selectHome(campaign){
  if(selection===campaign)return;
  selection=campaign;
  renderLibrary();
  if(!campaign)return;
  const state=await api('guide.library.use',{campaign});
  if(selection!==campaign)return;
  personal={...personal,...state};
  renderLibrary();
}

export function renderHome(snapshot){
  const {campaign,rows,edition,routeOrder,presentation}=snapshot;
  const byId=new Map(rows.map(row=>[row.id,row]));
  const ready=routeOrder.map(id=>byId.get(id)).filter(row=>row&&!row.budgetReason);
  nextObjective=ready[0];
  const art=by('adventure-art'),coverage=by('adventure-coverage');
  const editionArt=Object.values(edition?.chapters??{}).find(chapter=>chapter.area===campaign.region)?.art??edition?.art;
  const choices=editionArt?[editionArt]:[presentation?.hero,...(presentation?.scenes??[]),presentation?.art].filter(Boolean);
  const areaArt=choices[0];
  showBackdrop(backdropArt(presentation,editionArt),themeIdentity(presentation,snapshot.game.title));
  const credit=by('art-credit');
  art.hidden=!areaArt;
  credit.hidden=art.hidden;
  credit.replaceChildren();
  if(areaArt){
    let next=1;
    art.onerror=()=>{if(next<choices.length)art.src=choices[next++];else art.hidden=true;};
    art.referrerPolicy='no-referrer';
    art.src=areaArt;
    if(editionArt)credit.textContent='Original atmosphere illustration';
    else {
      const publisher=line(credit,[presentation.publisher,'Steam storefront art'].filter(Boolean).join(' · '),'a');
      publisher.href=presentation.source;publisher.target='_blank';publisher.rel='noopener noreferrer';
    }
    by('adventure-rail').style.setProperty('--rail-art','url("'+(presentation?.scenes?.[0]??areaArt)+'")');
  }else{
    art.removeAttribute('src');
    by('adventure-rail').style.removeProperty('--rail-art');
  }
  const whole=snapshot.wholeGuide;
  const written=whole?.sections?.filter(row=>row.reader||row.published?.length).length??0;
  coverage.hidden=false;
  coverage.textContent=edition?.coverage??(rows.length?'Progress covers the sections published so far. Other areas remain open for research.':
    written?'You can read the chapters already written. Reviewed checklists are still unavailable.':
    'No reviewed objectives are published for this adventure yet. You can research the starting area and keep your own notes.');
  by('adventure-location').textContent=snapshot.here;
  const stats=by('adventure-counts');
  stats.replaceChildren();timeline.replaceChildren();
  const scoped=rows.filter(row=>row.inScope),completed=scoped.filter(row=>row.status.state==='COMPLETE').length;
  const percentage=scoped.length?Math.round(completed/scoped.length*100):0;
  by('completion-percentage').textContent=scoped.length?completed+'/'+scoped.length:'–';
  by('completion-ring').style.setProperty('--completion',percentage+'%');
  const route=scoped.filter(row=>row.category==='story'||row.nextArea||row.chapterStop);
  const areas=Map.groupBy(route.length?route:scoped,row=>row.chapter??row.region);
  for(const [name,chapter] of areas){
    const item=line(timeline,'','li');
    const completed=chapter.filter(row=>row.inScope&&row.status.state==='COMPLETE').length;
    const target=chapter.find(row=>row.inScope&&row.status.state==='ELIGIBLE')??chapter.find(row=>row.inScope);
    const total=chapter.filter(row=>row.inScope).length;
    const label=name;
    item.dataset.completed=String(total>0&&total===completed);
    item.dataset.current=String(chapter.some(row=>row.id===nextObjective?.id)||
      name===campaign.region&&!nextObjective);
    if(target){
      const stop=button(item,label,async()=>openGuide(target.id));
      line(stop,completed+'/'+total,'small');
    }
    else line(item,label,'span');
  }
  const beyond=line(timeline,'','li');
  beyond.dataset.unknown='true';
  line(beyond,'Further coverage','span');
  line(beyond,'Open for research','small');
  const current=timeline.querySelector('[data-current=true]');
  timeline.scrollLeft=current?Math.max(0,current.offsetLeft-timeline.offsetLeft-timeline.clientWidth*.3):0;
  timelineControls();
  const visibleStates={ELIGIBLE:'Available now',DEFERRED:'Set aside',MISSED:'Window closed'};
  for(const [state,label] of Object.entries(visibleStates)){
    const total=scoped.filter(row=>row.status.state===state).length;
    if(total){const el=line(stats,'','span');line(el,label,'small');line(el,String(total),'strong');}
  }
  const categories={story:'Story',equipment:'Equipment',collectible:'Collectibles',achievement:'Achievements',
    optional:'Optional activities',preparation:'Preparation',unlock:'Unlocks',...edition?.categoryNames};
  const icons={story:'◇',equipment:'◈',collectible:'✦',achievement:'★',optional:'◇',preparation:'≡',unlock:'↳',photo:'◎'};
  for(const [category,label] of Object.entries(categories)){
    const entries=rows.filter(row=>row.inScope&&row.category===category);
    if(entries.length){
      const counter=line(stats,'','span');
      counter.dataset.icon=icons[category]??'·';
      line(counter,label,'small');
      line(counter,entries.filter(row=>row.status.state==='COMPLETE').length+'/'+entries.length,'strong');
    }
  }
  by('continue-adventure').hidden=false;
  by('open-guide').hidden=false;
  const status=by('guide-status');
  const count=written+' of '+(whole?.sections?.length??0)+' outlined sections readable';
  const guideStatus={paused:'Guide paused','source-gap':'Guide needs more sources',complete:'Guide research pass finished',
    outlining:'Planning the guide',researching:'Writing the guide'};
  status.textContent=whole?(guideStatus[whole.state]??'Walkthrough')+(whole.sections?.length?' · '+count:''):
    campaign.mode==='complete'?'Complete walkthrough':campaign.mode==='audit'?'Progress audit':'Interactive guide';
  status.hidden=false;
  const recommendations=by('recommendation-entries');
  recommendations.replaceChildren();
  const side=ready.find(item=>item.priority!=='mandatory'&&item.id!==nextObjective?.id);
  const ahead=nextObjective&&rows.find(item=>item.inScope&&item.requiredFirst?.includes(nextObjective.title)&&item.id!==side?.id);
  for(const [label,row] of [['On your route',nextObjective],['Optional stop',side],['Opens after this',ahead]]){
    if(!row)continue;
    const card=button(recommendations,'',async()=>openGuide(row.id),'recommendation-card');
    card.dataset.icon=icons[row.category]??'◇';
    const scene=presentation?.scenes?.[1]??presentation?.scenes?.[0]??areaArt;
    if(scene&&label==='On your route')image(card,scene);
    line(card,label,'small');
    line(card,row.title,'strong');
    const readyNow=label!=='Opens after this';
    if(readyNow&&row.access?.location)line(card,'Start at '+row.access.location,'small');
  }
  document.querySelector('.adventure-tools > .map-reference')?.remove();
  if(edition?.maps){
    const maps=line(document.querySelector('.adventure-tools'),edition.maps.title,'a');
    maps.className='map-reference';
    maps.href=edition.maps.url;
    maps.target='_blank';
    maps.rel='noopener noreferrer';
  }
  by('home-recommendations').hidden=!recommendations.childElementCount;
}
