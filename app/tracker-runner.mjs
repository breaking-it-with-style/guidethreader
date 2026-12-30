// Runs one tracker in a process of its own, and says what a tracker may and may not do.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { readLayout, TRACKER_LAYOUT } from './tracker-layout.mjs';

const SANDBOX = fileURLToPath(new URL('./tracker-sandbox.mjs', import.meta.url));
const KRAKEN_PATH = new URL('../.dependencies/trackers/ooz-2.0.0.wasm', import.meta.url);
const KRAKEN_HASH = 'be3ceea0fc7b4a9ea24715781ea55de9645964a8f2347a1b06c0c859a2eb4bcd';

async function krakenDependency() {
  const wasm = await readFile(KRAKEN_PATH);
  if (wasm.length !== 92143 || createHash('sha256').update(wasm).digest('hex') !== KRAKEN_HASH)
    throw new Error('The installed Kraken decoder does not match the supported version.');
  return wasm.toString('base64');
}
const FORBIDDEN = /\b(?:import|require|process|globalThis|constructor|prototype|__proto__|prepareStackTrace|captureStackTrace|eval|Function|Reflect|Proxy|WebAssembly|Atomics|SharedArrayBuffer)\b/u;

export const READER_RULES = 'A reader is plain JavaScript that defines function read(files, tools) and returns the layout object. ' +
  'files maps each save file name to a Uint8Array, newest first: the first file is the one the game wrote last, so read the player\'s current progress from it unless the format says otherwise. tools has inflate, inflateRaw, gunzip, brotli (bytes in, bytes out), ' +
  'hash(algorithm, bytes), decrypt({algorithm: "aes-256-cbc" etc., key, iv, data, padding}) and text(bytes, encoding). ' +
  'For a tracker with a "live" block, tools.live is {observedAt, program, values} read from the running game, or null when the game is not running: ' +
  'when its values identify the loaded slot, read that slot\'s file and return live: {slot: "<that slot>"} with the layout; otherwise read the newest save and return no live block. ' +
  'Put values seen only in the running game, not yet saved, under state.live, never into done marks. ' +
  'There is no import, require, process, network or file access, and these words may not appear: ' + FORBIDDEN.source.replace(/\\b|\(\?:|\)/gu, '').replaceAll('|', ', ') + '.';

export function readerProblem(source) {
  if (typeof source !== 'string' || !source.trim()) return 'The reader is empty.';
  const word = source.match(FORBIDDEN)?.[0];
  if (word) return 'The reader uses "' + word + '", which readers may not use.';
  if (!/\bfunction\s+read\s*\(/u.test(source)) return 'The reader must define function read(files, tools).';
  return null;
}

export const EXAMPLE_RULES = 'A test-save builder is plain JavaScript that defines function example(tools) and returns an object ' +
  'mapping each save file name to a Uint8Array: a small save built exactly as the researched format says, with a few things ' +
  'done and a few not. Besides the reader tools, tools has encode(text, encoding), gzip, deflate, deflateRaw (bytes in, ' +
  'bytes out) and encrypt({algorithm, key, iv, data, padding}). The same rules and forbidden words apply as for readers.';

export function exampleProblem(source) {
  if (typeof source !== 'string' || !source.trim()) return 'The test-save builder is empty.';
  const word = source.match(FORBIDDEN)?.[0];
  if (word) return 'The test-save builder uses "' + word + '", which it may not use.';
  if (!/\bfunction\s+example\s*\(/u.test(source)) return 'The test-save builder must define function example(tools).';
  return null;
}

async function sandbox(request, { timeoutMs, maxOutput }) {
  const child = spawn(process.execPath, ['--permission', '--disallow-code-generation-from-strings', '--max-old-space-size=2048', SANDBOX],
    { env: {}, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const output = [];
  let size = 0, overflow = false;
  child.stdout.on('data', chunk => {
    size += chunk.length;
    if (size > maxOutput) { overflow = true; child.kill(); } else output.push(chunk);
  });
  const timer = setTimeout(() => child.kill(), timeoutMs);
  const finished = new Promise(resolve => { child.on('close', resolve); child.on('error', resolve); });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(request));
  await finished;
  clearTimeout(timer);
  if (overflow) return { ok: false, error: 'The script produced too much output.' };
  try { return JSON.parse(Buffer.concat(output).toString('utf8')); } catch { return { ok: false, error: 'The script stopped without an answer (time limit or crash).' }; }
}

export async function runExample({ source, timeoutMs = 180_000, maxOutput = 300 * 1024 * 1024 }) {
  const problem = exampleProblem(source);
  if (problem) return { ok: false, error: problem };
  const answer = await sandbox({ source, files: [], entry: 'example' }, { timeoutMs, maxOutput });
  if (!answer.ok) return { ok: false, error: answer.error };
  return { ok: true, files: answer.files.map(file => ({ name: file.name, bytes: Buffer.from(file.base64, 'base64') })) };
}

const folderName = value => typeof value === 'string' && value.length <= 255 && !/[\\/:\0]/u.test(value) && value.trim() && !/^\.+$/u.test(value);

export async function runReader({ source, files, kraken = false, live = null, folderLeaf, timeoutMs = 180_000, maxOutput = 300 * 1024 * 1024 }) {
  const problem = readerProblem(source);
  if (problem) return { ok: false, error: problem };
  if (folderLeaf !== undefined && folderLeaf !== null && !folderName(folderLeaf))
    return { ok: false, error: 'The save folder\'s name given to the reader is not a single folder name.' };
  const hide = text => typeof folderLeaf === 'string' ? String(text).replaceAll(folderLeaf, '[save folder]') : text;
  let codec;
  if (kraken) {
    try { codec = await krakenDependency(); }
    catch (error) { return { ok: false, error: error.code === 'ENOENT' ? 'This tracker needs the Kraken decoder installed on the tracker host.' : error.message }; }
  }
  const answer = await sandbox({ source, codec, live, ...(folderLeaf !== undefined ? { folderLeaf } : {}),
    files: files.map(file => ({ name: file.name, base64: Buffer.from(file.bytes).toString('base64') })) }, { timeoutMs, maxOutput });
  if (!answer.ok) return { ok: false, error: hide(answer.error) };
  if (typeof folderLeaf === 'string' && String(answer.text).includes(folderLeaf))
    return { ok: false, error: 'The reader\'s answer included the save folder\'s name, which a tracker may not show.' };
  let data;
  try { data = JSON.parse(answer.text); } catch { return { ok: false, error: 'The reader returned something that is not JSON.' }; }
  const layout = readLayout(data);
  if (!layout) return { ok: false, error: 'The reader did not return the shared tracker layout (it needs layout "' + TRACKER_LAYOUT + '" and game.title).' };
  return { ok: true, layout, data, dropped: droppedRows(data, layout) };
}

function droppedRows(data, layout) {
  const lists = Array.isArray(data.lists) ? data.lists : [], totals = Array.isArray(data.totals) ? data.totals : [];
  const items = lists.reduce((sum, list) => sum + (Array.isArray(list?.items) ? list.items.length : 0), 0);
  const kept = layout.lists.reduce((sum, list) => sum + list.items.length, 0);
  const problems = [];
  if (lists.length > layout.lists.length) problems.push((lists.length - layout.lists.length) + ' of ' + lists.length +
    ' lists (each needs a unique key, a title, a shape of find, count, make, progress or score, and at least one valid item)');
  if (items > kept) problems.push((items - kept) + ' of ' + items + ' items (each needs a unique key, a name and done as true or false)');
  if (totals.length > layout.totals.length) problems.push((totals.length - layout.totals.length) + ' of ' + totals.length +
    ' totals (each needs a key, whole-number done and total, total above 0 and done no more than total)');
  return problems;
}