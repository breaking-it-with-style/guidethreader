import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TRACKER_LAYOUT } from '../app/tracker-layout.mjs';
import { TRACKER_FILE, trackerHost } from '../app/tracker-host.mjs';
import { runReader } from '../app/tracker-runner.mjs';

const ALDER = 'a41e0d9a7c2f5e83', BRIM = '7f3a9c21d0e84b6f';
const scramble = (leaf, found) => {
  const plain = Buffer.concat([Buffer.from('LMNS'), Buffer.from([found])]);
  return Buffer.from(plain.map((byte, index) => byte ^ leaf.charCodeAt(index % leaf.length)));
};
const reader = extra => `
function read(files, tools) {
  const leaf = tools.sourceFolderLeaf;
  if (typeof leaf !== 'string') throw 'This save needs the name of its account folder.';
  const data = files['progress.sav'], plain = [];
  for (let index = 0; index < data.length; index++) plain.push(data[index] ^ leaf.charCodeAt(index % leaf.length));
  if (String.fromCharCode(plain[0], plain[1], plain[2], plain[3]) !== 'LMNS') throw 'The save did not unscramble with folder ' + leaf + '.';
  const found = plain[4];
  const items = ['Moss Lantern', 'Reed Flute', 'Tin Compass'].map((name, index) => ({ key: 'charm-' + index, name, done: index < found }));
  return { layout: '${TRACKER_LAYOUT}', game: { title: 'Lumen Shoals' }, save: { slot: 'Main' },
    lists: [{ key: 'charms', title: 'Charms', shape: 'find', items }],
    totals: [{ key: 'charms', title: 'Charms', area: 'Shoals', done: found, total: 3 }], state: { ${extra ?? ''} } };
}`;

async function setup(t, { optIn = true, source = reader(), mirrored } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'ggc-leaf-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const saves = join(root, 'Lumen Shoals', 'Saves');
  for (const [leaf, found] of [[ALDER, 1], [BRIM, 3]]) {
    await mkdir(join(saves, leaf), { recursive: true });
    await writeFile(join(saves, leaf, 'progress.sav'), scramble(leaf, found));
  }
  const trackers = join(root, 'trackers'), home = join(trackers, 'lumen-shoals');
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Lumen Shoals',
    save: { folders: [join(saves, '*')], files: ['progress.sav'], ...(optIn ? { sourceFolderLeaf: true } : {}) } }));
  await writeFile(join(home, 'reader.js'), source);
  const host = trackerHost({ folder: trackers, interval: 3_600_000, ...(mirrored ? { mirrored: true } : {}) });
  const touch = async (leaf, seconds) => utimes(join(saves, leaf, 'progress.sav'), seconds, seconds);
  const read = async () => { await host.scan(); return host.scan(); };
  const written = () => readFile(join(home, TRACKER_FILE), 'utf8').catch(() => '');
  const index = async () => JSON.parse(await readFile(join(trackers, 'Index.json'), 'utf8'))['lumen-shoals'];
  return { touch, read, written, index, trackers };
}

test('a tracker that asks for it reads each save with the name of the account folder that holds it, and never shows it', async t => {
  const { touch, read, written, index } = await setup(t);
  await touch(ALDER, 2_000_000_000); await touch(BRIM, 1_900_000_000);
  assert.deepEqual(await read(), [{ id: 'lumen-shoals', ok: true }]);
  let tracker = JSON.parse(await written());
  assert.equal(tracker.totals[0].done, 1, 'the newest save, in the first account folder, read with that folder\'s name');
  await touch(BRIM, 2_100_000_000);
  assert.deepEqual(await read(), [{ id: 'lumen-shoals', ok: true }]);
  tracker = JSON.parse(await written());
  assert.equal(tracker.totals[0].done, 3);
  const shown = await written() + JSON.stringify(await index());
  for (const leaf of [ALDER, BRIM]) assert.ok(!shown.includes(leaf), 'the folder name stays out of what the tracker shows');
});

test('a reader that puts the folder name in its answer or its error is stopped, and the name is not shown', async t => {
  const echo = await setup(t, { source: reader('account: tools.sourceFolderLeaf') });
  const [result] = await echo.read();
  assert.equal(result.ok, false);
  assert.match(result.error, /save folder's name/u);
  assert.equal(await echo.written(), '', 'nothing was written');
  const failing = await setup(t);
  const other = join(failing.trackers, '..', 'Lumen Shoals', 'Saves', ALDER, 'progress.sav');
  await writeFile(other, Buffer.from('not a save at all'));
  await failing.touch(ALDER, 2_200_000_000);
  const [failed] = await failing.read();
  assert.equal(failed.ok, false);
  assert.match(failed.error, /did not unscramble with folder \[save folder\]/u);
  const detail = (await failing.index()).detail;
  assert.ok(!detail.includes(ALDER) && !failed.error.includes(ALDER));
});

test('readers that do not ask for the folder name are unchanged, and copied saves give no folder name', async t => {
  const probe = `function read(files, tools) { return { layout: '${TRACKER_LAYOUT}', game: { title: 'Probe' },
    lists: [], totals: [], state: { asked: 'sourceFolderLeaf' in tools } }; }`;
  const plain = await setup(t, { optIn: false, source: probe });
  assert.equal((await plain.read())[0].ok, true);
  assert.equal(JSON.parse(await plain.written()).state.asked, false);
  const copied = await setup(t, { mirrored: true });
  const [result] = await copied.read();
  assert.equal(result.ok, false);
  assert.match(result.error, /needs the name of its account folder/u);
  const direct = await runReader({ source: reader(), files: [{ name: 'progress.sav', bytes: scramble(BRIM, 2) }], folderLeaf: BRIM });
  assert.equal(direct.data.totals[0].done, 2);
  const wrong = await runReader({ source: reader(), files: [{ name: 'progress.sav', bytes: scramble(BRIM, 2) }], folderLeaf: ALDER });
  assert.equal(wrong.ok, false);
  assert.equal((await runReader({ source: reader(), files: [], folderLeaf: 'C:\\Saves\\' + BRIM })).ok, false);
});
