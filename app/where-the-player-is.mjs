// Reads out of a save where the player is, whether they died, and what they carry.
import { checklistTables, playerSections, trackerSource } from './checklists.mjs';
import { readTicks } from './guide-ticks.mjs';
import { sections as guideSections } from './workspace.mjs';

const fold = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[’'`]/gu, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/gu, ' ').trim();
const within = (text, phrase) => Boolean(phrase) && (' ' + text + ' ').includes(' ' + phrase + ' ');

const PLACES = ['world', 'chapter', 'region', 'area', 'zone', 'map', 'location', 'place'];
export function playerPlace(state) {
  const found = [];
  for (const key of PLACES) {
    const value = state?.live?.[key] ?? state?.[key];
    const name = (typeof value === 'string' ? value : typeof value?.name === 'string' ? value.name : '').replace(/\s+/gu, ' ').trim();
    if (name && !found.some(other => fold(other).includes(fold(name)))) found.push(name);
  }
  return found.join(' / ');
}

export function deathMarks(state) {
  const found = {};
  const walk = (value, depth) => {
    if (!value || typeof value !== 'object' || Array.isArray(value) || depth > 3) return;
    const entries = Object.entries(value), nested = ([, inner]) => Number(Boolean(inner) && typeof inner === 'object');
    for (const [key, inner] of entries.sort((a, b) => nested(a) - nested(b))) {
      const name = key.toLowerCase().replace(/[^a-z]/gu, '');
      if (typeof inner === 'boolean' && name === 'gameover') found.over ??= inner;
      else if (typeof inner !== 'number') { if (key !== 'live') walk(inner, depth + 1); }
      else if (/^(?:total|player)?(?:deaths?|deathcount|timesdied|gameovers?)$/u.test(name)) found.deaths ??= inner;
      else if (/^lives(?:left|remaining)?$/u.test(name)) found.lives ??= inner;
      else if (/^(?:play|ingame)time(?:seconds|minutes)?$/u.test(name)) found.playtime ??= inner;
      else if (/^(?:total)?(?:exp|xp|experience)$/u.test(name)) found.exp ??= inner;
      else if (name === 'level') found.level ??= inner;
      else if (value !== state?.live && /(?:defeated|kills?|killed|collected|opened|found|obtained|caught|completed)(?:count|total)?$/u.test(name)) found.counts = (found.counts ?? 0) + inner;
    }
  };
  walk(state?.live, 0);
  walk(state, 0);
  return found;
}

export function ownSave(state) {
  const { by, at, place } = state?.last_save ?? {}, time = Date.parse(at);
  return by === 'player' && Number.isFinite(time) ? { at: time, place: typeof place === 'string' ? place : '' } : null;
}

export function diedBetween(before, now, lostSomething) {
  if (now.over) return Number(!before.over);
  if (before.over) return 0;
  if (now.deaths > before.deaths) return now.deaths - before.deaths;
  return Number(lostSomething || now.deaths < before.deaths || now.lives < before.lives || now.counts < before.counts || now.playtime < before.playtime || now.exp < before.exp && !(now.level > before.level));
}

export function amountIn(state, { in: part = '', name = '', field = '' }) {
  const top = state?.[String(part).split(' · ')[0].trim()] ?? state, wanted = fold(name);
  const number = value => typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : value && typeof value === 'object' && 'value' in value ? number(value.value) : null;
  const queue = [top];
  for (let n = 0; n < queue.length; n++) {
    for (const [key, value] of Object.entries(queue[n] ?? {})) {
      const named = value && typeof value === 'object' && [value.name, value.title].some(label => typeof label === 'string' && fold(label) === wanted);
      if (named || fold(key) === wanted) {
        const found = number(String(field ?? '').split('.').filter(Boolean).reduce((inner, step) => inner?.[step], value));
        if (found !== null) return found;
      }
      if (value && typeof value === 'object') queue.push(value);
    }
  }
  return null;
}

export function heldIn(state, row) {
  const exact = amountIn(state, row);
  if (exact !== null || row.field && !HELD.includes(row.field)) return exact;
  const named = amountIn(state, { ...row, field: '' }) ?? heldOf(state, [row.name ?? '']).get(row.name);
  if (named !== undefined) return named;
  const queue = [state?.[String(row.in ?? '').split(' · ')[0].trim()]], held = [];
  for (let n = 0; n < queue.length; n++) for (const value of Object.values(queue[n] ?? {})) if (value && typeof value === 'object') {
    const number = typeof (value.name ?? value.title) === 'string' ? HELD.map(field => value[field]).find(Number.isFinite) : undefined;
    if (number !== undefined) held.push(number); else queue.push(value);
  }
  return held.length && held.every(number => number > 0) ? 0 : null;
}

const HELD = ['quantity', 'held', 'owned', 'amount', 'count'];
export function heldOf(state, names) {
  const wanted = new Map(names.map(name => [fold(name), name])), found = new Map(), queue = [[state, 0]];
  wanted.delete('');
  for (let n = 0; n < queue.length && found.size < wanted.size; n++) {
    const [part, depth] = queue[n];
    for (const [key, value] of Object.entries(part ?? {})) {
      const inner = value && typeof value === 'object', label = inner ? value.name ?? value.title : null, name = wanted.get(fold(typeof label === 'string' ? label : key));
      const number = inner ? HELD.map(field => value[field]).find(Number.isFinite) : value;
      if (name && Number.isFinite(number) && !found.has(name)) found.set(name, number);
      if (inner && depth < 2) queue.push([value, depth + 1]);
    }
  }
  return found;
}

export function currentArea(db, campaign, typed) {
  let place = '';
  try { place = playerPlace(playerSections(db, campaign)); } catch { place = ''; }
  if (place) return place;
  return guideSections(db, campaign).filter(row => row.area).at(-1)?.area ?? typed ?? null;
}

const doneItems = (db, campaign) => {
  checklistTables(db);
  return db.all(`SELECT d.list || '|' || d.key AS id,l.title AS list,i.name,i.number,i.area FROM guide_checklist_done d
    JOIN guide_checklist_items i ON i.list=d.list AND i.key=d.key JOIN guide_checklists l ON l.id=d.list
    WHERE d.campaign=? AND d.done=1 ORDER BY l.position,i.position`, campaign);
};
export function moment(db, campaign, at = Date.now()) {
  return { at, place: playerPlace(playerSections(db, campaign)), done: doneItems(db, campaign).map(row => row.id) };
}
const newlyDone = (db, campaign, then) => {
  const before = new Set(then.done);
  return doneItems(db, campaign).filter(row => !before.has(row.id));
};

const undone = (db, campaign, then) => {
  const now = new Set(doneItems(db, campaign).map(row => row.id)), gone = new Set(then.done.filter(id => !now.has(id)));
  if (!gone.size) return [];
  return db.all(`SELECT i.list || '|' || i.key AS id,l.title AS list,i.name,i.number,i.area FROM guide_checklist_items i
    JOIN guide_checklists l ON l.id=i.list WHERE l.game=(SELECT game FROM campaigns WHERE id=?) ORDER BY l.position,i.position`, campaign)
    .filter(row => gone.has(row.id));
};

const sectionKey = campaign => 'guide.section-moment.' + campaign;
export const markSection = (db, campaign) => db.set(sectionKey(campaign), moment(db, campaign));

export function sinceLastSection(db, campaign) {
  const then = db.setting(sectionKey(campaign));
  if (!then) return null;
  const place = playerPlace(playerSections(db, campaign));
  const done = newlyDone(db, campaign, then), back = undone(db, campaign, then);
  const told = row => row.list + ': ' + (row.number !== null ? '#' + row.number + ' ' : '') + row.name + (row.area ? ' (' + row.area + ')' : '');
  if (!place && !done.length && !back.length) return null;
  return { sectionAdded: new Date(then.at).toISOString(), ...(then.place ? { placeThen: then.place } : {}), ...(place ? { placeNow: place } : {}),
    doneSince: done.map(told), ...(back.length ? { noLongerDone: back.map(told) } : {}) };
}

function namer(item) {
  const name = fold(item.name), numbered = name.match(/(\p{L}+) 0*(\d+)$/u);
  const byNumber = numbered && new RegExp('(?:^| )' + numbered[1] + ' 0*' + numbered[2] + '(?: |$)', 'u');
  return text => name.length >= 3 && within(text, name) || Boolean(byNumber?.test(text));
}
const names = (text, item) => namer(item)(text);

export function stillOpen(db, campaign) {
  const source = trackerSource(db, campaign), read = source?.live?.observedAt ?? source?.capturedAt ?? source?.modified;
  if (!Number.isFinite(read)) return null;
  checklistTables(db);
  const told = item => item.list + ': ' + item.name + (item.area ? ' (' + item.area + ')' : '');
  const every = new Set(db.all(`SELECT DISTINCT i.name FROM guide_checklist_done d JOIN guide_checklist_items i ON i.list=d.list AND i.key=d.key
    WHERE d.campaign=?`, campaign).map(item => fold(item.name)));
  const items = db.all(`SELECT d.done,l.title AS list,i.name,i.number,i.area FROM guide_checklist_done d
    JOIN guide_checklist_items i ON i.list=d.list AND i.key=d.key JOIN guide_checklists l ON l.id=d.list
    WHERE d.campaign=? AND d.by_source<>'player' ORDER BY l.position,i.position`, campaign)
    .map(item => ({ ...item, place: fold(item.area), key: fold(item.name) + '|' + fold(item.area), name: fold(item.name), in: namer(item), told: told(item) }))
    .filter(item => item.place || / \d+$/u.test(item.name));
  if (!items.length) return null;
  const pages = db.all(`SELECT id,title,saved,json_extract(content,'$.area') AS area FROM guide_sections WHERE campaign=? ORDER BY saved,rowid`, campaign);
  const open = (text, about) => {
    const longer = [...every].filter(name => within(text, name));
    const named = items.filter(item => (!item.place || within(about, item.place)) && item.in(longer
      .filter(name => name !== item.name && within(name, item.name)).reduce((rest, name) => (' ' + rest + ' ').replaceAll(' ' + name + ' ', ' | ').trim(), text)));
    const done = new Set(named.filter(item => item.done).map(item => item.key));
    return named.filter(item => !item.done && !done.has(item.key));
  };
  const page = pages.at(-1);
  const content = page && db.get('SELECT content FROM guide_sections WHERE campaign=? AND id=? ORDER BY revision DESC LIMIT 1', campaign, page.id).content;
  const onLastSection = page ? [...new Set(open(fold(content), fold([page.title, page.area].join(' '))).map(item => item.told))] : [];
  const ticked = [];
  for (const tick of readTicks(db, campaign)) {
    if (tick.at >= read) continue;
    const then = pages.findLast(row => row.saved <= tick.at);
    const text = fold(tick.context + ' ' + tick.label);
    const left = open(text, text + ' ' + fold([then?.title, then?.area].join(' ')));
    if (left.length) ticked.push({ box: tick.label, notDone: [...new Set(left.map(item => item.told))] });
  }
  return onLastSection.length || ticked.length ? { readAt: new Date(read).toISOString(), onLastSection, ticked } : null;
}

export function doneOnPage(db, campaign) {
  const then = db.setting(sectionKey(campaign));
  if (!then) return 0;
  const page = fold(db.get(`SELECT content FROM guide_sections WHERE campaign=? ORDER BY saved DESC,rowid DESC LIMIT 1`, campaign)?.content);
  return new Set(newlyDone(db, campaign, then).filter(item => names(page, item)).map(item => fold(item.name))).size;
}

export function gotAhead(db, campaign, then, page) {
  const next = fold(page);
  if (!next) return false;
  if (undone(db, campaign, then).length) return true;
  if (db.get('SELECT mode FROM campaigns WHERE id=?', campaign)?.mode === 'complete') return false;
  const place = playerPlace(playerSections(db, campaign));
  if (place && then.place && fold(place) !== fold(then.place)) return true;
  const last = fold(db.get(`SELECT content FROM guide_sections WHERE campaign=? ORDER BY saved DESC,rowid DESC LIMIT 1`, campaign)?.content);
  const passed = newlyDone(db, campaign, then).filter(item => names(next, item));
  return passed.some(item => names(last, item)) || new Set(passed.map(item => fold(item.name))).size >= 2;
}
