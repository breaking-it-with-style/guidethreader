import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { decodeTrackerUpload, trackerSampleProjection } from '../app/tracker-samples.mjs';
import { trackerDevelopment } from '../app/tracker-worker.mjs';

test('tracker copies preserve original CSV and opaque bytes and reject altered, ambiguous and foreign names',async()=>{
  const root=await mkdtemp(join(tmpdir(),'ggc25-samples-'));
  const basename='Inventory 1.csv', opaque='Slot Copy.sav';
  const csv=Buffer.from('name,quantity\r\n"Hi-Potion, large",4\r\n','utf8');
  const binary=Buffer.from([0,255,33,13,7]);
  const worker=trackerDevelopment({root,connect:()=>assert.fail('No tracker app-server may start in this test'),
    approveDispatch:()=>false});
  const request={id:randomUUID(),capability:'read-only',scope:{identity:{title:'Fixture'},slot:'Slot A'},
    revision:'scope',kind:'create',reason:'Recognize a copied count'};
  const encode=(name,bytes)=>decodeTrackerUpload({name,base64:bytes.toString('base64')});
  try{
    for(const name of ['../private.json','NUL.txt','run.ps1','name:stream.sav'])
      assert.throws(()=>encode(name,csv),{code:'tracker_samples'});
    assert.throws(()=>decodeTrackerUpload({name:basename,base64:'!!!'}),{code:'tracker_samples'});
    await assert.rejects(worker.prepare(request,[encode(basename,csv),encode(basename.toLowerCase(),csv)]),{code:'tracker_samples'});
    const ready=await worker.prepare(request,[encode(basename,csv),encode(opaque,binary)]);
    assert.deepEqual(ready.manifest.map(row=>[row.format,row.readable]),[['csv',true],['sav',false]]);
    assert.deepEqual(await readFile(join(root,request.id,'samples',basename)),csv);
    assert.deepEqual(await readFile(join(root,request.id,'samples',opaque)),binary);
    assert.deepEqual(trackerSampleProjection(basename,csv).data.rows[1],['Hi-Potion, large','4']);
    assert.deepEqual(trackerSampleProjection('notes.txt',Buffer.from('one\ntwo')).data.lines,['one','two']);
    assert.deepEqual(trackerSampleProjection('status.tsv',Buffer.from('goal\tstate')).data.rows,[['goal','state']]);
    assert.throws(()=>trackerSampleProjection('broken.csv',Buffer.from('bad,"line')),{code:'tracker_samples'});
    await assert.rejects(worker.run(ready.id),{code:'tracker_authorization'});
  }finally{await rm(root,{recursive:true,force:true});}
});

