// Runs a tracker you made on a save and prints what is missing. The tracker gets no network and no files but the ones named here.
//   node tools/try-tracker.mjs <reader.js> <save file> [more save files]
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { runReader } from '../phase4c/tracker-runner.mjs';

const [reader, ...saves] = process.argv.slice(2);
if (!reader || !saves.length) { console.error('Usage: node tools/try-tracker.mjs <reader.js> <save file> [more save files]'); process.exit(1); }
const files = await Promise.all(saves.map(async path => ({ name: basename(path), bytes: await readFile(path) })));
const answer = await runReader({ source: await readFile(reader, 'utf8'), files });
if (!answer.ok) { console.error('It did not work: ' + answer.error); process.exit(1); }

for (const list of answer.layout.lists) {
  const open = list.items.filter(item => !item.done);
  console.log('\n' + list.title + ': ' + (list.items.length - open.length) + ' of ' + list.items.length);
  for (const item of open) console.log('  - ' + (item.area ? item.area + ': ' : '') + item.name + (item.detail ? '\n      ' + item.detail : ''));
}
for (const problem of answer.dropped) console.log('\nLeft out, the layout is off: ' + problem);
