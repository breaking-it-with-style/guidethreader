// Runs trackers made as a program of their own, for games that need more than one small file.
import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

const NAME = /^[a-z0-9][a-z0-9-]{0,60}$/u;
export const programName = value => typeof value === 'string' && NAME.test(value) ? value : null;

export function trackerPrograms(folder, { command = ['python3'], file = 'main.py', timeoutMs = 300_000 } = {}) {
  const running = new Map();
  const path = name => join(folder, name, file);

  function start(name) {
    const child = spawn(command[0], [...command.slice(1), path(name)], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, PYTHONUTF8: '1' } });
    const entry = { child, waiting: [], parts: [] };
    const end = () => {
      if (running.get(name) === entry) running.delete(name);
      for (const done of entry.waiting.splice(0)) done(null);
    };
    child.on('error', end);
    child.on('exit', end);
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => {
      for (let from = 0; from < chunk.length;) {
        const stop = chunk.indexOf(10, from);
        if (stop < 0) { entry.parts.push(chunk.subarray(from)); break; }
        entry.parts.push(chunk.subarray(from, stop));
        const line = Buffer.concat(entry.parts).toString('utf8');
        entry.parts = [];
        entry.waiting.shift()?.(line);
        from = stop + 1;
      }
    });
    running.set(name, entry);
    return entry;
  }

  const version = name => programName(name) ? stat(path(name)).then(info => info.mtimeMs, () => null) : Promise.resolve(null);
  const fresh = async name => {
    const now = await version(name), entry = running.get(name);
    if (entry && entry.version !== now) { running.delete(name); entry.child.kill(); }
    return now;
  };

  const once = (name, request, now) => new Promise((resolve, reject) => {
    const entry = running.get(name) ?? Object.assign(start(name), { version: now });
    const failed = () => reject(new Error('The tracker\'s program stopped without an answer.'));
    const timer = setTimeout(() => { entry.child.kill(); failed(); }, timeoutMs);
    entry.waiting.push(line => {
      clearTimeout(timer);
      if (line === null) return failed();
      let answer;
      try { answer = JSON.parse(line); } catch { return reject(new Error('The tracker\'s program gave an answer that could not be read.')); }
      if (answer?.ok !== true) return reject(new Error(String(answer?.error ?? 'The tracker\'s program could not do this.').slice(0, 4_000)));
      resolve(answer);
    });
    entry.child.stdin.write(JSON.stringify(request) + '\n');
  });

  const chains = new Map();
  return {
    version,
    ask(name, request) {
      if (!programName(name)) return Promise.reject(new Error('This tracker names no valid program.'));
      const next = (chains.get(name) ?? Promise.resolve()).then(async () => once(name, request, await fresh(name)));
      chains.set(name, next.catch(() => {}));
      return next;
    },
    close() { for (const entry of [...running.values()]) entry.child.kill(); running.clear(); },
  };
}
