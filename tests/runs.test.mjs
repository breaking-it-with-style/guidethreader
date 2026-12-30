import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { gamePresentationKey } from '../app/game-identification.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { playerSections, playerTrackers, refreshTrackerExport, runsOf, saveRead, trackerSource } from '../app/checklists.mjs';
import { remoteDevices } from '../app/remote-devices.mjs';
import { visitorSaves } from '../app/visitor-saves.mjs';
import { folderOnPc, noteRun, replaceRun, runOfSave } from '../app/runs.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE;
const identity = { title: 'Emberfall Chronicles', release: '2030', platform: 'PC', edition: 'Standard', patch: '1', difficulty: 'Normal', dlc: [], mods: [] };

async function house(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-runs-'));
  const app = await startApp({ directory, port: 0, provider: demoProvider() });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const { db } = app;
  const wren = db.register('Wren', 'fixture-passphrase-wren').id, ash = db.register('Ash', 'fixture-passphrase-ash', wren).id;
  const trackers = {};
  for (const player of [wren, ash]) {
    trackers[player] = join(directory, 'trackers', player);
    db.set(playerTrackers(player), trackers[player]);
  }
  const saved = async (player, at, slot, level, pc = 'pc of ' + player) => {
    const folder = join(trackers[player], 'emberfall'), file = join(folder, 'Guide Tracker.json');
    await mkdir(folder, { recursive: true });
    await writeFile(file, JSON.stringify({ layout: 'game-guide-tracker/1', game: { title: 'Emberfall Chronicles' },
      save: { slot, capturedAt: new Date(at).toISOString(), pc }, lists: [{ key: 'quests', title: 'Quests', shape: 'progress', items: [{ key: 'q1', name: 'Harbor gate', number: 1, area: null, detail: null, done: true }] }], totals: [], state: { hero: { level, slot } } }));
    await utimes(file, new Date(at + 5_000), new Date(at + 5_000));
    await writeFile(join(trackers[player], 'Index.json'), JSON.stringify({ emberfall: { title: 'Emberfall Chronicles', guide_tracker: 'emberfall/Guide Tracker.json' } }));
  };
  const read = async (player, run) => { await refreshTrackerExport(db, { game: db.campaign(player, run).game, campaign: run, profile: player }); return playerSections(db, run); };
  const level = async (player, run) => JSON.stringify(await read(player, run))?.match(/"level":(\d+)/u)?.[1] ?? null;
  return { app, db, directory, wren, ash, trackers, saved, level };
}

test('a player has several runs of one game, each with a name of their own', async t => {
  const { app, db, wren, ash } = await house(t);
  const api = await demoClient(app, { name: 'Wren', passphrase: 'fixture-passphrase-wren' });
  const first = await api('guide.create', { name: 'Emberfall Chronicles', region: 'Harbor', identity });
  const offer = await api('guide.run.suggest', { campaign: first.id });
  assert.deepEqual([offer.name, offer.difficulty, offer.current], ['Emberfall Chronicles · Run 2', 'Normal', 'Emberfall Chronicles']);
  const second = await api('guide.run.new', { campaign: first.id, name: 'The hard one', difficulty: 'Brutal' });
  assert.notEqual(second.id, first.id);
  assert.deepEqual([second.name, db.game(second.game).identity.difficulty, second.region], ['The hard one', 'Brutal', 'Start of the game']);
  const third = await api('guide.run.new', { campaign: first.id, name: 'Same again' });
  assert.equal(third.game, first.game);
  assert.deepEqual((await api('library')).campaigns.filter(row => row.name !== 'Emberfall Chronicles').map(row => row.name).sort(), ['Same again', 'The hard one']);
  await assert.rejects(api('guide.run.new', { campaign: first.id, name: ' the HARD one ' }));
  await assert.rejects(api('guide.run.rename', { campaign: third.id, name: 'The hard one' }));
  assert.equal((await api('guide.run.rename', { campaign: third.id, name: 'Everything, no hits' })).name, 'Everything, no hits');
  const other = db.addCampaign(ash, { game: first.game, name: 'Ash plays', region: 'Harbor', character: 'Player', slot: 'Guide notes' });
  await assert.rejects(api('guide.run.new', { campaign: other.id, name: 'Not mine' }));
  await assert.rejects(api('guide.run.rename', { campaign: other.id, name: 'Not mine' }));
  assert.equal(db.campaign(ash, other.id).name, 'Ash plays');
  assert.equal(db.all('SELECT 1 FROM campaigns WHERE profile=?', wren).length, 3);
});

test('a new run takes the saves made with it open, also in a slot both runs use, and the other runs keep theirs', async t => {
  const { db, wren, ash, saved, level } = await house(t);
  const game = db.addGame(identity).id, now = Date.now(), add = name => db.addCampaign(wren, { game, name, region: 'Harbor', character: 'Player', slot: 'Guide notes' }).id;
  const first = add('First');
  await saved(wren, now - 10 * HOUR, 'slot 1', 10);
  assert.equal(await level(wren, first), '10', 'one run reads every save, as before');
  const remake = db.addCampaign(wren, { game: db.addGame({ ...identity, title: 'Emberfall Chronicles Reborn' }).id, name: 'Reborn', region: 'Harbor', character: 'Player', slot: 'Guide notes' });
  assert.deepEqual(runsOf(db, remake.game).map(row => row.name), ['Reborn']);
  assert.deepEqual(runsOf(db, game).map(row => row.name), ['First']);
  const longer = db.addGame({ ...identity, title: 'Emberfall Chronicles + The Tides', difficulty: 'Brutal' }).id;
  for (const id of [game, longer]) db.set(gamePresentationKey(id), { id: '4400' });
  const tides = db.addCampaign(ash, { game: longer, name: 'Ash', region: 'Harbor', character: 'Player', slot: 'Guide notes' });
  assert.deepEqual(runsOf(db, game).map(row => row.name), ['First', 'Ash']);
  const second = add('Second');
  noteRun(db, wren, second, { opened: true, now: now - 9 * HOUR });
  assert.equal(await level(wren, second), null, 'a new run starts without the old run\'s save');
  await saved(wren, now - 8 * HOUR, 'slot 1', 2);
  assert.equal(await level(wren, first), '10');
  assert.equal(await level(wren, second), '2', 'even in the same slot');
  noteRun(db, wren, first, { opened: true, now: now - 7 * HOUR });
  noteRun(db, wren, second, { now: now - 7 * HOUR + MINUTE });
  assert.equal(await level(wren, first), '10', 'looking at it does not give it the other run\'s save');
  await saved(wren, now - 6 * HOUR, 'slot 1', 11);
  assert.equal(await level(wren, second), '2');
  assert.equal(await level(wren, first), '11');
});

test('on a shared PC the save goes to whoever is signed in to that game\'s guide', async t => {
  const { db, wren, ash, saved, level, trackers } = await house(t);
  const game = db.addGame(identity).id, now = Date.now(), add = (who, name) => db.addCampaign(who, { game, name, region: 'Harbor', character: 'Player', slot: 'Guide notes' }).id;
  const wrens = add(wren, 'Wren'), ashs = add(ash, 'Ash');
  noteRun(db, ash, ashs, { opened: true, now: now - 20 * HOUR });
  await saved(ash, now - 19 * HOUR, 'slot 1', 40);
  assert.equal(await level(ash, ashs), '40');
  assert.equal(await level(wren, wrens), null);
  noteRun(db, wren, wrens, { opened: true, now: now - 5 * HOUR });
  await saved(ash, now - 4 * HOUR, 'slot 2', 3);
  assert.equal(await level(ash, ashs), '40', 'Ash keeps their own');
  assert.equal(await level(wren, wrens), '3');
  assert.ok(trackerSource(db, wrens).path.startsWith(trackers[ash]));
  noteRun(db, ash, ashs, { opened: true, now: now - 3 * HOUR });
  await saved(ash, now - 2 * HOUR, 'slot 1', 41);
  assert.equal(await level(ash, ashs), '41');
  assert.equal(await level(wren, wrens), '3');
  noteRun(db, wren, wrens, { opened: true, now: now - HOUR });
  await saved(wren, now - 50 * MINUTE, 'slot 1', 4);
  await saved(ash, now - 40 * MINUTE, 'slot 1', 42);
  assert.equal(await level(wren, wrens), '4');
  assert.equal(await level(ash, ashs), '42');
});

async function whose(t) {
  const { db, wren, ash } = await house(t);
  const runs = [{ id: 'w1', profile: wren }, { id: 'a1', profile: ash }], T = 100 * HOUR;
  const open = (who, run, at) => noteRun(db, who, run, { opened: true, now: T + at }), heard = (who, run, at) => noteRun(db, who, run, { now: T + at });
  const save = (owner, pc, slot, at) => runOfSave(db, { owner, pc, slot, at: T + at, runs });
  return { db, wren, ash, runs, open, heard, save };
}

test('a favor: someone else\'s slot on their PC stays theirs, whoever plays it and whoever is signed in', async t => {
  const { wren, ash, open, heard, save } = await whose(t);
  assert.equal(save(ash, 'ash pc', 'slot 1', 0), 'a1', 'nobody has a guide open: the PC\'s owner');
  open(wren, 'w1', HOUR);
  assert.equal(save(ash, 'ash pc', 'slot 1', 2 * HOUR), 'a1', 'Wren plays it with their own guide open');
  assert.equal(save(ash, 'ash pc', 'slot 2', 3 * HOUR), 'w1', 'their own save beside it is theirs');
  assert.equal(save(ash, 'ash pc', 'slot 1', 3 * HOUR + MINUTE), 'a1');
  heard(wren, 'w1', 3 * HOUR + 2 * MINUTE);
  assert.equal(save(ash, 'ash pc', 'slot 2', 3 * HOUR), 'w1', 'the answer for a save never changes');
});

test('swapped PCs, the same game at the same time: each slot goes to its own run', async t => {
  const { wren, ash, open, heard, save } = await whose(t);
  save(wren, 'wren pc', 'slot 1', 0); save(ash, 'ash pc', 'slot 1', 0);
  open(wren, 'w1', HOUR); assert.equal(save(ash, 'ash pc', 'slot 2', HOUR + MINUTE), 'w1');
  open(ash, 'a1', 8 * HOUR); assert.equal(save(wren, 'wren pc', 'slot 2', 8 * HOUR + MINUTE), 'a1');
  open(wren, 'w1', 20 * HOUR); open(ash, 'a1', 20 * HOUR + MINUTE);
  for (let minute = 2; minute < 60; minute += 5) {
    heard(wren, 'w1', 20 * HOUR + minute * MINUTE); heard(ash, 'a1', 20 * HOUR + minute * MINUTE);
    assert.equal(save(ash, 'ash pc', 'slot 2', 20 * HOUR + minute * MINUTE), 'w1');
    assert.equal(save(wren, 'wren pc', 'slot 2', 20 * HOUR + minute * MINUTE), 'a1');
  }
});

test('one login on two PCs, the same game and even the same slot at the same time: each PC keeps its own run', async t => {
  for (const trackedBy of ['wren', 'ash']) for (const firstToSave of ['wren pc', 'ash pc']) await t.test(trackedBy + ', ' + firstToSave, async t => {
    const { wren, ash, runs, open, heard, save } = await whose(t);
    if (trackedBy === 'wren') runs.splice(1, 1);
    const at = { 'wren pc': wren, 'ash pc': trackedBy === 'wren' ? wren : ash }, run = { 'wren pc': 'w1', 'ash pc': 'w2' };
    save(wren, 'wren pc', 'autosave', 0);
    runs.push({ id: 'w2', profile: wren });
    open(wren, 'w1', HOUR); open(wren, 'w2', HOUR + MINUTE);
    for (let minute = 2; minute < 90; minute += 3) {
      heard(wren, 'w1', HOUR + minute * MINUTE); heard(wren, 'w2', HOUR + minute * MINUTE);
      for (const pc of firstToSave === 'wren pc' ? ['wren pc', 'ash pc'] : ['ash pc', 'wren pc'])
        assert.equal(save(at[pc], pc, 'autosave', HOUR + minute * MINUTE), run[pc], pc + ' at ' + minute);
    }
    open(wren, 'w1', 30 * HOUR);
    assert.equal(save(at['ash pc'], 'ash pc', 'autosave', 30 * HOUR + MINUTE), 'w2');
    assert.equal(save(wren, 'wren pc', 'autosave', 30 * HOUR + 2 * MINUTE), 'w1');
    open(wren, 'w2', 40 * HOUR);
    assert.equal(save(wren, 'wren pc', 'autosave', 40 * HOUR + MINUTE), 'w1');
  });
});

test('one login on two PCs with one guide open at a time: after both PCs saved once, each keeps its own run', async t => {
  const { wren, runs, open, save } = await whose(t);
  runs.splice(1, 1);
  save(wren, 'wren pc', 'autosave', 0);
  runs.push({ id: 'w2', profile: wren });
  open(wren, 'w2', HOUR);
  assert.equal(save(wren, 'wren pc', 'autosave', HOUR + MINUTE), 'w2', 'a new run and nothing that says it is played on the other PC');
  assert.equal(save(wren, 'ash pc', 'autosave', HOUR + 2 * MINUTE), 'w2');
  for (let hour = 2; hour < 12; hour += 1) {
    if (hour % 3) open(wren, hour % 3 === 1 ? 'w1' : 'w2', hour * HOUR);
    assert.equal(save(wren, 'wren pc', 'autosave', hour * HOUR + MINUTE), 'w1', 'hour ' + hour);
    assert.equal(save(wren, 'ash pc', 'autosave', hour * HOUR + 2 * MINUTE), 'w2', 'hour ' + hour);
  }
});

test('two runs on one PC share its autosave: it follows the run opened last', async t => {
  const { wren, runs, open, heard, save } = await whose(t);
  save(wren, 'wren pc', 'autosave', 0);
  runs.push({ id: 'w2', profile: wren });
  open(wren, 'w2', HOUR); assert.equal(save(wren, 'wren pc', 'autosave', HOUR + MINUTE), 'w2');
  open(wren, 'w1', 2 * HOUR); heard(wren, 'w2', 2 * HOUR + MINUTE);
  assert.equal(save(wren, 'wren pc', 'autosave', 2 * HOUR + 2 * MINUTE), 'w1');
  open(wren, 'w2', 3 * HOUR); assert.equal(save(wren, 'wren pc', 'autosave', 3 * HOUR + MINUTE), 'w2');
});

test('a new slot while both play is nobody\'s for good, and the PC\'s owner gets back what went to a visitor', async t => {
  const { db, wren, ash, open, heard, save } = await whose(t);
  open(wren, 'w1', 0); open(ash, 'a1', MINUTE);
  assert.equal(save(ash, 'ash pc', 'slot 3', 2 * MINUTE), 'a1');
  assert.equal(db.get("SELECT sure FROM guide_run_slots WHERE slot='slot 3'").sure, 0);
  open(wren, 'w1', 9 * HOUR);
  assert.equal(save(ash, 'ash pc', 'slot 3', 9 * HOUR + MINUTE), 'w1');
  open(ash, 'a1', 20 * HOUR);
  assert.equal(save(ash, 'ash pc', 'slot 3', 20 * HOUR + MINUTE), 'a1');
  replaceRun(db, 'a1', 'a2');
  assert.equal(db.get("SELECT campaign FROM guide_run_slots WHERE slot='slot 3' ORDER BY at DESC").campaign, 'a2', 'starting over keeps the slots');
});

test('a run takes its save when the tracker reads it, with no guide asking, before another PC\'s save replaces it', async t => {
  const { db, wren, saved } = await house(t);
  const game = db.addGame(identity).id, now = Date.now(), add = name => db.addCampaign(wren, { game, name, region: 'Harbor', character: 'Player', slot: 'Guide notes' }).id;
  const level = run => JSON.stringify(playerSections(db, run))?.match(/"level":(\d+)/u)?.[1] ?? null;
  const first = add('First');
  const reads = async (at, value, pc) => { await saved(wren, at, 'autosave', value, pc); await saveRead(db, wren, 'emberfall'); };
  await reads(now - 9 * HOUR, 10, 'desk');
  const second = add('Second');
  noteRun(db, wren, second, { opened: true, now: now - 8 * HOUR });
  await reads(now - 7 * HOUR, 1, 'bedroom');
  for (let step = 1; step < 6; step += 1) {
    await reads(now - 7 * HOUR + step * MINUTE, 10 + step, 'desk');
    await reads(now - 7 * HOUR + step * MINUTE + 1_000, 1 + step, 'bedroom');
    assert.deepEqual([level(first), level(second)], [String(10 + step), String(1 + step)]);
  }
});

test('the running game is only followed on the PC the kept save came from', async t => {
  const { db, directory, wren } = await house(t);
  const remote = remoteDevices(db, { directory }), rows = [{ tracker: 'emberfall', folders: ['D:\\S'], saveFiles: ['*.sav'], live: { program: 'ember.exe', values: { gold: {} } } }];
  const send = (device, modified) => remote.receive(wren, { tracker: 'emberfall', signature: device + modified, files: [{ name: 'a.sav', modified, data: 'b2xk' }] }, rows, { device });
  const sees = (device, gold) => remote.observed(wren, { tracker: 'emberfall', observation: { values: { gold } } }, rows, { device }).kept;
  const now = Date.now();
  await send('desk', now - 2 * HOUR);
  assert.deepEqual([remote.savedOn(wren, 'emberfall'), sees('desk', 5), sees('bedroom', 9)], ['desk', true, false]);
  assert.equal(remote.observation(wren, 'emberfall').values.gold, 5);
  await send('bedroom', now - HOUR);
  assert.equal(remote.observation(wren, 'emberfall'), null);
  assert.deepEqual([sees('desk', 5), sees('bedroom', 9), remote.observation(wren, 'emberfall').values.gold], [false, true, 9]);
});

test('a game only the visitor tracks is looked for in the same folder on the other PC', async t => {
  const { db, directory, wren, ash, trackers } = await house(t);
  const pc = name => ({ label: name, apps: [], installs: {}, programs: [], places: { documents: 'D:\\' + name + '\\Documents', steamUserdata: 'C:\\Steam\\userdata',
    steamAccounts: [{ account: '11', id64: name === 'Wren' ? '76561197960265739' : '76561197960265740' }] } });
  assert.equal(folderOnPc('D:\\Wren\\Documents\\Emberfall\\76561197960265739\\Saves', pc('Wren'), pc('Ash')), 'D:\\Ash\\Documents\\Emberfall\\*\\Saves');
  assert.equal(folderOnPc('E:\\Elsewhere\\Saves', pc('Wren'), pc('Ash')), null);
  const remote = remoteDevices(db, { directory });
  remote.store(wren, pc('Wren')); remote.store(ash, pc('Ash'));
  const rows = { [wren]: [{ tracker: 'emberfall', folders: ['D:\\Wren\\Documents\\Emberfall\\Saves'], saveFiles: ['slot*.sav'] }], [ash]: [] };
  const visitors = visitorSaves({ db, remote, builds: async player => rows[player] });
  const game = db.addGame(identity).id, run = db.addCampaign(wren, { game, name: 'Wren', region: 'Harbor', character: 'Player', slot: 'Guide notes' }).id;
  db.set('guide.checklist.source.' + run, { path: join(trackers[wren], 'emberfall', 'Guide Tracker.json') });
  const now = Date.now(), file = (name, modified, text) => ({ name, modified, data: Buffer.from(text).toString('base64') });
  const there = async () => readFile(join(remote.mirror(wren, 'emberfall'), 'slot1.sav'), 'utf8').catch(() => null);
  await remote.receive(wren, { op: 'guide.device.save', tracker: 'emberfall', signature: 'home', files: [file('slot1.sav', now - 5 * HOUR, 'HOME')] }, rows[wren], { device: 'wrens-pc' });
  assert.equal(await there(), 'HOME');
  assert.deepEqual(await visitors.watched(ash, [], 'ashs-pc'), [], 'nobody is visiting');

  noteRun(db, wren, run, { opened: true, now: now - HOUR });
  const [watch] = await visitors.watched(ash, [], 'ashs-pc');
  assert.deepEqual([watch.tracker, watch.folders], ['emberfall@' + wren, ['D:\\Ash\\Documents\\Emberfall\\Saves']]);
  const send = async (signature, modified, text) => (await visitors.find(ash, watch.tracker)).run({ op: 'guide.device.save', tracker: watch.tracker, signature, files: [file('slot1.sav', modified, text)] }, 'ashs-pc');
  await assert.rejects(send('old', now - 2 * HOUR, 'ASH PLAYED'), { status: 409 });
  assert.equal(await there(), 'HOME');
  assert.equal((await visitors.watched(ash, [], 'ashs-pc'))[0].have, 'old');
  await send('visit', now - 10 * MINUTE, 'VISIT');
  assert.equal(await there(), 'VISIT');
  assert.equal(remote.watched(wren, rows[wren], { device: 'wrens-pc' })[0].have, 'home');
  await assert.rejects(remote.receive(wren, { tracker: 'emberfall', signature: 'home', files: [file('slot1.sav', now - 5 * HOUR, 'HOME')] }, rows[wren], { device: 'wrens-pc' }), { status: 409 });
  await remote.receive(wren, { tracker: 'emberfall', signature: 'home 2', files: [file('slot1.sav', now, 'HOME AGAIN')] }, rows[wren], { device: 'wrens-pc' });
  assert.equal(await there(), 'HOME AGAIN');
  assert.equal(await visitors.find(ash, 'their-own-game'), null);
});
