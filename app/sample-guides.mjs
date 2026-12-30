// Puts the two sample guides into the demo.
import { readFile } from 'node:fs/promises';
import { saveSection } from './workspace.mjs';

// Two real pages this build wrote one after the other, shown by the code that wrote them.
export const versions = { pages: { name: 'Whole pages (Kingdom Hearts III)', title: 'Kingdom Hearts III', region: 'The Caribbean', file: 'Kingdom Hearts III.json' } };

export async function addVersions(app, api, { identity }) {
  const version = versions.pages, { pages } = JSON.parse(await readFile(new URL('../samples/' + version.file, import.meta.url), 'utf8'));
  const { id } = await api('guide.create', { identity: { ...identity, title: version.title }, name: version.name, region: version.region });
  await api('campaign.change', { campaign: id, mode: 'interactive' });
  for (const page of pages) saveSection(app.db, id, 'Continue the adventure', { routeDocument: { ...page, chapter: version.region } });
}
