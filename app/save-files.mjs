// Finds the newest save and reads a copy of it. Never writes.
import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, parse } from 'node:path';

export const MAX_SAVE_BYTES = 256 * 1024 * 1024;

export const matcher = pattern => {
  const text = String(pattern);
  if (!text.includes('*')) return name => name.toLowerCase() === text.toLowerCase();
  const expression = new RegExp('^' + text.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/gu, '\\$&')).join('.*') + '$', 'iu');
  return name => expression.test(name);
};

async function expand(pattern) {
  const { root } = parse(pattern);
  let found = [root];
  for (const segment of pattern.slice(root.length).split(/[\\/]+/u).filter(Boolean)) {
    if (!segment.includes('*')) { found = found.map(base => join(base, segment)); continue; }
    const test = matcher(segment), next = [];
    for (const base of found.slice(0, 5_000)) {
      const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) if (entry.isDirectory() && test(entry.name)) next.push(join(base, entry.name));
    }
    found = next;
  }
  return found.slice(0, 5_000);
}

export async function latestSaves(folders, patterns) {
  let best = { folder: null, files: [], newest: -1 };
  for (const pattern of folders) for (const saveFolder of await expand(pattern)) {
    const names = await readdir(saveFolder, { withFileTypes: true }).catch(() => []);
    const files = [];
    for (const entry of names.filter(item => item.isFile() && patterns.some(test => test(item.name)))) {
      const info = await stat(join(saveFolder, entry.name)).catch(() => null);
      if (info) files.push({ name: entry.name, size: info.size, modified: info.mtimeMs });
    }
    const newest = Math.max(-1, ...files.map(file => file.modified));
    if (files.length && newest > best.newest) best = { folder: saveFolder, files: files.sort((a, b) => a.name.localeCompare(b.name)), newest };
  }
  return best;
}

export async function copies(saveFolder, files, limit = MAX_SAVE_BYTES) {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > limit) throw Object.assign(new Error('The save files are larger than a tracker reads.'), { code: 'save_too_large' });
  const out = [];
  for (const file of [...files].sort((a, b) => b.modified - a.modified || a.name.localeCompare(b.name)))
    out.push({ name: file.name, bytes: await readFile(join(saveFolder, file.name)), modified: file.modified });
  return out;
}

export async function readLatestSave(folders, filePatterns, limit) {
  const found = await latestSaves(folders.filter(path => typeof path === 'string' && isAbsolute(path)), filePatterns.map(matcher));
  return found.files.length ? { folder: found.folder, files: await copies(found.folder, found.files, limit) } : null;
}
