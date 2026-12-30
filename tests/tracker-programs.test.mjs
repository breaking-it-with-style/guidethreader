import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { helperProtocol, startGameHelper } from '../app/game-helper.mjs';
import { liveSpec, memoryReads, memoryRounds, observe, windowsMemory } from '../app/live-observer.mjs';
import { handMadeTrackers, remoteDevices } from '../app/remote-devices.mjs';
import { trackerHost, TRACKER_FILE } from '../app/tracker-host.mjs';
import { TRACKER_LAYOUT } from '../app/tracker-layout.mjs';
import { trackerPrograms } from '../app/tracker-programs.mjs';

const image = candles => { const bytes = Buffer.alloc(256); bytes.writeUInt8(64, 16); bytes.writeUInt8(2, 64); bytes.writeUInt8(candles, 65); return bytes; };
const gameMemory = (read, asked = []) => ({ asked, read: async request => {
  asked.push(request);
  const bytes = read();
  if (!bytes) return { pid: null };
  let ok = '';
  const parts = [];
  for (const [start, size] of request.ranges.split(';').filter(Boolean).map(row => row.split(',').map(Number))) {
    const fits = start >= 0 && start + size <= bytes.length;
    ok += fits ? '1' : '0';
    if (fits) parts.push(bytes.subarray(start, start + size));
  }
  return { pid: 40, base: 4096, build: 'ab'.repeat(32), ok, data: Buffer.concat(parts).toString('base64') };
} });

const program = `
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
let live = null, known = null, revision = 0;
const answers = {
  read({ files, live: seen, places }) {
    if (files.some(file => file.name === 'bad.sav')) throw new Error('This save is damaged.');
    const name = seen && live ? 'slot' + live.slot + '.sav' : files[0].name;
    const lit = readFileSync(files.find(file => file.name === name).path)[0];
    const items = [0, 1, 2].map(index => ({ key: 'lamp-' + index, name: 'Lamp ' + (index + 1), number: index + 1, area: 'Harbour', detail: null, done: index < lit }));
    return { data: { layout: '${TRACKER_LAYOUT}', game: { title: 'x' }, save: { slot: name }, lists: [{ key: 'lamps', title: 'Lamps', shape: 'find', items }],
      totals: [], state: { places, ...(seen && live ? { live: { candles: live.candles } } : {}) }, live: seen && live ? { slot: name } : null } };
  },
  memory({ seen }) {
    if (!seen) return { reads: known ? [[16, 1], [known, 2]] : [[16, 1]], done: false };
    const at = seen.blocks[0] === 0 ? known : Buffer.from(seen.blocks[0], 'base64')[0]; // 0: unchanged
    if (at !== known) { known = at; return { reads: [[16, 1], [at, 2]], since: seen.token, done: false }; }
    const [slot, candles] = Buffer.from(seen.blocks[1], 'base64');
    // Slot 0: the game runs, but what it shows can't be told for sure now (a loading screen, the moment it saves).
    live = slot ? { slot, candles } : null; revision += 1;
    return { reads: [[16, 1], [at, 2]], since: null, done: true, live: Boolean(slot), revision };
  },
  closed() { live = null; return {}; },
  crash() { process.exit(3); },
  greedy() { return { reads: [[0, 99999999]] }; },
};
createInterface({ input: process.stdin }).on('line', line => {
  const request = JSON.parse(line);
  let answer;
  try { answer = { ok: true, ...answers[request.op](request) }; } catch (error) { answer = { ok: false, error: error.message }; }
  process.stdout.write(JSON.stringify(answer) + '\\n');
});`;

async function place(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-program-'));
  const programs = trackerPrograms(join(directory, 'tracker-programs'), { command: [process.execPath], file: 'main.mjs', timeoutMs: 20_000 });
  t.after(async () => { programs.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await mkdir(join(directory, 'tracker-programs', 'lamplighter'), { recursive: true });
  await writeFile(join(directory, 'tracker-programs', 'lamplighter', 'main.mjs'), program);
  return { directory, programs };
}

test('the ranges a tracker may ask for are bounded, and a program-read tracker names no values', async () => {
  assert.deepEqual(memoryReads([[0, 8], [-64, 4]]), [[0, 8], [-64, 4]]);
  for (const bad of [null, [[0, 0]], [[0, 1.5]], [['0', 4]], [[0, 4, 1]], [[2 ** 50, 4]], [[0, 64_000_000]], Array(20).fill([0, 4_000_000]), Array(1_000_001).fill([0, 1])])
    assert.equal(memoryReads(bad), null);
  assert.ok(memoryReads(Array(300_000).fill([0, 64])));
  const spec = liveSpec({ program: 'Lamplighter.exe', memory: true, values: { a: { path: [0], type: 'u8' } } });
  assert.deepEqual(spec, { program: 'Lamplighter.exe', pointer: 8, memory: true, values: {} });
  assert.deepEqual(liveSpec(spec), spec, 'the same after a trip through the page');
  assert.equal(liveSpec({ program: '..\\Lamplighter.exe', memory: true }), null);
  assert.equal(await observe(spec, ['D:\\Games'], { memory: { read: () => assert.fail('not read by value') } }), null);
});

test('a round gives each range its bytes, says which are unchanged, and reads nothing outside an installed game', async () => {
  let bytes = image(7);
  const memory = gameMemory(() => bytes), round = memoryRounds({ memory });
  const ask = (reads, since) => round({ program: 'Lamplighter.exe', reads, since }, ['D:\\Games\\Lamplighter', '\\\\server\\share']);
  const first = await ask([[64, 2], [300, 4], [16, 1]]);
  assert.deepEqual(first.blocks, [Buffer.from([2, 7]).toString('base64'), null, Buffer.from([64]).toString('base64')]);
  assert.deepEqual([first.pid, first.base], [40, 4096]);
  assert.deepEqual(memory.asked[0].folders, ['D:\\Games\\Lamplighter']);
  bytes = image(8);
  const second = await ask([[16, 1], [64, 2], [0, 1]], first.token);
  assert.deepEqual(second.blocks, [0, Buffer.from([2, 8]).toString('base64'), 'AA==']);
  assert.deepEqual((await ask([[16, 1]], first.token)).blocks, ['QA=='], 'an answer the asker never had is sent whole');
  bytes = null;
  assert.deepEqual(await ask([[16, 1]]), { pid: null });
  const count = memory.asked.length;
  assert.deepEqual(await round({ program: 'Lamplighter.exe', reads: [[16, 1]] }, []), { pid: null });
  assert.deepEqual(await round({ program: 'C:\\x\\Lamplighter.exe', reads: [[16, 1]] }, ['D:\\Games']), { pid: null });
  assert.equal(memory.asked.length, count);
});

test('a round also says where the game\'s own libraries are, when the tracker names them', async () => {
  const asked = [], round = memoryRounds({ memory: { read: async request => {
    asked.push(request);
    return { pid: 40, base: 4096, build: 'ab'.repeat(32), ok: '', data: '', modules: [{ base: 8192, build: 'cd'.repeat(32) }, null] };
  } } });
  const seen = await round({ program: 'Lamplighter.exe', reads: [], modules: ['Harbour.dll', 'Gone.dll'] }, ['D:\\Games']);
  assert.deepEqual(seen.modules, { 'harbour.dll': { base: 8192, build: 'cd'.repeat(32) }, 'gone.dll': null });
  for (const bad of ['Harbour.dll', ['C:\\Windows\\a.dll'], ['game.exe'], Array(65).fill('a.dll')])
    assert.deepEqual(await round({ program: 'Lamplighter.exe', reads: [], modules: bad }, ['D:\\Games']), { pid: null });
  assert.equal(asked.length, 1);
});

test('Windows names a running program\'s library only from the same folder', { skip: process.platform !== 'win32' }, async t => {
  const memory = windowsMemory(), round = memoryRounds({ memory }), system = join(process.env.SystemRoot, 'System32');
  t.after(() => memory.close());
  const look = folder => round({ program: 'powershell.exe', reads: [[0, 2]], modules: ['kernel32.dll', 'not-there.dll'] }, [folder]);
  const seen = await look(system);
  assert.ok(seen.pid > 0);
  assert.match(seen.modules['kernel32.dll'].build, /^[0-9a-f]{64}$/u);
  assert.notEqual(seen.modules['kernel32.dll'].build, seen.build);
  const start = seen.modules['kernel32.dll'].base - seen.base;
  assert.equal(Buffer.from((await round({ program: 'powershell.exe', reads: [[start, 2]] }, [system])).blocks[0], 'base64').toString(), 'MZ');
  assert.equal(seen.modules['not-there.dll'], null);
  assert.equal((await look(join(system, 'WindowsPowerShell'))).modules['kernel32.dll'], null);
});

test('Windows reads many ranges of a running program in its installed folder, and none of one elsewhere', { skip: process.platform !== 'win32' }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ggc-running-')), name = 'lamplighter-' + process.pid + '.exe';
  await copyFile(process.execPath, join(folder, name));
  const game = spawn(join(folder, name), ['-e', 'console.log("up"); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const closed = once(game, 'exit');
  await once(game.stdout, 'data');
  const memory = windowsMemory();
  t.after(async () => { memory.close(); game.kill(); await closed; await rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });
  const round = memoryRounds({ memory });
  const seen = await round({ program: name, reads: [[0, 2], [-(2 ** 46), 4], [0, 64]] }, [folder]);
  assert.ok(seen.pid > 0);
  assert.equal(Buffer.from(seen.blocks[0], 'base64').toString(), 'MZ');
  assert.equal(seen.blocks[1], null);
  assert.match(seen.build, /^[0-9a-f]{64}$/u);
  assert.deepEqual((await round({ program: name, reads: [[0, 2]], since: seen.token }, [folder])).blocks, [0]);
  assert.equal((await round({ program: name, reads: [] }, [folder])).pid, seen.pid, 'asking only whether it runs');
  assert.deepEqual(await round({ program: name, reads: [[0, 2]] }, [join(tmpdir(), 'elsewhere')]), { pid: null });
});

test('a program answers in order, its failures are told, and it starts again after stopping', async t => {
  const { programs, directory } = await place(t);
  assert.ok(await programs.version('lamplighter') > 0);
  assert.equal(await programs.version('missing'), null);
  assert.equal(await programs.version('../lamplighter'), null);
  await assert.rejects(programs.ask('..\\lamplighter', { op: 'closed' }), /no valid program/u);
  const save = join(directory, 'one.sav');
  await writeFile(save, Buffer.from([2]));
  const read = { op: 'read', files: [{ name: 'one.sav', path: save }], places: [], live: null };
  const [one, bad, two] = await Promise.allSettled([programs.ask('lamplighter', read),
    programs.ask('lamplighter', { op: 'read', files: [{ name: 'bad.sav', path: save }] }), programs.ask('lamplighter', read)]);
  assert.equal(one.value.data.lists[0].items.filter(item => item.done).length, 2);
  assert.match(bad.reason.message, /damaged/u);
  assert.equal(two.value.data.save.slot, 'one.sav');
  await assert.rejects(programs.ask('lamplighter', { op: 'crash' }), /stopped without an answer/u);
  assert.equal((await programs.ask('lamplighter', read)).data.save.slot, 'one.sav');
});

test('a program changed while it runs answers with its new code from the next question on', async t => {
  const { programs, directory } = await place(t);
  const save = join(directory, 'one.sav');
  await writeFile(save, Buffer.from([1]));
  const read = { op: 'read', files: [{ name: 'one.sav', path: save }], places: [], live: null };
  assert.equal((await programs.ask('lamplighter', read)).data.game.title, 'x');
  const file = join(directory, 'tracker-programs', 'lamplighter', 'main.mjs');
  await writeFile(file, program.replace("game: { title: 'x' }", "game: { title: 'y' }"));
  const later = new Date(Date.now() + 5_000);
  await utimes(file, later, later);
  assert.equal((await programs.ask('lamplighter', read)).data.game.title, 'y');
});

test('a tracker\'s program follows the running game through the helper, and the last save once it closes', async t => {
  const { programs, directory } = await place(t);
  const kept = new Map(), db = { setting: key => kept.get(key), set: (key, value) => kept.set(key, value) };
  const remote = remoteDevices(db, { directory, programs }), profile = 'player-one';
  const home = join(remote.trackerFolder(profile), 'lamplighter');
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Lamplighter', program: 'lamplighter', live: { program: 'Lamplighter.exe', memory: true },
    device: { folders: ['D:\\Saves\\Lamplighter'] }, save: { folder: remote.mirror(profile, 'lamplighter'), files: ['*.sav'] } }));
  await mkdir(remote.mirror(profile, 'lamplighter'), { recursive: true });
  await writeFile(join(remote.mirror(profile, 'lamplighter'), 'slot2.sav'), Buffer.from([1]));
  await new Promise(resolve => setTimeout(resolve, 30));
  await writeFile(join(remote.mirror(profile, 'lamplighter'), 'slot1.sav'), Buffer.from([3]));
  const host = trackerHost({ folder: remote.trackerFolder(profile), programs, mirrored: true, liveEvery: 0,
    observe: async tracker => remote.observation(profile, tracker.id), saveFolder: id => remote.mirror(profile, id) });
  const exported = async () => JSON.parse(await readFile(join(home, TRACKER_FILE), 'utf8'));
  await host.scan(); await host.scan();
  let data = await exported();
  assert.equal(data.save.slot, 'slot1.sav');
  assert.equal(data.live, undefined);
  assert.deepEqual(data.state.places, ['D:\\Saves\\Lamplighter'], 'the program hears where the saves are on the player\'s PC');

  const steam = join(directory, 'Steam'), origin = 'https://guide.example';
  await mkdir(join(steam, 'steamapps', 'common', 'Lamplighter'), { recursive: true });
  await writeFile(join(steam, 'steamapps', 'appmanifest_77.acf'), '"AppState"\n{\n\t"appid"\t\t"77"\n\t"StateFlags"\t\t"4"\n\t"installdir"\t\t"Lamplighter"\n}');
  let bytes = image(9);
  const places = async () => Object.fromEntries(['userProfile', 'documents', 'savedGames', 'localAppData', 'localLow', 'roamingAppData', 'publicDocuments', 'programData']
    .map(name => [name, join(directory, name)]));
  const helper = await startGameHelper({ port: 0, origin, roots: async () => [steam], folders: places, memory: gameMemory(() => bytes),
    launchers: async () => ({ games: [], programs: [] }), picked: join(directory, 'picked.json') });
  t.after(() => helper.close());
  const ask = (path, body, from = origin) => fetch('http://127.0.0.1:' + helper.port + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: from },
    body: JSON.stringify({ protocol: helperProtocol, ...body }) });
  assert.equal((await (await ask('/hello', {})).json()).memory, true);
  assert.equal((await ask('/memory', { program: 'Lamplighter.exe', reads: [[16, 1]] }, 'https://elsewhere.example')).status, 403);

  const builds = await handMadeTrackers(remote.trackerFolder(profile), []);
  assert.equal(remote.watched(profile, builds)[0].live.memory, true, 'the page is told to follow it');
  const follow = async () => {
    let next = await remote.memory(profile, { tracker: 'lamplighter' }, builds), rounds = 0;
    while (!next.done) {
      const seen = await (await ask('/memory', { program: 'Lamplighter.exe', reads: next.reads, since: next.since })).json();
      next = await remote.memory(profile, { tracker: 'lamplighter', seen }, builds);
      rounds += 1;
    }
    return rounds;
  };
  assert.equal(await follow(), 2);
  assert.equal(await follow(), 1, 'it remembers where to look');
  await host.scan();
  data = await exported();
  assert.deepEqual([data.save.slot, data.live.slot, data.state.live.candles], ['slot2.sav', 'slot2.sav', 9], 'the loaded slot, not the newest file');

  await assert.rejects(remote.memory('player-two', { tracker: 'lamplighter' }, []), /no live tracker/u, 'only the player\'s own');
  await assert.rejects(remote.memory(profile, { tracker: 'lamplighter', seen: { pid: 1, base: 2, build: 'x', blocks: [7] } }, builds), /could not be used/u);
  assert.throws(() => remote.observed(profile, { tracker: 'lamplighter', observation: { values: {} } }, builds), /no live tracker/u);

  bytes = null;
  assert.deepEqual(await (await ask('/memory', { program: 'Lamplighter.exe', reads: [] })).json(), { pid: null });
  assert.equal((await remote.memory(profile, { tracker: 'lamplighter', seen: null }, builds)).done, true);
  await host.scan();
  data = await exported();
  assert.equal(data.save.slot, 'slot1.sav');
  assert.equal(data.live, undefined);
});

test('while the game runs, an old save never takes the place of what it last showed', async t => {
  const { programs, directory } = await place(t);
  const kept = new Map(), db = { setting: key => kept.get(key), set: (key, value) => kept.set(key, value) };
  const remote = remoteDevices(db, { directory, programs }), profile = 'player-one', id = 'lamplighter';
  const home = join(remote.trackerFolder(profile), id), saves = remote.mirror(profile, id);
  await mkdir(home, { recursive: true });
  await mkdir(saves, { recursive: true });
  await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Lamplighter', program: id, live: { program: 'Lamplighter.exe', memory: true },
    device: { folders: ['D:\\Saves\\Lamplighter'] }, save: { folder: saves, files: ['*.sav'] } }));
  const write = async (name, lit, ago) => { await writeFile(join(saves, name), Buffer.from([lit])); const at = new Date(Date.now() - ago); await utimes(join(saves, name), at, at); };
  await write('slot2.sav', 1, 120_000);
  await write('slot1.sav', 3, 60_000);
  let later = 0;
  const start = () => trackerHost({ folder: remote.trackerFolder(profile), programs, mirrored: true, liveEvery: 0, now: () => new Date(Date.now() + later), closed: name => remote.closed(profile, name),
    observe: async tracker => remote.observation(profile, tracker.id), saveFolder: name => remote.mirror(profile, name) });
  const builds = await handMadeTrackers(remote.trackerFolder(profile), []);
  const game = async (slot, candles) => {
    let next = await remote.memory(profile, { tracker: id }, builds);
    const bytes = image(candles);
    bytes.writeUInt8(slot, 64);
    while (!next.done) next = await remote.memory(profile, { tracker: id, seen: { pid: 40, base: 4096, build: 'ab'.repeat(32), blocks: next.reads.map(([from, size]) => bytes.subarray(from, from + size).toString('base64')) } }, builds);
  };
  let host = start();
  const shown = async () => { await host.scan(); await host.scan(); const data = JSON.parse(await readFile(join(home, TRACKER_FILE), 'utf8')); return [data.save.slot, data.state.live?.candles ?? null]; };
  assert.deepEqual(await shown(), ['slot1.sav', null], 'nothing heard of the game yet: the newest save');
  await game(2, 9);
  assert.deepEqual(await shown(), ['slot2.sav', 9]);
  await game(0, 9);
  assert.deepEqual(await shown(), ['slot2.sav', 9], 'a loading screen changes nothing');
  await game(2, 12);
  assert.deepEqual(await shown(), ['slot2.sav', 12], 'and it goes on from there');
  remote.forget(profile, id);
  host = start();
  assert.deepEqual(await shown(), ['slot2.sav', 12], 'a restart changes nothing either');
  await game(0, 12);
  await write('slot2.sav', 2, -1_000);
  assert.deepEqual(await shown(), ['slot2.sav', 12], 'a new save waits for the game');
  await game(2, 4);
  assert.deepEqual(await shown(), ['slot2.sav', 4], 'and the game itself shows what was lost');
  await game(0, 4);
  await write('slot2.sav', 3, -2_000);
  later = 6 * 60_000;
  assert.deepEqual((await shown())[1], null, 'the new save is read');
  await game(2, 15);
  assert.deepEqual(await shown(), ['slot2.sav', 15]);
  await remote.memory(profile, { tracker: id, seen: null }, builds);
  assert.deepEqual((await shown())[1], null, 'closed: the last save');
});

test('a follower sees the running game for a tracker whose reader.js reads its saves', async t => {
  const { programs, directory } = await place(t);
  await mkdir(join(directory, 'tracker-programs', 'harbour-watch'), { recursive: true });
  await writeFile(join(directory, 'tracker-programs', 'harbour-watch', 'main.mjs'), `
import { createInterface } from 'node:readline';
createInterface({ input: process.stdin }).on('line', line => {
  const { op, seen } = JSON.parse(line);
  const answer = op === 'closed' ? {} : op !== 'memory' ? { ok: false, error: 'only follows' }
    : !seen ? { reads: [], modules: ['Harbour.dll'], done: false }
    : !seen.blocks.length ? { reads: [[seen.modules['harbour.dll'].base - seen.base, 1]], modules: ['Harbour.dll'], done: false }
    : { reads: [], done: true, live: true, revision: 1, values: { game: { lit: Buffer.from(seen.blocks[0], 'base64')[0] } } };
  process.stdout.write(JSON.stringify({ ok: true, ...answer }) + '\\n');
});`);
  const kept = new Map(), db = { setting: key => kept.get(key), set: (key, value) => kept.set(key, value) };
  const remote = remoteDevices(db, { directory, programs }), profile = 'player-one', home = join(remote.trackerFolder(profile), 'lamplighter');
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Lamplighter', live: { program: 'Lamplighter.exe', memory: true, follower: 'harbour-watch' },
    device: { folders: ['D:\\Saves\\Lamplighter'] }, save: { folder: remote.mirror(profile, 'lamplighter'), files: ['*.sav'] } }));
  await writeFile(join(home, 'reader.js'), `
function read(files, tools) {
  const game = tools.live ? tools.live.values.game : { lit: Object.values(files)[0][0] };
  return { layout: '${TRACKER_LAYOUT}', game: { title: 'x' }, save: { slot: 'one' }, totals: [], state: {}, live: tools.live ? { slot: 'Running game' } : null,
    lists: [{ key: 'lamps', title: 'Lamps', shape: 'find', items: [0, 1, 2].map(index => ({ key: 'lamp-' + index, name: 'Lamp ' + index, number: index, area: 'Harbour', detail: null, done: index < game.lit })) }] };
}`);
  await mkdir(remote.mirror(profile, 'lamplighter'), { recursive: true });
  await writeFile(join(remote.mirror(profile, 'lamplighter'), 'one.sav'), Buffer.from([1]));
  const host = trackerHost({ folder: remote.trackerFolder(profile), programs, mirrored: true, liveEvery: 0,
    observe: async tracker => remote.observation(profile, tracker.id), saveFolder: id => remote.mirror(profile, id) });
  const lit = async () => {
    await host.scan();
    const data = JSON.parse(await readFile(join(home, TRACKER_FILE), 'utf8'));
    return [data.lists[0].items.filter(item => item.done).length, data.live?.slot ?? null];
  };
  await host.scan();
  assert.deepEqual(await lit(), [1, null], 'the saved game');
  await writeFile(join(remote.mirror(profile, 'lamplighter'), 'one.sav'), Buffer.from([2]));
  assert.deepEqual(await lit(), [2, null], 'a new copy is read on the first look');
  const builds = await handMadeTrackers(remote.trackerFolder(profile), []);
  const round = memoryRounds({ memory: { read: async request => ({ pid: 40, base: 4096, build: 'ab'.repeat(32), ok: request.ranges ? '1' : '', data: request.ranges === '4096,1' ? 'Aw==' : '',
    modules: (request.modules ?? []).map(() => ({ base: 8192, build: 'cd'.repeat(32) })) }) } });
  let next = await remote.memory(profile, { tracker: 'lamplighter' }, builds);
  while (!next.done) next = await remote.memory(profile, { tracker: 'lamplighter', seen: await round({ program: 'Lamplighter.exe', ...next }, ['D:\\Games']) }, builds);
  assert.deepEqual(await lit(), [3, 'Running game'], 'the running game, through the same reader');
  await remote.memory(profile, { tracker: 'lamplighter', seen: null }, builds);
  assert.deepEqual(await lit(), [2, null], 'and the save again once it closes');
});
