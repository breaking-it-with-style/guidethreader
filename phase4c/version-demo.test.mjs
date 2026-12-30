import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoClient, openPreview } from './preview.mjs';
import { versions } from './version-demo.mjs';

test('all three versions open, and the book brings its next page without any AI', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-versions-'));
  const app = await openPreview({ port: 0, directory, includeTracker: true, includeVersions: true });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const api = await demoClient(app), idOf = version => app.db.get('SELECT id FROM campaigns WHERE name=?', version.name).id;
  const look = campaign => api('guide.prepareNext', { campaign, page: { boxes: 9, ticked: 0 } });
  const page = async (campaign, n) => { const { documents } = await look(campaign); return (await api('guide.document', { campaign, id: documents.at(n).id })).content.markdown; };

  const steps = idOf(versions.steps);
  assert.match(await page(steps, 0), /The Big Bridge/u);
  assert.ok(((await page(steps, 0)).match(/- \[ \]/gu) ?? []).length >= 17, 'a box on every step');

  const boxes = idOf(versions.boxes);
  assert.match(await page(boxes, 0), /Sheep Kebab/u);
  assert.equal((await look(boxes)).boxed, true);

  const book = idOf(versions.book), before = await look(book);
  assert.equal(before.documents.length, 1);
  await api('guide.pageBox', { campaign: book, page: before.turnTo.page, box: 'middle', done: true });
  let after = before;
  for (let tries = 0; tries < 200 && (!after.documents || after.documents.length < 2); tries++) { await new Promise(resolve => setTimeout(resolve, 100)); after = await look(book); }
  assert.equal(after.documents.length, 2);
  assert.match(await page(book, 1), /covering for the rookie/u);
});
