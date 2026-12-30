import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMyPc } from '../app/my-pc.mjs';
import { folderOf, prepare } from '../tools/start-write-ahead.mjs';

const step = (name, place) => ({ text: `**${name}**\n- Left, behind the sacks.`, place, gets: [] });
const BOOK = { game: 'Harbor Tales', pages: [{ id: '1-1', title: '1 — The quay', area: 'Harbor', intro: 'In at 3, out at 4.', steps: [step('Off the boat', 'Quay'), step('Along the wall', 'Quay'), step('Over the bridge', 'Bridge'), step('Past the inn', 'Inn')], next: '1-2' },
  { id: '1-2', title: '2 — The mill', area: 'Harbor', intro: 'Up the hill.', steps: [step('Into the mill', 'Mill'), step('Up the ladder', 'Mill')] }] };

test('a guide somebody wrote ahead is read from the first page to the last with no AI on this PC', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-shared-guide-')), shelf = join(directory, 'tracker-programs', 'harbor-tales'), shared = join(directory, 'none');
  await mkdir(shelf, { recursive: true }); await mkdir(shared);
  await writeFile(join(shelf, 'book.json'), JSON.stringify(BOOK));
  const app = await startMyPc({ directory, shared, port: 0 });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const origin = 'http://127.0.0.1:' + app.port, token = (await (await fetch(origin + '/companion')).text()).match(/name="guide-token" content="([^"]+)"/u)[1];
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
  await api('profile.create', who); await api('login', who);
  const { id: campaign } = await api('guide.create', { name: 'My run', region: 'Start of the game', identity: { title: 'Harbor Tales', release: 'Base game', platform: 'PC', edition: 'Standard', patch: '1.0', difficulty: 'Normal', dlc: [], mods: [] } });
  await api('campaign.change', { campaign, mode: 'interactive' });
  await api('player.turn', { campaign, message: 'Start the guide', useModel: true });
  const look = () => api('guide.prepareNext', { campaign, page: { boxes: 9, ticked: 0 } });
  const until = async pages => { for (let tries = 0; tries < 300; tries++) { const { documents } = await look(); if (documents?.length >= pages) return documents; await new Promise(done => setTimeout(done, 100)); } throw Error('no page ' + pages); };
  const text = async id => (await api('guide.document', { campaign, id })).content.markdown;
  const [first] = await until(1);
  assert.match(await text(first.id), /Off the boat/u);
  await api('guide.pageBox', { campaign, page: first.id, box: 'middle', done: true });
  assert.match(await text((await until(2))[1].id), /Into the mill/u);
});

test('a guide written ahead goes in the folder of the game\'s tracker, or in one with the game\'s name', async t => {
  const data = await mkdtemp(join(tmpdir(), 'ggc-ahead-')); t.after(() => rm(data, { recursive: true, force: true }));
  assert.equal(await folderOf(data, 'Harbor Tales: The Café'), 'harbor-tales-the-cafe');
  await mkdir(join(data, 'trackers', 'harbor'), { recursive: true });
  await writeFile(join(data, 'trackers', 'harbor', 'tracker.json'), JSON.stringify({ title: 'Harbor Tales' }));
  const { work, home } = await prepare(data, 'Harbor Tales');
  assert.deepEqual([work, home], [join(data, 'written-ahead', 'harbor'), join(data, 'tracker-programs', 'harbor')]);
  assert.equal(await readFile(join(work, 'title.txt'), 'utf8'), 'Harbor Tales\n');
});
