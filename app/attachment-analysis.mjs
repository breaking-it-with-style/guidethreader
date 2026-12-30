// Has the AI go through a file in parts and pull out what matters.
import { demand, hash, playerMessage } from '../base/contracts.mjs';
import { checkpointPolicy } from '../base/checkpoint-policy.mjs';
import { resolveInstructions } from '../base/customizations.mjs';
import { reconcileAttachment } from './attachment-reconcile.mjs';

const key=(campaign,id)=>'phase4c.attachment-analysis.'+campaign+'.'+id;
const pending=new Set(['pending','in progress']);
const summarize=plan=>({id:plan.id,name:plan.name,purpose:plan.purpose,
  text:plan.parts.filter(part=>part.kind==='text').length,visuals:plan.parts.filter(part=>part.kind!=='text').length,gaps:plan.gaps});

export function createAttachmentAnalysis({db,attachments,workflow}){
  const running=new Map(), stops=new Map();
  const estimate=(profile,campaign,id)=>summarize(attachments.analysisPlan(profile,campaign,id));
  function status(profile,campaign,id){
    const revision=attachments.analysisRevision(profile,campaign,id);
    const saved=db.setting(key(campaign,id));
    let current=saved?.revision===revision?saved:null;
    if(current&&current.state!=='reading'){
      const latest=db.campaign(profile,campaign), currentMap=current.reconciliation;
      if(currentMap?.guideRevision!==latest.revision||currentMap?.knowledgeRevision!==db.game(latest.game).knowledge_revision){
        const {prepared}=attachments.analysisPlan(profile,campaign,id);
        current={...current,reconciliation:reconcileAttachment(attachments.analysisNative(profile,campaign,prepared),current.parts)};
        db.set(key(campaign,id),current);
      }
    }
    const plan=current?.plan??estimate(profile,campaign,id);
    if(current?.state==='reading'&&running.get(campaign)!==id){
      return {plan,run:{...current,state:'paused',workId:null,notice:'Resume from the first unfinished part.'}};
    }
    return {plan,run:current};
  }
  async function run(profile,input,{signal,active,activate,work,inline,normalUse}){
    const {campaign,attachment:id}=input;
    const plan=attachments.analysisPlan(profile,campaign,id);
    const request=playerMessage(input.message);
    demand(plan.parts.length,'attachment_content','The file has no supported parts to review.',409);
    demand(!db.campaign(profile,campaign).paused,'campaign_paused','Resume the adventure to read this file with ChatGPT.',409);
    const old=status(profile,campaign,id).run;
    const signature=hash([plan.revision,request]);
    if(running.get(campaign)===id||old?.signature===signature&&old.state==='complete'&&input.retryFileGaps!==true)return old;
    demand(!running.has(campaign),'turn_pending','A file is already being reviewed in this adventure.',409);
    running.set(campaign,id);
    const stopper=new AbortController();
    stops.set(campaign,stopper);
    signal=AbortSignal.any([signal,stopper.signal].filter(Boolean));
    const record=old?.signature===signature?{...old,workId:work}:{revision:plan.revision,signature,request,workId:work,plan:summarize(plan),
      parts:plan.parts.map(({id,label,kind})=>({id,label,kind,status:'pending',notes:[]}))};
    if(input.retryFileGaps===true&&old?.state==='complete'){
      record.parts=record.parts.map(row=>row.status==='gap'?{...row,status:'pending'}:row);
    }
    const readSettings=()=>{
      const adventure=db.campaign(profile,campaign);
      return {identity:hash(db.game(adventure.game).identity),mode:adventure.mode,preferences:adventure.preferences,
        instructions:resolveInstructions(db,profile,campaign).revision,checkpoint:checkpointPolicy(db,campaign).revision};
    };
    const settings=readSettings();
    const configuration=hash(settings);
    const changed=record.configuration&&record.configuration!==configuration;
    record.configuration=configuration;
    record.contexts={...record.contexts,[configuration]:settings};
    const write=(state,notice=null)=>{
      Object.assign(record,{state,notice,at:Date.now(),...(state==='reading'?{}:{workId:null})});
      if(db.get('SELECT 1 FROM campaigns WHERE id=?',campaign))db.set(key(campaign,id),record);
      return record;
    };
    const ready=()=>{
      active();
      demand(attachments.analysisRevision(profile,campaign,id)===plan.revision,
        'attachment_changed','The file purpose changed. Reopen the stored file review.',409);
      demand(hash(readSettings())===configuration,'attachment_configuration','Guide settings changed. Resume to continue with current settings and keep the parts already reviewed.',409);
    };
    try{
      const startingEvidence=attachments.analysisNative(profile,campaign,plan.prepared);
      record.reconciliation=reconcileAttachment(startingEvidence,record.parts);
      write('reading',changed?'Current guide settings changed. Earlier file notes keep their original review context.':null);
      for(const [index,part] of plan.parts.entries()){
        const row=record.parts[index];
        if(!pending.has(row.status))continue;
        ready();
        record.current=row.id;
        row.status='in progress';
        row.configuration=configuration;
        write('reading',changed?'Continuing with current settings. Earlier file notes remain saved.':null);
        const attachment=await attachments.context(profile,campaign,id,request,{analysisSelection:part,prepared:plan.prepared,inline,signal});
        ready();
        attachment.reviewContinuity={part:part.id,index:index+1,total:plan.parts.length,configuration,
          mode:settings.mode,checkpointRevision:settings.checkpoint,
          previouslyReviewed:record.parts.filter(previous=>previous.status==='reviewed').map(previous=>previous.id).slice(-12)};
        if(part.kind!=='text'&&!attachment.media){
          row.status='gap';
          row.reason=attachment.gap??'This connection cannot accept this visual input.';
          write('reading');
          continue;
        }
        try{
          const reply=await workflow.turn(profile,campaign,{message:request,useModel:true,normalUse,bulkFileReview:true,attachmentContext:attachment},
            {signal,active:ready,activate,history:false});
          ready();
          row.notes=(reply.communication??[]).filter(item=>item.kind==='attachment').map(({text,citations})=>({text,
            citations:citations.map(({label,excerpt})=>({label,excerpt}))}));
          row.status=row.notes.length&&(part.kind==='text'||reply.attachment?.visualReviewed)?'reviewed':'gap';
          row.reason=row.status==='gap'?'No file description passed review for this portion.':null;
          if(attachment.media)attachments.recordReview(attachment,row.status==='reviewed'?'details reviewed':'no visual finding');
        }catch(error){
          if(signal.aborted||error?.code!=='subscription_sharing_unsupported_capability'){
            row.status='pending';
            throw error;
          }
          row.status='gap';
          row.reason='ChatGPT declined this input type. The original is saved.';
          if(attachment.media)attachments.recordReview(attachment,'connection declined');
        }
        write('reading');
      }
      record.current=null;
      record.reconciliation=reconcileAttachment(attachments.analysisNative(profile,campaign,plan.prepared),record.parts);
      return write('complete');
    }catch(error){
      record.current=null;
      if(record.reconciliation)record.reconciliation=reconcileAttachment(record.reconciliation,record.parts);
      return write('paused',signal.aborted?'Review paused. Resume to continue from the unfinished part.':
        error?.code==='quota_stop'?'ChatGPT plan usage stopped this review. Already reviewed parts are saved.':
        error?.message??'Review stopped. Already reviewed parts are saved.');
    }finally{running.delete(campaign);stops.delete(campaign);}
  }
  function active(campaign){
    const id=running.get(campaign), saved=id?db.setting(key(campaign,id)):null;
    if(!saved)return null;
    return {name:saved.plan?.name??'your file',done:saved.parts.filter(row=>!pending.has(row.status)).length,
      total:saved.parts.length,workId:saved.workId??null};
  }
  const stop=campaign=>{const stopper=stops.get(campaign);stopper?.abort();return Boolean(stopper);};
  return {run,estimate,status,active,stop};
}
