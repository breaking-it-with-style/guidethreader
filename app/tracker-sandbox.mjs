// The locked room a tracker runs in: no network, no files, only the save it was handed.
import { createContext, runInContext, Script } from 'node:vm';
import { brotliDecompressSync, deflateRawSync, deflateSync, gunzipSync, gzipSync, inflateRawSync, inflateSync } from 'node:zlib';
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
const page = 65536;
const maxMemory = 32 * 1024 * 1024;
const maxBlock = 256 * 1024;
const maxPacked = 280 * 1024;

function createKrakenDecoder(wasm) {
  let memory;
  const imports = { a: {
    a(requested) {
      if (!memory || requested < 0 || requested > maxMemory) return 0;
      if (requested > memory.buffer.byteLength)
        memory.grow(Math.ceil((requested - memory.buffer.byteLength) / page));
      return 1;
    },
    b(target, source, length) {
      const bytes = new Uint8Array(memory.buffer);
      if (Math.min(target, source, length) < 0 ||
        target + length > bytes.length || source + length > bytes.length)
        throw new Error('Invalid decoder memory range.');
      bytes.copyWithin(target, source, source + length);
    },
  } };
  const instance = new WebAssembly.Instance(new WebAssembly.Module(wasm), imports).exports;
  const {c: heap, d: initialize, e: allocate, f: release, g: decode} = instance;
  memory = heap;
  if (memory.buffer.byteLength > maxMemory) throw new Error('Decoder exceeds its memory limit.');
  initialize();
  return (input, expanded) => {
    if (!Number.isSafeInteger(expanded) || expanded < 1 || expanded > maxBlock ||
      !input.length || input.length > maxPacked) throw new Error('Invalid Kraken block size.');
    const source = allocate(input.length);
    let target;
    try {
      target = allocate(expanded + 64);
      if (!source || !target) throw new Error('The decoder could not reserve its buffers.');
      new Uint8Array(memory.buffer).set(input, source);
      if (decode(source, input.length, target, expanded) !== expanded)
        throw new Error('The Kraken block did not decode to its declared size.');
      return new Uint8Array(memory.buffer).slice(target, target + expanded);
    } finally {
      if (target) release(target);
      if (source) release(source);
    }
  };
}

for (const name of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest', 'navigator']) {
  try { delete globalThis[name]; } catch {   }
}
const reply = value => process.stdout.write(JSON.stringify(value));
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
let request;
try { request = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { reply({ ok: false, error: 'The request could not be read.' }); process.exit(0); }

const context = createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false }, microtaskMode: 'afterEvaluate' });
const inside = bytes => {
  const array = runInContext('new Uint8Array(' + Number(bytes.length) + ')', context);
  array.set(bytes);
  return array;
};
const bytesOf = value => {
  if (!value || typeof value.length !== 'number' || value.length > 512 * 1024 * 1024) throw new Error('Expected bytes.');
  return Buffer.from(Uint8Array.from(value));
};
const wrapped = fn => (...args) => {
  try { return fn(...args); } catch (error) { throw String(error?.message ?? 'Helper failed.').slice(0, 4_000); }
};
const tools = {
  inflate: wrapped(data => inside(inflateSync(bytesOf(data)))),
  inflateRaw: wrapped(data => inside(inflateRawSync(bytesOf(data)))),
  gunzip: wrapped(data => inside(gunzipSync(bytesOf(data)))),
  brotli: wrapped(data => inside(brotliDecompressSync(bytesOf(data)))),
  hash: wrapped((algorithm, data) => {
    if (!['md5', 'sha1', 'sha256', 'sha512'].includes(algorithm)) throw new Error('Unsupported hash.');
    return createHash(algorithm).update(bytesOf(data)).digest('hex');
  }),
  decrypt: wrapped(({ algorithm, key, iv = null, data, padding = true }) => {
    if (!/^aes-(?:128|192|256)-(?:ecb|cbc|ctr|cfb|ofb)$/u.test(algorithm)) throw new Error('Unsupported cipher.');
    const decipher = createDecipheriv(algorithm, bytesOf(key), iv === null ? null : bytesOf(iv));
    decipher.setAutoPadding(Boolean(padding));
    return inside(Buffer.concat([decipher.update(bytesOf(data)), decipher.final()]));
  }),
  text: wrapped((data, encoding = 'utf-8') => {
    if (!['utf-8', 'utf-16le', 'latin1'].includes(encoding)) throw new Error('Unsupported text encoding.');
    return new TextDecoder(encoding).decode(bytesOf(data));
  }),
  encode: wrapped((value, encoding = 'utf-8') => {
    if (!['utf-8', 'utf-16le', 'latin1'].includes(encoding)) throw new Error('Unsupported text encoding.');
    return inside(Buffer.from(String(value), encoding === 'utf-8' ? 'utf8' : encoding));
  }),
  gzip: wrapped(data => inside(gzipSync(bytesOf(data)))),
  deflate: wrapped(data => inside(deflateSync(bytesOf(data)))),
  deflateRaw: wrapped(data => inside(deflateRawSync(bytesOf(data)))),
  encrypt: wrapped(({ algorithm, key, iv = null, data, padding = true }) => {
    if (!/^aes-(?:128|192|256)-(?:ecb|cbc|ctr|cfb|ofb)$/u.test(algorithm)) throw new Error('Unsupported cipher.');
    const cipher = createCipheriv(algorithm, bytesOf(key), iv === null ? null : bytesOf(iv));
    cipher.setAutoPadding(Boolean(padding));
    return inside(Buffer.concat([cipher.update(bytesOf(data)), cipher.final()]));
  }),
};
try {
  if (request.codec && request.entry !== 'example') {
    const decode = createKrakenDecoder(Buffer.from(request.codec, 'base64'));
    tools.kraken = wrapped((data, size) => {
      if (!(ArrayBuffer.isView(data)) || data.byteLength > 280 * 1024) throw new Error('Invalid compressed block.');
      return inside(decode(bytesOf(data), size));
    });
  }
  const frozen = runInContext('((helpers, live, leaf) => { const own = {}; for (const key of Object.keys(helpers)) own[key] = (...args) => helpers[key](...args); ' +
    'own.live = live === null ? null : (function freeze(value) { if (value && typeof value === "object") { for (const key of Object.keys(value)) freeze(value[key]); Object.freeze(value); } return value; })(JSON.parse(live)); ' +
    'if (leaf !== undefined) own.sourceFolderLeaf = leaf; return Object.freeze(own); })', context);
  const live = request.entry !== 'example' && request.live && typeof request.live === 'object' ? JSON.stringify(request.live) : null;
  const leaf = request.entry === 'example' || !('folderLeaf' in request) ? undefined : typeof request.folderLeaf === 'string' ? request.folderLeaf : null;
  context.__tools = frozen(tools, live, leaf);
  const files = runInContext('Object.create(null)', context);
  for (const file of request.files ?? []) files[String(file.name)] = inside(Buffer.from(String(file.base64), 'base64'));
  context.__files = runInContext('(files => Object.freeze(files))', context)(files);
  new Script(String(request.source), { filename: 'reader.js' }).runInContext(context, { timeout: 150_000 });
  if (request.entry === 'example') {
    const made = runInContext('example(__tools)', context, { timeout: 150_000 });
    if (!made || typeof made !== 'object') throw new Error('example(tools) must return an object of file names and bytes.');
    const files = Object.keys(made).slice(0, 5_000).map(name => ({ name: String(name).slice(0, 2_000), base64: bytesOf(made[name]).toString('base64') }));
    if (!files.length) throw new Error('example(tools) returned no files.');
    reply({ ok: true, files });
  } else {
    const text = runInContext('JSON.stringify(read(__files, __tools))', context, { timeout: 150_000 });
    if (typeof text !== 'string') throw new Error('The reader returned nothing.');
    reply({ ok: true, text });
  }
} catch (error) {
  reply({ ok: false, error: String(typeof error === 'string' ? error : error?.message ?? 'The reader failed.').slice(0, 4_000) });
}
