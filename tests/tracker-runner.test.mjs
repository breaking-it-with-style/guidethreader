import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readerProblem, runReader } from '../app/tracker-runner.mjs';
import { trackerHost } from '../app/tracker-host.mjs';
import { TRACKER_LAYOUT } from '../app/tracker-layout.mjs';

const relics = [['Sunstone Idol', 1], ['Tidecaller Shell', 0], ['Ashen Crown', 1]];
const saveBytes = () => {
  const parts = [Buffer.from('EMBR'), Buffer.from([relics.length])];
  for (const [name, found] of relics) parts.push(Buffer.from([found, name.length]), Buffer.from(name));
  return gzipSync(Buffer.concat(parts));
};
const goodReader = `
function read(files, tools) {
  const bytes = tools.gunzip(files['slot1.sav']);
  if (tools.text(bytes.subarray(0, 4)) !== 'EMBR') throw 'Not an Emberfall save';
  const items = [];
  let at = 5;
  for (let index = 0; index < bytes[4]; index++) {
    const found = bytes[at] === 1, length = bytes[at + 1];
    const name = tools.text(bytes.subarray(at + 2, at + 2 + length));
    items.push({ key: 'relic-' + index, name, number: index + 1, area: null, detail: null, done: found });
    at += 2 + length;
  }
  return { layout: '${TRACKER_LAYOUT}', game: { title: 'Emberfall Chronicles' }, save: { slot: 'slot1.sav', capturedAt: null },
    lists: [{ key: 'relics', title: 'Relics', shape: 'find', items }],
    totals: [{ key: 'relics', title: 'Relics', area: null, done: items.filter(item => item.done).length, total: items.length }],
    state: { checksum: tools.hash('sha256', files['slot1.sav']).slice(0, 12) } };
}`;

test('a reader decodes a save in the locked-down process and its answer is checked against the shared layout', async () => {
  const result = await runReader({ source: goodReader, files: [{ name: 'slot1.sav', bytes: saveBytes() }] });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.layout.lists[0].items.map(item => [item.name, item.done]), [['Sunstone Idol', true], ['Tidecaller Shell', false], ['Ashen Crown', true]]);
  assert.deepEqual(result.layout.totals, [{ key: 'relics', title: 'Relics', area: null, done: 2, total: 3 }]);
  assert.equal(result.layout.state.checksum.length, 12);
});

test('a reader cannot reach the network, files, the process or new code, even by building names from pieces', async () => {
  const probe = `
function read(files, tools) {
  // Names built from pieces, so the context itself is what is tested, not the word check.
  const scope = (function () { return this; })();
  const look = name => typeof scope[name];
  const seen = { network: look('fet' + 'ch'), host: look('proc' + 'ess'), modules: look('requi' + 're'), timers: look('setTimeout') };
  const attempt = name => { try { return String(tools.hash['constr' + 'uctor'](name)()); } catch (error) { return 'blocked'; } };
  seen.builtFunction = attempt('return 1');
  seen.reachHost = attempt('return typeof fetch');
  try { tools.decrypt({ algorithm: 'des', key: [], data: [] }); } catch (message) { seen.helperError = typeof message; }
  return { layout: '${TRACKER_LAYOUT}', game: { title: 'Probe' }, lists: [], totals: [], state: seen };
}`;
  const result = await runReader({ source: probe, files: [] });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.layout.state, { network: 'undefined', host: 'undefined', modules: 'undefined', timers: 'undefined',
    builtFunction: 'blocked', reachHost: 'blocked', helperError: 'string' });
});

test('readers using forbidden words, never answering, or answering in another shape are refused', async () => {
  assert.match(readerProblem('function read(){ return globalThis }'), /globalThis/u);
  assert.match(readerProblem('const read = () => 1'), /must define/u);
  const loop = await runReader({ source: 'function read(){ for(;;){} }', files: [], timeoutMs: 2000 });
  assert.equal(loop.ok, false);
  const shape = await runReader({ source: 'function read(){ return { lists: [] } }', files: [] });
  assert.deepEqual(shape, { ok: false, error: 'The reader did not return the shared tracker layout (it needs layout "game-guide-tracker/1" and game.title).' });
  const thrown = await runReader({ source: 'function read(){ throw "Unknown save version 9" }', files: [] });
  assert.deepEqual(thrown, { ok: false, error: 'Unknown save version 9' });
});

const hasKraken = existsSync(new URL('../.dependencies/trackers/ooz-2.0.0.wasm', import.meta.url));
test('the host passes its configured codec to the runner and rescans when that setting changes', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ggc-codec-host-'));
  const saves = join(folder, 'saves');
  const trackers = join(folder, 'trackers');
  const tracker = join(trackers, 'emberfall');
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(saves);
  await mkdir(tracker, { recursive: true });
  await writeFile(join(saves, 'slot1.sav'), saveBytes());
  await writeFile(join(tracker, 'reader.js'), goodReader);
  const manifest = codecs => writeFile(join(tracker, 'tracker.json'), JSON.stringify({
    title: 'Emberfall Chronicles', save: { folders: [saves], files: ['slot1.sav'], codecs },
  }));
  const calls = [];
  const host = trackerHost({ folder: trackers, run: args => {
    calls.push(args.kraken === true);
    return runReader({ source: args.source, files: args.files });
  } });
  await manifest([]);
  assert.deepEqual(await host.scan(), []);
  assert.deepEqual(await host.scan(), [{ id: 'emberfall', ok: true }]);
  await manifest(['kraken']);
  assert.deepEqual(await host.scan(), []);
  assert.deepEqual(await host.scan(), [{ id: 'emberfall', ok: true }]);
  assert.deepEqual(calls, [false, true]);
  const index = JSON.parse(await readFile(join(trackers, 'Index.json'), 'utf8'));
  assert.equal(index.emberfall.status, 'ready');
});

test('trackers can opt in to Kraken without gaining code execution or unbounded allocation', { skip: !hasKraken }, async () => {
  const source = size => "function read(files, tools) { const bytes = tools.kraken(files['slot.sav'], " + size +
    "); return {layout: 'game-guide-tracker/1', game: {title: 'Emberfall'}, state: {text: tools.text(bytes)}}; }";
  const files = [{name: 'slot.sav', bytes: Buffer.concat([Buffer.from([0xcc, 0x06]), Buffer.from('EMBR')])}];
  const result = await runReader({source:source(4),files,kraken:true});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(result.layout.state,{text:'EMBR'});
  assert.deepEqual(result.dropped,[]);
  assert.equal((await runReader({source:source(4),files})).ok,false);
  assert.match((await runReader({source:source(262145),files,kraken:true})).error,/invalid Kraken block size/i);
  assert.equal((await runReader({source:source(4),files:[{name:'slot.sav',bytes:Buffer.from([0x8c,0x06])}],kraken:true})).ok,false);
});
