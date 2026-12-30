// Finds the second in a video at which something is shown, out of the chapters the uploader wrote.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { sameGame } from './checklists.mjs';

export const VIDEO_FILE = 'videos.json';
const REQUEST = /^[-*\s`]*videos?\s*[:·][\s`"]*(.+?)[`"\s]*$/iu;

export const seconds = time => String(time).split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
export function clock(at) {
  const h = Math.floor(at / 3600), m = Math.floor(at / 60) % 60, s = String(at % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + s : m + ':' + s;
}

const TIME = /(?<![\d:.])(?:\d{1,2}:)?\d{1,2}:[0-5]\d(?![\d:])/gu;
export function momentsIn(description) {
  const found = [];
  for (const raw of String(description ?? '').split('\n')) {
    const line = raw.replace(/https?:\/\/\S+/gu, ' ').replace(/((?:\d{1,2}:)?\d{1,2}:[0-5]\d)\s*[-–—]+\s*(?:\d{1,2}:)?\d{1,2}:[0-5]\d/gu, '$1');
    const times = line.match(TIME);
    if (!times) continue;
    const what = line.replace(TIME, ' ').replace(/\(\s*\)|\[\s*\]/gu, ' ').replace(/(?:\s*,)+(?=\s|$)/gu, ' ').replace(/\s+/gu, ' ')
      .replace(/^[\s\-–—|:•.,>]+|[\s\-–—|:•,>*]+$/gu, '')
      .replace(/^\d+\.\s+/u, '').trim();
    if (!/\p{L}|\d/u.test(what)) continue;
    times.forEach((time, n) => found.push([seconds(time), times.length > 1 ? what + ', ' + (n + 1) + ' of ' + times.length : what]));
  }
  return found;
}

const EMPTY = new Set('a an and at by for from how in into is it of on or the to with all every each get getting where video location locations guide walkthrough'.split(' '));
const NUMERALS = { ii: '2', iii: '3', iv: '4', vi: '6', vii: '7', viii: '8', ix: '9' };
export const wordsIn = text => (String(text ?? '').normalize('NFKD').replace(/\p{M}|['’]s\b|['’]/gu, '').toLowerCase().match(/[a-z]?\d+(?:[-.]\d+)+|\p{L}+|\d+/gu) ?? [])
  .map(word => /\d[-.]\d/u.test(word) ? word.replace(/^[a-z]/u, '').replace(/\./gu, '-') : NUMERALS[word] ?? (word.length > 3 ? word.replace(/ies$/u, 'y').replace(/(?<!s)s$/u, '') : word))
  .filter(word => !EMPTY.has(word));

const PLACING = new Set('act area boss chapter level mission optional part prologue quest region stage'.split(' '));
const prepared = new WeakMap();
function prepare(videos) {
  let kept = prepared.get(videos);
  if (kept) return kept;
  const rows = [], often = new Map();
  for (const video of videos) {
    const title = new Set(wordsIn(video.title));
    const at = video.at?.length ? video.at : video.minutes <= 20 ? [[0, video.title]] : [];
    for (const [second, what] of at) rows.push({ video, second, what, words: new Set(wordsIn(what)), title });
  }
  for (const row of rows) for (const word of row.words) often.set(word, (often.get(word) ?? 0) + 1);
  prepared.set(videos, kept = { rows, often });
  return kept;
}

export function findMoments(videos, name, { most = 5, all = 40 } = {}) {
  const { rows, often } = prepare(videos), asked = [...new Set(wordsIn(name))];
  const weight = new Map(asked.map(word => [word, Math.log(1 + (rows.length + 1) / ((often.get(word) ?? 0) + 1))]));
  const search = (words, least) => {
    const whole = [...words].reduce((sum, word) => sum + weight.get(word), 0), hits = [];
    if (whole) for (const row of rows) {
      let own = 0, around = 0;
      for (const [word, value] of weight) if (row.words.has(word)) own += words.has(word) ? value : value / 4; else if (row.title.has(word)) around += words.has(word) ? value / 2 : value / 4;
      if ([...words].some(word => row.words.has(word)) && (own + around) / whole >= least) hits.push({ row, score: (own + around) / whole });
    }
    return hits.sort((a, b) => b.score - a.score || a.row.what.length - b.row.what.length || a.row.second - b.row.second);
  };
  const found = [], per = new Map(), add = (hits, room) => {
    let taken = 0;
    for (const { row, score } of hits) {
      const equal = score >= hits[0].score - 1e-9, n = per.get(row.video.id) ?? 0;
      if (found.includes(row) || !(taken < room && n < 3) && !(equal && taken < all)) continue;
      found.push(row); per.set(row.video.id, n + 1); taken++;
    }
  };
  add(search(new Set(asked), 0.4), most);
  const left = new Set(asked.filter(word => often.has(word) && !PLACING.has(word) && !/^\d+$/u.test(word) && !found.some(row => row.words.has(word))));
  if (left.size) add(search(left, 0.6).slice(0, 10), most);
  return found.map(row => ({ time: clock(row.second), shows: row.what, video: row.video.title, by: row.video.by, link: 'https://youtu.be/' + row.video.id + '?t=' + row.second }));
}

export function splitRequests(lines) {
  const videos = [], parts = [];
  for (const line of lines) { const name = String(line).match(REQUEST)?.[1]; if (name) videos.push(name); else parts.push(line); }
  return { videos, parts };
}

export function videoShelf(folder) {
  const kept = new Map();
  const read = async path => {
    const modified = await stat(path).then(info => info.mtimeMs, () => null);
    if (modified === null) return null;
    if (kept.get(path)?.modified !== modified) {
      let shelf = null;
      try { shelf = JSON.parse(await readFile(path, 'utf8')); if (!Array.isArray(shelf.videos)) throw Error('no "videos"'); }
      catch (error) { console.warn('The video times in ' + path + ' can\'t be used: ' + error.message); shelf = null; }
      kept.set(path, { modified, shelf });
    }
    return kept.get(path).shelf;
  };
  return {
    async of(title) {
      const names = await readdir(folder).catch(() => []);
      for (const shelf of await Promise.all(names.map(name => read(join(folder, name, VIDEO_FILE))))) if (shelf?.videos.length && sameGame(title, shelf.game)) return shelf.videos;
      return null;
    },
  };
}
export const videosTold = videos => videos ? { moments: prepare(videos).rows.length, videos: videos.length, by: [...new Set(videos.map(video => video.by))].slice(0, 12) } : null;
