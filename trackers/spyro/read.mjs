// Says what a Spyro Reignited Trilogy save is missing, in the console. Without the app, without AI, without network.
//   node trackers/spyro/read.mjs                  your own newest save, or the made-up one if you don't have the game
//   node trackers/spyro/read.mjs <path to a save>
// It only reads.
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { runReader } from '../../phase4c/tracker-runner.mjs';
import { madeUpSave, SAVE_NAME } from './made-up-save.mjs';

async function ownSave() {
  const folder = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Falcon', 'Saved', 'SaveGames');
  const names = folder ? (await readdir(folder).catch(() => [])).filter(name => /^FalconSave.*\.sav$/iu.test(name)) : [];
  const found = await Promise.all(names.map(async name => ({ path: join(folder, name), at: (await stat(join(folder, name))).mtimeMs })));
  return found.sort((a, b) => b.at - a.at)[0]?.path;
}

const asked = process.argv[2], path = asked && asked !== '--made-up' ? asked : asked ? null : await ownSave();
console.log(path ? 'Reading ' + basename(path) : 'Reading a made-up save (no save of your own ' + (asked ? 'asked for' : 'found') + ')');
const file = path ? { name: basename(path), bytes: await readFile(path) } : { name: SAVE_NAME, bytes: madeUpSave() };
const answer = await runReader({ source: await readFile(new URL('./reader.js', import.meta.url), 'utf8'), files: [file] });
if (!answer.ok) { console.error(answer.error); process.exit(1); }

const { lists, state } = answer.data;
for (const [title, game] of Object.entries(state.games)) if (game.started) {
  const visited = state.levels[title].filter(level => level.visited), tag = [' (Spyro 1)', ' (Spyro 2)', ' (Spyro 3)'][Object.keys(state.games).indexOf(title)];
  console.log('\n' + title + ': ' + game.treasure + ' treasure, ' + game.levels_finished + ' levels finished, played ' + game.played);
  for (const level of visited) {
    const open = lists.filter(list => list.title.endsWith(tag)).flatMap(list => list.items.filter(item => item.area === level.level && !item.done)
      .map(item => '  - ' + list.title.replace(tag, '') + ': ' + item.name + (item.detail ? '\n      ' + item.detail : '')));
    console.log('\n' + level.level + (open.length ? ', still to get:' : ': finished'));
    if (open.length) console.log(open.join('\n'));
  }
  const rest = state.levels[title].length - visited.length;
  if (rest) console.log('\n' + rest + ' places not visited yet.');
}
