// Watches the save folders, runs the tracker when a save changed, and keeps the result.
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { runReader } from './tracker-runner.mjs';
import { readLayout } from './tracker-layout.mjs';
import { programName } from './tracker-programs.mjs';
import { copies, latestSaves, matcher } from './save-files.mjs';
import { liveSpec } from './live-observer.mjs';

export { readLatestSave } from './save-files.mjs';
export const TRACKER_FILE = 'Guide Tracker.json';
const INDEX = 'Index.json';
const QUIET = 12 * 60 * 60_000;
const SOON = 5 * 60_000;

async function writeAtomically(path, text) {
  const temporary = path + '.' + process.pid + '.tmp';
  await writeFile(temporary, text);
  await rename(temporary, path);
}

async function readJson(path) {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/u, ''));
}

export function trackerHost({ folder, run = runReader, interval = 3_000, now = () => new Date(), onReading = null, observe = null,
  mirrored = false, liveEvery = mirrored ? 0 : 15_000, saveFolder = null, folderLeaf = null, savedOn = null, alsoFolder = null, programs = null, closed = null }) {
  const seen = new Map();
  const toldAlike = new Map();
  let timer = null, scanning = null;

  async function trackers() {
    const names = await readdir(folder, { withFileTypes: true }).catch(() => []);
    const found = [];
    for (const entry of names.filter(item => item.isDirectory() && /^[a-z0-9][a-z0-9-]{0,80}$/u.test(item.name))) {
      const config = await readJson(join(folder, entry.name, 'tracker.json')).catch(() => null);
      const save = config?.save;
      const folders = saveFolder ? [saveFolder(entry.name)]
        : (Array.isArray(save?.folders) ? save.folders : [save?.folder]).filter(path => typeof path === 'string' && isAbsolute(path));
      if (typeof config?.title !== 'string' || !folders.length || !Array.isArray(save?.files) || !save.files.length) continue;
      const also = (Array.isArray(save.also) ? save.also : []).slice(0, 200).map((group, index) => {
        if (!Array.isArray(group?.files) || !group.files.length || !group.files.every(name => typeof name === 'string' && name.trim())) return null;
        const places = alsoFolder ? [alsoFolder(entry.name, index + 1)]
          : (Array.isArray(group.folders) ? group.folders : []).filter(path => typeof path === 'string' && isAbsolute(path));
        return places.length ? { folders: places, patterns: group.files.map(matcher) } : null;
      }).filter(Boolean);
      found.push({ id: entry.name, title: config.title, folders, patterns: save.files.map(matcher), also,
        kraken: Array.isArray(save.codecs) && save.codecs.includes('kraken'), live: liveSpec(config.live), program: programName(config.program),
        places: Array.isArray(config.device?.folders) ? config.device.folders : folders, folderName: save.sourceFolderLeaf === true });
    }
    return found;
  }
  async function saveFiles(tracker) {
    const best = await latestSaves(tracker.folders, tracker.patterns);
    tracker.saveFolder = best.folder;
    tracker.alsoFound = [];
    for (const group of tracker.also) {
      const found = await latestSaves(group.folders, group.patterns);
      if (found.files.length) tracker.alsoFound.push({ folder: found.folder, files: found.files });
    }
    return best.files;
  }
  async function updateIndex(id, entry) {
    const path = join(folder, INDEX);
    const index = await readJson(path).catch(() => ({}));
    index[id] = { ...(index[id] ?? {}), ...entry };
    await writeAtomically(path, JSON.stringify(index, null, 1));
  }
  async function askProgram(tracker, files, observation) {
    const rows = [{ folder: tracker.saveFolder, files }, ...tracker.alsoFound ?? []]
      .flatMap(group => group.files.map(file => ({ name: file.name, path: join(group.folder, file.name), modified: file.modified, size: file.size })));
    const answer = await programs.ask(tracker.program, { op: 'read', tracker: join(folder, tracker.id), state: join(folder, tracker.id, 'program'),
      files: rows, places: tracker.places, live: observation });
    if (!readLayout(answer.data)) throw new Error('The tracker\'s program did not return the shared tracker layout.');
    return { ok: true, data: answer.data };
  }
  async function read(tracker, files, observation) {
    if (tracker.program) { tracker.copies = []; return askProgram(tracker, files, observation); }
    tracker.copies = await copies(tracker.saveFolder, files);
    for (const group of tracker.alsoFound ?? []) {
      const taken = new Set(tracker.copies.map(file => file.name.toLowerCase()));
      tracker.copies.push(...(await copies(group.folder, group.files)).filter(file => !taken.has(file.name.toLowerCase())));
    }
    const source = await readFile(join(folder, tracker.id, 'reader.js'), 'utf8');
    const leaf = tracker.folderName ? (mirrored ? tracker.leaf ?? null : basename(tracker.saveFolder)) : undefined;
    return run({ source, files: tracker.copies, ...(tracker.kraken ? { kraken: true } : {}), ...(observation ? { live: observation } : {}),
      ...(leaf !== undefined ? { folderLeaf: leaf } : {}) });
  }
  async function readTracker(tracker, files, observation, pc, held) {
    const result = await read(tracker, files, observation);
    if ((savedOn?.(tracker.id) ?? null) !== pc) return null;
    if (!result.ok) throw new Error(result.error);
    const captured = files.length ? new Date(Math.max(...files.map(file => file.modified))).toISOString() : observation.observedAt;
    const { live: named, ...rest } = result.data;
    const slot = observation && typeof named?.slot === 'string' && named.slot.trim() ? named.slot.trim().slice(0, 2_000) : null;
    if (held && !slot) return { kept: true };
    const data = { ...rest, game: { ...(result.data.game ?? {}), title: tracker.title },
      save: { ...(result.data.save ?? {}), capturedAt: result.data.save?.capturedAt ?? captured, ...(pc ? { pc } : { pc: undefined }) },
      ...(slot ? { live: { slot, observedAt: observation.observedAt, program: observation.program ?? null } } : {}) };
    await writeAtomically(join(folder, tracker.id, TRACKER_FILE), JSON.stringify(data));
    const alike = readLayout(data)?.alike ?? [], told = JSON.stringify(alike);
    if (alike.length && told !== toldAlike.get(tracker.id)) console.warn('Tracker ' + tracker.id + ': ' + alike.reduce((sum, row) => sum + row.count, 0) + ' things can\'t be told apart: ' + alike.map(row => row.count + ' × ' + row.name + ' (' + row.list + ')').join(', '));
    toldAlike.set(tracker.id, told);
    tracker.alike = alike;
    return { captured, live: Boolean(slot) };
  }

  const heard = async reading => { try { await onReading?.(reading); } catch {   } };

  async function scan() {
    await mkdir(folder, { recursive: true });
    const results = [];
    for (const tracker of await trackers()) {
      const files = await saveFiles(tracker);
      const reader = tracker.program ? await programs?.version(tracker.program) ?? null
        : await stat(join(folder, tracker.id, 'reader.js')).then(info => info.mtimeMs, () => null);
      if (reader === null) continue;
      if (tracker.folderName && mirrored) tracker.leaf = await folderLeaf?.(tracker.id) ?? null;
      const signature = JSON.stringify({ folder: tracker.saveFolder, files, reader, kraken: tracker.kraken, live: tracker.live, leaf: tracker.leaf,
        ...(tracker.alsoFound.length ? { also: tracker.alsoFound } : {}) });
      const pc = savedOn?.(tracker.id) ?? null;
      const at = now().getTime(), listed = JSON.stringify(files);
      let state = seen.get(tracker.id);
      if (!state) {
        seen.set(tracker.id, state = { pending: null, read: null, reader: null, live: null, observation: null, observed: 0, liveAt: 0, liveFiles: null });
        const last = closed ? Date.parse((await readJson(join(folder, tracker.id, TRACKER_FILE)).catch(() => null))?.live?.observedAt ?? '') : NaN;
        state.liveAt = last || 0;
        if (files.every(file => file.modified <= last)) state.liveFiles = listed;
      }
      if (state.pc !== pc) { state.pc = pc; state.observed = 0; }
      if (!tracker.live || !observe) state.observation = null;
      else if (at - state.observed >= liveEvery) {
        state.observed = at;
        state.observation = await observe(tracker).catch(() => null);
      }
      const observation = state.observation;
      const live = observation ? JSON.stringify(observation.values) + '|' + Math.floor(Date.parse(observation.observedAt) / 60_000) : null;
      if (!files.length && !observation) continue;
      const held = Boolean(closed) && at - state.liveAt < (state.liveFiles === listed ? QUIET : SOON) && [null, reader].includes(state.reader) && !closed(tracker.id);
      if (held && !observation) continue;
      if (signature !== state.read) {
        const whole = mirrored && state.reader === reader;
        state.reader = reader;
        if (signature !== state.pending && !whole) { state.pending = signature; continue; }
      } else if (live === state.live) continue;
      state.read = signature;
      state.live = live;
      try {
        const result = await readTracker(tracker, files, observation, pc, held);
        if (result === null) { state.read = null; continue; }
        if (result.kept) { if (state.liveFiles !== listed) state.read = null; continue; }
        const { captured } = result;
        state.liveFiles = result.live ? listed : null;
        state.liveAt = result.live ? Date.parse(observation.observedAt) : 0;
        await updateIndex(tracker.id, { title: tracker.title, guide_tracker: tracker.id + '/' + TRACKER_FILE, status: 'ready',
          detail: null, look_alike: tracker.alike, captured_at_utc: captured, read_at_utc: now().toISOString() });
        results.push({ id: tracker.id, ok: true });
        await heard({ id: tracker.id, ok: true, files: tracker.copies, folder: tracker.saveFolder });
      } catch (error) {
        if (!files.length) { if (!state.waits) console.warn('Tracker ' + tracker.id + ' waits for the first save: ' + error.message); state.waits = true; continue; }
        await updateIndex(tracker.id, { title: tracker.title, status: 'error', detail: String(error.message).slice(0, 4_000),
          read_at_utc: now().toISOString() });
        results.push({ id: tracker.id, ok: false, error: error.message });
        await heard({ id: tracker.id, ok: false, error: error.message, files: tracker.copies ?? [], folder: tracker.saveFolder });
      }
      delete tracker.copies;
    }
    return results;
  }
  const pass = () => (scanning ??= scan().catch(() => []).finally(() => { scanning = null; }));
  return {
    scan: pass,
    start() { if (!timer) { timer = setInterval(pass, interval); timer.unref?.(); } return this; },
    async stop() { clearInterval(timer); timer = null; await scanning; },
  };
}
