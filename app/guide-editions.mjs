// Ready-made guides that came with the app. There are none in here now.
import { decode, demand, hash } from '../base/contracts.mjs';
import { recordAdventureStart } from './restart-and-delete.mjs';

const editions=[];
const overview=({id,name,displayName,description,coverage,art,identity,region,maps,categoryNames,rehearsal,origin,routeOverview,chapters})=>
  ({id,name,displayName,description,coverage,art,identity,region,maps,categoryNames,rehearsal,origin,routeOverview,chapters});
export const reviewedEdition=identity=>editions.find(edition=>hash(edition.identity)===hash(identity));
export const syntheticIdentity=identity=>identity.release==='synthetic fixture'||
  identity.title==='Lantern Post'&&identity.release==='Preview story'&&identity.platform==='Original demo';

export function publishedEditions(){return editions.map(overview);}

export function editionFor(identity){
  const selected=reviewedEdition(identity);
  return selected?overview(selected):null;
}

export function installReviewedEdition(db,catalogue,game,identity){
  const edition=reviewedEdition(identity);
  if(!edition)return;
  const key='guide.edition.'+game+'.'+edition.id;
  db.tx(()=>{
    const prior=db.setting(key,0);
    if(prior>=edition.revision)return;
    for(const row of edition.objectives)catalogue.install(game,row,{
      basis:'Editor-reviewed public walkthrough and reference evidence',evidenceClass:'editorial-public-evidence',
      edition:edition.id,editionRevision:edition.revision,...edition.provenance,
    });
    catalogue.revise(game);
    db.set(key,edition.revision);
  });
}

export function openReviewedEdition(db,catalogue,profile,id){
  const edition=editions.find(item=>item.id===id);
  demand(edition,'guide_edition','Choose an available reviewed guide.',404);
  const existing=db.all('SELECT id,identity FROM games').find(row=>hash(decode(row.identity))===hash(edition.identity));
  const game=existing??db.addGame(edition.identity);
  installReviewedEdition(db,catalogue,game.id,edition.identity);
  const prior=db.get('SELECT id FROM campaigns WHERE profile=? AND game=? AND name=?',profile,game.id,edition.name);
  if(prior)return db.campaign(profile,prior.id);
  const campaign=db.addCampaign(profile,{name:edition.name,game:game.id,region:edition.region,
    character:edition.character??'Player',slot:edition.rehearsal?'Rehearsal notes':'Guide notes'});
  db.set('phase4c.library-campaign.'+campaign.id,true);
  db.set('phase4c.library-origin.'+campaign.id,edition.rehearsal?'rehearsal-edition':'reviewed-starter');
  recordAdventureStart(db,campaign);
  return campaign;
}
