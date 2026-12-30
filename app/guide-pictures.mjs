// Finds the right picture on the page a step links to, and shows it from that site. Nothing is stored.
import { BoundedSources } from './research.mjs';

const IMAGE_FILE = /\.(?:jpe?g|png|webp|gif|avif)$/iu;
const served = path => path.replace(/(\.(?:jpe?g|png|webp|gif|avif))\/(?:show|revision\/latest)\/?$/iu, '$1');
const PICTURE = /!\[((?:[^[\]\n]|\[[^[\]\n]*\])*)\]\((https:\/\/[^)\s]+)\)/gu;
const MISSED = /(?<!!)\[([^[\]\n]*) \(picture on this page\)\]\((https:\/\/[^)\s]+)\)/gu;
export const missingPictures = text => String(text ?? '').search(MISSED) >= 0 || [...String(text ?? '').matchAll(PICTURE)].some(([, , url]) => !isImageFile(url));
const FURNITURE = /(?:^|[^a-z])(?:logo|icon|avatar|sprite|emoji|badge|button|placeholder|spinner|loader|pixel|banner|header|footer|wordmark|profile|author|thumbnail-default)(?:[^a-z]|$)|^ads?(?:[^a-z]|$)/iu;
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'onto', 'near', 'next', 'your', 'you', 'its',
  'are', 'was', 'were', 'has', 'have', 'where', 'which', 'what', 'when', 'then', 'than', 'there', 'here', 'top', 'left', 'right',
  'image', 'picture', 'screenshot', 'photo', 'shot', 'view', 'showing', 'shows', 'location', 'locations', 'found', 'find', 'jpg',
  'jpeg', 'png', 'webp', 'gif', 'full', 'half', 'markup', 'img', 'uploads', 'wp', 'content', 'scaled', 'large', 'small', 'medium']);
const CONSOLE = /\b(?:play\s?station|ps|xbox(?:\s+series)?|switch|windows)[\s_-]*\d+\b/giu;
const PAGE_TTL = 30 * 60_000;
const pages = new Map();

const decode = text => String(text ?? '').replace(/&(#\d+|#x[\da-f]+|amp|quot|apos|#39|lt|gt|nbsp);/giu, (whole, code) => {
  const named = { amp: '&', quot: '"', apos: "'", '#39': "'", lt: '<', gt: '>', nbsp: ' ' }[code.toLowerCase()];
  if (named) return named;
  const value = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
  return Number.isFinite(value) ? String.fromCodePoint(value) : whole;
});
export const plain = html => decode(String(html ?? '').replace(/<(script|style)\b[\s\S]*?<\/\1>/giu, ' ').replace(/<[^>]+>/gu, ' '))
  .replace(/\s+/gu, ' ').trim();

export function pictureWords(text) {
  const spaced = String(text ?? '').normalize('NFKC').replace(/([a-z])([A-Z])/gu, '$1 $2').replace(/([A-Za-z])(\d)/gu, '$1 $2')
    .replace(/(\d)([A-Za-z])/gu, '$1 $2').toLowerCase();
  const out = new Set();
  for (const word of spaced.match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/^\d+$/u.test(word)) { out.add(String(Number.parseInt(word, 10))); continue; }
    if (word.length < 3 || STOP.has(word)) continue;
    out.add(word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
  }
  return out;
}

const isNumber = word => /^\d+$/u.test(word);
const has = (words, word) => words.has(word) || !isNumber(word) && word.length >= 4 && [...words].some(item => item.length > word.length && item.includes(word));

const attribute = (tag, name) => {
  const match = tag.match(new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'iu'));
  return match ? decode(match[1] ?? match[2] ?? match[3]) : null;
};
const largest = set => {
  let best = null, size = -1;
  for (const part of String(set ?? '').split(',')) {
    const [url, width] = part.trim().split(/\s+/u);
    const value = Number.parseFloat(width) || 0;
    if (url && value > size) { best = url; size = value; }
  }
  return best;
};
const absolute = (value, base) => {
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
};
const fileName = url => { try { return decodeURIComponent(served(new URL(url).pathname).split('/').pop() ?? ''); } catch { return ''; } };
const baseName = url => fileName(url).replace(/(?:\.(?:jpe?g|png|webp|gif|avif))+$/iu, '').replace(/[-_]\d{2,4}x\d{2,4}$/u, '').replace(/^\d{2,4}px-/u, '');

const LABEL = /<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>|<(?:li|p|td|div)\b[^>]*>\s*(?:<(?:i|em|u|span)\b[^>]*>\s*)*<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/giu;
const closed = html => {
  let depth = 0, least = 0;
  for (const [, end] of html.matchAll(/<(\/?)(?:div|p|li|td|tr|figure|section|article|table|ul|ol|dl|dd)\b/giu)) least = Math.min(least, depth += end ? -1 : 1);
  return -least;
};
const calls = (match, between) => match ? { text: plain(match[1] ?? match[2]).replace(/[:¶\s]+$/u, ''), blocks: closed(between) } : { text: '', blocks: 0 };
const labelAbove = html => { const last = [...html.matchAll(LABEL)].pop(); return calls(last, last && html.slice(last.index + last[0].length)); };
const labelBelow = html => { const first = html.matchAll(LABEL).next().value; return calls(first, first && html.slice(0, first.index)); };
const phrase = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
function told(before) {
  const last = [...before.matchAll(/<(p|li)\b[^>]*>([\s\S]*?)<\/\1>/giu)].findLast(([, , inner]) => plain(inner));
  if (!last || plain(before.slice(last.index + last[0].length))) return null;
  return { bold: [...last[2].matchAll(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/giu)].map(row => phrase(plain(row[2]))).filter(Boolean), text: ' ' + phrase(plain(last[2])) + ' ', words: pictureWords(plain(last[2])) };
}
function labelled(pictures) {
  let own = 0, near = 0;
  for (const { strong, above, below } of pictures) {
    const up = pictureWords(above.text), down = pictureWords(below.text);
    const says = (words, other) => [...words].some(word => !isNumber(word) && !other.has(word) && has(strong, word));
    own += says(down, up) - says(up, down);
    if (above.text && below.text) near += Math.sign(above.blocks - below.blocks);
  }
  const side = (own || near) > 0 ? 'below' : 'above';
  const after = side === 'below' || pictures.some(row => row.copied);
  return pictures.map(({ above, below, copied, told, ...row }) => ({ ...row, label: (side === 'below' ? below : above).text, told: after ? null : told }));
}
function copiedFromText(alt, after) {
  const start = alt.split(/\s[|–—-]\s/u)[0].trim(), next = plain(after.match(/<p\b[^>]*>([\s\S]*?)(?:<\/p>|$)/iu)?.[1]);
  return start.split(/\s+/u).length >= 5 && next.startsWith(start) && next.length > start.length + 20;
}

export function pagePictures(html, pageUrl) {
  const found = new Map(), tags = [...String(html ?? '').matchAll(/<img\b[^>]*>/giu)];
  const pageTitle = plain(String(html ?? '').match(/<title\b[^>]*>([\s\S]*?)<\/title>/iu)?.[1]);
  const listOf = pictureWords(/\b(?:all|every|list)\b/iu.test(pageTitle) ? pageTitle : '');
  for (const [n, match] of tags.entries()) {
    const tag = match[0], at = match.index;
    const since = html.slice(Math.max(n ? tags[n - 1].index + tags[n - 1][0].length : 0, at - 20_000), at), above = labelAbove(since);
    let last = n;
    while (tags[last + 1] && !plain(html.slice(tags[last].index, tags[last + 1].index))) last++;
    const from = tags[last].index + tags[last][0].length, below = labelBelow(html.slice(from, Math.min(tags[last + 1]?.index ?? html.length, from + 20_000)));
    const shown = largest(attribute(tag, 'data-srcset') ?? attribute(tag, 'srcset')) ?? attribute(tag, 'data-lazy-src') ??
      attribute(tag, 'data-src') ?? attribute(tag, 'data-original') ?? attribute(tag, 'src');
    let src = shown && !shown.startsWith('data:') ? absolute(shown, pageUrl) : null;
    if (!src || /\.svg(?:$|[?#])/iu.test(src)) continue;
    const before = html.slice(Math.max(0, at - 600), at);
    const opening = before.lastIndexOf('<a '), closing = before.lastIndexOf('</a');
    if (opening > closing) {
      const href = absolute(attribute(before.slice(opening), 'href') ?? '', pageUrl);
      if (href && isImageFile(href)) src = href;
    }
    const width = Number.parseInt(attribute(tag, 'width') ?? '', 10), height = Number.parseInt(attribute(tag, 'height') ?? '', 10);
    if (Number.isFinite(width) && Number.isFinite(height) && Math.max(width, height) < 120) continue;
    const name = baseName(src), alt = attribute(tag, 'alt') ?? '', title = attribute(tag, 'title') ?? '';
    if (FURNITURE.test(name) || FURNITURE.test(alt) && !name) continue;
    const after = html.slice(at, at + 900);
    const caption = after.match(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/iu)?.[1] ?? '';
    const heading = [...html.slice(Math.max(0, at - 20_000), at).matchAll(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/giu)].pop()?.[1] ?? '';
    const near = plain(html.slice(Math.max(0, at - 1500), at)).slice(-240) + ' ' + plain(after).slice(0, 160);
    const copied = copiedFromText(alt, after), words = described => pictureWords([name, described, title, plain(caption)].join(' ').replace(CONSOLE, ' '));
    const entry = found.get(src) ?? { src, count: 0, order: found.size, name: pictureWords(name), digits: (name.match(/\d+/gu) ?? []).map(digit => String(Number.parseInt(digit, 10))),
      strong: words(copied ? '' : alt), said: words(alt), near: pictureWords(plain(heading) + ' ' + near), above, below, listOf, told: told(since), copied };
    entry.count++;
    found.set(src, entry);
  }
  return labelled([...found.values()].filter(row => row.count < 3));
}

function withoutTitleNumber(pictures) {
  const runs = new Map(), own = new Map();
  for (const row of pictures) {
    const name = [...row.name ?? []].filter(word => !isNumber(word)).sort().join(' ');
    if (name && row.digits?.length) runs.set(name, [...runs.get(name) ?? [], row]);
  }
  for (const rows of runs.values()) {
    const title = [...new Set(rows[0].digits)].filter(digit => rows.every(row => row.digits.includes(digit)));
    const left = rows.map(row => { const digits = [...row.digits]; for (const digit of title) digits.splice(digits.indexOf(digit), 1); return digits; });
    if (rows.length < 3 || !title.length || new Set(left.flat()).size < 2) continue;
    rows.forEach((row, n) => own.set(row, { ...row, strong: new Set([...[...row.strong].filter(word => !title.includes(word)), ...left[n]]) }));
  }
  return own.size ? pictures.map(row => own.get(row) ?? row) : pictures;
}
function numberedSeries(pictures) {
  const runs = new Map();
  for (const row of pictures) {
    const words = [...row.name ?? []], key = words.filter(word => !isNumber(word)).sort().join(' ');
    if (key && words.some(isNumber)) runs.set(key, [...runs.get(key) ?? [], row]);
  }
  const kept = [...runs].filter(([, rows]) => rows.length >= 3).map(([key, rows]) => ({ words: key.split(' '), rows }));
  return kept.map(run => ({ rows: new Set(run.rows), alone: kept.length === 1,
    own: run.words.filter(word => !kept.some(other => other !== run && other.words.includes(word))) }));
}
const captionSubject = caption => String(caption).split(/\s[—–-]+\s|:\s|\s\(/u)[0];

const numbered = text => [...text.matchAll(/(\p{L}+)\s*(?:#\s*|no\.?\s*)?(\d+)/giu)].flatMap(([, word, digit]) => [...pictureWords(word)].map(kind => kind + ' ' + Number.parseInt(digit, 10)));
function sameLabel(caption, label, listed = false) {
  if (!label) return false;
  const subject = captionSubject(caption), wanted = pictureWords(caption), about = pictureWords(subject), words = pictureWords(label), pairs = numbered(subject);
  if (listed && !pairs.length && words.size >= 3 && String(caption).split(/\s[—–-]+\s|:\s/u).some(part => { const own = pictureWords(part); return own.size === words.size && [...own].every(word => words.has(word)); })) return true;
  if (![...(pairs.length ? about : wanted)].every(word => words.has(word))) return false;
  if (!pairs.length) return wanted.size >= 2;
  const more = [...wanted].filter(word => !about.has(word)), own = pictureWords(captionSubject(label)), theirs = [...words].filter(word => !own.has(word));
  return pairs.every(pair => numbered(label).includes(pair)) && (!more.length || !theirs.length || more.some(word => words.has(word)));
}

export function bestPicture(caption, found, used = new Set(), beside = '') {
  const wanted = pictureWords(caption), pictures = withoutTitleNumber(found);
  if (!wanted.size || !pictures.length) return null;
  const labelled = pictures.find(row => !used.has(row.src) && sameLabel(caption, row.label, row.listOf?.size > 0));
  if (labelled) return labelled;
  const parts = [caption, ...String(caption).split(/\s[—–-]+\s|:\s/u)].map(phrase), exact = row => row.told.bold.some(name => parts.includes(name));
  const said = pictures.filter(row => !used.has(row.src) && row.told && (exact(row) || wanted.size > 1 && [...wanted].every(word => row.told.words.has(word))));
  const letter = said.filter(row => row.told.text.includes(' ' + parts.at(-1) + ' ')), inText = letter.length ? letter : said;
  if (inText.length === 1 && (exact(inText[0]) || inText[0].told.bold.some(name => [...pictureWords(name)].some(word => wanted.has(word))))) return inText[0];
  if (inText.length > 1) {
    const step = pictureWords(beside), others = word => inText.filter(row => row.told.words.has(word)).length;
    const [first, second] = inText.map(row => ({ row, score: [...row.told.words].filter(word => step.has(word) && others(word) === 1).length })).sort((a, b) => b.score - a.score);
    return first.score >= second.score + 2 ? first.row : null;
  }
  const subject = captionSubject(caption), about = pictureWords(subject);
  const own = [...about].filter(isNumber), numbers = own.length ? own : [...wanted].filter(isNumber);
  const kinds = [...subject.matchAll(/([\p{L}]+)\s*(?:#\s*|no\.?\s*)?\d+/giu)].flatMap(([, word]) => [...pictureWords(word)]);
  const series = numberedSeries(pictures);
  const share = word => pictures.length < 3 ? 0 : pictures.filter(row => has(row.said ?? row.strong, word)).length / pictures.length;
  const general = word => pictures[0].listOf?.has(word) ?? false;
  const naming = series.some(run => run.own.some(word => has(about, word))) ? about : wanted;
  let best = null, top = 0;
  for (const row of pictures) {
    if (used.has(row.src)) continue;
    if (!numbers.every(number => row.strong.has(number) || row.near.has(number))) continue;
    if (!kinds.every(kind => has(row.strong, kind) || has(row.near, kind))) continue;
    const run = series.find(item => item.rows.has(row));
    if (run && numbers.length && !run.alone && !run.own.some(word => has(naming, word))) continue;
    if (run && !numbers.length && [...wanted].filter(word => has(row.strong, word)).length < wanted.size * 0.6) continue;
    let score = 0, named = 0, shared = 0, numbered = 0;
    for (const word of wanted) {
      const number = /^\d+$/u.test(word), weight = number ? 3 : share(word) > 0.5 || general(word) ? 1 : 3;
      if (has(row.strong, word)) {
        score += weight;
        if (number) numbered++; else if (weight === 3) named++; else shared++;
      } else if (has(row.near, word)) score += 1;
    }
    if (numbers.length) for (const word of row.strong) if (isNumber(word) && !numbers.includes(word)) score -= 2;
    const named_ = named > 0 && score >= 6 || numbered > 0 && numbered === numbers.length && shared > 0 && score >= (run ? 4 : 5);
    const whole = !row.digits?.length && [...wanted].every(word => row.name.has(word)) && row.name.size <= wanted.size + 1;
    if ((named_ || whole) && score > top) { best = row; top = score; }
  }
  return best;
}

const isImageFile = url => { try { const pathname = served(new URL(url).pathname); return IMAGE_FILE.test(pathname) && !/(?::|%3a)[^/]*$/iu.test(pathname); } catch { return false; } };

export function pictureFinder({ fetcher = fetch, publicHost, limit = 60, timeoutMs = 30_000, pageTimeoutMs = 20_000 } = {}) {
  return async function findPictures(markdown, { signal } = {}) {
    const text = String(markdown ?? '').replace(MISSED, '![$1]($2)');
    const asked = [...text.matchAll(PICTURE)].filter(([, , url]) => !isImageFile(url));
    if (!asked.length) return text;
    const sources = new BoundedSources(fetcher, { limit: limit * 2 + 4, ...(publicHost ? { publicHost } : {}) });
    const deadline = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
    const named = asked.map(([, , url]) => url.split('#')[0]);
    const cited = [...text.matchAll(/(?<!!)\[[^\]\n]*\]\((https:\/\/[^)\s]+)\)/gu)].map(([, url]) => url.split('#')[0]).filter(url => !isImageFile(url));
    const wanted = [...new Set([...named, ...cited])].slice(0, limit);
    const read = new Map(await Promise.all(wanted.map(async url => {
      const kept = pages.get(url);
      if (kept && Date.now() - kept.at < PAGE_TTL) return [url, kept.pictures];
      try {
        const page = await sources.get(url, { kind: 'html', robots: true, open: true, limit: 30_000_000, timeoutMs: pageTimeoutMs, signal: deadline });
        const pictures = pagePictures(page.body, page.url ?? url);
        pages.set(url, { at: Date.now(), pictures });
        if (pages.size > 600) pages.delete(pages.keys().next().value);
        return [url, pictures];
      } catch { return [url, null]; }
    })));
    signal?.throwIfAborted();
    const used = new Set();
    return text.replace(PICTURE, (whole, name, url, at) => {
      const beside = (text.slice(Math.max(0, at - 1500), at).split(/\n(?:---+|#+ .*)\n/u).at(-1) + ' ' + text.slice(at + whole.length, at + whole.length + 1500).split(/\n(?:---+|#+ .*)\n/u)[0]).replace(/\]\([^)]*\)/gu, '] ');
      const caption = name.replace(/[[\]]/gu, '');
      if (isImageFile(url)) return '![' + caption + '](' + url + ')';
      const pictures = read.get(url.split('#')[0]);
      let picture = pictures ? bestPicture(caption, pictures, used, beside) : null;
      for (const [other, rows] of read) if (!picture && rows && other !== url.split('#')[0]) picture = bestPicture(caption, rows, used, beside);
      if (picture) { used.add(picture.src); return '![' + caption + '](' + picture.src + ')'; }
      return '[' + (caption.trim() || 'Picture') + ' (picture on this page)](' + url + ')';
    });
  };
}
