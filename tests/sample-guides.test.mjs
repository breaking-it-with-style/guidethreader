import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoClient, openPreview } from '../app/demo.mjs';
import { versions } from '../app/sample-guides.mjs';

test('the sample pages open whole, in the order they were written', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-versions-'));
  const app = await openPreview({ port: 0, directory, includeTracker: true, includeVersions: true });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const api = await demoClient(app), campaign = app.db.get('SELECT id FROM campaigns WHERE name=?', versions.pages.name).id;
  const sections = app.db.all('SELECT id FROM guide_sections WHERE campaign=? ORDER BY saved,rowid', campaign);
  assert.equal(sections.length, 2);
  const page = async n => (await api('guide.document', { campaign, id: sections[n].id })).content.markdown;
  assert.match(await page(0), /Beneath the Huddled Isles/u);
  assert.match(await page(1), /A Ship of Your Own/u);
  assert.ok(((await page(0)).match(/- \[ \]/gu) ?? []).length >= 15, 'a whole stretch of the game on one page');
});
