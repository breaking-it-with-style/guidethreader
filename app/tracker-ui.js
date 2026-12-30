// In the browser: the tracker page.
import { api, by, line, run, selected } from '/companion.js';
import { pickFolder } from '/guide-folders.js';

const WORKING = ['locating', 'researching', 'writing', 'testing', 'repairing', 'verifying'];
const MAX_ROWS = 10_000, MAX_COLUMNS = 60;
let shown = null, timer = null, ticket = 0, drawn = null, drawnAt = 0;

export const label = key => {
  const words = String(key).replace(/([a-z])([A-Z])/gu, (match, before, after) => before + ' ' + after.toLowerCase()).replace(/[_-]+/gu, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : '';
};
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const plain = value => value === null || ['string', 'number', 'boolean'].includes(typeof value);
const text = value => value === true ? '✓' : value === false ? '—' : value === null || value === undefined ? '' :
  typeof value === 'number' ? value.toLocaleString() : String(value);
const brief = value => plain(value) ? text(value)
  : Array.isArray(value) ? (value.every(plain) ? value.map(text).join(', ') : value.length + ' entries')
  : Object.entries(value).every(([, item]) => plain(item)) ? Object.entries(value).map(([key, item]) => label(key) + ' ' + text(item)).join(', ')
  : Object.keys(value).length + ' entries';

function table(parent, rows) {
  const columns = [];
  for (const row of rows) for (const key of Object.keys(row)) if (!columns.includes(key) && columns.length < MAX_COLUMNS) columns.push(key);
  const grid = line(parent, '', 'table'), head = line(line(grid, '', 'thead'), '', 'tr'), body = line(grid, '', 'tbody');
  for (const key of columns) line(head, label(key), 'th').scope = 'col';
  for (const row of rows.slice(0, MAX_ROWS)) {
    const cells = line(body, '', 'tr');
    for (const key of columns) {
      const cell = line(cells, row[key] === undefined ? '' : brief(row[key]), 'td');
      if (row[key] === true) cell.dataset.done = 'true';
    }
  }
  if (rows.length > MAX_ROWS) line(parent, (rows.length - MAX_ROWS) + ' more not shown.', 'small');
}

export function drawValue(parent, value, depth = 0) {
  if (plain(value)) { line(parent, text(value), 'p'); return; }
  if (Array.isArray(value)) {
    if (value.every(plain)) { line(parent, value.map(text).join(', '), 'p'); return; }
    const records = value.filter(isRecord);
    if (records.length === value.length) { table(parent, records); return; }
    value.forEach((item, index) => drawValue(section(parent, String(index + 1), depth), item, depth + 1));
    return;
  }
  const simple = item => plain(item) || Array.isArray(item) && item.every(plain);
  const facts = Object.entries(value).filter(([, item]) => simple(item));
  if (facts.length) {
    const list = line(parent, '', 'dl');
    for (const [key, item] of facts) { line(list, label(key), 'dt'); line(list, brief(item), 'dd'); }
  }
  const nested = Object.entries(value).filter(([, item]) => !simple(item));
  const rows = nested.map(([, item]) => item);
  if (nested.length >= 2 && rows.every(isRecord) && rows.every(row => Object.values(row).every(simple))) {
    table(parent, nested.map(([key, item]) => ({ name: label(key), ...item })));
    return;
  }
  for (const [key, item] of nested) drawValue(section(parent, label(key), depth), item, depth + 1);
}
function section(parent, title, depth) {
  const box = line(parent, '', 'details');
  box.open = depth < 1;
  line(box, title, 'summary');
  return line(box, '', 'div');
}

function drawBuild(build, pickFolder = false, ownTracker = false) {
  const own = !build && ownTracker, builds = !document.body.dataset.noTrackerBuilder;
  by('tracker-full-save').hidden = own || !builds;
  const where = by('tracker-save-folder');
  where.hidden = !pickFolder || own || !builds;
  where.textContent = build?.folders?.length && !['nosaves', 'locating'].includes(build.state) ? 'Change save folder' : 'Show save folder';
  const status = by('tracker-status'), bar = by('tracker-progress'), systems = by('tracker-systems');
  status.textContent = build ? build.line + (build.detail && !WORKING.includes(build.state) && !build.queued ? ' (' + build.detail.replace(/\.+$/u, '') + ')' : '')
    : own ? 'This game has its own tracker, and it reads your save. The lists below come from it.'
      : !builds ? 'No tracker for this game yet. The manual says how to make one with an AI (part 6). Put it in the trackers folder and start the app again.'
      : 'This game has no tracker built by the app. Lists fill in when a tracker reads your save.';
  bar.hidden = !(build && Number.isInteger(build.percent) && build.percent < 100);
  if (!bar.hidden) { bar.value = build.percent; by('tracker-percent').textContent = build.percent + '%'; }
  else by('tracker-percent').textContent = '';
  systems.replaceChildren();
  for (const title of build?.systems ?? []) {
    const chip = line(systems, title, 'li');
    chip.dataset.state = build.followed?.includes(title) ? 'followed' : build.skipped?.includes(title) ? 'skipped' : 'pending';
    chip.title = { followed: 'Read from your save', skipped: 'Not followed yet', pending: 'Being built' }[chip.dataset.state];
  }
  by('tracker-systems-label').hidden = !systems.childElementCount;
  const working = WORKING.includes(build?.state) || Boolean(build?.queued);
  const retry = by('tracker-retry');
  retry.hidden = own || !builds;
  retry.disabled = working;
  retry.textContent = !build ? 'Build tracker' : build.skipped?.length ? 'Retry skipped parts' : ['failed', 'nofullsave'].includes(build.state) ? 'Retry tracker' :
    !build.verified && ['ready', 'waiting'].includes(build.state) ? 'Verify tracker' : 'Rebuild tracker';
  const mark = by('tracker-verified');
  mark.hidden = !build?.verified || working;
  mark.dataset.complete = String(Boolean(build?.complete));
  mark.textContent = build?.complete ? '✓ Verified and complete' : build?.verified ? '✓ Verified · ' + (build.skipped?.length ?? 0) + ' part' + (build.skipped?.length === 1 ? '' : 's') + ' not followed' : '';
  retry.title = build?.queued ? 'This tracker is waiting in line and starts by itself.' : working ? 'The tracker is being built right now.' : '';
  by('tracker-delete').hidden = !build;
  const recheck = by('tracker-recheck');
  recheck.hidden = !build || !['ready', 'waiting'].includes(build.state) || Boolean(build.queued);
  recheck.disabled = working;
}

function drawLists(summary) {
  const lists = by('tracker-lists');
  lists.replaceChildren();
  if (summary.lists.length) {
    const grid = line(lists, '', 'table'), head = line(line(grid, '', 'thead'), '', 'tr'), body = line(grid, '', 'tbody');
    for (const title of ['', 'Done', 'Left', '']) line(head, title, 'th').scope = 'col';
    for (const list of summary.lists) {
      const row = line(body, '', 'tr');
      const name = line(line(row, '', 'td'), list.title, 'button');
      name.type = 'button';
      name.title = 'Open this list';
      name.addEventListener('click', () => document.dispatchEvent(new CustomEvent('checklist-open', { detail: list.id })));
      line(row, list.done + ' / ' + list.total, 'td');
      const left = line(row, String(Math.max(0, list.total - list.done)), 'td');
      if (list.total > 0 && list.done >= list.total) { left.textContent = '✓'; row.dataset.done = 'true'; }
      const bar = line(line(row, '', 'td'), '', 'progress');
      bar.max = Math.max(1, list.total); bar.value = list.done;
    }
  }
  by('tracker-lists-empty').hidden = summary.lists.length > 0;
  const state = summary.state ?? {}, place = by('tracker-state');
  const pathOf = box => box && box !== place ? pathOf(box.parentElement.closest('details, #tracker-state')) + '/' + box.firstElementChild.textContent : '';
  const opened = new Set([...place.querySelectorAll('details[open]')].map(pathOf));
  place.replaceChildren();
  const small = Object.entries(state).filter(([, value]) => plain(value) || Array.isArray(value) && value.every(plain));
  if (small.length) {
    const facts = line(line(place, '', 'section'), '', 'dl');
    for (const [name, value] of small) { line(facts, label(name), 'dt'); line(facts, brief(value), 'dd'); }
  }
  for (const [name, value] of Object.entries(state)) {
    if (small.some(([key]) => key === name)) continue;
    const box = line(place, '', 'details');
    line(box, label(name), 'summary');
    drawValue(line(box, '', 'div'), value, 1);
  }
  if (opened.size) for (const box of place.querySelectorAll('details')) box.open ||= opened.has(pathOf(box));
  by('tracker-state-empty').hidden = Object.keys(state).length > 0;
  drawRead(summary);
}
function drawRead(summary) {
  by('tracker-read').textContent = summary.source?.live ? 'Live from your game, ' + new Date(summary.source.live.observedAt).toLocaleTimeString() + '.'
    : summary.source?.capturedAt ? 'Save read ' + new Date(summary.source.capturedAt).toLocaleString() + '.'
    : summary.source?.imported ? 'Read ' + new Date(summary.source.imported).toLocaleString() + '.' : '';
  if (summary.source?.problem) by('tracker-read').textContent += ' The running game can\'t be read fully right now: ' + summary.source.problem;
}

async function load(campaign) {
  const [{ build, pickFolder, ownTracker }, summary] = await Promise.all([api('guide.trackerBuild', { campaign }), api('checklist.summary', { campaign })]);
  const { live, ...source } = summary.source ?? {};
  const now = JSON.stringify([campaign, source, summary.lists]);
  const whole = now === drawn && !(live && Date.now() - drawnAt > 60_000) ? null : await api('checklist.summary', { campaign, state: true });
  if (campaign !== shown) return null;
  drawBuild(build, pickFolder, ownTracker);
  if (whole) { drawLists(whole); drawn = now; drawnAt = Date.now(); }
  else drawRead(summary);
  return build;
}

export async function showTracker(campaign) {
  clearTimeout(timer);
  shown = campaign;
  const mine = ++ticket;
  let build = null;
  try { build = await load(campaign); }
  finally {
    if (mine === ticket && shown === campaign) timer = setTimeout(() => { if (shown === campaign && mine === ticket) void showTracker(campaign).catch(() => {}); },
      WORKING.includes(build?.state) ? 5000 : document.hidden ? 30000 : 10000);
  }
}
export function hideTracker() { clearTimeout(timer); shown = null; ticket++; }

export async function homeTracker(campaign) {
  const summary = await api('checklist.summary', { campaign });
  if (campaign !== selected()) return;
  by('adventure-location').textContent = summary.here;
  if (!summary.lists.length) return;
  const counts = by('adventure-counts');
  counts.querySelectorAll('[data-tracker]').forEach(item => item.remove());
  for (const list of summary.lists.filter(row => row.total > 0).slice(0, 8)) {
    const counter = line(counts, '', 'span');
    counter.dataset.tracker = 'true';
    counter.dataset.icon = '✦';
    line(counter, list.title, 'small');
    line(counter, list.done + '/' + list.total, 'strong');
  }
  const fold = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const here = fold(by('adventure-location').textContent);
  const entries = by('recommendation-entries');
  entries.querySelectorAll('[data-tracker]').forEach(item => item.remove());
  const nearby = here ? summary.lists.flatMap(list => list.areas
    .filter(entry => entry.area && entry.done < entry.total && (fold(entry.area) === here || here.includes(fold(entry.area)) || fold(entry.area).includes(here)))
    .map(entry => ({ list, entry }))).slice(0, 3) : [];
  for (const { list, entry } of nearby) {
    const card = line(entries, '', 'button');
    card.type = 'button';
    card.className = 'recommendation-card';
    card.dataset.tracker = 'true';
    card.dataset.icon = '✦';
    line(card, 'Nearby · ' + entry.area, 'small');
    line(card, list.title + ': ' + (entry.total - entry.done) + ' left', 'strong');
    line(card, entry.done + ' of ' + entry.total + ' found here', 'small');
    card.addEventListener('click', () => document.dispatchEvent(new CustomEvent('checklist-open', { detail: list.id })));
  }
  if (nearby.length) by('home-recommendations').hidden = false;
  const done = summary.lists.reduce((sum, row) => sum + row.done, 0), total = summary.lists.reduce((sum, row) => sum + row.total, 0);
  if (!total) return;
  const percentage = Math.round(done / total * 100);
  by('completion-percentage').textContent = percentage + '%';
  by('completion-ring').style.setProperty('--completion', percentage + '%');
  by('completion-ring').title = 'Overall completion from your save: ' + done + ' of ' + total;
}

export function setupTracker() {
  by('tracker-checklists').addEventListener('click', run(async () => by('checklists-open').click()));
  const note = text => { by('tracker-action-note').textContent = text; };
  by('tracker-retry').addEventListener('click', run(async () => {
    const campaign = shown;
    if (!campaign) return;
    const rebuild = by('tracker-retry').textContent === 'Rebuild tracker';
    if (rebuild && !confirm('Build this tracker again from the start? Until the new build finishes, it follows only the parts rebuilt so far.')) return;
    by('tracker-retry').disabled = true;
    const { build } = await api('guide.trackerBuild.retry', { campaign });
    note(build ? 'Started. This runs by itself; you can keep playing.' : 'Nothing was started: this game already has a tracker of its own, or it isn\'t installed on this PC.');
    await showTracker(campaign);
  }));
  by('tracker-recheck').addEventListener('click', run(async () => {
    const campaign = shown;
    if (!campaign || !confirm('Check every part of this tracker again on a 100% save and on yours? Parts that pass stay as they are; any that fail are rebuilt. The tracker keeps following everything meanwhile.')) return;
    by('tracker-recheck').disabled = true;
    await api('guide.trackerBuild.recheck', { campaign });
    note('Re-checking every part. This runs by itself; you can keep playing.');
    await showTracker(campaign);
  }));
  const toBase64 = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  by('tracker-full-save').addEventListener('click', () => by('tracker-full-save-file').click());
  by('tracker-full-save-file').addEventListener('change', run(async () => {
    const campaign = shown, picker = by('tracker-full-save-file'), files = [...picker.files];
    picker.value = '';
    if (!campaign || !files.length) return;
    note('Adding your 100% save…');
    const sent = [];
    for (const file of files) sent.push({ name: file.name, content: await toBase64(file) });
    await api('guide.trackerBuild.fullSave', { campaign, files: sent });
    note('Added. The tracker is built and checked on your 100% save. This runs by itself; you can keep playing.');
    await showTracker(campaign);
  }));
  by('tracker-save-folder').addEventListener('click', run(async () => {
    const campaign = shown;
    if (!campaign) return;
    const picked = await pickFolder({ title: 'Where does this game keep its saves?', campaign });
    if (!picked || campaign !== shown) return;
    await api('guide.trackerBuild.saveFolder', { campaign, folder: picked.folder, ...(picked.names ? { names: picked.names } : {}) });
    note('The tracker now uses ' + picked.folder + '. This runs by itself; you can keep playing.');
    await showTracker(campaign);
  }));
  by('tracker-delete').addEventListener('click', run(async () => {
    const campaign = shown;
    if (!campaign || !confirm('Delete this game\'s tracker? Its files are removed and the guide stops updating from your save until you press Build tracker. Your guide and your game save are not touched.')) return;
    await api('guide.trackerBuild.delete', { campaign });
    note('Tracker deleted. Press Build tracker to make a new one.');
    await showTracker(campaign);
  }));
}
