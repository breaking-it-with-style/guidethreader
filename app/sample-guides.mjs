// Puts the two sample guides into the demo.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOOK, BOOK_FILE } from './written-ahead.mjs';
import { storePlayerState } from './checklists.mjs';
import { LIVE_MARKER, pagesOf } from './step-list.mjs';
import { applyEdits, emptyList, numbered } from './steps.mjs';
import { withMiddles } from './page-boxes.mjs';
import { liveKey, putLivePage } from './workspace.mjs';

// Real pages of this build, run by the code that ran them: one written ahead, and one written while playing.
export const versions = {
  boxes: { name: 'Written as you play (Spyro)', title: 'Spyro Reignited Trilogy', region: 'Stone Hill', file: 'Spyro.json' },
  book: { name: 'Written ahead (Crisis Core Reunion)', title: 'Crisis Core Reunion', region: 'Chapter 3', file: 'Crisis Core Reunion.json' },
};

// What the pretend AI says when a guide asks for more: nothing to add.
export const nothingToAdd = LIVE_MARKER + '\n{"edits":[]}\n<<<JOURNAL>>>\nUNCHANGED';
export const asksForPages = input => String(input.instructions ?? '').includes(LIVE_MARKER);

const load = async file => JSON.parse(await readFile(new URL('../samples/' + file, import.meta.url), 'utf8'));
const listOf = steps => numbered(applyEdits(emptyList(), [{ op: 'add', after: null, steps }], { known: () => true, amount: () => null, before: () => 0, agreed: new Set(), whereIs: () => null }).list);

export async function addVersions(app, api, { directory, identity, trackedIdentity }) {
  const add = async (version, steps, { live = {}, place }) => {
    const { id } = await api('guide.create', { identity: version === versions.boxes ? trackedIdentity : { ...identity, title: version.title }, name: version.name, region: version.region });
    await api('campaign.change', { campaign: id, mode: 'interactive' });
    const list = listOf(steps);
    for (const page of pagesOf(list)) putLivePage(app.db, id, { ...page, chapter: version.region, citations: [] });
    if (version !== versions.boxes) storePlayerState(app.db, id, { location: place });
    app.db.set(liveKey(id), { ...live, list: live.boxed ? withMiddles(list) : list });
    await api('guide.prepareNext', { campaign: id, page: { boxes: 9, ticked: 0 } });
    return id;
  };
  const [boxes, book] = await Promise.all(Object.values(versions).map(row => load(row.file)));
  const shelf = join(directory, 'tracker-programs', 'crisis-core-reunion');
  await mkdir(shelf, { recursive: true });
  await writeFile(join(shelf, BOOK_FILE), JSON.stringify(book));
  const [first] = book.pages, { profile } = app.db.get('SELECT profile FROM campaigns LIMIT 1');
  app.db.set(BOOK + profile, true);
  await add(versions.boxes, boxes.steps, { live: { boxed: true } });
  await add(versions.book, first.steps.map((step, n) => n ? step : { ...step, page: { title: first.title, area: first.area, intro: first.intro, book: first.id } }), { live: { boxed: true }, place: first.steps[0].place });
}
