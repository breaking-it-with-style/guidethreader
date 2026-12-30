import assert from 'node:assert/strict';
import test from 'node:test';
import { guidePages } from '../app/guide-pages.mjs';

const section=(id,title,{area=null,chapter='Lantern Harbor'}={})=>({id,title,area,chapter,kind:'interactive-prose'});

test('pages are numbered by part of the game, in the order written, and a return visit is a new part',()=>{
  const {parts,pages}=guidePages([
    section('a','Arrival',{area:'Lantern Harbor'}),
    section('b','Gear check'),
    section('c','The Rope Bridge',{area:'Saltworks'}),
    section('d','Brine vats',{area:'SALTWORKS '}),
    section('e','Back for the bell',{area:'Lantern Harbor'}),
  ]);
  assert.deepEqual(pages.map(row=>row.number),['1.1','1.2','2.1','2.2','3.1']);
  assert.deepEqual(parts.map(row=>[row.number,row.name,row.pages.length]),
    [[1,'Lantern Harbor',2],[2,'Saltworks',2],[3,'Lantern Harbor',1]]);
  assert.deepEqual(pages.map(row=>row.index),[0,1,2,3,4]);
});

test('the page list shows the page number in place of a number the heading starts with',()=>{
  const {pages}=guidePages([section('a','3.1 — Into the forest'),section('b','12: Bell tower'),section('c','2 Rivers Inn'),
    section('d','Before moving — gear'),section('e','4.2')]);
  assert.deepEqual(pages.map(row=>row.label),['Into the forest','Bell tower','2 Rivers Inn','Before moving — gear','4.2']);
  assert.equal(pages[0].title,'3.1 — Into the forest');
});

test('older sections without a named part follow the recorded area, and a guide with none is one part',()=>{
  const {parts,pages}=guidePages([
    section('a','Start',{chapter:'Glass Docks'}),
    section('b','More docks',{chapter:'Glass Docks'}),
    section('c','Into the mine',{chapter:'Ember Mine'}),
    section('d','Mine gear',{chapter:'Ember Mine'}),
  ]);
  assert.deepEqual(parts.map(row=>row.name),['Glass Docks','Ember Mine']);
  assert.deepEqual(pages.map(row=>row.number),['1.1','1.2','2.1','2.2']);
  assert.deepEqual(guidePages([{id:'x',title:'Only',chapter:''}]).pages.map(row=>[row.number,row.area]),[['1.1','Guide']]);
  assert.deepEqual(guidePages([]),{parts:[],pages:[]});
});
