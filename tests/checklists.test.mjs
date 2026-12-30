import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { companionInstructions, recentConversation } from '../app/conversation.mjs';
import { checklistContext, storeChecklists } from '../app/checklists.mjs';

const owner = { name: 'Checklist owner', passphrase: 'fixture-passphrase-only' };
const guest = { name: 'Checklist guest', passphrase: 'fixture-passphrase-two' };
const identity = { title: 'Lanternfall', release: '2026', platform: 'PC', edition: 'Standard', patch: '1.0', difficulty: 'Normal', dlc: [], mods: [] };

const exportFile = {
  layout: 'game-guide-tracker/1', game: { title: 'Lanternfall' }, save: { slot: 'profile1' },
  lists: [
    { key: 'treasures', title: 'Treasures', shape: 'find', items: [
      { key: 'TS_1', name: 'Old Map', number: 1, area: 'Sunken Marsh', detail: null, done: true },
      { key: 'TS_2', name: 'Potion', number: 2, area: 'Sunken Marsh', detail: null, done: false },
      { key: 'RA_1', name: 'Mask Rosette', number: 1, area: 'Harbor Ruins', detail: null, done: false } ] },
    { key: 'marks', title: 'Lantern Marks', shape: 'find', items: [{ key: 'mark-1', name: 'Lantern Mark 1', number: 1, area: 'Sunken Marsh', detail: null, done: true }] },
    { key: 'recipes', title: 'Recipes', shape: 'make', items: [{ key: 'recipe-0', name: 'Ether', number: null, area: null, detail: 'Wellspring Shard ×2', done: false }] },
    { key: 'photos', title: 'Photo tasks', shape: 'progress', items: [{ key: 'photo-0', name: 'A hot fire', number: null, area: null, detail: 'Photograph it. (Ember Hill)', done: false }] },
  ],
  totals: [], state: {},
};
async function setup(t, reply = () => 'Answer.') {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-checklists-'));
  const provider = demoProvider(), calls = [];
  const infer = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort, text: reply(request) }; };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const profile = app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Checklist run', region: 'Sunken Marsh', identity });
  const path = join(directory, 'Latest Save.json');
  await writeFile(path, JSON.stringify(exportFile));
  const ask = async message => {
    const offered = await api('player.turn', { campaign, message, useModel: true });
    return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  };
  return { app, api, ask, calls, campaign, path, profile, directory };
}

test('a tracker export becomes generic lists with per-area counts and the save\'s progress', async t => {
  const { api, campaign, path } = await setup(t);
  const empty = await api('checklist.summary', { campaign });
  assert.deepEqual(empty.lists, []);
  const { lists, source } = await api('checklist.import', { campaign, path });
  assert.equal(source.reader, 'shared-layout');
  assert.deepEqual(lists.map(list => [list.title, list.shape, list.done, list.total]),
    [['Treasures', 'find', 1, 3], ['Lantern Marks', 'find', 1, 1], ['Recipes', 'make', 0, 1], ['Photo tasks', 'progress', 0, 1]]);
  assert.deepEqual(lists[0].areas, [{ area: 'Sunken Marsh', total: 2, done: 1 }, { area: 'Harbor Ruins', total: 1, done: 0 }]);
  const { items } = await api('checklist.items', { campaign, list: lists[3].id });
  assert.equal(items[0].name, 'A hot fire');
  assert.equal(items[0].detail, 'Photograph it. (Ember Hill)');
});

test('player ticks survive a re-import until the save confirms them', async t => {
  const { api, campaign, path } = await setup(t);
  const { lists } = await api('checklist.import', { campaign, path });
  const treasures = lists[0].id;
  await api('checklist.mark', { campaign, list: treasures, key: 'TS_2', done: true });
  let again = await api('checklist.import', { campaign, path });
  assert.equal(again.lists[0].done, 2);
  const ticked = (await api('checklist.items', { campaign, list: treasures, area: 'Sunken Marsh' })).items.find(item => item.key === 'TS_2');
  assert.equal(ticked.markedBy, 'player');
  exportFile.lists[0].items[1].done = true;
  await writeFile(path, JSON.stringify(exportFile));
  again = await api('checklist.import', { campaign });
  exportFile.lists[0].items[1].done = false;
  const confirmed = (await api('checklist.items', { campaign, list: treasures, area: 'Sunken Marsh' })).items.find(item => item.key === 'TS_2');
  assert.equal(confirmed.markedBy, 'save');
  assert.equal(again.lists[0].done, 2);
});

test('only the owner can read a file on this computer, and lists from another game are refused', async t => {
  const { app, api, campaign, path, profile } = await setup(t);
  app.db.register(guest.name, guest.passphrase, profile.id);
  const other = await demoClient(app, guest);
  const { id: theirs } = await other('guide.create', { name: 'Guest run', region: 'Sunken Marsh', identity });
  assert.equal((await other('checklist.import', { campaign: theirs, path }, 403)).error.code, 'admin_required');
  assert.equal((await other('checklist.summary', { campaign: theirs })).canImport, false);
  await api('checklist.import', { campaign, path });
  assert.equal((await api('checklist.items', { campaign, list: 'another-game:treasures' }, 404)).error.code, 'checklist_missing');
  assert.equal((await api('checklist.import', { campaign, path: path + '.missing' }, 422)).error.code, 'checklist_unreadable');
});

test('an unrecognised export is refused instead of guessed at', async t => {
  const { api, campaign, directory } = await setup(t);
  const strange = join(directory, 'other.json');
  await writeFile(strange, JSON.stringify({ hello: 'world' }));
  assert.equal((await api('checklist.import', { campaign, path: strange }, 422)).error.code, 'checklist_reader');
});

test('the companion gets every list\'s totals, plus the items for the current area or an area the player names', async t => {
  const { api, ask, calls, campaign, path } = await setup(t);
  await ask('how many chests here');
  assert.doesNotMatch(calls[0].input.at(-2).content, /checkedLists/u);
  await api('checklist.import', { campaign, path });
  await ask('how many chests here');
  const state = JSON.parse(calls[1].input.at(-2).content.split('\n\nAdventure journal')[0].replace(/^[^\n]*\n/u, ''));
  const treasures = state.checkedLists.find(list => list.list === 'Treasures');
  assert.equal(treasures.total, 3);
  assert.deepEqual(treasures.byArea, ['Sunken Marsh 1/2', 'Harbor Ruins 0/1']);
  assert.deepEqual(treasures.items.map(item => item.name), ['Old Map', 'Potion']);
  await ask('wat about harbor ruins tho');
  const named = JSON.parse(calls[2].input.at(-2).content.split('\n\nAdventure journal')[0].replace(/^[^\n]*\n/u, ''));
  assert.ok(named.checkedLists.find(list => list.list === 'Treasures').items.some(item => item.name === 'Mask Rosette'));
  assert.equal(calls.length, 3);
});

test('the companion is told the lists are a starting point to cross-check, not the only source of truth', () => {
  const rule = companionInstructions.split('\n').find(line => line.includes('Checked lists'));
  assert.match(rule, /not the final word/u);
  assert.match(rule, /disagrees with a list/u);
  assert.match(rule, /keep researching/u);
  assert.doesNotMatch(rule, /as fact/u);
  assert.doesNotMatch(rule, /save searching/u);
  assert.match(rule, /as you would without them/u);
  assert.match(companionInstructions, /Accuracy comes before speed/u);
});

test('the companion is told to cite the page it used, check "none" claims and own a change from an earlier answer', () => {
  const lines = companionInstructions.split('\n');
  const cite = lines.find(line => line.startsWith('- Cite sources'));
  assert.match(cite, /the page that states it/u);
  assert.match(cite, /not a neighbouring page/u);
  const negative = lines.find(line => line.includes('does not exist'));
  assert.ok(negative, 'a rule covers claims that something does not exist or cannot be missed');
  assert.match(negative, /check it like any other fact or leave it out/u);
  const changed = lines.find(line => line.includes('earlier in this conversation'));
  assert.ok(changed, 'a rule covers answers that differ from an earlier one');
  assert.match(changed, /say so/u);
});

test('context selection only adds data and is empty for a game without lists', async t => {
  const { app } = await setup(t);
  assert.equal(checklistContext(app.db, 'no-such-game', 'no-campaign', { currentArea: 'Anywhere' }), null);
  storeChecklists(app.db, { game: 'g1', lists: [{ key: 'k', title: 'Medals', shape: 'count', items: [{ key: 'a', name: 'Gold', area: 'Ice Glide' }] }] });
  const [medals] = checklistContext(app.db, 'g1', null, { currentArea: 'Somewhere else', message: 'hi' });
  assert.equal(medals.total, 1);
  assert.equal(medals.items, undefined);
  storeChecklists(app.db, { game: 'g2', lists: [{ key: 'k', title: 'Shards', shape: 'find', items: [
    { key: 'a', name: 'Red shard', area: 'Upper Harbor Ruins' }, { key: 'b', name: 'Blue shard', area: 'Lower Harbor Docks' }] }] });
  const pick = message => checklistContext(app.db, 'g2', null, { currentArea: 'Elsewhere', message })[0].items?.map(item => item.name);
  assert.deepEqual(pick('any shards left in the ruins?'), ['Red shard']);
  assert.equal(pick('what about the harbor'), undefined);
});

test('a tracker reading replaces all of the game\'s lists, so a rebuilt tracker leaves no old lists behind', async t => {
  const { app } = await setup(t);
  const lists = (...keys) => keys.map(key => ({ key, title: 'List ' + key, shape: 'find', items: [{ key: 'x', name: 'Item ' + key, done: false }] }));
  const titles = game => app.db.all('SELECT title FROM guide_checklists WHERE game=? ORDER BY position', game).map(row => row.title);
  storeChecklists(app.db, { game: 'g3', lists: lists('relics:found', 'combat:foes'), origin: 'game-guide-tracker/1' });
  storeChecklists(app.db, { game: 'g3', lists: lists('relics:found', 'battles:foes', 'places:seen'), origin: 'game-guide-tracker/1' });
  assert.deepEqual(titles('g3'), ['List relics:found', 'List battles:foes', 'List places:seen']);
  assert.equal(app.db.get('SELECT count(*) AS n FROM guide_checklist_items WHERE list=?', 'g3:combat:foes').n, 0, 'its items go too');
  storeChecklists(app.db, { game: 'g4', lists: lists('own'), origin: 'game-guide-tracker/1' });
  assert.deepEqual(titles('g3'), ['List relics:found', 'List battles:foes', 'List places:seen']);
});

test('the recent-conversation window keeps its start for several turns so the cached prefix survives', async t => {
  const { app, campaign } = await setup(t);
  const starts = [];
  for (let n = 1; n <= 40; n++) {
    app.db.history(campaign, n % 2 ? 'player' : 'companion', 'phase4c.turn', 'message ' + n);
    const window = recentConversation(app.db, campaign);
    assert.ok(window.length === n || (window.length >= 16 && window.length < 24), 'window ' + window.length + ' at ' + n);
    starts.push(window[0].content);
  }
  const changes = starts.filter((start, index) => index && start !== starts[index - 1]).length;
  assert.ok(changes <= 3, 'the window start moved ' + changes + ' times in 40 messages');
});
