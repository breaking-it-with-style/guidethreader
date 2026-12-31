// Keeps what the black window says in data/what-the-app-said.txt, so a bug report can show it later. Stays on your PC.
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { release } from 'node:os';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SAID = fileURLToPath(new URL('../data/what-the-app-said.txt', import.meta.url));
const BIG = 20 * 1024 * 1024;   // then it starts a new file and keeps the one before

// Never stops the app: if the file can't be written, the app runs on without it.
export function keepWhatItSaid(which, { file = SAID, out = process.stdout, err = process.stderr } = {}) {
  const note = text => { try { appendFileSync(file, text); } catch {} };
  try { mkdirSync(dirname(file), { recursive: true }); if (statSync(file, { throwIfNoEntry: false })?.size > BIG) renameSync(file, file + '.before.txt'); } catch {}
  note(`\n==== ${new Date().toISOString()} ${which}, ${process.platform} ${release()}, Node ${process.version}\n`);
  for (const stream of [out, err]) {
    const write = stream.write.bind(stream);
    stream.write = (piece, ...rest) => { note(typeof piece === 'string' ? piece : Buffer.from(piece)); return write(piece, ...rest); };
  }
  const crashed = error => note('The app stopped: ' + (error?.stack ?? error) + '\n');
  process.on('uncaughtExceptionMonitor', crashed);
  return () => process.off('uncaughtExceptionMonitor', crashed);
}
