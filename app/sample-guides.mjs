// Puts the two sample guides into the demo.
import { readFile } from 'node:fs/promises';
import { storePlayerState } from './checklists.mjs';
import { LIVE_MARKER, pagesOf } from './step-list.mjs';
import { applyEdits, emptyList, numbered } from './steps.mjs';
import { liveKey, putLivePage } from './workspace.mjs';

// Real pages this build wrote, run by the code that wrote them.
export const versions = { steps: { name: 'Step list (Kingdom Hearts III)', title: 'Kingdom Hearts III', region: 'San Fransokyo', file: 'Kingdom Hearts III.json' } };

// What the pretend AI says when a guide asks for more: nothing to add.
export const nothingToAdd = LIVE_MARKER + '\n{"edits":[]}\n<<<JOURNAL>>>\nUNCHANGED';
export const asksForPages = input => String(input.instructions ?? '').includes(LIVE_MARKER);

export async function addVersions(app, api, { identity }) {
  const version = versions.steps, { steps } = JSON.parse(await readFile(new URL('../samples/' + version.file, import.meta.url), 'utf8'));
  const { id } = await api('guide.create', { identity: { ...identity, title: version.title }, name: version.name, region: version.region });
  await api('campaign.change', { campaign: id, mode: 'interactive' });
  const { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps }], { known: () => true, amount: () => null, before: () => 0, agreed: new Set(), whereIs: () => null }), ordered = numbered(list);
  for (const page of pagesOf(ordered)) putLivePage(app.db, id, { ...page, chapter: version.region, citations: [] });
  storePlayerState(app.db, id, { location: steps[1].place });
  app.db.set(liveKey(id), { list: ordered });
  await api('guide.prepareNext', { campaign: id, page: { boxes: 9, ticked: 0 } });
}
