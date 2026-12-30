// The helper: runs on the gaming PC and sends copies of saves to the app on a server. One PC doesn't need it.
import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { mkdir, open, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import { homedir, hostname } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deviceReport, localGameDevice, windowsKnownFolders, windowsLaunchers } from './game-devices.mjs';
import { windowsSteamRoots } from './tracker-local.mjs';
import { copies, latestSaves, matcher } from './save-files.mjs';
import { guideOrigin } from '../page/pairing-crypto.mjs';
import { memoryRounds, observe, windowsMemory } from './live-observer.mjs';
import { createRelay } from './device-relay.mjs';

export const helperPort = 18777;
export const helperProtocol = 'ggc-game-helper-v1';
const local = '127.0.0.1';
const chunkBytes=3*1024*1024;
const pollMs=1_000, longestWait=25_000;
export const saveSignature=found=>JSON.stringify([found.folder,found.files]);
export const sameSave=(have,signature)=>typeof have==='string'&&have===signature.slice(0,4_000_000);

async function readJSON(request, limit = 16 * 1024 * 1024) {
  let count = 0;
  const chunks = [];
  for await (const data of request) {
    count += data.length;
    if (count > limit) throw new Error('Too much data');
    chunks.push(data);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

function inside(path, roots) {
  if (typeof path !== 'string' || path.length > 4_000 || !isAbsolute(path) || /^[/\\]{2}/u.test(path)) return false;
  if (path.split(/[\\/]+/u).includes('..')) return false;
  const full = resolve(path).toLowerCase();
  return roots.some(root => full === root || full.startsWith(root + sep));
}

export const pickedList = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'GameGuideCreator', 'GameHelperData', 'picked.json');

function linkTarget({ address, at, key }, origin) {
  const url = new URL(String(address));
  const family = '.' + new URL(origin).hostname.split('.').slice(1).join('.');
  if (url.protocol !== 'https:' || !url.hostname.endsWith(family) || url.origin !== address || !/^[\w-]{43}$/u.test(key) ||
    isIP(at) !== 4 || !/^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/u.test(at)) throw new Error('Not a guide address.');
  return { address, at, key };
}
const sendTo = ({ address, at, key }, input) => new Promise((done, fail) => {
  const url = new URL(address), body = JSON.stringify(input);
  const request = httpsRequest({ host: at, port: url.port || 443, servername: url.hostname, method: 'POST', path: '/', timeout: 60_000,
    headers: { Host: url.host, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Authorization: 'Bearer ' + key } }, response => {
    const parts = [];
    response.on('data', part => parts.push(part));
    response.on('error', fail);
    response.on('end', () => {
      let data;
      try { data = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { data = {}; }
      if (response.statusCode === 200) return done(data);
      fail(Object.assign(new Error(data.error ?? 'The guide did not answer.'), { status: response.statusCode }));
    });
  });
  request.on('timeout', () => request.destroy(new Error('The guide took too long to answer.')));
  request.on('error', fail);
  request.end(body);
});

export async function startGameHelper({ port = helperPort, origin = guideOrigin, roots = windowsSteamRoots, folders = windowsKnownFolders, launchers = windowsLaunchers,
  label = 'Game helper on ' + hostname(), picked = pickedList, memory: testMemory = null, send: sendLink = sendTo } = {}) {
  if (new URL(origin).origin !== origin) throw new Error('The guide origin must be an exact site address.');
  const device = localGameDevice({ roots, folders, launchers });
  let memory = testMemory, rounds = null;
  const linkFile = join(dirname(picked), 'link.json');
  let link = null, player = null, relay = null, checked = 0;
  async function connect(wanted) {
    const answer = await sendLink(wanted, { op: 'hello' });
    if (typeof answer.player !== 'string') throw new Error('The guide did not answer.');
    relay?.stop();
    link = wanted; player = answer.player; checked = Date.now();
    const own = async (path, body = {}) => {
      const response = await fetch('http://' + local + ':' + server.address().port + path, { method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ protocol: helperProtocol, ...body }) });
      const result = await response.json();
      if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
      return result;
    };
    const api = async (op, body) => {
      try {
        const result = await sendLink(wanted, { ...body, op });
        checked = Date.now();
        return result;
      } catch (error) {
        if (error.status === 401 && link === wanted) { relay?.stop(); link = player = relay = null; await rm(linkFile, { force: true }); }
        throw error;
      }
    };
    relay = createRelay({ helper: own, api, pause: ms => new Promise(done => setTimeout(done, ms).unref()) });
    relay.start();
    return player;
  }
  async function resume() {
    const kept = await readFile(linkFile, 'utf8').then(text => linkTarget(JSON.parse(text), origin)).catch(() => null);
    while (kept && !link && server.listening) {
      try { await connect(kept); } catch (error) {
        if (error.status === 401) return rm(linkFile, { force: true });
        await new Promise(done => setTimeout(done, 20_000).unref());
      }
    }
  }
  const linked = () => link && Date.now() - checked < 2 * 60_000 ? player : null;
  const shown = async () => {
    const rows = JSON.parse(await readFile(picked, 'utf8').catch(() => '[]'));
    return Array.isArray(rows) ? rows.filter(path => typeof path === 'string' && isAbsolute(path)) : [];
  };
  const remember = async path => {
    const rows = [...(await shown()).filter(row => row.toLowerCase() !== path.toLowerCase()), path].slice(-5_000);
    await mkdir(dirname(picked), { recursive: true });
    await writeFile(picked + '.new', JSON.stringify(rows));
    await rename(picked + '.new', picked);
  };
  let listing = null;
  const list = (age = 10 * 60_000) => {
    if (!listing || Date.now() - listing.at > age) {
      const made = { at: Date.now(), report: roots().then(async steam => ({ steam, ...await deviceReport({ roots: async () => steam, folders, launchers }) })) };
      listing = made;
      made.report.catch(() => { if (listing === made) listing = null; });
    }
    return listing.report;
  };
  const installFolders = async () => Object.values((await list()).installs).filter(Boolean);
  const allowed = async age => {
    const report = await list(age);
    return [...Object.entries(report.places).filter(([name]) => name !== 'steamAccounts').map(([, path]) => path),
      ...report.steam, ...Object.values(report.installs), ...await shown()]
      .filter(path => typeof path === 'string' && isAbsolute(path)).map(path => resolve(path));
  };
  const saveRequest = async input => {
    const wanted = Array.isArray(input.folders) ? input.folders.slice(0, 20) : [];
    const files = (Array.isArray(input.files) ? input.files : []).slice(0, 12).filter(name => typeof name === 'string' && name.length <= 80 &&
      !/[\\/]/u.test(name));
    if (!wanted.length || !files.length) return null;
    let permitted = await allowed();
    const known = () => wanted.every(path => inside(path, permitted.map(root=>root.toLowerCase())));
    if (!known()) permitted = await allowed(30_000);
    if (!known()) return null;
    const canonical=await Promise.all(permitted.map(root=>realpath(root).catch(()=>null)));
    return { folders: wanted, files, permitted:canonical.filter(Boolean).map(root=>root.toLowerCase()) };
  };
  const server = createServer(async (request, response) => {
    const send = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      response.end(JSON.stringify(data));
    };
    try {
      if (request.socket.remoteAddress !== local || request.headers.host !== local + ':' + server.address().port)
        return send(403, { error: 'Open the guide on this computer.' });
      if (request.headers.origin !== origin) return send(403, { error: 'Only the guide may use the game helper.' });
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
      if (request.method === 'OPTIONS') {
        response.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type',
          'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600' });
        return response.end();
      }
      if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') return send(405, { error: 'Unsupported request.' });
      const input = await readJSON(request, request.url === '/memory' ? 128 * 1024 * 1024 : undefined);
      if (input.protocol !== helperProtocol) return send(400, { error: 'Update the game helper.' });
      if (request.url === '/hello') return send(200, { protocol: helperProtocol, label, chunks:true, live:true, memory:true, waits:true,
        link:true, linked: linked() });
      if (request.url === '/link') {
        let wanted;
        try { wanted = linkTarget(input, origin); } catch { return send(400, { error: 'This is not the guide\'s address.' }); }
        try { await connect(wanted); } catch { return send(502, { error: 'The guide can\'t be reached from this PC right now.' }); }
        await mkdir(dirname(linkFile), { recursive: true });
        await writeFile(linkFile, JSON.stringify(wanted), { mode: 0o600 });
        return send(200, { linked: player });
      }
      if (request.url === '/observe') {
        memory ??= windowsMemory();
        return send(200, { observation: await observe(input.live, await installFolders(), { memory }) });
      }
      if (request.url === '/memory') {
        rounds ??= memoryRounds({ memory: memory ??= windowsMemory() });
        return send(200, await rounds(input, await installFolders()));
      }
      if (request.url === '/saves') {
        const watches = [];
        for (const row of (Array.isArray(input.watches) ? input.watches : []).slice(0, 60)) {
          const asked = typeof row?.key === 'string' && row.key.length <= 120 ? await saveRequest(row) : null;
          if (asked) watches.push({ ...asked, key: row.key, have: row.have, seen: null });
        }
        const until = Date.now() + Math.min(longestWait, Math.max(0, Number(input.wait) || 0));
        for (let changed = [];;) {
          for (const watch of watches) {
            const found = await latestSaves(watch.folders, watch.files.map(matcher));
            const signature = found.files.length ? saveSignature(found) : null;
            if (signature && signature === watch.seen && !sameSave(watch.have, signature)) changed.push({ key: watch.key, folder: found.folder, files: found.files });
            watch.seen = signature;
          }
          if (changed.length || Date.now() >= until || response.destroyed) return send(200, { changed });
          await new Promise(done => setTimeout(done, Math.min(pollMs, Math.max(1, until - Date.now()))));
        }
      }
      if (request.url === '/games') {
        const { steam, ...report } = await list(60_000);
        return send(200, { label, ...report });
      }
      if (request.url === '/browse') return send(200, await device.browse(typeof input.path === 'string' && input.path ? input.path : null));
      if (request.url === '/recent') {
        const permitted = (await allowed()).map(root => root.toLowerCase());
        const extra = (Array.isArray(input.folders) ? input.folders.slice(0, 4) : []).filter(path => inside(path, permitted));
        return send(200, { folders: await device.recent(extra) });
      }
      if (request.url === '/pick') {
        const chosen = typeof input.file === 'string' ? await device.program(input.folder, input.file)
          : { folder: input.folder, names: (await device.browse(typeof input.folder === 'string' && input.folder ? input.folder : '-')).files.map(file => file.name) };
        await remember(resolve(chosen.folder));
        return send(200, chosen);
      }
      if (request.url === '/latest' || request.url === '/read' || request.url === '/part') {
        const asked = await saveRequest(input);
        if (!asked) return send(403, { error: 'The game helper reads only the folders games keep saves in.' });
        const found = await latestSaves(asked.folders, asked.files.map(matcher));
        const canonical=found.folder?await realpath(found.folder):null;
        if(canonical&&!inside(canonical,asked.permitted))return send(403,{error:'The save is outside the approved folder.'});
        if (request.url === '/latest') return send(200, { folder: found.folder, files: found.files });
        if (request.url === '/part') {
          const file=found.files.find(row=>row.name===input.name&&row.size===input.size&&row.modified===input.modified);
          if(!file||found.folder!==input.folder||!Number.isSafeInteger(input.offset)||input.offset<0||input.offset>=file.size)
            return send(409,{error:'That save changed before it finished copying.'});
          const path=await realpath(join(canonical,file.name));
          if(!inside(path,asked.permitted))return send(403,{error:'The save is outside the approved folder.'});
          const handle=await open(path,'r');
          try{
            const length=Math.min(chunkBytes,file.size-input.offset);
            const buffer=Buffer.alloc(length);
            const read=await handle.read(buffer,0,length,input.offset);
            const latest=await handle.stat();
            if(read.bytesRead!==length||latest.size!==file.size||latest.mtimeMs!==file.modified)
              return send(409,{error:'That save changed before it finished copying.'});
            return send(200,{data:buffer.toString('base64')});
          }finally{await handle.close();}
        }
        const save = canonical?await copies(canonical,found.files).catch(error => {
          if (error.code === 'save_too_large') return { tooLarge: true };
          throw error;
        }):null;
        if (save?.tooLarge) return send(413, { error: 'This game\'s save is larger than the guide can copy.' });
        return send(200, save ? { folder: found.folder, files: save.map(file => ({ name: file.name, modified: file.modified,
          data: file.bytes.toString('base64') })) } : { folder: null, files: [] });
      }
      send(404, { error: 'This helper action is unavailable.' });
    } catch (error) {
      if (response.headersSent) return response.end();
      if (error?.code === 'device_folder' || error?.code === 'device_program') return send(error.status ?? 400, { error: error.message });
      send(400, { error: 'The game helper could not read this request.' });
    }
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(port, local, done); });
  void resume();
  return { port: server.address().port, close: () => new Promise(done => { relay?.stop(); memory?.close?.(); server.close(done); server.closeAllConnections(); }) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await startGameHelper();
    console.log('The game helper is running. Your guide can now see this PC\'s games.');
  } catch (error) {
    console.error(error?.code === 'EADDRINUSE' ? 'The game helper is already running.' : 'The game helper could not start.');
    process.exitCode = 1;
  }
}
