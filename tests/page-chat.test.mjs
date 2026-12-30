import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { storeChecklists, storePlayerState } from '../app/checklists.mjs';
import { playerWords } from '../app/conversation.mjs';
import { readLive } from '../app/step-list.mjs';
import { changedSteps, fixSteps, undoSteps, pageChatInstructions, splitFix } from '../app/page-chat.mjs';
import { correctionsOf } from '../app/run-setup.mjs';

const step = (id, text, more) => ({ id, text, place: 'Harbor / Quay', things: [], done: null, ...more });
const route = () => ({ next: 9, steps: [
  step(1, '**Order the appetizer.** Ask at the bar.\n\n- [ ] **Order** placed.', { done: 'player', at: 5, page: { id: 1, title: '1.2 — Harbor: Appetizer', intro: '*One appetizer*', area: 'Harbor' } }),
  step(2, '**Appetizer up the stairs.** See [the list](https://wiki.example/appetizer-list).\n\n- [ ] **Tray** collected.'),
  step(3, '**Bring two appetizers back.**\n\n- [ ] Done.'),
  step(4, '**Later appetizer.**\n\n- [ ] **Bell** collected.', { page: { id: 4, title: '1.3 — Appetizer', intro: '', area: 'Harbor' } })] });

test('a word is put right on this page and every page after it, by the app', () => {
  const { list, problems } = fixSteps(route(), [2, 3], { edits: [{ find: 'appetizer', replace: 'starter' }] });
  assert.deepEqual(problems, []);
  assert.equal(list.steps[0].text, route().steps[0].text, 'the page before it stays as it was');
  assert.match(list.steps[1].text, /^\*\*Starter up the stairs/);
  assert.match(list.steps[1].text, /wiki\.example\/appetizer-list/, 'a link stays a link');
  assert.match(list.steps[2].text, /two appetizers/, 'only the word itself');
  assert.equal(list.steps[3].page.title, '1.3 — Starter');
});
test('a step is reworded without losing its box or what the app knows about it', () => {
  const { list, problems } = fixSteps(route(), [1, 2, 3], { title: '1.2 — Harbor: Dinner', edits: [{ step: 1, text: '1. **Order food.** At the bar on the left.' }, { step: 2, find: 'See', replace: 'Look at' }, { step: 3, find: 'not there', replace: 'x' }, { step: 9, find: 'a', replace: 'b' }] });
  assert.equal(list.steps[0].text, '**Order food.** At the bar on the left.\n\n- [ ] **Order** placed.');
  assert.deepEqual([list.steps[0].done, list.steps[0].at, list.steps[0].page.title, list.steps[0].page.id, list.steps[0].page.intro], ['player', 5, '1.2 — Harbor: Dinner', 1, '*One appetizer*']);
  assert.match(list.steps[1].text, /Look at \[the list\]/);
  assert.equal(problems.length, 2);
});
test('a step they don\'t want goes, and the page keeps its heading', () => {
  const { list, problems } = fixSteps(route(), [4], { edits: [{ step: 1, drop: true }] });
  assert.deepEqual([list.steps.map(row => row.id), problems], [[1, 2, 3], []]);
  assert.equal(fixSteps(route(), [1, 2, 3], { edits: [{ step: 1, drop: true }] }).problems.length, 1, 'what is done stays');
});
test('a change goes back word for word, and what was done since stays done', () => {
  const before = route(), { list } = fixSteps(before, [1, 2, 3], { title: 'Dinner', edits: [{ step: 2, text: '**Up.**' }, { step: 3, drop: true }] }), changed = changedSteps(before, list);
  const played = { ...list, steps: list.steps.map(row => row.id === 2 ? { ...row, done: 'tracker' } : row) }, back = undoSteps(played, changed);
  assert.deepEqual(back.steps.map(row => [row.id, row.text, row.page ?? null]), before.steps.map(row => [row.id, row.text, row.page ?? null]));
  assert.equal(back.steps[1].done, 'tracker');
  const dropped = fixSteps(before, [4], { edits: [{ step: 1, drop: true }] }).list;
  assert.deepEqual(undoSteps(dropped, changedSteps(before, dropped)), before);
  const headless = { ...route(), steps: route().steps.map((row, n) => n ? row : { ...row, done: null }) }, without = fixSteps(headless, [1], { edits: [{ step: 1, drop: true }] }).list;
  assert.equal(without.steps[0].page.title, '1.2 — Harbor: Appetizer');
  assert.deepEqual(undoSteps(without, changedSteps(headless, without)), headless, 'the heading is back where it was, once');
});
test('an answer without changes is only an answer', () => {
  assert.deepEqual(splitFix('It is behind the bar.'), { reply: 'It is behind the bar.', fix: null, problem: null });
  assert.match(splitFix('Fixed.\n<<<FIX>>>\n{"edits":').problem, /could not be read/);
});

const owner = { name: 'Chat owner', passphrase: 'fixture-passphrase-only' };
const THINGS = ['Brass Key', 'Tin Whistle', 'Copper Bell', 'Silver Oar', 'Glass Eye', 'Pearl Pin', 'Old Map', 'Red Sail'];
const until = async (check, what) => { for (let tries = 0; tries < 300; tries++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)); } assert.fail('timed out waiting for ' + what); };
const live = edits => '\n<<<LIVE>>>\n' + JSON.stringify({ edits }) + '\n<<<JOURNAL>>>\nUNCHANGED';
const OLD = '## 1.1 — Harbor: Arrival\n\n1. **Get off the boat.**\n   - [ ] Off the boat.\n<<<WALKTHROUGH: Harbor>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED';
const made = THINGS.map((name, n) => ({ text: '**' + name + ' on the quay.** Walk past the ankor.\n\n- [ ] **' + name + '** collected.', place: 'Harbor / Quay', things: ['crates|' + n],
  ...(n % 4 ? {} : { page: { title: '1.' + (n / 4 + 2) + ' — Harbor: Part ' + (n / 4 + 1), area: 'Harbor', intro: '' } }) }));

test('a gripe about a page goes out alone, is fixed there, and holds from then on', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-chat-')), provider = demoProvider(), calls = [];
  let answer = () => live([]);
  const infer = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort, text: calls.length === 1 ? OLD : calls.length === 2 ? live([{ op: 'add', after: null, steps: made }]) : await answer(request) }; };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = profile => Object.assign(forProfile(profile), { infer });
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner), { id: campaign } = await api('guide.create', { name: 'Chat run', region: 'Harbor', character: 'Wren', identity: fixtureIdentity });
  app.db.run(`UPDATE campaigns SET mode='interactive' WHERE id=?`, campaign);
  const say = async (message, extra = {}) => { const offered = await api('player.turn', { campaign, message, useModel: true, ...extra }); return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered; };
  const look = (more = {}) => api('guide.prepareNext', { campaign, idle: 0, page: { boxes: 9, ticked: 0 }, ...more }), steps = () => readLive(app.db, campaign).list.steps, isChat = request => request.instructions === pageChatInstructions;
  await say('start the guide');
  storePlayerState(app.db, campaign, { world: 'Harbor', location: 'Quay', secret: 'a big part of the save' });
  storeChecklists(app.db, { game: app.db.get('SELECT game FROM campaigns WHERE id=?', campaign).game, campaign, origin: 'fixture', lists: [{ key: 'crates', title: 'Crates', shape: 'find', items: THINGS.map((name, n) => ({ key: String(n), name, area: 'Harbor', done: false })) }] });
  await look({ page: { boxes: 1, ticked: 1, atEnd: true } });
  await until(async () => (await look()).state !== 'writing', 'the steps');
  const second = 'live-' + steps()[4].page.id;

  answer = () => 'Fixed, it says anchor now.\n<<<FIX>>>\n' + JSON.stringify({ edits: [{ find: 'ankor', replace: 'anchor' }, { step: 2, find: 'on the quay', replace: 'behind the nets' }], remember: ['Write anchor, not ankor.'] });
  const asked = await say('its anchor not ankor. and step 2 is behind the nets', { page: second }), sent = JSON.stringify(calls.at(-1).input);
  assert.ok(isChat(calls.at(-1)));
  assert.equal(asked.communication[0].text, 'Fixed, it says anchor now.');
  assert.ok(sent.includes('Glass Eye') && !sent.includes('Brass Key') && !sent.includes('a big part of the save'));
  assert.deepEqual(steps().map(row => row.text.includes('anchor')), [false, false, false, false, true, true, true, true]);
  assert.match(steps()[5].text, /Pearl Pin behind the nets/);
  assert.ok((await api('guide.document', { campaign, id: second })).content.markdown.includes('Pearl Pin behind the nets'));
  assert.deepEqual(correctionsOf(app.db, campaign), ['Write anchor, not ankor.']);

  const reworded = steps()[5].text;
  answer = () => 'Short now.\n<<<FIX>>>\n{"edits":[{"step":2,"text":"**Pin.**"}]}';
  await say('step 2 shorter', { page: second });
  assert.match(steps()[5].text, /^\*\*Pin\.\*\*/);
  answer = () => 'It’s back.\n<<<FIX>>>\n{"undo":[1]}';
  await say('nah put it back', { page: second });
  assert.match(JSON.stringify(calls.at(-1).input), /step 2 shorter/);
  assert.equal(steps()[5].text, reworded);

  answer = () => 'It is the pin with the pearl on it.';
  assert.equal((await say('whats a pearl pin even', { page: second })).communication[0].text, 'It is the pin with the pearl on it.');
  assert.ok(JSON.stringify(calls.at(-1).input).includes('nah put it back'));

  const before = calls.length;
  answer = () => 'Done.\n<<<FIX>>>\n{"edits":[{"step":1,"find":"nowhere","replace":"x"}]}';
  assert.match((await say('fix step 1', { page: second })).communication[0].text, /^Done\.\n\n\(Part of this didn/);
  assert.equal(calls.length, before + 2);

  const writes = () => calls.filter(request => !isChat(request)).length, had = writes();
  answer = request => isChat(request) ? 'I’m having the steps ahead changed.\n<<<FIX>>>\n{"route":"They want the sail before the map."}' : live([{ op: 'change', id: steps()[6].id, text: '**Old Map after the sail.**\n\n- [ ] **Old Map** collected.' }]);
  await say('i want the sail first', { page: second });
  assert.equal(writes(), had);
  await look();
  await until(async () => (await look()).state !== 'writing', 'the new route');
  assert.equal(writes(), had + 1);
  const route = JSON.stringify(calls.findLast(request => !isChat(request)).input);
  assert.ok(route.includes('They want the sail before the map.') && route.includes('Write anchor, not ankor.') && !route.includes('whats a pearl pin even'));
  assert.match(steps()[6].text, /after the sail/);
  assert.equal(readLive(app.db, campaign).asked, null);
  await look();
  assert.equal(writes(), had + 1);
  assert.ok(!playerWords(app.db, campaign).includes('i want the sail first'));

  const wrote = writes();
  answer = () => 'Here you go.\n<<<FIX>>>\n{"next":true}';
  const on = await say('ok whats next', { page: second });
  assert.equal(on.documentSection.id, 'live-' + steps()[0].page.id);
  assert.equal(writes(), wrote);

  answer = () => 'Go round the back.' + live([]);
  await say('I’m stuck.', { page: second, stuck: true });
  assert.ok(!isChat(calls.at(-1)));
  const old = (await look({ stamp: null })).documents.find(row => !row.id.startsWith('live-')).id;
  answer = () => 'Fixed.\n<<<FIX>>>\n{"edits":[{"find":"the boat","replace":"the ferry"}]}';
  await say('its a ferry', { page: old });
  const text = async () => (await api('guide.document', { campaign, id: old })).content.markdown;
  assert.match(await text(), /Get off the ferry/);
  answer = () => 'Back.\n<<<FIX>>>\n{"undo":[1]}';
  await say('no it was a boat', { page: old });
  assert.match(await text(), /Get off the boat/);
});

test('the chat can take out a step that was only passed', () => {
  const list = { ...route(), steps: route().steps.map((row, n) => n ? row : { ...row, done: 'passed' }) }, fixed = fixSteps(list, [1, 2, 3], { edits: [{ step: 1, drop: true }] });
  assert.deepEqual([fixed.problems, fixed.list.steps.some(row => row.id === 1)], [[], false]);
});
