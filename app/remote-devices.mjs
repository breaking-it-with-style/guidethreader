// What the server knows about each PC with a helper: its games, its saves, its trackers.
import { appendFile, mkdir, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { demand } from '../base/contracts.mjs';
import { cleanReport, remoteGameDevice } from './game-devices.mjs';
import { matcher, MAX_SAVE_BYTES, readLatestSave } from './save-files.mjs';
import { liveProblemKey } from './checklists.mjs';
import { liveSpec, memoryReads, MEMORY_LIMITS, moduleNames } from './live-observer.mjs';
import { programName } from './tracker-programs.mjs';

const LIVE_MS = 90_000;
const liveValue = value => value === null || typeof value === 'boolean' || Number.isFinite(value) ||
  typeof value === 'string' && value.length <= 8_192;

const reportKey = profile => 'guide.device.' + profile;
const savedKey = (profile, tracker) => 'guide.device.saved.' + profile + '.' + tracker;
const sentKey = (profile, tracker, device) => savedKey(profile, tracker) + (device ? '.on.' + device : '');
const fromKey = (profile, tracker) => savedKey(profile, tracker) + '.from';
const leafKey = (profile, tracker) => savedKey(profile, tracker) + '.folder';
const folderLeaf = value => value === undefined || value === null || fileName(value);
const ONLINE_MS = 3 * 60_000;
const trackerId = /^[a-z0-9][a-z0-9-]{0,80}$/u;
const fileName = name => typeof name === 'string' && /^[^\\/:*?"<>|\u0000-\u001f]{1,255}$/u.test(name) &&
  !/[. ]$/u.test(name) && !/^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/iu.test(name);
const chunkBytes = 3 * 1024 * 1024;
const ALSO_LIMIT = 200;
export const alsoName = (tracker, part) => tracker + '.also-' + part;
const windowsPath = path => typeof path === 'string' && /^[A-Za-z]:\\/u.test(path);
const namePatterns = files => Array.isArray(files) && files.length > 0 && files.every(name => typeof name === 'string' && name.trim());
function alsoGroups(save) {
  return (Array.isArray(save?.also) ? save.also : []).slice(0, ALSO_LIMIT).map(group =>
    Array.isArray(group?.folders) && group.folders.length && group.folders.every(windowsPath) && namePatterns(group.files)
      ? { folders: group.folders, files: group.files } : null);
}

export async function handMadeTrackers(folder, builds) {
  const taken = new Set(builds.map(row => row?.tracker));
  const found = [];
  for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || !trackerId.test(entry.name) || taken.has(entry.name)) continue;
    const config = await readFile(join(folder, entry.name, 'tracker.json'), 'utf8')
      .then(text => JSON.parse(text.replace(/^﻿/u, '')), () => null);
    const folders = config?.device?.folders, files = config?.save?.files;
    if (!Array.isArray(folders) || !folders.length || !folders.every(windowsPath) || !namePatterns(files)) continue;
    const live = liveSpec(config.live), also = alsoGroups(config.save);
    const follower = programName(config.program) ?? programName(config.live?.follower);
    found.push({ tracker: entry.name, folders, saveFiles: files, ...(live ? { live } : {}), ...(also.length ? { also } : {}),
      ...(follower ? { program: follower } : {}) });
  }
  return found;
}

export function remoteDevices(db, { directory, now = Date.now, wait = 45_000, programs = null }) {
  const savesRoot = join(directory, 'player-saves');
  const mirror = (profile, tracker) => join(savesRoot, profile, tracker);
  const transfers = new Map();
  const live = new Map();
  const trouble = (key, reason) => {
    const setting = liveProblemKey(...key.split('\n')), kept = db.setting(setting);
    if (!reason) { if (kept) db.set(setting, null); return; }
    if (kept?.reason === reason && now() - kept.at < 60_000) return;
    if (kept?.reason !== reason) console.error('Live tracker ' + key.split('\n')[1] + ': ' + reason);
    db.set(setting, { at: now(), reason });
  };

  function report(profile) {
    const kept = db.setting(reportKey(profile));
    return kept?.apps ? kept : null;
  }
  const online = profile => {
    const kept = report(profile);
    return Boolean(kept && now() - kept.seen < ONLINE_MS);
  };
  const sent = (profile, tracker, device) => (device ? db.setting(sentKey(profile, tracker, device)) : null) ?? db.setting(savedKey(profile, tracker));
  async function wanted(profile, name, files, signature, { device = null, since = null }) {
    if (!device) return;
    const source = db.setting(fromKey(profile, name));
    if (since === null && (!source || source === device)) return;
    const kept = await readdir(mirror(profile, name), { withFileTypes: true }).catch(() => []);
    const times = await Promise.all(kept.filter(file => file.isFile()).map(file => stat(join(mirror(profile, name), file.name)).then(info => info.mtimeMs, () => 0)));
    const newest = Math.max(...files.map(file => Number(file.modified) || 0));
    if (newest > Math.max(0, ...times) && newest >= (since ?? 0)) return;
    if (typeof signature === 'string') db.set(sentKey(profile, name, device), signature.slice(0, 4_000_000));
    demand(false, 'device_save_old', 'The guide already has a newer save.', 409);
  }
  const elsewhere = (profile, tracker, device) => {
    const source = db.setting(fromKey(profile, tracker));
    return Boolean(device && source && source !== device);
  };
  async function replaceSave(profile,tracker,staged,signature,leaf=null,device=null){
    const folder = mirror(profile,tracker), previous=folder+'.previous';
    if(!await stat(folder).catch(error=>{
      if(error.code==='ENOENT')return null;
      throw error;
    })){
      await rename(previous,folder).catch(error=>{if(error.code!=='ENOENT')throw error;});
    }
    await rm(previous,{recursive:true,force:true});
    const replaced=await rename(folder,previous).then(()=>true,error=>{
      if(error.code==='ENOENT')return false;
      throw error;
    });
    try{
      await rename(staged,folder);
    }catch(error){
      if(replaced)await rename(previous,folder);
      throw error;
    }
    const told=typeof signature==='string'?signature.slice(0,4_000_000):null;
    if(device)db.set(sentKey(profile,tracker,device),told);
    else db.set(savedKey(profile,tracker),told);
    if(device!==db.setting(fromKey(profile,tracker)))live.delete(profile+'\n'+tracker);
    db.set(fromKey(profile,tracker),device);
    db.set(leafKey(profile,tracker),leaf??null);
    if(replaced)await rm(previous,{recursive:true,force:true});
  }

  function slotFor(tracker,input,build){
    if(input.part===undefined||input.part===null)return {name:tracker,saveFiles:build.saveFiles};
    const group=Number.isSafeInteger(input.part)&&input.part>=1?build.also?.[input.part-1]:null;
    demand(group,'device_save','This tracker has no such group of files.',404);
    return {name:alsoName(tracker,input.part),saveFiles:group.files};
  }

  async function transfer(profile,tracker,input,build,who){
    const key=savedKey(profile,tracker), staged=mirror(profile,tracker)+'.transfer';
    const active=transfers.get(key);
    demand(!active?.busy,'device_save_busy','A save copy is still being written. Try again shortly.',409);
    if(input.step==='start'){
      demand(Array.isArray(input.files)&&input.files.length>0&&input.files.length<=5_000,'device_save','The save had no usable files.');
      demand(folderLeaf(input.folderLeaf),'device_save','The save folder\'s name is invalid.');
      const patterns=(build.saveFiles??[]).map(matcher), names=new Set();
      const files=input.files.map(({name,size,modified})=>{
        demand(fileName(name)&&!names.has(name.toLowerCase())&&(!patterns.length||patterns.some(test=>test(name)))&&
          Number.isSafeInteger(size)&&size>=0&&Number.isFinite(modified)&&Math.abs(modified)<=8.64e15,
          'device_save','The save included an invalid file.');
        names.add(name.toLowerCase());
        return {name,size,modified,received:0};
      });
      demand(files.reduce((sum,file)=>sum+file.size,0)<=MAX_SAVE_BYTES,'device_save','The save is larger than a tracker can read.',413);
      await wanted(profile,tracker,files,input.signature,who);
      const next={id:randomUUID(),files,signature:input.signature,leaf:input.folderLeaf??null,busy:true};
      transfers.set(key,next);
      try{
        await rm(staged,{recursive:true,force:true});
        await mkdir(staged,{recursive:true});
        for(const file of files)await writeFile(join(staged,file.name),'');
        return {transfer:next.id};
      }catch(error){transfers.delete(key);throw error;}
      finally{next.busy=false;}
    }
    demand(active&&active.id===input.transfer,'device_save','Start the save copy again.',409);
    active.busy=true;
    try{
      if(input.step==='append'){
        const file=Number.isSafeInteger(input.index)&&active.files[input.index];
        const data=input.data;
        demand(file&&file.received===input.offset&&typeof data==='string'&&data.length<=chunkBytes/3*4&&
          /^[A-Za-z0-9+/]+={0,2}$/u.test(data),'device_save','One part of the save copy could not be read.');
        const bytes=Buffer.from(data,'base64');
        demand(bytes.length>0&&bytes.toString('base64')===data&&file.received+bytes.length<=file.size,
          'device_save','One part of the save copy could not be read.');
        await appendFile(join(staged,file.name),bytes);
        file.received+=bytes.length;
        return {received:file.received};
      }
      demand(input.step==='finish'&&active.files.every(file=>file.received===file.size),'device_save','The save copy is incomplete.',409);
      for(const file of active.files){
        const modified=new Date(file.modified);
        await utimes(join(staged,file.name),modified,modified);
      }
      await replaceSave(profile,tracker,staged,active.signature,active.leaf,who.device);
      transfers.delete(key);
      return {stored:active.files.length};
    }finally{active.busy=false;}
  }
  return {
    trackerFolder: profile => join(directory, 'player-trackers', profile),
    mirror,
    savedOn: (profile, tracker) => db.setting(fromKey(profile, tracker)) ?? null,
    folderLeaf: (profile, tracker) => db.setting(leafKey(profile, tracker)) ?? null,
    device(profile) {
      const kept = report(profile);
      return kept ? remoteGameDevice(kept) : null;
    },
    online,
    store(profile, raw) {
      const clean = cleanReport(raw);
      db.set(reportKey(profile), { ...clean, seen: now() });
      return clean;
    },
    places: report,
    watched(profile, builds, { device = null } = {}) {
      return builds.filter(row => row?.tracker && Array.isArray(row.folders) && row.folders.length && Array.isArray(row.saveFiles))
        .flatMap(row => [{ tracker: row.tracker, folders: row.folders, files: row.saveFiles, have: sent(profile, row.tracker, device),
          ...(row.live ? { live: row.live } : {}) },
        ...(row.also ?? []).flatMap((group, index) => group ? [{ tracker: row.tracker, part: index + 1, folders: group.folders,
          files: group.files, have: sent(profile, alsoName(row.tracker, index + 1), device) }] : [])]);
    },
    observed(profile, input, builds, { device = null } = {}) {
      const tracker = String(input.tracker ?? '');
      const build = builds.find(row => row?.tracker === tracker && row.live && !row.live.memory);
      demand(trackerId.test(tracker) && build, 'device_live', 'This game has no live tracker for you.', 404);
      if (elsewhere(profile, tracker, device)) return { kept: false };
      const seen = input.observation;
      const values = seen && typeof seen === 'object' && seen.values && typeof seen.values === 'object' && !Array.isArray(seen.values) ? seen.values : null;
      const kept = values ? Object.fromEntries(Object.keys(build.live.values).map(name => [name, liveValue(values[name]) ? values[name] ?? null : null])) : null;
      live.set(profile + '\n' + tracker, kept ? { observedAt: new Date(now()).toISOString(), program: build.live.program, values: kept } : null);
      return { kept: Boolean(kept) };
    },
    async memory(profile, input, builds, { device = null } = {}) {
      const tracker = String(input.tracker ?? '');
      const build = builds.find(row => row?.tracker === tracker && row.live?.memory && row.program);
      demand(programs && trackerId.test(tracker) && build, 'device_live', 'This game has no live tracker for you.', 404);
      if (elsewhere(profile, tracker, device)) return { reads: [], done: true };
      const key = profile + '\n' + tracker, folder = join(directory, 'player-trackers', profile, tracker);
      const about = { tracker: folder, state: join(folder, 'program') };
      const seen = input.seen;
      if (seen === null) {
        live.set(key, null); trouble(key, null);
        await programs.ask(build.program, { op: 'closed', ...about });
        return { reads: [], done: true };
      }
      demand(seen === undefined || Number.isSafeInteger(seen?.pid) && Number.isSafeInteger(seen.base) && typeof seen.build === 'string' &&
        (seen.modules === undefined || seen.modules && typeof seen.modules === 'object' && Object.values(seen.modules).every(row => row === null ||
          Number.isSafeInteger(row?.base) && typeof row.build === 'string')) &&
        Array.isArray(seen.blocks) && seen.blocks.length <= MEMORY_LIMITS.reads && seen.blocks.every(block => block === 0 || block === null || typeof block === 'string'),
      'device_live', 'What the game helper read could not be used.');
      const answer = await programs.ask(build.program, { op: 'memory', ...about, ...(seen ? { seen: { pid: seen.pid, base: seen.base,
        build: seen.build, token: String(seen.token ?? ''), blocks: seen.blocks, ...(seen.modules ? { modules: seen.modules } : {}) } } : {}) })
        .catch(error => { trouble(key, error.message); throw error; });
      const reads = memoryReads(answer.reads), modules = moduleNames(answer.modules ?? []);
      if (!reads || !modules) trouble(key, 'It asked for more of the game than one request may hold.');
      else if (answer.done) trouble(key, typeof answer.problem === 'string' && answer.problem ? answer.problem : null);
      demand(reads && modules, 'device_live', 'The tracker asked for more of the game than the helper may read.', 502);
      if (answer.done && answer.live) live.set(key, { observedAt: new Date(now()).toISOString(), program: build.live.program, values: { ...(answer.values ?? {}), revision: answer.revision } });
      else if (answer.done) live.delete(key);
      return { reads, ...(modules.length ? { modules } : {}), since: answer.since ?? null, done: answer.done === true };
    },
    observation(profile, tracker) {
      const seen = live.get(profile + '\n' + tracker);
      return seen && now() - Date.parse(seen.observedAt) < LIVE_MS ? seen : null;
    },
    closed: (profile, tracker) => live.get(profile + '\n' + tracker) === null,
    forget: (profile, tracker) => { live.delete(profile + '\n' + tracker); },
    async receive(profile, input, builds, { device = null, since = null } = {}) {
      const tracker = String(input.tracker ?? '');
      const build=builds.find(row=>row?.tracker===tracker);
      demand(trackerId.test(tracker) && build, 'device_save', 'This game has no tracker for you.', 404);
      const slot=slotFor(tracker,input,build);
      if(input.step)return transfer(profile,slot.name,input,slot,{device,since});
      const files = Array.isArray(input.files) ? input.files.slice(0, 5_000) : [];
      demand(files.length > 0, 'device_save', 'The save had no files.');
      demand(folderLeaf(input.folderLeaf), 'device_save', 'The save folder\'s name is invalid.');
      const patterns = (slot.saveFiles ?? []).map(matcher);
      demand(files.every(file => !patterns.length || patterns.some(test => test(String(file?.name ?? '')))),
        'device_save', 'The save included an invalid file.');
      const decoded = files.map(file => {
        demand(fileName(file?.name) &&
          typeof file.data === 'string' && Number.isFinite(file.modified), 'device_save', 'The save could not be read.');
        return { name: file.name, bytes: Buffer.from(file.data, 'base64'), modified: file.modified };
      });
      demand(decoded.reduce((sum, file) => sum + file.bytes.length, 0) <= MAX_SAVE_BYTES, 'device_save', 'The save is too large to copy.', 413);
      const key=savedKey(profile,slot.name), staged=mirror(profile,slot.name)+'.transfer';
      await wanted(profile,slot.name,decoded,input.signature,{device,since});
      demand(!transfers.get(key)?.busy,'device_save_busy','A save copy is still being written. Try again shortly.',409);
      transfers.set(key,{busy:true});
      try{
        await rm(staged,{recursive:true,force:true});
        await mkdir(staged,{recursive:true});
        for(const file of decoded){
          const path=join(staged,file.name);
          await writeFile(path,file.bytes);
          const at=new Date(file.modified);
          await utimes(path,at,at);
        }
        await replaceSave(profile,slot.name,staged,input.signature,input.folderLeaf??null,device);
        return {stored:decoded.length};
      }finally{
        transfers.delete(key);
      }
    },
    findSave(profile) {
      return async (folders, files, tracker) => {
        if (!trackerId.test(tracker ?? '')) return null;
        const folder = mirror(profile, tracker);
        const has = async () => (await readdir(folder).catch(() => [])).length > 0;
        for (const started = now(); !await has() && online(profile) && now() - started < wait;)
          await new Promise(done => setTimeout(done, 1000));
        return readLatestSave([folder], files);
      };
    },
  };
}
