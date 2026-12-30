// Gives the AI a map to look at, and shows the game's maps on a page.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { sameGame } from './checklists.mjs';
import { wordsIn } from './video-moments.mjs';
import { BoundedSources } from './research.mjs';

export const MAP_FILE = 'maps.json';
const REQUEST = /^[-*\s`]*maps?\s*[:·][\s`"]*(.+?)[`"\s]*$/iu;
const SHOWN = /^\/guide-maps\/([a-z0-9][a-z0-9-]{0,80})\/([a-z0-9][a-z0-9-]{0,120}\.(webp|png|jpg))$/u;
export const MOST_MAPS = 60;
const MOST_BYTES = 3_700_000;

export function splitMaps(lines) {
  const maps = [], rest = [];
  for (const line of lines) { const name = String(line).match(REQUEST)?.[1]; if (name) maps.push(name); else rest.push(line); }
  return { maps, rest };
}

export function pictureType(bytes) {
  const b = Buffer.from(bytes), text = b.toString('latin1', 0, 12);
  return b[0] === 0x89 && text.slice(1, 4) === 'PNG' ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' :
    text.startsWith('RIFF') && text.slice(8) === 'WEBP' ? 'image/webp' : /^GIF8[79]a/u.test(text) ? 'image/gif' : null;
}

export function findMap(maps, name) {
  const asked = [...new Set(wordsIn(name))], coded = asked.filter(word => /\d/u.test(word));
  let best = null;
  for (const map of maps) {
    const own = new Set(wordsIn(map.name));
    if (coded.some(word => !own.has(word))) continue;
    const both = asked.filter(word => own.has(word)).length, score = both / Math.max(1, asked.length) + both / Math.max(1, own.size) / 10;
    if (both && score >= 0.5 && score > (best?.score ?? 0)) best = { score, map };
  }
  return best?.map ?? null;
}

export function moreMaps(maps, name, chosen) {
  const asked = [...new Set(wordsIn(name))];
  return maps.filter(map => map !== chosen && asked.length && asked.every(word => wordsIn(map.name).includes(word))).map(map => map.name);
}

export function mapShelf(folder) {
  const kept = new Map();
  const read = async (path, game) => {
    const modified = await stat(path).then(info => info.mtimeMs, () => null);
    if (modified === null) return null;
    if (kept.get(path)?.modified !== modified) {
      let shelf = null;
      try { shelf = { ...JSON.parse(await readFile(path, 'utf8')), folder: game }; if (!Array.isArray(shelf.maps)) throw Error('no "maps"'); }
      catch (error) { console.warn('The maps in ' + path + ' can\'t be used: ' + error.message); shelf = null; }
      kept.set(path, { modified, shelf });
    }
    return kept.get(path).shelf;
  };
  return {
    async of(title) {
      const names = await readdir(folder).catch(() => []);
      for (const shelf of await Promise.all(names.map(name => read(join(folder, name, MAP_FILE), name)))) if (shelf?.maps.length && sameGame(title, shelf.game)) return shelf;
      return null;
    },
    picture: (shelf, map) => map.file ? readFile(join(folder, shelf.folder, 'maps', map.file)).catch(() => null) : null,
    asset(url) { const found = String(url).match(SHOWN); return found ? [join(folder, found[1], 'maps', found[2]), 'image/' + found[3].replace('jpg', 'jpeg')] : null; },
  };
}

export const mapsTold = shelf => shelf ? { maps: shelf.maps.length, named: shelf.maps.slice(0, 3).map(map => map.name) } : null;

export async function lookAtMaps(names, { shelf = null, maps = null, findPictures = null, fetcher = fetch, publicHost, signal } = {}) {
  const sources = new BoundedSources(fetcher, { limit: names.length * 2 + 4, ...(publicHost ? { publicHost } : {}) });
  const found = await Promise.all(names.slice(0, MOST_MAPS).map(async asked => {
    const web = asked.match(/https:\/\/[^\s)>\]"`]+/u)?.[0];
    try {
      if (!web) {
        const map = shelf && findMap(shelf.maps, asked);
        if (!map) return { asked, said: 'No map with that name was made for this game.' };
        const bytes = await maps.picture(shelf, map), more = moreMaps(shelf.maps, asked, map);
        return { asked, bytes, said: { map: map.name, ...(bytes ? { show: '/guide-maps/' + shelf.folder + '/' + map.file } : {}), about: map.text, ...(more.length ? { 'other maps with this name': more } : {}) } };
      }
      const name = asked.replace(web, '').replace(/[[\]()|]/gu, ' ').replace(/\s+/gu, ' ').trim() || 'Map';
      const address = (await findPictures?.('![' + name + '](' + web + ')', { signal }))?.match(/^!\[.*\]\((https:\/\/[^)\s]+)\)$/u)?.[1];
      if (!address) return { asked, said: 'No picture with that name was found on that page.' };
      const page = await sources.get(address, { kind: 'binary', robots: true, open: true, limit: MOST_BYTES, timeoutMs: 20_000, signal });
      return { asked, bytes: page.bytes, said: { map: name, show: address } };
    } catch (error) { signal?.throwIfAborted(); return { asked, said: 'That map could not be opened (' + String(error?.message ?? error).slice(0, 200) + ').' }; }
  }));
  const told = {}, pictures = [];
  for (const { asked, bytes, said } of found) {
    const type = bytes && bytes.length <= MOST_BYTES ? pictureType(bytes) : null;
    if (type) pictures.push({ name: said.map, type, data: Buffer.from(bytes).toString('base64') });
    told[asked] = typeof said === 'string' ? said : { ...said, picture: type ? 'picture ' + pictures.length + ' below' : 'can\'t be shown to you' };
  }
  for (const asked of names.slice(MOST_MAPS)) told[asked] = 'Too many at once: ask for this one again.';
  return { told, pictures };
}
