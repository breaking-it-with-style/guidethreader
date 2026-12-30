// Turns what a tracker reads into lists, keeps them, and counts.
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { readers } from './checklist-readers.mjs';
import { compactSave, progressSummary } from './player-state.mjs';
import { runOfSave } from './runs.mjs';
import { gamePresentationKey } from './game-identification.mjs';

export const SHAPES = ['find', 'count', 'make', 'progress', 'score'];

export function checklistTables(db) {
  db.run(`CREATE TABLE IF NOT EXISTS guide_checklists(id TEXT PRIMARY KEY, game TEXT NOT NULL, title TEXT NOT NULL,
    shape TEXT NOT NULL, source TEXT NOT NULL, origin TEXT, imported INTEGER NOT NULL, position INTEGER NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS guide_checklist_items(list TEXT NOT NULL, key TEXT NOT NULL, number INTEGER,
    name TEXT NOT NULL, area TEXT, detail TEXT, position INTEGER NOT NULL, PRIMARY KEY(list,key))`);
  db.run(`CREATE TABLE IF NOT EXISTS guide_checklist_done(campaign TEXT NOT NULL, list TEXT NOT NULL, key TEXT NOT NULL,
    done INTEGER NOT NULL, by_source TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(campaign,list,key))`);
  db.run(`CREATE TABLE IF NOT EXISTS guide_checklist_checks(list TEXT NOT NULL, area TEXT NOT NULL, checked INTEGER NOT NULL,
    result TEXT NOT NULL, PRIMARY KEY(list,area))`);
  db.run(`CREATE TABLE IF NOT EXISTS guide_tracker_totals(campaign TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL,
    area TEXT NOT NULL, done INTEGER NOT NULL, total INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(campaign,key,area))`);
}

export function storeTotals(db, campaign, totals, at = Date.now()) {
  checklistTables(db);
  db.tx(() => {
    db.run('DELETE FROM guide_tracker_totals WHERE campaign=?', campaign);
    for (const row of totals) db.run('INSERT OR REPLACE INTO guide_tracker_totals VALUES(?,?,?,?,?,?,?)', campaign, text(row.key, 80),
      text(row.title, 120), row.area ? text(row.area, 120) : '', row.done, row.total, at);
  });
}

export function trackerTotals(db, campaign) {
  checklistTables(db);
  return db.all('SELECT key,title,area,done,total FROM guide_tracker_totals WHERE campaign=? ORDER BY area,title', campaign);
}

const text = (value, limit = 300) => {
  const clean = String(value ?? '').replace(/\s+/gu, ' ').trim();
  return clean.length > limit ? clean.slice(0, limit) : clean;
};

export function storeChecklists(db, { game, campaign, lists, origin, at = Date.now() }) {
  checklistTables(db);
  db.tx(() => {
    if (origin) {
      const fresh = new Set(lists.map(list => game + ':' + list.key));
      for (const { id } of db.all('SELECT id FROM guide_checklists WHERE game=?', game)) if (!fresh.has(id)) {
        db.run('DELETE FROM guide_checklist_items WHERE list=?', id);
        db.run('DELETE FROM guide_checklists WHERE id=?', id);
      }
    }
    lists.forEach((list, position) => {
      if (!SHAPES.includes(list.shape)) throw new Error('Unknown list shape ' + list.shape);
      const id = game + ':' + list.key;
      db.run('DELETE FROM guide_checklist_items WHERE list=?', id);
      db.run(`INSERT INTO guide_checklists VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,
        shape=excluded.shape,source=excluded.source,origin=excluded.origin,imported=excluded.imported,position=excluded.position`,
        id, game, text(list.title, 120), list.shape, list.source ?? 'game-data', origin ?? null, at, position);
      list.items.forEach((item, index) => {
        db.run('INSERT INTO guide_checklist_items VALUES(?,?,?,?,?,?,?)', id, String(item.key),
          Number.isFinite(item.number) ? item.number : null, text(item.name, 160), item.area ? text(item.area, 120) : null,
          item.detail ? text(item.detail) : null, index);
        if (!campaign || item.done === undefined) return;
        const existing = db.get('SELECT done,by_source FROM guide_checklist_done WHERE campaign=? AND list=? AND key=?',
          campaign, id, String(item.key));
        if (existing?.by_source === 'player' && !item.done) return;
        db.run(`INSERT INTO guide_checklist_done VALUES(?,?,?,?,?,?) ON CONFLICT(campaign,list,key) DO UPDATE SET
          done=excluded.done,by_source=excluded.by_source,at=excluded.at`, campaign, id, String(item.key), item.done ? 1 : 0, 'save', at);
      });
    });
  });
  return checklistSummary(db, game, campaign);
}

export function markItem(db, campaign, list, key, done, at = Date.now()) {
  checklistTables(db);
  if (!db.get('SELECT 1 FROM guide_checklist_items WHERE list=? AND key=?', list, String(key))) return false;
  db.run(`INSERT INTO guide_checklist_done VALUES(?,?,?,?,?,?) ON CONFLICT(campaign,list,key) DO UPDATE SET
    done=excluded.done,by_source=excluded.by_source,at=excluded.at`, campaign, list, String(key), done ? 1 : 0, 'player', at);
  return true;
}

const itemsOf = (db, list, campaign) => db.all(`SELECT i.key,i.number,i.name,i.area,i.detail,COALESCE(d.done,0) AS done,
  d.by_source AS markedBy FROM guide_checklist_items i LEFT JOIN guide_checklist_done d ON d.list=i.list AND d.key=i.key AND d.campaign=?
  WHERE i.list=? ORDER BY i.position`, campaign ?? '', list).map(row => ({ ...row, done: Boolean(row.done) }));

export function checklistSummary(db, game, campaign) {
  checklistTables(db);
  return db.all('SELECT * FROM guide_checklists WHERE game=? ORDER BY position', game).map(list => {
    const items = itemsOf(db, list.id, campaign);
    const areas = new Map();
    for (const item of items) {
      const area = item.area ?? '';
      const entry = areas.get(area) ?? { area, total: 0, done: 0 };
      entry.total++; if (item.done) entry.done++;
      areas.set(area, entry);
    }
    return { id: list.id, title: list.title, shape: list.shape, source: list.source, imported: list.imported,
      total: items.length, done: items.filter(item => item.done).length, areas: [...areas.values()] };
  });
}

export function checklistItems(db, list, campaign, area) {
  checklistTables(db);
  const items = itemsOf(db, list, campaign);
  return area === undefined || area === null ? items : items.filter(item => (item.area ?? '') === area);
}

const fold = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/gu, ' ').trim();

export function areaMatcher(areas, { currentArea, message } = {}) {
  const where = fold(currentArea), said = ' ' + fold(message) + ' ';
  const owners = new Map();
  for (const name of new Set(areas.map(fold).filter(Boolean)))
    for (const word of new Set(name.split(' ')))
      if (word.length >= 4 && !/^\d+$/u.test(word)) owners.set(word, owners.has(word) ? null : name);
  const named = new Set(said.trim().split(' ').map(word => owners.get(word)).filter(Boolean));
  return area => {
    const name = fold(area);
    return Boolean(name) && ((where && (where.includes(name) || name.includes(where))) || said.includes(' ' + name + ' ') || named.has(name));
  };
}

export function totalsContext(db, campaign, focus = {}) {
  const rows = trackerTotals(db, campaign);
  if (!rows.length) return null;
  const areas = [...new Set(rows.map(row => row.area).filter(Boolean))];
  const wanted = areaMatcher(areas, focus);
  const line = row => row.title + ' ' + row.done + '/' + row.total;
  const byArea = {};
  for (const row of rows) if (row.area && wanted(row.area)) (byArea[row.area] ??= []).push(line(row));
  return { gameWide: rows.filter(row => !row.area).map(line), byArea, otherAreas: areas.filter(area => !byArea[area]) };
}

const untrackedKey = game => 'guide.checklist.untracked.' + game;
export function saveUntracked(db, game, area, rows, at = Date.now()) {
  const saved = db.setting(untrackedKey(game)) ?? { areas: {} };
  saved.areas[area] = { rows, at };
  db.set(untrackedKey(game), saved);
}
export const untrackedRows = (db, game, area) => db.setting(untrackedKey(game))?.areas?.[area]?.rows ?? [];
export function untrackedContext(db, game, focus) {
  const areas = db.setting(untrackedKey(game))?.areas ?? {};
  const wanted = areaMatcher(Object.keys(areas), focus);
  return Object.entries(areas).filter(([area]) => wanted(area)).flatMap(([area, entry]) => entry.rows
    .map(row => area + ': ' + row.category + (row.total >= 0 ? ' (guides count ' + row.total + ')' : '')));
}

export function checklistContext(db, game, campaign, { currentArea, message, itemLimit = 10_000 } = {}) {
  const summary = checklistSummary(db, game, campaign);
  if (!summary.length) return null;
  const wanted = areaMatcher(summary.flatMap(list => list.areas.map(entry => entry.area)), { currentArea, message });
  let budget = itemLimit;
  const checks = db.all('SELECT list,area,checked,result FROM guide_checklist_checks WHERE list IN (SELECT id FROM guide_checklists WHERE game=?)', game);
  return summary.map(list => {
    const focus = list.areas.filter(entry => wanted(entry.area)).map(entry => entry.area);
    const guideCheck = checks.filter(check => check.list === list.id && wanted(check.area)).flatMap(check => {
      const result = JSON.parse(check.result);
      return result.summary.map(line => 'Guide check ' + new Date(check.checked).toISOString().slice(0, 10) + ' (' +
        result.sources + ' guides): ' + line);
    }).slice(0, 1_000);
    const items = [];
    for (const area of focus) for (const item of checklistItems(db, list.id, campaign, area)) {
      if (budget <= 0) break;
      budget--;
      items.push({ ...(item.number !== null ? { number: item.number } : {}), name: item.name, area: item.area,
        ...(item.detail ? { detail: item.detail } : {}), done: item.done });
    }
    return { list: list.title, kind: list.shape, source: list.source, done: list.done, total: list.total,
      byArea: list.areas.filter(entry => entry.area).map(entry => entry.area + ' ' + entry.done + '/' + entry.total),
      ...(items.length ? { items } : {}), ...(guideCheck.length ? { guideCheck } : {}) };
  });
}

const parseExport = async path => {
  const raw = await readFile(path, 'utf8');
  try { return JSON.parse(raw.replace(/^﻿/u, '')); }
  catch { throw Object.assign(new Error('That file is not a JSON tracker export.'), { code: 'checklist_format' }); }
};
export async function readTrackerExport(path, data) {
  data ??= await parseExport(path);
  const reader = readers.find(candidate => candidate.recognises(data));
  if (!reader) throw Object.assign(new Error('No checklist reader recognises that tracker export yet.'), { code: 'checklist_reader' });
  const companions = {};
  for (const name of reader.companions ?? [])
    companions[name] = await readFile(join(dirname(path), name), 'utf8').then(JSON.parse).catch(() => null);
  return { reader: reader.id, lists: reader.lists(data), totals: reader.totals?.(data) ?? [], state: reader.state?.(data, companions) ?? null,
    capturedAt: reader.capturedAt?.(data) ?? null, live: reader.live?.(data) ?? null };
}

export function storePlayerState(db, campaign, sections, at = Date.now()) {
  db.run(`CREATE TABLE IF NOT EXISTS guide_tracker_state(campaign TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL)`);
  db.run('INSERT OR REPLACE INTO guide_tracker_state VALUES(?,?,?)', campaign, JSON.stringify(sections), at);
}
const progressTable = db => db.run(`CREATE TABLE IF NOT EXISTS guide_tracker_progress(campaign TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL)`);
export function storePlayerProgress(db, campaign, summary, at = Date.now()) {
  progressTable(db);
  db.run('INSERT OR REPLACE INTO guide_tracker_progress VALUES(?,?,?)', campaign, JSON.stringify(summary), at);
}
export function playerProgress(db, campaign) {
  progressTable(db);
  const row = db.get('SELECT body FROM guide_tracker_progress WHERE campaign=?', campaign);
  return row ? JSON.parse(row.body) : null;
}
export function playerSections(db, campaign) {
  db.run(`CREATE TABLE IF NOT EXISTS guide_tracker_state(campaign TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL)`);
  const row = db.get('SELECT body FROM guide_tracker_state WHERE campaign=?', campaign);
  return row ? JSON.parse(row.body) : null;
}

const sourceKey = campaign => 'guide.checklist.source.' + campaign;
export const trackerSource = (db, campaign) => db.setting(sourceKey(campaign));
export const liveProblemKey = (profile, tracker) => 'guide.live-problem.' + profile + '.' + tracker;
export function liveProblem(db, source, now = Date.now()) {
  const [tracker, profile] = String(source?.path ?? '').split(/[\\/]+/u).slice(-3, -1).reverse();
  const kept = tracker && profile ? db.setting(liveProblemKey(profile, tracker)) : null;
  return kept?.reason && now - kept.at < 5 * 60_000 ? kept : null;
}

export const LAST_PATH = 'guide.checklist.lastPath';
export const TRACKER_FOLDER = 'guide.tracker.folder';
export const APP_TRACKERS = 'guide.tracker.appFolder';
export const playerTrackers = profile => APP_TRACKERS + '.' + profile;
const trackerFolders = (db, profile) => {
  const admin = !profile || db.get('SELECT admin FROM profiles WHERE id=?', profile)?.admin;
  return (admin ? [db.setting(APP_TRACKERS), db.setting(TRACKER_FOLDER), profile && db.setting(playerTrackers(profile))]
    : [db.setting(playerTrackers(profile))])
    .filter(folder => typeof folder === 'string' && folder);
};
const INDEX = 'Index.json';
const triedKey = campaign => 'guide.checklist.tried.' + campaign;

const NUMERALS = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
const titleWords = text => String(text ?? '').toLowerCase().replace(/&/gu, ' and ').split(/[^\p{L}\p{N}]+/u)
  .filter(Boolean).map(word => NUMERALS[word] ?? word);
export function sameGame(adventureTitle, readerTitle) {
  const game = titleWords(adventureTitle), reader = titleWords(readerTitle);
  if (!reader.length || game.length < reader.length || reader.some((word, index) => game[index] !== word)) return false;
  return game.length === reader.length || !/^\d/u.test(game[reader.length]);
}

async function publishedExports(folder) {
  const index = await parseExport(join(folder, INDEX)).catch(() => null);
  const found = [];
  for (const entry of Object.values(index && typeof index === 'object' ? index : {}))
    for (const file of [entry?.guide_tracker, entry?.report]) {
      if (typeof file !== 'string') continue;
      const path = resolve(folder, file);
      if (!path.startsWith(resolve(folder) + sep)) continue;
      const modified = await stat(path).then(info => info.isFile() ? info.mtimeMs : null, () => null);
      if (modified !== null) found.push({ path, modified, title: typeof entry.title === 'string' ? entry.title : null });
    }
  return found;
}

export async function hasTracker(db, title, profile) {
  if (readers.some(reader => reader.title && sameGame(title, reader.title))) return true;
  for (const folder of trackerFolders(db, profile))
    if ((await publishedExports(folder)).some(entry => entry.title && sameGame(title, entry.title))) return true;
  return false;
}

async function findTrackerExport(db, { game, campaign, profile }) {
  if (!profile) return false;
  const folders = trackerFolders(db, profile);
  const owner = Boolean(db.get('SELECT admin FROM profiles WHERE id=?', profile)?.admin);
  if (!folders.length) return false;
  const title = db.game(game).identity?.title;
  const fitting = readers.filter(reader => reader.titleOf || (reader.title && sameGame(title, reader.title)));
  if (!fitting.length) return false;
  const tried = db.setting(triedKey(campaign)) ?? {};
  try {
    const exports = [];
    for (const folder of folders) exports.push(...await publishedExports(folder));
    for (const entry of exports) {
      const { path, modified } = entry;
      if (tried[path] === modified) continue;
      tried[path] = modified;
      if (entry.title && !sameGame(title, entry.title)) continue;
      const data = await parseExport(path).catch(() => null);
      if (!fitting.some(reader => reader.recognises(data) && sameGame(title, reader.titleOf?.(data) ?? reader.title))) continue;
      try { await importTrackerExport(db, { game, campaign, path, data, learn: owner }); return true; } catch {   }
    }
  } finally { db.set(triedKey(campaign), tried); }
  return false;
}

export async function importTrackerExport(db, { game, campaign, path, data, learn = true }) {
  const read = await readTrackerExport(path, data);
  const imported = Date.now();
  const modified = await stat(path).then(file => file.mtimeMs, () => imported);
  const lists = storeChecklists(db, { game, campaign, lists: read.lists, origin: read.reader, at: imported });
  storeTotals(db, campaign, read.totals, imported);
  if (read.state) {
    storePlayerState(db, campaign, compactSave(read.state), imported);
    storePlayerProgress(db, campaign, progressSummary(read.state), imported);
  }
  db.set(sourceKey(campaign), { path, reader: read.reader, imported, modified, capturedAt: read.capturedAt, live: read.live });
  if (learn) db.set(LAST_PATH, path);
  if (learn && !db.setting(TRACKER_FOLDER)) for (const folder of [dirname(path), dirname(dirname(path))])
    if (await stat(join(folder, INDEX)).then(file => file.isFile(), () => false)) { db.set(TRACKER_FOLDER, folder); break; }
  return { lists, source: { reader: read.reader, imported, capturedAt: read.capturedAt, path } };
}

export function runsOf(db, game) {
  const words = title => titleWords(title).join(' '), app = id => db.setting(gamePresentationKey(id))?.id ?? null;
  const title = words(db.game(game).identity?.title), number = app(game);
  const same = new Set(db.all('SELECT id,identity FROM games').filter(row =>
    row.id === game || words(JSON.parse(row.identity).title) === title || number !== null && app(row.id) === number).map(row => row.id));
  return db.all('SELECT id,profile,game,name FROM campaigns ORDER BY rowid').filter(row => same.has(row.game));
}

const captures = new Map();
async function captureOf(path, modified) {
  const kept = captures.get(path);
  if (kept?.modified === modified) return kept.save;
  const data = await parseExport(path).catch(() => null);
  const reader = data ? readers.find(row => row.recognises(data)) : null;
  const save = reader ? { at: reader.capturedAt?.(data) ?? modified, slot: reader.slot?.(data) ?? null, pc: reader.pc?.(data) ?? null } : null;
  if (data) captures.set(path, { modified, save });
  return save;
}

async function refreshRun(db, { game, campaign, profile, runs }) {
  const title = db.game(game).identity?.title, found = [];
  for (const owner of new Set([profile, ...db.all('SELECT id FROM profiles').map(row => row.id)]))
    for (const folder of new Set(trackerFolders(db, owner))) for (const entry of await publishedExports(folder)) {
      if (!entry.title || !sameGame(title, entry.title) || found.some(row => row.path === entry.path)) continue;
      const save = await captureOf(entry.path, entry.modified);
      if (save) found.push({ ...entry, owner, ...save });
    }
  found.sort((a, b) => a.at - b.at);
  const own = found.filter(row => runOfSave(db, { ...row, runs }) === campaign).at(-1);
  const source = trackerSource(db, campaign);
  if (!own || source?.path === own.path && own.modified <= (source.modified ?? source.imported)) return false;
  if (source?.capturedAt && own.at < source.capturedAt && source.path !== own.path) return false;
  await importTrackerExport(db, { game, campaign, path: own.path, learn: false });
  return true;
}

const told = new Map();
export async function saveRead(db, profile, tracker) {
  const folder = db.setting(playerTrackers(profile));
  if (!folder) return;
  for (const entry of await publishedExports(folder)) {
    if (!entry.title || basename(dirname(entry.path)) !== tracker) continue;
    const save = await captureOf(entry.path, entry.modified);
    const key = save && JSON.stringify(save);
    if (!save || told.get(entry.path) === key) continue;
    const campaigns = db.all('SELECT id,profile,game FROM campaigns').filter(row => sameGame(db.game(row.game).identity?.title, entry.title));
    for (const { id, profile: player, game } of campaigns) {
      const runs = runsOf(db, game);
      if (runs.length > 1) await refreshRun(db, { game, campaign: id, profile: player, runs });
      else if (player === profile) runOfSave(db, { owner: profile, ...save, runs });
    }
    told.set(entry.path, key);
  }
}

export async function refreshTrackerExport(db, { game, campaign, profile }) {
  const runs = profile ? runsOf(db, game) : [];
  if (runs.length > 1) return refreshRun(db, { game, campaign, profile, runs }).catch(() => false);
  const source = trackerSource(db, campaign);
  if (!source?.path) return findTrackerExport(db, { game, campaign, profile }).catch(() => false);
  const modified = await stat(source.path).then(file => file.mtimeMs, () => null);
  if (modified === null) return findTrackerExport(db, { game, campaign, profile }).catch(() => false);
  if (modified <= (source.modified ?? source.imported)) return false;
  try { await importTrackerExport(db, { game, campaign, path: source.path }); return true; } catch { return false; }
}
