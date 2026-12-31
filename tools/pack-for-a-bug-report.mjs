// Pack for a bug report: makes a small zip of the app and what it said, without your account, your saves or your AI sign-in.
//   node tools/pack-for-a-bug-report.mjs
// Only kinds of files that are on the lists below go in. Everything else is named in the zip as left out, so nobody has to guess.
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, release, userInfo } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const NEVER = new Set(['data', '.git', '.github', 'node_modules', 'pictures', 'guides', 'tests', 'node.exe', 'node.exe license.txt', 'manual.html']);
const CODE = /\.(mjs|js|cjs|css|html|cmd|ps1|py|sh|md|svg)$/i;          // what the app is made of
const JSON_OK = /^(base|samples)\/|^trackers\/[^/]+\/tracker\.json$/;   // a .json anywhere else could be somebody's save
const BIG = 5 * 1024 * 1024, SAID_MOST = 2 * 1024 * 1024;

// Takes out what looks private: your Windows name, mail addresses, keys, passwords, network addresses, long numbers from save folders.
// The app's own files only lose keys and the way to your own folder. The rest of the list also finds normal code, and then the app would be broken.
export function clean(text, { home = homedir(), user = userInfo().username, code = false } = {}) {
  let left = String(text);
  const exact = find => find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), slashes = home.replaceAll('\\', '/');
  for (const way of new Set([home, slashes, home.replaceAll('\\', '\\\\'), encodeURI(slashes)])) if (way.length > 2) left = left.replace(new RegExp(exact(way), 'gi'), '(home)');
  left = left.replace(/\b(?:sk|pk|rk|gh[a-z]|github_pat|xox[a-z]|AIza|hf|glpat)[-_]?(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{16,}/g, '(key)')
    .replace(/\beyJ[\w-]{10,}(?:\.[\w-]+)+/g, '(key)')
    .replace(/((?:key|token|secret|password)["']?\s*[:=]\s*["'])(?=[^"'\s]*\d)[A-Za-z0-9_+/=]{20,}(["'])/gi, '$1(key)$2');
  if (code) return left;
  left = left.replace(/([\\/]+(?:Users|home)[\\/]+)[^\\/\r\n"'<>|]+/gi, '$1(name)');
  if (user && user.length > 2) left = left.replace(new RegExp('(?<![\\p{L}\\p{N}])' + exact(user) + '(?![\\p{L}\\p{N}])', 'giu'), '(name)');
  return left.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '(mail)').replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{12,}/gi, '$1 (key)')
    .replace(/((?:api[_-]?key|token|secret|password|passphrase)["']?\s*[:=]\s*["']?)[^"'\s]{6,}/gi, '$1(taken out)')
    .replace(/\b(?!127\.0\.0\.1\b|0\.0\.0\.0\b)(?:\d{1,3}\.){3}\d{1,3}\b/g, '(address)').replace(/(?<![\w.])\d{15,20}(?![\w.])/g, '(number)');
}

export function zip(files, when = new Date()) {   // [{ name, bytes }], a normal zip any computer opens
  const parts = [], list = []; let at = 0;
  const time = when.getHours() << 11 | when.getMinutes() << 5 | when.getSeconds() >> 1, day = when.getFullYear() - 1980 << 9 | when.getMonth() + 1 << 5 | when.getDate();
  for (const { name, bytes } of files) {
    const path = Buffer.from(name), small = deflateRawSync(bytes), head = Buffer.alloc(30), row = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x800, 6); head.writeUInt16LE(8, 8); head.writeUInt16LE(time, 10); head.writeUInt16LE(day, 12);
    head.writeUInt32LE(crc32(bytes), 14); head.writeUInt32LE(small.length, 18); head.writeUInt32LE(bytes.length, 22); head.writeUInt16LE(path.length, 26);
    row.writeUInt32LE(0x02014b50); row.writeUInt16LE(20, 4); head.copy(row, 6, 4, 28); row.writeUInt32LE(at, 42);
    parts.push(head, path, small); list.push(row, path); at += 30 + path.length + small.length;
  }
  const middle = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(middle.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, middle, end]);
}

export function pack(root, { data = join(root, 'data'), who, now = new Date() } = {}) {
  const files = [], left = [], cleaned = [];
  const walk = folder => {
    for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
      const path = join(folder, entry.name), name = relative(root, path).replaceAll('\\', '/');
      if (NEVER.has(name.toLowerCase())) continue;
      if (entry.isDirectory()) { walk(path); continue; }
      if (/\.zip$/i.test(name) && !name.includes('/')) continue;
      if (!entry.isFile() || !(CODE.test(name) || /\.json$/i.test(name) && JSON_OK.test(name) || ['LICENSE', '.gitignore', '.gitattributes'].includes(name)) || lstatSync(path).size > BIG) { left.push(name); continue; }
      const text = readFileSync(path, 'utf8'), safe = clean(text, { ...who, code: true });
      if (safe !== text) cleaned.push(name);
      files.push({ name: 'app as it is on this PC/' + name, bytes: safe === text ? readFileSync(path) : Buffer.from(safe) });
    }
  };
  walk(root);
  const read = path => existsSync(path) ? readFileSync(path, 'utf8') : '';
  const about = read(join(root, 'README.md')).match(/This is version ([\w.]+\d)/)?.[1] ?? 'not known';
  const build = read(join(root, '.github', 'release-notes.md')).match(/tried it: ([^*]+?)\.\*\*/)?.[1] ?? 'not known';
  const inside = folder => existsSync(join(data, folder)) ? readdirSync(join(data, folder), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name) : [];
  const said = read(join(data, 'what-the-app-said.txt')), last = clean(said.slice(-SAID_MOST), who);
  const facts = clean(['GuideThreader, packed for a bug report', '',
    'Version: ' + about, 'Build: ' + build, 'Packed: ' + now.toISOString(),
    'Computer: ' + ({ win32: 'Windows', darwin: 'Mac', linux: 'Linux' }[process.platform] ?? process.platform) + ' ' + release() + ', ' + process.arch, 'Node: ' + process.version,
    'ChatGPT connected: ' + (existsSync(join(data, 'chatgpt-sign-in')) ? 'the sign-in is there' : 'no'), 'Claude connected: ' + (existsSync(join(data, 'my-guides', 'claude', 'config', '.credentials.json')) ? 'yes' : 'no'),
    'Trackers in the app: ' + (inside('my-guides/trackers').join(', ') || 'none'), '',
    'What is in here: the app the way it is on this PC, changes included, and what the app said.',
    'What is not: accounts, guides, saves, AI sign-ins, pictures, the tests and node.exe.', '',
    'Left out, because it could be private: ' + (left.length ? '\n  ' + left.join('\n  ') : 'nothing'),
    'Something private was taken out of: ' + (cleaned.length ? '\n  ' + cleaned.join('\n  ') : 'nothing'), ''].join('\r\n'), who);
  files.unshift({ name: 'about this report.txt', bytes: Buffer.from(facts) },
    { name: 'what the app said.txt', bytes: Buffer.from(last ? (said.length > SAID_MOST ? '(This is the end of it. The rest was too long.)\n' : '') + last : 'Nothing yet. The app has not been opened since this was added.\n') });
  return { files, left, cleaned, bytes: zip(files, now) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url)), now = new Date(), two = n => String(n).padStart(2, '0');
  const { left, bytes } = pack(root, { now });
  const file = join(root, `Bug report ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.zip`);
  writeFileSync(file, bytes);
  console.log(`\nDone. It's in this folder:\n\n  ${basename(file)}  (${(bytes.length / 1048576).toFixed(1)} MB)\n`);
  console.log('Your account, your guides, your saves and your AI sign-in are not in there.');
  if (left.length) console.log(`\nAlso left out, in case it's private:\n  ${left.slice(0, 20).join('\n  ')}${left.length > 20 ? `\n  and ${left.length - 20} more, they're listed in the zip` : ''}`);
  console.log('\nNow drop it in a post in #bug-reports on the Discord:  https://discord.gg/4XMC6UKAdE');
  console.log('Or in an issue on GitHub:  https://github.com/breaking-it-with-style/guidethreader/issues/new?template=something-is-wrong.yml');
  console.log('\nSay what you did, what happened, and what should have happened. A picture helps.\n');
  if (process.platform === 'win32' && process.env.GGC_OPEN === '1') spawn('explorer.exe', ['/select,"' + file + '"'], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).on('error', () => {}).unref();
}
