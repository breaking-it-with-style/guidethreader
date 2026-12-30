// What the page can ask of the checklists.
import { demand } from '../base/contracts.mjs';
import { checklistItems, checklistSummary, importTrackerExport, LAST_PATH, liveProblem, markItem, playerSections, refreshTrackerExport, trackerTotals } from './checklists.mjs';
import { savedChecks, untrackedFor } from './checklist-research.mjs';
import { currentArea } from './where-the-player-is.mjs';

export const CHECKLIST_OPERATIONS = ['checklist.summary', 'checklist.items', 'checklist.mark', 'checklist.import',
  'checklist.research', 'checklist.research.status'];
const sourceKey = campaign => 'guide.checklist.source.' + campaign;
const plainText = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= limit;

export async function checklistOperation(db, actor, input, { research, gate } = {}) {
  demand(CHECKLIST_OPERATIONS.includes(input.op), 'unknown_operation', 'Unknown checklist operation.', 404);
  const adventure = db.campaign(actor.id, input.campaign);
  const game = adventure.game;
  const ownList = list => typeof list === 'string' && list.startsWith(game + ':');
  if (input.op === 'checklist.research.status') {
    demand(research, 'checklist_research_unavailable', 'Checking against guides is not available here.', 404);
    const job = research.status(adventure.id);
    return { job, checks: job ? savedChecks(db, game, job.area) : [], untracked: job ? untrackedFor(db, game, job.area) : [] };
  }
  if (input.op === 'checklist.research') {
    demand(research && gate, 'checklist_research_unavailable', 'Checking against guides is not available here.', 404);
    demand(plainText(input.area, 120), 'checklist_research', 'Name the area to check, such as a world or region.');
    const area = input.area.trim();
    let categories = Array.isArray(input.categories) ? input.categories : [];
    demand(categories.length <= 8 && categories.every(value => plainText(value, 80)), 'checklist_research',
      'Give up to 8 categories, such as treasures or medals.');
    categories = [...new Set(categories.map(value => value.trim()))];
    if (!categories.length) categories = checklistSummary(db, game, adventure.id)
      .filter(list => list.areas.some(entry => entry.area === area)).map(list => list.title).slice(0, 8);
    demand(categories.length, 'checklist_research', 'Name what to look for in this area, such as treasures or medals.');
    await gate.forPlayer(actor.id).verify(actor.id);
    return { job: research.start(actor.id, adventure, { area, categories }) };
  }
  if (input.op === 'checklist.summary') {
    await refreshTrackerExport(db, { game, campaign: adventure.id, profile: actor.id });
    const source = db.setting(sourceKey(adventure.id));
    return { here: currentArea(db, adventure.id, adventure.region), lists: checklistSummary(db, game, adventure.id), totals: trackerTotals(db, adventure.id),
      source: source ? { reader: source.reader, imported: source.imported, capturedAt: source.capturedAt ?? null,
        ...(source.live && Date.now() - source.live.observedAt < 3 * 60_000 ? { live: { observedAt: source.live.observedAt } } : {}),
        ...(liveProblem(db, source) ? { problem: liveProblem(db, source).reason } : {}),
        ...(actor.admin ? { path: source.path } : {}) } : null, canImport: Boolean(actor.admin),
      ...(input.state === true ? { state: playerSections(db, adventure.id) } : {}) };
  }
  if (input.op === 'checklist.items') {
    demand(ownList(input.list), 'checklist_missing', 'Choose one of this game\'s lists.', 404);
    const area = typeof input.area === 'string' ? input.area : undefined;
    return { items: checklistItems(db, input.list, adventure.id, area),
      checks: savedChecks(db, game, area).filter(check => check.listId === input.list) };
  }
  if (input.op === 'checklist.mark') {
    demand(ownList(input.list) && typeof input.key === 'string' && typeof input.done === 'boolean', 'checklist_missing',
      'Choose an item to mark.', 404);
    demand(markItem(db, adventure.id, input.list, input.key, input.done), 'checklist_missing', 'That item is not on this list.', 404);
    return { ok: true };
  }
  demand(actor.admin, 'admin_required', 'Only the owner can import a tracker export on this computer.', 403);
  const saved = db.setting(sourceKey(adventure.id));
  const path = typeof input.path === 'string' && input.path.trim() ? input.path.trim().replace(/^"|"$/gu, '') : saved?.path ?? db.setting(LAST_PATH);
  demand(typeof path === 'string' && path.length <= 400, 'checklist_path', 'Enter the full path to the tracker export file.');
  let result;
  try { result = await importTrackerExport(db, { game, campaign: adventure.id, path }); }
  catch (error) {
    const known = String(error.code ?? '').startsWith('checklist_');
    demand(false, known ? error.code : 'checklist_unreadable', known ? error.message : 'That file could not be read. Check the path.', 422);
  }
  return { ...result, totals: trackerTotals(db, adventure.id), canImport: true };
}
