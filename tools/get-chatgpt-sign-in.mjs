// Connect ChatGPT: gets the sign-in kit from OpenAI and checks that it is the right one.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// Gets OpenAI's "Sign in with ChatGPT" kit from OpenAI's own GitHub, always this exact version, and gets it ready for the app.
// It needs no npm. What the kit uses comes from npm's site, and every file has to match the fingerprint in OpenAI's own list.
const VERSION = '0a36fefeb913055c8c7a1a29b63d82b96b2e841a';
const FROM = 'https://raw.githubusercontent.com/openai/sign-in-with-chatgpt-devkit/' + VERSION + '/';
const PARTS = ['errors', 'index', 'models', 'oauth', 'responses', 'storage', 'types'];
const USES = ['jose', 'openai', 'proper-lockfile'];
const home = fileURLToPath(new URL('../data/chatgpt-sign-in', import.meta.url));

const get = async url => {
  const answer = await fetch(url);
  if (!answer.ok) throw Error(url + ' answered ' + answer.status);
  return Buffer.from(await answer.arrayBuffer());
};

export function everythingItUses(packages, wanted = USES) {
  const found = new Set(), next = [...wanted];
  while (next.length) {
    const name = next.pop();
    if (found.has(name)) continue;
    if (!packages['node_modules/' + name]) throw Error(name + ' is not in the list of the kit');
    found.add(name);
    next.push(...Object.keys(packages['node_modules/' + name].dependencies ?? {}));
  }
  return [...found];
}

export async function getKit(folder = home) {
  const building = folder + '.new';
  await rm(building, { recursive: true, force: true });
  await mkdir(join(building, 'node_modules'), { recursive: true });
  const { packages } = JSON.parse(await get(FROM + 'package-lock.json'));
  await Promise.all([
    writeFile(join(building, 'package.json'), '{"type":"module"}'),
    ...['LICENSE', 'THIRD_PARTY_NOTICES.md'].map(async name => writeFile(join(building, name), await get(FROM + name))),
    ...PARTS.map(async name => writeFile(join(building, name + '.js'), stripTypeScriptTypes(String(await get(FROM + 'packages/local/src/' + name + '.ts'))))),
    ...everythingItUses(packages).map(async name => {
      const { resolved, integrity } = packages['node_modules/' + name], file = await get(resolved), into = join(building, 'node_modules', name);
      if ('sha512-' + createHash('sha512').update(file).digest('base64') !== integrity) throw Error(name + ' is not the file OpenAI listed');
      await mkdir(into, { recursive: true });
      await writeFile(join(into, 'package.tgz'), file);
      await promisify(execFile)('tar', ['-xzf', 'package.tgz', '--strip-components=1'], { cwd: into, windowsHide: true });
      await rm(join(into, 'package.tgz'));
    }),
  ]);
  await writeFile(join(building, 'ready.txt'), 'OpenAI sign-in kit ' + VERSION + '\n');
  await rm(folder, { recursive: true, force: true });
  await rename(building, folder);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const again = existsSync(join(home, 'ready.txt'));
  console.log(again ? 'The ChatGPT sign-in is on this PC already. You can get it again if something is wrong with it.' :
    'This gets the ChatGPT sign-in from OpenAI, about 2 MB, and puts it in the data folder.');
  console.log('\nIt is made by OpenAI, not by me. You can use it for yourself, but not to make money with it.\nTheir license: https://github.com/openai/sign-in-with-chatgpt-devkit/blob/main/LICENSE\n');
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await ask.question('Type yes and press Enter to get it: ')).trim().toLowerCase();
  ask.close();
  if (answer !== 'yes') console.log('\nOkay, nothing was changed.');
  else try {
    console.log('\nGetting it...');
    await getKit();
    console.log('\nDone. You are not signed in yet, that part is in the app:\n\n  1. Close the app if it is open (the other black window).\n  2. Double-click Start.\n  3. Go to Settings and click Connect ChatGPT.');
  } catch (error) {
    await rm(home + '.new', { recursive: true, force: true });
    console.log('\nThat did not work: ' + error.message + '\nCheck your internet and open this again. Nothing in the app was changed.');
    process.exitCode = 1;
  }
}
