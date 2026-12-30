// Opens the pages a guide links to and checks that they really talk about that thing.
import { BoundedSources } from './research.mjs';
import { pictureWords, plain } from './guide-pictures.mjs';

const LINK = /(?<!!)\[([^\]\n]*)\]\((https:\/\/[^)\s]+)\)/gu;
const IMAGE = /!\[[^\]\n]*\]\([^)\s]+\)/gu;
export const MIN_WORDS = 3;
export const WEAK = 0.2;
export const GOOD = 0.5;
export const BETTER = 0.34;
const MIN_TEXT = 1500;

const words = text => new Set([...pictureWords(text)].filter(word => !/^\d+$/u.test(word)));

export function lineNames(line) {
  const text = String(line ?? '').replace(IMAGE, ' ').replace(LINK, ' ').replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/u, '');
  const bold = [...text.matchAll(/\*\*([^*\n]+)\*\*/gu)].map(match => match[1]);
  const rest = text.replace(/\*\*[^*\n]+\*\*/gu, ' . ');
  const capitals = [];
  for (const sentence of rest.split(/[.!?:;|]\s+|\s[-–—]\s/u))
    capitals.push(...(sentence.trim().match(/[\p{L}\p{N}’']+/gu) ?? []).slice(1).filter(word => /^\p{Lu}/u.test(word)));
  return words([...bold, ...capitals].join(' '));
}

export function pageNames(html) {
  const text = plain(html);
  return text.length < MIN_TEXT ? null : words(text);
}

export const coverage = (names, page) => names.size ? [...names].filter(word => page.has(word)).length / names.size : 0;

export function checkLinks(markdown, pages) {
  const label = url => { try { return new URL(url).hostname.replace(/^www\./u, ''); } catch { return url; } };
  const changes = [];
  const text = String(markdown ?? '').split('\n').map(line => {
    const names = lineNames(line);
    if (names.size < MIN_WORDS) return line;
    return line.replace(LINK, (whole, text_, url) => {
      const page = pages.get(url.split('#')[0]);
      if (!page) return whole;
      const own = coverage(names, page);
      if (own >= WEAK) return whole;
      let best = null, top = own;
      for (const [other, set] of pages) if (set && other !== url.split('#')[0]) {
        const score = coverage(names, set);
        if (score > top) { best = other; top = score; }
      }
      if (best && top - own >= BETTER - 1e-9 && top >= GOOD) {
        changes.push({ from: url, to: best, own, better: top });
        return '[' + label(best) + '](' + best + ')';
      }
      changes.push({ from: url, to: null, own });
      return '';
    }).replace(/\s*\(\s*\)/gu, '').replace(/[ \t]+$/u, '');
  }).join('\n');
  return { text, changes };
}

export function citationReader({ fetcher = fetch, publicHost, limit = 100, timeoutMs = 15_000, pageTimeoutMs = 12_000, cache = new Map() } = {}) {
  return async function readCitations(markdown, { signal, sources = [] } = {}) {
    const text = String(markdown ?? '');
    const cited = [...text.matchAll(LINK)].map(([, , url]) => url.split('#')[0]).filter(url => !/^https:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\//u.test(url));
    if (!cited.length) return new Map();
    const extra = sources.map(source => String(source?.url ?? '')).filter(url => url.startsWith('https://')).map(url => url.split('#')[0]);
    const wanted = [...new Set([...cited, ...extra])].slice(0, limit);
    const reader = new BoundedSources(fetcher, { limit: limit * 2 + 4, ...(publicHost ? { publicHost } : {}) });
    const deadline = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
    const pages = new Map(await Promise.all(wanted.map(async url => {
      const kept = cache.get(url);
      if (kept && Date.now() - kept.at < 30 * 60_000) return [url, kept.names];
      try {
        const page = await reader.get(url, { kind: 'html', robots: true, open: true, limit: 30_000_000, timeoutMs: pageTimeoutMs, signal: deadline });
        const names = pageNames(page.body);
        cache.set(url, { at: Date.now(), names });
        if (cache.size > 60) cache.delete(cache.keys().next().value);
        return [url, names];
      } catch { return [url, null]; }
    })));
    signal?.throwIfAborted();
    return pages;
  };
}
