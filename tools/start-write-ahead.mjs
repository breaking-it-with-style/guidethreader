// Write a whole guide: asks for the game, shows the price, starts.
// Has an AI write a game's guide on your own PC before you play it, one page after the other.
//   node tools/start-write-ahead.mjs "Name of the game" [how many pages]
// The finished pages go where the app looks for them. What it does and how: tools/write-ahead.mjs.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sameGame } from '../app/checklists.mjs';
import { findClaude } from '../app/my-pc.mjs';

export const PRICE = `
READ THIS FIRST. This is the expensive one.

One page took me about 13 million tokens. At API prices that's $28 to $39, for ONE page, and a whole
game can be 50 pages or more. It runs on your own Claude plan, so you don't get a bill for it, but it
can eat most of what your plan has for the week. It stops at half of what you get every five hours and
at 40% of the week, and waits. A page can take hours. Close the window whenever you want, it goes on
from there next time.
`;

export const VIDEOS = `
It can also look at YouTube videos, to see which way to go. For that it downloads a video, takes a small
picture every five seconds, and deletes the video again. YouTube's terms don't allow downloading without
permission, so that's your call. You'd also need yt-dlp and ffmpeg on this PC. Without it, it goes by
maps and by what people wrote, and the directions get worse.
`;

// The folder of this game: the one of its tracker if there is one, so it gets the tracker's lists too.
export async function folderOf(data, title) {
  const trackers = join(data, 'trackers');
  for (const name of await readdir(trackers).catch(() => [])) {
    const config = JSON.parse(await readFile(join(trackers, name, 'tracker.json'), 'utf8').catch(() => 'null'));
    if (config?.title && sameGame(title, config.title)) return name;
  }
  return title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '') || 'game';
}
export async function prepare(data, title) {
  const name = await folderOf(data, title), work = join(data, 'written-ahead', name), home = join(data, 'tracker-programs', name);
  await mkdir(work, { recursive: true }); await mkdir(home, { recursive: true });
  await writeFile(join(work, 'title.txt'), title + '\n');
  return { work, home };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const data = process.env.GGC_MY_DATA || fileURLToPath(new URL('../data/my-guides', import.meta.url)), folder = join(data, 'claude'), program = findClaude();
  if (!program) { console.log('Claude Code isn\'t on this PC yet. Get it from https://claude.com/claude-code, then connect it with "Connect Claude".'); process.exit(1); }
  if (!existsSync(join(folder, 'config', '.credentials.json'))) { console.log('Claude isn\'t connected to this app yet. Do that first, with "Connect Claude".'); process.exit(1); }
  const asked = createInterface({ input: process.stdin, output: process.stdout });
  const title = (process.argv[2] ?? await asked.question('Which game? Spell it like in your library: ')).trim();
  if (!title) process.exit(1);
  console.log(PRICE);
  const pages = Math.max(1, Math.floor(Number(process.argv[3] ?? await asked.question('How many pages now? (just press Enter for 1) ')) || 1));
  console.log(VIDEOS);
  const videos = /^\s*yes\s*$/iu.test(await asked.question('Look at videos? Type yes, or press Enter for no: '));
  const yes = await asked.question('Write ' + pages + (pages === 1 ? ' page' : ' pages') + ' of ' + title + ' on your own Claude plan? Type yes: ');
  asked.close();
  if (!/^\s*yes\s*$/iu.test(yes)) { console.log('Nothing was written.'); process.exit(0); }
  const { work, home } = await prepare(data, title);
  Object.assign(process.env, { GGC_CLAUDE_FOLDER: folder, GGC_CLAUDE_PROGRAM: program, GGC_PLAYER_TRACKERS: data, GGC_LOOK_AT_VIDEOS: videos ? '1' : '' });
  const { main } = await import('./write-ahead.mjs');
  await main([work, home, String(pages)]).then(() => console.log('Open the app, add the game if it isn\'t there yet, and ask for the first page.\nPlay it before you trust it. An AI wrote it, and it never played the game.\nWant to give the guide to somebody? It is this file, it goes in their "guides" folder: ' + join(home, 'book.json')),
    error => { console.log('STOPPED: ' + error.message); process.exitCode = 1; });
  process.exit();
}
