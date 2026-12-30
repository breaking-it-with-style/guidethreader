// Lets the player pick how the route should go and how much detail they want.
import { decode, demand, normalize, text } from '../base/contracts.mjs';
import { instructionView, saveInstruction, setPersonalDefaults } from '../base/customizations.mjs';
import { checkpointPolicy, saveCheckpointPolicy } from '../base/checkpoint-policy.mjs';

const key=id=>'guide.calibration.'+id;
const savedKey=(profile,game)=>'guide.calibration.saved.'+profile+'.'+game;
const shot=(id,label,detail)=>({id,label,detail});
const scopeOptions=[
  shot('early','Complete things as soon as possible','Keep reachable optional objectives alongside the main route.'),
  shot('efficient','Complete everything efficiently','Group compatible stops and bring postponed tasks back at useful opportunities.'),
  shot('story','Follow the main story','Keep the walkthrough focused on progression. Other objectives stay available in the audit.'),
];
const routeOptions=[
  shot('local','Group nearby objectives','Favor the current area when other priorities allow it.'),
  shot('unlocks','Prioritize new unlocks','Bring newly available opportunities forward.'),
  shot('balanced','Keep the guide’s normal order','Use the current mission and opportunity order.'),
];
const styleOptions=[
  shot('objective','One objective at a time','Stop at the next meaningful objective.'),
  shot('story','By story beat','Use supported story events as stopping points.'),
  shot('area','By area','Use an evidenced area or dungeon exit.'),
  shot('continuous','Keep the walkthrough continuous','Keep a browsable route without adding shorter stops.'),
];
const levelOption=shot('level','Use researched level milestones','Show recommended milestones where the game’s level and EXP evidence supports them.');
const scopeLabels=new Map(scopeOptions.map(row=>[row.id,row.label]));
const routeLabels=new Map(routeOptions.map(row=>[row.id,row.label]));
const styleLabels=new Map([...styleOptions,levelOption].map(row=>[row.id,row.label]));

function capabilities(db,game,study){
  const aggregate=db.get(`SELECT
    coalesce(max(category IN ('optional','collectible','achievement')),0) AS optional,
    coalesce(max(category IN ('story','checkpoint','transition')),0) AS story,
    coalesce(max(category IN ('farming','shop','preparation') OR json_extract(spec,'$.preparationRole') IS NOT NULL),0) AS preparation,
    coalesce(max(json_extract(spec,'$.checkpoint.readiness.level') IS NOT NULL OR
      json_extract(spec,'$.farming.xpPerRun') IS NOT NULL),0) AS levels,
    count(DISTINCT region) AS areas,count(*) AS objectives
    FROM objectives WHERE game=?`,game);
  const types=new Set(study?.documents?.flatMap(doc=>doc.passages?.map(row=>row.kind)??[])??[]);
  return {optional:Boolean(aggregate.optional)||types.has('collectible')||types.has('optional'),story:Boolean(aggregate.story),
    preparation:Boolean(aggregate.preparation),levels:Boolean(aggregate.levels),areas:aggregate.areas,
    evidence:aggregate.objectives?'reviewed guide objectives':types.size?'public source leads':'game details still being researched'};
}

function nextQuestion(session,mode){
  const {answers,found,discussed}=session;
  if(!answers.scope&&!discussed.includes('scope'))return {id:'scope',prompt:mode==='audit'?
    'What would you like this guide to track while you explore on your own?':'How would you like to approach completion?',
    detail:found.optional?'This guide has optional content, so play order changes when it surfaces.':'We can choose the overall goal while game-specific details are researched.',
    options:scopeOptions};
  if(answers.scope!=='story'&&answers.scope==='efficient'&&found.optional&&mode!=='audit'&&!answers.routing&&!discussed.includes('routing')){
    return {id:'routing',prompt:'When several optional stops are possible, what should come first?',
      detail:'The guide still respects current access and deadlines.',options:routeOptions};
  }
  if(!answers.style&&!discussed.includes('style')&&mode==='interactive'&&(found.story||found.areas>0)){
    return {id:'style',prompt:'Where would you like the companion to pause between sections?',
      detail:found.levels?'Reviewed material supports level-based stops for this game.':'An explicit stopping point lets you continue without repeating the earlier route.',
      options:found.levels?[levelOption,...styleOptions]:styleOptions.filter(option=>found.story||option.id!=='story')};
  }
  return null;
}

function interpreted(value){
  const phrase=normalize(value), answers={};
  if(/\b(?:story first|main story|story only|just the story)\b/.test(phrase))answers.scope='story';
  else if(/\b(?:efficient(?:ly)?|group it|intelligent postponement)\b/.test(phrase))answers.scope='efficient';
  else if(/\b(?:as soon as|earliest|absolute early)\b/.test(phrase))answers.scope='early';
  if(/\b(?:nearby|same area|less travel|minimize backtracking)\b/.test(phrase))answers.routing='local';
  else if(/\b(?:unlock(?:s)? first|prioritize (?:new )?unlocks)\b/.test(phrase))answers.routing='unlocks';
  if(/\b(?:objective checkpoints?|one objective at a time|by objective)\b/.test(phrase))answers.style='objective';
  else if(/\b(?:story beats?|story checkpoints?)\b/.test(phrase))answers.style='story';
  else if(/\b(?:area checkpoints?|dungeon checkpoints?|by area|by dungeon)\b/.test(phrase))answers.style='area';
  else if(/\b(?:level milestones?|level(?:-based)? checkpoints?)\b/.test(phrase))answers.style='level';
  if(/\b(?:prep(?:aration)? first|prepare first)\b/.test(phrase))answers.prepareFirst=true;
  return answers;
}

function report(db,profile,campaign,session){
  const {preferences,mode,game}=db.campaign(profile,campaign);
  const prior=db.setting(savedKey(profile,game));
  const defaults=instructionView(db,profile,campaign).personal.filter(row=>row.state==='active').length;
  const behavior=checkpointPolicy(db,campaign);
  return {status:session?.status??'idle',revision:session?.revision??0,found:session?.found??null,
    question:session?.status==='question' ? nextQuestion(session,mode):null,answers:session?.answers??{},
    canReuse:Boolean(prior||defaults),summary:{
      goal:preferences.policy==='story'?'Follow the main story':preferences.policy==='exhaustive'?'Track full completion':'Flexible completion',
      routing:routeLabels.get(preferences.routing??'balanced'),style:styleLabels.get(behavior.style),
      notes:session?.notes??[],useDefaults:instructionView(db,profile,campaign).useDefaults,
    }};
}

export function calibrationHandlers({db,discover,fetcher,studyKey}){
  async function begin(profile,campaign,input){
    const previous=db.setting(key(campaign.id));
    if(previous&&!input.restart)return report(db,profile,campaign.id,previous);
    const game=db.game(campaign.game);
    let study=db.setting(studyKey(campaign.id));
    const current=capabilities(db,game.id,study);
    if(input.research!==false&&!study&&current.evidence!=='reviewed guide objectives'){
      try{
        study=await discover(game.identity,campaign.region,{fetcher,expanded:true,signal:AbortSignal.timeout(12000)});
        db.campaign(profile,campaign.id);
        db.set(studyKey(campaign.id),study);
      }catch{study=null;}
    }
    return db.tx(()=>{
      db.campaign(profile,campaign.id);
      const latest=db.setting(key(campaign.id));
      if(latest!==null&&latest?.revision!==previous?.revision)return report(db,profile,campaign.id,latest);
      const session={status:'question',revision:(previous?.revision??0)+1,answers:{},found:capabilities(db,game.id,study),discussed:[],notes:[]};
      db.set(key(campaign.id),session);
      return report(db,profile,campaign.id,session);
    });
  }
  function answer(profile,campaign,input){
    return db.tx(()=>{
      const session=db.setting(key(campaign.id));
      demand(session?.status==='question'&&input.expected===session.revision,'calibration_changed','Refresh to see the current setup question.',409);
      const question=nextQuestion(session,campaign.mode);
      if(input.action==='reuse'){
        const previous=db.setting(savedKey(profile,campaign.game));
        const available=instructionView(db,profile,campaign.id).personal.some(row=>row.state==='active');
        demand(previous||available,'calibration_reuse','There is no saved setup to reuse.',409);
        session.answers={...(previous?.answers??{})};
        session.notes=[...(previous?.notes??[])];
        if(available)setPersonalDefaults(db,profile,campaign.id,true);
      }else if(input.action==='answer'){
        demand(question&&input.question===question.id,'calibration_question','Choose an answer to the current question.',409);
        if(input.choice==='custom'){
          const note=text(input.message,'Your preferences',6000);
          const inferred=interpreted(note);
          if(inferred.style==='level'&&!session.found.levels)delete inferred.style;
          Object.assign(session.answers,inferred);
          session.notes.push(note);
        }else{
          demand(question.options.some(row=>row.id===input.choice),'calibration_choice','Choose one of the displayed responses.',409);
          session.answers[question.id]=input.choice;
        }
        session.discussed.push(question.id);
      }else demand(input.action==='skip','calibration_action','Answer the question, reuse a saved setup or skip it.');
      if(input.action!=='answer'||!nextQuestion(session,campaign.mode)){
        const {scope,routing,style,prepareFirst}=session.answers;
        const preferences={};
        if(scope)preferences.policy=scope==='story'?'story':'exhaustive';
        if(routing)preferences.routing=routing;
        if(scope==='early'&&!routing)preferences.routing='balanced';
        if(Object.keys(preferences).length)db.change(profile,campaign.id,{preferences},{transaction:false});
        if(style||prepareFirst!==undefined)saveCheckpointPolicy(db,profile,campaign.id,{style,prepareFirst},{transaction:false});
        const prior=instructionView(db,profile,campaign.id).guide.find(row=>row.title==='Adventure setup notes');
        if(session.notes.length)saveInstruction(db,profile,campaign.id,{scope:'guide',id:prior?.id,title:'Adventure setup notes',
          instruction:session.notes.join('\n'),purpose:'guidance'},{transaction:false});
        session.status='ready';
        if(input.action!=='skip'||Object.keys(session.answers).length||session.notes.length)
          db.set(savedKey(profile,campaign.game),{answers:session.answers,notes:session.notes});
      }
      session.revision++;
      db.set(key(campaign.id),session);
      return report(db,profile,campaign.id,session);
    });
  }
  return {begin,answer,read:(profile,campaign)=>report(db,profile,campaign.id,db.setting(key(campaign.id)))};
}
