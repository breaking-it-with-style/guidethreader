import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { companionInstructions } from '../app/conversation.mjs';
import { compareArea, readPacket } from '../app/checklist-research.mjs';

test('research keeps every supplied item and source and counts every disagreement', () => {
  const url = 'https://guides.example/complete?edition=' + 'version'.repeat(75);
  const sources = Array.from({ length: 13 }, (_, index) => ({
    title: 'Guide ' + index, url: index === 12 ? url : 'https://guides.example/' + index
  }));
  const items = Array.from({ length: 325 }, (_, index) => ({
    name: 'Relic ' + index, number: index, location: 'Location ' + index, sources: [0, 12]
  }));
  const packet = readPacket(JSON.stringify({ sources, categories: [{ category: 'Relics', items }] }), ['Relics']);
  assert.equal(packet.sources.at(-1).url, url);
  assert.equal(packet.categories[0].items.length, 325);
  assert.deepEqual(packet.categories[0].items.at(-1).sources, [0, 12]);
  const compare = compareArea({ title: 'Relics', area: 'Ridge Valley', data: items.slice(0, 285),
    found: packet.categories[0], sources: packet.sources });
  assert.equal(compare.guidesOnly.length, 40);
  assert.match(compare.summary[0], /40 items/u);
});

const owner = { name: 'Research owner', passphrase: 'fixture-passphrase-only' };
const identity = { title: 'Lanternfall', release: '2026', platform: 'PC', edition: 'Standard', patch: '1.0', difficulty: 'Normal', dlc: [], mods: [] };
const exportFile = {
  layout: 'game-guide-tracker/1', game: { title: 'Lanternfall' }, save: { slot: 'profile1' },
  lists: [{ key: 'treasures', title: 'Treasures', shape: 'find', items: [
    { key: 'RA_1', name: 'Mask Rosette', number: 1, area: 'Harbor Ruins', detail: null, done: false },
    { key: 'TS_1', name: 'Old Map', number: 1, area: 'Sunken Marsh', detail: null, done: true },
    { key: 'TS_2', name: 'Potion', number: 2, area: 'Sunken Marsh', detail: null, done: false } ] }],
  totals: [], state: {},
};
const research = request => request.jsonSchema?.name === 'checklist_research';
const until = async (api, campaign) => {
  for (let tries = 0; tries < 300; tries++) {
    const status = await api('checklist.research.status', { campaign });
    if (status.job?.state !== 'running') return status;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail('the research job did not finish');
};

async function setup(t, guides) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-research-'));
  const provider = demoProvider(), calls = [];
  const infer = async request => {
    calls.push(request);
    const text = research(request) ? guides(JSON.parse(request.input.at(-1).content), request) : 'Answer.';
    return { model: 'gpt-6.2-sol', effort: request.effort, text: typeof text === 'string' ? text : JSON.stringify(text) };
  };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const profile = app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id: campaign } = await api('guide.create', { name: 'Research run', region: 'Sunken Marsh', identity });
  const approve = async () => {
    const gate = app.queue.gate.forPlayer(profile.id);
    await gate.approve(await gate.approvalDetails(), new AbortController().signal);
  };
  const ask = async message => {
    const offered = await api('player.turn', { campaign, message, useModel: true });
    return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  };
  const path = join(directory, 'Latest Save.json');
  await writeFile(path, JSON.stringify(exportFile));
  return { app, api, approve, ask, calls, campaign, path };
}

const twoGuides = (categories, items, totals = categories.map(() => [-1, -1])) => ({
  sources: [{ title: 'Guide A', url: 'https://guides.example/a', statedTotals: categories.map((category, i) => ({ category, total: totals[i][0] })) },
    { title: 'Guide B', url: 'https://guides.example/b', statedTotals: categories.map((category, i) => ({ category, total: totals[i][1] })) }],
  categories: categories.map((category, i) => ({ category, items: items[i] })),
  notes: [],
});

test('checking a tracker list against guides flags disagreements without showing the model the list', async t => {
  const { api, approve, calls, campaign, path } = await setup(t, ({ categories }) => twoGuides(categories, [[
    { name: 'Mask Rosette', number: 1, location: 'Forest clearing', sources: [0, 1] },
    { name: 'Elixir', number: 2, location: 'Behind the waterfall', sources: [1] },
  ]], [[1, 2]]));
  await api('checklist.import', { campaign, path });
  await approve();
  const started = await api('checklist.research', { campaign, area: 'Harbor Ruins', categories: ['Treasures'] });
  assert.equal(started.job.state, 'running');
  const { job, checks } = await until(api, campaign);
  assert.equal(job.state, 'done');
  const request = calls.find(research);
  assert.ok(request.webSearch, 'the research call searches the web');
  assert.doesNotMatch(JSON.stringify(request.input), /Mask Rosette/u, 'the model researches without seeing the tracker list');
  const [check] = checks;
  assert.equal(check.list, 'Treasures');
  assert.equal(check.gameData, 1);
  assert.deepEqual(check.stated.map(row => row.total), [1, 2]);
  assert.deepEqual(check.guidesOnly.map(row => row.name), ['Elixir']);
  assert.deepEqual(check.dataOnly, []);
  assert.deepEqual(check.singleSource.map(row => row.name), ['Elixir']);
  assert.ok(check.summary.some(line => /different totals/u.test(line)));
  const { lists } = await api('checklist.summary', { campaign });
  assert.equal(lists.find(list => list.title === 'Treasures').total, 3);
});

test('the companion receives the guide check for the area the player asks about, in their own words', async t => {
  const { api, approve, ask, calls, campaign, path } = await setup(t, ({ categories }) => twoGuides(categories, [[
    { name: 'Mask Rosette', number: 1, location: 'Forest clearing', sources: [0, 1] },
    { name: 'Elixir', number: 2, location: 'Behind the waterfall', sources: [1] },
  ]], [[2, 2]]));
  await api('checklist.import', { campaign, path });
  await approve();
  await api('checklist.research', { campaign, area: 'Harbor Ruins', categories: ['Treasures'] });
  await until(api, campaign);
  await ask('did i miss any chests in the ruins or nah');
  const turn = calls.filter(request => !research(request)).at(-1);
  const state = JSON.parse(turn.input.at(-2).content.split('\n\nAdventure journal')[0].replace(/^[^\n]*\n/u, ''));
  const treasures = state.checkedLists.find(list => list.list === 'Treasures');
  assert.ok(treasures.guideCheck.some(line => /Harbor Ruins/u.test(line) && /Elixir/u.test(line)));
  assert.match(companionInstructions.split('\n').find(line => line.includes('guide check')), /leads/u);
});

test('a game without a tracker gets research lists per area, and a second area keeps the first', async t => {
  let round = 0;
  const { api, approve, campaign } = await setup(t, ({ area, categories }) => {
    round++;
    return twoGuides(categories, [area === 'Ice Glide'
      ? [{ name: 'Gold medal', number: -1, location: 'Finish under 50 seconds', sources: [0, 1] },
        { name: round > 2 ? 'Silver medal (updated)' : 'Silver medal', number: -1, location: 'Finish under 70 seconds', sources: [0] }]
      : [{ name: 'Gold medal', number: -1, location: 'Beat the boss without healing', sources: [0, 1] }]]);
  });
  await approve();
  await api('checklist.research', { campaign, area: 'Ice Glide', categories: ['medals'] });
  await until(api, campaign);
  let { lists } = await api('checklist.summary', { campaign });
  assert.equal(lists.length, 1);
  assert.equal(lists[0].source, 'research');
  assert.equal(lists[0].total, 2);
  const silver = (await api('checklist.items', { campaign, list: lists[0].id, area: 'Ice Glide' })).items.find(item => /Silver/u.test(item.name));
  assert.match(silver.detail, /Finish under 70 seconds/u);
  assert.match(silver.detail, /1 guide/u);
  await api('checklist.mark', { campaign, list: lists[0].id, key: silver.key, done: true });
  await api('checklist.research', { campaign, area: 'Ice Cave', categories: ['medals'] });
  await until(api, campaign);
  ({ lists } = await api('checklist.summary', { campaign }));
  assert.deepEqual(lists[0].areas.map(entry => [entry.area, entry.total]), [['Ice Glide', 2], ['Ice Cave', 1]]);
  await api('checklist.research', { campaign, area: 'Ice Glide', categories: ['medals'] });
  await until(api, campaign);
  const again = (await api('checklist.items', { campaign, list: lists[0].id })).items;
  assert.deepEqual(again.map(item => item.name).sort(), ['Gold medal', 'Gold medal', 'Silver medal (updated)']);
});

test('names that cannot be matched one by one are compared by count only, instead of flagging everything', async t => {
  const { api, approve, campaign, path } = await setup(t, ({ categories }) => twoGuides(categories, [[
    { name: 'Chest by the bookshelf', number: -1, location: 'Marsh tower 1F', sources: [0, 1] },
    { name: 'Chest under the escalator', number: -1, location: 'Marsh tower 2F', sources: [0, 1] },
    { name: 'Chest in the vent', number: -1, location: 'Marsh tower 2F', sources: [0] },
  ]], [[3, 3]]));
  await api('checklist.import', { campaign, path });
  await approve();
  await api('checklist.research', { campaign, area: 'Sunken Marsh', categories: ['Treasures'] });
  const { checks: [check] } = await until(api, campaign);
  assert.equal(check.matched, false);
  assert.deepEqual(check.guidesOnly, []);
  assert.deepEqual(check.dataOnly, []);
  assert.ok(check.summary.some(line => /counts/u.test(line) && /2/u.test(line) && /3/u.test(line)));
});

test('research needs a ready plan, checks its input, and a bad reply stores nothing', async t => {
  const { api, approve, calls, campaign } = await setup(t, () => 'not json');
  assert.equal((await api('checklist.research', { campaign, area: 'Ice Glide', categories: ['medals'] }, 409)).error.code, 'approval_required');
  assert.equal(calls.length, 0);
  await approve();
  assert.equal((await api('checklist.research', { campaign, area: '', categories: ['medals'] }, 400)).error.code, 'checklist_research');
  assert.equal((await api('checklist.research', { campaign, area: 'Ice Glide', categories: Array(9).fill('x') }, 400)).error.code, 'checklist_research');
  await api('checklist.research', { campaign, area: 'Ice Glide', categories: ['medals'] });
  const { job } = await until(api, campaign);
  assert.equal(job.state, 'failed');
  assert.deepEqual((await api('checklist.summary', { campaign })).lists, []);
});
