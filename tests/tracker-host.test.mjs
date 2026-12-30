import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity, fixtureObjective, installFixtureGuide } from '../app/example-guide.mjs';
import { TRACKER_LAYOUT, readLayout } from '../app/tracker-layout.mjs';
import { TRACKER_FILE } from '../app/tracker-host.mjs';

const save = found => {
  const relics = [['Sunstone Idol', found >= 1], ['Tidecaller Shell', found >= 3], ['Ashen Crown', found >= 2]];
  const parts = [Buffer.from('EMBR'), Buffer.from([relics.length])];
  for (const [name, done] of relics) parts.push(Buffer.from([done ? 1 : 0, name.length]), Buffer.from(name));
  return gzipSync(Buffer.concat(parts));
};
const reader = `
function read(files, tools) {
  const bytes = tools.gunzip(files['slot1.sav']);
  if (tools.text(bytes.subarray(0, 4)) !== 'EMBR') throw 'This is not an Emberfall save.';
  const items = [];
  for (let index = 0, at = 5; index < bytes[4]; index++) {
    const length = bytes[at + 1];
    items.push({ key: 'relic-' + index, name: tools.text(bytes.subarray(at + 2, at + 2 + length)), number: index + 1,
      area: 'Cinder Vale', detail: null, done: bytes[at] === 1 });
    at += 2 + length;
  }
  const done = items.filter(item => item.done).length;
  return { layout: '${TRACKER_LAYOUT}', game: { title: 'whatever the reader thinks' }, save: { slot: 'Slot 1' },
    lists: [{ key: 'relics', title: 'Relics', shape: 'find', items }],
    totals: [{ key: 'relics', title: 'Relics', area: 'Cinder Vale', done, total: items.length }], state: { relicsFound: done } };
}`;

test('the app runs a tracker on this PC: reads the save when the game writes it, and the guide follows', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-host-'));
  const app = await startApp({ port: 0, directory, provider: demoProvider(), trackers: { interval: 3_600_000 } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const saves = join(directory, 'AppData', 'Emberfall', 'Saved');
  await mkdir(saves, { recursive: true });
  await writeFile(join(saves, 'slot1.sav'), save(1));
  await writeFile(join(saves, 'settings.ini'), 'not part of the save');
  const home = join(directory, 'trackers', 'emberfall');
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Emberfall Chronicles', save: { folder: saves, files: ['*.sav'] } }));
  await writeFile(join(home, 'reader.js'), reader);
  const index = async () => JSON.parse(await readFile(join(directory, 'trackers', 'Index.json'), 'utf8'));

  assert.deepEqual(await app.trackers.scan(), []);
  assert.deepEqual(await app.trackers.scan(), [{ id: 'emberfall', ok: true }]);
  assert.equal((await index()).emberfall.status, 'ready');
  assert.deepEqual((await index()).emberfall.look_alike, []);
  const written = JSON.parse(await readFile(join(home, TRACKER_FILE), 'utf8'));
  assert.equal(written.game.title, 'Emberfall Chronicles', 'the tracker states its own game');

  const owner = { name: 'Host owner', passphrase: 'fixture-passphrase-only' };
  app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Ember run', region: 'Cinder Vale', character: 'Player',
    identity: { ...fixtureIdentity, title: 'Emberfall Chronicles' } });
  const relics = async () => (await api('checklist.summary', { campaign })).lists.find(list => list.title === 'Relics');
  assert.deepEqual([(await relics()).done, (await relics()).total], [1, 3]);

  await writeFile(join(saves, 'slot1.sav'), save(3));
  await app.trackers.scan();
  assert.deepEqual(await app.trackers.scan(), [{ id: 'emberfall', ok: true }]);
  assert.equal((await relics()).done, 3);

  await writeFile(join(saves, 'slot1.sav'), gzipSync(Buffer.from('JUNKJUNK')));
  await app.trackers.scan();
  const failed = await app.trackers.scan();
  assert.equal(failed[0].ok, false);
  assert.equal((await index()).emberfall.status, 'error');
  assert.match((await index()).emberfall.detail, /not an Emberfall save/u);
  assert.equal((await relics()).done, 3);
  assert.deepEqual(await app.trackers.scan(), []);
});

test('a tracker folder with a missing reader, a relative save folder or no matching files is skipped', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-host-'));
  const app = await startApp({ port: 0, directory, provider: demoProvider(), trackers: { interval: 3_600_000 } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const add = async (id, config, withReader = true) => {
    await mkdir(join(directory, 'trackers', id), { recursive: true });
    await writeFile(join(directory, 'trackers', id, 'tracker.json'), JSON.stringify(config));
    if (withReader) await writeFile(join(directory, 'trackers', id, 'reader.js'), reader);
  };
  await mkdir(join(directory, 'saves'), { recursive: true });
  await writeFile(join(directory, 'saves', 'slot1.sav'), save(1));
  await add('no-reader', { title: 'A', save: { folder: join(directory, 'saves'), files: ['*.sav'] } }, false);
  await add('relative', { title: 'B', save: { folder: 'saves', files: ['*.sav'] } });
  await add('no-match', { title: 'C', save: { folder: join(directory, 'saves'), files: ['*.dat'] } });
  await app.trackers.scan();
  assert.deepEqual(await app.trackers.scan(), []);
});

test('things that look the same are numbered and reported, real names are left alone', () => {
  const item = (key, name, area = null, detail = null, number = null) => ({ key, name, area, detail, number, done: key === 'b' });
  const data = { layout: TRACKER_LAYOUT, game: { title: 'Emberfall Chronicles' }, lists: [
    { key: 'beacons', title: 'Beacons', shape: 'find', items: [item('a', 'Ember Beacon'), item('b', 'Ember Beacon'), item('c', 'Ember Beacon', 'Cinder Vale'), item('d', 'Old Mill Beacon', 'Cinder Vale', '40 m east of the Old Mill')] },
    { key: 'notes', title: 'Notes', shape: 'find', items: [item('a', 'Torn Note', 'Ashford', 'In a drawer'), item('b', 'Torn Note', 'Ashford', 'In a drawer'), item('e', 'Ember Beacon'), item('f', 'Torn Note', 'Ashford', 'In a drawer', 3)] }] };
  const { lists, alike } = readLayout(data);
  assert.deepEqual(lists[0].items.map(row => row.detail), ['1 of 2 with this name', '2 of 2 with this name', null, '40 m east of the Old Mill']);
  assert.deepEqual(lists[1].items.map(row => row.detail), ['In a drawer · 1 of 2 with this name', 'In a drawer · 2 of 2 with this name', null, 'In a drawer']);
  assert.deepEqual(alike, [{ list: 'Beacons', name: 'Ember Beacon', count: 2 }, { list: 'Notes', name: 'Torn Note', count: 2 }]);
  assert.deepEqual(lists[0].items.map(row => [row.key, row.done]), [['a', false], ['b', true], ['c', false], ['d', false]]);
  assert.deepEqual(readLayout(structuredClone(data)).lists, lists);
});
