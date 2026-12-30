import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { demoClient, openPreview } from '../app/demo.mjs';
import { versions } from '../app/sample-guides.mjs';

test('the sample pages open, with a box on every step', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-versions-'));
  const app = await openPreview({ port: 0, directory, includeTracker: true, includeVersions: true });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const api = await demoClient(app), idOf = version => app.db.get('SELECT id FROM campaigns WHERE name=?', version.name).id;
  const look = campaign => api('guide.prepareNext', { campaign, page: { boxes: 9, ticked: 0 } });
  const page = async (campaign, n) => { const { documents } = await look(campaign); return (await api('guide.document', { campaign, id: documents.at(n).id })).content.markdown; };

  const steps = idOf(versions.steps);
  assert.match(await page(steps, 0), /The Big Bridge/u);
  assert.ok(((await page(steps, 0)).match(/- \[ \]/gu) ?? []).length >= 17, 'a box on every step');
});
