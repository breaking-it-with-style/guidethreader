import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { companionInstructions } from '../app/conversation.mjs';
import { TRACKER_FOLDER, playerTrackers } from '../app/checklists.mjs';
import { TRACKER_LAYOUT } from '../app/tracker-layout.mjs';

const owner = { name: 'Totals owner', passphrase: 'fixture-passphrase-only' };
const identity = { title: 'Lanternfall III', release: '2026', platform: 'PC', edition: 'Standard', patch: '1.0', difficulty: 'Normal', dlc: [], mods: [] };
const exportFile = (pillars = 3, state = {}) => ({
  layout: TRACKER_LAYOUT, game: { title: 'Lanternfall III' }, save: { slot: 'profile1' },
  lists: [{ key: 'treasures', title: 'Treasures', shape: 'find', items: [
    { key: 'AR_1', name: 'Hi-Potion', number: 1, area: 'Frost Hollow', detail: null, done: false } ] }],
  totals: [
    { key: 'secret-reports', title: 'Secret reports', area: null, done: 2, total: 13 },
    { key: 'race-results', title: 'Race results', area: null, done: 1, total: 7 },
    { key: 'ice-pillars', title: 'Ice labyrinth pillars', area: 'Frost Hollow', done: pillars, total: 5 },
    { key: 'treasures', title: 'Treasures', area: 'Frost Hollow', done: 0, total: 1 },
    { key: 'rescues', title: 'Npc rescues', area: 'Copper Bay', done: 4, total: 4 },
  ],
  state: { hero_stat_values: { hp: 75, mp: 62, strength: 19 }, ...state },
});
const research = request => request.jsonSchema?.name === 'checklist_research';
async function setup(t, guides = () => ({}), reply = () => 'Answer.') {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-totals-'));
  const provider = demoProvider(), calls = [];
  const infer = async request => {
    calls.push(request);
    return { model: 'gpt-6.2-sol', effort: request.effort, text: research(request) ? JSON.stringify(guides(JSON.parse(request.input.at(-1).content))) : reply(request) };
  };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const profile = app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Totals run', region: 'Sunken Marsh', identity });
  const ask = async message => {
    const offered = await api('player.turn', { campaign, message, useModel: true });
    return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  };
  const state = () => JSON.parse(calls.filter(request => !research(request)).at(-1).input.at(-2).content
    .split('\n\nAdventure journal')[0].replace(/^[^\n]*\n/u, ''));
  const path = join(directory, 'Latest Save.json');
  await writeFile(path, JSON.stringify(exportFile()));
  return { app, api, ask, calls, campaign, directory, path, profile, state };
}

test('every category the tracker counts reaches the companion, game-wide and for the area the player names', async t => {
  const { api, ask, campaign, path, state } = await setup(t);
  await api('checklist.import', { campaign, path });
  await ask('how many of those ice pillar thingies have i done in frost hollow');
  const totals = state().trackerTotals;
  assert.ok(totals.gameWide.includes('Secret reports 2/13'));
  assert.ok(totals.gameWide.includes('Race results 1/7'));
  assert.deepEqual(totals.byArea['Frost Hollow'], ['Ice labyrinth pillars 3/5', 'Treasures 0/1']);
  assert.equal(totals.byArea['Copper Bay'], undefined, 'only the areas in focus are listed in full');
  assert.deepEqual(totals.otherAreas, ['Copper Bay']);
  await ask('whats my hp at rn');
  assert.deepEqual(state().playerState.always.hero_stat_values, { hp: 75, mp: 62, strength: 19 });
  const { totals: shown } = await api('checklist.summary', { campaign });
  assert.ok(shown.some(row => row.area === 'Frost Hollow' && row.title === 'Ice labyrinth pillars' && row.done === 3 && row.total === 5));
});

test('the app re-reads the tracker file by itself when the tracker updates it', async t => {
  const { api, ask, campaign, path, state } = await setup(t);
  await api('checklist.import', { campaign, path });
  await writeFile(path, JSON.stringify(exportFile(5)));
  const later = new Date(Date.now() + 60_000);
  await utimes(path, later, later);
  await ask('ok what about frost hollow now');
  assert.deepEqual(state().trackerTotals.byArea['Frost Hollow'], ['Ice labyrinth pillars 5/5', 'Treasures 0/1']);
  await rm(path);
  await ask('and frost hollow?');
  assert.deepEqual(state().trackerTotals.byArea['Frost Hollow'], ['Ice labyrinth pillars 5/5', 'Treasures 0/1']);
});

test('the journal seals and achievements in the save reach the companion in the owner\'s wording', async t => {
  const { api, ask, campaign, path, state } = await setup(t);
  const basis = 'Native journal tile rules applied to this campaign snapshot. '.repeat(8);
  await writeFile(path, JSON.stringify(exportFile(3, {
    codex: { pages: [{ name: 'Adversaries', has_seal: false, basis }, { name: 'Treasures', has_seal: false, basis }, { name: 'Recipes', has_seal: true, basis }] },
    achievements: [...Array.from({ length: 40 }, (_, n) => ({ name: 'Feat ' + n, description: basis, unlocked: true })),
      { name: 'Leveled Out', description: basis, unlocked: false }],
  })));
  await api('checklist.import', { campaign, path });
  for (const message of ['which journal pages am i still missing the seal on', 'which trophies have i not got yet', 'yes and whats the answer']) {
    await ask(message);
    const player = JSON.stringify(state().playerState);
    assert.ok(player.includes('has_seal 1/3 (not yet: Adversaries, Treasures)'), message);
    assert.ok(player.includes('unlocked 40/41 (not yet: Leveled Out)'), message);
  }
});
test('an import with no path reads the owner\'s last tracker file', async t => {
  const { api, campaign, path } = await setup(t);
  await api('checklist.import', { campaign, path });
  const { id: second } = await api('guide.create', { name: 'Second run', region: 'Sunken Marsh', identity });
  assert.equal((await api('checklist.summary', { campaign: second })).source, null);
  const read = await api('checklist.import', { campaign: second, path: '' });
  assert.ok(read.lists.length > 0);
  assert.equal((await api('checklist.summary', { campaign: second })).source.path, path);
});

async function publishTracker(directory, games) {
  const root = join(directory, 'tracker-output'), index = {};
  for (const [key, data] of Object.entries(games)) {
    await mkdir(join(root, key), { recursive: true });
    await writeFile(join(root, key, 'Latest Save.json'), JSON.stringify(data));
    index[key] = { status: 'ready', report: key + '/Latest Save.json' };
  }
  await writeFile(join(root, 'Index.json'), JSON.stringify(index));
  return root;
}

test('the owner\'s adventure picks up its own game\'s tracker file by itself, with nothing typed or clicked', async t => {
  const { api, app, ask, campaign, directory, state } = await setup(t);
  const root = await publishTracker(directory, { 'other-game': { hello: 'world' }, series3: exportFile() });
  app.db.set(TRACKER_FOLDER, root);
  await ask('how many marks am i missin');
  assert.ok(state().trackerTotals.gameWide.includes('Secret reports 2/13'));
  assert.equal((await api('checklist.summary', { campaign })).source.path, join(root, 'series3', 'Latest Save.json'));
  const named = async title => (await api('guide.create', { name: title, region: 'Sunken Marsh',
    identity: { ...identity, title } })).id;
  const typed = await named('LANTERNFALL 3 + tide expansion');
  assert.ok((await api('checklist.summary', { campaign: typed })).source?.path);
  for (const title of ['Lantern Post', identity.title + ' 2']) {
    const other = await named(title);
    assert.equal((await api('checklist.summary', { campaign: other })).source, null, title);
  }
});

test('on a server with no games of its own, the owner\'s adventure reads the trackers his game helper feeds', async t => {
  const { api, app, ask, campaign, directory, profile, state } = await setup(t);
  const root = await publishTracker(directory, { series3: exportFile() });
  app.db.set(playerTrackers(profile.id), root);
  await ask('hey how many race things i done');
  assert.ok(state().trackerTotals.gameWide.includes('Race results 1/7'));
  assert.equal((await api('checklist.summary', { campaign })).source.path, join(root, 'series3', 'Latest Save.json'));
  app.db.register('Second player', 'fixture-passphrase-two', profile.id);
  const theirs = await demoClient(app, { name: 'Second player', passphrase: 'fixture-passphrase-two' });
  const { id } = await theirs('guide.create', { name: 'Their run', region: 'Sunken Marsh', identity });
  assert.equal((await theirs('checklist.summary', { campaign: id })).source, null);
});

test('an adventure whose tracker file is gone, because the app moved to another machine, finds the tracker in its new place', async t => {
  const { api, app, ask, campaign, directory, path, profile, state } = await setup(t);
  await api('checklist.import', { campaign, path });
  await rm(path);
  const root = await publishTracker(directory, { series3: exportFile(5) });
  app.db.set(playerTrackers(profile.id), root);
  await ask('did the pillar count go up in frost hollow');
  assert.deepEqual(state().trackerTotals.byArea['Frost Hollow'], ['Ice labyrinth pillars 5/5', 'Treasures 0/1']);
  assert.equal((await api('checklist.summary', { campaign })).source.path, join(root, 'series3', 'Latest Save.json'));
  const { id: other } = await api('guide.create', { name: 'Elsewhere', region: 'Sunken Marsh', identity: { ...identity, title: 'Lantern Post' } });
  const gone = join(directory, 'gone.json');
  await writeFile(gone, JSON.stringify({ ...exportFile(), game: { title: 'Lantern Post' } }));
  await api('checklist.import', { campaign: other, path: gone });
  await rm(gone);
  await askIn(api, other, 'yes and whats the answer');
  assert.equal((await api('checklist.summary', { campaign: other })).source.path, gone, 'the last good reading stays');
});

test('another player\'s adventure never reads the owner\'s tracker files', async t => {
  const { app, directory, profile } = await setup(t);
  app.db.set(TRACKER_FOLDER, await publishTracker(directory, { series3: exportFile() }));
  app.db.register('Second player', 'fixture-passphrase-two', profile.id);
  const theirs = await demoClient(app, { name: 'Second player', passphrase: 'fixture-passphrase-two' });
  const { id } = await theirs('guide.create', { name: 'Their run', region: 'Sunken Marsh', identity });
  assert.equal((await theirs('checklist.summary', { campaign: id })).source, null);
});

const askIn = async (api, campaign, message) => {
  const offered = await api('player.turn', { campaign, message, useModel: true });
  return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
};

const sharedExport = (title, shrinesDone = 1) => ({
  layout: TRACKER_LAYOUT, game: { title }, save: { slot: 'Slot 2', capturedAt: '2026-11-30T20:15:00Z' },
  lists: [{ key: 'shrines', title: 'Wind shrines', shape: 'find', items: [
    { key: 's1', name: 'Reedwater Shrine', number: 1, area: 'Mirelight Marsh', detail: 'Behind the ferry hut', done: shrinesDone >= 1 },
    { key: 's2', name: 'Hollow Bell Shrine', number: 2, area: 'Mirelight Marsh', done: shrinesDone >= 2 },
    { key: 's3', name: 'Glass Pine Shrine', number: 3, area: 'Ashen Ridge', done: false },
    { key: 'bad', name: '', done: 'maybe' },
  ] }],
  totals: [{ key: 'bounties', title: 'Bounties', area: null, done: 4, total: 12 }, { key: 'broken', done: 9, total: 3 }],
  state: { hero: { level: 23, gold: 4180 }, story: { chapter: 6 } },
});

test('any game in the shared tracker layout reaches the guide with no code of its own', async t => {
  const { api, app, directory, state } = await setup(t);
  app.db.set(TRACKER_FOLDER, await publishTracker(directory, { series3: exportFile(), starfall: sharedExport('Starfall Odyssey II') }));
  const named = async title => (await api('guide.create', { name: title, region: 'Sunken Marsh',
    identity: { ...identity, title } })).id;
  const campaign = await named('starfall odyssey 2');
  await askIn(api, campaign, 'how many shrines i got left in the marsh');
  assert.ok(state().trackerTotals.gameWide.includes('Bounties 4/12'));
  const summary = await api('checklist.summary', { campaign });
  assert.equal(summary.source.reader, 'shared-layout');
  const shrines = summary.lists.find(list => list.title === 'Wind shrines');
  assert.deepEqual([shrines.done, shrines.total], [1, 3], 'the malformed row is left out');
  assert.ok(shrines.areas.some(entry => entry.area === 'Mirelight Marsh' && entry.done === 1 && entry.total === 2));
  assert.deepEqual(summary.totals.map(row => [row.title, row.done, row.total]), [['Bounties', 4, 12]], 'an impossible total is left out');
  assert.equal((await api('checklist.summary', { campaign: await named('Starfall Odyssey') })).source, null);
});

test('the guide answers from a shared-layout save, and follows it when the tracker rewrites it', async t => {
  const { api, app, directory, calls } = await setup(t);
  const root = await publishTracker(directory, { starfall: sharedExport('Starfall Odyssey II') });
  app.db.set(TRACKER_FOLDER, root);
  const { id: campaign } = await api('guide.create', { name: 'Marsh run', region: 'Sunken Marsh',
    identity: { ...identity, title: 'Starfall Odyssey II' } });
  const askHere = message => askIn(api, campaign, message);
  const sent = () => calls.filter(request => request.jsonSchema?.name !== 'checklist_research').at(-1).input.at(-2).content;
  await askHere('whats my level rn');
  assert.match(sent(), /"level":23/u);
  await writeFile(join(root, 'starfall', 'Latest Save.json'), JSON.stringify(sharedExport('Starfall Odyssey II', 2)));
  const later = new Date(Date.now() + 60_000);
  await utimes(join(root, 'starfall', 'Latest Save.json'), later, later);
  await askHere('ok and the marsh shrines now?');
  const shrines = (await api('checklist.summary', { campaign })).lists.find(list => list.title === 'Wind shrines');
  assert.equal(shrines.done, 2);
});

test('walkthrough sections must cover what guides list even where nothing tracks it', () => {
  const rule = companionInstructions.split('\n').find(line => line.includes('no checked list or tracker total covers'));
  assert.ok(rule, 'the coverage rule is present');
  assert.match(rule, /walkthrough section/u);
  assert.match(rule, /cannot confirm/u);
});

test('a guide check names kinds of collectibles that nothing in the app tracks', async t => {
  const { api, app, ask, campaign, path, profile, state } = await setup(t, ({ categories }) => ({
    sources: [{ title: 'Guide A', url: 'https://guides.example/a', statedTotals: [] }, { title: 'Guide B', url: 'https://guides.example/b', statedTotals: [] }],
    categories: categories.map(category => ({ category, items: [] })),
    otherCategories: [{ category: 'Sled race prizes', total: 10 }, { category: 'Ice labyrinth pillars', total: 5 }, { category: 'Treasure', total: 1 }],
    notes: [],
  }));
  await api('checklist.import', { campaign, path });
  const gate = app.queue.gate.forPlayer(profile.id);
  await gate.approve(await gate.approvalDetails(), new AbortController().signal);
  await api('checklist.research', { campaign, area: 'Frost Hollow', categories: ['Treasures'] });
  let status;
  for (let tries = 0; tries < 300; tries++) {
    status = await api('checklist.research.status', { campaign });
    if (status.job?.state !== 'running') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(status.job.state, 'done');
  assert.deepEqual(status.untracked.map(row => row.category), ['Sled race prizes']);
  await ask('anything i cant track in frost hollow');
  assert.deepEqual(state().untrackedCategories, ['Frost Hollow: Sled race prizes (guides count 10)']);
});

test('the save detail the player\'s run settings or the guide\'s journal call for reaches the guide on a plain turn', async t => {
  const { api, app, ask, campaign, path, state } = await setup(t);
  const basis = 'Recorded at the bench. '.repeat(4);
  await writeFile(path, JSON.stringify(exportFile(3, {
    forge: { blueprints: Array.from({ length: 12 }, (_, n) => ({ name: 'Blueprint ' + n, forged: n < 2, ingots_held: n, ingots_stored: n * 2, ingots_pending: n % 3, basis })) },
    aquarium: { tanks: Array.from({ length: 12 }, (_, n) => ({ name: 'Tank ' + n, filled: n < 5, basis })) },
  })));
  await api('checklist.import', { campaign, path });
  await ask('k whats next');
  assert.ok(JSON.stringify(state().playerState.sections).includes('ingots_pending'), 'the whole save goes when it fits');
  assert.ok(state().playerState.sections.aquarium);
  app.db.set('phase4c.run-settings.' + campaign, { text: 'Every section: forge audit, ingots stored versus pending.', updated: Date.now(), previous: [] });
  await ask('k whats next');
  assert.ok(state().playerState.sections.forge, 'the run settings bring it in');
  app.db.set('phase4c.run-settings.' + campaign, { text: 'Story only.', updated: Date.now(), previous: [] });
  app.db.set('phase4c.journal.' + campaign, { notes: 'Need the forge blueprint rows next turn to confirm ingots.' });
  await ask('yes and whats the answer');
  assert.ok(state().playerState.sections.forge, 'the journal brings it in');
});

test('the guide can ask for any part of the save, including one the tracker added later, and the player sees only its answer', async t => {
  const replies = [];
  const { api, ask, calls, campaign, path } = await setup(t, () => ({}), request => replies.shift() ?? 'Answer.');
  const basis = 'Recorded at the kiln. '.repeat(30);
  await writeFile(path, JSON.stringify(exportFile(3, {
    kiln: { glazes: Array.from({ length: 30 }, (_, n) => ({ name: 'Glaze ' + n, fired: n < 4, clay_held: n, clay_pending: n % 2, basis })) },
  })));
  await api('checklist.import', { campaign, path });
  const turn = () => calls.filter(request => !research(request));
  await ask('k whats next');
  const sentState = JSON.parse(turn().at(-1).input.at(-2).content.split('\n\nAdventure journal')[0].replace(/^[^\n]*\n/u, '')).playerState;
  assert.ok(JSON.stringify(sentState.sections.kiln).includes('clay_pending'));
  replies.push('<<<READ SAVE>>>\nKiln · Glazes\nno such part', 'Fire Glaze 4 next: 3 clay pending.');
  const before = turn().length;
  const view = await ask('yes and whats the answer');
  assert.equal(turn().length, before + 2, 'one lookup, then the answer');
  const lookup = turn().at(-1).input.at(-1).content;
  assert.match(lookup, /"kiln · glazes"/u);
  assert.match(lookup, /clay_pending/u);
  assert.match(lookup, /no such part/u, 'a part it could not find is reported back');
  assert.equal(view.communication[0].text, 'Fire Glaze 4 next: 3 clay pending.');
  replies.push(...Array(8).fill('<<<READ SAVE>>>\nkiln'), 'Here it is.\n<<<READ SAVE>>>\nkiln');
  const last = await ask('and the kiln?');
  assert.equal(last.communication[0].text, 'Here it is.');
});