import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bookShelf, pageAfter, usable } from './guide-book.mjs';

const page = (id, more) => ({ id, title: id + ' — A page', steps: [{ text: '**The quay**\n- Past the anchor', place: 'Harbor / Quay' }], ...more });

test('a book is found by its game, read again when it changes, and a broken one is no book', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ggc-book-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const shelf = bookShelf(folder), path = join(folder, 'harbor-tales', 'book.json');
  assert.equal(await shelf.of('Harbor Tales'), null);
  await mkdir(join(folder, 'harbor-tales'));
  await writeFile(path, JSON.stringify({ game: 'Harbor Tales', pages: [page('one')] }));
  assert.deepEqual((await shelf.of('HARBOR TALES')).map(row => row.id), ['one']);
  assert.equal(await shelf.of('Another Game'), null);
  await writeFile(path, JSON.stringify({ game: 'Harbor Tales', pages: [page('one'), page('two')] }));
  await utimes(path, new Date(), new Date(Date.now() + 5_000));
  assert.deepEqual((await shelf.of('Harbor Tales')).map(row => row.id), ['one', 'two']);
  await writeFile(path, '{ not a book');
  await utimes(path, new Date(), new Date(Date.now() + 10_000));
  assert.equal(await shelf.of('Harbor Tales'), null);
});

test('a page that can\'t be shown ends the book before it', () => {
  assert.deepEqual(usable([page('one'), page('two', { steps: [] }), page('three')]).good.map(row => row.id), ['one']);
  assert.match(usable([page('one'), page('two', { steps: [{ text: 'No place' }] })]).wrong, /two has a step without text or place/u);
  assert.match(usable([page('one'), page('one')]).wrong, /twice/u);
  assert.equal(usable([page('one')]).wrong, null);
  assert.deepEqual(usable(undefined), { good: [], wrong: null });
});

test('only a page of the book has a page after it', () => {
  const pages = [page('one'), page('two')];
  assert.equal(pageAfter(pages, 'one').id, 'two');
  for (const [book, id] of [[pages, 'two'], [pages, 'elsewhere'], [pages, undefined], [null, 'one']]) assert.equal(pageAfter(book, id), null);
  assert.equal(pageAfter([page('one', { next: 'between' }), page('two')], 'one'), null);
  assert.equal(pageAfter([page('one', { next: 'two' }), page('two')], 'one').id, 'two');
});
