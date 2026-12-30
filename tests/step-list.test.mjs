import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { storeChecklists, storePlayerState, storeTotals } from '../app/checklists.mjs';
import { pageToDo, LIVE_OFF, createLiveGuide, liveInstructions, openNear, openThings, pagesOf, readLive, splitLive } from '../app/step-list.mjs';
import { applyEdits, emptyList } from '../app/steps.mjs';
import { amountIn, deathMarks, diedBetween, heldIn, ownSave } from '../app/where-the-player-is.mjs';

const owner = { name: 'Live owner', passphrase: 'fixture-passphrase-only' };
const until = async (check, what) => {
  for (let tries = 0; tries < 300; tries++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail('timed out waiting for ' + what);
};
const THINGS = ['Brass Key', 'Tin Whistle', 'Copper Bell', 'Silver Oar', 'Glass Eye', 'Pearl Pin', 'Old Map', 'Red Sail'];
const id = n => 'crates|' + n;
const step = (n, more) => ({ text: '**' + THINGS[n] + ' on the quay.** Walk past the anchor.\n- Open the crate.\n\n- [ ] **' + THINGS[n] + '** collected.', place: 'Harbor / Quay', things: [id(n)], ...more });
const page = { title: '1.2 — Harbor: The Quay', area: 'Harbor', intro: '*Two crates so far*' };
const first = () => [0, 1, 2, 3, 4, 5].map(n => step(n, n ? {} : { page }));
const live = (answer, reply = '') => reply + '\n<<<LIVE>>>\n' + JSON.stringify(answer) + '\n<<<JOURNAL>>>\nUNCHANGED';
const OLD = '## 1.1 — Harbor: Arrival\n\n1. **Get off the boat.**\n   - [ ] Off the boat.\n<<<WALKTHROUGH: Harbor>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED';

async function setup(t, reply) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-live-')), provider = demoProvider(), calls = [];
  const infer = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort, text: calls.length === 1 ? OLD : await reply(request, calls.length) }; };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = profile => Object.assign(forProfile(profile), { infer });
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Live run', region: 'Harbor', character: 'Wren', identity: fixtureIdentity });
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  const game = app.db.get('SELECT game FROM campaigns WHERE id=?', campaign).game;
  const play = (done, place = 'Quay') => {
    storePlayerState(app.db, campaign, { world: 'Harbor', location: place, bag: { rope: 3 } });
    storeChecklists(app.db, { game, campaign, origin: 'fixture', lists: [{ key: 'crates', title: 'Crates', shape: 'find',
      items: THINGS.map((name, n) => ({ key: String(n), name, area: 'Harbor', done: done.includes(n) })) }] });
  };
  const ask = async (message, extra = {}) => {
    const offered = await api('player.turn', { campaign, message, useModel: true, ...extra });
    return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  };
  const look = (end = false) => api('guide.prepareNext', { campaign, page: end ? { boxes: 1, ticked: 1, atEnd: true } : { boxes: 9, ticked: 0 } });
  const written = () => until(async () => (await look()).state !== 'writing', 'the steps');
  const pages = async () => Promise.all((await look()).documents.map(async row => (await api('guide.document', { campaign, id: row.id }))));
  const steps = () => readLive(app.db, campaign).list.steps;
  await ask('start the guide');
  return { app, api, ask, calls, campaign, play, look, written, pages, steps };
}
test('a browser throws away what it stored of the site once after a release', async t => {
  const { app } = await setup(t, () => live({ edits: [] }));
  const open = cookie => fetch('http://127.0.0.1:' + app.port + '/companion', { headers: cookie ? { cookie } : {} }), first = await open();
  assert.equal(first.headers.get('clear-site-data'), '"cache"');
  assert.equal(first.headers.get('cache-control'), 'no-store');
  const had = first.headers.get('set-cookie').split(';')[0];
  assert.equal((await open('other=1; ' + had)).headers.get('clear-site-data'), null);
  assert.equal((await open('guide-page=older')).headers.get('clear-site-data'), '"cache"');
});

test('an open page hears which version of the page the app has, live or not', async t => {
  const { app, campaign, play, look } = await setup(t, () => live({ edits: [] }));
  const before = await look();
  assert.match(before.version, /^[0-9a-f]{8,}/u);
  play([]);
  const now = await look();
  assert.equal(now.live, true);
  assert.equal(now.version, before.version);
});

const ticked = markdown => [...markdown.matchAll(/- \[(.)\]/gu)].map(box => box[1] === 'x');

test('the pages look as ever, tick themselves off, come back after a death, and grow when the steps run low', async t => {
  const { ask, calls, play, look, written, pages, steps } = await setup(t, (request, n) =>
    n === 2 ? live({ plan: 'The quay first.', edits: [{ op: 'add', after: null, steps: first() }] }) :
      n === 3 ? live({ edits: [{ op: 'add', after: 6, steps: [step(6), step(7, { page: { title: '1.3 — Harbor: The Sail', area: 'Harbor' } })] }] }) : live({ edits: [] }));
  play([]);
  assert.equal((await look()).state, 'offered');
  assert.equal(calls.length, 1, 'nothing is written while the page they have is not finished');
  assert.equal((await look(true)).state, 'writing');
  await written();
  const sent = JSON.stringify(calls[1].input);
  assert.match(sent, /start the guide/u);
  assert.match(sent, /"newestPage\\":|newestPage/u);
  assert.match(sent, /\[\\"7\\",\\"Red Sail\\"\]/u);
  assert.match(calls[1].instructions, /THE LIVE GUIDE/u);
  let shown = await pages();
  assert.deepEqual(shown.map(row => row.title), ['1.1 — Harbor: Arrival', '1.2 — Harbor: The Quay']);
  assert.equal(shown[1].content.area, 'Harbor');
  assert.match(shown[1].content.markdown, /^## 1\.2 — Harbor: The Quay\n\*Two crates so far\*\n\n1\. \*\*Brass Key on the quay\.\*\* Walk past the anchor\.\n   - Open the crate\.\n\n   - \[ \] \*\*Brass Key\*\* collected\.\n\n---\n\n2\. \*\*Tin Whistle/u);
  const turned = await ask('Continue the adventure', { prepared: true, newest: shown[0].id });
  assert.equal(turned.documentSection.title, '1.2 — Harbor: The Quay');
  assert.equal(turned.continueReady, true);
  assert.equal(calls.length, 2);
  play([0]);
  shown = await pages();
  assert.deepEqual(ticked(shown[1].content.markdown), [true, false, false, false, false, false]);
  assert.equal(shown[1].history.length, 1, 'still one version of the page');
  play([]);
  assert.deepEqual(ticked((await pages())[1].content.markdown), Array(6).fill(false));
  const { stamp } = await look();
  assert.equal(calls.length, 2);
  play([0, 1]);
  assert.equal((await look()).state, 'writing');
  await written();
  assert.notEqual((await look()).stamp, stamp);
  shown = await pages();
  assert.deepEqual(shown.map(row => row.title), ['1.1 — Harbor: Arrival', '1.2 — Harbor: The Quay', '1.3 — Harbor: The Sail']);
  assert.deepEqual(ticked(shown[1].content.markdown), [true, true, false, false, false, false, false], 'what was done stays');
  play([0, 1, 2, 3]);
  await look(); await written();
  const before = calls.length;
  for (let n = 0; n < 5; n++) await look(true);
  assert.equal(calls.length, before);
  assert.equal(steps().length, 8);
});

test('a box the player ticks counts, and one they untick is open again', async t => {
  const { app, api, campaign, play, look, written, steps } = await setup(t, () => live({ edits: [{ op: 'add', after: null, steps: first() }] }));
  play([]);
  await look(true); await written();
  const box = { campaign, context: '1.2 — Harbor: The Quay', label: 'Copper Bell collected.' };
  await api('guide.tick', { ...box, done: true });
  assert.deepEqual(steps().map(row => row.done), [null, null, 'player', null, null, null]);
  await api('guide.tick', { ...box, done: false });
  assert.equal(steps()[2].done, null);
  await api('guide.tick', { ...box, context: '1.1 — Harbor: Arrival', done: true });
  assert.equal(steps()[2].done, null, 'a box on another page');
  const shown = pagesOf(readLive(app.db, campaign).list)[0].id;
  await api('guide.tick', { ...box, context: '', page: shown, done: true });
  assert.equal(steps()[2].done, 'player');
});

test('a step with two boxes ticks each on its own, by the player or by the save, and is done once both are', async t => {
  const two = { text: '**Two crates at the chef statue.**\n\n- [ ] **Brass Key** collected.\n- [ ] **Tin Whistle** collected.', place: 'Harbor / Quay', things: [id(0), id(1)], page };
  const { api, campaign, play, look, written, pages, steps } = await setup(t, () => live({ edits: [{ op: 'add', after: null, steps: [two, ...first().slice(2)] }] }));
  play([]);
  await look(true); await written();
  const shown = async () => (await pages()).find(row => /Chef statue/iu.test(row.content.markdown)).content.markdown;
  const box = { campaign, context: page.title };
  await api('guide.tick', { ...box, label: 'Tin Whistle collected.', done: true });
  assert.equal(steps()[0].done, null, 'one box is not the step');
  assert.match(await shown(), /\[ \] \*\*Brass Key\*\*[^\n]*\n\s*- \[x\] \*\*Tin Whistle\*\*/u);
  play([0]);
  await look();
  assert.match(await shown(), /\[x\] \*\*Brass Key\*\*/u, 'the save shows the crate opened');
  await api('guide.tick', { ...box, label: 'Brass Key collected.', done: true });
  assert.equal(steps()[0].done, 'player');
  await api('guide.tick', { ...box, label: 'Tin Whistle collected.', done: false });
  assert.equal(steps()[0].done, null);
  assert.match(await shown(), /\[x\] \*\*Brass Key\*\*[^\n]*\n\s*- \[ \] \*\*Tin Whistle\*\*/u, 'unticking one leaves the other');
});

test('asking for a way out is answered in the chat and changes the page in the same go', async t => {
  const { api, ask, calls, campaign, play, look, written, pages } = await setup(t, request => /skip the bell/u.test(request.input.at(-1).content) ?
    live({ edits: [{ op: 'drop', id: 3 }] }, 'Dropped it.') : live({ edits: [{ op: 'add', after: null, steps: first() }] }));
  play([]);
  await look(true); await written();
  const answer = await ask('skip the bell', { stuck: true });
  assert.equal(answer.communication[0].text, 'Dropped it.');
  assert.doesNotMatch((await pages())[1].content.markdown, /Copper Bell/u);
  assert.equal(calls.length, 3);
  const { messages } = await api('guide.messages', { campaign });
  assert.deepEqual(messages.slice(-2).map(row => row.body), ['skip the bell', 'Dropped it.'], 'the steps themselves are not chat');
});

test('Next page with nothing written yet writes the page', async t => {
  const { ask, calls, play } = await setup(t, (request, n) => live({ edits: [{ op: 'add', after: n === 2 ? null : 6, steps: n === 2 ? first() : [step(6, { page: { title: '1.3 — Harbor: The Map' } })] }] }));
  play([]);
  assert.equal((await ask('Continue the adventure', { prepared: true })).documentSection.title, '1.2 — Harbor: The Quay');
  const same = await ask('Continue the adventure', { prepared: true });
  assert.equal(same.documentSection.title, '1.2 — Harbor: The Quay');
  assert.match(same.communication[0].text, /not through these steps yet/u);
  assert.equal(calls.length, 2);
  play([0, 1]);
  assert.equal((await ask('Continue the adventure', { prepared: true })).documentSection.title, '1.3 — Harbor: The Map');
  assert.match(calls[2].input.at(-1).content, /pressed Next page/u);
  assert.equal(calls.length, 3);
});

test('when the save can not show what is left, the player\'s word that they are through counts', async t => {
  const walk = n => ({ text: '**Walk past pier ' + n + '.**\n\n- [ ] Past it.', place: 'Harbor / Quay', things: [] });
  const { ask, calls, play } = await setup(t, (request, n) => live({ edits: [{ op: 'add', after: n === 2 ? null : 6, steps: n === 2 ? [{ ...walk(1), page }, ...[2, 3, 4, 5, 6].map(walk)] : [step(6, { page: { title: '1.3 — Harbor: The Map' } })] }] }));
  play([]);
  await ask('Continue the adventure', { prepared: true });
  assert.equal((await ask('Continue the adventure', { prepared: true })).documentSection.title, '1.3 — Harbor: The Map');
  assert.equal(calls.length, 3);
});

test('a step named after something the tracker lists is linked to it, or left alone, and asked about once', async t => {
  const bare = n => step(n, { things: [], ...(n ? {} : { page }) });
  const { calls, play, look, written, steps } = await setup(t, (request, n) => n === 2 ? live({ edits: [{ op: 'add', after: null, steps: [bare(0), bare(1), step(2), step(3), step(4)] }] }) :
    n === 3 ? live({ edits: [{ op: 'change', id: 1, things: [id(0)] }] }) : live({ edits: [{ op: 'change', id: 2, text: step(1).text + ' Mind the rope.' }] }));
  play([]);
  await look(true); await written();
  assert.match(calls[2].input.at(-1).content, /Step 1 has no things, but the tracker lists "Brass Key" as crates\|0\./u);
  assert.deepEqual(steps().map(row => row.things), [[id(0)], [], [id(2)], [id(3)], [id(4)]]);
  play([0]);
  await look(); await written();
  assert.deepEqual([steps()[0].done, steps()[1].done], ['tracker', null]);
  assert.match(steps()[1].text, /Mind the rope/u);
  assert.equal(calls.length, 4, 'the same question is not paid for twice');
});

test('a step is asked about its open namesake also when something done elsewhere has the same name', async t => {
  const { app, calls, campaign, look, written } = await setup(t, (request, n) => live({ edits: n === 2 ? [{ op: 'add', after: null, steps: [step(0, { things: [], page }), ...first().slice(1)] }] : [] }));
  const game = app.db.get('SELECT game FROM campaigns WHERE id=?', campaign).game;
  storePlayerState(app.db, campaign, { world: 'Harbor', location: 'Quay' });
  storeChecklists(app.db, { game, campaign, origin: 'fixture', lists: [
    { key: 'crates', title: 'Crates', shape: 'find', items: THINGS.map((name, n) => ({ key: String(n), name, area: 'Harbor', done: false })) },
    { key: 'recipes', title: 'Recipes', shape: 'find', items: [{ key: 'r1', name: 'Brass Key', done: true }] }] });
  await look(true); await written();
  assert.match(calls[2].input.at(-1).content, /Step 1 has no things, but the tracker lists "Brass Key" as crates\|0\./u);
});

test('what does not fit is asked once more, and an answer that can not be read changes nothing', async t => {
  const { calls, play, look, written, steps } = await setup(t, (request, n) =>
    n === 2 ? live({ edits: [{ op: 'add', after: null, steps: [...first().slice(0, 5), step(5, { place: 'Island' })] }] }) :
      n === 3 ? live({ edits: [{ op: 'change', id: 6, place: 'Harbor / Quay' }] }) : 'Sorry, what?');
  play([]);
  await look(true); await written();
  assert.match(calls[2].input.at(-1).content, /has crates\|5 in Harbor, the step says Island/u);
  assert.equal(steps()[5].place, 'Harbor / Quay');
  play([0, 1]);
  await look(); await written();
  assert.equal(calls.length, 5, 'asked once more');
  assert.equal((await look()).state, 'failed');
  assert.equal(calls.length, 5, 'and not over and over');
  assert.equal(steps().length, 6, 'the list is as it was');
});

test('everything still to do is sent once, with nothing left out', () => {
  const songs = Array.from({ length: 40 }, (_, n) => ({ key: 'song-' + n, name: 'Song ' + n, number: n + 1, area: n % 2 ? 'North' : null, detail: 'Play it.' }));
  const of = (list, title, rows) => rows.map(row => ({ id: list + '|' + row.key, title, done: 0, ...row }));
  const rows = [...of('easy', 'Easy', songs), ...of('hard', 'Hard', songs.slice(1)), ...of('keys', 'Keys', [
    { key: 'a|b', name: '', number: null, area: 'Harbor', detail: null }, { key: 'song-3', name: 'Song 3', number: null, area: 'North', detail: 'Found, not played.' }]),
    ...of('more-keys', 'Keys', [{ key: 'c', name: 'Third', number: null, area: 'Harbor', detail: null }])];
  const tables = openThings(rows), back = [];
  for (const { id, columns, areas } of Object.values(tables)) for (const [area, details] of Object.entries(areas)) for (const [detail, things] of Object.entries(details)) for (const thing of things) {
    const row = Object.fromEntries(columns.map((name, n) => [name, thing[n]]));
    for (const one of [id].flat()) back.push([one.replace('<key>', () => row.key), row.name, row.number ?? null, area || null, detail || null]);
  }
  const sorted = list => list.map(row => JSON.stringify(row)).sort();
  assert.deepEqual(sorted(back), sorted(rows.map(row => [row.id, row.name, row.number, row.area, row.detail])));
  assert.deepEqual(Object.keys(tables), ['Easy', 'Easy + Hard', 'Keys', 'Keys (more-keys)']);
  assert.ok(JSON.stringify(tables).match(/Song 5"/gu).length === 1, 'what two lists share stands there once');
});

test('a thing given by its key alone is found, and an area that is no place is not held against a step', async t => {
  const { app, campaign, play, look, written, steps, calls } = await setup(t, () => live({ edits: [{ op: 'add', after: null, steps: first().map((row, n) => ({ ...row, things: [String(n)], place: 'Ferry' })) }] }));
  play([]);
  storePlayerState(app.db, campaign, { location: 'Quay', places: ['Quay', 'Ferry'] });
  await look(true); await written();
  assert.equal(calls.length, 2, 'nothing to ask again');
  assert.deepEqual(steps().map(row => row.things), [0, 1, 2, 3, 4, 5].map(n => [id(n)]));
});

test('only a guide that follows the player in a game that says where they are is written live', async t => {
  const { app, campaign, play, look } = await setup(t, () => live({ edits: [] }));
  assert.equal((await look()).live, undefined, 'no place known');
  play([]);
  assert.equal((await look()).live, true);
  app.db.set(LIVE_OFF + campaign, true);
  assert.equal((await look()).live, undefined);
  app.db.set(LIVE_OFF + campaign, false);
  app.db.run(`UPDATE campaigns SET mode='complete' WHERE id=?`, campaign);
  assert.equal((await look()).live, undefined);
});

test('it has the counts, stays on without a place, and near the end does not ask again in every room', async t => {
  const { app, calls, campaign, play, look, written } = await setup(t, (request, n) => live({ edits: n === 2 ? [{ op: 'add', after: null, steps: first() }] : [] }));
  play([]);
  storeTotals(app.db, campaign, [{ key: 'crates', title: 'Crates', area: 'Harbor', done: 0, total: 8 }]);
  await look(true); await written();
  assert.match(JSON.stringify(calls[1].input), /trackerTotals.{0,200}Crates 0\/8/u);
  play([0, 1]);
  await look(); await written();
  const before = calls.length;
  for (const place of ['Pier', 'Inn', 'Quay']) { play([0, 1], place); await look(); await written(); }
  assert.equal(calls.length, before);
  storePlayerState(app.db, campaign, { bag: { rope: 3 } });
  assert.equal((await look()).live, true, 'no place in this reading');
});

test('a bad reading does not count until it lasts, and walking somewhere proves nothing', async t => {
  const { app, campaign, play } = await setup(t, () => live({ edits: [] }));
  const profile = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign).profile;
  let clock = 0, writes = [];
  const guide = createLiveGuide({ db: app.db, now: () => clock, write: async (p, c, turn) => { writes.push(turn.message); turn.state(); return turn.finish(live({ edits: writes.length === 1 ? [{ op: 'add', after: null, steps:
    [step(1, { page }), { text: '**Walk to the pier.**', place: 'Harbor / Pier' }, ...[2, 3, 4, 5, 6].map(n => step(n)), step(7, { place: 'Harbor / Inn' })] }] : [] }), async () => live({ edits: [] })); } });
  const at = async minutes => { clock = minutes * 60_000; await guide.look(profile, campaign); await new Promise(done => setTimeout(done, 5)); };
  const walked = () => readLive(app.db, campaign).list.steps[1].done;
  play([0]); await at(1); await at(3);
  assert.equal(writes.length, 1);
  play([]); await at(4); play([0]); await at(4.5); await at(8);
  assert.equal(writes.length, 1);
  play([]); await at(9); await at(10.5);
  assert.equal(writes.length, 2);
  assert.match(writes[1], /The player died.*open again/u);
  play([], 'Inn'); await at(11); await at(13);
  assert.equal(walked(), null);
  play([1, 2], 'Inn'); await at(14);
  assert.equal(walked(), 'passed');
  assert.match(pagesOf(readLive(app.db, campaign).list)[0].markdown, /Walk to the pier\.\*\*\n\n   - \[ \] Done\./u);
});

async function clocked(t, more = () => [], change = steps => steps) {
  const { app, campaign, play } = await setup(t, () => live({ edits: [] }));
  const profile = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign).profile;
  let clock = 0;
  const writes = [], guide = createLiveGuide({ db: app.db, now: () => clock, write: async (p, c, turn) => {
    writes.push({ message: turn.message, state: turn.state() });
    return turn.finish(live({ edits: writes.length === 1 ? [{ op: 'add', after: null, steps: change(first()) }] : more(writes.length) }), async () => live({ edits: [] }));
  } });
  const after = async (seconds, done, state) => {
    play(done, state?.location); if (state) storePlayerState(app.db, campaign, { world: 'Harbor', location: 'Quay', ...state });
    clock += seconds * 1000;
    const before = writes.length;
    await guide.look(profile, campaign); await new Promise(done => setTimeout(done, 5));
    return writes.length > before ? writes.at(-1).message : null;
  };
  return { app, campaign, writes, after };
}

test('saving, closing the game and starting it again are no deaths', async t => {
  const { app, campaign, after } = await clocked(t), diedAt = () => readLive(app.db, campaign).diedAt;
  const game = (clock, saved, exp = 100) => ({ live: { playtime: clock, exp, game_over: false }, playtime: saved }), file = saved => ({ live: {}, playtime: saved, exp: 80 });
  await after(5, [0], game(100, 50)); await after(60, [0], game(160, 50));
  for (let n = 0; n < 4; n++) {
    assert.equal(await after(5, [0], file(158)), null);
    assert.equal(await after(5, [0], game(170, 158)), null);
    assert.equal(await after(60, [0], file(158)), null);
    assert.equal(await after(60, [0], game(159, 158, 80)), null);
  }
  assert.equal(diedAt(), 0);
  await after(5, [0, 1], game(170, 158)); await after(60, [0], file(158));
  assert.equal(readLive(app.db, campaign).list.steps.find(step => step.things[0] === id(1)).done, null);
  await after(5, [0], game(159, 158)); await after(60, [0], game(219, 158));
  const before = diedAt(); await after(5, [0], game(160, 158));
  assert.ok(diedAt() > before);
});

test('steps put in another order open the page to go on from', async t => {
  const at = (place, ...keys) => ({ text: '**Go to the ' + place + '.**', place: 'Harbor / ' + place, ...(keys.length ? { proof: { in: 'bag', name: keys[0], atLeast: 1 } } : {}) });
  const { app, campaign, after } = await clocked(t, () => [], () => [at('Quay', 'rope'), at('Mill', 'bell'), at('Quay', 'oar'), at('Mill', 'lamp'), ...[1, 2, 3, 4].map(() => at('Beacon', 'fire'))]);
  const bag = (held, playtime, location) => ({ location, bag: { rope: 0, bell: 0, oar: 0, lamp: 0, fire: 0, ...held }, playtime }), next = () => pageToDo(readLive(app.db, campaign));
  await after(5, [], bag({}, 100, 'Quay'));
  await after(5, [], bag({ bell: 1 }, 160, 'Mill'));
  assert.equal(next().at, 0);
  await after(200, [], bag({ bell: 1 }, 360, 'Mill'));
  assert.ok(next().at > 0);
  assert.equal(next().page, pagesOf(readLive(app.db, campaign).list)[0].id);
});

test('a death is put right without the model, unless the steps miss something they need or lost', async t => {
  const rope = atLeast => ({ in: 'bag', name: 'rope', atLeast });
  const { app, campaign, writes, after } = await clocked(t, () => [], list => { list[3].needs = [rope(3)]; list[2] = { text: '**Coil the rope.**', place: 'Harbor / Quay', proof: rope(5) };
    return [...list, ...[1, 2, 3, 4, 5].map(n => ({ text: '**Rest ' + n + '.**', place: 'Harbor / Quay' }))]; });
  const bag = (held, playtime, location = 'Quay') => ({ location, bag: { rope: held }, playtime }), done = () => readLive(app.db, campaign).list.steps.map(step => step.done);
  assert.match(await after(5, [6], bag(3, 100)), /list is empty/u);
  assert.equal(await after(60, [0, 6], bag(5, 160)), null);
  assert.deepEqual(done().slice(0, 3), ['tracker', null, 'tracker']);
  assert.equal(pageToDo(readLive(app.db, campaign)).at, 0, 'getting on moves nobody');
  assert.equal(await after(5, [6], bag(3, 90)), null);
  assert.deepEqual(done().slice(0, 3), [null, null, null]);
  const went = pageToDo(readLive(app.db, campaign));
  assert.ok(went.at > 0);
  assert.equal(went.page, pagesOf(readLive(app.db, campaign).list)[0].id);
  for (let n = 0; n < 5; n++) assert.equal(await after(10, [6], bag(3, 100)), null);
  assert.equal(pageToDo(readLive(app.db, campaign)).at, went.at);
  for (let n = 0; n < 30; n++) {
    await after(60, [6], bag(3, 200)); await after(5, [6], bag(3, 95));
    assert.equal(await after(10, [6], bag(3, 105)), null);
  }
  assert.equal(writes.length, 1);
  await after(60, [6], bag(3, 300));
  assert.equal(await after(5, [6], bag(1, 95)), null);
  assert.match(await after(10, [6], bag(1, 105)), /The player died.*not what they had/u);
  assert.equal(writes.at(-1).state.playerState.always.bag.rope, 1);
  assert.equal(await after(10, [6], bag(1, 115)), null, 'once for each death');
  await after(60, [6], bag(1, 300));
  await after(5, [], bag(1, 200));
  assert.match(await after(10, [], bag(1, 210)), /The player died/u);
});

test('with no guide on screen nothing is written, whatever there is to write', async t => {
  const { api, calls, campaign, play, look, written } = await setup(t, () => live({ edits: [{ op: 'add', after: null, steps: first() }] }));
  const home = () => api('guide.prepareNext', { campaign, page: { boxes: 1, ticked: 1, atEnd: true, nearEnd: true }, using: false, idle: 0 });
  play([]);
  await home(); await home();
  assert.equal(calls.length, 1, 'the first steps wait for somebody to use the guide');
  await look(true); await written();
  assert.equal(calls.length, 2);
  play([0, 1, 2, 3, 4, 5]);
  const { documents } = await home();
  assert.ok(documents.length > 1);
  await home();
  assert.equal(calls.length, 2);
  await api('guide.prepareNext', { campaign, page: { boxes: 6, ticked: 6 }, using: true, idle: 0 }); await written();
  assert.equal(calls.length, 3);
});

test('late in a long game the model gets the newest finished steps, what is unsure, and can ask for the rest', async t => {
  const { app, campaign, play } = await setup(t, () => live({ edits: [] }));
  const profile = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign).profile;
  const guide = createLiveGuide({ db: app.db, write: async () => ({ failed: false }) });
  play([], 'Quay');
  const many = done => Array.from({ length: 170 }, (_, n) => ({ id: n + 1, place: 'Quay', things: n === 3 ? [step(0).things[0]] : [], text: `**Walk ${n + 1}.** Go on.\n- [ ] **Walk ${n + 1}** done.`, ...(n < done ? { done: n === 5 ? 'passed' : 'player' } : {}), ...(n === 0 ? { page: { id: 1, title: '1.1 — Quay', area: 'Harbor' } } : {}) }));
  const put = done => app.db.set('guide.live.' + campaign, { ...readLive(app.db, campaign), list: { next: 171, steps: many(done) } });
  const turn = guide.turn(profile, campaign), ids = () => turn.state().liveGuide.steps.map(row => row.id);
  put(12); assert.equal(ids().length, 170, 'a short list goes whole');
  put(140); const sent = ids();
  assert.deepEqual(sent.slice(0, 3), [4, 6, 101], 'ticked but not done in the save, passed, and then the newest');
  assert.equal(sent.length, 72);
  assert.match(turn.sections().finishedSteps['1.1 — Quay'][0], /^1 \(player\): \*\*Walk 1\.\*\*/u);
  put(149); assert.deepEqual(ids(), sent, 'the beginning stays where it is while they play on');
});

test('a picture that was not found is looked for again, without the model and with every word and tick kept', async t => {
  const { app, campaign, play } = await setup(t, () => live({ edits: [] }));
  const profile = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign).profile, page = 'https://guides.example/quay';
  let clock = 0, writes = 0, up = false, asked = 0;
  const steps = first(); steps[1].text += `\n![Pear [1]](${page})`;
  const findPictures = async text => { asked++; return up ? text.replace(/!?\[Pear.*?\]\(https:[^)]*\)/u, '![Pear 1](https://guides.example/pear.jpg)') : text.replace(/!\[Pear \[1\]\]\(/u, '[Pear 1 (picture on this page)]('); };
  const guide = createLiveGuide({ db: app.db, now: () => clock, findPictures, write: async (p, c, turn) => { writes++; turn.state(); return turn.finish(live({ edits: writes === 1 ? [{ op: 'add', after: null, steps }] : [] }), async () => live({ edits: [] })); } });
  const look = async () => { await guide.look(profile, campaign); await new Promise(done => setTimeout(done, 20)); };
  play([], 'Quay'); await look(); await look();
  const before = readLive(app.db, campaign).list.steps;
  assert.match(before[1].text, /\(picture on this page\)/u);
  up = true; play([0]); await look();
  assert.match(readLive(app.db, campaign).list.steps[1].text, /picture on this page/u, 'not at every look');
  const had = asked; clock += 7 * 60 * 60_000; await look();
  const after = readLive(app.db, campaign).list.steps;
  assert.equal(after[1].text, before[1].text.replace('[Pear 1 (picture on this page)](' + page + ')', '![Pear 1](https://guides.example/pear.jpg)'));
  assert.equal(asked, had + 1, 'only the step without its picture');
  assert.equal(after[0].done, 'tracker');
  assert.equal(writes, 1);
});

test('a guide left open while they play on costs one update, and goes on when they are back', async t => {
  const { app, campaign, play } = await setup(t, () => live({ edits: [] }));
  const profile = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign).profile;
  let clock = 0, writes = 0;
  const guide = createLiveGuide({ db: app.db, now: () => clock, write: async (p, c, turn) => { writes++; turn.state(); return turn.finish(live({ edits: writes === 1 ? [{ op: 'add', after: null, steps: first() }] : [] }), async () => live({ edits: [] })); } });
  let touched = 0;
  const pass = async (minutes, here) => { for (let n = 0; n < minutes * 2; n++) { clock += 30_000; if (here) touched = clock; await guide.look(profile, campaign, { idle: clock - touched }); await new Promise(done => setTimeout(done, 2)); } };
  play([], 'Quay'); await pass(5, true);
  assert.equal(writes, 1);
  for (const room of ['Gate', 'Cave', 'Shore', 'Temple', 'Tower']) { play([0], room); await pass(10, false); }
  assert.equal(writes, 2, 'the first place off the route, and then no more');
  assert.equal(readLive(app.db, campaign).list.steps[0].done, 'tracker', 'the boxes still follow the game');
  await pass(1, true);
  assert.equal(writes, 3);
});

test('a number is found in the save by its name', () => {
  const save = { bag: { rows: [{ name: 'Pear Jam', held: 4, reward: { name: 'Pear Jam', held: 9 } }], rope: 3 }, games: [{ title: 'Crab Race', best: { value: 120, status: 'verified' }, won: true }] };
  assert.deepEqual([{ in: 'bag', name: 'Pear Jam', field: 'held' }, { in: 'bag · jars', name: 'Pear Jam', field: 'reward.held' }, { in: 'bag', name: 'rope' }, { in: 'games', name: 'Crab Race', field: 'best' },
    { in: 'games', name: 'crab race', field: 'won' }, { in: 'elsewhere', name: 'Crab Race', field: 'won' }, { in: 'bag', name: 'Oil', field: 'held' }].map(row => amountIn(save, row)), [4, 9, 3, 120, 1, 1, null]);
});

test('what a table counts is found by its name, and what an inventory does not list is none', () => {
  const save = { materials: { Iron: 4, Clay: 0 }, bag: { Hats: [{ name: 'Straw Hat', quantity: 2 }], Rings: [{ name: 'Tin Ring', quantity: 1 }] }, tools: [{ name: 'Saw', level: 3 }] };
  assert.deepEqual([{ in: 'materials', name: 'Iron', field: 'quantity' }, { in: 'materials', name: 'Clay', field: 'quantity' }, { in: 'elsewhere', name: 'Straw Hat', field: 'held' },
    { in: 'bag', name: 'Felt Hat', field: 'quantity' }, { in: 'materials', name: 'Bronze', field: 'quantity' }, { in: 'elsewhere', name: 'Bronze' }, { in: 'tools', name: 'Saw', field: 'level' }, { in: 'materials', name: 'Iron', field: 'level' }]
    .map(row => heldIn(save, row)), [4, 0, 2, 0, null, null, 3, null]);
});

test('a save step ticks when the player saves there, also with the save that shows the step before it done', async t => {
  const { app, campaign, after } = await clocked(t, () => [], list => { list[1] = { text: '**Save at the bollard.**', place: 'Harbor / Quay', save: true }; list[3] = { ...list[1] }; return list; });
  const save = (minute, more) => ({ playtime: minute, last_save: { by: 'player', at: `2026-12-23T01:${minute}:00Z`, place: 'Quay', ...more } }), done = () => readLive(app.db, campaign).list.steps.map(step => step.done);
  await after(5, [], save(10)); await after(5, [], save(10));
  await after(60, [0], save(11, { by: undefined }));
  assert.deepEqual(done().slice(0, 4), ['tracker', null, null, null], 'an autosave, or nobody knows whose it is');
  await after(60, [0], save(12));
  assert.deepEqual(done().slice(0, 4), ['tracker', 'tracker', null, null]);
  await after(60, [0], save(12)); await after(60, [0], save(13));
  assert.deepEqual(done().slice(0, 4), ['tracker', 'tracker', null, null], 'the next one waits for its own turn');
  await after(60, [0, 2], save(14));
  assert.deepEqual(done().slice(0, 4), ['tracker', 'tracker', 'tracker', 'tracker'], 'the crate is only seen in the save made after it');
  assert.equal(ownSave({ last_save: { by: 'player', place: 'Quay' } }), null);
});

test('what they do while a step is being written ticks it', async t => {
  const { app, campaign, play } = await setup(t, () => live({ edits: [] }));
  const profile = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign).profile;
  const guide = createLiveGuide({ db: app.db, write: async (p, c, turn) => {
    turn.state();
    storePlayerState(app.db, campaign, { world: 'Harbor', location: 'Quay', bag: { rope: 5, oil: 2 } });
    const proof = (name, atLeast) => ({ text: '**Get ' + name + '.**', place: 'Harbor / Quay', proof: { in: 'bag', name, atLeast } });
    return turn.finish(live({ edits: [{ op: 'add', after: null, steps: [proof('rope', 5), proof('oil', 2), ...[1, 2, 3, 4, 5].map(n => step(n))] }] }), async () => live({ edits: [] }));
  } });
  play([]); storePlayerState(app.db, campaign, { world: 'Harbor', location: 'Quay', bag: { rope: 3, oil: 2 } });
  await guide.look(profile, campaign); await new Promise(done => setTimeout(done, 5));
  assert.deepEqual(readLive(app.db, campaign).list.steps.slice(0, 2).map(step => step.done), ['tracker', null]);
});

test('a death is seen in what the save counts', () => {
  assert.deepEqual(deathMarks({ live: { lives: 4 }, lives: 9 }), { lives: 4 });
  const then = deathMarks({ live: { level: 8, exp: 900, playtime_seconds: 5000 } });
  assert.equal(diedBetween(then, { ...then, playtime: 4100 }, false), 1);
  assert.equal(diedBetween(then, { level: 9, exp: 12, playtime: 5100 }, false), 0);
  assert.equal(deathMarks({ last_save: { playTimeSeconds: 700 }, playTimeSeconds: 900 }).playtime, 900, 'the playtime now, not that of an older save');
  assert.equal(deathMarks({ inGameTimeSeconds: 700 }).playtime, 700, 'a game\'s own clock goes back with an earlier save too');
  assert.equal(diedBetween(then, { ...then, playtime: 5100 }, false), 0);
  assert.equal(diedBetween({}, then, false), 0);
  const stats = kills => deathMarks({ stats: { enemies_defeated: kills, potions: 3 } });
  assert.equal(diedBetween(stats(50), stats(44), false), 1);
  assert.equal(diedBetween({ deaths: 9 }, { deaths: 4 }, false), 1, 'an older save');
  const over = game_over => deathMarks({ live: { exp: game_over ? 900 : 700, game_over } });
  assert.deepEqual([diedBetween({ over: false, exp: 900 }, over(true), false), diedBetween(over(true), over(true), false), diedBetween(over(true), over(false), true)], [1, 0, 0]);
});

test('"I\'m stuck" goes out with what they have now, and the way out is next on their page', async t => {
  const { app, ask, calls, campaign, play, look, written, pages } = await setup(t, (request, n) => n === 2 ? live({ edits: [{ op: 'add', after: null, steps: first() }] }) :
    live({ edits: [{ op: 'add', after: null, steps: [{ text: '**Slip out by the drain.**', place: 'Harbor / Quay' }] }] }, 'Use the drain.'));
  play([]);
  await look(true); await written();
  storePlayerState(app.db, campaign, { world: 'Harbor', location: 'Quay', coins: 30 });
  const answer = await ask('I’m stuck. I can’t get past where I am right now with what I have.', { stuck: true });
  assert.equal(answer.communication[0].text, 'Use the drain.');
  assert.match(JSON.stringify(calls[2].input), /coins\D{1,6}30\b/u);
  assert.match(calls[2].instructions, /they are stuck, they mean right now/u);
  assert.match((await pages())[1].content.markdown, /1\. \*\*Slip out by the drain/u);
});

test('the list becomes pages: dropping the first step of a page keeps the page', () => {
  const { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [{ text: '1. **Rest.**', place: 'Harbor / Inn' }, step(0, { page }), step(1)] }]);
  assert.deepEqual(pagesOf(list).map(row => [row.id, row.title, row.area]), [['live-0', 'Inn', 'Harbor'], ['live-2', page.title, 'Harbor']]);
  assert.match(pagesOf(list)[0].markdown, /\n1\. \*\*Rest\.\*\*\n\n   - \[ \] Done\.$/u);
  const after = pagesOf(applyEdits(list, [{ op: 'drop', id: 2 }]).list);
  assert.deepEqual(after.map(row => row.id), ['live-0', 'live-2']);
  assert.match(after[1].markdown, /1\. \*\*Tin Whistle/u);
});

test('the answer is read from between its markers', () => {
  const { reply, answer } = splitLive('Sure.\n<<<LIVE>>>\n```json\n{"edits":[]}\n```\n<<<JOURNAL>>>\n- note');
  assert.deepEqual(answer, { edits: [] });
  assert.equal(reply, 'Sure.\n<<<JOURNAL>>>\n- note');
  assert.match(splitLive('Sure.').problem, /LIVE/u);
  assert.match(splitLive('<<<LIVE>>>\n{"edits":[').problem, /could not be read/u);
});

test('a long list of open things: what is here and in the steps goes along, the rest is counted and can be asked for', () => {
  const rows = ['Harbor', 'Marsh', null].flatMap((area, a) => Array.from({ length: 200 }, (_, n) => ({ id: 'crates|' + a + '-' + n, title: 'Crates', name: 'Crate ' + a + '-' + n, number: null, area, detail: 'Under the ' + n + 'th plank from the gate, behind the barrels.' })));
  const few = openNear(rows.slice(0, 5), { place: 'Marsh' });
  assert.deepEqual(few, { stillOpen: openThings(rows.slice(0, 5)) }, 'a short list goes whole');
  const near = openNear(rows, { place: 'Harbor / Quay', wanted: new Set(['crates|1-7']) });
  assert.deepEqual(near.stillOpen, openThings([...rows.slice(0, 200), rows[207]]));
  assert.deepEqual(near.stillOpenElsewhere, { Crates: { Marsh: 199, '': 200 } });
});

test('the writer starts small, gets the numbers its steps go by, and can ask for what is open anywhere', async t => {
  let asked = null;
  const list = [...first().slice(0, 5), { text: '**Coil the rope.**\n\n- [ ] **Rope** coiled.', place: 'Harbor / Quay', things: [], proof: { in: 'bag', name: 'rope', atLeast: 9 } }];
  const { app, campaign, play, look, written, calls, steps } = await setup(t, request => {
    const last = request.input.at(-1).content;
    if (!asked) { asked = true; return '<<<READ SAVE>>>\nstillOpen · by area · Harbor\nstillOpen · by list · Crates'; }
    if (last.startsWith('Save parts')) asked = last;
    return live({ plan: 'Quay, then the rest of the run.', edits: calls.length < 4 ? [{ op: 'add', after: null, steps: list }] : [] });
  });
  play([]); await look(true); await written();
  assert.match(asked, /Brass Key/u);
  assert.match(asked, /"missing":\[\]/u);
  assert.deepEqual(steps().at(-1).proof, { in: 'bag', name: 'rope', atLeast: 9 });
  play([0, 1, 3]); await look(); await written();
  const { liveGuide } = JSON.parse(calls.at(-1).input.at(-2).content.split('\n\nAdventure journal')[0].replace(/^[^\n]*\n/u, ''));
  assert.equal(liveGuide.plan, 'Quay, then the rest of the run.');
  assert.equal(liveGuide.steps.at(-1).proof.now, 3);
  assert.deepEqual(liveGuide.steps.map(step => step.passedOver), [undefined, undefined, true, undefined, undefined, undefined]);
  assert.equal(readLive(app.db, campaign).plan, 'Quay, then the rest of the run.');
});

test('the live guide is told how its small start works, once, and not how the whole save is sent', () => {
  assert.equal(liveInstructions.match(/- playerState is/gu).length, 1);
  assert.ok(!/otherSections|stillOpenInSave/u.test(liveInstructions));
  assert.match(liveInstructions, /stillOpen · by list/u);
  for (const rule of [/Let it feel like their own adventure/u, /A step is read later than you write it/u, /Directions with only one site behind them/u, /Not where the player stands now/u, /Save, then look\./u, /Known bugs\./u, /passedOver in a step/u, /Gone for good/u, /Anything else they keep/u, /A story often holds the player/u, /Never write from a guide or forum that something is not there/u, /name no part of a place smaller than/u, /take what lasts/u, /What no longer holds goes from the whole page/u, /add at least twelve, a full page/u, /goes after the story step that opens it again/u, /A step never stands in for research still to do/u]) assert.match(liveInstructions, rule);
});

test('a page that comes in before one written earlier stands there, with its number', async t => {
  const beacon = [6, 7].map(n => step(n, { place: 'Harbor / Beacon', ...(n === 6 ? { page: { title: '1.3 — Harbor: The Beacon', area: 'Harbor' } } : {}) }));
  const inn = [{ text: '**Rest at the inn.**', place: 'Harbor / Inn', things: [], page: { title: '1.4 — Harbor: The Inn', area: 'Harbor' } }];
  const { ask, calls, play, pages, look } = await setup(t, (request, n) => live({ edits: n === 2 ? [{ op: 'add', after: null, steps: [...first(), ...beacon] }] : [{ op: 'add', after: 6, steps: inn }] }));
  const titles = async () => (await pages()).map(row => row.title);
  play([]);
  await ask('Continue the adventure', { prepared: true });
  assert.deepEqual((await titles()).slice(-2), ['1.2 — Harbor: The Quay', '1.3 — Harbor: The Beacon']);
  play([0, 1, 2, 3, 4, 5]);
  assert.equal((await ask('Continue the adventure', { prepared: true })).documentSection.title, '1.3 — Harbor: The Inn');
  assert.equal(calls.length, 3);
  assert.deepEqual((await titles()).slice(-3), ['1.2 — Harbor: The Quay', '1.3 — Harbor: The Inn', '1.4 — Harbor: The Beacon']);
  assert.match((await pages()).at(-1).content.markdown, /^## 1\.4 — Harbor: The Beacon/u);
  assert.equal((await pages())[0].title, '1.1 — Harbor: Arrival', 'pages from before the live list stay where they are');
  await look();
});

test('boxes with the same words are told apart by their place on the page', async t => {
  const fight = n => ({ text: '**Fight ' + n + '.**\n\n- [ ] **Fight won.**', place: 'Harbor / Quay', things: [] });
  const twice = { text: '**Two crates.**\n\n- [ ] Crate open.\n- [ ] Crate open.', place: 'Harbor / Quay', things: [] };
  const { app, api, campaign, play, look, written, pages, steps } = await setup(t, () => live({ edits: [{ op: 'add', after: null, steps: [step(0, { page }), fight(1), fight(2), twice, fight(3), ...first().slice(1)] }] }));
  play([]);
  await look(true); await written();
  const box = { campaign, context: '', page: pagesOf(readLive(app.db, campaign).list)[0].id, label: 'Fight won.', done: true }, done = () => steps().map(row => row.done);
  await api('guide.tick', { ...box, at: 1 });
  assert.deepEqual(done().slice(1, 6), ['player', null, null, null, null], 'only the one that was clicked');
  await api('guide.tick', { ...box, at: 5 });
  assert.equal(done()[4], 'player');
  assert.notEqual(done()[2], 'player', 'passed, not ticked');
  await api('guide.tick', { ...box, at: 2 });
  assert.equal(done()[2], 'player');
  await api('guide.tick', { ...box, at: 2, done: false });
  assert.deepEqual([done()[1], done()[2], done()[4]], ['player', null, 'player']);
  await api('guide.tick', box);
  assert.equal(done()[2], 'player');
  await api('guide.tick', { ...box, label: 'Crate open.', at: 4 });
  assert.notEqual(done()[3], 'player', 'one of two');
  assert.match((await pages()).at(-1).content.markdown, /- \[ \] Crate open\.\n\s*- \[x\] Crate open\./u);
  await api('guide.tick', { ...box, label: 'Crate open.', at: 3 });
  assert.equal(done()[3], 'player');
});

const named = (db, id) => db.all("SELECT name FROM sqlite_master WHERE type='table'").map(row => row.name).flatMap(table => {
  const columns = db.all('PRAGMA table_info("' + table + '")').map(row => row.name);
  const rows = db.all('SELECT * FROM "' + table + '" WHERE ' + columns.map(name => 'instr(CAST("' + name + '" AS TEXT),?)>0').join(' OR '), ...columns.map(() => id));
  return rows.map(row => table + (table === 'meta' ? ' ' + row.key : ''));
});
const remove = async (api, campaign) => {
  const { id } = await api('guide.lifecycle.prepare', { campaign, action: 'delete' });
  await api('guide.lifecycle.commit', { campaign, action: 'delete', confirmed: true, confirmation: id });
};

test('a deleted guide leaves nothing behind, another guide of the same game keeps everything, and the last one takes the game along', async t => {
  const { app, api, play, look, written, campaign, steps } = await setup(t, () => live({ plan: 'The quay.', edits: [{ op: 'add', steps: first() }] }));
  play([]); await look(); await look(true); await written();
  play([0]); await look();
  storeTotals(app.db, campaign, [{ key: 'crates', title: 'Crates', area: 'Harbor', done: 1, total: 8 }]);
  await api('guide.tick', { campaign, label: 'Tin Whistle collected.', context: '1.2 — Harbor: The Quay', done: true });
  app.db.set('guide.claude-conversation.' + campaign + '.live', { session: 'x', asked: ['long'] });
  app.db.set('guide.something-new.' + campaign, true);
  assert.ok(steps().length);
  const { id: other, game } = await api('guide.create', { name: 'Second run', region: 'Harbor', character: 'Wren', identity: fixtureIdentity });
  storeTotals(app.db, other, [{ key: 'crates', title: 'Crates', area: 'Harbor', done: 3, total: 8 }]);
  const lists = () => app.db.all('SELECT id FROM guide_checklists WHERE game=?', game).length, had = lists(), others = named(app.db, other).sort();
  assert.ok(had);

  await remove(api, campaign);
  assert.deepEqual(named(app.db, campaign), []);
  assert.deepEqual(named(app.db, other).sort(), others);
  assert.equal(lists(), had, 'the lists belong to the game, and it still has a guide');

  app.db.set('guide.tracker.build.' + game, { game, state: 'ready' });
  await remove(api, other);
  assert.deepEqual(named(app.db, other), []);
  assert.equal(lists(), 0);
  assert.ok(app.db.game(game));

  app.db.run('DELETE FROM meta WHERE key=?', 'guide.tracker.build.' + game);
  const { id: last } = await api('guide.create', { name: 'Third run', region: 'Harbor', character: 'Wren', identity: fixtureIdentity });
  await remove(api, last);
  assert.deepEqual([...named(app.db, last), ...named(app.db, game)], []);
  assert.deepEqual(app.db.all('PRAGMA foreign_key_check'), []);
});

test('deleting a guide stops the write that is running for it, and a late answer brings nothing back', async t => {
  let answer = null;
  const { app, api, play, look, campaign, calls } = await setup(t, () => new Promise(resolve => { answer = () => resolve(live({ plan: 'Late.', edits: [{ op: 'add', steps: first() }] })); }));
  play([]); await look(); await look(true);
  await until(() => answer, 'the write');
  const signal = calls.at(-1).signal;
  await remove(api, campaign);
  if (signal) assert.equal(signal.aborted, true);
  answer();
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.deepEqual(named(app.db, campaign), []);
});
