// Knows when "continue" means the next part, and which one that is.
import { nextWalkthrough, opportunities } from '../base/planner.mjs';
import { checkpointPolicy } from '../base/checkpoint-policy.mjs';
import { decode, hash, normalize } from '../base/contracts.mjs';

const request=/^(?:next|continue|resume|keep going|what(?:['’]s| is) next|what do i do next|can we (?:keep going|continue)|(?:continue|resume) (?:the walkthrough|the guide|where we left off)|(?:i (?:did|finished|got) (?:it|that)[.! ]+)?(?:what(?:['’]s| is) next|where do i go next))[!?.\s]*$/iu;
export const isNextRequest=message=>request.test(message.trim());
export const successorKey=(game,section)=>'phase4c.successor.'+game+'.'+hash(normalize(section));
const bySequence=(a,b)=>(a.spec.sequence??0)-(b.spec.sequence??0)||a.id.localeCompare(b.id);

export function continuationDecision(db,profile,input){
  if(input.reference||!isNextRequest(input.message)||!db.setting('phase4c.library-campaign.'+input.campaign))return null;
  const snapshot=opportunities(db,profile,input.campaign,{timing:false});
  const {campaign,game,scope}=snapshot;
  if(campaign.paused||campaign.mode==='audit'||game.identity.release==='synthetic fixture'||
    checkpointPolicy(db,campaign.id).style!=='continuous')return null;
  const local=scope.filter(row=>row.region===campaign.region&&row.inScope).sort(bySequence);
  const required=local.filter(row=>row.priority==='mandatory');
  const route=required.length?required:local.filter(row=>row.availability.state!=='DEFERRED');
  const next=nextWalkthrough(snapshot);
  const incomplete=route.filter(row=>row.availability.state!=='COMPLETE');
  const anchor=route.at(-1);
  if(!incomplete.length&&anchor?.spec.nextArea)return {current:true,travel:anchor.spec.nextArea};
  if(next?.checked.actions.length||incomplete.length){
    const prepare=next?.checked.actions.length&&incomplete.length===1&&incomplete[0].id===anchor?.id&&
      next.row.id===anchor.id&&!anchor.spec.nextArea&&!anchor.spec.chapterStop?anchor.id:null;
    return {current:true,section:campaign.region,prepare};
  }
  if(anchor?.spec.chapterStop)return {current:true,stop:anchor.title};
  const nextSection=anchor&&db.setting(successorKey(game.id,campaign.region))?.heading;
  if(nextSection){
    const reviewed=db.all('SELECT spec FROM objectives WHERE game=? AND region=? AND priority=?',game.id,nextSection,'mandatory')
      .some(({spec})=>decode(spec).requirements?.some(rule=>rule.key===anchor.id));
    if(reviewed)return {current:true,travel:nextSection};
    return {current:false,section:nextSection,after:anchor.id};
  }
  return {current:false,section:campaign.region,after:anchor?.id??null};
}

export function continuationReply(local,research){
  const details={state:research.state,section:research.continuation?.heading??research.section,
    leads:research.leadCount??0,published:research.published?.length??0};
  if(details.published&&local.plan?.actions.length)return {...local,nextResearch:details};
  if(details.published&&local.plan)return {...local,text:'I added the reviewed section to your guide. '+local.text,nextResearch:details};
  const status={
    'sources-ready':'I found sources for '+details.section+'. Open the references in your guide, or use your connected ChatGPT plan to write and cross-check the next steps.',
    'source-gap':'I haven’t found enough matching evidence to give a safe next route. Tell me the room or landmark you see, and we can narrow it down.',
    'ready':details.published?'I added the reviewed section to your guide. Check its route requirements before starting.':
      'The reviewed guide is up to date. Tell me the room or landmark you see if you need help choosing the next step.',
  };
  const summary=status[research.state];
  const completed=summary&&local.text.includes('finished the reviewed objectives')?local.text+' ':'';
  return {...local,text:summary?completed+summary:local.text,nextResearch:details};
}
