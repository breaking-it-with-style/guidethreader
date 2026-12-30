import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { combineParts, describeSave, readingProblems, resolveLocation } from '../app/tracker-build.mjs';
import { browseFolder, programAt, recentlyChanged } from '../app/game-devices.mjs';
import { unzip } from '../app/sample-save.mjs';
import { deflateRawSync } from 'node:zlib';
import { readLayout } from '../app/tracker-layout.mjs';
import { TRACKER_FOLDER } from '../app/checklists.mjs';

const lanternSave = (found, version = 1) => {
  const relics = [['Brass Key', found >= 1], ['Moth Lantern', found >= 2], ['Tide Bell', found >= 3]];
  const parts = [version === 2 ? Buffer.from('LNT2\x07', 'latin1') : Buffer.from('LNTF'), Buffer.from([relics.length, 0])];
  for (const [name, done] of relics) parts.push(Buffer.from([done ? 1 : 0, name.length]), Buffer.from(name));
  return Buffer.concat(parts);
};
const reader = patched => `
function read(files, tools) {
  const name = Object.keys(files).sort()[0];
  const b = files[name];
  const magic = tools.text(b.subarray(0, 4));
  let at;
  if (magic === 'LNTF') at = 4;${patched ? "\n  else if (magic === 'LNT2') at = 5;" : ''}
  else throw 'Unknown save header ' + magic;
  const count = b[at] | (b[at + 1] << 8);
  at += 2;
  const items = [];
  for (let i = 0; i < count; i++) {
    const length = b[at + 1];
    items.push({ key: 'relic-' + i, name: tools.text(b.subarray(at + 2, at + 2 + length)), number: i + 1, area: null, detail: null, done: b[at] === 1 });
    at += 2 + length;
  }
  const done = items.filter(item => item.done).length;
  return { layout: 'game-guide-tracker/1', game: { title: 'Lanternfall' }, save: { slot: name },
    lists: [{ key: 'relics', title: 'Relics', shape: 'find', items }],
    totals: [{ key: 'relics', title: 'Relics', area: null, done, total: count }], state: {} };
}`;
const example = `
function example(tools) {
  const parts = [tools.encode('LNTF'), new Uint8Array([2, 0])];
  for (const [name, done] of [['Brass Key', 1], ['Moth Lantern', 0]]) { const n = tools.encode(name); parts.push(new Uint8Array([done, n.length]), n); }
  let size = 0;
  for (const part of parts) size += part.length;
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return { 'profile1.dat': out };
}`;
const container = (fields = {}) => ({ readable: true, container: 'Uncompressed, unencrypted: an LNTF header, then the data.',
  sources: [{ title: 'Lanternfall modding wiki', url: 'https://wiki.example/lanternfall' }], notes: [], ...fields });
const fields = (more = {}) => ({ fields: 'After the header: a 16-bit relic count, then found flag, name length and name per relic.',
  tracks: ['relics found'], sources: [{ title: 'Lanternfall save notes', url: 'https://notes.example/lanternfall' }], notes: [], ...more });
const research = request => request.jsonSchema?.name === 'tracker_container' ? container()
  : request.jsonSchema?.name === 'tracker_fields' ? fields() : null;
const packet = (fields = {}) => ({ reader: reader(false), example, notes: [], ...fields });

const storeFetcher = records => async url => {
  url = new URL(url);
  if (url.pathname === '/robots.txt') return new Response('', { status: 404 });
  const id = url.searchParams.get('appids'), data = records[id];
  return new Response(JSON.stringify({ [id]: data ? { success: true, data: { steam_appid: Number(id), ...data } } : { success: false } }),
    { headers: { 'content-type': 'application/json' } });
};

async function setup(t, answer, { apps = [{ appId: '4410', build: '12', dlc: [], installing: true }], downloads = {}, before, extra = {}, shared = lanternSave(3), device = {} } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-build-'));
  const documents = join(directory, 'Documents');
  const provider = demoProvider(), calls = [];
  const infer = async request => {
    calls.push(request);
    let reply = await answer(request, calls.filter(call => call.jsonSchema?.name === request.jsonSchema?.name).length);
    if (request.jsonSchema?.name === 'tracker_sample_save' && !Array.isArray(reply?.saves))
      reply = { saves: [{ title: 'Lanternfall 100% save', url: 'https://shared.example/full.zip', version: '1.2', complete: true, why: '' }], notes: [] };
    if (reply?.$reply) return { model: 'gpt-6.2-sol', effort: request.effort, ...reply.$reply };
    return { model: 'gpt-6.2-sol', effort: request.effort, text: typeof reply === 'string' ? reply : JSON.stringify(reply) };
  };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const gameDevice = { label: 'This PC', installedApps: async () => apps,
    savePlaces: async () => ({ documents, savedGames: join(directory, 'Saved Games'), localAppData: join(directory, 'Local'), install: null,
      steamUserdata: null, steamAccounts: [{ account: '123', id64: '76561197960265851' }] }), ...device };
  if (before) await before(documents);
  const store = storeFetcher({ 4410: { type: 'game', name: 'Lanternfall', release_date: { date: '2 Feb, 2026' }, platforms: { windows: true } },
      4420: { type: 'game', name: 'Starfall Odyssey', release_date: { date: '30 Jan, 2020' }, platforms: { windows: true } } });
  downloads = { 'shared.example': { '/full.zip': zip([{ name: 'Lanternfall 100%/profile1.dat', data: shared }]) }, ...downloads };
  const publicFetcher = async url => {
    const link = new URL(url);
    if (Object.hasOwn(downloads, link.hostname)) {
      if (link.pathname === '/robots.txt') return new Response('', { status: 404 });
      const body = downloads[link.hostname][link.pathname];
      return body ? new Response(body, { headers: { 'content-type': 'application/octet-stream' } }) : new Response('missing', { status: 404 });
    }
    return store(url);
  };
  const open = () => startApp({ port: 0, directory, provider, gameDevice, trackers: { interval: 3_600_000 }, publicFetcher,
    publicHost: async host => Object.hasOwn(downloads, host), ...extra });
  let app = await open();
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = { name: 'Build owner', passphrase: 'fixture-passphrase-only' };
  const profile = app.db.register(owner.name, owner.passphrase);
  let api = await demoClient(app, owner);
  const approve = async () => {
    const gate = app.queue.gate.forPlayer(profile.id), details = await gate.approvalDetails();
    if (details) await gate.approve(details, new AbortController().signal);
  };
  await approve();
  const add = async title => {
    const game = (await api('guide.installed', {})).games.find(row => row.title === title);
    return (await api('guide.create', { name: game.title, region: 'Start of the game', identification: game.id, resumeExisting: true,
      identity: { title: game.title, release: game.release, platform: game.platforms[0], edition: game.edition, launcher: 'Steam',
        patch: 'Steam build ' + game.build, difficulty: 'Unknown', dlc: game.dlc, mods: [] } })).id;
  };
  const settled = async (campaign, states = ['locating', 'researching', 'writing', 'testing', 'repairing', 'verifying']) => {
    for (let tries = 0; tries < 500; tries++) {
      const { build } = await api('guide.trackerBuild', { campaign });
      if (build ? !states.includes(build.state) : tries >= 100) return build;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('the tracker build did not settle');
  };
  // The app starts a build in the background after a game is added. On a slow machine it isn't there yet when the test asks.
  const begun = async campaign => {
    for (let tries = 0; tries < 1000; tries++) {
      const { build } = await api('guide.trackerBuild', { campaign });
      if (build) return build;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('the tracker build did not start');
  };
  const restart = async () => {
    await app.close();
    app = await open();
    api = await demoClient(app, owner);
    await approve();
    return { app, api };
  };
  return { app, api: (...args) => api(...args), add, calls, directory, documents, begun, settled, profile, restart, approveFor: async id => {
    const gate = app.queue.gate.forPlayer(id), details = await gate.approvalDetails();
    if (details) await gate.approve(details, new AbortController().signal);
  } };
}

test('a tracker is built only on a 100% save: with none found in ten searches it stops and says why, and Retry looks again', async t => {
  let offer = false;
  const { api, add, calls, settled } = await setup(t, request => {
    if (request.jsonSchema?.name === 'tracker_sample_save') {
      const tried = JSON.parse(request.input[0].content).alreadyTried?.length ?? 0;
      return offer ? { saves: [{ title: 'Lanternfall 100% save', url: 'https://shared.example/full.zip', version: '1.2', complete: true, why: '' }], notes: [] }
        : { saves: [{ title: 'Lanternfall all relics', url: 'https://saves.example/gone-' + tried + '.zip', version: '', complete: true, why: '' }], notes: [] };
    }
    return fullBuild(request, 2, []);
  }, { downloads: { 'saves.example': {} } });
  const campaign = await add('Lanternfall');
  let build = await settled(campaign);
  assert.equal(build.state, 'nofullsave', JSON.stringify(build));
  assert.match(build.line, /No 100% save of this game could be found online/u);
  assert.match(build.detail, /Searched 10 times; of the saves found online, 10 could not be downloaded/u);
  const searches = calls.filter(call => call.jsonSchema?.name === 'tracker_sample_save');
  assert.equal(searches.length, 10);
  assert.deepEqual(JSON.parse(searches[1].input[0].content).alreadyTried.map(row => row.url), ['https://saves.example/gone-0.zip'],
    'each search is told which links failed');
  assert.deepEqual([searches[0].effort, searches[1].effort], ['medium', 'high']);
  assert.equal(calls.some(call => ['tracker_systems', 'tracker_part', 'tracker_reader'].includes(call.jsonSchema?.name)), false, 'nothing is built without it');
  offer = true;
  await api('guide.trackerBuild.retry', { campaign });
  build = await settled(campaign);
  assert.equal(build.state, 'waiting', JSON.stringify(build));
  assert.equal(build.sample.url, 'https://shared.example/full.zip');
  assert.deepEqual(build.followed, ['Relics']);
  assert.equal(calls.filter(call => call.jsonSchema?.name === 'tracker_save_location').length, 1);
});

test('a 100% save the player downloaded themselves is added with one button, checked for the right files, and built on', async t => {
  const reviews = [];
  const { api, add, calls, settled } = await setup(t, (request, round) => request.jsonSchema?.name === 'tracker_sample_save'
    ? { saves: [], notes: [] } : fullBuild(request, round, reviews), {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(0));
    } });
  const campaign = await add('Lanternfall');
  let build = await settled(campaign);
  assert.equal(build.state, 'nofullsave', JSON.stringify(build));
  assert.match(build.detail, /Searched 10 times and found no save shared online/u);
  const searches = () => calls.filter(call => call.jsonSchema?.name === 'tracker_sample_save').length;
  assert.equal(searches(), 10);
  await api('guide.trackerBuild.fullSave', { campaign, files: [{ name: 'readme.txt', content: Buffer.from('All relics.').toString('base64') }] });
  build = await settled(campaign);
  assert.equal(build.state, 'nofullsave');
  assert.match(build.detail, /holds no files named like profile\*\.dat \(it holds readme\.txt\)/u);
  const content = zip([{ name: 'Lanternfall 100%/readme.txt', data: Buffer.from('All relics.') },
    { name: 'Lanternfall 100%/profile1.dat', data: lanternSave(3), deflate: true }]).toString('base64');
  await api('guide.trackerBuild.fullSave', { campaign, files: [{ name: 'Lanternfall 100%.zip', content }] });
  build = await settled(campaign);
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.equal(build.sample.title, 'The 100% save you added');
  assert.match(reviews[0].saveIs, /a 100% save the player added/u);
  assert.deepEqual(reviews[0].reading.lists[0].items, ['[x] Brass Key', '[x] Moth Lantern', '[x] Tide Bell']);
  assert.match(reviews[0].alsoRead.saveIs, /player's own/u);
  assert.equal(searches(), 10, 'no search once the player has added one');
  assert.equal((await api('guide.trackerBuild.fullSave', { campaign, files: [] }, 400)).error.code, 'tracker_save');
});
const strictReview = reviews => request => {
  const asked = JSON.parse(request.input[0].content);
  reviews.push(asked);
  const items = asked.reading.lists[0]?.items ?? [];
  return items.every(item => item.startsWith('[x]')) ? { ok: true, saveFallsShort: false, problems: [] }
    : { ok: false, saveFallsShort: true, problems: ['The save is called complete but shows only ' + items.filter(item => item.startsWith('[x]')).length + ' of ' + items.length + ' relics found.'] };
};

test('a "100%" save that shows too little is set aside, a fuller one is found, and every part is checked again on it', async t => {
  const reviews = [];
  const { add, calls, settled } = await setup(t, (request, round) => {
    const name = request.jsonSchema?.name;
    if (name === 'tracker_sample_save') return { saves: [round === 1 ? { title: 'Lanternfall 100% (says so)', url: 'https://saves.example/claimed.zip', version: '1.2', complete: true, why: '' }
      : { title: 'Lanternfall 100% save', url: 'https://shared.example/full.zip', version: '1.2', complete: true, why: '' }], notes: [] };
    if (name === 'tracker_review') return strictReview(reviews)(request);
    return fullBuild(request, 2, []);
  }, { downloads: { 'saves.example': { '/claimed.zip': zip([{ name: 'profile1.dat', data: lanternSave(1) }]) } } });
  const build = await settled(await add('Lanternfall'));
  assert.equal(build.state, 'waiting', JSON.stringify(build));
  assert.deepEqual(build.followed, ['Relics'], 'built and checked on the fuller save');
  assert.equal(build.sample.url, 'https://shared.example/full.zip');
  const searches = calls.filter(call => call.jsonSchema?.name === 'tracker_sample_save');
  assert.equal(searches.length, 2);
  const told = JSON.parse(searches[1].input[0].content).alreadyTried;
  assert.equal(told[0].url, 'https://saves.example/claimed.zip');
  assert.match(told[0].problem, /not complete enough: it shows little or nothing of Relics/u, 'the next search is told why the first save fell short');
  assert.equal(calls.filter(call => call.jsonSchema?.name === 'tracker_system' && JSON.parse(call.input[0].content).system.key === 'relics' && JSON.parse(call.input[0].content).missing).length, 0);
  assert.deepEqual(build.skipped, ['Profile'], 'a part the reader cannot read is still skipped on its own');
});

test('with no fuller save to be found, the tracker keeps what passed and says what is left', async t => {
  const reviews = [];
  const { add, settled } = await setup(t, (request, round) => {
    const name = request.jsonSchema?.name;
    if (name === 'tracker_sample_save') return round === 1 ? { saves: [{ title: 'Lanternfall 100% (says so)', url: 'https://saves.example/claimed.zip', version: '1.2', complete: true, why: '' }], notes: [] }
      : { saves: [], notes: [] };
    if (name === 'tracker_systems') return { systems: [plan.systems[0], { key: 'banners', title: 'Banners', covers: 'How many relics the save holds.' }], notes: [] };
    if (name === 'tracker_part' && JSON.parse(request.input[0].content).system.key === 'banners')
      return { reader: 'function read(files, tools) { const b = files[Object.keys(files)[0]]; return { lists: [], totals: [{ key: "held", title: "Relics held", area: null, done: b[4], total: b[4] }], state: {} }; }', notes: [] };
    if (name === 'tracker_review') return JSON.parse(request.input[0].content).system.key === 'banners' ? { ok: true, saveFallsShort: false, problems: [] } : strictReview(reviews)(request);
    return fullBuild(request, 2, []);
  }, { downloads: { 'saves.example': { '/claimed.zip': zip([{ name: 'profile1.dat', data: lanternSave(1) }]) } } });
  const build = await settled(await add('Lanternfall'));
  assert.equal(build.state, 'waiting', JSON.stringify(build));
  assert.deepEqual(build.followed, ['Banners']);
  assert.deepEqual(build.skipped, ['Relics']);
  assert.match(build.detail, /Not followed yet: Relics\. No fuller 100% save could be found to check it on\./u);
});
test('a search that first finds only an early save keeps looking for a complete one', async t => {
  const reviews = [];
  const { add, calls, settled } = await setup(t, (request, round) => request.jsonSchema?.name === 'tracker_sample_save'
    ? { saves: [round === 1 ? { title: 'Lanternfall early save', url: 'https://saves.example/early.zip', version: '1.2', complete: false, why: '' }
      : { title: 'Lanternfall 100% save', url: 'https://shared.example/full.zip', version: '1.2', complete: true, why: '' }], notes: [] }
    : fullBuild(request, round, reviews), { downloads: { 'saves.example': { '/early.zip': zip([{ name: 'profile1.dat', data: lanternSave(1) }]) } } });
  const build = await settled(await add('Lanternfall'));
  assert.equal(build.state, 'waiting', JSON.stringify(build));
  const searches = calls.filter(call => call.jsonSchema?.name === 'tracker_sample_save');
  assert.equal(searches.length, 2);
  assert.equal(JSON.parse(searches[1].input[0].content).foundSoFar.url, 'https://saves.example/early.zip');
  assert.equal(build.sample.url, 'https://shared.example/full.zip');
  assert.deepEqual(reviews[0].reading.lists[0].items, ['[x] Brass Key', '[x] Moth Lantern', '[x] Tide Bell'], 'built on the complete one');
});
test('a second tracker on the same ChatGPT sign-in waits in line and starts by itself when the first is done', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const { api, add, calls, begun, settled } = await setup(t, async request => {
    const content = String(request.input?.[0]?.content ?? '');
    if (request.jsonSchema?.name === 'tracker_save_location') {
      if (content.includes('Lanternfall')) await held;
      return { locations: [{ base: 'localAppData', path: 'Saved', files: ['*.sav'], why: '' }], sources: [], notes: [] };
    }
    if (request.jsonSchema?.name === 'tracker_container') return container({ readable: false, container: '', notes: ['Saves are encrypted.'] });
    return 'Answer.';
  }, { apps: [{ appId: '4410', build: '12', dlc: [] }, { appId: '4420', build: '3', dlc: [] }] });
  const lantern = await add('Lanternfall');
  await begun(lantern);
  const starfall = await add('Starfall Odyssey');
  const waiting = await begun(starfall);
  assert.equal(waiting.queued, 'Lanternfall');
  assert.match(waiting.line, /Waiting in line: the tracker for Lanternfall is being built first/u);
  const starfallCalls = () => calls.filter(call => call.jsonSchema?.name?.startsWith('tracker_') && String(call.input?.[0]?.content ?? '').includes('Starfall')).length;
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(starfallCalls(), 0, 'nothing is asked for the second game while the first builds');
  assert.equal((await api('guide.trackerBuild.retry', { campaign: starfall })).build.queued, 'Lanternfall');
  release();
  assert.equal((await settled(lantern)).state, 'unreadable');
  const done = await settled(starfall);
  assert.equal(done.state, 'unreadable', JSON.stringify(done));
  assert.equal(done.queued, null);
  assert.equal(calls.filter(call => call.jsonSchema?.name === 'tracker_save_location' && String(call.input?.[0]?.content ?? '').includes('Starfall')).length, 1);
});

test('after a restart, builds waiting in line keep their places', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  const { app, add, settled, restart } = await setup(t, async request => {
    if (request.jsonSchema?.name === 'tracker_save_location') {
      if (String(request.input?.[0]?.content ?? '').includes('Lanternfall')) await held;
      return { locations: [{ base: 'localAppData', path: 'Saved', files: ['*.sav'], why: '' }], sources: [], notes: [] };
    }
    if (request.jsonSchema?.name === 'tracker_container') return container({ readable: false, container: '', notes: ['Saves are encrypted.'] });
    return 'Answer.';
  }, { apps: [{ appId: '4410', build: '12', dlc: [] }, { appId: '4420', build: '3', dlc: [] }] });
  const lantern = await add('Lanternfall');
  const starfall = await add('Starfall Odyssey');
  const records = () => app.db.all('SELECT key FROM meta WHERE key LIKE ?', 'guide.tracker.build.%').map(row => row.key);
  for (let tries = 0; tries < 500 && !(records().length === 2 && records().every(key => app.db.setting(key).state)); tries++)
    await new Promise(resolve => setTimeout(resolve, 5));
  const keys = records();
  assert.equal(keys.length, 2);
  const first = keys.find(key => app.db.setting(key).title === 'Lanternfall');
  app.db.set(first, { ...app.db.setting(first), started: 1 });
  for (const key of keys.filter(key => key !== first)) app.db.set(key, { ...app.db.setting(key), started: 2 });
  const reopened = await restart();
  const view = async campaign => (await reopened.api('guide.trackerBuild', { campaign })).build;
  assert.equal((await view(starfall)).queued, 'Lanternfall', 'the second build still waits behind the first');
  assert.equal((await view(lantern)).queued, null);
  release();
  assert.equal((await settled(lantern)).state, 'unreadable');
  assert.equal((await settled(starfall)).state, 'unreadable');
});

test('two games inside one collection (one Steam install) each get a tracker of their own', async t => {
  const { api, add, calls, settled } = await setup(t, request => request.jsonSchema?.name === 'tracker_save_location'
    ? { locations: [{ base: 'localAppData', path: 'Saved', files: ['*.sav'], why: '' }], sources: [], notes: [] }
    : request.jsonSchema?.name === 'tracker_container' ? container({ readable: false, container: '', notes: ['Saves are encrypted.'] }) : 'Answer.');
  const lantern = await add('Lanternfall');
  const [collection] = (await api('guide.installed', {})).games;
  const part = async (title, executable) => (await api('guide.create', { name: title, region: 'Start of the game', identification: collection.id,
    resumeExisting: true, identity: { title, release: collection.release, platform: collection.platforms[0], edition: collection.edition, launcher: 'Steam',
      patch: 'Steam build ' + collection.build, difficulty: 'Unknown', dlc: collection.dlc, mods: [], collection: collection.title, executable } })).id;
  const first = await part('Lanternfall: Ember Tales', 'Ember\\EmberTales.exe');
  const second = await part('Lanternfall: Tide Tales', 'Tide\\TideTales.exe');
  const builds = [await settled(lantern), await settled(first), await settled(second)];
  assert.deepEqual(builds.map(build => build.state), ['unreadable', 'unreadable', 'unreadable'], JSON.stringify(builds));
  const asked = calls.filter(call => call.jsonSchema?.name === 'tracker_save_location').map(call => JSON.parse(call.input[0].content));
  assert.deepEqual(asked.map(about => about.game), ['Lanternfall', 'Lanternfall: Ember Tales', 'Lanternfall: Tide Tales'], 'each game is researched on its own');
  assert.deepEqual([asked[1].insideCollection, asked[1].executable], ['Lanternfall', 'Ember\\EmberTales.exe'], 'told which collection and program');
});

test('no build for a game that already has a tracker, a game whose saves cannot be read is said so, and others are left alone', async t => {
  const { api, add, calls, settled, app } = await setup(t, request => request.jsonSchema?.name === 'tracker_save_location'
    ? { locations: [{ base: 'localAppData', path: 'Lanternfall\\Saved', files: ['*.sav'], why: '' }], sources: [], notes: [] }
    : request.jsonSchema?.name === 'tracker_container' ? container({ readable: false, container: '', notes: ['Saves are encrypted with an unpublished key.'] })
      : 'Answer.', { apps: [{ appId: '4410', build: '12', dlc: [] }, { appId: '4420', build: '3', dlc: [] }] });
  const lantern = await add('Lanternfall');
  const build = await settled(lantern);
  assert.equal(build.state, 'unreadable');
  assert.match(build.detail, /encrypted/u);
  const folder = await mkdtemp(join(tmpdir(), 'ggc-existing-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, 'starfall.json'), JSON.stringify({ layout: 'game-guide-tracker/1', game: { title: 'Starfall Odyssey' },
    lists: [], totals: [], state: {} }));
  await writeFile(join(folder, 'Index.json'), JSON.stringify({ starfall: { title: 'Starfall Odyssey', guide_tracker: 'starfall.json' } }));
  app.db.set(TRACKER_FOLDER, folder);
  const before = calls.length;
  const starfall = await add('Starfall Odyssey');
  const existing = await api('guide.trackerBuild', { campaign: starfall });
  assert.equal(existing.build, null);
  assert.equal(existing.ownTracker, true);
  assert.equal((await api('guide.trackerBuild', { campaign: lantern })).ownTracker, undefined);
  assert.equal(calls.length, before);
  app.db.register('Second player', 'fixture-passphrase-two', app.db.get('SELECT id FROM profiles WHERE admin=1').id);
  const theirs = await demoClient(app, { name: 'Second player', passphrase: 'fixture-passphrase-two' });
  const { id } = await theirs('guide.create', { name: 'Their run', region: 'Start', identity: { title: 'Lanternfall', release: '2026',
    platform: 'Windows', edition: 'Steam', patch: 'Unknown', difficulty: 'Unknown', dlc: [], mods: [] } });
  assert.equal((await theirs('guide.trackerBuild', { campaign: id })).build, null);
});

test('researched save places become folders on this PC, and nothing can point outside them', () => {
  const places = { documents: 'C:\\Users\\P\\Documents', steamUserdata: 'C:\\Steam\\userdata', install: null,
    steamAccounts: [{ account: '11', id64: '76561197960265739' }, { account: '12', id64: '76561197960265740' }] };
  assert.deepEqual(resolveLocation({ base: 'documents', path: 'My Games/Game/Steam/{steamId64}' }, places).map(path => path.replaceAll('/', '\\')),
    ['C:\\Users\\P\\Documents\\My Games\\Game\\Steam\\76561197960265739', 'C:\\Users\\P\\Documents\\My Games\\Game\\Steam\\76561197960265740']);
  assert.deepEqual(resolveLocation({ base: 'steamUserdata', path: '{steamAccountId}\\2909400\\remote' }, { ...places, steamAccounts: [] })
    .map(path => path.replaceAll('/', '\\')), ['C:\\Steam\\userdata\\*\\2909400\\remote']);
  assert.deepEqual(resolveLocation({ base: 'documents', path: 'Game\\<user id>\\saves' }, places).map(path => path.replaceAll('/', '\\')),
    ['C:\\Users\\P\\Documents\\Game\\*\\saves']);
  for (const path of ['..\\..\\Windows', 'C:\\Windows', '\\Windows', 'a\\..\\..\\b'])
    assert.deepEqual(resolveLocation({ base: 'documents', path }, places), [], path);
  assert.deepEqual(resolveLocation({ base: 'install', path: 'Saved' }, places), [], 'no install folder known');
  const [shown] = describeSave([{ name: 'slot.sav', bytes: Buffer.from('HEAD\0\0Player One\0') }]);
  assert.equal(shown.start.slice(0, 8), '48454144');
  assert.deepEqual(shown.text, ['Player One']);
});

async function dropping(t, trackerBuild, drops = Infinity) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-resume-'));
  const state = { drops, opened: 0 };
  const start = async () => {
    const provider = demoProvider();
    const infer = async request => {
      if (request.jsonSchema?.name === 'tracker_container') {
        state.opened++;
        if (state.drops-- > 0) throw Object.assign(new Error('The connection was interrupted.'), { code: 'stream_interrupted' });
      }
      const name = request.jsonSchema?.name;
      const reply = name === 'tracker_save_location' ? { locations: [{ base: 'documents', path: 'Lanternfall', files: ['profile*.dat'], why: '' }], sources: [], notes: [] }
        : name === 'tracker_sample_save' ? { saves: [{ title: 'Lanternfall 100% save', url: 'https://shared.example/full.zip', version: '1.2', complete: true, why: '' }], notes: [] }
        : fullBuild(request, 2, []);
    if (reply?.$reply) return { model: 'gpt-6.2-sol', effort: request.effort, ...reply.$reply };
    return { model: 'gpt-6.2-sol', effort: request.effort, text: typeof reply === 'string' ? reply : JSON.stringify(reply) };
    };
    provider.infer = infer;
    const forProfile = provider.forProfile;
    provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
    return startApp({ port: 0, directory, provider, trackers: { interval: 3_600_000 }, trackerBuild,
      gameDevice: { label: 'This PC', installedApps: async () => [{ appId: '4410', build: '12', dlc: [], installing: true }],
        savePlaces: async () => ({ documents: join(directory, 'Documents'), steamAccounts: [] }) },
      publicHost: async host => host === 'shared.example', publicFetcher: async url => new URL(url).hostname !== 'shared.example'
        ? storeFetcher({ 4410: { type: 'game', name: 'Lanternfall', release_date: { date: '2 Feb, 2026' }, platforms: { windows: true } } })(url)
        : new URL(url).pathname === '/full.zip' ? new Response(zip([{ name: 'profile1.dat', data: lanternSave(3) }])) : new Response('', { status: 404 }) });
  };
  const owner = { name: 'Resume owner', passphrase: 'fixture-passphrase-only' };
  state.app = await start();
  t.after(async () => { await state.app.close(); await rm(directory, { recursive: true, force: true }); });
  const profile = state.app.db.register(owner.name, owner.passphrase);
  state.approve = async () => {
    const gate = state.app.queue.gate.forPlayer(profile.id), details = await gate.approvalDetails();
    if (details) await gate.approve(details, new AbortController().signal);
  };
  await state.approve();
  state.api = await demoClient(state.app, owner);
  const game = (await state.api('guide.installed', {})).games[0];
  const { id: campaign } = await state.api('guide.create', { name: game.title, region: 'Start of the game', identification: game.id, resumeExisting: true,
    identity: { title: game.title, release: game.release, platform: game.platforms[0], edition: game.edition, launcher: 'Steam',
      patch: 'Steam build ' + game.build, difficulty: 'Unknown', dlc: [], mods: [] } });
  state.settle = async () => {
    let build;
    for (let tries = 0; tries < 500; tries++) {
      ({ build } = await state.api('guide.trackerBuild', { campaign }));
      if (build && !['locating', 'researching', 'writing', 'testing', 'verifying'].includes(build.state)) return build;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('the build did not settle: ' + JSON.stringify({ state: build?.state, line: build?.line, opened: state.opened }));
  };
  state.restart = async () => {
    await state.app.close();
    state.app = await start();
    state.api = await demoClient(state.app, owner);
  };
  return state;
}

test('an unattended build ChatGPT dropped starts again on its own, with nobody looking at the guide', async t => {
  const night = await dropping(t, { retryAfter: 30 }, 1);
  const state = () => night.app.db.all("SELECT key FROM meta WHERE key LIKE 'guide.tracker.build.%'").map(row => night.app.db.setting(row.key)?.state)[0];
  for (let tries = 0; tries < 800 && state() !== 'waiting'; tries++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(state(), 'waiting', 'finished without the guide asking for its state');
  assert.equal(night.opened, 2);
});

test('a build ChatGPT dropped partway starts again by itself, and one dropped again and again never gives up', async t => {
  const once = await dropping(t, undefined, 1);
  let first = await once.settle();
  for (let tries = 0; first.state === 'failed' && tries < 300; tries++) { await new Promise(resolve => setTimeout(resolve, 10)); first = await once.settle(); }
  assert.equal(first.state, 'waiting', 'started again without a restart of the app');
  assert.equal(once.opened, 2);

  const always = await dropping(t, { retryAfter: 20 });
  await always.settle();
  for (let tries = 0; always.opened < 6 && tries < 400; tries++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(always.opened >= 6, 'still trying after ' + always.opened + ' tries');
  always.drops = 0;
  let build;
  for (let tries = 0; tries < 800; tries++) {
    build = await always.settle();
    if (build?.state === 'waiting') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(build.state, 'waiting', 'finished once ChatGPT answered again');
});
const relicsPart = (named = true) => `
function read(files, tools) {
  const name = Object.keys(files)[0];
  const b = files[name];
  let at = tools.text(b.subarray(0, 4)) === 'LNT2' ? 5 : 4;
  const count = b[at] | (b[at + 1] << 8);
  at += 2;
  const items = [];
  for (let i = 0; i < count; i++) {
    const length = b[at + 1];
    items.push({ key: 'relic-' + i, name: ${named ? 'tools.text(b.subarray(at + 2, at + 2 + length))' : 'String(i)'}, number: i + 1, area: null, detail: null, done: b[at] === 1 });
    at += 2 + length;
  }
  return { save: { slot: name }, lists: [{ key: 'relics', title: 'Relics', shape: 'find', items }],
    totals: [{ key: 'relics', title: 'Relics', area: null, done: items.filter(item => item.done).length, total: count }], state: { found: items.filter(item => item.done).length } };
}`;
const plan = { systems: [{ key: 'relics', title: 'Relics', covers: 'Every relic, found or not.' }, { key: 'profile', title: 'Profile', covers: 'Name and level.' }], notes: [] };
const fullBuild = (request, round, reviews) => {
  const name = request.jsonSchema?.name;
  if (name === 'tracker_save_location') return { locations: [{ base: 'documents', path: 'My Games\\Lanternfall\\{steamId64}', files: ['profile*.dat'], why: '' }], sources: [], notes: [] };
  if (name === 'tracker_container') return container();
  if (name === 'tracker_systems') return plan;
  if (name === 'tracker_system') return { fields: 'After the header.', names: 'Read from the save.', sources: [{ title: 'Lanternfall notes', url: 'https://notes.example/x' }], notes: [] };
  if (name === 'tracker_part') {
    const system = JSON.parse(request.input[0].content).system.key;
    if (system === 'relics') return { reader: relicsPart(round > 1), notes: [] };
    return { reader: 'function read(files, tools) { throw "no profile block"; }', notes: [] };
  }
  if (name === 'tracker_review') { reviews.push(JSON.parse(request.input[0].content)); return { ok: true, problems: [] }; }
  return 'Answer.';
};

test('with a save already on the PC, the tracker is built system by system against it, each part checked, and ready at once', async t => {
  const reviews = [];
  const { app, api, add, calls, begun, settled } = await setup(t, (request, round) => fullBuild(request, round, reviews), {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(2));
    } });
  const campaign = await add('Lanternfall');
  await begun(campaign);
  const seen = [];
  for (let tries = 0; tries < 500; tries++) {
    const { build } = await api('guide.trackerBuild', { campaign });
    const pass = JSON.parse(app.db.all("SELECT value FROM meta WHERE key LIKE 'guide.tracker.build.%'")[0]?.value ?? '{}').autoPass;
    if (pass) break;
    seen.push(build.percent);
    if (!['locating', 'researching', 'writing', 'testing', 'verifying'].includes(build.state)) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const build = await settled(campaign);
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.equal(build.percent, 100);
  assert.deepEqual(seen.filter(value => value !== null), [...seen.filter(value => value !== null)].sort((a, b) => a - b), 'the percentage only goes up');
  assert.deepEqual(build.systems, ['Relics', 'Profile']);
  assert.deepEqual(build.skipped, ['Profile'], 'a part that cannot be read is named, not guessed');
  assert.deepEqual(build.followed, ['Relics'], 'the Tracker page shows what the save is read for');
  assert.match(build.detail, /Not followed yet: Profile/u);
  assert.equal(calls.some(call => call.jsonSchema?.name === 'tracker_sample_save'), true, 'a 100% save is looked for even with the player\'s own');
  assert.match(reviews[0].saveIs, /shared online \(described as complete/u, 'parts are written and checked on the 100% save');
  const parts = calls.filter(call => call.jsonSchema?.name === 'tracker_part' && JSON.parse(call.input[0].content).system.key === 'relics');
  assert.equal(parts.length, 2);
  assert.match(parts[1].input.at(-1).content, /ID instead of the game's name/u);
  assert.equal(reviews.length, 2);
  assert.match(reviews[1].research, /checked again/u);
  assert.deepEqual(reviews[0].reading.lists[0].items, ['[x] Brass Key', '[x] Moth Lantern', '[x] Tide Bell']);
  assert.equal(reviews[0].alsoRead.saveIs, 'the player\'s own current save', 'and must read the player\'s own save too');
  const trackerFolder = join(app.db.setting('guide.tracker.appFolder'), 'lanternfall');
  assert.deepEqual(JSON.parse(await readFile(join(trackerFolder, 'tracker.json'), 'utf8')).parts, [{ key: 'relics', title: 'Relics' }]);
  await app.trackers.scan();
  assert.deepEqual(await app.trackers.scan(), [{ id: 'lanternfall', ok: true }]);
  const relics = (await api('checklist.summary', { campaign })).lists.find(list => list.title === 'Relics');
  assert.deepEqual([relics.done, relics.total], [2, 3]);
  assert.equal((await api('checklist.summary', { campaign })).state, undefined);
  assert.deepEqual((await api('checklist.summary', { campaign, state: true })).state, { relics: { found: 2 } });
});

test('the check sees all of the research and the reading, and a part an older check turned down is tried again once', async t => {
  const reviews = [];
  const table = Array.from({ length: 3000 }, (_, n) => 'id ' + n + ' = Relic ' + n).join('\n') + '\nEND OF TABLE';
  let profileReadable = false;
  const { app, add, calls, settled, restart } = await setup(t, (request, round) => {
    const name = request.jsonSchema?.name;
    if (name === 'tracker_system') return { fields: 'After the header.', names: table, sources: [], notes: [] };
    if (name === 'tracker_part' && profileReadable && JSON.parse(request.input[0].content).system.key === 'profile')
      return { reader: 'function read(files, tools) { return { save: { slot: "profile1.dat" }, lists: [], totals: [], state: { level: 3 } }; }', notes: [] };
    return fullBuild(request, round, reviews);
  }, {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(2));
    } });
  const campaign = await add('Lanternfall');
  let build = await settled(campaign);
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.deepEqual(build.skipped, ['Profile']);
  assert.match(reviews[0].research, /END OF TABLE$/u, 'the check is given the whole table');
  assert.match(reviews[0].research, /\n/u, 'with its lines kept');
  const key = app.db.all('SELECT key FROM meta WHERE key LIKE ?', 'guide.tracker.build.%')[0].key;
  const { reviewer, ...older } = app.db.setting(key);
  assert.equal(reviewer, 4);
  app.db.set(key, older);
  profileReadable = true;
  const reopened = await restart();
  for (let tries = 0; tries < 500; tries++) {
    ({ build } = await reopened.api('guide.trackerBuild', { campaign }));
    if (build.state === 'ready' && !build.skipped.length) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.deepEqual(build.skipped, [], JSON.stringify(build));
  assert.deepEqual(build.followed, ['Relics', 'Profile']);
  const named = name => calls.filter(call => call.jsonSchema?.name === name);
  assert.equal(named('tracker_part').filter(call => JSON.parse(call.input[0].content).system.key === 'relics').length, 2,
    'the finished relics part is not written again');
  assert.equal(named('tracker_systems').length, 1, 'the plan is not made again');
});

test('the player can retry skipped parts, delete the tracker the app built, and build it again', async t => {
  const reviews = [];
  let profileReadable = false;
  const { app, api, add, calls, settled } = await setup(t, (request, round) => {
    if (request.jsonSchema?.name === 'tracker_part' && profileReadable && JSON.parse(request.input[0].content).system.key === 'profile')
      return { reader: 'function read(files, tools) { return { save: { slot: "profile1.dat" }, lists: [], totals: [], state: { level: 3 } }; }', notes: [] };
    return fullBuild(request, round, reviews);
  }, {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(2));
    } });
  const campaign = await add('Lanternfall');
  assert.deepEqual((await settled(campaign)).skipped, ['Profile']);
  const until = async done => {
    let build;
    for (let tries = 0; tries < 500; tries++) {
      ({ build } = await api('guide.trackerBuild', { campaign }));
      if (done(build)) return build;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return build;
  };
  profileReadable = true;
  await api('guide.trackerBuild.retry', { campaign });
  let build = await until(row => row?.state === 'ready' && !row.skipped.length);
  assert.deepEqual(build.followed, ['Relics', 'Profile'], JSON.stringify(build));
  const relicParts = () => calls.filter(call => call.jsonSchema?.name === 'tracker_part' && JSON.parse(call.input[0].content).system.key === 'relics').length;
  assert.equal(relicParts(), 2, 'the finished part is kept');
  const trackerFolder = join(app.db.setting('guide.tracker.appFolder'), 'lanternfall');
  assert.equal((await api('guide.trackerBuild.delete', { campaign })).build, null);
  assert.equal((await api('guide.trackerBuild', { campaign })).build, null);
  await assert.rejects(readFile(join(trackerFolder, 'tracker.json')), 'the tracker files are removed');
  await api('guide.trackerBuild.retry', { campaign });
  build = await until(row => row?.state === 'ready');
  assert.deepEqual(build.followed, ['Relics', 'Profile'], JSON.stringify(build));
  assert.ok(relicParts() > 2, 'built again from the start');
  assert.ok(JSON.parse(await readFile(join(trackerFolder, 'tracker.json'), 'utf8')).parts.length === 2);
});

test('a lookup table of any size reaches the tracker whole, as data from the research, not retyped into code', async t => {
  const count = 1500, words = ['Amber', 'Brass', 'Cinder', 'Dusk', 'Ember', 'Frost', 'Gale', 'Hollow', 'Iron', 'Jade', 'Kestrel', 'Lumen'];
  const save = Buffer.alloc(6 + count * 3);
  save.write('LNTB', 0, 'latin1'); save.writeUInt16LE(count, 4);
  for (let i = 0; i < count; i++) { save.writeUInt16LE(1000 + i, 6 + i * 3); save[6 + i * 3 + 2] = i % 3 === 0 ? 1 : 0; }
  const name = i => words[i % 12] + ' ' + words[Math.floor(i / 12) % 12].toLowerCase() + ' ' + ['relic', 'charm', 'idol', 'sigil', 'totem', 'crest', 'seal', 'token', 'shard', 'rune', 'mask'][Math.floor(i / 144) % 11];
  const rows = Array.from({ length: count }, (_, i) => ({ id: String(1000 + i), name: name(i), area: 'Vault ' + (i % 12 + 1) }));
  const part = `function read(files, tools) {
  const b = files[Object.keys(files)[0]];
  const count = b[4] | (b[5] << 8);
  const names = new Map(tools.tables.relics.map(row => [row.id, row]));
  const items = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 3, id = String(b[at] | (b[at + 1] << 8)), row = names.get(id);
    items.push({ key: 'relic-' + id, name: row ? row.name : id, number: i + 1, area: row ? row.area : null, detail: null, done: b[at + 2] === 1 });
  }
  return { save: { slot: 'profile1.dat' }, lists: [{ key: 'relics', title: 'Relics', shape: 'find', items }],
    totals: [{ key: 'relics', title: 'Relics', area: null, done: items.filter(item => item.done).length, total: count }], state: {} };
}`;
  const reviews = [];
  const { app, api, add, settled } = await setup(t, request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'tracker_systems') return { systems: [{ key: 'relics', title: 'Relics', covers: 'Every relic.' }], notes: [] };
    if (schema === 'tracker_system') return { fields: 'After the header: a count, then an ID and a found flag per relic.', names: '', tables: [{ key: 'relics', title: 'Relics', rows }], sources: [], notes: [] };
    if (schema === 'tracker_part') return { reader: part, notes: [] };
    if (schema === 'tracker_review') { reviews.push(JSON.parse(request.input[0].content)); return { ok: true, problems: [] }; }
    return fullBuild(request, 1, []);
  }, {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), save);
    }, shared: save });
  const campaign = await add('Lanternfall');
  const build = await settled(campaign);
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.equal(build.complete, true, 'verified and complete');
  assert.match(reviews[0].research, /1500 entries/u);
  assert.equal(reviews[0].reading.lists[0].entries, count);
  assert.equal(reviews[0].reading.lists[0].items.length, count, 'the check sees every entry');
  const folder = join(app.db.setting('guide.tracker.appFolder'), 'lanternfall');
  assert.equal(JSON.parse(await readFile(join(folder, 'parts', 'relics.tables.json'), 'utf8'))[0].rows.length, count);
  await app.trackers.scan();
  assert.deepEqual(await app.trackers.scan(), [{ id: 'lanternfall', ok: true }]);
  const relics = (await api('checklist.summary', { campaign })).lists.find(list => list.title === 'Relics');
  assert.deepEqual([relics.done, relics.total], [500, count], 'the whole tracker reads every relic, named from the table');
});

test('a part the quick research could not complete gets a deeper search, told what was missing, before it is given up', async t => {
  const count = 900, save = Buffer.alloc(6 + count * 3);
  save.write('LNTB', 0, 'latin1'); save.writeUInt16LE(count, 4);
  for (let i = 0; i < count; i++) { save.writeUInt16LE(2000 + i, 6 + i * 3); save[6 + i * 3 + 2] = i % 2; }
  const rows = Array.from({ length: count }, (_, i) => ({ id: String(2000 + i), name: 'Charm of the ' + ['north', 'south', 'east', 'west', 'tide'][i % 5] + ' ' + (Math.floor(i / 5) + 1), area: 'Ward ' + (i % 9 + 1) }));
  const part = `function read(files, tools) {
  const b = files[Object.keys(files)[0]];
  const count = b[4] | (b[5] << 8);
  const names = new Map(tools.tables.charms.map(row => [row.id, row]));
  const items = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 3, id = String(b[at] | (b[at + 1] << 8)), row = names.get(id);
    items.push({ key: 'charm-' + id, name: row ? row.name : id, number: i + 1, area: row ? row.area : null, detail: null, done: b[at + 2] === 1 });
  }
  return { save: { slot: 'profile1.dat' }, lists: [{ key: 'charms', title: 'Charms', shape: 'find', items }],
    totals: [{ key: 'charms', title: 'Charms', area: null, done: items.filter(item => item.done).length, total: count }], state: {} };
}`;
  const research = [];
  const { app, api, add, settled } = await setup(t, request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'tracker_systems') return { systems: [{ key: 'charms', title: 'Charms', covers: 'Every charm.' }], notes: [] };
    if (schema === 'tracker_system') {
      const asked = JSON.parse(request.input[0].content);
      research.push({ missing: asked.missing ?? null, instructions: request.instructions, effort: request.effort });
      return { fields: 'After the header: a count, then an ID and a found flag per charm.', names: '',
        tables: [{ key: 'charms', title: 'Charms', rows: asked.missing ? rows : rows.slice(0, 40) }], sources: [], notes: [] };
    }
    if (schema === 'tracker_part') return { reader: part, notes: [] };
    if (schema === 'tracker_review') {
      const named = JSON.parse(request.input[0].content).research.includes(count + ' entries');
      return named ? { ok: true, problems: [] } : { ok: false, problems: ['Most charms show only an ID number: the names table is incomplete.'] };
    }
    return fullBuild(request, 1, []);
  }, {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), save);
    }, shared: save });
  const campaign = await add('Lanternfall');
  const build = await settled(campaign);
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.equal(build.complete, true, 'the part passed after the deeper search');
  assert.equal(research.length, 2, 'quick research first, then one deeper search');
  assert.equal(research[0].missing, null);
  assert.match(research[0].instructions, /Answer within a few minutes/u);
  assert.match(research[1].missing, /ID instead of the game's name|names table is incomplete/u, 'the deeper search is told what was missing');
  assert.doesNotMatch(research[1].instructions, /Answer within a few minutes/u);
  assert.match(research[1].instructions, /Search thoroughly/u);
  await app.trackers.scan();
  assert.deepEqual(await app.trackers.scan(), [{ id: 'lanternfall', ok: true }]);
  const summary = await api('checklist.summary', { campaign });
  const charms = summary.lists.find(list => list.title === 'Charms');
  assert.ok(charms, JSON.stringify(summary.lists.map(list => list.title)));
  assert.deepEqual([charms.done, charms.total], [count / 2, count]);
});

function charmSave(count) {
  const save = Buffer.alloc(6 + count * 3);
  save.write('LNTB', 0, 'latin1'); save.writeUInt16LE(count, 4);
  for (let i = 0; i < count; i++) { save.writeUInt16LE(3000 + i, 6 + i * 3); save[6 + i * 3 + 2] = i % 2; }
  return save;
}
const charmPart = `function read(files, tools) {
  const b = files[Object.keys(files)[0]];
  const count = b[4] | (b[5] << 8);
  const names = new Map(tools.tables.charms.map(row => [row.id, row]));
  const items = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 3, id = String(b[at] | (b[at + 1] << 8)), row = names.get(id);
    items.push({ key: 'charm-' + id, name: row ? row.name : id, number: i + 1, area: null, detail: null, done: b[at + 2] === 1 });
  }
  return { save: { slot: 'profile1.dat' }, lists: [{ key: 'charms', title: 'Charms', shape: 'find', items }],
    totals: [{ key: 'charms', title: 'Charms', area: null, done: items.filter(item => item.done).length, total: count }], state: {} };
}`;
const charmFolder = save => async documents => {
  const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
  await mkdir(saves, { recursive: true });
  await writeFile(join(saves, 'profile1.dat'), save);
};

test('a long research answer that comes back as more than one message is read from its finished message', async t => {
  const count = 60, save = charmSave(count);
  const rows = Array.from({ length: count }, (_, i) => ({ id: String(3000 + i), name: 'Tide charm ' + (i + 1), area: '' }));
  const finished = { fields: 'After the header: a count, then an ID and a found flag per charm.', names: '',
    tables: [{ key: 'charms', title: 'Charms', rows }], sources: [], notes: [] };
  const note = { fields: 'Still searching.', names: '', tables: [], sources: [], notes: [] };
  const message = value => ({ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] });
  const { settled, add } = await setup(t, request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'tracker_systems') return { systems: [{ key: 'charms', title: 'Charms', covers: 'Every charm.' }], notes: [] };
    if (schema === 'tracker_system') return { $reply: { text: JSON.stringify(note) + JSON.stringify(finished),
      response: { status: 'completed', output: [{ type: 'reasoning' }, message(note), { type: 'web_search_call' }, message(finished)] } } };
    if (schema === 'tracker_part') return { reader: charmPart, notes: [] };
    if (schema === 'tracker_review') return JSON.parse(request.input[0].content).research.includes(count + ' entries') ?
      { ok: true, problems: [] } : { ok: false, problems: ['Most charms show only an ID number.'] };
    return fullBuild(request, 1, []);
  }, { before: charmFolder(save), shared: save });
  const build = await settled(await add('Lanternfall'));
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.equal(build.complete, true, 'the part was written from the finished message');
  assert.deepEqual(build.skipped, []);
});

test('a part whose research answer cannot be read is set aside, and the parts after it are still built', async t => {
  const count = 40, save = charmSave(count);
  const asked = [];
  const countPart = `function read(files) {
  const b = files[Object.keys(files)[0]];
  const count = b[4] | (b[5] << 8);
  return { save: { slot: 'profile1.dat' }, lists: [], totals: [{ key: 'seen', title: 'Charms seen', area: null, done: count, total: count }], state: {} };
}`;
  const { app, settled, add } = await setup(t, request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'tracker_systems') return { systems: [{ key: 'charms', title: 'Charms', covers: 'Every charm.' },
      { key: 'seen', title: 'Charms seen', covers: 'How many charms the save holds.' }], notes: [] };
    const system = schema === 'tracker_system' || schema === 'tracker_part' ? JSON.parse(request.input[0].content).system?.key : null;
    if (schema === 'tracker_system') {
      asked.push(system);
      if (system === 'charms') return 'Searching the save editor sources for the charm table';
      return { fields: 'A count after the header.', names: '', tables: [], sources: [], notes: [] };
    }
    if (schema === 'tracker_part') return { reader: system === 'seen' ? countPart : charmPart, notes: [] };
    if (schema === 'tracker_review') return { ok: true, problems: [] };
    return fullBuild(request, 1, []);
  }, { before: charmFolder(save), shared: save });
  const build = await settled(await add('Lanternfall'));
  assert.notEqual(build.state, 'failed', JSON.stringify(build));
  assert.deepEqual(build.skipped, ['Charms'], 'the unreadable part is named as skipped');
  assert.equal(asked.filter(key => key === 'charms').length, 4,
    'a quick search and one deeper search, the same once more in the automatic second pass, then it is set aside for good');
  assert.ok(asked.includes('seen'), 'the part after it was still researched');
  const row = app.db.all("SELECT value FROM meta WHERE key LIKE 'guide.tracker.build.%'").map(entry => JSON.parse(entry.value))[0];
  assert.equal(row.doneParts.includes('seen'), true, JSON.stringify(row.doneParts));
  assert.equal(row.unreadableReply.part, 'charms');
  assert.equal(row.unreadableReply.chars, 'Searching the save editor sources for the charm table'.length, 'what the reply looked like is kept');
  assert.match(row.skippedParts[0].problem, /could not be read/u);
});

test('a build that skipped parts goes round once more by itself: finished parts are checked again, skipped ones tried again', async t => {
  const count = 40, save = charmSave(count);
  const rows = Array.from({ length: count }, (_, i) => ({ id: String(3000 + i), name: 'Reef charm ' + (i + 1), area: '' }));
  const countPart = `function read(files) {
  const b = files[Object.keys(files)[0]];
  const count = b[4] | (b[5] << 8);
  return { save: { slot: 'profile1.dat' }, lists: [], totals: [{ key: 'seen', title: 'Charms seen', area: null, done: count, total: count }], state: {} };
}`;
  const asked = [], reviewed = [];
  const { api, settled, add } = await setup(t, request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'tracker_systems') return { systems: [{ key: 'seen', title: 'Charms seen', covers: 'How many charms the save holds.' },
      { key: 'charms', title: 'Charms', covers: 'Every charm.' }], notes: [] };
    const content = ['tracker_system', 'tracker_part', 'tracker_review'].includes(schema) ? JSON.parse(request.input[0].content) : null;
    if (schema === 'tracker_system') {
      asked.push(content.system.key);
      if (content.system.key === 'charms' && asked.filter(key => key === 'charms').length <= 2) return 'Still searching for the charm table';
      return { fields: 'After the header: a count, then an ID and a found flag per charm.', names: '',
        tables: content.system.key === 'charms' ? [{ key: 'charms', title: 'Charms', rows }] : [], sources: [], notes: [] };
    }
    if (schema === 'tracker_part') return { reader: content.system.key === 'seen' ? countPart : charmPart, notes: [] };
    if (schema === 'tracker_review') { reviewed.push({ key: content.system.key, research: content.research }); return { ok: true, problems: [] }; }
    return fullBuild(request, 1, []);
  }, { before: charmFolder(save), shared: save });
  const campaign = await add('Lanternfall');
  await settled(campaign);
  let build;
  for (let tries = 0; tries < 500; tries++) {
    ({ build } = await api('guide.trackerBuild', { campaign }));
    if (build.state === 'ready' && !build.skipped.length) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.deepEqual(build.skipped, [], 'the part skipped on the first pass was built on the second, with no Retry pressed');
  assert.deepEqual(build.followed.sort(), ['Charms', 'Charms seen']);
  assert.equal(build.complete, true);
  assert.ok(reviewed.some(row => row.key === 'seen' && /checked again/u.test(row.research)), 'the part finished on the first pass was checked again');
  await new Promise(resolve => setTimeout(resolve, 100));
  const before = asked.length;
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(asked.length, before);
  assert.equal((await api('guide.trackerBuild', { campaign })).build.state, 'ready');
});

function closedSaveBuild(t, { firstOpens = false } = {}) {
  const save = charmSave(20), asked = [];
  const closedPart = `function read(files) {
  return { save: { slot: 'profile1.dat' }, lists: [], totals: [{ key: 'undecoded', title: 'Undecoded', area: null, done: 0, total: 1 }], state: {} };
}`;
  const countPart = `function read(files) {
  const b = files[Object.keys(files)[0]];
  const count = b[4] | (b[5] << 8);
  return { save: { slot: 'profile1.dat' }, lists: [], totals: [{ key: 'seen', title: 'Charms seen', area: null, done: count, total: count }], state: {} };
}`;
  const systems = [{ key: 'seen', title: 'Charms seen', covers: 'How many charms.' }, { key: 'wards', title: 'Wards', covers: 'Every ward.' },
    { key: 'tides', title: 'Tides', covers: 'Every tide.' }];
  return setup(t, request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'tracker_systems') return { systems, notes: [] };
    const content = ['tracker_system', 'tracker_part', 'tracker_review'].includes(schema) ? JSON.parse(request.input[0].content) : null;
    if (schema === 'tracker_system') { asked.push(content.system.key); return { fields: 'Somewhere in the payload.', names: '', tables: [], sources: [], notes: [] }; }
    const opens = firstOpens && content?.system.key === 'seen';
    if (schema === 'tracker_part') return { reader: opens ? countPart : closedPart, notes: [] };
    if (schema === 'tracker_review') return opens ? { ok: true, saveFallsShort: false, saveNotOpened: false, problems: [] } :
      { ok: false, saveFallsShort: false, saveNotOpened: true, problems: ['The file is compressed and the part never decoded it; it read only a marker.'] };
    return fullBuild(request, 1, []);
  }, { before: charmFolder(save), shared: save }).then(made => ({ ...made, asked }));
}

test('saves no part can open stop the build after the first part, saying why, instead of researching every part', async t => {
  const { settled, add, asked, calls } = await closedSaveBuild(t);
  const build = await settled(await add('Lanternfall'));
  assert.equal(build.state, 'unreadable', JSON.stringify(build));
  assert.match(build.detail, /could not be opened yet: .*compressed/u);
  assert.deepEqual([...new Set(asked)], ['seen'], 'the parts after the first are never researched');
  assert.equal(asked.length, 2, 'the first part had its quick and its deeper search first');
  const reviews = calls.filter(call => call.jsonSchema?.name === 'tracker_review');
  assert.match(reviews[0].instructions, /saveNotOpened/u, 'the check is asked whether the file was opened');
});

test('once one part has read the save, a later part that cannot open it is only skipped, and the build carries on', async t => {
  const { settled, add, asked } = await closedSaveBuild(t, { firstOpens: true });
  const build = await settled(await add('Lanternfall'));
  assert.notEqual(build.state, 'unreadable', JSON.stringify(build));
  assert.ok(asked.includes('tides'), 'the last part was still researched');
  assert.ok(build.followed.includes('Charms seen'), JSON.stringify(build));
  assert.ok(build.skipped.includes('Wards') && build.skipped.includes('Tides'), JSON.stringify(build.skipped));
});
test('a part that reads its system correctly but not all of it is followed, with what it does not read named', async t => {
  const save = charmSave(30), asked = [];
  const rows = Array.from({ length: 30 }, (_, i) => ({ id: String(3000 + i), name: 'Ember charm ' + (i + 1), area: '' }));
  const wardPart = `function read(files) {
  return { save: { slot: 'profile1.dat' }, lists: [], totals: [{ key: 'wards', title: 'Wards', area: null, done: 99, total: 3 }], state: {} };
}`;
  const { app, settled, add } = await setup(t, request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'tracker_systems') return { systems: [{ key: 'charms', title: 'Charms', covers: 'Every charm, and each charm\'s upgrade rank.' },
      { key: 'wards', title: 'Wards', covers: 'Every ward.' }], notes: [] };
    const content = ['tracker_system', 'tracker_part', 'tracker_review'].includes(schema) ? JSON.parse(request.input[0].content) : null;
    if (schema === 'tracker_system') {
      asked.push(content.system.key);
      return { fields: 'After the header: a count, then an ID and a found flag per charm.', names: '',
        tables: content.system.key === 'charms' ? [{ key: 'charms', title: 'Charms', rows }] : [], sources: [], notes: [] };
    }
    if (schema === 'tracker_part') return { reader: content.system.key === 'charms' ? charmPart : wardPart, notes: [] };
    if (schema === 'tracker_review') return content.system.key === 'charms' ?
      { ok: false, saveFallsShort: false, saveNotOpened: false, readingCorrect: true, notCovered: ['Charm upgrade ranks'],
        problems: ['Upgrade ranks are not read.'] } :
      { ok: false, saveFallsShort: false, saveNotOpened: false, readingCorrect: false, notCovered: [],
        problems: ['Shows 99 of 3 wards; the count is wrong.'] };
    return fullBuild(request, 1, []);
  }, { before: charmFolder(save), shared: save });
  await settled(await add('Lanternfall'));
  let row;
  for (let tries = 0; tries < 500; tries++) {
    row = app.db.all("SELECT value FROM meta WHERE key LIKE 'guide.tracker.build.%'").map(entry => JSON.parse(entry.value))[0];
    if (row.state === 'ready' && row.autoPass === 'done') break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(row.state, 'ready', JSON.stringify(row));
  assert.ok(row.doneParts.includes('charms'), 'the part that reads charms right is kept: ' + JSON.stringify(row.doneParts));
  assert.deepEqual(row.skippedParts.map(part => part.key), ['wards'], 'the part that reads wrongly is still skipped');
  assert.deepEqual(row.partial.charms.notCovered, ['Charm upgrade ranks']);
  assert.match(row.detail, /Not followed yet: Wards\./u);
  assert.match(row.detail, /Partly followed: Charms \(not yet: Charm upgrade ranks\)/u);
});
test('a finished tracker checks itself for gaps, rebuilds a part that stopped reading the save, and says when it is verified', async t => {
  const reviews = [];
  const { app, add, calls, settled, restart } = await setup(t, (request, round) => fullBuild(request, round, reviews), {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(2));
    } });
  const campaign = await add('Lanternfall');
  let build = await settled(campaign);
  assert.ok(build.verified, 'a finished build is checked');
  assert.equal(build.complete, false, 'not complete while a part is skipped');
  const key = app.db.all('SELECT key FROM meta WHERE key LIKE ?', 'guide.tracker.build.%')[0].key;
  const { verified, ...older } = app.db.setting(key);
  app.db.set(key, older);
  const part = join(app.db.setting('guide.tracker.appFolder'), 'lanternfall', 'parts', 'relics.js');
  await writeFile(part, 'function read(files, tools) { throw "damaged"; }');
  const relicParts = () => calls.filter(call => call.jsonSchema?.name === 'tracker_part' && JSON.parse(call.input[0].content).system.key === 'relics').length;
  const before = relicParts();
  const reopened = await restart();
  for (let tries = 0; tries < 800; tries++) {
    ({ build } = await reopened.api('guide.trackerBuild', { campaign }));
    if (build.verified && !['locating', 'researching', 'writing', 'testing', 'verifying'].includes(build.state)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(build.verified, JSON.stringify(build));
  assert.ok(relicParts() > before, 'the damaged part was found and written again');
  assert.deepEqual(build.followed, ['Relics'], JSON.stringify({ state: build.state, skipped: build.skipped, verified: build.verified, line: build.line }));
  assert.doesNotMatch(await readFile(part, 'utf8'), /damaged/u);
});

test('an app restart partway through a full build carries on from the next system and keeps the parts already written', async t => {
  const reviews = [];
  let hold = null;
  const { api, add, calls, settled, restart } = await setup(t, (request, round) => {
    if (request.jsonSchema?.name === 'tracker_system' && JSON.parse(request.input[0].content).system.key === 'profile' && !hold)
      return new Promise((resolve, reject) => { hold = reject; });
    return fullBuild(request, round, reviews);
  }, {
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(2));
    } });
  const campaign = await add('Lanternfall');
  for (let tries = 0; !hold && tries < 500; tries++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(hold, 'the build reached the second system');
  const before = (await api('guide.trackerBuild', { campaign })).build;
  assert.ok(before.percent > 0 && before.percent < 100);
  const closing = restart();
  hold(Object.assign(new Error('The connection was interrupted.'), { code: 'stream_interrupted' }));
  const reopened = await closing;
  let build;
  for (let tries = 0; tries < 500; tries++) {
    ({ build } = await reopened.api('guide.trackerBuild', { campaign }));
    if (!['locating', 'researching', 'writing', 'testing', 'verifying', 'failed'].includes(build.state)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.deepEqual(build.systems, ['Relics', 'Profile']);
  const named = name => calls.filter(call => call.jsonSchema?.name === name);
  assert.equal(named('tracker_save_location').length, 1, 'where the saves are is not looked up again');
  assert.equal(named('tracker_container').length, 1, 'the format is not researched again');
  assert.equal(named('tracker_systems').length, 1, 'the plan is kept');
  assert.equal(named('tracker_part').filter(call => JSON.parse(call.input[0].content).system.key === 'relics').length, 2,
    'the finished relics part is not written again');
  assert.equal(named('tracker_system').filter(call => { const asked = JSON.parse(call.input[0].content); return asked.system.key === 'profile' && !asked.missing; }).length, 3,
    'the system cut off is started again');
  await reopened.app.trackers.scan();
  assert.deepEqual(await reopened.app.trackers.scan(), [{ id: 'lanternfall', ok: true }]);
  const relics = (await reopened.api('checklist.summary', { campaign })).lists.find(list => list.title === 'Relics');
  assert.deepEqual([relics.done, relics.total], [2, 3]);
});

function zip(entries) {
  const locals = [], central = [];
  let offset = 0;
  for (const { name, data, deflate } of entries) {
    const packed = deflate ? deflateRawSync(data) : data, title = Buffer.from(name);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(deflate ? 8 : 0, 8);
    head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(title.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(title.length, 28); entry.writeUInt32LE(offset, 42);
    locals.push(head, title, packed); central.push(entry, title);
    offset += 30 + title.length + packed.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('with no save yet, a save shared online for the game is downloaded, unpacked in memory and used, then the player\'s own confirms it', async t => {
  const reviews = [];
  const archive = zip([{ name: 'Lanternfall 100%/readme.txt', data: Buffer.from('All relics.') },
    { name: 'Lanternfall 100%/76561190000000000/profile1.dat', data: lanternSave(3), deflate: true }]);
  const { app, api, add, calls, documents, settled } = await setup(t, (request, round) => request.jsonSchema?.name === 'tracker_sample_save'
    ? { saves: [{ title: 'Broken link', url: 'https://saves.example/gone.zip', version: '1.2', complete: true, why: '' },
      { title: 'Lanternfall 100% save', url: 'https://saves.example/lanternfall-100.zip', version: '1.2', complete: true, why: 'all relics' }], notes: [] }
    : fullBuild(request, round, reviews), { downloads: { 'saves.example': { '/lanternfall-100.zip': archive } } });
  const campaign = await add('Lanternfall');
  const build = await settled(campaign);
  assert.equal(build.state, 'waiting', JSON.stringify(build));
  assert.equal(build.sample.url, 'https://saves.example/lanternfall-100.zip');
  assert.match(reviews[0].saveIs, /shared online \(described as complete, version 1\.2\)/u);
  assert.deepEqual(reviews[0].reading.lists[0].items, ['[x] Brass Key', '[x] Moth Lantern', '[x] Tide Bell'], 'the reading came from the downloaded save');
  assert.equal(calls.some(call => call.jsonSchema?.name === 'tracker_reader'), false, 'no starter reader is needed');
  const trackerFolder = join(app.db.setting('guide.tracker.appFolder'), 'lanternfall');
  const { readdir } = await import('node:fs/promises');
  assert.deepEqual((await readdir(trackerFolder)).sort(), ['check-save', 'parts', 'reader.js', 'tracker.json']);
  assert.deepEqual(await readFile(join(trackerFolder, 'check-save', '0.bin')), lanternSave(3));
  assert.deepEqual(JSON.parse(await readFile(join(trackerFolder, 'check-save', 'files.json'), 'utf8')).map(file => file.name), ['profile1.dat']);
  const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
  await mkdir(saves, { recursive: true });
  await writeFile(join(saves, 'profile1.dat'), lanternSave(1));
  await app.trackers.scan();
  assert.deepEqual(await app.trackers.scan(), [{ id: 'lanternfall', ok: true }]);
  assert.equal((await settled(campaign, ['locating', 'researching', 'writing', 'testing', 'repairing', 'waiting'])).state, 'ready');
});

test('with an early save of the player\'s own, parts are checked on a 100% save found online, must read both, and the kept copy goes once complete', async t => {
  const reviews = [];
  const archive = zip([{ name: 'Lanternfall 100%/profile1.dat', data: lanternSave(3) }]);
  const { app, add, settled } = await setup(t, (request, round) => {
    const name = request.jsonSchema?.name;
    if (name === 'tracker_sample_save') return { saves: [{ title: 'Lanternfall 100% save', url: 'https://saves.example/full.zip', version: '1.2', complete: true, why: '' }], notes: [] };
    if (name === 'tracker_systems') return { systems: [plan.systems[0]], notes: [] };
    return fullBuild(request, round, reviews);
  }, {
    downloads: { 'saves.example': { '/full.zip': archive } },
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(0));
    } });
  const campaign = await add('Lanternfall');
  const build = await settled(campaign);
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.equal(build.complete, true);
  assert.match(reviews[0].saveIs, /shared online \(described as complete/u, 'written and checked on the 100% save');
  assert.deepEqual(reviews[0].reading.lists[0].items, ['[x] Brass Key', '[x] Moth Lantern', '[x] Tide Bell']);
  assert.match(reviews[0].alsoRead.saveIs, /player's own/u, 'and the check sees what it read from the player\'s save too');
  assert.equal(JSON.stringify(reviews[0].alsoRead.reading).includes('[x]'), false, 'the player\'s early save has nothing found');
  const { readdir } = await import('node:fs/promises');
  assert.deepEqual((await readdir(join(app.db.setting('guide.tracker.appFolder'), 'lanternfall'))).sort(), ['parts', 'reader.js', 'tracker.json']);
});

test('re-checking all parts checks each finished part again on a 100% save, keeps those that pass and rebuilds those that fail', async t => {
  const reviews = [];
  let offer = true, reject = 0;
  const archive = zip([{ name: 'Lanternfall 100%/profile1.dat', data: lanternSave(3) }]);
  const { app, api, add, calls, settled, restart } = await setup(t, (request, round) => {
    const name = request.jsonSchema?.name;
    if (name === 'tracker_sample_save') return offer ? { saves: [{ title: 'Lanternfall 100% save', url: 'https://saves.example/full.zip', version: '1.2', complete: true, why: '' }], notes: [] } : { saves: [], notes: [] };
    if (name === 'tracker_systems') return { systems: [plan.systems[0]], notes: [] };
    if (name === 'tracker_review' && reject > 0) { reject--; reviews.push(JSON.parse(request.input[0].content)); return { ok: false, problems: ['Relic flags sit two bytes later on this save.'] }; }
    return fullBuild(request, round, reviews);
  }, {
    downloads: { 'saves.example': { '/full.zip': archive } },
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(0));
    } });
  const campaign = await add('Lanternfall');
  let build = await settled(campaign);
  assert.equal(build.complete, true, JSON.stringify(build));
  const written = () => calls.filter(call => call.jsonSchema?.name === 'tracker_part').length;
  offer = true;
  const parts = written(), checks = reviews.length;
  await api('guide.trackerBuild.recheck', { campaign });
  build = await settled(campaign);
  assert.equal(build.complete, true, JSON.stringify(build));
  assert.equal(written(), parts, 'a part that passes is not written again');
  assert.equal(reviews.length, checks + 1);
  assert.match(reviews.at(-1).saveIs, /shared online \(described as complete/u, 'checked again on the 100% save');
  assert.match(reviews.at(-1).alsoRead.saveIs, /player's own/u);
  const key = app.db.all('SELECT key FROM meta WHERE key LIKE ?', 'guide.tracker.build.%')[0].key;
  app.db.set(key, { ...app.db.setting(key), reviewer: 3 });
  reject = 1;
  const before = written();
  const reopened = await restart();
  for (let tries = 0; tries < 500 && !reopened.app.db.setting(key).recheck?.length && reopened.app.db.setting(key).reviewer === 3; tries++)
    await new Promise(resolve => setTimeout(resolve, 5));
  build = await settled(campaign);
  assert.equal(build.complete, true, JSON.stringify(build));
  assert.ok(written() > before, 'the part that failed its re-check was written again');
  assert.equal(reopened.app.db.setting(key).reviewer, 4);
});

test('a zip is unpacked safely, the parts of a reader join without clashing, and readings show their own problems', async () => {
  const files = unzip(zip([{ name: 'a/save1.sav', data: Buffer.from('one') }, { name: 'b/save2.sav', data: Buffer.from('two two'), deflate: true }]));
  assert.deepEqual(files.map(file => [file.name, file.bytes.toString()]), [['save1.sav', 'one'], ['save2.sav', 'two two']]);
  assert.equal(unzip(Buffer.from('not a zip at all, just some bytes here')), null);
  const joined = combineParts('Lanternfall', [{ key: 'a', source: 'function read(files, tools) { return { lists: [{ key: "x", title: "A", shape: "find", items: [{ key: "1", name: "Bell", done: true }] }], state: { n: 1 } }; }' },
    { key: 'b', source: 'function read(files, tools) { return { lists: [{ key: "x", title: "B", shape: "find", items: [{ key: "1", name: "Key", done: false }] }], state: 2 }; }' }]);
  assert.match(joined, /function read\(files, tools\)/u);
  const layout = readLayout(new Function(joined + '; return read({}, {});')());
  assert.deepEqual(layout.lists.map(list => list.key), ['a:x', 'b:x']);
  assert.deepEqual(layout.state, { a: { n: 1 }, b: 2 });
  assert.deepEqual(readingProblems({ lists: [{ key: 'k', title: 'K', items: [{ name: '12', done: true }, { name: '0x1F', done: false }, { name: 'Bell', done: true }] }],
    totals: [{ key: 'k', title: 'K', done: 1, total: 5 }] }), ['2 of 3 entries have an ID instead of the game\'s name.', 'The total "K" says 1 of 5, but its list has 2 of 3.']);
});
test('on a server with no games of its own, the owner\'s PC joins through his game helper like any player\'s', async t => {
  const { app, api, profile } = await setup(t, request => research(request) ?? fullBuild(request, 2, []),
    { extra: { gameDevice: undefined, remoteDevices: { wait: 50 } } });
  assert.deepEqual(await api('guide.device.report', { probe: true }), { use: true }, 'the owner is asked for his helper too');
  const reported = await api('guide.device.report', { report: { label: 'Game helper on OWNERPC',
    apps: [{ appId: '4410', build: '12', dlc: [] }], installs: { 4410: 'G:\\Steam\\steamapps\\common\\Lanternfall' },
    places: { documents: 'D:\\Owner\\Documents', steamAccounts: [{ account: '123', id64: '76561197960265851' }] } } });
  assert.deepEqual(reported, { use: true, label: 'Game helper on OWNERPC', games: 1 });
  const listed = await api('guide.installed', {});
  assert.equal(listed.device, 'Your PC');
  assert.ok(listed.games.some(row => row.title === 'Lanternfall'));
  assert.ok(app.playerTrackers.get(profile.id), 'the owner gets his own save watcher, fed by his helper');
});

test('another player\'s PC, through their game helper: their games, their own tracker from copies of their saves', async t => {
  const answer = request => request.jsonSchema?.name === 'tracker_save_location' ? { locations: [{ base: 'documents',
    path: 'My Games\\Lanternfall\\{steamId64}', files: ['profile*.dat'], why: '' }], sources: [], notes: [] }
    : research(request) ?? fullBuild(request, 2, []);
  const { app, profile } = await setup(t, answer, { extra: { remoteDevices: { wait: 50 } } });
  const player = app.db.register('Second player', 'fixture-passphrase-two', profile.id);
  const theirs = await demoClient(app, { name: 'Second player', passphrase: 'fixture-passphrase-two' });
  const gate = app.queue.gate.forPlayer(player.id), details = await gate.approvalDetails();
  if (details) await gate.approve(details, new AbortController().signal);
  assert.deepEqual(await theirs('guide.installed', {}), { device: null, games: [] });
  assert.deepEqual(await theirs('guide.device.report', { probe: true }), { use: true });
  const documents = 'D:\\Players\\Second\\Documents';
  const reported = await theirs('guide.device.report', { report: { label: 'Game helper on SECONDPC',
    apps: [{ appId: '4410', build: '12', dlc: [] }], installs: { 4410: 'D:\\Steam\\steamapps\\common\\Lanternfall' },
    places: { documents, steamAccounts: [{ account: '123', id64: '76561197960265851' }] } } });
  assert.deepEqual(reported, { use: true, label: 'Game helper on SECONDPC', games: 1 });
  const listed = await theirs('guide.installed', {});
  assert.equal(listed.device, 'Your PC');
  const game = listed.games.find(row => row.title === 'Lanternfall');
  const { id: campaign } = await theirs('guide.create', { name: game.title, region: 'Start of the game', identification: game.id,
    resumeExisting: true, identity: { title: game.title, release: game.release, platform: game.platforms[0], edition: game.edition,
      launcher: 'Steam', patch: 'Steam build 12', difficulty: 'Unknown', dlc: [], mods: [] } });
  let build;
  for (let tries = 0; tries < 500; tries++) {
    ({ build } = await theirs('guide.trackerBuild', { campaign }));
    if (build && !['locating', 'researching', 'writing', 'testing', 'verifying'].includes(build.state)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(build?.state, 'waiting', JSON.stringify(build));
  const { saves } = await theirs('guide.device.watch', {});
  assert.deepEqual(saves.map(row => [row.tracker, row.folders, row.files]),
    [['lanternfall', [documents + '\\My Games\\Lanternfall\\76561197960265851'], ['profile*.dat']]]);
  const watched = app.playerTrackers.get(player.id);
  assert.ok(watched, 'the player has their own save watcher');
  assert.deepEqual(await watched.host.scan(), [], 'nothing to read before the first copy');
  await theirs('guide.device.save', { tracker: 'lanternfall', signature: 'one',
    files: [{ name: 'profile1.dat', modified: Date.parse('2026-12-04T10:00:00Z'), data: lanternSave(1).toString('base64') }] });
  assert.equal((await theirs('guide.device.watch', {})).saves[0].have, 'one');
  await watched.host.scan();
  assert.deepEqual(await watched.host.scan(), [{ id: 'lanternfall', ok: true }]);
  const relics = (await theirs('checklist.summary', { campaign })).lists.find(list => list.title === 'Relics');
  assert.deepEqual([relics.done, relics.total], [1, 3]);
  assert.equal(app.db.setting('guide.tracker.build.' + app.db.campaign(player.id, campaign).game), null);
  await assert.rejects(theirs('guide.device.save', { tracker: 'other-game', files: [{ name: 'a.sav', modified: 1, data: '' }] }),
    /no tracker for you/u);
  const folder = app.db.setting('guide.tracker.appFolder.' + player.id);
  const mirror = join(folder, '..', '..', 'player-saves', player.id, 'emberfall');
  const theirFolder = documents + '\\My Games\\Emberfall';
  await mkdir(join(folder, 'emberfall'), { recursive: true });
  await writeFile(join(folder, 'emberfall', 'reader.js'), 'function read(files, tools) { const bytes = Object.values(files)[0]; ' +
    'return { layout: "game-guide-tracker/1", game: { title: "Emberfall" }, lists: [{ key: "torches", title: "Torches", shape: "find", ' +
    'items: [{ key: "t1", name: "North torch", done: bytes[0] === 1 }, { key: "t2", name: "South torch", done: false }] }] }; }');
  await writeFile(join(folder, 'emberfall', 'tracker.json'), JSON.stringify({ title: 'Emberfall',
    save: { folders: [mirror], files: ['ember*.sav'] }, device: { folders: [theirFolder] } }));
  const handMade = (await theirs('guide.device.watch', {})).saves.find(row => row.tracker === 'emberfall');
  assert.deepEqual([handMade?.folders, handMade?.files], [[theirFolder], ['ember*.sav']]);
  await theirs('guide.device.save', { tracker: 'emberfall', signature: 'e1',
    files: [{ name: 'ember1.sav', modified: Date.parse('2026-12-04T11:00:00Z'), data: Buffer.from([1]).toString('base64') }] });
  await assert.rejects(theirs('guide.device.save', { tracker: 'emberfall', files: [{ name: 'other.dat', modified: 1, data: 'AA==' }] }),
    /invalid file/u, 'only files named like the tracker\'s saves');
  await watched.host.scan();
  assert.deepEqual((await watched.host.scan()).find(row => row.id === 'emberfall'), { id: 'emberfall', ok: true });
  const index = JSON.parse(await readFile(join(folder, 'Index.json'), 'utf8'));
  assert.equal(index.emberfall.status, 'ready');
  await mkdir(join(folder, 'loose'), { recursive: true });
  await writeFile(join(folder, 'loose', 'tracker.json'), JSON.stringify({ title: 'Loose', save: { folders: [mirror], files: ['*.sav'] } }));
  assert.equal((await theirs('guide.device.watch', {})).saves.some(row => row.tracker === 'loose'), false);
});

test('a player\'s tracker reads the copy their helper sent wherever the app now runs, and gets the name of the save folder on their PC', async t => {
  const { app, profile } = await setup(t, request => research(request) ?? fullBuild(request, 2, []), { extra: { remoteDevices: { wait: 50 } } });
  const player = app.db.register('Second player', 'fixture-passphrase-two', profile.id);
  const theirs = await demoClient(app, { name: 'Second player', passphrase: 'fixture-passphrase-two' });
  await theirs('guide.device.report', { report: { label: 'Game helper on SECONDPC', apps: [], installs: {},
    places: { documents: 'D:\\Players\\Second\\Documents', steamAccounts: [] } } });
  const folder = app.db.setting('guide.tracker.appFolder.' + player.id);
  await mkdir(join(folder, 'duskmere'), { recursive: true });
  await writeFile(join(folder, 'duskmere', 'reader.js'), 'function read(files, tools) { return { layout: "game-guide-tracker/1", ' +
    'game: { title: "Duskmere" }, lists: [{ key: "bells", title: "Bells", shape: "find", items: [{ key: "b1", name: "Chapel bell", ' +
    'done: Object.values(files)[0][0] === 1 }, { key: "b2", name: "Profile bell", done: tools.sourceFolderLeaf === "Profile 7" }] }] }; }');
  await writeFile(join(folder, 'duskmere', 'tracker.json'), JSON.stringify({ title: 'Duskmere',
    save: { folders: ['Z:\\Old machine\\player-saves\\duskmere'], files: ['dusk*.sav'], sourceFolderLeaf: true },
    device: { folders: ['D:\\Players\\Second\\Documents\\Duskmere\\*'] } }));
  const send = async (signature, folderLeaf) => {
    const { transfer } = await theirs('guide.device.save', { tracker: 'duskmere', signature, step: 'start', folderLeaf,
      files: [{ name: 'dusk1.sav', size: 1, modified: Date.parse('2026-12-09T10:00:00Z') }] });
    await theirs('guide.device.save', { tracker: 'duskmere', transfer, index: 0, step: 'append', offset: 0, data: Buffer.from([1]).toString('base64') });
    await theirs('guide.device.save', { tracker: 'duskmere', transfer, step: 'finish' });
  };
  await assert.rejects(theirs('guide.device.save', { tracker: 'duskmere', signature: 'x', step: 'start', folderLeaf: '..\\elsewhere',
    files: [{ name: 'dusk1.sav', size: 1, modified: 1 }] }), /invalid/u, 'a folder name is a name, not a path');
  await send('d1', 'Profile 7');
  const watched = app.playerTrackers.get(player.id);
  await watched.host.scan();
  assert.deepEqual((await watched.host.scan()).find(row => row.id === 'duskmere'), { id: 'duskmere', ok: true });
  const read = JSON.parse(await readFile(join(folder, 'duskmere', 'Guide Tracker.json'), 'utf8'));
  assert.deepEqual(read.lists[0].items.map(item => item.done), [true, true], 'read from the copy, with the folder name from their PC');
  await send('d2', 'Profile 2');
  await watched.host.scan();
  await watched.host.scan();
  const again = JSON.parse(await readFile(join(folder, 'duskmere', 'Guide Tracker.json'), 'utf8'));
  assert.deepEqual(again.lists[0].items.map(item => item.done), [true, false]);
});
test('a player\'s tracker can read files kept apart from the save, such as a launcher\'s achievement cache, copied as their own group', async t => {
  const { app, profile } = await setup(t, request => research(request) ?? fullBuild(request, 2, []), { extra: { remoteDevices: { wait: 50 } } });
  const player = app.db.register('Third player', 'fixture-passphrase-three', profile.id);
  const theirs = await demoClient(app, { name: 'Third player', passphrase: 'fixture-passphrase-three' });
  await theirs('guide.device.report', { report: { label: 'Game helper on THIRDPC', apps: [], installs: {},
    places: { documents: 'D:\\Players\\Third\\Documents', steamAccounts: [] } } });
  const folder = app.db.setting('guide.tracker.appFolder.' + player.id);
  await mkdir(join(folder, 'cinderholt'), { recursive: true });
  await writeFile(join(folder, 'cinderholt', 'reader.js'), 'function read(files, tools) { const names = Object.keys(files); ' +
    'return { layout: "game-guide-tracker/1", game: { title: "Cinderholt" }, lists: [{ key: "seals", title: "Seals", shape: "find", items: [' +
    '{ key: "s1", name: "First seal", done: names[0] === "cinder.sav" && files["cinder.sav"][0] === 1 }, ' +
    '{ key: "s2", name: "Award seal", done: (files["awards_77.bin"] || [0])[0] === 2 }] }] }; }');
  const cache = 'D:\\Players\\Third\\Launcher\\cache\\awards';
  await writeFile(join(folder, 'cinderholt', 'tracker.json'), JSON.stringify({ title: 'Cinderholt',
    save: { folders: ['Z:\\Old machine\\player-saves\\cinderholt'], files: ['cinder*.sav'], also: [{ folders: [cache], files: ['awards_*.bin'] }] },
    device: { folders: ['D:\\Players\\Third\\Documents\\Cinderholt'] } }));
  const rows = (await theirs('guide.device.watch', {})).saves.filter(row => row.tracker === 'cinderholt');
  assert.deepEqual(rows.map(row => [row.part ?? null, row.folders, row.files]),
    [[null, ['D:\\Players\\Third\\Documents\\Cinderholt'], ['cinder*.sav']], [1, [cache], ['awards_*.bin']]]);
  const send = (part, signature, name, byte) => theirs('guide.device.save', { tracker: 'cinderholt', ...(part ? { part } : {}), signature,
    files: [{ name, modified: Date.parse('2026-12-09T09:00:00Z'), data: Buffer.from([byte]).toString('base64') }] });
  await assert.rejects(send(1, 'x', 'cinder.sav', 1), /invalid file/u, 'the group takes only its own files');
  await assert.rejects(send(2, 'x', 'awards_77.bin', 2), /no such group/u);
  await send(null, 's1', 'cinder.sav', 1);
  const watched = app.playerTrackers.get(player.id);
  await watched.host.scan();
  await watched.host.scan();
  const done = async () => JSON.parse(await readFile(join(folder, 'cinderholt', 'Guide Tracker.json'), 'utf8')).lists[0].items.map(item => item.done);
  assert.deepEqual(await done(), [true, false], 'the save alone is read while the other group has not arrived');
  await send(1, 'a1', 'awards_77.bin', 2);
  assert.equal((await theirs('guide.device.watch', {})).saves.find(row => row.part === 1).have, 'a1', 'the group\'s copy is remembered on its own');
  await watched.host.scan();
  await watched.host.scan();
  assert.deepEqual(await done(), [true, true], 'a new copy of the other group alone is read again, after the save\'s own file');
});
test('deleting a guide keeps its tracker, and adding the game again on another difficulty carries on with the same one', async t => {
  const { api, add, calls, settled } = await setup(t, request => request.jsonSchema?.name === 'tracker_save_location'
    ? { locations: [{ base: 'documents', path: 'My Games\\Lanternfall', files: ['profile*.dat'], why: '' }], sources: [], notes: [] }
    : research(request) ?? fullBuild(request, 2, []));
  const first = await add('Lanternfall');
  assert.equal((await settled(first)).state, 'waiting');
  const located = calls.filter(call => call.jsonSchema?.name === 'tracker_save_location').length;
  const { id } = await api('guide.lifecycle.prepare', { campaign: first, action: 'delete' });
  await api('guide.lifecycle.commit', { campaign: first, action: 'delete', confirmed: true, confirmation: id });
  const game = (await api('guide.installed', {})).games.find(row => row.title === 'Lanternfall');
  const { id: again } = await api('guide.create', { name: 'Lanternfall on Hard', region: 'Start of the game', identification: game.id,
    resumeExisting: false, identity: { title: game.title, release: game.release, platform: game.platforms[0], edition: game.edition,
      launcher: 'Steam', patch: 'Steam build 12', difficulty: 'Hard', dlc: [], mods: [] } });
  const build = await settled(again);
  assert.equal(build.state, 'waiting', 'the tracker built for the deleted guide is this one\'s');
  assert.equal(calls.filter(call => call.jsonSchema?.name === 'tracker_save_location').length, located, 'nothing is built again');
});
const mirefall = { appId: 'gog:1188', launcher: 'GOG', title: 'Mirefall Chronicles', build: '1.4', dlc: ['Mirefall: Deep Roots'] };
const create = (api, game, more = {}) => api('guide.create', { name: game.title, region: 'Start of the game', identification: game.id, resumeExisting: true,
  identity: { title: game.title, release: game.release, platform: game.platforms[0], edition: game.edition, ...(game.launcher ? { launcher: game.launcher } : {}),
    patch: game.build ? 'Version ' + game.build : 'Unknown', difficulty: 'Unknown', dlc: game.dlc ?? [], mods: [],
    ...(game.executable ? { executable: game.executable } : {}) }, ...more }).then(result => result.id);

test('a game from another launcher is listed with its launcher, version and DLC, added, and gets a tracker researched by its launcher', async t => {
  const { api, calls, settled } = await setup(t, (request, round) => fullBuild(request, round, []),
    { apps: [{ appId: '4410', build: '12', dlc: [] }, mirefall] });
  const listed = await api('guide.installed', {});
  const game = listed.games.find(row => row.id === 'gog:1188');
  assert.deepEqual([game.title, game.edition, game.launcher, game.build, game.dlc, game.release, game.platforms],
    ['Mirefall Chronicles', 'GOG', 'GOG', '1.4', ['Mirefall: Deep Roots'], 'Unknown', ['Windows PC']]);
  assert.ok(listed.games.some(row => row.title === 'Lanternfall'), 'Steam games are still listed beside it');
  const campaign = await create(api, game);
  const build = await settled(campaign);
  assert.equal(build.state, 'waiting', JSON.stringify(build));
  const asked = JSON.parse(calls.find(call => call.jsonSchema?.name === 'tracker_save_location').input[0].content);
  assert.equal(asked.launcher, 'GOG');
  assert.equal(asked.game, 'Mirefall Chronicles');
  assert.equal('steamAppId' in asked, false, 'no Steam ID is made up for it');
});

test('"Build a save tracker?" answered No builds nothing until the player presses Build tracker', async t => {
  const { api, calls, settled } = await setup(t, (request, round) => fullBuild(request, round, []));
  const game = (await api('guide.installed', {})).games[0];
  const campaign = await create(api, game, { tracker: false });
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal((await api('guide.trackerBuild', { campaign })).build, null);
  assert.equal(calls.some(call => call.jsonSchema?.name === 'tracker_save_location'), false);
  assert.ok((await api('guide.library', {})).recent !== undefined);
  await api('guide.trackerBuild.retry', { campaign });
  assert.equal((await settled(campaign)).state, 'waiting');
});

test('the player shows where the saves are: "I just saved" finds the folder, setup uses it, and it can be changed later', async t => {
  let root = null;
  const { app, api, calls, settled } = await setup(t, (request, round) => fullBuild(request, round, []), {
    before: async documents => {
      root = join(documents, '..');
      await mkdir(join(root, 'Elsewhere', 'Lantern Saves'), { recursive: true });
      await writeFile(join(root, 'Elsewhere', 'Lantern Saves', 'profile1.dat'), lanternSave(1));
      await mkdir(join(root, 'Elsewhere', 'Shader cache'), { recursive: true });
      await writeFile(join(root, 'Elsewhere', 'Shader cache', 'blob.bin'), 'x');
    },
    device: { browse: path => browseFolder(path, {}), recent: extra => recentlyChanged([join(root, 'Elsewhere'), ...(extra ?? [])]), program: programAt } });
  const { folders } = await api('guide.device.recent', {});
  assert.deepEqual(folders.map(row => [row.path, row.files]), [[join(root, 'Elsewhere', 'Lantern Saves'), ['profile1.dat']]],
    'the fresh save is found; caches are not');
  const opened = await api('guide.device.browse', { path: join(root, 'Elsewhere') });
  assert.deepEqual(opened.folders.map(row => row.name), ['Lantern Saves', 'Shader cache']);
  const game = (await api('guide.installed', {})).games[0];
  const campaign = await create(api, { ...game, launcher: 'Steam' }, { saveFolder: folders[0].path });
  let build = await settled(campaign);
  assert.equal(build.state, 'ready', JSON.stringify(build));
  assert.deepEqual(build.folders, [join(root, 'Elsewhere', 'Lantern Saves')], 'the folder the player showed, not the researched one');
  assert.match(JSON.parse(calls.find(call => call.jsonSchema?.name === 'tracker_container').input[0].content).saveFolderShownByPlayer, /Lantern Saves$/u);
  const moved = join(root, 'Moved');
  await mkdir(moved, { recursive: true });
  await writeFile(join(moved, 'profile1.dat'), lanternSave(2));
  build = (await api('guide.trackerBuild.saveFolder', { campaign, folder: moved })).build;
  assert.deepEqual(build.folders, [moved]);
  const tracker = app.db.all("SELECT key FROM meta WHERE key LIKE 'guide.tracker.build.%'").map(row => app.db.setting(row.key))[0].tracker;
  const settings = JSON.parse(await readFile(join(root, 'trackers', tracker, 'tracker.json'), 'utf8'));
  assert.deepEqual(settings.save.folders, [moved], 'the save watcher reads the new folder');
  await assert.rejects(api('guide.trackerBuild.saveFolder', { campaign, folder: join(root, 'Not there') }), /could not be opened/u);
});

test('a game no launcher lists is picked from the installed programs or by its .exe, and is built like any other', async t => {
  let root = null;
  const { api, calls, settled } = await setup(t, (request, round) => fullBuild(request, round, []), {
    before: async documents => {
      root = join(documents, '..');
      await mkdir(join(root, 'Games', 'Thornwick', 'bin'), { recursive: true });
      await writeFile(join(root, 'Games', 'Thornwick', 'bin', 'Thornwick.exe'), 'MZ');
      await mkdir(join(root, 'Programs', 'Paper Lantern'), { recursive: true });
    },
    device: { programs: async () => [{ appId: 'program:PaperLantern_is1', title: 'Paper Lantern Tycoon', build: '2.0', publisher: 'Invented Studio',
      installFolder: join(root, 'Programs', 'Paper Lantern') }], browse: path => browseFolder(path, {}), program: programAt } });
  const listed = await api('guide.installed', {});
  assert.deepEqual(listed.programs.map(row => [row.id, row.title]), [['program:PaperLantern_is1', 'Paper Lantern Tycoon']]);
  assert.equal(listed.browse, true);
  const { choice: tycoon } = await api('guide.installed.pick', { program: 'program:PaperLantern_is1', title: 'Paper Lantern Tycoon' });
  assert.equal(tycoon.id, 'program:PaperLantern_is1');
  const { choice: thornwick } = await api('guide.installed.pick', { folder: join(root, 'Games', 'Thornwick', 'bin'), file: 'Thornwick.exe', title: 'Thornwick' });
  assert.match(thornwick.id, /^folder:[0-9a-f]{24}$/u);
  assert.equal(thornwick.executable, 'Thornwick.exe');
  await assert.rejects(api('guide.installed.pick', { folder: join(root, 'Games'), file: 'Missing.exe', title: 'Nothing' }), /could not be found/u);
  assert.deepEqual((await api('guide.installed', {})).games.map(row => row.title).sort(), ['Lanternfall', 'Paper Lantern Tycoon', 'Thornwick']);
  const campaign = await create(api, thornwick);
  assert.equal((await settled(campaign)).state, 'waiting');
  const asked = JSON.parse(calls.find(call => call.jsonSchema?.name === 'tracker_save_location').input[0].content);
  assert.deepEqual([asked.game, asked.executable, asked.installFolderName, 'steamAppId' in asked], ['Thornwick', 'Thornwick.exe', 'bin', false]);
});
test('on another player\'s PC the save folder and a game\'s program are shown through their game helper', async t => {
  const answer = request => request.jsonSchema?.name === 'tracker_save_location' ? { locations: [{ base: 'documents',
    path: 'My Games\\Lanternfall', files: ['profile*.dat'], why: '' }], sources: [], notes: [] }
    : research(request) ?? fullBuild(request, 2, []);
  const { app, profile } = await setup(t, answer, { extra: { remoteDevices: { wait: 50 } } });
  const player = app.db.register('Second player', 'fixture-passphrase-two', profile.id);
  const theirs = await demoClient(app, { name: 'Second player', passphrase: 'fixture-passphrase-two' });
  const gate = app.queue.gate.forPlayer(player.id), details = await gate.approvalDetails();
  if (details) await gate.approve(details, new AbortController().signal);
  await theirs('guide.device.report', { report: { label: 'Game helper on SECONDPC', apps: [{ appId: '4410', build: '12', dlc: [] }],
    installs: { 4410: 'D:\\Steam\\steamapps\\common\\Lanternfall' }, places: { documents: 'D:\\Players\\Second\\Documents' } } });
  const listed = await theirs('guide.installed', {});
  assert.equal(listed.browse, true);
  assert.deepEqual(await theirs('guide.device.browse', { path: null }), { helper: true });
  const game = listed.games.find(row => row.title === 'Lanternfall');
  assert.deepEqual(await theirs('guide.device.recent', { id: game.id }), { helper: true, extra: ['D:\\Steam\\steamapps\\common\\Lanternfall'] });
  const { choice } = await theirs('guide.installed.pick', { folder: 'D:\\Downloads\\Thornwick', file: 'Thornwick.exe', title: 'Thornwick' });
  assert.equal(choice.executable, 'Thornwick.exe');
  await assert.rejects(theirs('guide.installed.pick', { folder: 'D:\\Downloads\\..\\Windows', file: 'x.exe', title: 'Nothing' }), /program/u);
  assert.ok((await theirs('guide.installed', {})).games.some(row => row.title === 'Thornwick'));
  const shown = 'E:\\Saves\\Lantern', moved = 'E:\\Saves\\Lantern Moved';
  const { id: campaign } = await theirs('guide.create', { name: game.title, region: 'Start of the game', identification: game.id,
    resumeExisting: true, saveFolder: shown, saveNames: ['slot-a.bin', 'slot-b.bin'], identity: { title: game.title, release: game.release,
      platform: game.platforms[0], edition: game.edition, launcher: 'Steam', patch: 'Steam build 12', difficulty: 'Unknown', dlc: [], mods: [] } });
  let build;
  for (let tries = 0; tries < 500; tries++) {
    ({ build } = await theirs('guide.trackerBuild', { campaign }));
    if (build && !['locating', 'researching', 'writing', 'testing', 'verifying'].includes(build.state)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(build?.state, 'waiting', JSON.stringify(build));
  assert.equal((await theirs('guide.trackerBuild', { campaign })).pickFolder, true);
  assert.deepEqual((await theirs('guide.device.watch', {})).saves.map(row => [row.folders, row.files]), [[[shown], ['*']]]);
  await theirs('guide.trackerBuild.saveFolder', { campaign, folder: moved, names: ['slot-a.bin'] });
  assert.deepEqual((await theirs('guide.device.watch', {})).saves[0].folders, [moved]);
  await assert.rejects(theirs('guide.trackerBuild.saveFolder', { campaign, folder: 'relative\\folder' }), /could not be opened/u);
});
test('a tracker that stopped partway still reads its finished parts, but a clean reading never marks it finished', async t => {
  const { app, settled, add } = await setup(t, (request, round) => {
    if (request.jsonSchema?.name === 'tracker_part' && JSON.parse(request.input[0].content).system.key === 'profile')
      throw Object.assign(new Error('The connection was interrupted.'), { code: 'stream_interrupted' });
    return fullBuild(request, round, []);
  }, { extra: { trackerBuild: { retryAfter: 3_600_000 } },
    before: async documents => {
      const saves = join(documents, 'My Games', 'Lanternfall', '76561197960265851');
      await mkdir(saves, { recursive: true });
      await writeFile(join(saves, 'profile1.dat'), lanternSave(2));
    } });
  const campaign = await add('Lanternfall');
  const stored = () => app.db.all("SELECT key FROM meta WHERE key LIKE 'guide.tracker.build.%'").map(entry => app.db.setting(entry.key))[0];
  for (let tries = 0; !(stored()?.state === 'failed' && stored().drops >= 2) && tries < 500; tries++) await new Promise(resolve => setTimeout(resolve, 10));
  let build = await settled(campaign);
  assert.equal(build.state, 'failed', JSON.stringify(build));
  assert.deepEqual(build.followed, ['Relics'], 'the finished part is kept');
  const row = stored();
  await app.trackerBuilder.onReading({ id: row.tracker, ok: true, files: [{ name: 'profile1.dat', bytes: lanternSave(2) }] });
  build = await settled(campaign);
  assert.equal(build.state, 'failed', 'still unfinished, so it carries on with the other parts');
});