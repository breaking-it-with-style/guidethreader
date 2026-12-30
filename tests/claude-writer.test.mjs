import assert from 'node:assert/strict';
import test from 'node:test';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ENTRIES, GONE, SWAPPED, VALUES, changedParts, claudeProgram, claudeStatus, createClaudeWriter, playerClaude, setClaude } from '../app/claude-writer.mjs';
import { storePlayerState } from '../app/checklists.mjs';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';

function applied(before, { changed, partly = {}, gone }) {
  const state = structuredClone(before);
  const inPart = (holder, edits) => {
    const at = name => { const steps = name.split(' › '); return [steps.slice(0, -1).reduce((value, step) => value[step], holder), steps.at(-1)]; };
    for (const [name, value] of Object.entries(edits)) {
      const ending = [ENTRIES, VALUES, SWAPPED].find(end => name.endsWith(end)), [inner, last] = at(ending ? name.slice(0, -ending.length) : name === GONE ? '' : name);
      if (name === GONE) for (const lost of value) { const [from, key] = at(lost); delete from[key]; }
      else if (ending === ENTRIES) for (const [n, entry] of Object.entries(value.entries)) inner[last][n] = entry;
      else if (ending === SWAPPED) assert.deepEqual(inner[last].splice(value.from, value.out.length, ...value.in), value.out);
      else if (ending === VALUES) for (const [label, changes] of Object.entries(value)) {
        const n = parseInt(label, 10), row = inner[last][n], columns = Array.isArray(row) && inner.columns;
        const record = columns ? Object.fromEntries(columns.map((column, k) => [column, row[k]])) : row;
        inPart(record, changes);
        if (columns) inner[last][n] = columns.map(column => record[column]);
      } else inner[last] = value;
    }
  };
  const place = path => { const steps = path.split(' · '); const known = ['playerState', 'partsAskedForEarlier'].includes(steps[0]);
    if (!known || steps.length === 1) return [state, path];
    if (steps[0] === 'playerState' && ['always', 'sections', 'areas', 'progress'].includes(steps[1]) && steps.length > 2) return [state.playerState[steps[1]], steps.slice(2).join(' · ')];
    return [state[steps[0]], steps.slice(1).join(' · ')]; };
  for (const [path, value] of Object.entries(changed)) { const [target, key] = place(path); target[key] = value; }
  for (const [path, edits] of Object.entries(partly)) {
    const [target, key] = place(path), holder = Array.isArray(target[key]) ? { list: target[key] } : target[key];
    inPart(holder, edits);
  }
  for (const path of gone) { const [target, key] = place(path); delete target[key]; }
  return state;
}

test('the changed parts, put into the earlier copy, give exactly the newest state', () => {
  const before = { game: { title: 'Emberfall Chronicles' }, checked: ['a'], playerState: { always: { level: 3, gold: 10 }, equipped: [{ name: 'Oak Bow' }],
    sections: { lanterns: { columns: ['name', 'lit'], rows: [['Pier', false], ['Mill', true]] }, quests: { open: 2 } },
    areas: { 'bench · recipes': { rows: [1, 2] }, 'bench · stock': { moss: 4 } }, progress: { lanterns: ['1 of 2'] } } };
  const after = structuredClone(before);
  after.playerState.always.gold = 0;
  after.playerState.sections.lanterns.rows[0][1] = true;
  after.playerState.areas['bench · stock'] = { moss: 0, thorn: 1 };
  after.playerState.areas['bench · orders'] = [];
  delete after.playerState.sections.quests;
  after.playerState.equipped = [];
  after.partsAskedForEarlier = { 'bag · bolts': 7 };
  const parts = changedParts(before, after);
  assert.deepEqual(applied(before, parts), after);
  assert.deepEqual(parts.gone, ['playerState · sections · quests']);
  assert.ok(!('game' in parts.changed) && !('playerState · sections · quests' in parts.changed));
  assert.deepEqual(changedParts(after, after), { changed: {}, partly: {}, gone: [] });
});

test('of a big table only the changed entries go, whole and with their columns, and they rebuild the newest table exactly', () => {
  const rows = Array.from({ length: 300 }, (_, n) => ['Lantern ' + n, 'Pier ' + n, n, false]);
  const before = { playerState: { sections: { lanterns: { columns: ['name', 'place', 'oil', 'lit'], rows, total: 300, note: 'old' },
    tides: { columns: ['hour', 'height'], rows: Array.from({ length: 400 }, (_, n) => [n, n * 2]) } }, equipped: rows.map(([name]) => ({ name, worn: false })) } };
  const after = structuredClone(before);
  after.playerState.sections.lanterns.rows[7][3] = true;
  after.playerState.sections.lanterns.total = 299;
  delete after.playerState.sections.lanterns.note;
  after.playerState.sections.tides.rows[5][1] = 99;
  after.playerState.equipped[2].worn = true;
  const parts = changedParts(before, after);
  assert.deepEqual(parts.partly['playerState · sections · lanterns'], { ['rows' + ENTRIES]: { columns: ['name', 'place', 'oil', 'lit'], entries: { 7: ['Lantern 7', 'Pier 7', 7, true] } }, total: 299, [GONE]: ['note'] });
  assert.deepEqual(parts.partly['playerState · equipped'], { ['list' + ENTRIES]: { entries: { 2: { name: 'Lantern 2', worn: true } } } });
  assert.deepEqual(parts.changed['playerState · sections · tides'], after.playerState.sections.tides);
  assert.deepEqual(applied(before, parts), after);
  const grown = structuredClone(after);
  grown.playerState.sections.lanterns.rows.splice(3, 0, ['Lantern new', 'Mill', 1, true]);
  const added = changedParts(after, grown);
  assert.deepEqual(applied(after, added), grown);
  assert.deepEqual(added.partly['playerState · sections · lanterns'], { ['rows' + SWAPPED]: { columns: ['name', 'place', 'oil', 'lit'], from: 3, out: [], in: [['Lantern new', 'Mill', 1, true]] } });
});

test('of a big entry only the changed values go, by name, however deep they are', () => {
  const story = 'A long description that stays the same. '.repeat(12);
  const before = { playerState: { sections: { room: { crates: { columns: ['name', 'story', 'where', 'drops'], rows: Array.from({ length: 20 }, (_, n) => ['Crate ' + n, story, { steps: n },
    { columns: ['item', 'chance'], rows: [['Oil', n], ['Moss', 1]] }]) } } } } };
  const after = structuredClone(before);
  for (const row of after.playerState.sections.room.crates.rows) { row[2].steps += 5; row[3].rows[0][1] += 50; }
  after.playerState.sections.room.crates.rows[4][1] = 'Opened.';
  const parts = changedParts(before, after), edits = parts.partly['playerState · sections · room'];
  assert.deepEqual(edits['crates › rows' + VALUES]['3 (Crate 3)']['where › steps'], 8);
  assert.deepEqual(applied(before, parts), after);
  assert.ok(JSON.stringify(parts).length < JSON.stringify(after).length / 3);
});

const answer = (text, more = {}) => ({ result: { is_error: false, result: text, usage: { input_tokens: 2, cache_creation_input_tokens: 900, cache_read_input_tokens: 100, output_tokens: 50 }, ...more }, fetched: ['https://guides.example/emberfall'] });

async function started(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-claude-'));
  const runs = [], forgotten = [], asked = [];
  const state = { reply: () => answer('Pull the lever behind the pier.') };
  const program = { prepare: async () => {}, forget: async id => { forgotten.push(id); },
    run: async turn => { runs.push(turn); turn.onText?.('thinking aloud'); turn.onText?.(null); return state.reply(turn); } };
  const provider = demoProvider();
  const infer = async input => { asked.push(input); return { model: 'gpt-6.2-sol', effort: input.effort, text: 'ChatGPT answer.', searchSources: [] }; };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const own = new Map(), app = await startApp({ directory, port: 0, provider, claude: program, playerClaude: id => own.get(id) ?? null });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const actor = { name: 'Claude fixture', passphrase: 'fixture-passphrase-only' };
  const { id: profile } = app.db.register(actor.name, actor.passphrase);
  app.db.run('UPDATE profiles SET admin=1 WHERE id=?', profile);
  const api = await demoClient(app, actor);
  const { id: campaign } = await api('guide.create', { name: 'Claude adventure', region: 'Lantern Harbor', character: 'Wren', identity: fixtureIdentity });
  const ask = async message => {
    const offered = await api('player.turn', { campaign, message, useModel: true });
    return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  };
  const receipts = () => app.db.all('SELECT data FROM companion_call_receipts WHERE profile=? ORDER BY rowid', profile).map(row => JSON.parse(row.data));
  return { app, api, profile, campaign, ask, runs, forgotten, asked, state, receipts, own };
}

test('Claude writes when the owner turns it on, and a later turn continues with only what changed', async t => {
  const { app, api, profile, campaign, ask, runs, forgotten, asked, receipts } = await started(t);
  assert.deepEqual(await api('guide.claude'), { allowed: true, enabled: false, problem: null, plan: null });
  await ask('where is the first lever');
  assert.equal(runs.length, 0);
  assert.equal((await api('guide.claude', { enabled: true })).enabled, true);
  const before = asked.length;
  const first = await ask('where is the second lever');
  assert.match(JSON.stringify(first), /Pull the lever behind the pier/);
  assert.equal(asked.length, before);
  assert.equal(runs[0].from, undefined);
  assert.match(runs[0].prompt, /Current adventure state/);
  assert.match(runs[0].prompt, /where is the first lever/);
  assert.match(runs[0].prompt, /where is the second lever$/);
  await ask('and the third');
  assert.equal(runs[1].from, runs[0].session);
  assert.notEqual(runs[1].session, runs[0].session);
  assert.ok(runs[1].prompt.length < runs[0].prompt.length);
  assert.match(runs[1].prompt, /where is the second lever/);
  assert.ok(!runs[1].prompt.includes('where is the first lever'));
  assert.deepEqual(forgotten, []);
  const last = receipts().at(-1);
  assert.deepEqual([last.provider, last.continued, last.status, last.usage.read_from_kept, last.publication], ['claude', true, 'completed', 100, 'published']);

  const open = app.db.setting('guide.claude-open');
  app.db.set('guide.claude-open', { [campaign]: { ...open[campaign], read: Date.now() - 56 * 60_000 } });
  await ask('and the fourth');
  assert.equal(runs[2].from, undefined);
  assert.deepEqual([...forgotten].sort(), [runs[0].session, runs[1].session].sort());
  assert.match(runs[2].prompt, /where is the first lever/);
  assert.equal(claudeStatus(app.db, profile).problem, null);
});

test('when Claude can not write, ChatGPT gets the whole request and Settings says why', async t => {
  const { app, api, profile, ask, runs, asked, state, receipts } = await started(t);
  await api('guide.claude', { enabled: true });
  await ask('first');
  state.reply = () => answer('Not logged in', { is_error: true });
  const before = asked.length;
  await ask('second');
  assert.equal(asked.length, before + 1);
  assert.match(JSON.stringify(asked.at(-1).input), /Current adventure state/);
  assert.match((await api('guide.claude')).problem.reason, /Not logged in/);
  assert.equal(receipts().at(-2).status, 'failed');
  await ask('third, still failing');
  assert.equal(runs.at(-1).from, runs[0].session);
  state.reply = () => answer('Back again.');
  await ask('fourth');
  assert.equal(runs.at(-1).from, undefined);
  assert.equal((await api('guide.claude')).problem, null);
  const resetsAt = Math.round(Date.now() / 1000) + 3_600;
  state.reply = turn => { turn.onLimit({ status: 'rejected', resetsAt }); return answer('Limit reached', { is_error: true }); };
  await ask('fifth');
  const count = runs.length;
  await ask('sixth');
  assert.equal(runs.length, count);
  assert.deepEqual([(await api('guide.claude')).problem.limit, (await api('guide.claude')).problem.until], [true, resetsAt * 1000]);
  assert.equal(createClaudeWriter({ db: app.db, program: {}, now: () => resetsAt * 1000 + 1 }).ready(profile), true);
});

test('what the guide looked up in the save goes again with the next turn, and a player without a sign-in of their own can not turn Claude on', async t => {
  const { app, api, profile, campaign, ask, runs, state } = await started(t);
  await api('guide.claude', { enabled: true });
  state.reply = turn => answer(/Save parts you asked for/.test(turn.prompt) ? 'You have four.' : '<<<READ SAVE>>>\nbag · bolts');
  assert.match(JSON.stringify(await ask('how many bolts')), /You have four/);
  assert.equal(runs[1].from, runs[0].session);
  assert.equal(runs[1].instructions, runs[0].instructions);
  assert.deepEqual(app.db.setting('guide.claude-conversation.' + campaign).asked, ['bag · bolts']);
  assert.deepEqual(createClaudeWriter({ db: app.db, program: {} }).askedFor(campaign), ['bag · bolts']);
  app.db.run('UPDATE profiles SET admin=0 WHERE id=?', profile);
  assert.equal(setClaude(app.db, profile, true), false);
  assert.equal(claudeStatus(app.db, profile).allowed, false);
  assert.equal(createClaudeWriter({ db: app.db, program: {} }).ready(profile), false);
});

test('another player writes on their own Claude only, and their limit does not touch the owner', async t => {
  const { app, api, profile, ask, runs, asked, own } = await started(t);
  await api('guide.claude', { enabled: true });
  const second = { name: 'Second player', passphrase: 'second-passphrase-only' };
  const { id: other } = app.db.register(second.name, second.passphrase, profile);
  const theirs = await demoClient(app, second), mine = [];
  const { id: campaign } = await theirs('guide.create', { name: 'Their adventure', region: 'Lantern Harbor', character: 'Sable', identity: fixtureIdentity });
  const write = async message => { const offered = await theirs('player.turn', { campaign, message, useModel: true });
    return offered.approval ? theirs('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered; };
  assert.equal((await theirs('guide.claude', { enabled: true })).allowed, false);
  const before = asked.length;
  await write('where is the bell');
  assert.deepEqual([runs.length, asked.length], [0, before + 1]);
  let reply = () => answer('Ring the bell on the pier.');
  own.set(other, { prepare: async () => {}, forget: async () => {}, run: async turn => { mine.push(turn); return reply(turn); } });
  assert.deepEqual(await theirs('guide.claude'), { allowed: true, enabled: true, problem: null, plan: null });
  assert.match(JSON.stringify(await write('and the second bell')), /Ring the bell on the pier/);
  assert.deepEqual([runs.length, mine.length, asked.length], [0, 1, before + 1]);
  await ask('where is the lever');
  assert.deepEqual([runs.length, mine.length], [1, 1]);
  const resetsAt = Math.round(Date.now() / 1000) + 3_600;
  reply = turn => { turn.onLimit({ status: 'rejected', resetsAt }); return answer('Limit reached', { is_error: true }); };
  await write('and the third bell');
  assert.equal((await theirs('guide.claude')).problem.limit, true);
  assert.equal((await api('guide.claude')).problem, null);
  await write('and the fourth bell');
  await ask('and the next lever');
  assert.deepEqual([runs.length, mine.length, asked.length], [2, 2, before + 3]);
  assert.ok(runs.every(turn => !/bell/.test(turn.prompt)));
  assert.equal((await theirs('guide.claude', { enabled: false })).enabled, false);
  assert.equal((await api('guide.claude')).enabled, true);
});

test('a player has a Claude program once there is a sign-in in their own folder', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ggc-player-claude-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const programFor = playerClaude({ program: 'claude', folder });
  assert.equal(programFor('wren'), null);
  await mkdir(join(folder, 'wren', 'config'), { recursive: true });
  assert.equal(programFor('wren'), null);
  await writeFile(join(folder, 'wren', 'config', '.credentials.json'), '{}');
  assert.equal(typeof programFor('wren').run, 'function');
  assert.equal(programFor('sable'), null);
});

test('the program gets the request on its input, with web reading as its only tools, and its last round is the answer', { skip: process.platform === 'win32' && 'a script can only stand in for the program on Linux' }, async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ggc-claude-program-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const stand = join(folder, 'stand-in.mjs');
  await writeFile(stand, `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2), prompt = readFileSync(0, 'utf8');
writeFileSync(process.env.HOME + '/seen.json', JSON.stringify({ args, length: prompt.length, rules: readFileSync(args[args.indexOf('--system-prompt-file') + 1], 'utf8'), env: Object.keys(process.env) }));
const say = event => console.log(JSON.stringify(event));
say({ type: 'stream_event', event: { type: 'message_start' } });
say({ type: 'assistant', message: { content: [{ type: 'tool_use', input: { url: 'https://guides.example/a' } }] } });
say({ type: 'stream_event', event: { type: 'message_start' } });
say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Héllo' } } });
say({ type: 'result', is_error: false, result: 'Héllo', usage: {} });
`);
  await chmod(stand, 0o700);
  const program = claudeProgram({ program: stand, folder }), heard = [];
  await program.prepare();
  const { result, fetched } = await program.run({ prompt: 'é'.repeat(2_000_000), instructions: 'R'.repeat(300_000), effort: 'medium', session: 'one', from: 'zero', onText: part => heard.push(part) });
  assert.equal(result.result, 'Héllo');
  assert.deepEqual([heard, fetched], [[null, null, 'Héllo'], ['https://guides.example/a']]);
  const seen = JSON.parse(await readFile(join(folder, 'seen.json'), 'utf8'));
  assert.deepEqual([seen.length, seen.rules.length], [2_000_000, 300_000]);
  assert.equal(seen.args[seen.args.indexOf('--tools') + 1], 'WebSearch,WebFetch');
  assert.ok(seen.args.includes('--fork-session') && seen.args.includes('--safe-mode'));
  assert.ok(!seen.env.some(name => name.startsWith('GGC_')));
  assert.deepEqual(await readdir(join(folder, 'work')), []);
  assert.equal(claudeProgram({ folder, program: '' }), null);
});

function understood(prompt, before) {
  const full = prompt.split('Current adventure state (application data):\n')[1];
  const after = text => { let depth = 0, quoted = false; for (let n = 0; n < text.length; n++) { const c = text[n];
    if (quoted) { if (c === '\\') n++; else if (c === '"') quoted = false; } else if (c === '"') quoted = true;
    else if ('{['.includes(c)) depth++; else if ('}]'.includes(c) && !--depth) return JSON.parse(text.slice(0, n + 1)); } };
  if (full) return after(full);
  const part = (text, otherwise) => { const found = prompt.split(text)[1]; return found ? after(found) : otherwise; };
  return applied(before, { changed: part('replaces the earlier copy of that part:\n', {}), partly: part('the same as in your earlier copy:\n', {}), gone: part('ask for the part if you need it):\n', []) });
}

test('over a long night every page has exactly the newest save, with one full load, through breaks and a full window', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-claude-night-'));
  const app = await startApp({ directory, port: 0, provider: demoProvider() });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const { id: profile } = app.db.register('Night fixture', 'fixture-passphrase-only');
  app.db.run('UPDATE profiles SET admin=1 WHERE id=?', profile);
  setClaude(app.db, profile, true);
  let clock = Date.parse('2030-01-01T18:00:00Z'), size = 700_000, seed = 7;
  const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const memory = new Map(), read = new Map(), runs = [];
  const program = { prepare: async keep => { runs.keep = keep; }, forget: async session => { memory.delete(session); },
    run: async turn => {
      assert.ok(!turn.from || memory.has(turn.from), 'the conversation it continues is still there');
      assert.ok(!turn.from || clock - read.get(turn.from) < 60 * 60_000, 'and was read less than an hour ago');
      if (turn.from) read.set(turn.from, clock);
      const pause = /taking a break/.test(turn.prompt), from = memory.get(turn.from);
      const state = pause ? from.state : understood(turn.prompt, from?.state);
      const full = from ? from.size + (pause ? 100 : 25_000) : size;
      memory.set(turn.session, { state, size: full }); read.set(turn.session, clock);
      runs.push({ ...turn, pause, state });
      return { result: { is_error: false, result: pause ? 'ok' : 'Page ' + runs.length, usage: { input_tokens: 2, cache_creation_input_tokens: turn.from ? 50 : full, cache_read_input_tokens: turn.from ? full : 0, output_tokens: 10 } }, fetched: [] };
    } };
  const writer = createClaudeWriter({ db: app.db, program, now: () => clock });
  let state = { game: { title: 'Emberfall Chronicles' }, playerState: { always: { level: 1, gold: 50 }, equipped: [], progress: {},
    sections: { lanterns: { columns: ['name', 'lit'], rows: Array.from({ length: 240 }, (_, n) => ['Lantern ' + n, false]) } },
    areas: Object.fromEntries(Array.from({ length: 12 }, (_, n) => ['bag · pocket ' + n, { moss: n, bolts: n * 3 }])) } };
  const talk = [];
  const minutes = async (n, here = true) => { for (let k = 0; k < n; k++) { clock += 60_000; if (here) writer.touch('night'); await writer.keepReady(); } };
  for (let page = 0; page < 40; page++) {
    state = structuredClone(state);
    for (let n = 0; n < 1 + random(6); n++) {
      state.playerState.always.gold = random(9_999);
      state.playerState.sections.lanterns.rows[random(40)][1] = random(2) === 1;
      state.playerState.areas['bag · pocket ' + random(12)] = { moss: random(500), bolts: random(500) };
      if (random(5) === 0) delete state.playerState.areas['bag · pocket ' + random(12)];
    }
    const written = await writer.write(profile, 'night', { instructions: 'Rules', talk: [...talk], state, notes: { journal: 'Journal ' + page }, message: 'Continue' });
    assert.deepEqual(runs.at(-1).state, state, 'page ' + page);
    talk.push({ role: 'assistant', content: written.text });
    await minutes(page % 10 === 9 ? 170 : 10 + random(20));
  }
  const pages = runs.filter(run => !run.pause), breaks = runs.filter(run => run.pause);
  assert.equal(pages.length, 40);
  assert.equal(pages.filter(run => !run.from).length, 1);
  assert.ok(pages.filter(run => run.from === pages[0].session).length > 1, 'a full conversation went back to its first page');
  assert.ok(breaks.length > 0);
  writer.touch('night'); const closed = runs.length;
  await minutes(50, false);
  assert.equal(runs.length, closed);
  const before = runs.length;
  await minutes(12 * 60, false);
  assert.ok(runs.length - before <= 2, 'once for the last touch');
  assert.deepEqual(app.db.setting('guide.claude-open'), {});
  await writer.write(profile, 'night', { instructions: 'Rules', talk: [...talk], state, notes: { journal: 'Morning' }, message: 'Continue' });
  assert.equal(runs.at(-1).from, undefined);
  assert.deepEqual(runs.at(-1).state, state);
});

test('a refresh that had to load everything again stops instead of paying for it every hour', async t => {
  const { app, api, profile, campaign, ask, runs, state, receipts } = await started(t);
  await api('guide.claude', { enabled: true });
  await ask('first');
  let clock = Date.now() + 49 * 60_000;
  const writer = createClaudeWriter({ db: app.db, now: () => clock, program: { prepare: async () => {}, forget: async () => {},
    run: async turn => { runs.push(turn); return answer('ok'); } } });
  writer.touch(campaign, clock);
  await writer.keepReady();
  assert.equal(runs.length, 2);
  assert.deepEqual([receipts().at(-1).stage, receipts().at(-1).status], ['kept-ready', 'completed']);
  clock += 49 * 60_000;
  writer.touch(campaign, clock);
  await writer.keepReady();
  assert.equal(runs.length, 2);
});

test('once the guide is written live, its old conversation is not kept ready any more', async t => {
  const { app, api, ask, campaign, state } = await started(t);
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  state.reply = () => answer('<<<WALKTHROUGH>>>\n## The pier\n\n- [ ] Pull the lever\n\n<<<CONTINUE>>>');
  await api('guide.claude', { enabled: true });
  await ask('start the guide');
  const open = () => Object.keys(app.db.setting('guide.claude-open') ?? {});
  assert.deepEqual(open(), [campaign]);
  storePlayerState(app.db, campaign, { location: 'Quay' });
  await api('guide.prepareNext', { campaign, start: false, page: { boxes: 9, ticked: 0 } });
  assert.deepEqual(open(), []);
});
