// Keeps facts together with where they came from.
import { decode, json, uid, hash, normalize, scope, text, demand } from './contracts.mjs';
import { availabilityRules, validateAvailability } from './availability.mjs';

export class Catalogue {
  constructor(db) { this.db=db; }
  install(game, row, provenance={fixture:true}) {
    const id=text(row.id,'Objective ID'), title=text(row.title,'Objective title'), region=text(row.region,'Region');
    const requirements=row.requirements??[], costs=row.costs??[], rewards=row.rewards??[];
    validateAvailability(row.availability);
    demand(Array.isArray(requirements) && requirements.every(r=>typeof r.kind==='string'&&typeof r.key==='string') &&
      [costs,rewards].every(items=>Array.isArray(items)&&items.every(item=>typeof item.item==='string'&&Number.isSafeInteger(item.amount)&&item.amount>=0)),
      'bad_objective','Requirements and resource quantities must use typed records.');
    const args=[game,id,title,region,row.tier??0,row.category??row.type??'activity',row.stage??'main',row.priority??'mandatory',
      row.closeAt??null,row.prepAt??null,row.nextAt??null,json(provenance),json({...row,requirements,costs,rewards})];
    this.db.run('INSERT INTO objectives VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(game,id) DO UPDATE SET title=excluded.title,region=excluded.region,tier=excluded.tier,category=excluded.category,stage=excluded.stage,priority=excluded.priority,close_at=excluded.close_at,prep_at=excluded.prep_at,next_at=excluded.next_at,provenance=excluded.provenance,spec=excluded.spec',...args);
    this.db.run('DELETE FROM dependencies WHERE game=? AND objective=?',game,id);
    this.db.run('DELETE FROM producers WHERE game=? AND objective=?',game,id);
    for (const pre of [...requirements,...availabilityRules(row.availability)])
      this.db.run('INSERT OR IGNORE INTO dependencies VALUES(?,?,?)',game,id,pre.kind+':'+pre.key);
    for (const reward of rewards) this.db.run('INSERT OR IGNORE INTO producers VALUES(?,?,?)',game,reward.item,id);
  }
  revise(game) { this.db.run('UPDATE games SET knowledge_revision=knowledge_revision+1 WHERE id=?',game); }
}
const originHosts = new Set(['raw.githubusercontent.com','www.minecraft.net','education.minecraft.net','developers.openai.com']);
const pools=['initial','independent'];
const kinds=['official','walkthrough','achievement','wiki','database','game-data','gameplay','fixture'];
const fields=['definition','location','threshold','prerequisites','rewards','placement','category','route','criteria','optional','mechanic'];
function comparisonValue(field,value){
  if(!Array.isArray(value)||!['prerequisites','rewards'].includes(field))return value;
  const keyed=value.map(item=>[hash(item),item]).sort((a,b)=>a[0].localeCompare(b[0]));
  return (field==='prerequisites'?keyed.filter((item,index)=>!index||keyed[index-1][0]!==item[0]):keyed).map(([,item])=>item);
}

export class Research {
  constructor(db, catalogue, fetcher=fetch, allowedHosts=originHosts) {
    this.db=db; this.catalogue=catalogue; this.fetcher=fetcher; this.allowedHosts=allowedHosts;
  }
  register(profile,game,input) {
    this.db.profile(profile); const edition=this.db.game(game);
    demand(kinds.includes(input.kind)&&pools.includes(input.pool), 'bad_source','Choose an authorized type and source pool.');
    const permission=text(input.permission,'Access and usage basis',400);
    const location=text(input.locator,'Locator',500);
    const sourceScope=scope(input.applicable);
    demand(hash(edition.identity)===hash(sourceScope), 'source_scope','Source applicability does not match this installation.');
    const id=uid();
    this.db.run('INSERT INTO sources VALUES(?,?,?,?,?,?,?,?,?)',id,game,normalize(text(input.origin,'Independent origin')),input.kind,location,permission,input.pool,json(sourceScope),profile);
    return id;
  }
  source(id) {
    const source=this.db.get('SELECT * FROM sources WHERE id=?',id);
    demand(source,'source_missing','Unknown source.',404);
    return source;
  }
  async retrieve(profile,id,{ signal }={}) {
    const source=this.source(id);
    demand(source.registered_by===profile || this.db.profile(profile).admin,'source_scope','Source retrieval is restricted to its registrant or operator.',403);
    let url;
    try { url=new URL(source.locator); } catch { demand(false,'retrieval_denied','Use a registered permitted HTTPS source.'); }
    demand(url.protocol==='https:'&&url.port===''&&!url.username&&!url.password&&this.allowedHosts.has(url.hostname),'retrieval_denied','Source host is outside the permissioned retrieval list.');
    const response=await this.fetcher(url,{redirect:'error',signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000)});
    demand(response.ok&&response.body,'source_unavailable','Source retrieval failed.',502);
    const chunks=[]; let size=0;
    for await(const chunk of response.body) {
      size+=chunk.length;
      demand(size<=524_288,'source_size','Source exceeds the bounded snapshot size.');
      chunks.push(chunk);
    }
    return this.capture(profile,id,Buffer.concat(chunks).toString('utf8'));
  }
  capture(profile,id,body) {
    const source=this.source(id);
    demand(source.registered_by===profile || this.db.profile(profile).admin,'source_scope','Only the registrant or operator can stage captures.',403);
    demand(typeof body==='string'&&Buffer.byteLength(body)<=524288&&body.length>0,'bad_source_body','Use a nonempty bounded source excerpt.');
    const digest=hash(body);
    let prior=this.db.get('SELECT id,digest FROM captures WHERE source=? AND digest=?',id,digest);
    if(prior)return prior;
    const key=uid(); this.db.run('INSERT INTO captures VALUES(?,?,?,?,?)',key,id,digest,Date.now(),body);
    return {id:key,digest};
  }
  extract(profile,capture,records,{transaction=true}={}) {
    const input=this.db.get('SELECT c.*,s.registered_by,s.game FROM captures c JOIN sources s ON s.id=c.source WHERE c.id=?',capture);
    demand(input&&(input.registered_by===profile || this.db.profile(profile).admin),'capture_scope','Capture unavailable to this profile.',403);
    if(records===undefined) {
      try { records=decode(input.body).claims; } catch { demand(false,'source_format','Supply reviewed structured claims with locators for this source format.'); }
    }
    demand(Array.isArray(records)&&records.length<=2500&&records.length>0,'bad_claims','Supply one or more bounded typed claims.');
    const save=()=>{
      demand(!this.db.get('SELECT id FROM claims WHERE capture=? LIMIT 1',capture),'extraction_exists','A capture has one immutable extraction.',409);
      return records.map(row=>{
        demand(fields.includes(row.field),'claim_field','Unsupported claim field.');
        const label=normalize(text(row.objective,'Canonical identity or alias'));
        const stage=normalize(text(row.stage??'objective','Claim stage'));
        demand(row.value!==undefined && json(row.value).length<=15000,'claim_size','Claim value exceeds its bound.');
        const id=uid();
        this.db.run('INSERT INTO claims VALUES(?,?,?,?,?,?,?)',id,capture,label,row.field,stage,json(row.value),text(row.locator,'Claim locator',650));
        return id;
      });
    };
    return transaction?this.db.tx(save):save();
  }
  alias(reviewer,game,alias,canonical) {
    demand(this.db.profile(reviewer).admin,'reviewer_required','Only an operator can approve explicit aliases.',403);
    const source=normalize(text(alias,'Alias')), target=normalize(text(canonical,'Canonical ID'));
    demand(source!==target&&!this.db.get('SELECT objective FROM aliases WHERE game=? AND alias=?',game,target),
      'alias_cycle','Aliases must point directly to a canonical identity.');
    const existing=this.db.get('SELECT objective FROM aliases WHERE game=? AND alias=?',game,source);
    demand(!existing||existing.objective===target,'alias_conflict','Alias already maps to a different identity.',409);
    this.db.run('INSERT OR IGNORE INTO aliases VALUES(?,?,?,?)',game,source,target,reviewer);
  }
  rows(game,pool=null) {
    const aliases=new Map(this.db.all('SELECT alias,objective FROM aliases WHERE game=?',game).map(x=>[x.alias,x.objective]));
    return this.db.all('SELECT c.*,s.origin,s.kind,s.pool,s.id AS source,s.locator AS source_locator,s.registered_by,p.digest FROM claims c JOIN captures p ON p.id=c.capture JOIN sources s ON s.id=p.source WHERE s.game=? AND (? IS NULL OR s.pool=?) ORDER BY c.rowid',game,pool,pool)
      .map(x=>({...x,canonical:aliases.get(x.objective)??x.objective,value:decode(x.value)}));
  }
  compare(game,{ categories=[] }={}) {
    const records=this.rows(game);
    const installed=this.db.game(game);
    const origins=[...new Set(records.map(x=>x.origin))];
    const index=new Map(), categoriesFound=new Set();
    for(const claim of records) {
      const key=json([claim.canonical,claim.stage,claim.field]);
      if(!index.has(key))index.set(key,[]);
      index.get(key).push(claim);
      if(claim.field==='category')categoriesFound.add(String(claim.value));
    }
    const fieldsReport=[...index.values()].map(group=>{
      const [first]=group;
      const values=new Map(), support=new Set();
      for(const claim of group) {
        const key=hash(comparisonValue(claim.field,claim.value));
        if(!values.has(key))values.set(key,{value:claim.value,claims:[]});
        values.get(key).claims.push(claim.id);
        support.add(claim.origin);
      }
      const status=first.field==='placement'&&values.size>1?'ALTERNATIVE_PLACEMENTS':values.size>1?'CONFLICT':support.size>1?'MULTI_ORIGIN':'SINGLE_ORIGIN';
      return {objective:first.canonical,stage:first.stage,field:first.field,status,values:[...values.values()],origins:[...support],missingFrom:origins.filter(origin=>!support.has(origin))};
    });
    const verified=this.db.all("SELECT id FROM objectives WHERE game=?",game).map(x=>x.id);
    const report={id:uid(),game, origins, fields:fieldsReport, gaps:[...new Set(categories)].filter(category=>!categoriesFound.has(category)),
      unrepresentedCategories:[...categoriesFound].filter(category=>!this.db.get('SELECT 1 FROM objectives WHERE game=? AND category=? LIMIT 1',game,category)),
      candidates:[...new Set(records.map(x=>x.canonical))].filter(id=>!verified.includes(id)),exhaustive:false};
    this.db.run('INSERT INTO coverage VALUES(?,?,?,?,?)',report.id,game,Date.now(),installed.knowledge_revision,json(report));
    return report;
  }
  blind(reviewer,game) {
    this.db.profile(reviewer);
    const rows=this.rows(game,'independent').filter(row=>row.registered_by!==reviewer);
    demand(rows.length,'review_empty','No independently registered evidence is available.');
    const id=uid(); const revision=this.db.game(game).knowledge_revision;
    const hidden=[...new Set([...this.rows(game,'initial').map(row=>row.canonical),...this.db.all('SELECT id FROM objectives WHERE game=?',game).map(row=>row.id)])];
    this.db.run('INSERT INTO discovery(id,game,reviewer,hidden_revision,inputs) VALUES(?,?,?,?,?)',id,game,reviewer,revision,json({claims:rows.map(x=>x.id),hidden}));
    return {id,evidence:rows.map(({id,canonical,field,value,locator,origin})=>({id,canonical,field,value,locator,origin}))};
  }
  seal(reviewer,id,findings) {
    const review=this.db.get('SELECT * FROM discovery WHERE id=? AND reviewer=?',id,reviewer);
    demand(review&&!review.sealed_at,'review_unavailable','Blind review is absent or already sealed.',409);
    demand(Array.isArray(findings)&&findings.length<=200,'invalid_findings','Supply bounded evidence references.');
    const {claims,hidden}=decode(review.inputs);
    const rows=new Map(this.rows(review.game,'independent').map(x=>[x.id,x]));
    const matched=findings.map(key=>{
      const row=rows.get(key);
      demand(row&&claims.includes(key),'review_scope','Finding was outside the reviewed evidence.');
      return {claim:key,objective:row.canonical,novel:!hidden.includes(row.canonical),field:row.field};
    });
    this.db.run('UPDATE discovery SET findings=?,sealed_at=? WHERE id=?',json(matched),Date.now(),id);
    return {id,findings:matched,exhaustive:false};
  }
  promote(reviewer,discoveryId,claimId) {
    const app=this.db.profile(reviewer);
    const review=this.db.get('SELECT * FROM discovery WHERE id=?',discoveryId);
    demand(review?.sealed_at&&review.reviewer!==reviewer&&app.admin,'reviewer_required','Promotion requires a separate authorized reviewer and sealed discovery.',403);
    demand(decode(review.findings).some(x=>x.claim===claimId),'claim_not_reviewed','Claim was not included in the sealed review.');
    const record=this.rows(review.game).find(x=>x.id===claimId);
    demand(record?.field==='definition' && record.value?.id===record.canonical,'definition_required','An applicable definition with a stable identity is required.');
    const report=this.compare(review.game);
    demand(!report.fields.some(x=>x.objective===record.canonical&&x.status==='CONFLICT'),'claim_conflict','Resolve contradictory claims before promotion.');
    return this.db.tx(()=>{
      const id=uid(), detail={claim:claimId,source:record.source,digest:record.digest,discovery:discoveryId};
      this.db.run('INSERT INTO reviews VALUES(?,?,?,?,?,?)',id,review.game,reviewer,'APPROVED',Date.now(),json(detail));
      this.catalogue.install(review.game,record.value,{...detail,review:id}); this.catalogue.revise(review.game);
      return id;
    });
  }
}
