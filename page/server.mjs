// Answers the browser for this layer, and checks who is asking.
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { startBase } from '../base/server.mjs';
import { demand, hash, text, playerMessage } from '../base/contracts.mjs';
import { OwnerAuthorization } from './authorization.mjs';
import { PlayerAuthorization, viewSettings } from './player-authorization.mjs';
import { officialCompanion } from './official.mjs';
import { Companion } from './companion.mjs';
import { IDENTITY, PublicDiscovery } from './discovery.mjs';

const relative = path => fileURLToPath(new URL(path, import.meta.url));

export function startPage({ port = 18767, directory = relative('../data/page'), provider = officialCompanion(), now, feature, ...options } = {}) {
  return startBase({ ...options, directory, port, provider, extend(context) {
    const { db, adapter, research } = context;
    const gate = new OwnerAuthorization(db, adapter, now);
    const discovery = new PublicDiscovery(db,research,options.publicFetcher);
    const inheritedSearch=async ({profile,game,message,signal})=>{
      if(hash(game.identity)!==hash(IDENTITY))return null;
      return discovery.scan(profile,game.id,message,'initial',signal);
    };
    const extra = feature?.({ ...context, gate, inheritedSearch });
    const workflow = extra?.workflow ?? new Companion(db,gate,inheritedSearch);
    const players=new Map(), pending=new Map(), turns=new Map(), resuming=new Set();
    const accountFor=actor=>options.hostedSetup?.adapterFor(actor)??(actor.admin?adapter:adapter.forProfile?.(actor.id));
    const playerGate=actor=>{
      if(!players.has(actor.id)){
        const account=accountFor(actor);
        demand(account,'profile_connection_unavailable','This player needs a separate ChatGPT connection.',409);
        players.set(actor.id,new PlayerAuthorization(db,account,actor,now,gate));
      }
      return players.get(actor.id);
    };
    gate.forPlayer=profile=>playerGate(db.profile(profile));
    const cancelPending=sessionKey=>{
      pending.get(sessionKey)?.controller.abort();
      pending.delete(sessionKey);
    };
    const retireAdventure=(profile,campaign,queue)=>{
      for(const [key,item] of pending)if(item.profile===profile&&item.request.campaign===campaign)cancelPending(key);
      for(const running of turns.values()){
        for(const controller of running.values())if(controller.campaign===campaign)controller.abort();
      }
      queue.retireAdventure(profile,campaign);
    };
    const cancelPlayerPending=profile=>{
      for(const [key,item] of pending)if(item.profile===profile)cancelPending(key);
    };
    function activeSession({actor,sessionKey}){
      demand(db.get('SELECT 1 FROM sessions WHERE digest=? AND profile=? AND expires>?',sessionKey,actor.id,Date.now()),
        'profile_required','Sign in to continue this request.',401);
    }
    const withFile=input=>Boolean(extra?.attachments&&input.op==='player.turn'&&input.attachment);
    const fullFile=input=>withFile(input)&&input.attachmentScope==='entire'&&extra.attachmentAnalysis;
    const inlineMedia=(actor,normalUse)=>Boolean((normalUse?accountFor(actor):adapter)?.supportsInlineMedia);
    const modelRequired=(input,actor,normalUse)=>input.useModel===true&&
      (fullFile(input)?true:withFile(input)?extra.attachments.hasConnectedInput(actor.id,input.campaign,input.attachment,inlineMedia(actor,normalUse),input.attachmentPart):
        (input.op==='player.generate'||Boolean(input.chapterReference)||workflow.requiresProvider?.(input.message,{profile:actor.id,campaign:input.campaign})!==false));
    const waitingKey=(profile,campaign)=>'phase4b.waiting.'+profile+'.'+campaign;
    const waitingView=item=>item?{id:item.id,kind:item.input.op==='player.generate'&&!item.input.advance?'guide':'chat',
      label:item.input.advance??item.input.message??(item.input.scope==='whole'?'Build the whole guide':item.input.section)}:null;
    function rememberWaiting(actor,input){
      const adventure=db.campaign(actor.id,input.campaign);
      const key=waitingKey(actor.id,adventure.id);
      const saved=db.setting(key);
      if(saved){
        demand(hash(saved.input)===hash(input),'waiting_exists','This adventure already has a paused request. Continue or discard it first.',409);
        return saved;
      }
      const item={id:randomUUID(),input,region:adventure.region};
      db.set(key,item);
      return item;
    }
    function clearWaiting(profile,input,id){
      if(!id)return;
      const key=waitingKey(profile,input.campaign);
      if(db.setting(key)?.id===id)db.set(key,null);
    }
    async function perform(request,input,signal,normalUse,activate){
      const {actor,queue,sessionKey}=request;
      activeSession(request);
      if(input.op==='player.connect')return {connection:await playerGate(actor).status()};
      if(extra?.refreshState){
        await extra.refreshState(actor.id,input.campaign,{signal});
        activeSession(request);
      }
      if(modelRequired(input,actor,normalUse)){
        demand(normalUse||actor.admin,'admin_required','Use your own ChatGPT plan for this player.',403);
        const authorization=normalUse?playerGate(actor):gate;
        if(!(options.tryWithoutChatGpt&&input.op==='player.turn'))await authorization.verify(actor.id);
        activeSession(request);
        signal?.throwIfAborted();
      }
      if(input.op==='player.prepare'||input.op==='job.submit'){
        signal?.throwIfAborted();
        return queue.submit(actor.id,input.campaign,{...input,normalUse,sessionKey,activity:'companion',
          ...(normalUse?{background:true,receipt:undefined}:{})});
      }
      db.campaign(actor.id,input.campaign);
      const controller=new AbortController();
      controller.campaign=input.campaign;
      const running=turns.get(sessionKey)??new Map();
      const work=typeof input.workId==='string'&&/^[a-f0-9-]{36}$/u.test(input.workId)?input.workId:randomUUID();
      demand(!running.has(work),'guide_running','This request is already running.',409);
      turns.set(sessionKey,running);
      running.set(work,controller);
      const whole=input.op==='player.generate'&&input.scope==='whole'&&extra?.wholeGuide;
      const wholeRevision=input.op==='player.generate'&&input.scope==='revise-reader'&&extra?.wholeGuide;
      const fileReview=fullFile(input);
      const combined=AbortSignal.any([controller.signal,AbortSignal.timeout(whole||fileReview?3_600_000:1_800_000),...(signal?[signal]:[])]);
      const active=()=>{combined.throwIfAborted();activeSession(request);db.campaign(actor.id,input.campaign);};
      const release=()=>{
        running.delete(work);
        if(!running.size)turns.delete(sessionKey);
      };
      let deferred=false;
      try{
        if(modelRequired(input,actor,normalUse))await queue.preemptBackground(actor.id);
        active();
        if(fileReview){
          demand(input.useModel===true,'guide_model_needed','Connect ChatGPT to review the entire file.',409);
          const estimate=fileReview.estimate(actor.id,input.campaign,input.attachment);
          demand(estimate.text+estimate.visuals,'attachment_content','The file has no supported parts to review.',409);
          const job=fileReview.run(actor.id,input,{signal:combined,active,activate:()=>{active();activate?.();},
            work,inline:inlineMedia(actor,normalUse),normalUse});
          deferred=true;
          void job.catch(()=>{}).finally(release);
          return fileReview.status(actor.id,input.campaign,input.attachment);
        }
        if(input.op==='player.generate'){
          if(wholeRevision){
            demand(input.useModel===true,'guide_model_needed','Connect ChatGPT to revise the selected passage.',409);
            return await wholeRevision.revise(actor.id,input,{signal:combined,active,activate:()=>{active();activate?.();}});
          }
          if(whole){
            demand(input.useModel===true,'guide_model_needed','Connect ChatGPT to outline and research a whole guide.',409);
            demand(!db.campaign(actor.id,input.campaign).paused,'campaign_paused','Resume the adventure before starting a whole guide.',409);
            if(input.goal!==undefined)text(input.goal,'Guide goal',700);
            const job=whole.run(actor.id,input,{signal:combined,active,activate:()=>{active();activate?.();},work});
            deferred=true;
            void job.catch(()=>{}).finally(release);
            return whole.status(actor.id,input.campaign);
          }
          const result=await extra.runGuide(actor.id,input,{
            signal:combined,active,activate:()=>{active();activate?.();},
          });
          if(!input.advance)return result;
          active();
          const message=input.advance;
          const local=await workflow.turn(actor.id,input.campaign,{message,useModel:false,normalUse},
            {signal:combined,active,history:false});
          const reply=extra.continuationReply(local,result);
          workflow.save(input.campaign,message,reply);
          return reply;
        }
        const attachment=withFile(input)?await extra.attachments.context(actor.id,input.campaign,input.attachment,input.message,
          {inline:input.useModel===true&&inlineMedia(actor,normalUse),partId:input.attachmentPart,signal:combined}):null;
        active();
        if(attachment&&(attachment.purpose==='resume'||!input.useModel||!attachment.supplied.length&&!attachment.media)){
          if(attachment.gap)extra.attachments.recordReview(attachment,'visual unavailable');
          const reply={intent:'chat',text:attachment.gap??(attachment.purpose==='resume'?
            'Open Adventure files to review this import and choose the progress you can confirm.':!attachment.supplied.length?
            'I saved '+attachment.name+'. I can’t read its visual details with the current connection. Tell me what’s visible or attach a text export.':
            'I saved '+attachment.name+'. Open Adventure files to read the extracted text, or connect ChatGPT to discuss it.'),
            transport:'deterministic',facts:[],attachment:{id:attachment.id,name:attachment.name,
              ...(attachment.part?{part:attachment.part,visualReviewed:false}:{}),...(attachment.gap?{visualGap:attachment.gap}:{})}};
          active();
          workflow.save(input.campaign,input.message,reply);
          return reply;
        }
        if(input.ahead)extra.runGuide.prepare?.(actor.id,{campaign:input.campaign,...input.ahead});
        try{
          const result=await workflow.turn(actor.id,input.campaign,{...input,attachmentContext:attachment,normalUse,...(normalUse?{receipt:undefined}:{})},
            {signal:combined,active,activate:()=>{active();activate?.();}});
          active();
          if(attachment?.media)extra.attachments.recordReview(attachment,result.attachment?.visualReviewed?'details reviewed':'no visual finding');
          if(attachment?.gap)extra.attachments.recordReview(attachment,'visual unavailable');
          return result;
        }catch(error){
          if(!attachment?.media||error?.code!=='subscription_sharing_unsupported_capability')throw error;
          active();
          extra.attachments.recordReview(attachment,'connection declined');
          const reply={intent:'chat',text:'Your ChatGPT connection declined visual review for this file. The original is saved. You can describe what is visible or attach a text export.',
            transport:'deterministic',facts:[],attachment:{id:attachment.id,name:attachment.name,part:attachment.part,visualReviewed:false}};
          workflow.save(input.campaign,input.message,reply);
          return reply;
        }
      }finally{if(!deferred)release();}
    }
    async function requestPlayer(request,input=request.input,resumeId=null){
      const {actor,sessionKey}=request;
      if(input.op!=='player.connect'){
        db.campaign(actor.id,input.campaign);
        if(input.op!=='player.generate')playerMessage(input.message);
        if(!modelRequired(input,actor,true))return perform(request,input,request.signal,true);
        if(options.hostedSetup&&!resumeId)demand(!db.setting(waitingKey(actor.id,input.campaign)),
          'waiting_exists','This adventure already has a paused request. Continue or discard it first.',409);
      }
      const player=playerGate(actor);
      // On your own PC another AI, or a finished guide, may do without ChatGPT. So it tries first and only asks when it has to.
      let offer=options.tryWithoutChatGpt&&input.op==='player.turn'?null:await player.approvalDetails();
      if(!offer){
        let dispatched=false;
        try{
          const result=await perform(request,input,request.signal,true,()=>{
            dispatched=true;
            clearWaiting(actor.id,input,resumeId);
          });
          clearWaiting(actor.id,input,resumeId);
          return result;
        }catch(error){
          if(error.code==='guide_revision_stale')clearWaiting(actor.id,input,resumeId);
          if(!['player.turn','player.generate'].includes(input.op)||dispatched)throw error;
          offer=await player.approvalDetails();
          if(!offer)throw error;
        }
      }
      activeSession(request);
      request.signal?.throwIfAborted();
      cancelPending(sessionKey);
      if(input.op!=='player.connect')db.campaign(actor.id,input.campaign);
      const operationInput={op:input.op,campaign:input.campaign,message:input.message,section:input.section,attachment:input.attachment,attachmentPart:input.attachmentPart,attachmentScope:input.attachmentScope==='entire'?'entire':undefined,
        retryFileGaps:input.retryFileGaps===true,
        scope:input.scope,goal:input.goal,researchRemaining:input.researchRemaining===true,repairEvidence:input.repairEvidence===true,workId:input.workId,
        reference:input.reference,chapterReference:input.chapterReference,revisionTarget:input.revisionTarget,
        after:input.after,advance:input.advance,ahead:input.ahead,page:input.page,stuck:input.stuck,useModel:input.useModel===true};
      if(options.hostedSetup&&['connect_required','permission_required'].includes(offer.state)){
        const item=['player.turn','player.generate'].includes(input.op)?rememberWaiting(actor,operationInput):null;
        const setup=await options.hostedSetup.issue(actor,sessionKey,offer.state==='permission_required',
          {legacy:input.onHost===true,signal:request.signal});
        return {setup,waiting:waitingView(item)};
      }
      const id=randomUUID();
      const controller=new AbortController();
      pending.set(sessionKey,{id,profile:actor.id,request:operationInput,resumeId,offer,controller,expires:Date.now()+15*60_000,inProgress:false});
      const operation=input.op==='player.connect'?'Enable ChatGPT for this player':fullFile(input)?'Review the full selected file':
        input.op==='player.prepare'?'Prepare the guidance you requested':
          input.op==='player.generate'?(input.scope==='whole'?'Outline, research and review the whole guide':
            input.scope==='revise-reader'?'Revise this passage in the guide':'Research and write this guide section'):'Answer your current question';
      return {approval:{id,operation,connect:offer.state!=='approval_required',accountLabel:offer.accountLabel,
        confirmSettings:offer.confirmSettings,settings:offer.settings}};
    }
    async function offerTest(actor){
      const proposal=options.testApproval;
      if(!gate.canOfferTest(actor.id,proposal))return null;
      const checked=await playerGate(actor).inspect();
      return checked.saved?{label:proposal.label,calls:proposal.calls,binding:checked.binding,
        accountLabel:checked.accountLabel,settings:viewSettings(checked.saved)}:null;
    }
    const page = [relative('./player.html'), 'text/html',extra?.decoratePage];
    const assets = new Map([['/',page], ['/companion',page], ['/companion.js',[relative('./player-ui.js'),'text/javascript']], ['/logo.svg',[relative('./logo.svg'),'image/svg+xml']]]);
    if(options.helperArchive){
      assets.set('/guide-pairing/Guide-ChatGPT-Connection-Windows.zip',[options.helperArchive,'application/zip']);
    }
    if(options.gameHelperArchive)assets.set('/guide-pairing/Guide-Game-Helper-Windows.zip',[options.gameHelperArchive,'application/zip']);
    for(const [path,asset] of extra?.assets??[])assets.set(path,asset);
    return { gate, workflow, cookieName: 'guide-page', assets, pictureAsset:extra?.pictureAsset, pageVersion:extra?.pageVersion, imageSources:extra?.imageSources, guideProgress:extra?.guideProgress,
      connectSources:extra?.connectSources,attachmentUpload:Boolean(extra?.attachments),async handle(request) {
      const {input,actor,output,queue,sessionKey}=request;
      if(input.op==='logout'){
        cancelPending(sessionKey);
        options.hostedSetup?.endSession(sessionKey);
        for(const controller of turns.get(sessionKey)?.values()??[])controller.abort();
        queue.cancelSession(actor.id,sessionKey);
      }
      if(input.op==='player.cancelWork'){
        const controller=turns.get(sessionKey)?.get(input.id);
        controller?.abort();
        output(200,{cancelled:Boolean(controller)});
        return true;
      }
      if(input.op==='player.pair.complete'||input.op==='player.pair.cancel'){
        demand(options.hostedSetup,'private_setup','Connection setup is available on the private guide.',404);
        activeSession(request);
        if(input.op==='player.pair.cancel')options.hostedSetup.discardRemote(actor,sessionKey,input.id);
        else await options.hostedSetup.acceptRemote(actor,sessionKey,input.id,input.envelope,request.signal);
        output(200,{ok:true});
        return true;
      }
      if(['player.waiting','player.resume','player.discardWaiting'].includes(input.op)){
        demand(options.hostedSetup,'private_setup','Paused requests are available on the private guide.',404);
        const adventure=db.campaign(actor.id,input.campaign);
        const key=waitingKey(actor.id,adventure.id);
        const item=db.setting(key);
        if(input.op==='player.waiting'){output(200,{waiting:waitingView(item)});return true;}
        demand(item?.id===input.id,'waiting_changed','This paused request has already changed.',409);
        const alreadyApproving=[...pending.values()].some(entry=>entry.resumeId===item.id&&entry.inProgress);
        demand(!resuming.has(item.id)&&!alreadyApproving,'guide_running','This request is already continuing.',409);
        if(input.op==='player.discardWaiting'){
          for(const [session,pause] of pending)if(pause.resumeId===item.id)cancelPending(session);
          clearWaiting(actor.id,item.input,item.id);
          output(200,{discarded:true});return true;
        }
        if(item.input.advance&&adventure.region!==item.region){
          clearWaiting(actor.id,item.input,item.id);
          demand(false,'guide_state_changed','Your location changed while connecting. Ask for your next step from the current area.',409);
        }
        resuming.add(item.id);
        try{output(200,await requestPlayer(request,item.input,item.id));}
        finally{resuming.delete(item.id);}
        return true;
      }
      if(['player.turn','player.prepare','player.connect'].includes(input.op)||input.op==='player.generate'&&extra?.runGuide){
        const {advance:discardedAdvance,ahead:discardedAhead,findNext:discardedFindNext,researchTopic:discardedTopic,...payload}=input;
        if(payload.op==='player.turn'&&payload.prepared!==true&&!payload.chapterReference&&!withFile(payload)&&extra?.continuation){
          const message=playerMessage(payload.message);
          const next=extra.continuation(actor.id,{...payload,message});
          if(next?.current){
            if(next.travel){
              const campaign=db.campaign(actor.id,payload.campaign);
              db.change(actor.id,campaign.id,{region:next.travel,checkpoint:{...campaign.checkpoint,objective:null,interrupted:null}});
              payload.useModel=false;
            }
            if(next.stop){
              const reply={intent:'resume',text:'You reached the chapter’s stopping point. '+next.stop+
                '. Any open optional stops remain in the guide.',checkpoint:null,facts:[],transport:'deterministic'};
              workflow.save(payload.campaign,message,reply);
              output(200,reply);return true;
            }
            if(next.prepare)payload.ahead={section:next.section,after:next.prepare};
          }else if(next){
            const continuation={op:'player.generate',campaign:payload.campaign,section:next.section,after:next.after??'',advance:message,workId:payload.workId};
            let research=await perform(request,{...continuation,advance:null,useModel:false,findNext:true},request.signal,true);
            if(research.followTo){
              continuation.section=research.followTo;
              research=await perform(request,{...continuation,advance:null,useModel:false},request.signal,true);
            }
            if(research.state==='sources-ready'&&payload.useModel===true){
              output(200,await requestPlayer(request,{...continuation,useModel:true}));return true;
            }
            if(payload.useModel===true){output(200,await requestPlayer(request,payload));return true;}
            const guidance=await workflow.turn(actor.id,payload.campaign,{message,useModel:false,normalUse:true},{history:false});
            const reply=extra.continuationReply(guidance,research);
            workflow.save(payload.campaign,message,reply);
            output(200,reply);return true;
          }
        }
        output(200,await requestPlayer(request,payload));return true;
      }
      if(input.op==='player.test'){
        const offer=await offerTest(actor);
        demand(offer,'test_approval_unavailable','No new test needs approval for this player.',409);
        activeSession(request);
        cancelPending(sessionKey);
        const id=randomUUID();
        pending.set(sessionKey,{id,profile:actor.id,request:{op:'player.test'},offer,controller:new AbortController(),
          expires:Date.now()+15*60_000,inProgress:false});
        output(200,{approval:{id,operation:offer.label,calls:offer.calls,accountLabel:offer.accountLabel,settings:offer.settings}});
        return true;
      }
      if(input.op==='player.approve'||input.op==='player.cancelApproval'){
        const item=pending.get(sessionKey);
        demand(item&&item.id===input.id,'approval_expired','This approval has expired. Request guidance again.',409);
        if(input.op==='player.cancelApproval'){
          cancelPending(sessionKey);output(200,{cancelled:true});return true;
        }
        demand(!item.inProgress&&item.expires>Date.now(),'approval_expired','This approval is in use or has expired.',409);
        item.inProgress=true;
        try{
          if(item.request.op==='player.test'){
            const test=options.testApproval;
            const result=await gate.approveSavedTest(actor.id,test,playerGate(actor),item.offer.binding,item.controller.signal);
            item.controller.signal.throwIfAborted();
            activeSession(request);
            await test.resume?.({profile:actor.id,signal:item.controller.signal});
            output(200,{test:result});return true;
          }
          const signal=request.signal?AbortSignal.any([item.controller.signal,request.signal]):item.controller.signal;
          const approved=await playerGate(actor).approve(item.offer,signal);
          signal.throwIfAborted();
          if(item.resumeId)demand(db.setting(waitingKey(actor.id,item.request.campaign))?.id===item.resumeId,
            'waiting_changed','This paused request has already changed.',409);
          if(!approved){output(200,await requestPlayer(request,item.request,item.resumeId));return true;}
          const result=await perform(request,item.request,signal,true,()=>clearWaiting(actor.id,item.request,item.resumeId));
          clearWaiting(actor.id,item.request,item.resumeId);
          output(200,result);
        }catch(error){
          if(error.code==='guide_revision_stale')clearWaiting(actor.id,item.request,item.resumeId);
          throw error;
        }finally{
          if(pending.get(sessionKey)===item)pending.delete(sessionKey);
        }
        return true;
      }
      if(['player.connectionStatus','player.revoke','player.disconnect','player.resetQuota'].includes(input.op)){
        const player=playerGate(actor);
        if(input.op==='player.revoke'||input.op==='player.disconnect'){
          cancelPlayerPending(actor.id);
          options.hostedSetup?.endPlayer(actor);
          if(input.op==='player.revoke')player.revoke();
          else{
            if(actor.admin)gate.revoke('owner_disconnected');
            await player.disconnect();
          }
        }
        if(input.op==='player.resetQuota'){
          demand(input.confirmed===true,'quota_confirmation','Confirm that ChatGPT restored usage before clearing the stop.',409);
          player.clearQuota();
        }
        const status=await player.status();
        const test=await offerTest(actor);
        output(200,{...status,note:options.hostedSetup?.note(actor),needsTestApproval:Boolean(test)});return true;
      }
      if (['connection.status', 'connection.signin', 'connection.disconnect', 'connection.attest',
        'connection.revoke', 'connection.reset'].includes(input.op)) {
        demand(actor.admin, 'admin_required', 'Only the operator can change the official connection and usage authorization.', 403);
        switch (input.op) {
          case 'connection.signin':
            await gate.change(() => adapter.signin({reconsent:true})); break;
          case 'connection.disconnect':
            cancelPlayerPending(actor.id);
            playerGate(actor).revoke();
            await gate.change(() => adapter.disconnect()); break;
          case 'connection.attest':
            output(200, await gate.attest(actor.id, input)); return true;
          case 'connection.revoke':
            gate.revoke(); break;
          case 'connection.reset':
            gate.resetQuota(input.resetVerified); break;
        }
        output(200, await gate.status(actor.id));
        return true;
      }
      if(input.op==='companion.turn'){
        db.campaign(actor.id,input.campaign);
        output(200,await perform(request,input,null,false));
        return true;
      }
      if(input.op==='job.submit'&&input.activity==='companion'){
        db.campaign(actor.id,input.campaign);
        output(202,await perform(request,input,null,false));
        return true;
      }
      if(input.op==='companion.confirm'){
        output(200,workflow.confirm(actor.id,input.campaign,input)); return true;
      }
      if(input.op==='companion.adopt'){
        output(200,await queue.adoptCompanion(actor.id,input.campaign,input.job)); return true;
      }
      if(input.op==='research.discover'){
        const campaign=db.campaign(actor.id,input.campaign);
        demand(actor.admin,'research_access','An operator stages discoveries for the independent reviewer.',403);
        output(200,await discovery.scan(actor.id,campaign.game,text(input.query,'Research query',500),input.pool));
        return true;
      }
      return extra?.handle({...request,retireAdventure:(profile,campaign)=>retireAdventure(profile,campaign,request.queue)}) ?? false;
    } };
  } });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startPage({ port: Number(process.env.GGC_PAGE_PORT ?? 18767) });
  console.log('GuideThreader is listening at http://127.0.0.1:' + app.port + '/companion');
}
