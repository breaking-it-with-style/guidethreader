import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { sameGame } from './checklists.mjs';

export const BOOK_FILE = 'book.json';
export const BOOK = 'guide.book.';
export const reads = (db, profile) => db.setting(BOOK + profile) === true;

const said = value => typeof value === 'string' && value.trim() !== '';
export function usable(pages) {
  const good = [], seen = new Set();
  for (const page of Array.isArray(pages) ? pages : []) {
    const wrong = !said(page?.id) ? 'a page has no id' : seen.has(page.id) ? 'the id ' + page.id + ' is there twice' : !said(page.title) ? page.id + ' has no title' :
      !Array.isArray(page.steps) || !page.steps.length || !page.steps.every(step => said(step?.text) && said(step?.place)) ? page.id + ' has a step without text or place' : null;
    if (wrong) return { good, wrong };
    seen.add(page.id); good.push(page);
  }
  return { good, wrong: null };
}

export function bookShelf(folder) {
  const kept = new Map();
  const read = async path => {
    const modified = await stat(path).then(info => info.mtimeMs, () => null);
    if (modified === null) return null;
    if (kept.get(path)?.modified !== modified) {
      let book = null;
      try {
        const { game, pages } = JSON.parse(await readFile(path, 'utf8')), { good, wrong } = usable(pages);
        if (wrong) console.warn('The book in ' + path + ' is only used up to page ' + (good.at(-1)?.id ?? 'none') + ': ' + wrong + '.');
        book = { game, pages: good };
      } catch (error) { console.warn('The book in ' + path + ' can\'t be used: ' + error.message); }
      kept.set(path, { modified, book });
    }
    return kept.get(path).book;
  };
  return {
    async of(title) {
      const names = await readdir(folder).catch(() => []);
      for (const book of await Promise.all(names.map(name => read(join(folder, name, BOOK_FILE))))) if (book?.pages.length && sameGame(title, book.game)) return book.pages;
      return null;
    },
  };
}
export const pageAfter = (pages, id) => { const at = id ? (pages ?? []).findIndex(page => page.id === id) : -1, next = at < 0 ? null : pages[at + 1] ?? null, planned = pages?.[at]?.next;
  return next && (!planned || planned === next.id) ? next : null; };
