// The demo: a made-up player, made-up games and a pretend AI. Never goes online.
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { startApp } from './server.mjs';
import { hash, normalize } from '../base/contracts.mjs';
import { addCheckpointPreview, demoCheckpointTitle } from './checkpoint-demo.mjs';
import { openOrStart } from './open-page.mjs';
import { keepWhatItSaid } from './what-it-said.mjs';
import { addVersions, asksForPages, nothingToAdd, versions } from './sample-guides.mjs';

export const demoIdentity={title:'Lantern Post',release:'Preview story',platform:'Original demo',edition:'Guide Creator preview',
  patch:'0.4 demo',difficulty:'Standard',dlc:[],mods:[]};
export const demoName='Preview player';
export const demoPassphrase='guide-demo-only';
const chapters={
  'Depot Dispatch':[
    {title:'Open the routing desk',category:'story',optional:false,start:'Ferry landing',
      landmarks:['Ferry landing','Blue-ribbon rail','Depot desk'],
      steps:['Follow the blue ribbon from the ferry landing to the desk beneath the awning.',
        'Stamp the route log at the desk. Check the log before leaving for the stair.'],
      success:'The route log shows the depot stamp.',earliest:'Available when you arrive at the landing.',
      prerequisites:[],costs:[],rewards:[]},
    {title:'Find the ledger alcove',category:'collectible',optional:true,start:'Depot desk',
      landmarks:['Depot desk','Outer stair','Ledger alcove'],
      steps:['Take the outer stair beside the desk. At the first landing, look for the narrow door under the ledger sign.',
        'Enter the alcove and record the cache in the route log before returning to the desk.'],
      success:'The alcove cache is entered in the route log.',earliest:'The desk must be opened and the depot stamp recorded first.',
      prerequisites:['Open the routing desk'],costs:[],rewards:[]},
  ],
  'Beacon Terrace':[
    {title:'Reach the terrace landing',category:'navigation',optional:false,start:'Terrace gate',
      landmarks:['Terrace gate','Outer railing','Beacon landing'],
      steps:['Follow the outer railing up from the gate to the landing. Stop beside the fixed beacon controls.'],
      success:'You are standing on the beacon landing.',earliest:'Available from the terrace gate; this walk has no resource cost.',
      prerequisites:[],costs:[],rewards:[]},
    {title:'Light the signal beacon',category:'story',optional:false,start:'Beacon landing',
      landmarks:['Beacon landing','Signal console'],
      steps:['Use the signal console at the landing. Check that the lamp changes from dark to amber.'],
      success:'The beacon lamp stays amber.',earliest:'Reach the landing and have a brass token before using the console.',
      prerequisites:['Reach the terrace landing'],costs:[{item:'brass token',amount:1}],rewards:[]},
  ],
  'Harbor Approach':[
    {title:'Enter through the harbor wicket',category:'navigation',optional:false,start:'Harbor steps',
      landmarks:['Harbor steps','Painted piling','Wicket gate'],
      steps:['Climb the steps and keep the painted piling to your left. Pass through the small wicket under the harbor bell.'],
      success:'You are on the inner harbor path.',earliest:'The wicket is open when you arrive at the harbor steps.',
      prerequisites:[],costs:[],rewards:[]},
  ],
};

export async function demoDiscovery(identity,section){
  const name=Object.keys(chapters).find(key=>normalize(key)===normalize(section));
  const rows=name&&identity.release===demoIdentity.release&&identity.title===demoIdentity.title?chapters[name]:[];
  const documents=['Demo route log','Demo station almanac'].flatMap((title,index)=>rows.length?[{title,origin:title,
    tier:'offline source fixture',url:'https://guide-fixture-'+index+'.invalid/'+encodeURIComponent(section),revision:index+1,
    digest:hash([section,index,rows]),passages:rows.flatMap((row,rowIndex)=>{
      const info=[row.title+' is '+(row.optional?'optional.':'part of the main route.'),
        row.start+': '+row.landmarks.join(' to ')+'. '+row.steps.join(' '),row.earliest,row.success,
        row.costs.length?'The listed action takes 1 brass token.':'The scoped action has no resource cost.'];
      const review=[
        (row.optional?'You can skip ':'The main route includes ')+row.title+'.',
        'The station almanac lists '+row.landmarks.join(', ')+' in travel order. '+row.steps.join(' '),
        'Use this access check: '+row.earliest,
        'Look for this result: '+row.success,
        row.costs.length?'Keep 1 brass token available for this step.':'You do not need to spend resources on this step.',
      ];
      return (index?review:info).map((text,field)=>({id:'demo-'+index+'-'+rowIndex+'-'+field,text,kind:field===4?'resource':'navigation',
        locator:{line:2+rowIndex*5+field,section:name,anchor:''}}));
    })}]:[]);
  return {section,installation:identity,documents,scans:documents.map(doc=>({origin:doc.origin,state:'found'})),conflicts:[],
    unknowns:['The sample covers only the named Lantern Post demo chapters.'],exhaustive:false};
}

const reviewerFields=['objective','route','access','completion','resources'];
function guideDraft(request){
  const area=Object.keys(chapters).find(key=>normalize(key)===normalize(request.section));
  const rows=request.game.release===demoIdentity.release?chapters[area]??[]:[];
  return {objectives:rows.map((objective,index)=>({...objective,section:request.section,sequence:index,
    citations:Object.fromEntries(reviewerFields.map((field,number)=>[field,['demo-0-'+index+'-'+number]]))})),
  gaps:rows.length?[]:['This preview only simulates authorship for Lantern Post.']};
}
function guideReview(request){
  return {verdicts:request.objectives.map(({key},index)=>({key,applicability:'verified',reason:'The two demo references agree.',
    editionEvidence:['demo-1-'+index+'-0'],
    fields:reviewerFields.map((field,number)=>({field,verdict:'supported',evidence:['demo-1-'+index+'-'+number]}))})),gaps:[]};
}
function companionDraft(input){
  const records=input.input.flatMap(item=>JSON.parse(item.content).records??[]);
  const turn=records.find(row=>row.key==='turn')?.value;
  const focus=turn?.checkpoint;
  const exact=records.find(row=>row.key==='fact:'+focus+':fact:0')??records.find(row=>row.key.startsWith('fact:session:memory:'));
  const candidate=records.find(row=>row.key==='candidate:'+focus)?.value;
  const actions=/\b(?:next|continue|resume|walk me through)\b/i.test(turn?.message??'')&&candidate?.state==='ELIGIBLE'?[focus]:[];
  return {intent:actions.length?'resume':'reference',
    paragraphs:exact?[{text:exact.value.fact,kind:'factual',evidence:[exact.value.id]}]:
      [{text:'I’m here. Which part would you like to look at first?',kind:'social',evidence:[]}],
    actions,change:{kind:'none',subject:'',value:''},research:''};
}
export function demoProvider(){
  const sessions=new Map();
  function adapter(profileId){
    return {kind:'preview-mock',connected:true,calls:0,async session(){
      return this.connected?{status:'connected',profileId,sharing:true,profileLabel:'Preview account'}:{status:'disconnected'};
    },async signin(){this.connected=true;},async disconnect(){this.connected=false;},
    includedProof:async()=>null,models:async()=>[{slug:'gpt-6.2-sol'}],
    async infer(input){
      this.calls++;
      if(!input.jsonSchema&&asksForPages(input))return {model:'gpt-6.2-sol',effort:input.effort??'high',searchSources:[],text:nothingToAdd};
      if(!input.jsonSchema)return {model:'gpt-6.2-sol',effort:input.effort??'high',searchSources:[],
        text:'**Offline preview reply.** The live companion answers here with web research once ChatGPT is connected.'};
      const request=JSON.parse(input.input[0].content);
      const operations={
        guide_section_draft:()=>guideDraft(request),guide_section_review:()=>guideReview(request),
        complete_chapter_draft:()=>{
          const draft=guideDraft(request);
          return {...draft,reader:{entry:null,discoveries:null,route:draft.objectives.map(row=>({
            heading:row.title,markdown:row.steps.join(' '),sources:row.citations.route,
          }))}};
        },
        grounded_companion_reply:()=>companionDraft(input),
        grounded_companion_review:()=>({paragraphs:(request.paragraphs??request).map((row,index)=>({index,
          judgment:row.kind==='social'?'social':'supported',reason:'Preview review fixture'}))}),
      };
      return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify(operations[input.jsonSchema.name]())};
    }};
  }
  const owner=adapter('preview-owner');
  owner.forProfile=id=>{
    if(!sessions.has(id))sessions.set(id,adapter('preview-'+id));
    return sessions.get(id);
  };
  return owner;
}

export async function demoClient(app,{name=demoName,passphrase=demoPassphrase}={}){
  const origin='http://127.0.0.1:'+app.port;
  const html=await (await fetch(origin+'/companion')).text();
  const token=html.match(/name="guide-token" content="([^"]+)"/)[1];
  let cookie='';
  const api=async(op,fields={},expected=200)=>{
    const response=await fetch(origin+(['guide.attachment.upload','guide.device.save','guide.device.memory','guide.trackerBuild.fullSave'].includes(op)?'/guide-file':'/api'),{method:'POST',headers:{origin,cookie,'content-type':'application/json','x-guide-token':token},
      body:JSON.stringify({op,...fields})});
    cookie=response.headers.get('set-cookie')?.split(';')[0]??cookie;
    let body=await response.json(),status=response.status;
    if(body&&typeof body==='object'&&'heldStatus' in body){status=body.heldStatus;body=body.body;}
    if(status!==expected)throw Error(op+' '+status+' '+JSON.stringify(body));
    return body;
  };
  await api('login',{name,passphrase});
  return api;
}

export const departureSetting='Always include a recommended level before leaving each area.';
export const departureChapters=[
  {area:'North Lookout',id:'lantern.north-exit',title:'Leave North Lookout',start:'North Lookout stairs',via:'Wind marker',exit:'North gate',level:8},
  {area:'Stone Bridge',id:'lantern.bridge-exit',title:'Cross into the next area',start:'Stone Bridge landing',via:'Lantern post',exit:'Valley gate',level:12},
  {area:'Quiet Ford',id:'lantern.ford-exit',title:'Leave Quiet Ford',start:'Ford path',via:'River marker',exit:'South trail',level:null},
];

export async function addDeparturePreview(app,api,{name='Lantern Post · departure demo',enable=false}={}){
  const identity={...demoIdentity,edition:'Departure demonstration'};
  const campaign=await api('guide.create',{identity,name,region:departureChapters[0].area});
  app.db.tx(()=>{
    for(const item of departureChapters){
      const statement=item.level===null?[]:[{topic:'recommended level',
        statement:'Level '+item.level+' is recommended before leaving '+item.area+'.',fixture:true}];
      app.catalogue.install(campaign.game,{id:item.id,title:item.title,region:item.area,category:'transition',
        stage:'main',priority:'mandatory',sequence:0,access:{location:item.start,route:[item.start,item.via,item.exit].join(' > ')},
        steps:['Follow the path past '+item.via.toLowerCase()+' to the '+item.exit.toLowerCase()+'.'],
        guideFacts:['The departure is reached by following the path to the marked gate.'],
        guideAdvice:statement,criteria:[{stage:'completed',goal:'You reached the far side of the area exit.'}]},
      {fixture:true,basis:'Original Lantern Post synthetic readiness examples'});
    }
    app.catalogue.revise(campaign.game);
  });
  if(enable)await api('player.turn',{campaign:campaign.id,message:departureSetting,useModel:false});
  return campaign;
}

export const trackerIdentity={...demoIdentity,title:'Spyro Reignited Trilogy',release:'Made-up save',platform:'PC (Steam)',edition:'Tracker example',patch:'any'};

// The one real tracker in this copy, on a save nobody ever played. The app reads it the way it read real ones.
async function addTrackerExample(directory){
  const {playOn}=await import('../trackers/spyro/made-up-save.mjs');
  const saves=join(directory,'made-up saves'), home=join(directory,'trackers','spyro-reignited-trilogy');
  await playOn(saves);
  await mkdir(home,{recursive:true});
  await copyFile(new URL('../trackers/spyro/reader.js',import.meta.url),join(home,'reader.js'));
  await writeFile(join(home,'tracker.json'),JSON.stringify({title:trackerIdentity.title,save:{folder:saves,files:['FalconSave*.sav']}}));
}

export async function openPreview(options={}){
  const {includeCustomizations=false,includeCheckpoints=false,includeTracker=false,includeVersions=false,...given}=options;
  const directory=resolve(given.directory??fileURLToPath(new URL('../data/demo',import.meta.url)));
  const serverOptions={...given,directory,...(includeTracker?{trackers:true,trackerBuild:false}:{})};
  if(includeTracker)await addTrackerExample(directory);
  const app=await startApp({port:18768,
    preview:true,provider:demoProvider(),guideDiscovery:demoDiscovery,...serverOptions});
  try{
    const player=app.db.get('SELECT id FROM profiles WHERE name=?',demoName)??app.db.register(demoName,demoPassphrase);
    const gate=app.queue.gate.forPlayer(player.id);
    const approval=await gate.approvalDetails();
    if(approval)await gate.approve(approval,new AbortController().signal);
    const api=await demoClient(app);
    let campaign=app.db.get('SELECT id FROM campaigns WHERE profile=? AND name=?',player.id,'Lantern Post');
    if(!campaign){
      campaign=await api('guide.create',{identity:demoIdentity,name:'Lantern Post',region:'Depot Dispatch'});
      for(const section of ['Depot Dispatch','Beacon Terrace'])await api('player.generate',{campaign:campaign.id,section,useModel:true});
      await api('observation',{campaign:campaign.id,key:'preview-token-stock',kind:'inventory',
        subject:'brass token',state:'KNOWN',value:1});
    }
    if(includeCustomizations&&!app.db.get('SELECT 1 FROM campaigns WHERE profile=? AND name=?',player.id,'Lantern Post · departure demo'))
      await addDeparturePreview(app,api,{enable:true});
    if(includeCheckpoints&&!app.db.get('SELECT 1 FROM campaigns WHERE profile=? AND name=?',player.id,demoCheckpointTitle))
      await addCheckpointPreview(app,api,demoIdentity);
    if(includeTracker&&!includeVersions&&!app.db.get('SELECT 1 FROM campaigns WHERE profile=? AND name=?',player.id,trackerIdentity.title))
      await api('guide.create',{identity:trackerIdentity,name:trackerIdentity.title,region:'Artisans'});
    if(includeVersions&&!app.db.get('SELECT 1 FROM campaigns WHERE profile=? AND name=?',player.id,versions.book.name))
      await addVersions(app,api,{directory,identity:{...trackerIdentity,release:'Sample pages',edition:'Guide example'},trackedIdentity:trackerIdentity});
    return {...app,previewCampaign:campaign.id,previewPlayer:player.id};
  }catch(error){await app.close();throw error;}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  keepWhatItSaid('Open the demo');
  const directory=process.env.GGC_PREVIEW_DIRECTORY, port=Number(process.env.GGC_PREVIEW_PORT??18768);
  await openOrStart(port,async()=>{
    await openPreview({port,writtenAhead:true,
      includeCustomizations:process.env.GGC_PREVIEW_CUSTOMIZATIONS==='1',includeCheckpoints:process.env.GGC_PREVIEW_CHECKPOINTS!=='0',
      includeTracker:process.env.GGC_PREVIEW_TRACKER!=='0',includeVersions:process.env.GGC_PREVIEW_VERSIONS!=='0',
      ...(directory?{directory}:{})});
    console.log('The demo is at http://127.0.0.1:'+port+'/companion');
  });
}
