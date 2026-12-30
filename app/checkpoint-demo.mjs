// The made-up game of the demo and its tasks.
const area='Glassworks · Lower Landing';
const flag=(key,label,value=true)=>({kind:'flag',key,label,value});
const reopened=flag('hall-reopened','Confirmed the Glass Hall reopened after the story scene');
const alley=flag('alley-open','Confirmed the Service Alley route is open');
const workshop=flag('workshop-open','Confirmed the Workshop is open');
const access=(location,through,end,menu)=>({location,route:[location,through,end].join(' > '),...(menu?{menu}:{})});
const paid=(item,amount)=>({item:'workshop:'+item,amount});
export const demoCheckpointTitle='Lantern Post · story checkpoint demo';
export const checkpointArea=area;

export async function addCheckpointPreview(app,api,identity){
  const campaign=await api('guide.create',{identity:{...identity,edition:'Story checkpoint demonstration'},
    name:demoCheckpointTitle,region:area});
  const source={fixture:true,basis:'Original Lantern Post story and progression fixture, with synthetic EXP and source conditions'};
  const route=(row)=>app.catalogue.install(campaign.game,{region:area,stage:'main',priority:'optional',
    criteria:[{stage:'completed',goal:'Confirm the action in your own game state.'}],...row},source);
  app.db.tx(()=>{
    route({id:'glass.lens',title:'Polish a signal lens',category:'preparation',type:'recipe',sequence:0,preparationRole:'workshop',
      access:access('Lower Landing','green lamps','Workshop bench','Workshop > Signal lens'),
      availability:{windows:[{when:[workshop],reason:'Open the Workshop before using this recipe.'}]},
      costs:[paid('glass',2)],rewards:[paid('lens',1)],
      steps:['At the Workshop bench, choose Polish signal lens. Confirm the lens in Workshop stock before using it.'],
      criteria:[{stage:'crafted',goal:'Confirm that you crafted the signal lens.'}]});
    route({id:'glass.upgrade',title:'Fit the signal lens',category:'preparation',priority:'mandatory',
      sequence:1,preparationRole:'upgrade',access:access('Workshop bench','marked cabinet','Signal kit rack'),
      requirements:[workshop],costs:[paid('lens',1)],
      steps:['At the signal kit rack, confirm the polished lens in stock, then fit it to the kit.']});
    route({id:'glass.reserve',title:'Make a spare glass guard',category:'preparation',type:'recipe',sequence:2,
      preparationRole:'workshop',access:access('Lower Landing','green lamps','Workshop bench','Workshop > Spare guard'),
      requirements:[workshop],costs:[paid('glass',3)],steps:['Check deposited glass before selecting Spare guard.']});
    route({id:'glass.hall',title:'Glass Hall practice loop',category:'farming',sequence:3,
      availability:{windows:[{when:[reopened],reopens:true,reason:'Practice encounters return after the confirmed Glass Hall reopening.'}],
        encounter:{kind:'repeatable',reset:'Return to the lower landing between runs. Verify the practice encounter before counting EXP.'}},
      access:access('Lower Landing','blue glass seam','Glass Hall practice circuit'),
      farming:{xpPerRun:180,materialOverlap:['tempered glass']},
      steps:['At the lower landing, follow the blue glass seam into the practice circuit and complete an available round.']});
    route({id:'glass.alley',title:'Service Alley practice loop',category:'farming',sequence:3,
      availability:{windows:[{when:[alley],reason:'Open and verify the side access before recommending this loop.'}],
        encounter:{kind:'repeatable',reset:'Return through the side door and check that the alley round is available again.'}},
      farming:{xpPerRun:120,materialOverlap:['resin scrap']},
      access:access('Lower Landing','yellow service door','Service Alley marker'),
      steps:['Take the yellow service door. Follow the painted lane to the marker, then complete the available round.']});
    route({id:'glass.cache',title:'Collect the lower landing cache',category:'collectible',priority:'mandatory',sequence:5,
      access:access('Lower Landing','bench with the blue stripe','alcove under the stair'),
      steps:['Look behind the striped bench, then open the cache inside the stair alcove.'],
      criteria:[{stage:'acquired',goal:'Confirm the cache was actually collected.'}]});
    route({id:'glass.photo',title:'Photograph the painted glass emblem',category:'optional',sequence:6,orderedCriteria:true,
      access:access('Lower Landing','side stairs','east wall emblem'),
      steps:['From the side stairs, frame the painted emblem on the east wall. Return to the Workshop to turn in the accepted photo.'],
      criteria:[{stage:'captured',goal:'Confirm the emblem photo was accepted.'},
        {stage:'turned_in',goal:'Confirm the photo was turned in at the Workshop.'},
        {stage:'claimed',goal:'Confirm the photo reward was claimed.'}]});
    route({id:'glass.stop',title:'Stop at the Foundry overlook',category:'checkpoint',priority:'mandatory',sequence:8,
      checkpoint:{kind:'story',readiness:{level:15,xp:1300}},experienceCurve:[{level:16,cumulative:1650}],
      access:access('Lower Landing','brass railing','Foundry overlook'),
      steps:['Follow the brass railing to the overlook. Pause before entering the Foundry gate.'],
      criteria:[{stage:'completed',goal:'Confirm you reached the overlooking platform before the gate.'}]});
    route({id:'glass.upper',title:'Inspect the upper catwalk cache',category:'collectible',sequence:12,
      availability:{windows:[{when:[reopened],reason:'The upper catwalk route opens at the documented reopening scene.'}]},
      access:access('Glass Hall','east stairs','upper catwalk alcove'),
      steps:['Follow the east stairs to the alcove after the access route has opened.']});
    app.catalogue.revise(campaign.game);
  });
  const current=Date.now()-1000;
  for(const [kind,subject,value] of [
    ['level','primary',14],['xp','primary',1030],['flag',reopened.key,false],['flag',alley.key,true],['flag',workshop.key,true],
    ['encounter','glass.hall','unavailable'],['inventory','workshop:glass',4],['inventory','workshop:lens',0],['inventory','held:glass',5],
  ])await api('observation',{campaign:campaign.id,key:'checkpoint-demo-'+kind+'-'+subject,kind,subject,value,state:'KNOWN',captured:current});
  await api('defer',{campaign:campaign.id,objective:'glass.upper',reason:'After the glass hall reopening scene.',condition:reopened.key});
  await api('guide.checkpoint.settings',{campaign:campaign.id,style:'level',prepareFirst:true});
  await api('campaign.change',{campaign:campaign.id,mode:'interactive'});
  return campaign;
}
