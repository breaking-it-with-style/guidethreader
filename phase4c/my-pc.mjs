import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPhase4C } from './server.mjs';
import { claudeProgram, playerClaude } from './claude-writer.mjs';
import { localGameDevice } from './game-devices.mjs';
import { openOrStart } from './open-page.mjs';
import { putTrackersIn } from './shared-trackers.mjs';

// The real app on somebody's own PC: their profile, their games, their trackers, and their own Claude Code if there is one.
// No Cloudflare and no server. It only answers this PC. The demo is preview.mjs, the one for a server is private-dev.mjs.
// The app was built around a ChatGPT plan and wants to see one before it writes, also when Claude does the writing. This stands in for it.
// To wire up another AI, start here: infer() gets the instructions and the input and gives back { model, effort, text }.
export function noChatGpt() {
  const players = new Map();
  const account = id => ({ kind: 'no-chatgpt', connected: true, calls: 0,
    async session() { return { status: 'connected', profileId: 'none-' + id, sharing: true, profileLabel: 'No ChatGPT here' }; },
    async signin() {}, async disconnect() {}, includedProof: async () => null, models: async () => [{ slug: 'gpt-6.2-sol' }],
    async infer() { throw Object.assign(Error('Nothing was written: there is no AI on. Look under Settings, Your AI.'), { code: 'no_other_ai' }); } });
  return Object.assign(account('owner'), { forProfile: id => { if (!players.has(id)) players.set(id, account(id)); return players.get(id); } });
}

export function findClaude(environment = process.env, platform = process.platform) {
  if (environment.GGC_CLAUDE_PROGRAM) return environment.GGC_CLAUDE_PROGRAM;
  const name = platform === 'win32' ? 'claude.exe' : 'claude';
  return [...String(environment.PATH ?? environment.Path ?? '').split(delimiter), join(environment.USERPROFILE ?? environment.HOME ?? '', '.local', 'bin')]
    .filter(Boolean).map(folder => join(folder, name)).find(existsSync) ?? null;
}

const sharedTrackers = fileURLToPath(new URL('../trackers', import.meta.url));

export async function startMyPc({ directory, port = 18767, shared = sharedTrackers, ...options }) {
  const trackers = join(directory, 'trackers');
  await mkdir(trackers, { recursive: true });
  const put = await putTrackersIn(shared, trackers);
  if (put.length) console.log('Trackers: ' + put.join(', '));
  const app = await startPhase4C({ provider: noChatGpt(), trackers: true, trackerBuild: false, openAccounts: true, ownAi: options.claude ? 'claude' : 'none', ...options, directory, port, playerLibrary: true, preview: false });
  // The app asks before it uses a ChatGPT plan. There is none here to ask about.
  const allow = async profile => {
    const gate = app.queue.gate.forPlayer(profile), offer = await gate.approvalDetails();
    if (offer) await gate.approve(offer, new AbortController().signal);
  };
  for (const { id } of app.db.all('SELECT id FROM profiles')) await allow(id);
  const register = app.db.register.bind(app.db);
  app.db.register = (...fields) => { const profile = register(...fields); allow(profile.id).catch(error => console.error(error.message)); return profile; };
  return app;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const directory = process.env.GGC_MY_DATA || fileURLToPath(new URL('../data/my-guides', import.meta.url)), program = findClaude(), folder = join(directory, 'claude');
  const port = Number(process.env.GGC_MY_PORT ?? 18767);
  await openOrStart(port, async () => {
    await startMyPc({ directory, port, ...(process.platform === 'win32' ? { gameDevice: localGameDevice() } : {}),
      ...(program ? { claude: claudeProgram({ program, folder }), playerClaude: playerClaude({ program, folder: join(directory, 'player-claude') }) } : {}) });
    console.log(!program ? 'No Claude Code found, so nothing writes guides. Trackers work without it.' : existsSync(join(folder, 'config', '.credentials.json')) ? 'Claude Code is connected. Turn it on under Settings.' :
      'Claude Code is on this PC, but not connected to this app yet. Double-click "Connect Claude" for that.');
    console.log('Your guides are at http://127.0.0.1:' + port + '/companion');
  });
}
