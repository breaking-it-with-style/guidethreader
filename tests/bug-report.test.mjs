import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { clean, pack } from '../tools/pack-for-a-bug-report.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), who = { home: 'C:\\Users\\Marlow Finch', user: 'Marlow Finch' };
// Reads the zip the way a program does that has never seen the packer: from the list at its end.
function open(bytes) {
  const end = bytes.length - 22, files = {}; let at = bytes.readUInt32LE(end + 16);
  for (let left = bytes.readUInt16LE(end + 10); left; left--) {
    const size = bytes.readUInt32LE(at + 20), name = bytes.readUInt16LE(at + 28), start = bytes.readUInt32LE(at + 42), path = bytes.toString('utf8', at + 46, at + 46 + name);
    files[path] = inflateRawSync(bytes.subarray(start + 30 + name, start + 30 + name + size)); at += 46 + name;
  }
  return files;
}
function madeUp(t) {
  const home = mkdtempSync(join(tmpdir(), 'ggc-report-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  const put = (name, text) => { mkdirSync(dirname(join(home, name)), { recursive: true }); writeFileSync(join(home, name), text); };
  put('README.md', 'This is version 9.8.7. It is early.'); put('.github/release-notes.md', '**This is the third way I tried it: Written ahead.** More.');
  put('app/changed.mjs', '// my own fix\nconst key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789", myToken = "zz9plural7alpha55zz9plural";\n'); put('app/marlow.mjs', 'export const Marlow = 1;');
  put('trackers/my-game/reader.js', 'function read() {}'); put('trackers/my-game/tracker.json', '{"title":"My Game"}');
  for (const save of ['mysave.sav', 'trackers/my-game/finished.dat', 'trackers/my-game/slot1.json', 'progress.json', 'app/save.txt']) put(save, 'PRIVATE');
  for (const secret of ['data/my-guides/development.sqlite', 'data/chatgpt-sign-in/auth.json', 'data/my-guides/claude/config/.credentials.json', 'guides/bought.json', 'old.zip', 'node.exe', '.env', '.git/config']) put(secret, 'PRIVATE');
  put('data/what-the-app-said.txt', 'Tracker at C:\\Users\\Marlow Finch\\Saved Games\\76561198012345678\\slot.sav\nHello Marlow Finch, marlow@example.com, 192.168.1.20, http://127.0.0.1:18767\nBearer abcdefghijklmnop1234567890\n');
  return home;
}

test('the zip has the app with its changes and what it said, and nothing private', t => {
  const { bytes, left } = pack(madeUp(t), { who }), files = open(bytes), all = Object.values(files).join('\n'), names = Object.keys(files);
  assert.ok(!all.includes('PRIVATE'), 'a private file went in');
  for (const secret of ['Marlow Finch', 'marlow@', '192.168.1.20', '76561198012345678', 'sk-ant', 'plural', 'abcdefghijklmnop1234567890']) assert.ok(!all.includes(secret), secret + ' went in');
  assert.ok(files['app as it is on this PC/app/changed.mjs'].includes('// my own fix'));
  assert.equal(String(files['app as it is on this PC/app/marlow.mjs']), 'export const Marlow = 1;');
  assert.ok(names.includes('app as it is on this PC/trackers/my-game/reader.js') && names.includes('app as it is on this PC/trackers/my-game/tracker.json'));
  assert.match(String(files['what the app said.txt']), /127\.0\.0\.1:18767/);
  const about = String(files['about this report.txt']);
  assert.match(about, /Version: 9\.8\.7/); assert.match(about, /Build: Written ahead/); assert.match(about, /mysave\.sav/);
  assert.ok(['mysave.sav', '.env', 'progress.json'].every(name => left.includes(name)));
});

test('this app goes in untouched, small enough for Discord, and runs out of the zip', t => {
  const { bytes, cleaned, left } = pack(root, { data: join(tmpdir(), 'there-is-no-data-here'), who }), files = open(bytes);
  assert.deepEqual(cleaned, []); assert.ok(bytes.length < 10e6, 'the zip got too big');
  assert.ok(left.every(name => !/\.(mjs|js|cmd|css|html)$/.test(name)));
  const home = mkdtempSync(join(tmpdir(), 'ggc-out-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(home, name)), { recursive: true }); writeFileSync(join(home, name), text); }
  const inside = join(home, 'app as it is on this PC');
  assert.equal(readFileSync(join(inside, 'app/server.mjs'), 'utf8'), readFileSync(join(root, 'app/server.mjs'), 'utf8'));
  const run = spawnSync(process.execPath, ['-e', 'import("./app/my-pc.mjs").then(m => console.log(typeof m.startMyPc))'], { cwd: inside, encoding: 'utf8' });
  assert.equal(run.stdout.trim(), 'function', run.stderr);
  const again = spawnSync(process.execPath, ['tools/pack-for-a-bug-report.mjs'], { cwd: inside, encoding: 'utf8', env: { ...process.env, GGC_OPEN: '' } });
  assert.equal(again.status, 0, again.stderr); assert.match(again.stdout, /Done/); assert.ok(readdirSync(inside).some(name => /^Bug report .*\.zip$/.test(name)));
});

test('what the app says is kept, a crash too', t => {
  const home = mkdtempSync(join(tmpdir(), 'ggc-said-')); t.after(() => rmSync(home, { recursive: true, force: true }));
  mkdirSync(join(home, 'app')); cpSync(join(root, 'app/what-it-said.mjs'), join(home, 'app/what-it-said.mjs'));
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', 'import { keepWhatItSaid } from "./app/what-it-said.mjs"; keepWhatItSaid("Start"); console.log("hello out"); console.error("hello err"); setTimeout(() => { throw Error("it broke here"); }, 10);'], { cwd: home, encoding: 'utf8' });
  assert.notEqual(run.status, 0); assert.match(run.stdout, /hello out/);
  const said = readFileSync(join(home, 'data/what-the-app-said.txt'), 'utf8');
  for (const line of [/Start, /, /hello out/, /hello err/, /The app stopped: Error: it broke here/]) assert.match(said, line);
  assert.ok(existsSync(join(home, 'data')));
});

test('names and keys come out in every way they get written', () => {
  for (const text of ['C:\\Users\\Marlow Finch\\x', 'C:/Users/Marlow Finch/x', '"C:\\\\Users\\\\Marlow Finch\\\\x"', 'file:///C:/Users/Marlow%20Finch/x', '/home/marlow/x', 'D:\\Users\\Somebody Else\\x']) assert.ok(!/marlow|somebody/i.test(clean(text, who)), text + ' -> ' + clean(text, who));
  assert.equal(clean('version 1.2.3, 18767, 401 of 400 gems', who), 'version 1.2.3, 18767, 401 of 400 gems');
});
