// Puts the made-up game into an empty database.
import { readFileSync } from 'node:fs';
import { stages } from './contracts.mjs';
const {editionData,campaigns}=JSON.parse(readFileSync(new URL('./example-game.json',import.meta.url),'utf8'));

export function seed(db,catalogue) {
  if(db.setting('seed.phase2'))return;
  db.tx(()=>{
    for(const edition of editionData) {
      db.addGame({title:edition.gameName,release:'synthetic fixture',platform:'fixture',edition:edition.edition,patch:edition.version,difficulty:'fixture',dlc:[],mods:[]},edition.edition);
      for(const [sequence,objective] of edition.objectives.entries()) {
        const requirements=objective.requirements.map(p=>({kind:p.kind==='objective'?stages(p.stage):p.kind,key:p.key,value:p.value}));
        const criteria=objective.criteria.map(c=>({...c,stage:stages(c.stage)}));
        catalogue.install(edition.edition,{...objective,region:edition.chapter,requirements,criteria,stage:'main',sequence},{fixture:true,source:'base/example-game.json',edition:edition.version});
      }
      catalogue.revise(edition.edition);
    }
    db.set('seed.phase2',true);
  });
}
export function fixtureCampaign(db,actor,game,name='Practice campaign') {
  const edition=editionData.find(e=>e.edition===game);
  if(!edition)return null;
  const c=db.addCampaign(actor,{game,name,character:'Primary fixture actor',slot:'Practice slot',region:edition.chapter});
  const template=campaigns.find(x=>x.edition===game);
  for(const [item,value] of Object.entries(template.inventory))db.observe(actor,c.id,{kind:'inventory',subject:item,value,state:'KNOWN',key:'seed.inv.'+item});
  for(const [flag,value] of Object.entries(template.flags))db.observe(actor,c.id,{kind:'flag',subject:flag,value,state:'KNOWN',key:'seed.flag.'+flag});
  for(const row of template.deferrals??[])db.run('INSERT INTO deferrals VALUES(?,?,?)',c.id,row.id,JSON.stringify({reason:row.reason,condition:row.earliest}));
  db.observe(actor,c.id,{kind:'tier',subject:'progression',value:0,state:'KNOWN',key:'seed.tier'});
  return db.campaign(actor,c.id);
}
