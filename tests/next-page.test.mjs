import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { companionInstructions } from '../app/conversation.mjs';
import { STARTING_OVER, timeToWrite } from '../app/next-page.mjs';
import { sections } from '../app/workspace.mjs';
import { storeChecklists, storePlayerState } from '../app/checklists.mjs';
import { currentArea, gotAhead, moment, playerPlace, stillOpen } from '../app/where-the-player-is.mjs';
import { markTick } from '../app/guide-ticks.mjs';
import { LIVE_OFF } from '../app/step-list.mjs';
import { createPreparedContinue, recordSection } from '../app/next-page.mjs';

const owner = { name: 'Continue owner', passphrase: 'fixture-passphrase-only' };
const until = async (check, what) => {
  for (let tries = 0; tries < 200; tries++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail('timed out waiting for ' + what);
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const asked = request => request.input.at(-1).content;
const answer = result => result.communication?.[0]?.text ?? result.text;

async function setup(t, reply) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-continue-'));
  const provider = demoProvider(), calls = [];
  const infer = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort, text: await reply(request, calls.length) }; };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Continue run', region: 'Lantern Harbor', character: 'Wren', identity: fixtureIdentity });
  const ask = async (message, extra = {}) => {
    const offered = await api('player.turn', { campaign, message, useModel: true, ...extra });
    return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  };
  const nearEnd = async (extra = {}) => (await api('guide.prepareNext', { campaign, ...extra })).state;
  const pages = () => sections(app.db, campaign);
  return { app, api, ask, calls, campaign, nearEnd, pages };
}

const section = (n, { next = true } = {}) => 'Section ' + n + ': go through the warehouse entrance.' +
  (next ? '\n<<<CONTINUE>>>' : '') + '\n<<<JOURNAL>>>\n- Progress: section ' + n;
const plain = text => text + '\n<<<JOURNAL>>>\nUNCHANGED';

test('the companion is told when to offer the next page, not to repeat the last one, and how to replace a page', () => {
  assert.match(companionInstructions, /<<<CONTINUE>>>/u);
  assert.match(companionInstructions, /walkthrough section/u);
  assert.match(companionInstructions, /It starts where the player is right now/u);
  assert.match(companionInstructions, /Never repeat/u);
  assert.match(companionInstructions, /<<<REVISE>>>/u);
});

test('the next page is written once, only when the player nears the end, and Next page shows it without another call', async t => {
  const { api, ask, calls, campaign, nearEnd } = await setup(t, (request, n) => section(n, { next: n < 3 }));
  const first = await ask('walk me thru the harbor pls');
  assert.equal(first.continueReady, true);
  assert.doesNotMatch(answer(first), /<<<|CONTINUE/u);
  await pause(50);
  assert.equal(calls.length, 1);
  assert.equal(await nearEnd({ start: false }), 'offered');
  assert.equal(calls.length, 1);
  assert.equal(await nearEnd(), 'writing');
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  assert.equal(calls.length, 2);
  assert.equal(asked(calls[1]), 'Continue the adventure');
  assert.match((await api('guide.journal', { campaign })).notes, /section 1/u);
  const messages = async () => (await api('guide.messages', { campaign })).messages;
  assert.equal((await messages()).length, 2);
  const second = await ask('Continue the adventure', { prepared: true });
  assert.equal(second.prepared, true);
  assert.match(answer(second), /Section 2/u);
  assert.match((await api('guide.journal', { campaign })).notes, /section 2/u);
  assert.deepEqual((await messages()).map(row => row.body.split(':')[0]),
    ['walk me thru the harbor pls', 'Section 1', 'Continue the adventure', 'Section 2']);
  assert.equal(calls.length, 2);
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the next page written ahead');
  const third = await ask('Continue the adventure', { prepared: true });
  assert.equal(third.prepared, true);
  assert.equal(third.continueReady, undefined);
  assert.equal(await nearEnd(), 'none');
  await pause(50);
  assert.equal(calls.length, 3);
});

test('the next page is not written before the player is nearly done with the newest one', async t => {
  const opened = 1_000_000, after = minutes => opened + minutes * 60_000;
  const due = (page, minutes) => timeToWrite(page, opened, after(minutes));
  assert.equal(due({ boxes: 6, ticked: 0, atEnd: true }, 0), false);
  assert.equal(due({ boxes: 0, ticked: 0, atEnd: true }, 0), false);
  assert.equal(due({}, 60), false);
  assert.equal(due({ boxes: 6, ticked: 3 }, 30), false);
  assert.equal(due({ boxes: 6, ticked: 4 }, 1), false);
  assert.equal(due({ boxes: 6, ticked: 5 }, 1), true);
  assert.equal(due({ boxes: 2, ticked: 1 }, 1), true);
  assert.equal(due({ boxes: 0, atEnd: true }, 2), true);
  assert.equal(due({ boxes: 0, atEnd: false }, 60), false);
  assert.equal(due({ boxes: 6, ticked: 0, atEnd: true }, 9), false);
  assert.equal(due({ boxes: 6, ticked: 0, atEnd: true }, 10), true);
  assert.equal(due({ boxes: 6, ticked: 2, atEnd: true }, 9), false);
  assert.equal(due({ boxes: 6, ticked: 2, atEnd: true }, 10), true);
  assert.equal(due({ boxes: 6, ticked: 2, atEnd: false }, 60), false);

  const { app, ask, calls, campaign, nearEnd } = await setup(t, (request, n) => section(n));
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  await ask('walk me thru the harbor');
  assert.equal(await nearEnd({ page: { boxes: 3, ticked: 0, atEnd: true, nearEnd: true } }), 'offered');
  assert.equal(await nearEnd({ page: { boxes: 3, ticked: 1, atEnd: true, nearEnd: true } }), 'offered');
  await pause(50);
  assert.equal(calls.length, 1);
  assert.equal(await nearEnd({ page: { boxes: 3, ticked: 2, atEnd: false, nearEnd: false } }), 'writing');
  await until(async () => await nearEnd({ page: { boxes: 3, ticked: 2 } }) === 'ready', 'the page written ahead');
  assert.equal(calls.length, 2);
  app.db.run(`UPDATE campaigns SET mode='complete' WHERE id=?`, campaign);
  await ask('Continue the adventure', { prepared: true });
  assert.equal(await nearEnd({ page: { boxes: 3, ticked: 0, atEnd: false, nearEnd: false } }), 'offered');
  assert.equal(await nearEnd({ page: { boxes: 3, ticked: 0, atEnd: false, nearEnd: true } }), 'writing');
});

test('a page is written for when the player opens it: whole stretches, current crafting, no needless ifs, warned catches', () => {
  assert.match(companionInstructions, /whole stretch of play/u);
  assert.match(companionInstructions, /only in a section that passes one/u);
  assert.match(companionInstructions, /Never present an old balance/u);
  assert.match(companionInstructions, /only count something after an extra action/u);
  assert.match(companionInstructions, /Settle the ifs before you write/u);
  assert.doesNotMatch(companionInstructions, /cover less ground/u);
});

test('the save tracker re-reading the save does not throw the written-ahead page away', async t => {
  const { app, ask, calls, campaign, nearEnd } = await setup(t, (request, n) => section(n));
  await ask('start the walkthrough');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  for (const at of [Date.now(), Date.now() + 60_000])
    app.db.set('guide.checklist.source.' + campaign, { path: 'fixture-export.json', reader: 'fixture', imported: at, modified: at });
  assert.equal(await nearEnd(), 'ready');
  const next = await ask('Continue the adventure', { prepared: true });
  assert.equal(next.prepared, true);
  assert.equal(calls.length, 2);
});

test('What\'s next? pressed while a next page is offered uses the page written ahead', async t => {
  const { ask, calls, nearEnd } = await setup(t, (request, n) => section(n));
  await ask('ok lets start at the docks');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  const next = await ask('What’s next?', { prepared: true });
  assert.equal(next.prepared, true);
  assert.match(answer(next), /Section 2/u);
  assert.equal(calls.length, 2);
});

test('a note written before turning the page is folded into a rewritten next page', async t => {
  const { ask, calls, nearEnd } = await setup(t, request => {
    const last = asked(request);
    if (/already grabbed/u.test(last)) return plain('Got it, I\'ll skip that chest.');
    return section(calls.length);
  });
  await ask('walk me through the harbor');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  const note = await ask('oh i already grabbed the chest by the dock btw');
  assert.equal(note.prepared, undefined);
  assert.equal(asked(calls[2]), 'oh i already grabbed the chest by the dock btw');
  assert.equal(await nearEnd({ start: false }), 'offered');
  assert.equal(await nearEnd(), 'writing');
  await until(async () => await nearEnd() === 'ready', 'the rewritten next page');
  assert.equal(calls.length, 4);
  assert.equal(asked(calls[3]), 'Continue the adventure');
  assert.ok(calls[3].input.some(item => item.role === 'user' && /already grabbed the chest/u.test(item.content)),
    'the rewritten next page sees the note');
  const next = await ask('Continue the adventure', { prepared: true });
  assert.equal(next.prepared, true);
  assert.equal(calls.length, 4);
});

test('a note that changes the newest page replaces that page with a new version instead of adding one', async t => {
  const { ask, pages } = await setup(t, request => {
    if (/took the left/u.test(asked(request)))
      return 'Section 1 (left route): through the fish market instead.\n<<<WALKTHROUGH: Lantern Harbor>>>\n<<<REVISE>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED';
    return 'Section 1: through the warehouse.\n<<<WALKTHROUGH: Lantern Harbor>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED';
  });
  await ask('walk me thru the harbor');
  assert.equal(pages().length, 1);
  const before = pages()[0];
  const revised = await ask('i took the left path not the warehouse one');
  assert.doesNotMatch(answer(revised), /<<<|REVISE/u);
  const after = pages();
  assert.equal(after.length, 1, 'still one page');
  assert.equal(after[0].id, before.id);
  assert.equal(after[0].revision, before.revision + 1);
  await ask('wheres the closest save point');
  assert.equal(pages().length, 1);
});

test('typed "continue" always gets a fresh answer', async t => {
  const { ask, calls, nearEnd } = await setup(t, (request, n) => section(n));
  await ask('start the walkthrough');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  const typed = await ask('continue');
  assert.equal(typed.prepared, undefined);
  assert.equal(asked(calls[2]), 'continue');
});

test('Next page answers fresh when the adventure moved on since the page was written', async t => {
  const { app, ask, calls, campaign, nearEnd } = await setup(t, (request, n) => section(n));
  await ask('start the walkthrough');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  app.db.run('UPDATE campaigns SET region=? WHERE id=?', 'Copper Bay', campaign);
  const fresh = await ask('Continue the adventure', { prepared: true });
  assert.equal(fresh.prepared, undefined);
  assert.match(answer(fresh), /Section 3/u);
  assert.equal(asked(calls[2]), 'Continue the adventure');
});

test('a failed write-ahead is not retried until something changes, and Next page still answers', async t => {
  const { ask, calls, nearEnd } = await setup(t, (request, n) => {
    if (n === 2) throw new Error('model unavailable');
    return section(n);
  });
  await ask('start the walkthrough');
  await nearEnd();
  await until(async () => await nearEnd() === 'failed', 'the failed write-ahead');
  for (let n = 0; n < 3; n++) assert.equal(await nearEnd(), 'failed');
  assert.equal(calls.length, 2);
  const fresh = await ask('Continue the adventure', { prepared: true });
  assert.equal(fresh.prepared, undefined);
  assert.match(answer(fresh), /Section 3/u);
});

test('nothing is written ahead without a next page, or with writing ahead turned off', async t => {
  const { api, ask, calls, nearEnd } = await setup(t, (request, n) => n === 1 ? plain('The save point is by the lighthouse.') : section(n));
  await ask('wheres the save point');
  assert.equal(await nearEnd(), 'none');
  assert.equal((await api('guide.prepareContinue')).enabled, true);
  assert.equal((await api('guide.prepareContinue', { enabled: false })).enabled, false);
  const first = await ask('start the walkthrough');
  assert.equal(first.continueReady, true);
  assert.equal(await nearEnd(), 'off');
  await pause(50);
  assert.equal(calls.length, 2);
  const next = await ask('Continue the adventure', { prepared: true });
  assert.match(answer(next), /Section 3/u);
  assert.equal(calls.length, 3);
});

function reading(app, campaign, place, done) {
  app.db.set(LIVE_OFF + campaign, true);
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  const { game } = app.db.get('SELECT game FROM campaigns WHERE id=?', campaign);
  storePlayerState(app.db, campaign, { world: 'Lantern Harbor', location: place });
  storeChecklists(app.db, { game, campaign, origin: 'fixture', lists: [
    { key: 'crates', title: 'Crates', shape: 'find', items: ['Brass Key', 'Tin Whistle', 'Copper Bell', 'Silver Oar'].map((name, n) =>
      ({ key: n + 1, number: n + 1, name, area: 'Lantern Harbor', done: done.includes(name) })) },
    { key: 'beacons', title: 'Beacons', shape: 'find', items: [1, 2, 3].map(n =>
      ({ key: n, number: n, name: 'Harbor Beacon ' + n, area: 'Lantern Harbor', done: done.includes('Harbor Beacon ' + n) })) }] });
}
const route = (title, text) => `## ${title}\n\n${text}\n<<<WALKTHROUGH: Lantern Harbor>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED`;
const PAGES = ['', route('1 Quay', 'At the Quay, open the **Brass Key** crate, then stop at the Rope Bridge.'),
  route('2 Bridge', 'From the Rope Bridge take **Tin Whistle**, **Copper Bell** and **Beacon #02** by the Old Mill.'),
  route('3 Hill', 'From the Lookout take **Silver Oar**.')];
const stateOf = request => JSON.parse(request.input.find(item => item.content.startsWith('Current adventure state')).content.split('\n')[1]);

test('a page written ahead is not shown once the player has played past its start', async t => {
  const { app, ask, calls, campaign, nearEnd, pages } = await setup(t, (request, n) => PAGES[n]);
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  reading(app, campaign, 'Quay', ['Brass Key', 'Tin Whistle']);
  assert.equal(await nearEnd(), 'ready');
  assert.equal(calls.length, 2);
  reading(app, campaign, 'Old Mill', ['Brass Key', 'Tin Whistle', 'Harbor Beacon 2']);
  const next = await ask('Continue the adventure', { prepared: true });
  assert.equal(next.prepared, undefined);
  assert.equal(calls.length, 3);
  assert.deepEqual(pages().map(row => row.title), ['1 Quay', '3 Hill']);
  const state = stateOf(calls[2]);
  assert.equal(state.adventure.currentArea, 'Lantern Harbor / Old Mill');
  assert.equal(state.sinceLastSection.placeThen, 'Lantern Harbor / Quay');
  assert.equal(state.sinceLastSection.placeNow, 'Lantern Harbor / Old Mill');
  assert.deepEqual(state.sinceLastSection.doneSince, ['Crates: #1 Brass Key (Lantern Harbor)', 'Crates: #2 Tin Whistle (Lantern Harbor)',
    'Beacons: #2 Harbor Beacon 2 (Lantern Harbor)']);
});

test('a page written ahead is shown only while the player is where it starts', async t => {
  const { app, ask, calls, campaign, nearEnd } = await setup(t, (request, n) => PAGES[n]);
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  reading(app, campaign, 'Quay', ['Brass Key']);
  const then = moment(app.db, campaign);
  assert.equal(gotAhead(app.db, campaign, then, PAGES[2]), false);
  reading(app, campaign, 'Quay', ['Brass Key', 'Copper Bell']);
  assert.equal(gotAhead(app.db, campaign, { ...then, done: [] }, PAGES[2] + ' Brass Key'), true);
  reading(app, campaign, 'Rope Bridge', ['Brass Key']);
  assert.equal(gotAhead(app.db, campaign, then, PAGES[2]), true);
  app.db.run(`UPDATE campaigns SET mode='complete' WHERE id=?`, campaign);
  assert.equal(gotAhead(app.db, campaign, then, PAGES[2]), false);
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  reading(app, campaign, 'Quay', ['Brass Key']);
  assert.equal((await ask('Continue the adventure', { prepared: true })).prepared, true);
  assert.equal(calls.length, 2);
  assert.match(companionInstructions, /Never jump past a fight/u);
  assert.match(companionInstructions, /Having written a section proves nothing/u);
  assert.doesNotMatch(companionInstructions, /as if that page/u);
});

test('a waiting page is rewritten in the background when the player gets past it, and not again for nothing', async t => {
  const { app, ask, campaign } = await setup(t, () => PAGES[1]);
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  let written = 0, refreshed = 0;
  const { profile } = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign);
  const prepared = createPreparedContinue({ db: app.db, rewriteEvery: 0, refresh: async () => { refreshed++; },
    run: async () => ({ view: { routeDocument: { markdown: PAGES[++written === 1 ? 2 : 3] } } }) });
  recordSection(app.db, campaign, { continueReady: true }, { continued: true });
  assert.equal(await prepared.ensure(profile, campaign), 'writing');
  await until(async () => await prepared.ensure(profile, campaign) === 'ready', 'the first writing');
  assert.equal(written, 1);
  reading(app, campaign, 'Old Mill', ['Brass Key', 'Tin Whistle', 'Copper Bell']);
  assert.equal(await prepared.ensure(profile, campaign), 'writing');
  await until(async () => await prepared.ensure(profile, campaign) === 'ready', 'the second writing');
  assert.equal(await prepared.ensure(profile, campaign), 'ready');
  assert.equal(written, 2);
  assert.ok(refreshed > 2);
  assert.match((await prepared.take(profile, campaign)).view.routeDocument.markdown, /Silver Oar/u);
});

test('near the end of the newest page the save is checked however new the waiting page is', async t => {
  const { app, ask, campaign } = await setup(t, () => PAGES[1]);
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  let written = 0, refreshed = 0;
  const { profile } = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign);
  const prepared = createPreparedContinue({ db: app.db, nearEndEvery: 0, refresh: async () => { refreshed++; },
    run: async () => ({ view: { routeDocument: { markdown: PAGES[++written === 1 ? 2 : 3] } } }) });
  recordSection(app.db, campaign, { continueReady: true }, { continued: true });
  await prepared.ensure(profile, campaign);
  await until(async () => await prepared.ensure(profile, campaign) === 'ready', 'the first writing');
  reading(app, campaign, 'Old Mill', []);
  const before = refreshed;
  assert.equal(await prepared.ensure(profile, campaign), 'ready');
  assert.equal(refreshed, before);
  assert.equal(await prepared.ensure(profile, campaign, { start: false, nearEnd: true }), 'writing');
  await until(async () => await prepared.ensure(profile, campaign, { nearEnd: true }) === 'ready', 'the second writing');
  const checked = refreshed;
  assert.equal(await prepared.ensure(profile, campaign, { nearEnd: true }), 'ready');
  assert.equal(refreshed, checked + 1);
  assert.equal(written, 2);
});

test('a waiting page is not written again while the guide lies open and nobody uses it', async t => {
  const { app, ask, campaign } = await setup(t, () => PAGES[1]);
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  const { profile } = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign);
  let written = 0;
  const alone = createPreparedContinue({ db: app.db, rewriteEvery: 0, nearEndEvery: 0,
    run: async () => { written++; return { view: { routeDocument: { markdown: PAGES[2] } } }; } });
  recordSection(app.db, campaign, { continueReady: true }, { continued: true });
  await alone.ensure(profile, campaign);
  await until(async () => await alone.ensure(profile, campaign, { here: false }) === 'ready', 'the first writing');
  for (const place of ['Rope Bridge', 'Old Mill', 'Lookout']) {
    reading(app, campaign, place, []);
    assert.equal(await alone.ensure(profile, campaign, { nearEnd: true, here: false }), 'ready');
  }
  assert.equal(written, 1);
  assert.equal(await alone.ensure(profile, campaign, { nearEnd: true, here: true }), 'writing');
  await until(async () => await alone.ensure(profile, campaign, { nearEnd: true, here: true }) === 'ready', 'the second writing');
  assert.equal(written, 2);
  reading(app, campaign, 'Quay', []);
  let told = 0;
  assert.equal(await alone.take(profile, campaign, undefined, () => { told++; }), null);
  assert.equal(told, 1);
});

test('a page begun again because the waiting one no longer fitted says so while it is written', async t => {
  let finish;
  const held = new Promise(resolve => { finish = resolve; });
  const { app, api, ask, campaign, nearEnd } = await setup(t, async (request, n) => { if (n === 3) await held; return PAGES[n] ?? plain('A mill grinds grain.'); });
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  const workId = '11111111-2222-4333-8444-555555555555';
  reading(app, campaign, 'Old Mill', []);
  const turn = ask('Continue the adventure', { prepared: true, workId });
  let state;
  await until(async () => (state = await api('player.turnProgress', { id: workId })).state === 'researching', 'the page being written');
  finish();
  assert.equal((await turn).prepared, undefined);
  assert.equal(state.note, STARTING_OVER);
  const other = '11111111-2222-4333-8444-666666666666';
  await ask('what is a mill', { workId: other });
  assert.equal((await api('player.turnProgress', { id: other })).note, undefined);
});

test('another place than where the waiting page starts means the player went on', async t => {
  const { app, ask, campaign } = await setup(t, () => PAGES[1]);
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  const then = moment(app.db, campaign);
  assert.equal(gotAhead(app.db, campaign, then, PAGES[2]), false);
  reading(app, campaign, 'Rope Bridge', []);
  assert.equal(gotAhead(app.db, campaign, then, PAGES[2]), true);
  assert.equal(gotAhead(app.db, campaign, then, undefined), false);
});

test('a change to the newest page keeps the next page coming, also when the guide forgets to offer it', async t => {
  const revised = '## 1 Quay\n\nAt the Quay, open the **Brass Key** crate with the crank.\n<<<REVISE>>>\n<<<WALKTHROUGH: Lantern Harbor>>>\n<<<JOURNAL>>>\nUNCHANGED';
  const { app, ask, calls, campaign, nearEnd, pages } = await setup(t, (request, n) => [PAGES[0], PAGES[1], revised, PAGES[2]][n]);
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  await ask('walk me through the harbor');
  app.db.run('UPDATE guide_sections SET saved=saved-1200000 WHERE campaign=?', campaign);
  const changed = await ask('the crate needs the crank, fix that');
  assert.equal(changed.continueReady, true);
  assert.deepEqual(pages().map(row => row.revision), [2]);
  assert.equal(await nearEnd({ start: false }), 'offered');
  assert.equal(await nearEnd({ page: { boxes: 4, ticked: 1, atEnd: false } }), 'offered');
  assert.equal(await nearEnd({ page: { boxes: 4, ticked: 1, atEnd: true } }), 'offered');
  app.db.run('UPDATE guide_sections SET saved=saved-180000 WHERE campaign=?', campaign);
  assert.equal(await nearEnd({ page: { boxes: 4, ticked: 1, atEnd: true } }), 'writing');
  await until(async () => await nearEnd({ page: { boxes: 4, ticked: 1, atEnd: true } }) === 'ready', 'the page written ahead');
  assert.equal(calls.length, 3);
  assert.equal((await ask('Continue the adventure', { prepared: true })).prepared, true);
});

test('a page waiting to be opened survives a restart of the app, and is gone once opened or out of date', async t => {
  const { app, ask, campaign } = await setup(t, () => PAGES[1]);
  await ask('walk me through the harbor');
  const { profile } = app.db.get('SELECT profile FROM campaigns WHERE id=?', campaign);
  let written = 0;
  const started = () => createPreparedContinue({ db: app.db, run: async () => ({ view: { routeDocument: { markdown: PAGES[2] } }, journal: 'n' + ++written }) });
  const before = started();
  assert.equal(await before.ensure(profile, campaign), 'writing');
  await until(async () => await before.ensure(profile, campaign) === 'ready', 'the page written ahead');
  const after = started();
  assert.equal(await after.ensure(profile, campaign, { start: false }), 'ready');
  assert.equal((await after.take(profile, campaign)).journal, 'n1');
  assert.equal(await started().take(profile, campaign), null);
  assert.equal(written, 1);
  const again = started();
  await again.ensure(profile, campaign);
  await until(async () => await again.ensure(profile, campaign) === 'ready', 'the second page');
  await ask('is the crane safe?');
  assert.equal(await started().take(profile, campaign), null);
  assert.equal(await started().ensure(profile, campaign, { start: false }), 'offered');
});

test('the guide counts from the save: what its page named and was not done, and ticks the save contradicts, are told', async t => {
  const { app, ask, calls, campaign } = await setup(t, () => route('1 Quay',
    'Open the **Brass Key** crate, photograph **Beacon #02**, and forge the **Copper Bell Charm**.'));
  const { game } = app.db.get('SELECT game FROM campaigns WHERE id=?', campaign);
  const save = (done, read) => {
    const item = (name, n, area) => ({ key: name + (area ?? ''), number: n, name, area, done: done.includes(name + '/' + area) });
    storeChecklists(app.db, { game, campaign, origin: 'fixture', lists: [
      { key: 'crates', title: 'Crates', shape: 'find', items: ['Brass Key', 'Copper Bell'].map((name, n) => item(name, n + 1, 'Lantern Harbor')) },
      { key: 'beacons', title: 'Beacons', shape: 'find', items: ['Lantern Harbor', 'Salt Mine'].flatMap(area => [1, 2].map(n => item('Beacon ' + n, n, area))) },
      { key: 'recipes', title: 'Recipes', shape: 'find', items: ['Brass Key', 'Copper Bell Charm'].map((name, n) => item(name, n + 1, undefined)) }] });
    app.db.set('guide.checklist.source.' + campaign, { path: 'fixture.json', reader: 'fixture', imported: read, modified: read, capturedAt: read });
  };
  save([], Date.now());
  await ask('walk me through the harbor');
  save(['Brass Key/Lantern Harbor'], Date.now());
  assert.deepEqual(stillOpen(app.db, campaign).onLastSection, ['Beacons: Beacon 2 (Lantern Harbor)']);
  markTick(app.db, campaign, { context: '1 Quay', label: 'Photograph Beacon #02', done: true });
  markTick(app.db, campaign, { context: '1 Quay', label: 'Open the Brass Key crate', done: true });
  save(['Brass Key/Lantern Harbor'], Date.now() - 60_000);
  assert.deepEqual(stillOpen(app.db, campaign).ticked, []);
  save(['Brass Key/Lantern Harbor'], Date.now() + 60_000);
  assert.deepEqual(stillOpen(app.db, campaign).ticked, [{ box: 'Photograph Beacon #02', notDone: ['Beacons: Beacon 2 (Lantern Harbor)'] }]);
  await ask('whats my beacon count');
  assert.deepEqual(stateOf(calls.at(-1)).stillOpenInSave.ticked.map(row => row.box), ['Photograph Beacon #02']);
  save(['Brass Key/Lantern Harbor', 'Beacon 2/Lantern Harbor'], Date.now() + 60_000);
  assert.equal(stillOpen(app.db, campaign), null);
  assert.match(companionInstructions, /Count from the save, never from the guide/u);
});

test('a page written from marks that turn out wrong is written again, and the guide is told which ones no longer count', async t => {
  const { app, ask, calls, campaign, nearEnd } = await setup(t, (request, n) => PAGES[Math.min(n + 1, 3)]);
  reading(app, campaign, 'Rope Bridge', ['Tin Whistle', 'Silver Oar']);
  await ask('walk me through the harbor');
  await nearEnd();
  await until(async () => await nearEnd() === 'ready', 'the page written ahead');
  reading(app, campaign, 'Rope Bridge', ['Tin Whistle', 'Copper Bell']);
  const next = await ask('Continue the adventure', { prepared: true });
  assert.equal(next.prepared, undefined);
  const told = stateOf(calls.at(-1));
  assert.deepEqual(told.sinceLastSection.noLongerDone, ['Crates: #4 Silver Oar (Lantern Harbor)']);
  assert.match(companionInstructions, /Never use a number as the name of a thing/u);
  assert.match(companionInstructions, /never send them back for it/u);
});

test('things the save shows as done count like ticked boxes', async t => {
  const { app, ask, calls, campaign, nearEnd } = await setup(t, (request, n) => PAGES[n + 1]);
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  reading(app, campaign, 'Rope Bridge', []);
  await ask('walk me through the harbor');
  const page = { boxes: 3, ticked: 0, atEnd: false };
  reading(app, campaign, 'Rope Bridge', ['Tin Whistle', 'Silver Oar']);
  assert.equal(await nearEnd({ page }), 'offered');
  reading(app, campaign, 'Old Mill', ['Tin Whistle', 'Harbor Beacon 2']);
  assert.equal(await nearEnd({ page }), 'writing');
  await until(async () => await nearEnd({ page }) === 'ready', 'the page written ahead');
  assert.equal(calls.length, 2);
});

test('one thing kept in several lists, or things named alike, count once', async t => {
  const { app, ask, campaign } = await setup(t, () => PAGES[1]);
  reading(app, campaign, 'Quay', []);
  await ask('walk me through the harbor');
  const then = moment(app.db, campaign), { game } = app.db.get('SELECT game FROM campaigns WHERE id=?', campaign);
  const lists = done => storeChecklists(app.db, { game, campaign, origin: 'fixture', lists: ['Found', 'Polished'].map(title => ({ key: title.toLowerCase(),
    title, shape: 'find', items: [1, 2, 3].map(n => ({ key: n, number: n, name: n < 3 ? 'Tin Whistle' : 'Copper Bell', done: n <= done })) })) });
  lists(2);
  assert.equal(gotAhead(app.db, campaign, then, PAGES[2]), false);
  lists(3);
  assert.equal(gotAhead(app.db, campaign, then, PAGES[2]), true);
});

test('the current area follows the tracker, then the latest page, then what was typed', async t => {
  const { app, api, ask, campaign } = await setup(t, () => PAGES[1].replace('WALKTHROUGH: Lantern Harbor', 'WALKTHROUGH: Salt Flats'));
  const menu = async () => [(await api('guide.view', { campaign })).here, (await api('checklist.summary', { campaign })).here];
  assert.equal(currentArea(app.db, campaign, 'Start of the game'), 'Start of the game');
  const typed = app.db.get('SELECT region FROM campaigns WHERE id=?', campaign).region;
  assert.deepEqual(await menu(), [typed, typed]);
  await ask('walk me through it');
  assert.equal(currentArea(app.db, campaign, 'Start of the game'), 'Salt Flats');
  assert.deepEqual(await menu(), ['Salt Flats', 'Salt Flats']);
  reading(app, campaign, 'Quay', []);
  assert.equal(currentArea(app.db, campaign, 'Start of the game'), 'Lantern Harbor / Quay');
  assert.deepEqual(await menu(), ['Lantern Harbor / Quay', 'Lantern Harbor / Quay']);
  assert.equal(playerPlace({ region: 'Harbor', location: 'Quay', live: { location: 'Harbor Gate' } }), 'Harbor / Harbor Gate');
  assert.equal(playerPlace({ region: 'Harbor', area: 'Harbor', map: { path: 'x' } }), 'Harbor');
  assert.equal(playerPlace(null), '');
});
