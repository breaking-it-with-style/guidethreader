// Puts the trackers from trackers/ into the app at every start.
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Trackers people hand to each other live in trackers/<game>/ next to the app: reader.js and tracker.json.
// tracker.json says where the save is with %LOCALAPPDATA%, %USERPROFILE% and so on, so the same folder works on everybody's PC.
const fill = (value, environment) => typeof value === 'string' ? value.replace(/%([A-Za-z_()0-9]+)%/gu, (all, name) => (environment[name] ?? environment[name.toUpperCase()])?.replaceAll('\\', '/') ?? all)
  : Array.isArray(value) ? value.map(one => fill(one, environment))
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, fill(one, environment)])) : value;

export async function putTrackersIn(from, to, { environment = process.env, say = console.log } = {}) {
  const put = [];
  for (const entry of await readdir(from, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory()) {
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/u.test(entry.name)) { say('Tracker left out: the folder "' + entry.name + '" may only have lowercase letters, numbers and dashes in its name.'); continue; }
    try {
      const info = fill(JSON.parse(await readFile(join(from, entry.name, 'tracker.json'), 'utf8')), environment), home = join(to, entry.name);
      await mkdir(home, { recursive: true });
      await copyFile(join(from, entry.name, 'reader.js'), join(home, 'reader.js'));
      await writeFile(join(home, 'tracker.json'), JSON.stringify(info, null, 2));
      put.push(info.title);
    } catch (error) { say('Tracker left out: ' + entry.name + ' (' + error.message + ')'); }
  }
  return put;
}
