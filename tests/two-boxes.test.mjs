import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { fixSteps } from '../app/page-chat.mjs';
import { storeChecklists, storePlayerState } from '../app/checklists.mjs';
import { aheadInstructions, boxed, boxedInstructions, createBoxedGuide, readBoxed, TWO_BOXES } from '../app/two-boxes.mjs';
import { BOOK } from '../app/written-ahead.mjs';
import { boxesIn, countTable, drawPage, marked, namedThings, pagesIn, readTable, redo, setBox, takeOver, untracked, wentBack, withMiddles, withoutBoxes } from '../app/page-boxes.mjs';

const owner = { name: 'Box owner', passphrase: 'fixture-passphrase-only' };
const THINGS = ['Brass Key', 'Tin Whistle', 'Copper Bell', 'Silver Oar', 'Glass Eye', 'Pearl Pin', 'Old Map', 'Red Sail'];
const id = n => 'crates|' + n;
const step = (n, more) => ({ text: '**' + THINGS[n] + ' on the quay.** Walk past the anchor.', place: 'Harbor / Quay', things: [id(n)], gets: [THINGS[n]], ...more });
const written = (title, steps) => ({ plan: 'The quay, then the pier.', page: { title, area: 'Harbor', intro: 'Two crates', steps } });
const live = (answer, reply = '') => reply + '\n<<<LIVE>>>\n' + JSON.stringify(answer) + '\n<<<JOURNAL>>>\nUNCHANGED';
const OLD = '## 1.1 — Harbor: Arrival\n\n*Off the boat*\n\n' + ['Get off the boat', 'Talk to the clerk', 'Take the stairs', 'Find the bench'].map((name, n) => '**' + (n + 1) + '. ' + name + '**\nGo on.\n- [ ] **' + name + '** done.').join('\n\n---\n\n') + '\n<<<WALKTHROUGH: Harbor>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED';
const next = [step(0), step(1), step(2), step(3), step(4), step(5)];
const pause = (ms = 5) => new Promise(done => setTimeout(done, ms));

async function setup(t, { reply = () => live({}), two = true, first = OLD } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-boxes-')), provider = demoProvider(), calls = [];
  const infer = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort, text: calls.length === 1 ? first : await reply(request, calls.length) }; };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = profile => Object.assign(forProfile(profile), { infer });
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Boxed run', region: 'Harbor', character: 'Wren', identity: fixtureIdentity });
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  const { game, profile } = app.db.get('SELECT game,profile FROM campaigns WHERE id=?', campaign);
  if (two) app.db.set(TWO_BOXES + profile, true);
  const play = (done, state = {}) => {
    storePlayerState(app.db, campaign, { world: 'Harbor', location: 'Quay', bag: { rope: 3 }, ...state });
    storeChecklists(app.db, { game, campaign, origin: 'fixture', lists: [{ key: 'crates', title: 'Crates', shape: 'find', items: THINGS.map((name, n) => ({ key: String(n), name, area: 'Harbor', done: done.includes(n) })) }] });
  };
  const ask = async (message, extra = {}) => {
    const offered = await api('player.turn', { campaign, message, useModel: true, ...extra });
    return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  };
  const look = (more = {}) => api('guide.prepareNext', { campaign, page: { boxes: 2, ticked: 0 }, ...more });
  await ask('start the guide');
  return { app, api, ask, calls, campaign, profile, play, look };
}
async function clocked(t, answers = [], options = {}) {
  const base = await setup(t, options), { app, campaign, profile, play } = base, writes = [];
  let clock = 1_000_000;
  const guide = createBoxedGuide({ db: app.db, now: () => clock, books: options.books ?? null, write: async (p, c, turn, signal) => {
    writes.push({ message: turn.message, state: turn.state() });
    const answer = answers[writes.length - 1] ?? {};
    if (answer instanceof Error) throw answer;
    return turn.finish(live(typeof answer === 'function' ? answer() : answer), async note => { writes.at(-1).again = note; return live({}); }, signal);
  } });
  const look = async (seconds = 5) => { clock += seconds * 1000; const seen = await guide.look(profile, campaign); await pause(); return seen; };
  const box = async (page, name, done = true) => { await guide.box(profile, campaign, { page, box: name, done }); return guide.look(profile, campaign); };
  const content = page => JSON.parse(app.db.get('SELECT content FROM guide_sections WHERE campaign=? AND id=? ORDER BY revision DESC', campaign, page).content);
  const card = (page, name) => content(page).blocks.find(block => block.box === name), state = () => readBoxed(app.db, campaign);
  play([]);
  await look();
  return { ...base, guide, writes, look, box, content, card, state, forward: seconds => { clock += seconds * 1000; } };
}

test('the first page is taken over word for word, without its boxes and without a call', async t => {
  const { app, api, campaign, calls, play, look } = await setup(t);
  play([]);
  const seen = await look();
  assert.deepEqual([seen.live, seen.boxed, seen.state, seen.turnTo], [true, true, 'none', { at: 0, page: 'live-1' }]);
  assert.deepEqual(seen.documents.map(row => row.id), ['live-1']);
  const { content, title } = await api('guide.document', { campaign, id: 'live-1' });
  assert.equal(title, '1.1 — Harbor: Arrival');
  assert.doesNotMatch(content.markdown, /\[[ x]\]/u);
  assert.match(content.markdown, /\*\*1\. Get off the boat\*\*\nGo on\.\n\n\*\*2\. Talk to the clerk/u);
  assert.deepEqual(content.blocks.map(block => block.box ?? (block.reminder ? 'reminder' : 'text')), ['text', 'middle', 'text', 'end', 'reminder']);
  for (const page of [{ boxes: 2, ticked: 2, atEnd: true, nearEnd: true }, { boxes: 2, ticked: 0, atEnd: true }]) await look({ page });
  assert.equal(calls.length, 1);
  assert.equal(readBoxed(app.db, campaign).boxed, true);
});

test('the middle box has the next page written once, the end box opens it, and nothing else writes', async t => {
  const { writes, look, box, card, state, play, content } = await clocked(t, [written('1.2 — Harbor: The Quay', next)]);
  await box('live-1', 'middle');
  assert.equal(writes.length, 0, 'the save gets a moment to catch up');
  assert.match(card('live-1', 'middle').note, /about to be written/u);
  await look(5); assert.equal(writes.length, 0);
  await look(5); assert.equal(writes.length, 1);
  assert.match(writes[0].message, /checked the middle box/u);
  assert.deepEqual(writes[0].state.liveGuide.theyAreAt, { page: '1.1 — Harbor: Arrival', step: 3 });
  assert.equal(writes[0].again, undefined);
  assert.equal(card('live-1', 'middle').note, 'The next page is ready.');
  assert.equal(content('live-1').blocks.some(block => block.reminder), false);
  assert.equal(pagesIn(state().list)[1].id, 'live-5');
  assert.equal((await look()).turnTo.at, 0, 'a page that is ready moves nobody');
  const opened = (await box('live-1', 'end')).turnTo;
  assert.ok(opened.at > 0);
  assert.deepEqual([opened.page, opened.box], ['live-5', null]);
  const before = content('live-5').markdown;
  await box('live-1', 'middle', false); await look(60); await box('live-1', 'middle'); await look(60);
  for (const location of ['Mill', 'Beacon', 'Quay']) { play([0, 5], { location, bag: { rope: 0 } }); await look(1200); }
  assert.equal(writes.length, 1);
  assert.equal(content('live-5').markdown, before);
});

test('the end box checked before there is a next page: it opens when it is ready, and without the middle box nothing is written', async t => {
  const { writes, look, box, card, content } = await clocked(t, [written('1.2 — Harbor: The Quay', next)]);
  await box('live-1', 'end');
  await look(600);
  assert.equal(writes.length, 0);
  assert.match(card('live-1', 'end').note, /Check the middle box too/u);
  assert.equal(content('live-1').blocks.at(-1).reminder, true);
  await box('live-1', 'middle'); await look(10);
  assert.equal(writes.length, 1);
  assert.equal((await look()).turnTo.page, 'live-5');
});

test('what the save does not show is said in the box, leaves by itself, and goes along with the next write', async t => {
  const named = next.map((row, n) => n === 2 ? { ...row, things: [], gets: [{ name: 'Copper Bell', in: 'Crates' }], place: 'Mill' } : row);
  const { guide, campaign, state, writes, look, box, card, play } = await clocked(t, [written('1.2 — Harbor: The Quay', named), written('1.3 — Harbor: The Pier', [step(6), step(7)])]);
  await box('live-1', 'middle'); await look(10); await box('live-1', 'end');
  play([0]);
  await box('live-5', 'middle');
  assert.deepEqual(card('live-5', 'middle').missing, ['Tin Whistle', 'Copper Bell']);
  assert.equal(card('live-5', 'end').missing, undefined, 'only what is behind them');
  play([0, 1]); await look();
  assert.deepEqual(card('live-5', 'middle').missing, ['Copper Bell']);
  const steps = guide.page(campaign, 'live-5').map(row => row.id), before = state().list;
  guide.reword(campaign, list => fixSteps(list, steps, { edits: [{ step: 3, got: ['copper bell'] }] }));
  assert.equal(card('live-5', 'middle').missing, undefined);
  guide.reword(campaign, () => ({ list: before }));
  assert.deepEqual(guide.page(campaign, 'live-5')[2].notInTheSave, ['Copper Bell']);
  await look(10);
  const { missing } = writes[1].state.liveGuide;
  assert.deepEqual(missing.map(row => [row.page, row.missing, row.things]), [['1.2 — Harbor: The Quay', ['Copper Bell'], [id(2)]]]);
  assert.ok(missing[0].checkedAt);
  play([0, 1, 2]); await look();
  assert.equal(card('live-5', 'middle').missing, undefined);
  assert.equal(writes.length, 2);
});

test('an older save takes off the boxes checked after it, opens the half to do again, and costs nothing', async t => {
  const { writes, look, box, play, state } = await clocked(t, [written('1.2 — Harbor: The Quay', next)]);
  const at = (playtime, done = []) => play(done, { live: { playtime }, playtime: 50 });
  at(100); await look(); await box('live-1', 'middle'); at(110); await look(10);
  at(200); await look(); await box('live-1', 'end');
  at(300, [0, 1, 2]); await look(); await box('live-5', 'middle');
  at(250); const back = (await look()).turnTo;
  assert.deepEqual([back.page, back.box], ['live-5', null]);
  assert.deepEqual(Object.keys(state().checks), ['live-1']);
  for (let n = 0; n < 20; n++) { at(280); await look(); at(251); assert.equal((await look()).turnTo.at, back.at); }
  at(150); const further = (await look()).turnTo;
  assert.deepEqual([further.page, further.box], ['live-1', 'middle']);
  assert.ok(further.at > back.at);
  at(160); await box('live-1', 'end'); await look(60);
  assert.equal(writes.length, 1);
  assert.deepEqual(Object.keys(state().checks['live-1']), ['middle', 'end']);
});

test('a newer save opens the half that is next, and playing on or a long break does not', async t => {
  const { writes, look, box, play, state } = await clocked(t, [written('1.2 — Harbor: The Quay', next)]);
  const at = playtime => play([], { live: { playtime }, playtime: 50 });
  at(2140); await look(); await box('live-1', 'middle'); at(2150); await look(10);
  assert.equal((await look()).turnTo.at, 0);
  at(6711); const { turnTo } = await look(10);
  assert.deepEqual([turnTo.page, turnTo.box], ['live-1', 'middle']);
  assert.ok(turnTo.at > 0);
  assert.deepEqual(Object.keys(state().checks['live-1']), ['middle'], 'no box is checked for them');
  at(6721); await look(10); at(6770); await look(5);
  play([], { playtime: 6770 }); await look(30_000); at(6770); await look(5); at(6780); await look(10);
  at(16_000); assert.equal((await look(10_000)).turnTo.at, turnTo.at);
  assert.ok(writes.length <= 1);
});

test('a new game while the save of an older run is still there is no death', async t => {
  const { look, box, play, state } = await clocked(t);
  play([], { playtime: 180_000 }); await look(); await box('live-1', 'middle');
  play([], { playtime: 600 }); assert.equal((await look()).turnTo.at, 0);
  assert.ok(state().checks['live-1'].middle);
  play([], { playtime: 900 }); await look(); await box('live-1', 'end'); play([], { playtime: 1500 }); await look(60);
  play([], { playtime: 700 }); await look();
  assert.deepEqual(Object.keys(state().checks['live-1']), ['middle']);
});

test('a game that is read from its saves alone goes by the time in the save', async t => {
  const { look, box, play, state } = await clocked(t);
  const at = playtime => play([], { playtime });
  at(800); await look(); at(1000); await look(); await box('live-1', 'middle');
  at(1200); await look(60);
  at(1100); await look();
  assert.deepEqual(Object.keys(state().checks['live-1'] ?? {}), ['middle'], 'an older save, but newer than the box');
  at(900); await look();
  assert.deepEqual(state().checks, {});
});

test('closing the game and starting it again takes nothing off', async t => {
  const { look, box, play, state } = await clocked(t), file = 158;
  play([], { live: { playtime: 150 }, playtime: 100 }); await look(); await box('live-1', 'middle');
  play([], { live: { playtime: 160 }, playtime: file }); await look();
  play([], { live: {}, playtime: file }); await look(600);
  play([], { live: { playtime: 159 }, playtime: file }); await look();
  assert.ok(state().checks['live-1'].middle);
});

const table = { title: 'To make', rows: [
  { name: 'Storm Lamp', made: id(5), needs: [{ name: 'Rope', need: 5, have: { in: 'bag', name: 'rope' } }, { name: 'Glow Moss', need: 2, have: { in: 'bag', name: 'moss' }, note: 'Only 4 in the game.' }] },
  { name: 'Net', note: 'Not sure it comes back: keep it.', needs: [{ name: 'Rope', need: 3, have: { in: 'bag', name: 'Rope', field: 'quantity' } }] }] };
test('a table counts from the save, says what is not tracked, and its boxes are the player\'s own', async t => {
  const steps = [step(0), { text: '**Make both.** At the bench.', place: 'Harbor / Quay', table }, ...next.slice(1)];
  const { guide, app, profile, campaign, writes, look, box, content, play, state } = await clocked(t, [written('1.2 — Harbor: The Quay', steps), written('1.3 — Harbor: The Pier', [step(6), step(7)])]);
  await box('live-1', 'middle'); await look(10);
  const shown = () => content('live-5').blocks.find(block => block.table).table, own = shown().step;
  assert.deepEqual(shown().rows.map(row => [row.name, row.seen, row.made, row.mine, row.needs.map(need => need.have)]), [['Storm Lamp', true, false, false, [3, null]], ['Net', false, null, false, [3]]]);
  assert.equal(shown().rows[0].needs[1].note, 'Only 4 in the game.');
  assert.deepEqual(untracked(state().list), ['Glow Moss', 'Net']);
  play([5], { bag: { rope: 9 } }); await look();
  assert.deepEqual(shown().rows.map(row => [row.made, row.mine, row.needs[0].have]), [[true, false, 9], [null, false, 9]]);
  await guide.box(profile, campaign, { page: 'live-5', step: own, row: 1, done: true });
  await guide.box(profile, campaign, { page: 'live-5', step: own, row: 2, done: true });
  play([], { bag: { rope: 1 } }); await look(600);
  assert.deepEqual(shown().rows.map(row => [row.made, row.mine, row.needs[0].have]), [[false, true, 1], [null, true, 1]]);
  assert.equal(writes.length, 1);
  assert.equal(content('live-5').markdown.includes('3'), true);
  await box('live-5', 'middle'); await look(10);
  const { rows } = writes[1].state.liveGuide.steps.find(row => row.table).table;
  assert.deepEqual(rows.map(row => [row.made, row.checked]), [[false, undefined], [null, true]]);
  assert.match(JSON.stringify(writes[1].state.liveGuide.aboutYourLastEdits), /Glow Moss/u);
  assert.equal(boxed(app.db, campaign), true);
});

test('a write that fails is said in the box, waits for Try again, and keeps the check', async t => {
  const { guide, profile, campaign, writes, look, box, card, state } = await clocked(t, [Error('The writer is out of paper.'), written('1.2 — Harbor: The Quay', next)]);
  await box('live-1', 'middle'); await look(10); await look(3600);
  assert.equal(writes.length, 1);
  assert.deepEqual([card('live-1', 'middle').done, card('live-1', 'middle').retry], [true, true]);
  assert.match(card('live-1', 'middle').note, /didn’t get written\. The writer is out of paper\./u);
  await guide.box(profile, campaign, { page: 'live-1', retry: true }); await look();
  assert.equal(writes.length, 2);
  assert.equal(pagesIn(state().list).length, 2);
  assert.equal(card('live-1', 'middle').retry, undefined);
});

test('nothing left to write is said once and not asked again', async t => {
  const { writes, look, box, card } = await clocked(t, [{ plan: 'Done.' }]);
  await box('live-1', 'middle'); await look(10); await look(3600); await look(3600);
  assert.equal(writes.length, 1);
  assert.equal(card('live-1', 'middle').note, 'That’s everything there is to do for now.');
  await box('live-1', 'end');
  assert.equal(card('live-1', 'end').note, 'That’s everything there is to do for now.');
});

test('a write only adds: a page that is there changes when the player asks, and then only what is still ahead', async t => {
  const { guide, campaign, writes, look, box, content, state } = await clocked(t, [
    { ...written('1.2 — Harbor: The Quay', next), edits: [{ op: 'change', id: 3, text: '**Other words.**' }, { op: 'drop', id: 4 }] },
    { edits: [{ op: 'add', after: null, steps: [{ text: '**Slip out by the drain.**\n- [ ] Done.', place: 'Harbor / Quay' }] }, { op: 'change', id: 1, text: '**Never.**' }] }]);
  await box('live-1', 'middle'); await look(10);
  assert.match(content('live-1').markdown, /3\. Take the stairs[\s\S]*4\. Find the bench/u);
  assert.match(JSON.stringify(state().check), /only changes when the player asks/u);
  guide.request(campaign, 'I am stuck behind the gate.'); await look();
  assert.match(writes[1].message, /stuck behind the gate/u);
  const { markdown } = content('live-1');
  assert.ok(markdown.indexOf('Slip out') > markdown.indexOf('Talk to the clerk') && markdown.indexOf('Slip out') < markdown.indexOf('Take the stairs'));
  assert.doesNotMatch(markdown, /Never|\[ \]/u);
  assert.equal(state().asked, null);
});

test('without a save the two boxes work all the same', async t => {
  const { app, api, campaign, look } = await setup(t);
  assert.equal((await look()).boxed, true);
  await api('guide.pageBox', { campaign, page: 'live-1', box: 'middle', done: true });
  const { content } = await api('guide.document', { campaign, id: 'live-1' });
  assert.equal(content.blocks.find(block => block.box === 'middle').done, true);
  assert.equal(content.blocks.find(block => block.box === 'middle').missing, undefined);
  await assert.rejects(api('guide.pageBox', { campaign, page: 'live-99', box: 'middle', done: true }), /changed/u);
  assert.ok(readBoxed(app.db, campaign).checks['live-1'].middle);
});

test('what is typed goes to the chat about the page, and Next page only turns it', async t => {
  const { ask, calls, play, look, campaign, api } = await setup(t, { reply: request => /THE LIVE GUIDE/u.test(request.instructions) ? live({}) : 'Behind the clerk.' });
  play([]); await look();
  const answer = await ask('Where is the bench?', { page: 'live-1' });
  assert.match(JSON.stringify(answer.communication), /Behind the clerk/u);
  assert.equal(calls.length, 2);
  const turned = await ask('Continue the adventure', { prepared: true });
  assert.match(turned.communication[0].text, /You go on from \*\*1\.1 — Harbor: Arrival\*\*\. The next page gets written when you check the middle box/u);
  await api('guide.pageBox', { campaign, page: 'live-1', box: 'end', done: true });
  assert.equal(calls.length, 2);
});

test('a player without the setting stays as they are, and with it a guide with a box on every step is taken over as it stands', async t => {
  const { app, api, calls, campaign, profile, play, look } = await setup(t, { two: false });
  play([0]);
  assert.equal((await look()).boxed, undefined);
  await assert.rejects(api('guide.pageBox', { campaign, page: 'live-1', box: 'middle', done: true }), /changed/u);
  const box = '\n- [ ] **Collected.**', old = THINGS.slice(0, 5).map((name, n) => ({ ...step(n), id: n + 3, text: step(n).text + box, done: [ 'tracker', 'player', null, null, null ][n], at: 40, ...(n ? {} : { page: { id: 7, title: '1.4 — Harbor: The Quay', area: 'Harbor', intro: 'Five crates' } }) }));
  app.db.set('guide.live.' + campaign, { plan: 'The quay first.', place: 'Harbor / Quay', since: 5, list: { next: 9, steps: old } });
  assert.equal(boxed(app.db, campaign), false);
  app.db.set(TWO_BOXES + profile, true);
  assert.equal((await look()).boxed, true);
  const { list, plan, checks } = readBoxed(app.db, campaign), content = () => JSON.parse(app.db.get("SELECT content FROM guide_sections WHERE campaign=? AND id='live-7' ORDER BY revision DESC", campaign).content);
  assert.deepEqual([plan, checks, list.next, list.steps.map(row => row.id)], ['The quay first.', {}, 9, [3, 4, 5, 6, 7]]);
  assert.deepEqual(boxesIn(list).map(row => [row.page, row.box, row.steps.length]), [['live-7', 'middle', 3], ['live-7', 'end', 2]]);
  assert.doesNotMatch(content().markdown, /\[[ x]\]/u);
  assert.equal(calls.length, 1, 'no model is asked for that');
  await api('guide.pageBox', { campaign, page: 'live-7', box: 'middle', done: true });
  assert.deepEqual(content().blocks.find(block => block.box === 'middle').missing, ['Copper Bell']);
});

test('the parts of a page: halves, short pages, and a box that stays where it is', () => {
  const list = n => withMiddles({ next: n + 1, steps: Array.from({ length: n }, (_, at) => ({ id: at + 1, text: '**S' + (at + 1) + '.**', place: 'Harbor', things: [], ...(at ? {} : { page: { id: 1, title: 'One', area: '', intro: '' } }) })) });
  assert.deepEqual(boxesIn(list(3)).map(row => row.box), ['end']);
  assert.deepEqual(boxesIn(list(13)).map(row => [row.box, row.steps.length]), [['middle', 7], ['end', 6]]);
  const shorter = list(12); shorter.steps.splice(1, 2);
  assert.deepEqual(boxesIn(shorter).map(row => row.steps.length), [4, 6]);
  const [page] = pagesIn(list(3)), { blocks } = drawPage(page, { title: 'One', intro: '', checks: {}, hasNext: false, state: {}, count: row => row, lacks: () => [] });
  assert.deepEqual(blocks.map(block => block.box ?? 'text'), ['text', 'end']);
  assert.match(blocks[1].note, /gets written then/u);
});

test('going back is seen by each clock alone', () => {
  const list = takeOver({ title: 'One', markdown: 'a\n\n---\n\nb\n\n---\n\nc\n\n---\n\nd', area: '', place: 'Harbor' });
  let checks = setBox({}, 'live-1', 'middle', marked(10_000, { live: 100, save: 50 }));
  const back = (was, clocks, from) => wentBack(list, checks, { was, clocks, from }).off;
  assert.deepEqual(back({ live: 120, save: 50 }, { live: 90, save: 50 }, 'live'), [{ page: 'live-1', box: 'middle' }]);
  assert.deepEqual(back({ live: 120, save: 50 }, { save: 50 }, 'save'), [], 'the game was closed');
  assert.deepEqual(back({}, { live: 90 }, 'live'), [], 'nothing to compare with');
  assert.deepEqual(back({ save: 80 }, { save: 50 }, 'save'), [{ page: 'live-1', box: 'middle' }], 'the save before the box was checked');
  assert.deepEqual(back({ save: 80 }, { save: 60 }, 'save'), [], 'a save made after it');
  assert.deepEqual(redo([{ page: 'live-1', box: 'end' }]), { page: 'live-1', box: 'middle' });
});

test('what a step gets is found by its name and list, and left alone when it could be several things', () => {
  const row = (id, name, title, area = null) => ({ id, name, title, area });
  const open = [row('a|1', 'Pear', 'Fruit held'), row('b|1', 'Pear', 'Jams made'), row('c|1', 'Gull', 'Birds seen', 'Harbor'), row('c|2', 'Gull', 'Birds seen', 'Marsh'), row('d|1', 'Mara', 'Players beaten')];
  assert.deepEqual(namedThings([{ name: 'pear', in: 'fruit held' }, { name: 'Gull', in: 'Birds seen' }, 'Mara', { name: 'Nobody' }], open, 'Harbor / Quay'), { names: ['pear', 'Gull', 'Mara', 'Nobody'], things: ['a|1', 'c|1', 'd|1'], unclear: [] });
  assert.deepEqual(namedThings(['Pear', 'Gull'], open, 'Mill').unclear, ['Pear (Fruit held, Jams made)', 'Gull (Birds seen)']);
});

test('a box in a step becomes a line, or goes when it only says that it is done', () => {
  assert.equal(withoutBoxes('**Pear.** Up the tree.\n\n- [ ] **Pear** collected.'), '**Pear.** Up the tree.');
  assert.equal(withoutBoxes('6. **Save here.**\n   - Use the other slot.\n   - [ ] Saved\n   - [ ] Defeated'), '6. **Save here.**\n   - Use the other slot.');
  assert.equal(withoutBoxes('Check:\n- [ ] The ladder is up.\n  - [x] Rope tied to the post'), 'Check:\n- The ladder is up.\n  - Rope tied to the post');
  assert.equal(withoutBoxes('Open the crate.\n\n**Letter: Mara, "The tide"** [Video 1:15](https://example.com/v)\n\n- [ ] Letter: Mara, "The tide"\n- [ ] Pear, the second one\n- [ ] Saved in a new slot before the pier\n- [ ] Errand 1: done\n- Letters: 3 of 9.'),
    'Open the crate.\n\n**Letter: Mara, "The tide"** [Video 1:15](https://example.com/v)\n\n- Pear, the second one\n- Letters: 3 of 9.', 'nothing is said twice');
  assert.equal(readTable({ rows: [] }), null);
  const levels = readTable({ rows: [{ name: 'Rank 7 Hook', made: { in: 'bag', name: 'hook', atLeast: 7 } }] }, { amount: () => 4 });
  assert.deepEqual(countTable(levels, { done: new Set(), amount: () => 4 }).rows[0].level, { have: 4, need: 7 });
});

test('the instructions: no boxes, one page, the kept rules, and no game in them', () => {
  for (const rule of [/Never write "- \[ \]"/u, /A page stays as you wrote it/u, /"not tracked"/u, /limited materials/u, /Not sure it comes back/u, /liveGuide\.missing/u, /READ SAVE/u, /two sites/u, /option with the best reward, always/u, /piece by piece is said up front/u, /Bonuses that come from outside normal play/u, /never for what is still sold/u]) assert.match(boxedInstructions, rule);
  assert.doesNotMatch(boxedInstructions, /passedOver|RUNNING LOW|newestPage/u);
});

test('what the first reply says to the player before its page stays out of the guide', async t => {
  const { app, api, campaign, look } = await setup(t, { first: 'You\'re confirmed, and here\'s page one.\n\nOn length: one stretch at a time.\n\n' + OLD });
  await look();
  const [step] = readBoxed(app.db, campaign).list.steps;
  assert.doesNotMatch(JSON.stringify(readBoxed(app.db, campaign).list), /confirmed|On length/u);
  assert.match(step.text, /^\*Off the boat\*\n\n\*\*1\. Get off the boat/u);
  assert.match(JSON.stringify(app.db.all('SELECT body FROM history WHERE campaign=?', campaign)), /You're confirmed/u);
});

test('a page taken over from the chat keeps its own numbers when the player has it changed', async t => {
  const headed = '## 1.1 — Harbor\n\n### 1. The boat\nGo on.\n\n---\n\n### 2. The clerk\nTalk.\n\n---\n\n### 3. The bench\nSit.\n<<<WALKTHROUGH: Harbor>>>';
  const { guide, campaign, look, content } = await clocked(t, [{ edits: [{ op: 'change', id: 2, swap: [['Talk.', 'Talk twice.']] }, { op: 'change', id: 3, text: '### 3. The bench\nSit down.' }] }], { first: headed });
  await look(); guide.request(campaign, 'Talk twice.'); await look();
  const text = content('live-1').markdown;
  assert.match(text, /### 1\. The boat[\s\S]*### 2\. The clerk\nTalk twice\.[\s\S]*### 3\. The bench\nSit down\./u);
  assert.doesNotMatch(text, /\d\. ### /u);
});

const bookPage = (n, steps, more) => ({ id: 'b' + n, title: (n + 1) + ' — Page ' + n + ' of the book', area: 'Harbor', intro: 'Straight from the shelf', steps, ...more });
const SHELF = { of: async title => title === fixtureIdentity.title ? BOOK_PAGES : null };
const BOOK_PAGES = [bookPage(1, [step(0, { gets: [{ name: 'Brass Key', in: 'Crates' }], things: undefined }), step(1), step(2), step(3)]), bookPage(2, [step(4), step(5), step(6), step(7)])];
const onBook = (app, campaign, id = 'b1') => { const live = readBoxed(app.db, campaign), steps = live.list.steps.map(row => row.page ? { ...row, page: { ...row.page, book: id } } : row); app.db.set('guide.live.' + campaign, { ...live, list: { ...live.list, steps } }); };

test('the middle box brings the next page of the book as it stands, and no model is asked', async t => {
  const books = SHELF;
  const { app, campaign, profile, writes, look, box, state, content, guide } = await clocked(t, [written('9 — Written', next)], { books });
  app.db.set(BOOK + profile, true);
  await box('live-1', 'middle');
  await look(10);
  assert.equal(writes.length, 1);
  assert.equal(pagesIn(state().list).at(-1).page.book, undefined, 'a written page is no page of the book, whatever id it says');
  const second = pagesIn(state().list).at(-1).id;
  app.db.set('guide.live.' + campaign, { ...state(), list: { ...state().list, steps: state().list.steps.map(row => row.page && 'live-' + row.page.id === second ? { ...row, page: { ...row.page, book: 'b1' } } : row) } });
  await box(second, 'middle');
  await look(10);
  await pause(30);
  await look();
  assert.equal(writes.length, 1, 'nobody was asked');
  const page = pagesIn(state().list).at(-1);
  assert.equal(page.page.book, 'b2');
  assert.deepEqual(page.steps.map(row => row.text), BOOK_PAGES[1].steps.map(row => row.text));
  assert.deepEqual(page.steps.map(row => row.things), [[id(4)], [id(5)], [id(6)], [id(7)]]);
  assert.match(content(page.id).markdown, /Straight from the shelf/u);
  assert.equal(state().problem, null);
  await box(page.id, 'middle');
  await look(10);
  assert.equal(writes.length, 2);
  assert.equal(guide.started(campaign), true);
});

test('a page of the book stays word for word when they have some of it already, and the box says only what is missing', async t => {
  const { app, campaign, profile, play, look, box, state, card } = await clocked(t, [], { books: SHELF });
  app.db.set(BOOK + profile, true);
  onBook(app, campaign);
  app.db.set('guide.live.' + campaign, { ...state(), list: { ...state().list, steps: state().list.steps.map((row, n) => n ? row : { ...row, page: { ...(row.page ?? { id: 1, title: '1.1 — Harbor: Arrival', area: 'Harbor', intro: '' }), book: 'b1' } }) } });
  play([4]);
  const first = pagesIn(state().list)[0].id;
  await box(first, 'middle');
  await look(10);
  await pause(30);
  await look();
  const page = pagesIn(state().list).at(-1);
  assert.equal(page.page.book, 'b2');
  assert.equal(page.steps[0].text, BOOK_PAGES[1].steps[0].text);
  await box(page.id, 'middle');
  assert.match(JSON.stringify(card(page.id, 'middle')), /Glass Eye|Pearl Pin/u);
  assert.doesNotMatch(JSON.stringify(card(page.id, 'middle').missing ?? card(page.id, 'middle')), /Glass Eye/u);
});

test('without the book turned on for them, everybody gets their pages written as before', async t => {
  const { app, campaign, writes, look, box, state } = await clocked(t, [written('2 — Written', next)], { books: SHELF });
  app.db.set('guide.live.' + campaign, { ...state(), list: { ...state().list, steps: state().list.steps.map((row, n) => n ? row : { ...row, page: { ...(row.page ?? { id: 1, title: '1.1 — Harbor: Arrival', area: 'Harbor', intro: '' }), book: 'b1' } }) } });
  await box('live-1', 'middle');
  await look(10);
  assert.equal(writes.length, 1);
});

test('the rules of a guide written ahead take the place of the page rules and of nothing else', () => {
  assert.match(aheadInstructions, /You never played it, and a page never says or hints that you did/u);
  assert.doesNotMatch(aheadInstructions, /one line for one move|A page is a route that the player reads down/u);
  assert.doesNotMatch(boxedInstructions, /You never played it, and a page never says or hints that you did/u);
  for (const rule of [/open pages on at least two different sites/u, /THE LIVE GUIDE: HOW THE GUIDE IS WRITTEN/u, /Video moments/u, /Gone for good/u]) for (const rules of [aheadInstructions, boxedInstructions]) assert.match(rules, rule);
});
