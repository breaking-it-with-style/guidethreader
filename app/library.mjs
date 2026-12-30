// Adding a game, its guide, its settings, and everything the Library asks for.
import { decode, demand, hash, json, normalize, scope, STAGES, text } from '../base/contracts.mjs';
import { auditView, opportunities, plan, walkthroughChoices } from '../base/planner.mjs';
import { discoverLibrary } from './library-research.mjs';
import { currentMemory, recordMemory } from './memory.mjs';
import { instructionCoverage, instructionView, resolveInstructions, saveInstruction, setPersonalDefaults } from '../base/customizations.mjs';
import { checkpointPolicy, saveCheckpointPolicy } from '../base/checkpoint-policy.mjs';
import { checkpointObservations, planCheckpoint } from '../base/checkpoint.mjs';
import { calibrationHandlers } from './calibration.mjs';
import { findSection, pageNow, readerPosition, saveReaderPosition, sections } from './workspace.mjs';
import { editionFor, installReviewedEdition, openReviewedEdition, publishedEditions, reviewedEdition, syntheticIdentity } from './guide-editions.mjs';
import { ART_VERSION, describeSteamApps, gamePresentationKey, identificationKey, identifyGames, launcherRecord, shownNamesKey, storeArtFor, trackerFolderKey, trackerSkipKey } from './game-identification.mjs';
import { isAppId, shownFolder, shownNames } from './game-devices.mjs';
import { recordAdventureStart } from './restart-and-delete.mjs';
import { freeName, noteRun } from './runs.mjs';
import { closeSetup, openSetup, runSetupView } from './run-setup.mjs';
import { currentArea } from './where-the-player-is.mjs';

const anchorUrl=(doc,passage)=>doc.url+(passage.locator.anchor?'#'+encodeURIComponent(passage.locator.anchor):'');
const studyKey=id=>'phase4c.library-study.'+id;
const localKey=id=>'phase4c.library-campaign.'+id;
const categories={navigation:'navigation',requirement:'unlock',collectible:'collectible',optional:'optional',
  progression:'story',resource:'preparation',reference:'activity'};

export function generationStatus(db,profile,campaign){
  const key=db.setting('phase4c.generation-current.'+campaign);
  const result=key?db.setting(key):null;
  if(!result)return null;
  const revision=resolveInstructions(db,profile,campaign).revision;
  const stale=result.instructionRevision&&result.instructionRevision!==revision||
    (result.checkpointRevision??0)!==checkpointPolicy(db,campaign).revision;
  return stale?{section:result.section,state:'needs-refresh'}:result;
}

export function libraryHandlers({db,research,catalogue},{fetcher,discover=discoverLibrary,privateGuide=false,isolatedDevelopment=false,refreshObservedState,workshopSnapshot,wholeGuide,deviceFor=()=>null,pickedFor=actor=>'guide.picked-program.'+actor.id}={}){
  const playerLibrary=privateGuide&&!isolatedDevelopment;
  const calibration=calibrationHandlers({db,discover,fetcher,studyKey});
  const artTried=new Set();
  const freshArt=game=>{
    const item=db.setting(gamePresentationKey(game));
    if(!item?.id||(item.artVersion??0)>=ART_VERSION||artTried.has(game))return null;
    artTried.add(game);
    return storeArtFor(item.id,{fetcher,signal:AbortSignal.timeout(60_000)}).then(art=>{
      const now=db.setting(gamePresentationKey(game));
      if(art&&now?.id===item.id)db.set(gamePresentationKey(game),{...now,...art,art:art.art??now.art});
    },()=>{});
  };
  return async ({input,actor,output,signal,queue})=>{
    if(input.op==='library'&&playerLibrary){
      const rows=db.all(`SELECT c.id,c.name,c.game,c.character,c.slot,c.mode,c.region,c.paused,g.identity,g.knowledge_revision
        FROM campaigns c JOIN games g ON g.id=c.game WHERE c.profile=? ORDER BY c.rowid DESC`,actor.id);
      const campaigns=[],games=new Map();
      for(const {identity:raw,knowledge_revision,...row} of rows){
        const identity=decode(raw);
        if(syntheticIdentity(identity))continue;
        campaigns.push(row);
        games.set(row.game,{id:row.game,identity,knowledge_revision});
      }
      output(200,{profile:actor,campaigns,games:[...games.values()],controls:queue.controls()});
      return true;
    }
    if(typeof input.op!=='string'||!input.op.startsWith('guide.'))return false;
    const profile=actor.id;
    const libraryKey='guide.library.'+profile;
    const library=()=>db.setting(libraryKey,{pinned:[],recent:[]});
    if(input.op==='guide.library'){
      const installations=db.all('SELECT DISTINCT game FROM campaigns WHERE profile=?',profile);
      const refreshing=installations.map(({game})=>freshArt(game)).filter(Boolean);
      if(refreshing.length)await Promise.race([Promise.all(refreshing),new Promise(done=>setTimeout(done,4000).unref?.())]);
      const presentations=Object.fromEntries(installations.flatMap(({game})=>{
        const item=db.setting(gamePresentationKey(game));
        return item?[[game,item]]:[];
      }));
      output(200,{...library(),editions:playerLibrary?[]:publishedEditions(),presentations});return true;
    }
    if(input.op==='guide.identify'){
      try{
        const choices=await identifyGames(input.title,{fetcher,signal});
        for(const record of choices)db.set(identificationKey(profile,record.id),record);
        output(200,{choices,note:choices.length?'':'No matching Steam game was found. You can still add it by name.'});
      }catch(error){
        signal?.throwIfAborted();
        output(200,{choices:[],note:'The storefront did not respond. You can still add the game by name.'});
      }
      return true;
    }
    if(input.op==='guide.installed'){
      const device=deviceFor(actor);
      if(!device){output(200,{device:null,games:[]});return true;}
      const installed=await device.installedApps().catch(()=>[]);
      const steamKey=id=>'guide.steam-app.'+id;
      const steam=installed.filter(app=>/^\d{1,12}$/u.test(app.appId));
      const {fetched,games}=await describeSteamApps(steam,{fetcher,signal,known:id=>db.setting(steamKey(id))})
        .catch(()=>({fetched:new Map(),games:[]}));
      for(const [id,record] of fetched)if(record!==undefined)db.set(steamKey(id),record??{id,notGame:true});
      const others=installed.filter(app=>!/^\d{1,12}$/u.test(app.appId)&&app.title).map(launcherRecord);
      const all=[...games,...others].sort((a,b)=>a.title.localeCompare(b.title));
      for(const game of all)db.set(identificationKey(profile,game.id),game);
      const programs=device.programs?(await device.programs().catch(()=>[])).map(row=>({id:row.appId,title:row.title,folder:row.installFolder,publisher:row.publisher??null})):[];
      output(200,{device:device.label,games:all,programs,browse:Boolean(device.browse||device.remote)});return true;
    }
    if(input.op==='guide.installed.pick'){
      const device=deviceFor(actor);
      demand(device,'device_unavailable','Install the game helper to pick a game from your PC.',409);
      let entry;
      if(typeof input.program==='string'){
        const found=(device.programs?await device.programs().catch(()=>[]):[]).find(row=>row.appId===input.program);
        demand(found,'device_program','That program is no longer installed.',404);
        entry={appId:found.appId,title:text(input.title??found.title,'Game name',200),installFolder:found.installFolder};
      }else{
        demand(device.program,'device_program','Update the game helper to pick a game\'s program.',409);
        const {folder,file}=await device.program(input.folder,input.file);
        entry={appId:'folder:'+hash(folder.toLowerCase()+'|'+file.toLowerCase()).slice(0,24),title:text(input.title,'Game name',200),installFolder:folder,executable:file};
      }
      const key=pickedFor(actor);
      db.set(key,[...(db.setting(key)??[]).filter(row=>row.appId!==entry.appId),entry].slice(-300));
      const record=launcherRecord({appId:entry.appId,title:entry.title,launcher:null,build:null,dlc:[]});
      db.set(identificationKey(profile,record.id),record);
      output(200,{choice:{...record,...(entry.executable?{executable:entry.executable}:{})}});return true;
    }
    if(input.op==='guide.device.browse'){
      const device=deviceFor(actor);
      if(device?.remote){output(200,{helper:true});return true;}
      demand(device?.browse,'device_folder','Install the game helper to browse your PC\'s folders.',409);
      output(200,await device.browse(input.path??null));return true;
    }
    if(input.op==='guide.device.recent'){
      const device=deviceFor(actor);
      demand(device?.recent||device?.remote,'device_folder','Install the game helper to find a fresh save.',409);
      let install=null;
      if(typeof input.campaign==='string'){
        const id=db.setting(gamePresentationKey(db.campaign(profile,input.campaign).game))?.id;
        if(id!=null)install=(await device.savePlaces(String(id)).catch(()=>null))?.install??null;
      }else if(isAppId(input.id))install=(await device.savePlaces(input.id).catch(()=>null))?.install??null;
      if(device.remote){output(200,{helper:true,extra:install?[install]:[]});return true;}
      output(200,{folders:await device.recent(install?[install]:[])});return true;
    }
    if(input.op==='guide.installed.files'){
      demand(isAppId(input.id),'invalid_input','Choose an installed game.');
      const device=deviceFor(actor);
      const files=device?.gameFiles?await device.gameFiles(input.id).catch(()=>null):null;
      output(200,{files});return true;
    }
    if(input.op==='guide.edition.open'){
      demand(!playerLibrary,'guide_edition','Add a game to create your own guide.',404);
      output(200,openReviewedEdition(db,catalogue,profile,input.id));return true;
    }
    if(input.op==='guide.create'){
      const identity=scope(input.identity);
      demand(!playerLibrary||!syntheticIdentity(identity)&&!reviewedEdition(identity)?.rehearsal,
        'guide_identity','Choose the game and edition you actually play.',409);
      const name=text(input.name,'Adventure name');
      const region=text(input.region,'Starting area');
      const character=text(input.character??'Player','Character');
      const slot=text(input.slot??'Guide notes','Save slot');
      const known=db.all('SELECT id,identity FROM games').find(game=>hash(decode(game.identity))===hash(identity));
      const game=known??db.addGame(identity);
      if(!playerLibrary)installReviewedEdition(db,catalogue,game.id,identity);
      const detected=isAppId(input.identification)?
        db.setting(identificationKey(profile,input.identification)):null;
      if(detected&&(detected.title===identity.title||detected.title===identity.collection)&&detected.edition===identity.edition&&detected.release===identity.release&&
        detected.platforms.includes(identity.platform))db.set(gamePresentationKey(game.id),detected);
      const same=input.resumeExisting===true&&db.get(
        'SELECT id FROM campaigns WHERE profile=? AND game=? AND name=? AND character=? AND slot=? ORDER BY rowid LIMIT 1',
        profile,game.id,name,character,slot);
      if(same){output(200,{...db.campaign(profile,same.id),reused:true});return true;}
      const campaign=db.addCampaign(profile,{game:game.id,name,region,character,slot});
      db.set(localKey(campaign.id),true);
      if(input.tracker===false)db.set(trackerSkipKey(profile,game.id),true);
      else if(typeof input.saveFolder==='string'){
        const device=deviceFor(actor);
        if(await shownFolder(device,input.saveFolder)){
          db.set(trackerFolderKey(profile,game.id),input.saveFolder);
          if(device.remote)db.set(shownNamesKey(profile,input.saveFolder),shownNames(input.saveNames));
        }
      }
      recordAdventureStart(db,campaign);
      db.set('phase4c.library-origin.'+campaign.id,playerLibrary?'player-created':'local-development');
      output(200,campaign);return true;
    }
    const campaign=db.campaign(profile,input.campaign);
    const game=db.game(campaign.game);
    const study=()=>db.setting(studyKey(campaign.id))??null;
    const editable=Boolean(db.setting(localKey(campaign.id)));
    const edition=editable?reviewedEdition(game.identity):null;
    const named=()=>db.all('SELECT id,name FROM campaigns WHERE profile=?',profile);
    if(input.op==='guide.run.suggest'){
      output(200,{name:freeName(game.identity.title,named().map(row=>row.name)),difficulty:game.identity.difficulty,current:campaign.name});return true;
    }
    if(input.op==='guide.run.new'||input.op==='guide.run.rename'){
      const name=text(input.name,'Run name'), fresh=input.op==='guide.run.new';
      demand(!named().some(row=>(fresh||row.id!==campaign.id)&&row.name.trim().toLowerCase()===name.toLowerCase()),
        'guide_run','You already have a guide with that name.',409);
      if(!fresh){
        db.run('UPDATE campaigns SET name=? WHERE id=? AND profile=?',name,campaign.id,profile);
        output(200,db.campaign(profile,campaign.id));return true;
      }
      const region=text(input.region||'Start of the game','Starting area');
      const identity=scope({...game.identity,difficulty:input.difficulty?text(input.difficulty,'Difficulty'):game.identity.difficulty});
      const other=db.all('SELECT id,identity FROM games').find(row=>hash(decode(row.identity))===hash(identity))??db.addGame(identity);
      for(const key of [gamePresentationKey,id=>trackerSkipKey(profile,id),id=>trackerFolderKey(profile,id)]){
        const value=db.setting(key(game.id));
        if(value!==null&&db.setting(key(other.id))===null)db.set(key(other.id),value);
      }
      const run=db.addCampaign(profile,{game:other.id,name,region,character:campaign.character,slot:campaign.slot});
      if(campaign.mode!==run.mode)db.change(profile,run.id,{mode:campaign.mode});
      db.set(localKey(run.id),true);
      recordAdventureStart(db,run);
      db.set('phase4c.library-origin.'+run.id,playerLibrary?'player-created':'local-development');
      noteRun(db,profile,run.id,{opened:true});
      output(200,db.campaign(profile,run.id));return true;
    }
    if(input.op==='guide.library.use'||input.op==='guide.library.pin'){
      const state=library();
      if(input.op==='guide.library.use'){
        state.recent=[campaign.id,...state.recent.filter(id=>id!==campaign.id)].slice(0,24);
        noteRun(db,profile,campaign.id,{opened:true});
      }else{
        demand(typeof input.pinned==='boolean','guide_pin','Choose whether to pin this adventure.');
        state.pinned=state.pinned.filter(id=>id!==campaign.id);
        if(input.pinned)state.pinned.unshift(campaign.id);
      }
      db.set(libraryKey,state);output(200,state);return true;
    }
    if(input.op==='guide.calibration.begin'){
      output(200,await calibration.begin(profile,campaign,input));return true;
    }
    if(input.op==='guide.calibration.answer'){
      output(200,calibration.answer(profile,campaign,input));return true;
    }
    if(input.op==='guide.calibration'){
      output(200,calibration.read(profile,campaign.id));return true;
    }
    if(input.op==='guide.setup'){
      if(input.action==='skip')closeSetup(db,campaign.id);
      else openSetup(db,profile,campaign.id);
      output(200,runSetupView(db,campaign.id));return true;
    }
    if(input.op==='guide.reading.position'){
      output(200,saveReaderPosition(db,profile,campaign.id,input));return true;
    }
    if(input.op==='guide.document'){
      output(200,findSection(db,campaign.id,input.id,input.revision));return true;
    }
    if(input.op==='guide.messages'){
      const before=input.before??Number.MAX_SAFE_INTEGER;
      demand(Number.isSafeInteger(before)&&before>0,'guide_messages','Choose a guide history position.');
      const data=db.all(`SELECT h.id,h.role,h.kind,h.body,h.at,m.section,s.citations,s.attachment FROM history h
        LEFT JOIN guide_section_messages m ON m.message=h.id
        LEFT JOIN guide_message_sources s ON s.message=h.id
        WHERE h.campaign=? AND h.id<? AND (kind LIKE 'phase4b.%' OR kind LIKE 'phase4c.%')
        ORDER BY h.id DESC LIMIT 41`,campaign.id,before);
      const messages=data.slice(0,40).reverse().map(({section,citations,attachment,...row})=>({...row,documentSection:section?(row=>({...row,id:pageNow(db,campaign.id,row.id)}))(decode(section)):null,
        ...(citations?{citations:decode(citations)}:{}),...(attachment?{attachment:decode(attachment)}:{})}));
      output(200,{messages,earlier:data.length>40});return true;
    }
    if(input.op==='guide.instructions'){
      output(200,instructionView(db,profile,campaign.id));return true;
    }
    if(input.op==='guide.instructions.save'){
      output(200,saveInstruction(db,profile,campaign.id,input));return true;
    }
    if(input.op==='guide.instructions.defaults'){
      output(200,setPersonalDefaults(db,profile,campaign.id,input.enabled));return true;
    }
    if(input.op==='guide.checkpoint.settings'){
      output(200,saveCheckpointPolicy(db,profile,campaign.id,input));return true;
    }
    if(input.op==='guide.observe'){
      const snapshot=opportunities(db,profile,campaign.id,{full:true});
      const audit=checkpointObservations(snapshot);
      const {kind,subject}=input;
      const resourceChecks=auditView(snapshot).filter(row=>row.inScope&&row.status.state==='ELIGIBLE')
        .flatMap(row=>row.resourceChecks);
      const field=['xp','level'].includes(kind)&&subject==='primary'||
        kind==='inventory'&&resourceChecks.some(row=>row.item===subject)||
        kind==='flag'&&resourceChecks.some(row=>row.flag===subject)||
        kind==='flag'&&audit.story.some(row=>row.key===subject)||kind==='encounter'&&audit.encounters.some(row=>row.key===subject);
      demand(field,'guide_observation','Choose a measurement or an observation listed at this checkpoint.');
      output(200,db.observe(profile,campaign.id,{...input,state:input.state==='UNKNOWN'?'UNKNOWN':'KNOWN'}));
      return true;
    }
    if(input.op==='guide.defer'){
      demand(editable,'guide_edit','This adventure is read-only.',403);
      demand(typeof input.deferred==='boolean','guide_defer','Choose whether to set this objective aside.');
      const row=db.get('SELECT id,priority,close_at FROM objectives WHERE game=? AND id=?',game.id,text(input.objective,'Objective'));
      demand(row&&row.priority!=='mandatory'&&row.close_at===null,'guide_defer','Only optional objectives without a closing window can be set aside here.');
      db.tx(()=>{
        if(input.deferred){
          const existing=db.get('SELECT details FROM deferrals WHERE campaign=? AND objective=?',campaign.id,row.id);
          if(!existing)db.run('INSERT INTO deferrals VALUES(?,?,?)',campaign.id,row.id,json({
            reason:input.observedMissed===true?'Missed on this visit. Check access again when you return.':'Set aside until you choose to revisit.',
            manual:true,
          }));
        }else db.run('DELETE FROM deferrals WHERE campaign=? AND objective=?',campaign.id,row.id);
        db.history(campaign.id,'player','guide.defer',(input.deferred?
          input.observedMissed===true?'Missed on this visit ':'Set aside ':'Revisit ')+row.id);
        db.run('UPDATE campaigns SET revision=revision+1 WHERE id=?',campaign.id);
      });
      output(200,{saved:true});return true;
    }
    if(input.op==='guide.view'){
      if(editable)installReviewedEdition(db,catalogue,game.id,game.identity);
      const snapshot=opportunities(db,profile,campaign.id,{full:campaign.mode!=='interactive'});
      const rows=auditView(snapshot);
      for(const row of rows.filter(item=>item.sourceRefs&&item.inScope&&item.status.state==='ELIGIBLE'&&item.costs.some(cost=>cost.amount))){
        const checked=plan(snapshot,[row.id]);
        if(!checked.actions.length)row.budgetReason=checked.blockers.find(item=>item.id===row.id)?.reason??'Current resources are unverified.';
      }
      const observations=editable?Object.fromEntries(db.observations(campaign.id).filter(row=>STAGES.includes(row.kind))
        .map(row=>[JSON.stringify([row.subject,row.kind]),row.id])):{};
      const collection=edition?.collection?{
        region:edition.collection.region,
        storyCleared:snapshot.state.get('completed:'+edition.collection.storyClear)?.value===true,
        groups:edition.collection.groups.map(({label,total,ids})=>({label,total,published:ids.length,
          checked:ids.filter(id=>snapshot.state.get('completed:'+id)?.value===true).length})),
      }:null;
      const job=db.setting('phase4c.generation-current.'+campaign.id);
      const generated=job?db.setting(job):null;
      const stale=generated&&(generated.instructionRevision&&generated.instructionRevision!==snapshot.instructions.revision||
        (generated.checkpointRevision??0)!==snapshot.checkpoint.revision);
      freshArt(game.id);
      output(200,{campaign,here:currentArea(db,campaign.id,campaign.region),game:game.identity,edition:editionFor(game.identity),presentation:db.setting(gamePresentationKey(game.id)),
        collection,rows,routeOrder:walkthroughChoices(snapshot).map(row=>row.id),editable,observations,canStage:actor.admin&&!privateGuide,study:study(),
        generation:stale?{section:generated.section,state:'needs-refresh'}:generated,
        memory:currentMemory(db,campaign.id),instructionRevision:snapshot.instructions.revision,
        checkpointSettings:checkpointPolicy(db,campaign.id),checkpoint:planCheckpoint(snapshot),
        checkpointObservations:checkpointObservations(snapshot),documents:sections(db,campaign.id),
        wholeGuide:wholeGuide?.status(profile,campaign.id),position:readerPosition(db,campaign.id,campaign.mode),
        runSetup:runSetupView(db,campaign.id)});
      return true;
    }
    if(input.op==='guide.generation.status'){
      output(200,generationStatus(db,profile,campaign.id));
      return true;
    }
    if(input.op==='guide.whole.status'){
      const guide=wholeGuide?.status(profile,campaign.id)??null;
      const summary=input.summary===true&&guide?{...guide,sections:guide.sections.map(({reader,...section})=>
        ({...section,reader:reader?{revision:reader.revision}:null}))}:guide;
      output(200,{guide:summary});return true;
    }
    if(input.op==='guide.reference'){
      const query=input.query?normalize(text(input.query,'Search',160)):'';
      const area=input.area?text(input.area,'Area',200):'';
      const category=input.category?text(input.category,'Category',60):'';
      const offset=input.offset??0;
      demand(Number.isSafeInteger(offset)&&offset>=0,'reference_offset','Choose a valid reference page.');
      const snapshot=opportunities(db,profile,campaign.id,{full:true});
      const rows=auditView(snapshot);
      const matching=rows.filter(row=>(!area||row.region===area)&&(!category||row.category===category)&&
        (!query||normalize([row.title,row.region,...row.facts].join(' ')).includes(query)));
      output(200,{total:matching.length,areas:[...new Set(rows.map(row=>row.region))].sort(),
        categories:[...new Set(rows.map(row=>row.category))].sort(),
        entries:matching.slice(offset,offset+24).map(({customizations,...row})=>row)});
      return true;
    }
    if(input.op==='guide.audit.report'){
      const report=text(input.report,'What changed in your game?',500);
      const change=report.match(/^\s*(?:I\s+)?(missed|skipped|finished|completed|beat|collected|opened|found|got|claimed|unlocked)\s+(.+?)[.!]?\s*$/iu);
      if(!change){
        output(200,{note:'Tell me one objective you completed or missed. You can also open the matching checklist and record it directly.'});
        return true;
      }
      const snapshot=opportunities(db,profile,campaign.id,{full:true});
      const rows=auditView(snapshot);
      const normalizeName=value=>normalize(value).replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/^(?:the|a|an) /u,'');
      const name=normalizeName(change[2]);
      const find=entry=>normalizeName(entry).includes(name);
      const choices=name.length<3?[]:rows.filter(row=>row.inScope&&(find(row.title)||row.status.criteria.some(criterion=>find(criterion.goal))));
      const exact=choices.filter(row=>normalizeName(row.title)===name);
      const matched=exact.length?exact:choices;
      if(matched.length!==1){
        output(200,{note:matched.length?'Several objectives match. Open the one you meant.':'I couldn’t match that to a reviewed objective. Try its name from the checklist.',
          matches:matched.slice(0,6).map(({id,title})=>({id,title}))});
        return true;
      }
      const row=matched[0], missing=/^(?:missed|skipped)$/iu.test(change[1]);
      const open=row.status.criteria.filter(criterion=>criterion.value!==true);
      const named=open.filter(criterion=>find(criterion.goal));
      const criterion=named.length===1?named[0]:open.length===1?open[0]:null;
      const check=editable&&!missing&&row.status.state==='ELIGIBLE'&&criterion&&
        (!row.costs.some(cost=>cost.amount)||plan(snapshot,[row.id]).actions.some(action=>action.id===row.id))&&
        (!row.orderedCriteria||open[0]===criterion);
      const defer=editable&&missing&&row.status.state==='ELIGIBLE'&&row.priority!=='mandatory'&&!row.closes;
      const observed=check?db.observations(campaign.id).find(value=>value.subject===row.id&&value.kind===criterion.stage):null;
      output(200,{matches:[{id:row.id,title:row.title}],
        ...(check?{action:{kind:'check',objective:row.id,stage:criterion.stage,expected:observed?.id??null,label:criterion.goal}}:
          defer?{action:{kind:'missed',objective:row.id,label:row.title}}:
            {note:row.status.state==='COMPLETE'?'This objective is already checked.':'Open this objective to review its stages and access.'})});
      return true;
    }
    if(input.op==='guide.memory'){
      output(200,recordMemory(db,profile,campaign.id,input));return true;
    }
    if(input.op==='guide.research'){
      const section=text(input.section,'Area, chapter or objective to research',180);
      const customizations=instructionCoverage(resolveInstructions(db,profile,campaign.id),{area:section});
      const result=await discover(game.identity,section,{fetcher,signal:AbortSignal.timeout(60_000),customizations});
      db.campaign(profile,campaign.id);
      db.set(studyKey(campaign.id),result);
      output(200,result);return true;
    }
    if(['guide.check','guide.location','guide.focus','guide.travel'].includes(input.op)){
      demand(editable,'guide_read_only','This adventure uses its existing tracker. The guide cannot change its progress.',409);
      if(input.op==='guide.location'){
        const region=text(input.region,'Current area');
        output(200,db.change(profile,campaign.id,{region,...(region===campaign.region?{}:{
          checkpoint:{...campaign.checkpoint,objective:null,interrupted:null}})}));return true;
      }
      const snapshot=opportunities(db,profile,campaign.id,{full:true});
      const rows=auditView(snapshot);
      const objective=rows.find(row=>row.id===input.objective&&row.inScope);
      if(input.op==='guide.travel'){
        demand(objective?.status.state==='COMPLETE'&&objective.region===campaign.region&&objective.nextArea,
          'guide_travel','Confirm arrival in the next area before continuing there.',409);
        output(200,db.change(profile,campaign.id,{region:objective.nextArea,checkpoint:{...campaign.checkpoint,objective:null,interrupted:null}}));
        return true;
      }
      if(input.op==='guide.focus'){
        demand(objective?.status.state==='ELIGIBLE','guide_blocked','Choose an available objective for the walkthrough.',409);
        if(objective.costs.some(cost=>cost.amount)){
          const checked=plan(snapshot,[objective.id]);
          demand(checked.actions.some(action=>action.id===objective.id),'guide_blocked',
            checked.blockers.find(row=>row.id===objective.id)?.reason??'Current resources are unverified.',409);
        }
        output(200,db.change(profile,campaign.id,{checkpoint:{...campaign.checkpoint,objective:objective.id,interrupted:null}}));
        return true;
      }
      demand(objective?.status.criteria.some(row=>row.stage===input.stage)&&typeof input.done==='boolean',
        'guide_criterion','Choose a visible checklist item.',409);
      demand(!input.done||['ELIGIBLE','COMPLETE'].includes(objective.status.state),
        'guide_blocked','Resolve the displayed prerequisites before checking off this objective.',409);
      if(input.done&&objective.orderedCriteria){
        const index=objective.status.criteria.findIndex(row=>row.stage===input.stage);
        demand(objective.status.criteria.slice(0,index).every(row=>row.value===true),'guide_stage_order',
          'Confirm the earlier stages before recording this one.',409);
      }
      if(!input.done&&objective.orderedCriteria){
        const index=objective.status.criteria.findIndex(row=>row.stage===input.stage);
        demand(objective.status.criteria.slice(index+1).every(row=>row.value!==true),'guide_stage_order',
          'Clear the later stages before clearing this one.',409);
      }
      output(200,db.observe(profile,campaign.id,{key:input.key,subject:objective.id,kind:input.stage,
        state:'KNOWN',value:input.done,expected:input.expected,note:'Checklist · '+objective.title}));return true;
    }
    if(input.op==='guide.stage'){
      demand(actor.admin,'guide_operator','The local operator stages evidence for review.',403);
      const scan=study();
      const doc=scan?.documents.find(row=>row.passages.some(passage=>passage.id===input.passage));
      const passage=doc?.passages.find(row=>row.id===input.passage);
      demand(passage,'guide_passage','Select a passage from the latest public-source scan.',409);
      demand(input.applicable===true,'guide_applicability','Confirm release, difficulty and prerequisites against the source first.');
      const title=text(input.title,'Objective title');
      const objective='researched-'+hash([normalize(scan.section),normalize(title)]).slice(0,22);
      const start=text(input.start,'Starting landmark');
      const route=text(input.route,'Route through named landmarks',650);
      const step=text(input.step,'Walkthrough instruction',800);
      const goal=text(input.goal,'How the player confirms success',300);
      const unlock=text(input.unlock,'Earliest verified access and prerequisites',500);
      demand(Array.isArray(input.prerequisites??[])&&(input.prerequisites??[]).length<=20,'guide_requirements','Check the prerequisite objectives.');
      const requirements=(input.prerequisites??[]).map(key=>{
        demand(db.get('SELECT 1 FROM objectives WHERE game=? AND id=?',game.id,key),'guide_requirements','Use an existing reviewed prerequisite.');
        return {kind:'completed',key,value:true};
      });
      const category=categories[passage.kind];
      const extra=input.supporting??[];
      demand(Array.isArray(extra)&&extra.length<=8,'guide_passage','Select up to eight supporting passages.');
      const passages=[passage,...[...new Set(extra)].filter(id=>id!==passage.id).map(id=>{
        const match=doc.passages.find(row=>row.id===id);
        demand(match,'guide_passage','Supporting lines must be from the selected revision.');
        return match;
      })];
      const lines=[...new Set(passages.map(row=>row.locator.line))].sort((a,b)=>a-b);
      const locator=passage.locator.section+', revision '+doc.revision+', '+(lines.length===1?'line ':'lines ')+lines.join(', ');
      const url=anchorUrl(doc,passage);
      const sourceRef={url,title:doc.title,locator,revisionUrl:doc.revisionUrl};
      const definition={id:objective,title,region:scan.section,category,stage:'main',priority:input.optional===true?'optional':'mandatory',
        access:{location:start,route},steps:step.split(/\r?\n/).map(value=>value.trim()).filter(Boolean),criteria:[{stage:'completed',goal}],requirements,
        guideFacts:[unlock],sourceRef,libraryStudy:true};
      return db.tx(()=>{
        const source=research.register(profile,game.id,{pool:'independent',kind:doc.tier==='project wiki'?'wiki':'walkthrough',
          origin:doc.origin,locator:url,permission:'Bounded public wiki citation, scoped by the operator.',applicable:game.identity});
        const capture=research.capture(profile,source,JSON.stringify({revision:doc.revision,digest:doc.digest,url,passages,conflicts:scan.conflicts}));
        const [claim]=research.extract(profile,capture.id,[{objective,field:'definition',value:definition,locator}],{transaction:false});
        output(200,{claim,objective,status:'awaiting independent review'});return true;
      });
    }
    if(input.op==='guide.review.start'){
      output(200,research.blind(profile,game.id));return true;
    }
    if(input.op==='guide.review.seal'){
      demand(input.confirmed===true,'guide_review','Confirm scope, route and completion against the cited source.');
      demand(db.get('SELECT 1 FROM discovery WHERE id=? AND game=?',input.review,game.id),'guide_review','Select a review for this game.',404);
      output(200,research.seal(profile,input.review,input.findings));return true;
    }
    if(input.op==='guide.review.list'){
      demand(actor.admin,'guide_operator','The local operator publishes reviewed objectives.',403);
      const sealed=db.all('SELECT id,findings FROM discovery WHERE game=? AND sealed_at IS NOT NULL AND reviewer<>? ORDER BY sealed_at DESC LIMIT 25',
        game.id,profile);
      const claims=new Map(research.rows(game.id).filter(row=>row.value?.libraryStudy).map(row=>[row.id,row.value]));
      output(200,sealed.flatMap(review=>decode(review.findings).flatMap(finding=>{
        const row=claims.get(finding.claim);
        return row?[{review:review.id,claim:finding.claim,title:row.title,source:row.sourceRef,
          published:Boolean(db.get('SELECT 1 FROM objectives WHERE game=? AND id=? AND json_extract(provenance,\'$.claim\')=?',game.id,row.id,finding.claim))}]:[];
      })));return true;
    }
    if(input.op==='guide.review.publish'){
      demand(db.get('SELECT 1 FROM discovery WHERE id=? AND game=?',input.review,game.id),'guide_review','Select a review for this game.',404);
      output(200,{id:research.promote(profile,input.review,input.claim)});return true;
    }
    return false;
  };
}
