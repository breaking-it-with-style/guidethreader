// Looks for a finished save to test a new tracker with. Belongs to the Build tracker button.
import { inflateRawSync } from 'node:zlib';
import { BoundedSources } from './research.mjs';

const MAX_DOWNLOAD = 300 * 1024 * 1024;
const MAX_UNPACKED = 512 * 1024 * 1024;

export const savePattern = text => {
  const parts = String(text).split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&'));
  return new RegExp('^' + parts.join('.*') + '$', 'iu');
};

export function unzip(bytes, { maxFiles = 400, maxTotal = MAX_UNPACKED } = {}) {
  const data = Buffer.from(bytes);
  if (data.length < 22 || data.readUInt32LE(0) !== 0x04034b50) return null;
  let end = -1;
  for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 65_535); at--)
    if (data.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  if (end < 0) return null;
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16), total = 0;
  const files = [];
  for (let n = 0; n < count && files.length < maxFiles; n++) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) break;
    const flags = data.readUInt16LE(at + 8), method = data.readUInt16LE(at + 10);
    const packed = data.readUInt32LE(at + 20), size = data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28), extra = data.readUInt16LE(at + 30), comment = data.readUInt16LE(at + 32);
    const local = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + nameLength).toString(flags & 0x800 ? 'utf8' : 'latin1');
    at += 46 + nameLength + extra + comment;
    if (flags & 1 || name.endsWith('/') || ![0, 8].includes(method) || total + size > maxTotal) continue;
    if (local + 30 > data.length || data.readUInt32LE(local) !== 0x04034b50) continue;
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const body = data.subarray(start, start + packed);
    let out;
    try { out = method === 0 ? Buffer.from(body) : inflateRawSync(body, { maxOutputLength: Math.max(1, size) }); } catch { continue; }
    if (out.length !== size) continue;
    total += size;
    files.push({ name: name.split(/[\\/]/u).at(-1), path: name, bytes: out });
  }
  return files;
}

export async function fetchSampleSave(offers, saveFiles, { fetcher = fetch, publicHost, signal, tried = [] } = {}) {
  const patterns = saveFiles.map(savePattern);
  const sources = new BoundedSources(fetcher, { limit: 16, ...(publicHost ? { publicHost } : {}) });
  for (const offer of offers.slice(0, 6)) {
    const link = URL.parse(String(offer?.url ?? '').trim());
    if (!link || link.protocol !== 'https:') { tried.push({ url: String(offer?.url ?? ''), problem: 'not an https link' }); continue; }
    try {
      const got = await sources.get(link, { signal, kind: 'binary', open: true, robots: true, limit: MAX_DOWNLOAD, timeoutMs: 180_000 });
      const name = decodeURIComponent(new URL(got.url).pathname.split('/').at(-1) ?? '');
      const unpacked = unzip(got.bytes) ?? [{ name, bytes: got.bytes }];
      const matched = unpacked.filter(file => patterns.some(test => test.test(file.name)));
      if (!matched.length) { tried.push({ url: link.href, problem: 'no file matching ' + saveFiles.join(', ') }); continue; }
      const files = [...new Map(matched.map(file => [file.name, file])).values()].slice(0, 20)
        .map((file, index) => ({ name: file.name, bytes: file.bytes, modified: -index }));
      return { url: link.href, title: String(offer.title ?? '').slice(0, 160), version: String(offer.version ?? '').slice(0, 120),
        complete: offer.complete === true, files };
    } catch (error) {
      signal?.throwIfAborted();
      tried.push({ url: link.href, problem: error.code ?? 'download_failed' });
    }
  }
  return null;
}
