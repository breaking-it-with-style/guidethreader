import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { TRACKER_LAYOUT } from '../app/tracker-layout.mjs';
import { TRACKER_FILE } from '../app/tracker-host.mjs';
import { decodeValue, liveSpec, observe } from '../app/live-observer.mjs';
import { remoteDevices } from '../app/remote-devices.mjs';
import { companionInstructions } from '../app/conversation.mjs';

const slot = cleansed => Buffer.from([...Buffer.from('LUMA'), ...[0, 1, 2, 3].map(index => index < cleansed ? 1 : 0)]);
const reader = claim => `
function read(files, tools) {
  const loaded = tools.live && Number.isInteger(tools.live.values.slot) ? 'slot' + tools.live.values.slot + '.sav' : null;
  const name = loaded && files[loaded] ? loaded : Object.keys(files)[0];
  const bytes = files[name];
  const items = [0, 1, 2, 3].map(index => ({ key: 'shrine-' + index, name: 'Shrine ' + (index + 1), number: index + 1,
    area: 'Glimmer Fen', detail: null, done: bytes[4 + index] === 1 }));
  const done = items.filter(item => item.done).length;
  return { layout: '${TRACKER_LAYOUT}', game: { title: 'x' }, save: { slot: name },
    lists: [{ key: 'shrines', title: 'Shrines', shape: 'find', items }],
    totals: [{ key: 'shrines', title: 'Shrines', area: null, done, total: 4 }],
    state: { shrinesCleansed: done, ...(loaded ? { live: { lanternOil: tools.live.values.oil } } : {}) },
    ${claim} };
}`;
const spec = { program: 'Lumenfall.exe', values: { slot: { path: ['0x2F00', '0x18'], type: 'u8' }, oil: { path: ['0x2F08'], type: 'i32' } } };

test('the guide follows the loaded slot while the game shows it, and the last save once it closes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-live-'));
  let seen = null;
  const provider = demoProvider(), calls = [];
  const wrapped = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort ?? 'high', text: 'Sure.' }; };
  provider.infer = wrapped;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = wrapped; return account; };
  const app = await startApp({ port: 0, directory, provider,
    trackers: { interval: 3_600_000, liveEvery: 0, observe: async () => seen } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });

  const saves = join(directory, 'Saves', 'Lumenfall');
  await mkdir(saves, { recursive: true });
  await writeFile(join(saves, 'slot1.sav'), slot(1));
  await writeFile(join(saves, 'slot2.sav'), slot(3));
  await utimes(join(saves, 'slot1.sav'), new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
  const home = join(directory, 'trackers', 'lumenfall');
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Lumenfall', save: { folder: saves, files: ['*.sav'] }, live: spec }));
  await writeFile(join(home, 'reader.js'), reader('live: loaded ? { slot: loaded } : null'));
  const boastful = join(directory, 'trackers', 'boastful');
  await mkdir(boastful, { recursive: true });
  await writeFile(join(boastful, 'tracker.json'), JSON.stringify({ title: 'Boastful', save: { folder: saves, files: ['*.sav'] }, live: spec }));
  await writeFile(join(boastful, 'reader.js'), reader('live: { slot: "slot9.sav" }'));
  const exported = async id => JSON.parse(await readFile(join(directory, 'trackers', id, TRACKER_FILE), 'utf8'));

  await app.trackers.scan();
  await app.trackers.scan();
  assert.equal((await exported('lumenfall')).save.slot, 'slot2.sav', 'game closed: the newest save');
  assert.equal((await exported('lumenfall')).live, undefined);
  assert.equal((await exported('boastful')).live, undefined, 'no observation, no live claim');

  const owner = { name: 'Live owner', passphrase: 'fixture-passphrase-live' };
  app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Fen run', region: 'Glimmer Fen', character: 'Player',
    identity: { ...fixtureIdentity, title: 'Lumenfall' } });
  const ask = async message => {
    const offered = await api('player.turn', { campaign, message, useModel: true });
    if (offered.approval) await api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true });
    const state = calls.at(-1).input.find(row => row.role === 'developer' && row.content.startsWith('Current adventure state')).content;
    return JSON.parse(state.split('\n\nAdventure journal')[0].replace(/^[^{]*/u, ''));
  };
  const shrines = async () => (await api('checklist.summary', { campaign })).lists.find(list => list.title === 'Shrines').done;
  assert.equal(await shrines(), 3);
  let state = await ask('how many shrines left');
  assert.ok(state.trackerSource?.savedAt, 'the guide is told when the save was written');
  assert.equal(state.trackerSource.live, undefined, 'and that nothing is live');

  seen = { observedAt: new Date().toISOString(), program: 'Lumenfall.exe', values: { slot: 1, oil: 42 } };
  await app.trackers.scan();
  const live = await exported('lumenfall');
  assert.deepEqual([live.save.slot, live.live.slot], ['slot1.sav', 'slot1.sav'], 'read at once, from the loaded slot');
  assert.equal(live.state.live.lanternOil, 42);
  assert.equal((await exported('boastful')).live.slot, 'slot9.sav', 'with an observation the reader names the slot');
  assert.equal(await shrines(), 1, 'the adventure follows the loaded slot');
  state = await ask('ok whats left in the fen');
  assert.equal(state.trackerSource.live.slot, 'slot1.sav');

  seen = null;
  await app.trackers.scan();
  assert.equal((await exported('lumenfall')).live, undefined);
  assert.equal(await shrines(), 3);
  state = await ask('and now');
  assert.equal(state.trackerSource.live, undefined);
  assert.match(companionInstructions, /as of your last save/u);
  assert.match(companionInstructions, /trackerSource/u);
});

test('a player\'s helper reports only for that player\'s own live trackers, and goes stale on its own', () => {
  const kept = new Map();
  const db = { setting: key => kept.get(key), set: (key, value) => kept.set(key, value) };
  let clock = Date.parse('2026-12-05T10:00:00Z');
  const remote = remoteDevices(db, { directory: tmpdir(), now: () => clock });
  const builds = [{ tracker: 'lumenfall', folders: ['C:\\Saves'], saveFiles: ['*.sav'], live: liveSpec(spec) }, { tracker: 'quiet', folders: ['C:\\Q'], saveFiles: ['*.sav'] }];
  remote.observed('bob', { tracker: 'lumenfall', observation: { values: { slot: 2, oil: 'x'.repeat(20_000), extra: 1 }, observedAt: '1999-01-01T00:00:00Z' } }, builds);
  const seen = remote.observation('bob', 'lumenfall');
  assert.deepEqual(seen.values, { slot: 2, oil: null }, 'only the tracker\'s own values, each a plain value');
  assert.equal(seen.observedAt, '2026-12-05T10:00:00.000Z', 'timed by the app, not the player\'s PC');
  assert.equal(remote.observation('someone-else', 'lumenfall'), null, 'never another player\'s');
  assert.throws(() => remote.observed('bob', { tracker: 'quiet', observation: { values: {} } }, builds), /no live tracker/u);
  assert.deepEqual(remote.watched('bob', builds).map(row => Boolean(row.live)), [true, false], 'the helper is told what to look at');
  clock += 91_000;
  assert.equal(remote.observation('bob', 'lumenfall'), null, 'helper or guide gone quiet: no live reading');
  remote.observed('bob', { tracker: 'lumenfall', observation: null }, builds);
  assert.equal(remote.observation('bob', 'lumenfall'), null, 'game closed');
});

test('a live block is checked field by field, and values decode as their type', async () => {
  const clean = liveSpec({ program: 'Game.exe', pointer: 4, values: {
    good: { path: ['0x10', 8], type: 'u16' }, text: { module: 'engine.dll', path: [0], type: 'utf16:4' },
    badType: { path: [0], type: 'pointer' }, badPath: { path: ['10'], type: 'u8' }, badModule: { module: '..\\x.dll', path: [0], type: 'u8' } } });
  assert.deepEqual(Object.keys(clean.values), ['good', 'text']);
  assert.equal(clean.pointer, 4);
  assert.deepEqual(clean.values.good.path, [16, 8]);
  assert.equal(liveSpec({ program: 'C:\\Games\\Game.exe', values: { a: { path: [0], type: 'u8' } } }), null, 'a program name, not a path');
  assert.equal(liveSpec({ program: 'Game.exe', values: {} }), null);
  assert.equal(decodeValue(Buffer.from([0x2a, 0, 0, 0]), 'i32'), 42);
  assert.equal(decodeValue(Buffer.from('Hi\0\0', 'utf16le'), 'utf16:4'), 'Hi');
  assert.equal(decodeValue(Buffer.from([1, 2]), 'bytes:2'), '0102');
  assert.equal(decodeValue(Buffer.from([1]), 'i32'), null, 'a short read is no value');
  const asked = [];
  const memory = { read: async request => { asked.push(request); return { pid: 7, results: [Buffer.from([5, 0]).toString('base64'), null] }; } };
  const seen = await observe(clean, ['D:\\Games\\Game'], { memory, now: () => new Date('2026-12-05T10:00:00Z') });
  assert.deepEqual(seen, { observedAt: '2026-12-05T10:00:00.000Z', program: 'Game.exe', values: { good: 5, text: null } });
  assert.deepEqual(asked[0].folders, ['D:\\Games\\Game']);
  assert.equal(await observe(clean, [], { memory }), null, 'no installed games, nothing is read');
  assert.equal(await observe(clean, ['D:\\Games'], { memory: { read: async () => ({ pid: null, results: [] }) } }), null);
});

test('before the first save the running game is enough for a reader that knows its memory', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-live-'));
  let seen = { observedAt: new Date().toISOString(), program: 'Lumenfall.exe', values: { cleansed: 2 } };
  const app = await startApp({ port: 0, directory, provider: demoProvider(), trackers: { interval: 3_600_000, liveEvery: 0, observe: async () => seen } });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const saves = join(directory, 'Saves', 'Lumenfall');
  const add = async (id, code) => {
    await mkdir(join(directory, 'trackers', id), { recursive: true });
    await writeFile(join(directory, 'trackers', id, 'tracker.json'), JSON.stringify({ title: id, save: { folder: saves, files: ['*.sav'] }, live: spec }));
    await writeFile(join(directory, 'trackers', id, 'reader.js'), code);
  };
  await add('whole', `function read(files, tools) { const file = files['slot1.sav'], done = tools.live ? tools.live.values.cleansed : file[4];
    return { layout: '${TRACKER_LAYOUT}', game: { title: 'x' }, save: { slot: file ? 'Slot 1' : 'Not saved yet' }, live: tools.live ? { slot: 'now' } : null, totals: [], state: { done },
      lists: [{ key: 'shrines', title: 'Shrines', shape: 'find', items: [{ key: 's', name: 'Shrine', number: 1, area: null, detail: null, done: done > 1 }] }] }; }`);
  await add('needs-a-save', reader('live: null'));
  await app.trackers.scan();
  const results = await app.trackers.scan();
  const index = JSON.parse(await readFile(join(directory, 'trackers', 'Index.json'), 'utf8'));
  const whole = JSON.parse(await readFile(join(directory, 'trackers', 'whole', TRACKER_FILE), 'utf8'));
  assert.deepEqual([whole.state.done, whole.save.slot, whole.live.slot], [2, 'Not saved yet', 'now']);
  assert.equal(whole.save.capturedAt, seen.observedAt);
  assert.equal(index.whole.status, 'ready');
  assert.equal(index['needs-a-save'], undefined, 'no error for a reader that waits for the save');
  assert.ok(results.every(row => row.ok));
  seen = null; await app.trackers.scan();
  assert.equal(JSON.parse(await readFile(join(directory, 'trackers', 'whole', TRACKER_FILE), 'utf8')).state.done, 2, 'the last reading stays');
});
