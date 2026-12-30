import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { helperProtocol, sameSave, saveSignature, startGameHelper } from '../app/game-helper.mjs';
import { cleanReport } from '../app/game-devices.mjs';
import { remoteDevices } from '../app/remote-devices.mjs';
import { startApp } from '../app/server.mjs';

const origin = 'https://guide.example';

async function pc(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-helper-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const steam = join(directory, 'Steam'), documents = join(directory, 'Documents');
  await mkdir(join(steam, 'steamapps', 'common', 'Mirror Basin'), { recursive: true });
  await writeFile(join(steam, 'steamapps', 'appmanifest_910.acf'),
    '"AppState"\n{\n\t"appid"\t\t"910"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"Mirror Basin"\n\t"buildid"\t\t"33"\n}');
  await mkdir(join(documents, 'Mirror Basin', 'Saves'), { recursive: true });
  await writeFile(join(documents, 'Mirror Basin', 'Saves', 'slot1.sav'), 'MIRROR-SAVE');
  await writeFile(join(directory, 'secret.txt'), 'not a save');
  const folders = async () => ({ userProfile: join(directory, 'Profile'), documents, savedGames: join(directory, 'Saved Games'),
    localAppData: join(directory, 'Local'), localLow: join(directory, 'LocalLow'), roamingAppData: join(directory, 'Roaming'),
    publicDocuments: join(directory, 'Public'), programData: join(directory, 'ProgramData') });
  const helper = await startGameHelper({ port: 0, origin, roots: async () => [steam], folders, label: 'Game helper on TESTPC',
    launchers: async () => ({ games: [], programs: [] }), picked: join(directory, 'GameHelperData', 'picked.json') });
  t.after(() => helper.close());
  const ask = (path, body = {}, from = origin) => fetch('http://127.0.0.1:' + helper.port + path, { method: 'POST',
    headers: { 'content-type': 'application/json', origin: from }, body: JSON.stringify({ protocol: helperProtocol, ...body }) });
  return { directory, documents, steam, helper, ask };
}

test('the game helper tells the guide which games are installed and where saves are kept, and nobody else', async t => {
  const { ask, documents, helper } = await pc(t);
  const games = await (await ask('/games')).json();
  assert.deepEqual(games.apps, [{ appId: '910', build: '33', dlc: [] }]);
  assert.match(games.installs['910'], /[\\/]Steam[\\/]steamapps[\\/]common[\\/]Mirror Basin$/u);
  assert.equal(games.places.documents, documents);
  assert.equal(games.label, 'Game helper on TESTPC');
  assert.equal((await ask('/games', {}, 'https://elsewhere.example')).status, 403);
  assert.equal((await fetch('http://localhost:' + helper.port + '/hello', { method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ protocol: helperProtocol }) })).status, 403);
  const preflight = await fetch('http://127.0.0.1:' + helper.port + '/games', { method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-private-network': 'true' } });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');
});

test('the game helper copies a save only from the folders games keep saves in', async t => {
  const { ask, documents, directory } = await pc(t);
  const folders = [join(documents, 'Mirror Basin', '*')];
  const latest = await (await ask('/latest', { folders, files: ['*.sav'] })).json();
  assert.equal(latest.folder, join(documents, 'Mirror Basin', 'Saves'));
  assert.deepEqual(latest.files.map(file => file.name), ['slot1.sav']);
  const read = await (await ask('/read', { folders, files: ['*.sav'] })).json();
  assert.equal(Buffer.from(read.files[0].data, 'base64').toString(), 'MIRROR-SAVE');
  for (const outside of [[directory], [join(documents, '..')], ['\\\\server\\share'], ['relative\\folder']])
    assert.equal((await ask('/read', { folders: outside, files: ['*'] })).status, 403, String(outside));
});

test('the helper lists the PC once for a whole save copy, not for every part of it', async t => {
  const { directory, documents } = await pc(t);
  let listings = 0;
  const helper = await startGameHelper({ port: 0, origin, roots: async () => [], folders: async () => ({ documents }), launchers: async () => { listings += 1; return { games: [], programs: [] }; },
    picked: join(directory, 'Other', 'picked.json'), memory: { read: async () => null } });
  t.after(() => helper.close());
  const ask = async (path, body) => (await fetch('http://127.0.0.1:' + helper.port + path, { method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ protocol: helperProtocol, ...body }) })).json();
  const scope = { folders: [join(documents, 'Mirror Basin', 'Saves')], files: ['*.sav'] };
  await ask('/games');
  const { changed } = await ask('/saves', { wait: 4_000, watches: [{ key: 'a', ...scope }, { key: 'b', ...scope }] });
  assert.equal(changed.length, 2);
  for (let part = 0; part < 3; part += 1) assert.ok((await ask('/part', { ...scope, folder: changed[0].folder, ...changed[0].files[0], offset: 0 })).data);
  await ask('/memory', { program: 'Mirror.exe', reads: [] });
  assert.equal(listings, 1);
});

test('the helper waits for the next save and tells the moment the game has finished writing it', async t => {
  const { ask, documents, directory } = await pc(t);
  const save = join(documents, 'Mirror Basin', 'Saves', 'slot1.sav'), scope = { folders: [join(documents, 'Mirror Basin', '*')], files: ['*.sav'] };
  const wait = async (body, ms) => (await (await ask('/saves', { ...body, wait: ms })).json()).changed;
  const watch = have => ({ watches: [{ key: 'mirror-basin', ...scope, have }] });
  const first = await wait(watch(null), 8_000);
  assert.equal(first.length, 1, 'a save the app never had is told');
  assert.deepEqual([first[0].key, first[0].files.map(file => file.name)], ['mirror-basin', ['slot1.sav']]);
  const have = saveSignature(first[0]);
  let started = Date.now();
  assert.deepEqual(await wait(watch(have), 1_500), [], 'nothing new');
  assert.ok(Date.now() - started >= 1_400, 'and it waited for it');
  started = Date.now();
  const next = wait(watch(have), 20_000);
  for (const size of [100, 200, 300]) { await new Promise(done => setTimeout(done, 500)); await writeFile(save, 'x'.repeat(size)); }
  assert.equal((await next)[0].files[0].size, 300);
  assert.ok(Date.now() - started < 9_000, 'long before the wait was over');
  assert.deepEqual(await wait({ watches: [{ key: 'other', folders: [directory], files: ['*.txt'] }] }, 1_200), []);
  assert.deepEqual(await wait({ watches: [] }, 50), []);
  const many = saveSignature({ folder: 'D:\\Saves', files: Array.from({ length: 64 }, (_, index) => ({ name: 'slot' + index + '.sav', size: 12345678, modified: 1796629205123.456 })) });
  assert.ok(many.length > 4000 && sameSave(many, many) && !sameSave(many.slice(0, 4000), many) && !sameSave(null, many));
});

test('an open guide in a background tab passes a new save to the app within seconds', async t => {
  const { helper, documents, directory } = await pc(t);
  const save = join(documents, 'Mirror Basin', 'Saves', 'slot1.sav');
  const kept = new Map(), db = { setting: key => kept.get(key), set: (key, value) => kept.set(key, value) };
  const remote = remoteDevices(db, { directory });
  const builds = [{ tracker: 'mirror-basin', folders: [join(documents, 'Mirror Basin', 'Saves')], saveFiles: ['*.sav'] }];
  const source = (await readFile(new URL('../app/device-ui.js', import.meta.url), 'utf8'))
    .replace("import { api } from '/companion.js';", 'const { api, fetch, document, setTimeout } = globalThis.relayUnderTest;')
    .replace("'/guide-device-relay.js'", JSON.stringify(new URL('../app/device-relay.mjs', import.meta.url).href)).replace('127.0.0.1:18777', '127.0.0.1:' + helper.port);
  const file = join(directory, 'relay.mjs');
  await writeFile(file, source);
  const told = [];
  const closed = new AbortController();
  globalThis.relayUnderTest = {
    document: { hidden: true, getElementById: () => null, dispatchEvent: event => told.push(event.type) },
    fetch: (url, options) => fetch(url, { ...options, signal: closed.signal, headers: { ...options.headers, origin } }),
    setTimeout: (run, ms) => setTimeout(run, ms).unref(),
    api: async (op, input) => {
      if (op === 'guide.device.link') return {};
      if (op === 'guide.device.report') return { use: true, label: 'Test PC', games: 1 };
      if (op === 'guide.device.watch') return { saves: remote.watched('mira', builds) };
      if (op === 'guide.device.save') return remote.receive('mira', input, builds);
      assert.fail(op);
    },
  };
  t.after(() => { closed.abort(); delete globalThis.relayUnderTest; });
  const { startDeviceRelay } = await import('file:///' + file.replaceAll('\\', '/'));
  startDeviceRelay();
  const arrived = async text => {
    const started = Date.now();
    while (Date.now() - started < 12_000) {
      if (await readFile(join(remote.mirror('mira', 'mirror-basin'), 'slot1.sav'), 'utf8').catch(() => null) === text) return Date.now() - started;
      await new Promise(done => setTimeout(done, 50));
    }
    return Infinity;
  };
  assert.ok(await arrived('MIRROR-SAVE') < 10_000);
  for (const text of ['SECOND SAVE', 'THIRD SAVE!!']) {
    await writeFile(save, text);
    assert.ok(await arrived(text) < 8_000, 'seconds after the game saved, though a hidden page\'s timers run once a minute');
  }
  assert.ok(told.includes('guide-device'));
});

test('a linked helper sends saves by itself, with no guide open anywhere', async t => {
  const { documents, directory } = await pc(t);
  const save = join(documents, 'Mirror Basin', 'Saves', 'slot1.sav'), app = join(directory, 'app');
  const server = await startApp({ directory: app, port: 0, provider: {}, playerLibrary: true, trackers: { interval: 3_600_000 },
    helperLink: { address: 'https://helpers.example', proxy: '127.0.0.1', port: 0 }, trackerBuild: { start: false } });
  let open = true;
  t.after(async () => { if (open) await server.close(); });
  const mira = server.db.register('Mira', 'fixture-passphrase-mira'), noor = server.db.register('Noor', 'fixture-passphrase-noor', mira.id);
  const send = ({ key }, input, headers = {}) => new Promise((done, fail) => {
    const body = JSON.stringify(input);
    const request = httpRequest({ host: '127.0.0.1', port: server.linkPort, method: 'POST', headers: { host: 'helpers.example', 'content-type': 'application/json',
      authorization: 'Bearer ' + key, ...headers } }, async response => {
      let text = '';
      for await (const part of response) text += part;
      const data = JSON.parse(text);
      response.statusCode === 200 ? done(data) : fail(Object.assign(new Error(data.error), { status: response.statusCode }));
    });
    request.on('error', fail);
    request.end(body);
  });
  for (const [who, name] of [[noor, 'mirror-basin'], [mira, 'other-game']]) {
    const home = join(app, 'player-trackers', who.id, name);
    await mkdir(home, { recursive: true });
    await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Mirror Basin', save: { folders: ['x'], files: ['*.sav'] }, device: { folders: [join(documents, 'Mirror Basin', 'Saves')] } }));
    await writeFile(join(home, 'reader.js'), 'function read() { return null; }');
  }
  const mirrored = who => readFile(join(app, 'player-saves', who.id, who === noor ? 'mirror-basin' : 'other-game', 'slot1.sav'), 'utf8').catch(() => null);
  const kept = join(directory, 'GameHelperData', 'link.json'), settings = { port: 0, origin, roots: async () => [], label: 'Game helper on TESTPC',
    folders: async () => ({ documents }), launchers: async () => ({ games: [], programs: [] }), picked: join(directory, 'GameHelperData', 'picked.json'), send };
  const start = () => startGameHelper(settings);
  const asked = async (helper, path, body = {}) => fetch('http://127.0.0.1:' + helper.port + path, { method: 'POST', headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ protocol: helperProtocol, ...body }) });
  const arrives = async (who, text) => {
    const started = Date.now();
    while (Date.now() - started < 12_000 && await mirrored(who) !== text) await new Promise(done => setTimeout(done, 50));
    return await mirrored(who) === text;
  };

  let helper = await start();
  t.after(() => helper.close());
  assert.equal((await (await asked(helper, '/hello')).json()).linked, null);
  const offer = server.helperLink.offer(noor.id, 'Game helper on TESTPC');
  for (const [bad, status] of [[{ address: 'https://elsewhere.test' }, 400], [{ address: 'http://helpers.example' }, 400], [{ at: '203.0.113.9' }, 400], [{ key: 'A'.repeat(43) }, 502]])
    assert.equal((await asked(helper, '/link', { ...offer, at: '10.20.30.9', ...bad })).status, status, JSON.stringify(bad));
  assert.equal((await (await asked(helper, '/link', { ...offer, at: '10.20.30.9' })).json()).linked, 'Noor');
  assert.ok(await arrives(noor, 'MIRROR-SAVE'));
  await writeFile(save, 'SECOND SAVE');
  assert.ok(await arrives(noor, 'SECOND SAVE'), 'a new save goes by itself');
  assert.equal(await mirrored(mira), null, 'and only to the player whose guide linked it');
  assert.equal((await (await asked(helper, '/hello')).json()).linked, 'Noor');

  await helper.close();
  await writeFile(save, 'THIRD SAVE!!');
  helper = await start();
  assert.ok(await arrives(noor, 'THIRD SAVE!!'));

  assert.deepEqual(await send(offer, { op: 'hello' }), { player: 'Noor' });
  for (const [status, key, input, headers] of [[401, 'A'.repeat(43), { op: 'hello' }], [401, '', { op: 'hello' }], [403, offer.key, { op: 'hello' }, { origin }],
    [403, offer.key, { op: 'hello' }, { host: 'guides.example' }], [404, offer.key, { op: 'library' }], [404, offer.key, { op: 'guide.device.link' }],
    [404, offer.key, { op: 'guide.device.save', tracker: 'other-game', step: 'start' }]])
    await assert.rejects(send({ key }, input, headers), { status }, JSON.stringify(input) + status);
  assert.ok(!JSON.stringify(server.db.all('SELECT * FROM meta')).includes(offer.key), 'the app keeps no key, only its hash');

  server.db.set('guide.helper-keys.' + noor.id, []);
  const started = Date.now();
  while (Date.now() - started < 20_000 && await readFile(kept).catch(() => null)) await new Promise(done => setTimeout(done, 100));
  assert.equal(await readFile(kept).catch(() => null), null);
  assert.equal((await (await asked(helper, '/hello')).json()).linked, null);
  await helper.close();
  open = false;
  await server.close();
});

test('the app offers a helper key only to the player who signed in themselves', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-link-'));
  const boundary = { origin, cookieName: 'fixture', authorize: async request => ({ name: request.headers['x-signed-in'], expires: Date.now() + 60_000 }),
    assertOperation() {}, isPlayer: () => true, assertProfile() {} };
  const server = await startApp({ directory, port: 0, provider: {}, boundary, trackers: { interval: 3_600_000 },
    helperLink: { address: 'https://helpers.example', proxy: '127.0.0.1', port: 0 } });
  t.after(async () => { await server.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const url = 'http://127.0.0.1:' + server.port, headers = who => ({ 'x-signed-in': who });
  const guard = (await (await fetch(url + '/companion', { headers: headers('Noor') })).text()).match(/guide-token" content="([^"]+)/u)?.[1];
  assert.ok(guard);
  let cookie = '';
  const api = async (who, op, body = {}) => {
    const response = await fetch(url + '/api', { method: 'POST', headers: { ...headers(who), origin, cookie, 'content-type': 'application/json', 'x-guide-token': guard }, body: JSON.stringify({ op, ...body }) });
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return response.json();
  };
  server.db.register('Noor', 'fixture-passphrase-noor');
  await api('Noor', 'login', { name: 'Noor', passphrase: 'fixture-passphrase-noor' });
  const offer = await api('Noor', 'guide.device.link', { label: 'PC' });
  assert.deepEqual([offer.address, offer.at, offer.key.length], ['https://helpers.example', '127.0.0.1', 43]);
  assert.deepEqual(await api('Mira', 'guide.device.link', { label: 'PC' }), {}, 'someone else who opened this guide gets no key for it');
});

test('a helper report is kept only as far as it is well formed', () => {
  const clean = cleanReport({ label: 'Game helper on <b>PC</b>', apps: [{ appId: '910', build: '33', dlc: ['911', 'x'] }, { appId: '../x' }],
    installs: { 910: 'D:\\Games\\Mirror Basin', 999: 'D:\\Other' },
    places: { documents: 'C:\\Users\\P\\Documents', localAppData: '..\\..\\Windows', programData: '\\\\server\\share',
      steamAccounts: [{ account: '11', id64: '76561197960265739' }, { account: 'x', id64: '1' }] } });
  assert.equal(clean.label, 'Game helper on bPCb', 'markup is stripped');
  assert.deepEqual(clean.apps, [{ appId: '910', build: '33', dlc: ['911'] }]);
  assert.deepEqual(clean.installs, { 910: 'D:\\Games\\Mirror Basin' });
  assert.equal(clean.places.documents, 'C:\\Users\\P\\Documents');
  assert.equal(clean.places.localAppData, null);
  assert.equal(clean.places.programData, null);
  assert.deepEqual(clean.places.steamAccounts, [{ account: '11', id64: '76561197960265739' }]);
});

test('a 26 MiB save reaches only its player and replaces the old copy after every part arrives',async t=>{
  const {ask,directory,documents}=await pc(t);
  const folder=join(documents,'Mirror Basin','Saves'), name='slot1.sav';
  const bytes=Buffer.alloc(26*1024*1024+5);
  for(let i=0;i<bytes.length;i+=4093)bytes[i]=i%251;
  await writeFile(join(folder,name),bytes);
  const latest=await (await ask('/latest',{folders:[folder],files:['*.sav']})).json();
  const signature=JSON.stringify([latest.folder,latest.files]), tracker='mirror-basin';
  const settings=new Map();
  const remote=remoteDevices({setting:key=>settings.get(key),set:(key,value)=>settings.set(key,value)},{directory});
  const builds=[{tracker,folders:[folder],saveFiles:['*.sav']}];
  const player='player-one', mirror=remote.mirror(player,tracker);
  await remote.receive(player,{tracker,files:[{name,modified:Date.now(),data:'b2xk'}]},builds);
  const {transfer}=await remote.receive(player,{tracker,files:latest.files,signature,step:'start'},builds);
  await assert.rejects(remote.receive('player-two',{tracker,transfer,step:'finish'},[]),{status:404});
  await assert.rejects(remote.receive(player,{tracker,transfer,step:'finish'},builds),{status:409});
  assert.equal(await readFile(join(mirror,name),'utf8'),'old');
  const hash=createHash('sha256');
  for(let offset=0;offset<bytes.length;offset+=3*1024*1024){
    const response=await ask('/part',{folders:[folder],files:['*.sav'],folder,...latest.files[0],offset});
    assert.equal(response.status,200);
    const {data}=await response.json();
    hash.update(Buffer.from(data,'base64'));
    await remote.receive(player,{tracker,transfer,index:0,step:'append',offset,data},builds);
  }
  assert.equal((await remote.receive(player,{tracker,transfer,step:'finish'},builds)).stored,1);
  assert.equal(hash.digest('hex'),createHash('sha256').update(bytes).digest('hex'));
  assert.deepEqual(await readFile(join(mirror,name)),bytes);
  assert.equal(remote.watched(player,builds)[0].have,signature);
});

test('on a player\'s own PC the helper browses folders, finds a fresh save and remembers the folder the player chose', async t => {
  const { ask, directory, documents } = await pc(t);
  const game = join(directory, 'Downloads', 'Ember Trail'), saves = join(game, 'Saved');
  await mkdir(saves, { recursive: true });
  await writeFile(join(game, 'EmberTrail.exe'), 'MZ');
  await writeFile(join(saves, 'profile.dat'), 'EMBER-SAVE');
  assert.equal((await ask('/read', { folders: [saves], files: ['*.dat'] })).status, 403, 'not readable before the player shows it');
  const top = await (await ask('/browse', {})).json();
  assert.ok(top.folders.some(row => row.path === documents && row.name === 'Documents'));
  const opened = await (await ask('/browse', { path: game })).json();
  assert.deepEqual([opened.folders.map(row => row.name), opened.files.map(row => row.name)], [['Saved'], ['EmberTrail.exe']]);
  assert.equal('data' in opened.files[0], false);
  assert.equal((await ask('/browse', { path: join(directory, 'Nowhere') })).status, 404);
  const fresh = await (await ask('/recent', { folders: [saves] })).json();
  assert.deepEqual(fresh.folders.map(row => row.path), [join(documents, 'Mirror Basin', 'Saves')]);
  assert.deepEqual(await (await ask('/pick', { folder: saves })).json(), { folder: saves, names: ['profile.dat'] });
  const read = await (await ask('/read', { folders: [saves], files: ['*.dat'] })).json();
  assert.equal(Buffer.from(read.files[0].data, 'base64').toString(), 'EMBER-SAVE');
  assert.ok((await (await ask('/recent', { folders: [saves] })).json()).folders.some(row => row.path === saves));
  assert.deepEqual(await (await ask('/pick', { folder: game, file: 'EmberTrail.exe' })).json(), { folder: game, file: 'EmberTrail.exe' });
  const missing = await ask('/pick', { folder: game, file: 'Missing.exe' });
  assert.deepEqual([missing.status, (await missing.json()).error], [404, 'That program could not be found.']);
  assert.equal((await ask('/pick', { folder: join(directory, 'Nowhere') })).status, 404);
  assert.deepEqual(JSON.parse(await readFile(join(directory, 'GameHelperData', 'picked.json'), 'utf8')), [saves, game]);
  assert.equal((await ask('/read', { folders: [directory], files: ['*'] })).status, 403, 'everything else stays closed');
});