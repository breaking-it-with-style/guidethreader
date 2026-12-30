import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPreview, trackerIdentity, demoClient } from '../app/demo.mjs';
import { runReader } from '../app/tracker-runner.mjs';
import { madeUpSave, playOn, SAVE_NAME, steps } from '../trackers/spyro/made-up-save.mjs';

const read = async step => {
  const answer = await runReader({ source: await readFile(new URL('../trackers/spyro/reader.js', import.meta.url), 'utf8'), files: [{ name: SAVE_NAME, bytes: madeUpSave(step) }] });
  assert.ok(answer.ok, answer.error);
  return answer.data;
};
const done = (data, key) => data.lists.find(list => list.key === key).items.filter(item => item.done).length;

test('the example tracker reads the made-up save, from its start to the finished game', async () => {
  const [start, end] = await Promise.all([read(0), read(steps)]);
  assert.ok(done(start, 's1-gems') > 40 && done(start, 's1-gems') < done(end, 's1-gems'));
  assert.equal(end.state.games['Spyro the Dragon'].treasure, '14000/14000');
  assert.equal(end.state.gems_without_a_spot, undefined);
  assert.equal(done(end, 's1-dragons'), 80);
});

test('the demo shows the tracker, and its lists follow when the made-up player plays on', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-spyro-'));
  const app = await openPreview({ port: 0, directory, includeTracker: true });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const api = await demoClient(app), { id: campaign } = app.db.get('SELECT id FROM campaigns WHERE name=?', trackerIdentity.title);
  const gems = async () => (await api('checklist.summary', { campaign })).lists.find(list => list.title === 'Gems (Spyro 1)')?.done;
  const settled = async wanted => { for (let n = 0; n < 60; n++) { const value = await gems(); if (wanted(value)) return value; await new Promise(resolve => setTimeout(resolve, 500)); } assert.fail('the lists did not follow'); };
  const first = await settled(value => value > 0);
  await playOn(join(directory, 'made-up saves'), { forward: true });
  assert.ok(await settled(value => value > first) > first);
});
