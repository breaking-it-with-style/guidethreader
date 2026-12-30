// Notes which AI checked a part, or whether it was only a pretend one.
import { decode, json } from '../base/contracts.mjs';

export function classifyGuideReview(evidence){
  if(evidence.length===2&&evidence.every(tag=>tag==='official-provider'))
    return {kind:'official-model-review',evidenceClass:'official-model-review'};
  if(evidence.includes('mock-provider'))
    return {kind:'editorial-mock-review',evidenceClass:'editorial-mock-review'};
  return {kind:'unverified-model-review',evidenceClass:'unverified-model-review'};
}

function legacyReview(record){
  if(record.fixture||/(?:mock|fixture)/i.test(record.transport??'')||
    typeof record.source?.url==='string'&&/^https:\/\/[^/]*\.invalid(?:\/|$)/u.test(record.source.url))
    return classifyGuideReview(['mock-provider']);
  return classifyGuideReview([]);
}

export function migrateGuideReviews(db){
  const key='phase4c.guide-review-evidence-v1';
  if(db.setting(key))return;
  db.tx(()=>{
    const changed=new Set();
    const legacyReviews=db.all("SELECT id,detail FROM reviews WHERE json_extract(detail,'$.kind')='independent-model-review'");
    const classes=new Map();
    for(const row of legacyReviews){
      const record=decode(row.detail), tags=legacyReview(record);
      classes.set(row.id,tags);
      db.run('UPDATE reviews SET detail=? WHERE id=?',json({...record,...tags}),row.id);
    }
    const objectives=db.all("SELECT id,game,provenance FROM objectives WHERE json_extract(provenance,'$.kind')='independent-model-review'");
    for(const row of objectives){
      const record=decode(row.provenance), tags=classes.get(record.review)??legacyReview(record);
      db.run('UPDATE objectives SET provenance=? WHERE game=? AND id=?',json({...record,...tags}),row.game,row.id);
      changed.add(row.game);
    }
    const editions=db.all("SELECT id,game,provenance FROM objectives WHERE json_type(provenance,'$.editionRevision')='integer' AND json_extract(provenance,'$.edition') IS NOT NULL AND json_extract(provenance,'$.evidenceClass') IS NULL");
    for(const row of editions){
      const record=decode(row.provenance);
      db.run('UPDATE objectives SET provenance=? WHERE game=? AND id=?',
        json({...record,evidenceClass:'editorial-public-evidence'}),row.game,row.id);
      changed.add(row.game);
    }
    for(const game of changed)db.run('UPDATE games SET knowledge_revision=knowledge_revision+1 WHERE id=?',game);
    db.set(key,true);
  });
}
