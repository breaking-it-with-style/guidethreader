import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMyPc } from '../app/my-pc.mjs';

const READER = `function read(files, tools) { return { layout: 'game-guide-tracker/1', game: { title: 'Harbor Tales' }, lists: [{ key: 'crates', title: 'Crates', shape: 'find', items: [{ key: 'a', name: 'Brass Key', area: 'Quay', done: Object.values(files)[0][0] === 1 }] }] }; }`;

test('on somebody\'s own PC: a profile, a game, a tracker somebody handed over and a page by their own Claude, with no Cloudflare', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-my-pc-')), saves = join(directory, 'saves'), shared = join(directory, 'handed over'), home = join(shared, 'harbor-tales'), asked = [];
  await mkdir(saves); await mkdir(home, { recursive: true });
  await writeFile(join(saves, 'one.sav'), Buffer.from([1]));
  await writeFile(join(home, 'reader.js'), READER);
  await writeFile(join(home, 'tracker.json'), JSON.stringify({ title: 'Harbor Tales', save: { folder: '%HARBOR_SAVES%', files: ['*.sav'] } }));
  process.env.HARBOR_SAVES = saves;
  const claude = { prepare: async () => {}, forget: async () => {}, run: async turn => { asked.push(turn);
    return { result: { result: '## 1.1 — The Quay\n\n1. **Get off the boat.**\n   - [ ] Off the boat.\n<<<WALKTHROUGH: Harbor>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED', is_error: false, usage: {} }, fetched: [] }; } };
  const app = await startMyPc({ directory, shared, port: 0, claude });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + app.port, token = (await (await fetch(origin + '/companion')).text()).match(/name="guide-token" content="([^"]+)"/u)[1];
  assert.match(await (await fetch(origin + '/companion')).text(), /data-no-tracker-builder/u, 'nobody is offered a tracker builder that can\'t run');
  assert.match(await (await fetch(origin + '/companion')).text(), /new computer, new account/u);
  let cookie = '';
  const api = async (op, fields = {}) => {
    const response = await fetch(origin + '/api', { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', 'x-guide-token': token }, body: JSON.stringify({ op, ...fields }) });
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    let body = await response.json();
    const status = body?.heldStatus ?? response.status; if (body && 'heldStatus' in Object(body)) body = body.body;
    if (status !== 200) throw Error(op + ' ' + status + ' ' + JSON.stringify(body));
    return body;
  };
  const who = { name: 'Somebody', passphrase: 'a passphrase for this test' };
  await api('profile.create', who);
  await api('login', who);
  const { id: campaign } = await api('guide.create', { name: 'My run', region: 'Quay', identity: { title: 'Harbor Tales', release: 'Base game', platform: 'PC', edition: 'Standard', patch: '1.0', difficulty: 'Normal', dlc: [], mods: [] } });
  await assert.rejects(api('player.turn', { campaign, message: 'Start the guide', useModel: true }), /there is no AI on/u);
  assert.equal(asked.length, 0);
  assert.equal((await api('guide.claude', { enabled: true })).enabled, true);
  const answer = await api('player.turn', { campaign, message: 'Start the guide', useModel: true });
  assert.equal(asked.length, 1);
  assert.match(JSON.stringify(answer), /Get off the boat/u);
  assert.match(app.db.all('SELECT title FROM guide_sections WHERE campaign=?', campaign).map(row => row.title).join(), /The Quay/u);
  let lists;
  for (let tries = 0; tries < 150 && !lists?.some?.(row => row.title === 'Crates'); tries++) { await new Promise(done => setTimeout(done, 100)); const summary = await api('checklist.summary', { campaign }); lists = summary.lists ?? summary.checklists ?? []; if (tries === 149) console.log(JSON.stringify(summary).slice(0, 600)); }
  assert.ok(lists.some(row => row.title === 'Crates'), 'the tracker\'s list is there');

  await assert.rejects(api('profile.create', { ...who, name: 'somebody' }), /already used/u);
  const second = { name: 'Somebody Else', passphrase: 'another one for this test' };
  await api('profile.create', second);
  await api('login', second);
  assert.equal((await api('library')).campaigns?.length ?? 0, 0, 'a new account starts empty');
  await assert.rejects(api('checklist.summary', { campaign }), 'and can\'t open somebody else\'s guide');
  assert.equal((await api('guide.claude', { enabled: true })).enabled, true, 'this PC\'s Claude works for every account on it');
  const own = await api('guide.create', { name: 'Their run', region: 'Quay', identity: { title: 'Harbor Tales', release: 'Base game', platform: 'PC', edition: 'Standard', patch: '1.0', difficulty: 'Hard', dlc: [], mods: [] } });
  const theirs = await api('checklist.summary', { campaign: own.id });
  assert.ok((theirs.lists ?? []).some(row => row.title === 'Crates'), 'the tracker works for them too');
});

test('with the ChatGPT sign-in there but nobody signed in, Claude still writes, and without Claude the app asks to connect', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-my-pc-')), asked = [];
  const provider = { kind: 'mock', session: async () => ({ status: 'disconnected' }), signin: async () => {}, disconnect: async () => {}, models: async () => [], infer: async () => { throw Error('never'); }, forProfile: () => provider };
  const claude = { prepare: async () => {}, forget: async () => {}, run: async turn => { asked.push(turn);
    return { result: { result: '## 1.1 — The Quay\n\n1. **Get off the boat.**\n   - [ ] Off the boat.\n<<<WALKTHROUGH: Harbor>>>\n<<<CONTINUE>>>\n<<<JOURNAL>>>\nUNCHANGED', is_error: false, usage: {} }, fetched: [] }; } };
  const app = await startMyPc({ directory, shared: directory, port: 0, claude, provider, chatGpt: true });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + app.port, token = (await (await fetch(origin + '/companion')).text()).match(/name="guide-token" content="([^"]+)"/u)[1];
  let cookie = '';
  const api = async (op, fields = {}) => {
    const response = await fetch(origin + '/api', { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', 'x-guide-token': token }, body: JSON.stringify({ op, ...fields }) });
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const body = await response.json();
    return body && 'heldStatus' in Object(body) ? body.body : body;
  };
  const who = { name: 'Somebody', passphrase: 'a passphrase for this test' };
  await api('profile.create', who); await api('login', who);
  const { id: campaign } = await api('guide.create', { name: 'My run', region: 'Quay', identity: { title: 'Harbor Tales', release: 'Base game', platform: 'PC', edition: 'Standard', patch: '1.0', difficulty: 'Normal', dlc: [], mods: [] } });
  const question = await api('player.turn', { campaign, message: 'Start the guide', useModel: true });
  assert.equal(question.approval?.connect, true, 'it offers to connect ChatGPT');
  await api('player.cancelApproval', { id: question.approval.id });
  assert.equal((await api('guide.claude', { enabled: true })).enabled, true);
  assert.match(JSON.stringify(await api('player.turn', { campaign, message: 'Start the guide', useModel: true })), /Get off the boat/u);
  assert.equal(asked.length, 1);
});
