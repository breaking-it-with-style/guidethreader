import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { didWhat, firstMissing, listsOf, passes, restUntil, readPage, writeBook, wrongWith } from '../tools/write-ahead.mjs';

const page = (id, name = 'The mill') => `title: ${id} — ${name}\narea: Part 1\nsources: [Invented Site](https://guides.example/mill)\nintro: In at 3, out at 4.\n\n## place: Part 1 / Mill\ngets: Brass Key @ Chests\n**Into the mill**\n- Left, behind the sacks:\n  - **Brass Key**\n`;
const files = async (work, ...names) => Promise.all(names.map(name => readFile(join(work, name), 'utf8')));
async function shelf(t) { const work = await mkdtemp(join(tmpdir(), 'book-')); t.after(() => rm(work, { recursive: true, force: true })); return work; }

function author(work, how = {}) {
  const asked = [];
  return { asked, async ask(job, prompt) {
    asked.push(job); const id = prompt.match(/\bpage (\d-\d)/iu)?.[1], put = (name, words) => writeFile(join(work, name), words);
    if (how[job]) return how[job]({ put, id, prompt, count: asked.filter(one => one === job).length });
    if (job === 'plan') { await put('run.md', 'All of it.'); await put('pages.json', JSON.stringify([{ id: '1-1', title: 'The mill', covers: 'the mill' }, { id: '1-2', title: 'The river', covers: 'the river' }])); }
    if (job === 'look') await put(`seen/${id}.md`, 'Left, behind the sacks (sheet 2).');
    if (job === 'write') await put(`pages/${id}.md`, page(id));
    if (job === 'fix') await put(`checks/${id}-${prompt.match(/-(\w+)-facts/u)[1]}-done.md`, 'Mended.');
    if (job === 'shape') await put(`checks/${id}-shape.md`, 'Two warnings went.');
    if (job === 'facts') return prompt && asked.filter(one => one === 'facts').length % 2 ? 'The sacks are on the right.' : 'NOTHING WRONG';
    return 'I liked the sacks.';
  } };
}

const CHECKS = ['facts', 'player', 'fix', 'shape', 'facts'];
const inTurn = asked => asked.join(' ').replaceAll('player facts', 'facts player').split(' ');

test('a book is planned once, and each page is looked at, written, checked by two others, mended and checked again', async t => {
  const work = await shelf(t), { asked, ask } = author(work), publish = join(work, 'published.json');
  assert.equal(await writeBook({ work, title: 'Invented Game', publish, ask, stills: assert.fail }), 2);
  assert.deepEqual(inTurn(asked), ['plan', ...['look', 'write', ...CHECKS], ...['look', 'write', ...CHECKS]]);
  const book = JSON.parse(await readFile(publish, 'utf8'));
  assert.deepEqual([book.game, book.pages.map(({ id }) => id)], ['Invented Game', ['1-1', '1-2']]);
  assert.deepEqual(book.pages[0].steps, [{ text: '**Into the mill**\n- Left, behind the sacks:\n  - **Brass Key**\n\nLooked up on: [Invented Site](https://guides.example/mill)', place: 'Part 1 / Mill', gets: [{ name: 'Brass Key', in: 'Chests' }] }]);
});

test('a run that was stopped goes on where it was, and does as many pages as asked', async t => {
  const work = await shelf(t); let down = true;
  const { asked, ask } = author(work, { write: async ({ put, id }) => { if (down) throw Error('The plan is used up.'); await put(`pages/${id}.md`, page(id)); } });
  await assert.rejects(writeBook({ work, title: 'Invented Game', ask, stills: assert.fail, many: 1 }), /used up/u);
  down = false; asked.length = 0;
  assert.equal(await writeBook({ work, title: 'Invented Game', ask, stills: assert.fail, many: 1 }), 1);
  assert.deepEqual(inTurn(asked), ['write', ...CHECKS]);
});

test('the author goes on behind the last page there is, and the book stays in the order of the plan', async t => {
  const work = await shelf(t), { asked, ask } = author(work), plan = ['1-1', '2-1', '3-1'].map(id => ({ id, title: 'Page ' + id, covers: 'a stretch' }));
  await writeFile(join(work, 'pages.json'), JSON.stringify(plan));
  await writeFile(join(work, 'book.json'), JSON.stringify({ game: 'Invented Game', pages: [readPage('2-1', page('2-1'))] }));
  const order = async () => JSON.parse((await files(work, 'book.json'))[0]).pages.map(({ id, next }) => [id, next]);
  await writeBook({ work, title: 'Invented Game', ask, stills: assert.fail, many: 1 });
  assert.deepEqual(await order(), [['2-1', '3-1'], ['3-1', undefined]]);
  await writeBook({ work, title: 'Invented Game', ask, stills: assert.fail });
  assert.deepEqual(await order(), [['1-1', '2-1'], ['2-1', '3-1'], ['3-1', undefined]]);
  assert.equal(asked.includes('plan'), false);
});

test('a video the author asks for is fetched before they look again; one that can\'t be had is not asked for twice', async t => {
  const work = await shelf(t), fetched = [];
  const { ask } = author(work, { look: async ({ put, id, count }) => { if (count < 3) await put('want.txt', 'abcdefghijk the mill\n-_345678901 the river\n'); await put(`seen/${id}.md`, count < 3 ? 'half' : 'all of it'); } });
  await writeBook({ work, title: 'Invented Game', ask, many: 1, stills: async id => { fetched.push(id); await writeFile(join(work, 'stills', id === 'abcdefghijk' ? id + '-01.jpg' : id + '.txt'), 'x'); } });
  assert.deepEqual(fetched, ['abcdefghijk', '-_345678901']);
  assert.deepEqual(await files(work, 'seen/1-1.md'), ['half']);
});

test('the list of videos for later gives the first one there is nothing of yet', async t => {
  const pictures = await shelf(t);
  await writeFile(join(pictures, 'abcdefghijk-01.jpg'), 'x'); await writeFile(join(pictures, '-_345678901.txt'), 'gone');
  assert.equal(await firstMissing(['abcdefghijk', '-_345678901', 'lmnopqrstuv'], pictures), 'lmnopqrstuv');
  assert.equal(await firstMissing(['abcdefghijk'], pictures), null);
});

test('a used-up plan is waited out, a real mistake is not', () => {
  for (const words of ["You've hit your limit · resets 3am", "You've hit your weekly limit", 'Claude usage limit reached', 'API Error: 529 Overloaded', 'read ECONNRESET']) assert.equal(passes(words), true, words);
  for (const words of ['Invalid API key', 'The part "look" ended without writing seen/1-1.md.', 'spawn claude ENOENT']) assert.equal(passes(words), false, words);
});

test('the author stops at their share of the plan until it is empty again', () => {
  const windows = (five, week) => ({ five_hour: { utilization: five, resetsAt: 100 }, seven_day: { utilization: week, resetsAt: 900 } });
  assert.equal(restUntil(windows(0.3, 0.2)), 0);
  assert.equal(restUntil(windows(0.6, 0.2)), 100_000);
  assert.equal(restUntil(windows(0.6, 0.95)), 900_000);
  assert.equal(restUntil(null), 0);
});

test('the log says what a part spent its money on', () => {
  const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
  const did = didWhat([use('Read', { file_path: 'stills/a.jpg' }), use('Read', { file_path: 'run.md' }), use('WebSearch', { query: 'mill' }), use('WebFetch', { url: 'https://example.test/mill' }),
    use('WebFetch', { url: 'https://example.test/mill' }), { type: 'result', num_turns: 6, usage: { input_tokens: 1000, cache_creation_input_tokens: 41_000, cache_read_input_tokens: 300_000, output_tokens: 5000 } }]);
  assert.equal(did, '6 rounds, 1 pictures, 1 files, 1 searches, 2 web pages (https://example.test/mill), read new 42k, read again 300k, wrote 5k');
  assert.match(didWhat([]), /^0 rounds/u);
});

test('a part that leaves nothing behind ends the run and says which', async t => {
  const work = await shelf(t), { ask } = author(work, { look: async () => {} });
  await assert.rejects(writeBook({ work, title: 'Invented Game', ask, stills: assert.fail }), /"look" ended without writing seen/u);
});

test('a page says where it was looked up, or it is sent back', () => {
  const good = readPage('1-1', page('1-1')), without = readPage('1-1', page('1-1').replace(/sources: .*\n/u, ''));
  assert.match(good.steps.at(-1).text, /Looked up on: \[Invented Site\]\(https:\/\/guides\.example\/mill\)$/u);
  assert.match(wrongWith(without, null).join('\n'), /names no sources/u);
  assert.doesNotMatch(without.steps.at(-1).text, /Looked up on/u);
});

test('names the tracker doesn\'t have and a step without a name are sent back', () => {
  const lists = listsOf({ lists: [{ title: 'Chests', items: [{ name: 'Brass Key', done: true }] }, { title: 'Empty', items: [] }] });
  assert.deepEqual(lists, [{ title: 'Chests', entries: ['Brass Key'] }]);
  assert.deepEqual(wrongWith(readPage('1-1', page('1-1')), lists), []);
  const wrong = wrongWith(readPage('1-1', page('1-1').replace('Brass Key @', 'Brass Keys @').replace('**Into the mill**', 'Into the mill')), lists).join('\n');
  assert.match(wrong, /"Brass Keys" in "Chests"/u); assert.match(wrong, /name in bold/u);
});
