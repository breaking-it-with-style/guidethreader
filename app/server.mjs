// The heart of the app: puts every part below together and answers what the page asks for.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { startPage } from '../page/server.mjs';
import { IntelligentCompanion } from './intelligence.mjs';
import { pinnedPublisherGuide, scanRegistered } from './research.mjs';
import { demand, hash, text } from '../base/contracts.mjs';
import { executeMutation } from './example-questions.mjs';
import { generationStatus, libraryHandlers } from './library.mjs';
import { discoverLibrary } from './library-research.mjs';
import { createGuideGenerator } from './guide-generation.mjs';
import { continuationDecision, continuationReply } from './next-guide.mjs';
import { migrateGuideReviews } from './review-provenance.mjs';
import { storefrontImages } from './game-identification.mjs';
import { attachmentHandlers } from './attachments.mjs';
import { createAttachmentAnalysis } from './attachment-analysis.mjs';
import { companionResearch } from './companion-research.mjs';
import { createWholeGuide } from './whole-guide.mjs';
import { pictureFinder } from './guide-pictures.mjs';
import { citationReader } from './guide-citations.mjs';
import { markTick, readTicks, validTick } from './guide-ticks.mjs';
import { createTrackerBridge } from './tracker-bridge.mjs';
import { adventureLifecycle } from './restart-and-delete.mjs';
import { TURBO_REFUSED } from '../page/authorization.mjs';
import { claudeStatus, createClaudeWriter, setClaude } from './claude-writer.mjs';
import { activeTurn, answerSpeed, readJournal, setAnswerSpeed, setTurbo, turboOn, turnProgress } from './conversation.mjs';
import { doneOnPage } from './where-the-player-is.mjs';
import { nextOffered, prepareContinueEnabled, setPrepareContinue, timeToWrite } from './next-page.mjs';
import { sections } from './workspace.mjs';
import { checklistOperation } from './checklist-api.mjs';
import { createChecklistResearch } from './checklist-research.mjs';
import { APP_TRACKERS } from './checklists.mjs';
import { trackerHost } from './tracker-host.mjs';
import { videoShelf } from './video-moments.mjs';
import { mapShelf } from './guide-maps.mjs';
import { BOOK, EVERYONE, bookShelf } from './written-ahead.mjs';
import { TWO_BOXES } from './two-boxes.mjs';
import { trackerPrograms } from './tracker-programs.mjs';
import { observe, windowsMemory } from './live-observer.mjs';
import { addedSaveFiles, createTrackerBuilder, RETRY } from './tracker-build.mjs';
import { alsoName, handMadeTrackers, remoteDevices } from './remote-devices.mjs';
import { hasTracker, playerTrackers, refreshTrackerExport, saveRead } from './checklists.mjs';
import { helperLink } from './helper-link.mjs';
import { helperPort } from './game-helper.mjs';
import { shownFolder, shownNames, withPicked } from './game-devices.mjs';
import { shownNamesKey } from './game-identification.mjs';
import { noteRun } from './runs.mjs';
import { visitorSaves } from './visitor-saves.mjs';

const local=file=>fileURLToPath(new URL(file,import.meta.url));
const pickedKey=owner=>'guide.picked-program.'+owner;
const isAdmin=(db,profile)=>Boolean(db.get('SELECT admin FROM profiles WHERE id=?',profile)?.admin);

export async function startApp(options={}){
  const hooks={};
  const app=await startBase({...options,hooks});
  // The final build: two boxes on a page, out of a guide written ahead when there is one.
  if(options.writtenAhead!==undefined)for(const key of [TWO_BOXES,BOOK])app.db.set(key+EVERYONE,options.writtenAhead===true);
  if(!options.trackers)return app;
  const folder=join(options.directory,'trackers');
  app.db.set(APP_TRACKERS,folder);
  const builder=hooks.localDevice&&options.trackerBuild!==false?createTrackerBuilder({db:app.db,gate:app.queue.gate,folder,device:hooks.localDevice,
    fetcher:options.publicFetcher,publicHost:options.publicHost,...options.trackerBuild}):null;
  const autoWhole=async(profile,campaign)=>{
    const whole=hooks.wholeGuide;
    const adventure=app.db.campaign(profile,campaign);
    if(!whole||adventure.paused||adventure.mode!=='complete'&&!whole.status(profile,campaign))return;
    const processed=value=>(value?.sections??[]).filter(row=>['ready','review','source-gap'].includes(row.state)).length;
    for(let pass=0,drops=0;;pass++){
      const before=whole.status(profile,campaign);
      if(before?.state==='complete'||pass&&before?.state==='source-gap')return;
      const signal=AbortSignal.timeout(30*60_000);
      const error=await whole.run(profile,{campaign,scope:'whole',useModel:true,goal:before?.goal},{signal,active:()=>signal.throwIfAborted(),activate:()=>{},
        work:randomUUID(),auto:true}).then(()=>null,failure=>failure);
      if(RETRY.includes(error?.code)&&++drops<=5){
        await new Promise(resolve=>setTimeout(resolve,options.wholeRetryAfter??120_000).unref?.());
        if(app.db.campaign(profile,campaign).paused)return;
        continue;
      }
      if(!error)drops=0;
      if(error?.code==='permission_required')return;
      const after=whole.status(profile,campaign);
      if(['complete','source-gap'].includes(after?.state)||processed(after)<=processed(before)&&(after?.sections?.length??0)<=(before?.sections?.length??0))return;
    }
  };
  hooks.autoWhole=(profile,campaign)=>autoWhole(profile,campaign).catch(()=>null);
  hooks.created=(profile,campaign)=>{
    setTimeout(()=>hooks.autoWhole(profile,campaign),options.wholeGuideDelay??15_000).unref?.();
    return builderFor(profile)?.consider(profile,campaign).catch(()=>null);
  };
  const ownPc=options.gameDevice?.installFolders?options.gameDevice:null;
  let memory=null;
  const host=trackerHost({folder,...(ownPc?{observe:async tracker=>observe(tracker.live,await ownPc.installFolders(),{memory:memory??=windowsMemory()})}:{}),
    ...(typeof options.trackers==='object'?options.trackers:{}),
    onReading:reading=>builder?.onReading(reading)}).start();
  builder?.resume().catch(()=>{});
  const remote=hooks.remote;
  const players=new Map();
  const playerPrefix=profile=>'guide.player-tracker.'+profile+'.';
  const isOwner=profile=>isAdmin(app.db,profile);
  const forPlayer=profile=>{
    if(players.has(profile))return players.get(profile);
    if(isOwner(profile)&&builder||!remote.device(profile))return null;
    const trackers=remote.trackerFolder(profile);
    app.db.set(playerTrackers(profile),trackers);
    const device=withPicked({label:'Your PC',remote:true,installedApps:async()=>await remote.device(profile)?.installedApps()??[],
      savePlaces:async appId=>remote.device(profile).savePlaces(appId),folderNames:async path=>app.db.setting(shownNamesKey(profile,path))??null},
      async()=>app.db.setting(pickedKey(profile))??[]);
    let made;
    const watcher=trackerHost({folder:trackers,programs:hooks.programs,interval:1_000,observe:async tracker=>remote.observation(profile,tracker.id),
      closed:id=>remote.closed(profile,id),
      saveFolder:id=>remote.mirror(profile,id),folderLeaf:id=>remote.folderLeaf(profile,id),alsoFolder:(id,part)=>remote.mirror(profile,alsoName(id,part)),
      ...(typeof options.trackers==='object'?options.trackers:{}),mirrored:true,
      savedOn:id=>remote.savedOn(profile,id),
      onReading:async reading=>{
        if(reading.ok)await saveRead(app.db,profile,reading.id).catch(error=>console.error('A save was read but not given to its run: '+error.message));
        return made?.onReading(reading);
      }}).start();
    if(options.trackerBuild!==false)made=createTrackerBuilder({db:app.db,gate:app.queue.gate,folder:trackers,device,fetcher:options.publicFetcher,publicHost:options.publicHost,
      ...options.trackerBuild,prefix:playerPrefix(profile),findSave:remote.findSave(profile),
      watchFolders:(folders,tracker)=>[remote.mirror(profile,tracker)],already:title=>hasTracker(app.db,title,profile)});
    const entry={builder:made,host:watcher,
      builds:()=>app.db.all('SELECT key FROM meta WHERE key LIKE ?',playerPrefix(profile)+'%').map(row=>app.db.setting(row.key)).filter(row=>row?.game)};
    players.set(profile,entry);
    made.resume().catch(()=>{});
    return entry;
  };
  for(const {key} of app.db.all("SELECT key FROM meta WHERE key LIKE 'guide.device.%' AND key NOT LIKE 'guide.device.saved.%'"))
    forPlayer(key.slice('guide.device.'.length));
  const builderFor=profile=>isOwner(profile)&&builder?builder:forPlayer(profile)?.builder??null;
  hooks.status=(profile,game)=>builderFor(profile)?.status(game)??null;
  hooks.retryTracker=(profile,campaign)=>builderFor(profile)?.retry(profile,campaign)??null;
  hooks.deleteTracker=(profile,campaign)=>builderFor(profile)?.remove(profile,campaign)??null;
  hooks.recheckTracker=(profile,campaign)=>builderFor(profile)?.recheck(profile,campaign)??null;
  hooks.addFullSave=(profile,campaign,files)=>builderFor(profile)?.addSave(profile,campaign,files)??null;
  hooks.saveFolder=(profile,campaign,path)=>builderFor(profile)?.setSaveFolder(profile,campaign,path)??null;
  hooks.player=forPlayer;
  hooks.playerBuilds=async profile=>{
    const entry=forPlayer(profile);
    if(!entry)return [];
    const builds=entry.builds();
    return [...builds,...await handMadeTrackers(remote.trackerFolder(profile),builds)];
  };
  for(const {id,profile,mode} of app.db.all("SELECT id,profile,mode FROM campaigns WHERE paused=0")){
    const saved=app.db.setting('phase4c.whole-guide.'+id);
    if(!saved&&mode==='complete'||['outlining','researching'].includes(saved?.state)||saved?.state==='paused'&&saved.dropped)hooks.autoWhole(profile,id);
  }
  const link=options.helperLink?helperLink({db:app.db,run:hooks.device,...options.helperLink}):null;
  const linkPort=await link?.start();
  hooks.helperLink=link;
  return {...app,trackers:host,trackerBuilder:builder,playerTrackers:players,helperLink:link,linkPort,async close(){
    await link?.close();
    builder?.stop();
    for(const entry of players.values()){entry.builder.stop();await entry.host.stop();}
    await host.stop();hooks.programs?.close();hooks.claude?.close();await app.close();
  }};
}

// On somebody's own PC people make their own accounts. account-ui.js runs this form.
const ownPcLogin={find:/  <label>Local player name (.*)\r?\n  <label>Local passphrase (.*)\r?\n  <button>Open local companion<\/button>/u,
  put:`  <h2 id="account-title">Sign in</h2>
  <label>Name $1
  <label>Password $2
  <label id="account-again" hidden>Same password again <input id="passphrase-again" type="password" autocomplete="new-password"></label>
  <button id="account-go">Sign in</button>
  <p>Accounts are only on this PC. There is no online account behind them: <strong>new computer, new account</strong>. A password needs 10 characters or more. Nobody can reset it for you, so write it down.</p>
  <button type="button" id="account-switch">Create an account</button>`};
const ownAiText={claude:'Claude Code is on this PC. If you connected it with "Connect Claude", turn it on below and it writes your guide pages on your own plan.',
  none:'No AI is connected, so nothing new gets written. Trackers work without one. To connect one, close the app, double-click "Connect Claude" or "Connect ChatGPT" and start it again.'};
// In a copy with no ChatGPT, Settings says what there is in its place.
const withOwnAi=(markup,kind)=>kind?markup.replace('ChatGPT connection</h3>','Your AI</h3>\n      <p>'+ownAiText[kind]+'</p>')
  .replace('The ChatGPT connection, the game helper','Your AI, the game helper').replace(' If it can\'t, ChatGPT writes that page.','').replace('with your ChatGPT plan and points out','with your AI and points out'):markup;
function startBase(options){
  const normalLibrary=(Boolean(options.boundary)||options.playerLibrary===true)&&options.isolatedDevelopment!==true;
  return startPage({...options,seedFixtures:!normalLibrary,feature(environment){
    const {db,gate,inheritedSearch}=environment;
    migrateGuideReviews(db);
    const feature=options.feature?.(environment);
    const attachments=attachmentHandlers(db);
    const development=createTrackerBridge({root:join(environment.directory,'tracker-development'),
      ...options.trackerBridge,consumeGrant:id=>db.tx(()=>{
        const key='guide.tracker-consumed.'+id;
        if(db.setting(key))return false;
        db.set(key,{at:Date.now()});return true;
      })});
    const lifecycle=adventureLifecycle(db,{retireTracker:development.erase,stopWriting:campaign=>{
      workflow.live.stop(campaign);workflow.prepared.cancel(campaign);workflow.claude?.leave(campaign);
    }});
    const programs=trackerPrograms(join(environment.directory,'tracker-programs'),options.trackerPrograms);
    const remote=remoteDevices(db,{directory:environment.directory,programs,...options.remoteDevices});
    if(options.hooks){options.hooks.remote=remote;options.hooks.programs=programs;}
    const localDevice=options.gameDevice?withPicked(options.gameDevice,async()=>db.setting(pickedKey('local'))??[]):null;
    if(options.hooks)options.hooks.localDevice=localDevice;
    const pickedFor=actor=>pickedKey(actor.admin&&localDevice?'local':actor.id);
    const deviceFor=actor=>actor.admin&&localDevice?localDevice:withPicked(remote.device(actor.id),async()=>db.setting(pickedKey(actor.id))??[]);
    const configFor=game=>db.setting('phase4c.connector.'+game.id)??null;
    const publisher=async(game,section,signal,optionsForRequest={})=>{
      const config=configFor(game);
      if(!config)return null;
      try{
        const document=await pinnedPublisherGuide(config,section,{fetcher:options.publicFetcher,signal,...optionsForRequest});
        return {document,outcome:{origin:document.origin,state:'found'}};
      }catch(error){
        signal?.throwIfAborted();
        return {outcome:{origin:config.provider.repo,state:'source unavailable',reason:error.code??'fetch_failed'}};
      }
    };
    const runGuide=createGuideGenerator(environment,{fetcher:options.publicFetcher,discover:options.guideDiscovery,publisher,publicHost:options.publicHost});
    const made=createWholeGuide({...environment,generate:runGuide,fetcher:options.publicFetcher,discover:options.guideDiscovery});
    const wholeGuide={...made,run:(profile,input,control)=>made.run(profile,input,control).catch(error=>{
      if(!control?.auto&&RETRY.includes(error?.code)&&options.hooks?.autoWhole)
        setTimeout(()=>options.hooks.autoWhole(profile,input.campaign),options.wholeRetryAfter??120_000).unref?.();
      throw error;
    })};
    if(options.hooks)options.hooks.wholeGuide=wholeGuide;
    const library=libraryHandlers(environment,{fetcher:options.publicFetcher,discover:options.guideDiscovery,privateGuide:normalLibrary,isolatedDevelopment:options.isolatedDevelopment===true,
      refreshObservedState:options.refreshObservedState,workshopSnapshot:options.workshopSnapshot,wholeGuide,deviceFor,pickedFor});
    const acquireEvidence=companionResearch({fetcher:options.publicFetcher,discover:options.companionDiscovery,publisher,publicHost:options.publicHost});
    const research=feature?.discovery??(async input=>{
      const config=configFor(input.game);
      if(!config){
        const inherited=await inheritedSearch(input);
        if(inherited)return inherited;
        const study=await discoverLibrary(input.game.identity,input.message,{fetcher:options.publicFetcher,signal:input.signal,
          customizations:input.customizations});
        return {candidates:study.documents.flatMap(doc=>doc.passages.map(({kind,id,locator})=>({kind,id,url:doc.url,locator}))),
          gaps:study.unknowns,exhaustive:false};
      }
      try{return await scanRegistered(config,input.message,{signal:input.signal});}
      catch(error){
        input.signal?.throwIfAborted();
        return {candidates:[],gaps:[error.message??'Source could not be processed.'],exhaustive:false};
      }
    });
    const builds=profile=>options.hooks?.playerBuilds?.(profile)??[];
    const deviceOperations=new Set(['guide.device.report','guide.device.watch','guide.device.live','guide.device.memory','guide.device.save']);
    const visitors=visitorSaves({db,remote,builds});
    async function deviceOperation(actor,input,device=null){
      const visit=device?await visitors.find(actor.id,input.tracker):null;
      if(visit)return visit.run(input,device);
      if(input.op==='guide.device.watch'){
        const own=await builds(actor.id);
        return {saves:[...remote.watched(actor.id,own,{device}),...device?await visitors.watched(actor.id,own,device):[]]};
      }
      if(input.op==='guide.device.live')return remote.observed(actor.id,input,await builds(actor.id),{device});
      if(input.op==='guide.device.memory')return remote.memory(actor.id,input,await builds(actor.id),{device});
      if(input.op==='guide.device.save')return remote.receive(actor.id,input,await builds(actor.id),{device});
      if(actor.admin&&options.gameDevice)return {use:false,label:options.gameDevice.label};
      if(input.probe===true)return {use:true};
      const kept=remote.store(actor.id,input.report);
      options.hooks?.player?.(actor.id);
      return {use:true,label:kept.label,games:kept.apps.length};
    }
    if(options.hooks)options.hooks.device=(profile,input,device)=>deviceOperation({id:profile,admin:isAdmin(db,profile)},input,device);
    const checklistResearch=createChecklistResearch({db,gate});
    const maps=mapShelf(join(environment.directory,'tracker-programs'));
    const findPictures=options.findPictures??pictureFinder({fetcher:options.publicFetcher,publicHost:options.publicHost});
    const readCitations=options.readCitations??citationReader({fetcher:options.publicFetcher,publicHost:options.publicHost});
    const claude=createClaudeWriter({db,program:options.claude,playerProgram:options.playerClaude});
    const workflow=new IntelligentCompanion(db,gate,research,{captureDiagnostics:options.captureDiagnostics,acquireEvidence,
      directConversation:options.directConversation!==false,findPictures,readCitations,claude,
      videos:videoShelf(join(environment.directory,'tracker-programs')),maps,books:bookShelf(join(environment.directory,'tracker-programs'),options.sharedGuides)});
    if(claude){
      const minute=setInterval(()=>claude.keepReady().catch(error=>console.warn('Keeping Claude ready failed. '+error.message)),60_000);
      minute.unref();
      if(options.hooks)options.hooks.claude={close:()=>clearInterval(minute)};
    }
    const attachmentAnalysis=createAttachmentAnalysis({db,attachments,workflow});
    const pageVersion=hash(['./library-ui.js','./calibration-ui.js','./workspace-ui.js','./guide-pages.mjs','./home-ui.js','./presentation-ui.js','./device-ui.js','./device-relay.mjs',
      './attachment-ui.js','./checklist-ui.js','./tracker-ui.js','./add-game-ui.js','./folder-picker-ui.js','./restart-and-delete-ui.js','./library.css','./library.html','../page/player-ui.js']
      .map(name=>readFileSync(local(name),'utf8')));
    return {...feature,pageVersion,pictureAsset:url=>maps.asset(url),attachments,attachmentAnalysis,runGuide,wholeGuide,imageSources:[...storefrontImages,'https:'],connectSources:['http://127.0.0.1:'+helperPort],
      continuation:(profile,input)=>continuationDecision(db,profile,input),continuationReply,
      guideProgress:(profile,campaign)=>generationStatus(db,profile,campaign),
      refreshState:options.refreshObservedState?
      (profile,campaign,request)=>options.refreshObservedState({db,profile,campaign:db.campaign(profile,campaign),...request}):null,
      assets:new Map([...(feature?.assets??[]),['/companion-guide.js',[local('./library-ui.js'),'text/javascript']],
        ['/guide-calibration.js',[local('./calibration-ui.js'),'text/javascript']],
        ['/guide-workspace.js',[local('./workspace-ui.js'),'text/javascript']],
        ['/guide-pages.js',[local('./guide-pages.mjs'),'text/javascript']],
        ['/guide-home.js',[local('./home-ui.js'),'text/javascript']],
        ['/guide-presentation.js',[local('./presentation-ui.js'),'text/javascript']],
        ['/guide-device.js',[local('./device-ui.js'),'text/javascript']],
        ['/guide-device-relay.js',[local('./device-relay.mjs'),'text/javascript']],
        ['/guide-files.js',[local('./attachment-ui.js'),'text/javascript']],
        ['/guide-checklists.js',[local('./checklist-ui.js'),'text/javascript']],
        ['/guide-tracker.js',[local('./tracker-ui.js'),'text/javascript']],
        ['/guide-add-game.js',[local('./add-game-ui.js'),'text/javascript']],
        ['/guide-folders.js',[local('./folder-picker-ui.js'),'text/javascript']],
        ['/guide-account.js',[local('./account-ui.js'),'text/javascript']],
        ['/guide-lifecycle.js',[local('./restart-and-delete-ui.js'),'text/javascript']],
        ['/companion-guide.css',[local('./library.css'),'text/css']]]),
      async decoratePage(page){
        const markup=await readFile(local('./library.html'),'utf8');
        return page
          .replace('<body>','<body class="guide-app"'+(options.trackerBuild===false?' data-no-tracker-builder="true"':'')+(options.ownAi?' data-own-ai="'+options.ownAi+'"':'')+(options.openAccounts?' data-open-accounts="true"':'')+(options.boundary?' data-private-guide="true"'+
            (options.hostedSetup?' data-private-plan="true"':''):options.preview?' data-preview="offline mock"':normalLibrary?' data-player-library="true"':'')+'>')
          .replace('</head>','<link rel="stylesheet" href="/companion-guide.css">\n<script type="module" src="/companion-guide.js"></script>\n</head>')
          .replace('<!-- adventure-library -->',()=>withOwnAi(markup,options.ownAi)).replace(ownPcLogin.find,options.openAccounts?ownPcLogin.put:'$&').replace(' maxlength="1500"','')
          .replace('<h2>ChatGPT plan usage</h2>','<summary>Player settings</summary><h2>ChatGPT plan usage</h2>')
          .replace('<section id="owner" hidden>','<details id="owner" hidden>')
          .replace(/<\/section>\r?\n(?=<dialog id="plan-approval")/,'</details>\n')
          .replace('Complete guide','Complete walkthrough').replace('Interactive guide','Interactive walkthrough')
          .replace('>Audit</option>','>Free play &amp; progress audit</option>');
      },
      workflow,async handle(request){
      const {input,actor,output}=request;
      if(typeof input.campaign==='string'&&db.get('SELECT 1 FROM campaigns WHERE id=? AND profile=?',input.campaign,actor.id))
        noteRun(db,actor.id,input.campaign);
      if(input.op==='player.turnProgress'){
        output(200,turnProgress(actor.id,String(input.id??'')));return true;
      }
      if(input.op==='guide.answerSpeed'){
        const speed=input.speed===undefined?answerSpeed(db,actor.id):setAnswerSpeed(db,actor.id,input.speed);
        output(200,{speed});return true;
      }
      if(input.op==='guide.turbo'){
        const enabled=input.enabled===undefined?turboOn(db,actor.id):setTurbo(db,actor.id,input.enabled);
        output(200,{enabled,refused:enabled&&Boolean(db.setting(TURBO_REFUSED))});return true;
      }
      if(input.op==='guide.claude'){
        const own=Boolean(options.playerClaude?.(actor.id));
        if(input.enabled!==undefined)setClaude(db,actor.id,input.enabled,own);
        const status=claudeStatus(db,actor.id,own);
        output(200,{...status,allowed:status.allowed&&Boolean(options.claude)});return true;
      }
      if(input.op==='guide.presentation'){
        const key='guide.player-presentation.'+actor.id;
        const supplied=input.presentation;
        if(supplied!==undefined){
          demand(supplied&&typeof supplied.sound==='boolean'&&typeof supplied.reduced==='boolean'&&
            Number.isInteger(supplied.volume)&&supplied.volume>=0&&supplied.volume<=100,'guide_presentation','Choose a volume from 0 to 100.');
          db.set(key,{sound:supplied.sound,volume:supplied.volume,reduced:supplied.reduced});
        }
        output(200,{presentation:db.setting(key)??{sound:false,volume:35,reduced:false}});return true;
      }
      if(input.op==='guide.prepareContinue'){
        const enabled=input.enabled===undefined?prepareContinueEnabled(db,actor.id):setPrepareContinue(db,actor.id,input.enabled);
        output(200,{enabled});return true;
      }
      if(input.op==='guide.prepareNext'){
        if(input.using===false)input.start=false;
        const adventure=db.campaign(actor.id,input.campaign);
        if(Number.isFinite(input.idle))workflow.claude?.touch(adventure.id,Date.now()-input.idle);
        const newest=sections(db,adventure.id).at(-1);
        const opened=newest?Math.max(db.get('SELECT MIN(saved) AS at FROM guide_sections WHERE campaign=? AND id=?',adventure.id,newest.id).at,
          newest.saved-8*60_000):0;
        let due=!input.page||(adventure.mode==='complete'?input.page.nearEnd===true:timeToWrite(input.page,opened));
        if(!due&&input.start!==false&&adventure.mode!=='complete'&&input.page.boxes>0&&nextOffered(db,adventure.id)&&
          !workflow.prepared.pending(adventure.id)){
          await refreshTrackerExport(db,{game:adventure.game,campaign:adventure.id,profile:actor.id}).catch(()=>false);
          let recorded=0;
          try{recorded=doneOnPage(db,adventure.id);}catch{recorded=0;}
          due=timeToWrite({...input.page,ticked:Math.min(input.page.boxes,Math.max(Number(input.page.ticked)||0,recorded))},opened);
        }
        if(workflow.live.on(actor.id,adventure.id)){
          workflow.claude?.leave(adventure.id);
          output(200,{version:pageVersion,...await workflow.live.look(actor.id,adventure.id,{start:input.start!==false&&due&&!workflow.prepared.pending(adventure.id),using:input.using!==false,stamp:input.stamp,idle:Number.isFinite(input.idle)?Math.max(0,input.idle):0})});return true;
        }
        const nearEnd=input.start!==false&&(due||input.page?.nearEnd===true||input.page?.atEnd===true);
        const state=adventure.paused?'none':await workflow.prepared.ensure(actor.id,adventure.id,{start:input.start!==false&&due,nearEnd,here:input.here===true});
        output(200,{state,version:pageVersion});return true;
      }
      if(String(input.op).startsWith('checklist.')){
        output(200,await checklistOperation(db,actor,input,{research:checklistResearch,gate}));return true;
      }
      if(input.op==='guide.journal'){
        db.campaign(actor.id,input.campaign);
        output(200,{notes:readJournal(db,input.campaign)});return true;
      }
      if(input.op==='guide.ticks'||input.op==='guide.tick'){
        db.campaign(actor.id,input.campaign);
        if(input.op==='guide.ticks'){output(200,{ticks:readTicks(db,input.campaign)});return true;}
        const tick={context:input.context,label:input.label,done:input.done};
        demand(validTick(tick),'guide_tick','Choose a checkbox in the guide to tick.');
        workflow.live.tick(input.campaign,{...tick,page:input.page,at:input.at});
        output(200,{ticks:markTick(db,input.campaign,tick)});return true;
      }
      if(input.op==='guide.pageBox'){
        db.campaign(actor.id,input.campaign);
        demand(workflow.live.boxed(input.campaign),'guide_box','This page has changed. Try that again.',409);
        await workflow.live.box(actor.id,input.campaign,{page:input.page,box:input.box,step:input.step,row:input.row,done:input.done===true,retry:input.retry===true});
        output(200,{ok:true});return true;
      }
      if(input.op==='guide.work'){
        db.campaign(actor.id,input.campaign);
        const stopped=input.stop==='fileReview'?attachmentAnalysis.stop(input.campaign):undefined;
        output(200,{fileReview:attachmentAnalysis.active(input.campaign),turn:activeTurn(actor.id,input.campaign),
          ...(stopped===undefined?{}:{stopped})});return true;
      }
      if(input.op==='guide.attachment.analysis'){
        output(200,attachmentAnalysis.status(actor.id,input.campaign,input.id));return true;
      }
      if(await lifecycle(request)||await attachments.handle(request))return true;
      if(input.op==='acceptance.mutation'){
        demand(actor.admin,'admin_required','The local owner approves this bounded acceptance check.',403);
        const approved=await gate.verify(actor.id);
        demand(approved.cap===90,'controls_unverified','This batch uses the approved 90% app limit.',409);
        demand(typeof input.batch==='string'&&/^[-a-f0-9]{36}$/.test(input.batch),'invalid_batch','Provide the local acceptance batch ID.');
        const result=await executeMutation(gate,actor.id,input.index,input.batch,AbortSignal.timeout(90000),{revised:input.assignment==='GGC-4C-20261202-02'});
        output(200,result);return true;
      }
      if(input.op==='research.connector' || input.op==='research.scan'){
        const campaign=db.campaign(actor.id,input.campaign);
        const game=db.game(campaign.game);
        demand(actor.admin,'research_access','An operator manages public research connectors.',403);
        if(input.op==='research.connector'){
          const provider=input.provider;
          demand(typeof provider?.repo==='string'&&typeof provider.folder==='string'&&['wml','json'].includes(provider.format),
            'invalid_source_connector','Provide a supported public publisher index.');
          db.set('phase4c.connector.'+game.id,{scope:game.identity,provider:{repo:provider.repo,folder:provider.folder,format:provider.format}});
          output(200,{registered:true,scope:game.identity});return true;
        }
        output(200,await research({profile:actor.id,game,message:text(input.query,'Research query',160)}));return true;
      }
      if(input.op==='guide.trackerBuild'){
        const campaign=db.campaign(actor.id,input.campaign);
        const build=await options.hooks?.status?.(actor.id,campaign.game)??null;
        const own=!build&&await hasTracker(db,db.game(campaign.game).identity.title,actor.id);
        output(200,{build,...(own?{ownTracker:true}:{}),pickFolder:Boolean(deviceFor(actor)?.browse||deviceFor(actor)?.remote)});return true;
      }
      if(['guide.trackerBuild.retry','guide.trackerBuild.recheck','guide.trackerBuild.delete'].includes(input.op)){
        db.campaign(actor.id,input.campaign);
        const hook={'guide.trackerBuild.retry':options.hooks?.retryTracker,'guide.trackerBuild.recheck':options.hooks?.recheckTracker,'guide.trackerBuild.delete':options.hooks?.deleteTracker}[input.op];
        output(200,{build:await hook?.(actor.id,input.campaign)??null});return true;
      }
      if(input.op==='guide.trackerBuild.fullSave'){
        db.campaign(actor.id,input.campaign);
        const files=addedSaveFiles(input.files);
        output(200,{build:await options.hooks?.addFullSave?.(actor.id,input.campaign,files)??null});return true;
      }
      if(input.op==='guide.trackerBuild.saveFolder'){
        db.campaign(actor.id,input.campaign);
        const device=deviceFor(actor);
        demand(device?.browse||device?.remote,'device_folder','Install the game helper to show the save folder.',409);
        demand(await shownFolder(device,input.folder),'device_folder','That folder could not be opened.',404);
        if(device.remote)db.set(shownNamesKey(actor.id,input.folder),shownNames(input.names));
        output(200,{build:await options.hooks?.saveFolder?.(actor.id,input.campaign,input.folder)??null});return true;
      }
      if(input.op==='guide.device.link'){
        const own=signedIn=>signedIn!==null&&signedIn.toLowerCase()===actor.name.toLowerCase();
        output(200,options.hooks?.helperLink&&own(request.signedInAs??null)?options.hooks.helperLink.offer(actor.id,input.label):{});return true;
      }
      if(deviceOperations.has(input.op)){output(200,await deviceOperation(actor,input));return true;}
      const created=['guide.create','guide.run.new'].includes(input.op)&&options.hooks?.created;
      const handled=await library(created?{...request,output(status,body){
        output(status,body);
        if(status===200&&typeof body?.id==='string')void options.hooks.created(actor.id,body.id);
      }}:request);
      if(handled)return true;
      return feature?.handle?.(request)??false;
    }};
  }});
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const app=await startApp({port:Number(process.env.GGC_APP_PORT??18767),playerLibrary:true});
  console.log('GuideThreader Phase 4C is listening at http://127.0.0.1:'+app.port+'/companion');
}
