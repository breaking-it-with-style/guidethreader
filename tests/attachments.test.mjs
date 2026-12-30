import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity, fixtureObjective, installFixtureGuide } from '../app/example-guide.mjs';

const first={name:'Import owner fixture',passphrase:'guide-only-test-owner'};
const second={name:'Import other fixture',passphrase:'guide-only-test-second'};
const open=(directory,provider=demoProvider(),options={})=>startApp({directory,provider,port:0,...options});
const create=(api,region)=>api('guide.create',{identity:fixtureIdentity,name:'A fresh adventure',region,character:'Wren'});
const upload=(api,campaign,name,bytes)=>api('guide.attachment.upload',{campaign,name,content:Buffer.from(bytes).toString('base64')});
const processFile=(api,campaign,id,purpose='resume')=>api('guide.attachment.process',{campaign,id,purpose});

test('late Markdown lines remain available and are applied only after confirmation in this adventure',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc20-import-'));
  let app;
  try{
    app=await open(directory);
    const actor=app.db.register(first.name,first.passphrase);
    app.db.register(second.name,second.passphrase,actor.id);
    let api=await demoClient(app,first);
    const {id:campaign}=await create(api,'Lantern Harbor');
    installFixtureGuide(app,campaign);
    assert.equal((await api('campaign.view',{campaign})).campaign.region,'Lantern Harbor');
    assert.equal(app.db.observations(campaign).length,0);
    const previous=app.db.change(actor.id,campaign,{checkpoint:{objective:'fix.room'}});
    const title=fixtureObjective('fix.room').title;
    const file=Buffer.from('# Trip notes\n'+('Previously discussed route planning.\n'.repeat(370))+
      '\nCurrent area: Copper Bay\nStanding instruction: Keep directions landmark-based.\n- [x] '+title+
      '\n- [ ] A custom unresolved collection\n- [?] A blurred checkbox\n');
    const stored=await upload(api,campaign,'Actual return checklist.md',file);
    assert.equal(stored.purpose,null);
    assert.equal((await api('guide.attachment.review',{campaign,id:stored.id},409)).error.code,'attachment_intent');
    assert.equal(app.db.campaign(actor.id,campaign).checkpoint.objective,previous.checkpoint.objective);
    const review=await processFile(api,campaign,stored.id);
    assert.equal(review.units.length,4);
    assert.ok((await api('guide.attachment.unit',{campaign,id:stored.id,unit:3})).text.includes('A blurred checkbox'));
    assert.deepEqual(review.entries.filter(row=>row.type==='check').map(row=>row.state),[true,false,null]);
    const rows=review.entries.filter(row=>row.eligible).map(row=>row.index);
    assert.equal(rows.length,3);
    const other=await demoClient(app,second);
    const {id:otherCampaign}=await create(other,'Ashen Woods');
    assert.equal((await other('guide.attachment.original',{campaign:otherCampaign,id:stored.id},404)).error.code,'attachment_scope');
    const outcome=await api('guide.attachment.apply',{campaign,id:stored.id,rows,expected:review.revision});
    assert.equal(outcome.observations,1);
    assert.equal(outcome.instructions,1);
    assert.deepEqual(await api('guide.attachment.apply',{campaign,id:stored.id,rows,expected:review.revision}),outcome);
    assert.deepEqual(Buffer.from((await api('guide.attachment.original',{campaign,id:stored.id})).content,'base64'),file);
    assert.equal(app.db.campaign(actor.id,campaign).checkpoint.objective,null);
    assert.equal(app.db.observations(campaign).length,1);
    await app.close();
    app=await open(directory);
    api=await demoClient(app,first);
    await api('campaign.change',{campaign,mode:'audit'});
    const after=await api('guide.attachment.review',{campaign,id:stored.id});
    assert.deepEqual(after.applied,outcome);
    assert.equal((await api('campaign.view',{campaign})).campaign.region,'Copper Bay');
    assert.equal((await api('guide.instructions',{campaign})).active[0].instruction,'Keep directions landmark-based.');
    const {id:endgame}=await create(api,'Ember Citadel');
    await api('campaign.change',{campaign:endgame,mode:'audit'});
    assert.deepEqual(app.db.observations(endgame),[]);
    assert.equal((await api('campaign.view',{campaign:endgame})).campaign.region,'Ember Citadel');
    assert.equal((await api('guide.attachment.list',{campaign:endgame})).files.length,0);
  }finally{await app?.close();await rm(directory,{recursive:true,force:true});}
});

test('attachment excerpts require file attribution and do not authorize state changes',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc20-file-chat-'));
  const provider=demoProvider();
  const app=await open(directory,provider);
  try{
    const {id:profile}=app.db.register(first.name,first.passphrase);
    const api=await demoClient(app,first);
    const account=provider;
    let authorCalls=0;
    account.infer=async request=>{
      if(request.jsonSchema.name==='grounded_companion_review')return {model:'gpt-6.2-sol',effort:'high',
        text:JSON.stringify({paragraphs:[{index:0,judgment:'supported',reason:'The file explicitly says this.'}]})};
      authorCalls++;
      const records=request.input.flatMap(input=>JSON.parse(input.content).records??[]);
      assert.ok(records.some(item=>item.value?.fact?.includes('unique purple marker')&&item.value.attachment));
      return {model:'gpt-6.2-sol',effort:'high',text:JSON.stringify({intent:'reference',actions:[],research:'',
        change:{kind:'none',subject:'',value:''},
        paragraphs:[{kind:'attachment',text:'The attachment mentions a unique purple marker.',evidence:['attachment:0']}]})};
    };
    const {id:campaign}=await create(api,'Ashen Woods');
    const file=await upload(api,campaign,'Field notes.txt','A unique purple marker is recorded in these notes.');
    await processFile(api,campaign,file.id,'reference');
    const input={campaign,message:'What does the file say about the purple marker?',useModel:true,attachment:file.id};
    const offered=await api('player.turn',input);
    assert.ok(offered.approval);
    const reply=await api('player.approve',{id:offered.approval.id,approve:true,cap:90,creditsDisabled:true});
    assert.equal(authorCalls,1);
    assert.equal(reply.communication[0].kind,'attachment');
    assert.equal(reply.attachment.total,1);
    assert.equal(app.db.observations(campaign).length,0);
    const image=await upload(api,campaign,'Equipment.png',Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'));
    const processed=await processFile(api,campaign,image.id,'build');
    assert.equal(processed.units.length,0);
    assert.match(processed.limits[0],/request visual review/);
    const unable=await api('player.turn',{...input,message:'Help with my build',attachment:image.id});
    assert.match(unable.text,/can’t read its visual details/);
    assert.equal(authorCalls,1);
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});

test('PDF, DOCX, XLSX, and CSV keep complete readable units and original bytes',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ggc20-format-'));
  const app=await open(directory);
  try{
    execFileSync('python',['-c',`
import sys, pathlib, zipfile
from pypdf import PdfWriter
d=pathlib.Path(sys.argv[1])
writer=PdfWriter()
for _ in range(3): writer.add_blank_page(width=100,height=100)
writer.write(d/'Checklist.pdf')
with zipfile.ZipFile(d/'Checklist.docx','w') as doc:
    doc.writestr('word/document.xml','<document><body><p><r><t>Opening heading</t></r></p><tbl><tr><tc><p><r><t>Table note</t></r></p></tc></tr></tbl><p><r><t>Final document paragraph</t></r></p></body></document>')
    doc.writestr('word/media/sample.png',b'fixture pixels')
with zipfile.ZipFile(d/'Checklist.xlsx','w') as doc:
    doc.writestr('xl/workbook.xml','<workbook xmlns:r="urn:relationships"><sheets><sheet name="Journal" r:id="rId1"/><sheet name="Late" r:id="rId2"/></sheets></workbook>')
    doc.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>')
    doc.writestr('xl/worksheets/sheet1.xml','<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Planning</t></is></c></row></sheetData></worksheet>')
    doc.writestr('xl/worksheets/sheet2.xml','<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Item</t></is></c><c r="C1" t="inlineStr"><is><t>Checked</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Late objective</t></is></c><c r="C2" t="b"><v>1</v></c></row></sheetData></worksheet>')
(d/'Checklist.csv').write_text('Item,Status\\nLocal task,unknown\\n',encoding='utf8')
`,directory]);
    app.db.register(first.name,first.passphrase);
    const api=await demoClient(app,first);
    const {id:campaign}=await create(api,'Lantern Harbor');
    for(const [type,units] of [['pdf',3],['docx',3],['xlsx',2],['csv',1]]){
      const name='Checklist.'+type, bytes=await readFile(join(directory,name));
      const file=await upload(api,campaign,name,bytes);
      const review=await processFile(api,campaign,file.id);
      assert.equal(review.error,undefined);
      assert.equal(review.units.length,units);
      const end=await api('guide.attachment.unit',{campaign,id:file.id,unit:units-1});
      if(type==='docx'){
        assert.match(end.text,/Final document paragraph/);
        assert.equal(review.visuals.length,1);
      }
      if(type==='xlsx'){
        assert.match(end.text,/Late objective/);
        assert.equal(review.entries[0].state,true);
      }
      if(type==='pdf')assert.equal(review.limits.filter(line=>line.includes('no extractable text')).length,3);
      if(type==='csv')assert.equal(review.entries[0].state,null);
      assert.deepEqual(Buffer.from((await api('guide.attachment.original',{campaign,id:file.id})).content,'base64'),bytes);
    }
  }finally{await app.close();await rm(directory,{recursive:true,force:true});}
});
