import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPhase4C } from './server.mjs';
import { demoClient, demoProvider } from './preview.mjs';
import { installedSteamApps } from './game-devices.mjs';

const manifest = ({ appId, build, flags = 4, folder = 'Game' + appId, dlc = [] }) => `"AppState"
{
\t"appid"\t\t"${appId}"
\t"StateFlags"\t\t"${flags}"
\t"installdir"\t\t"${folder}"
\t"buildid"\t\t"${build}"
\t"InstalledDepots"
\t{
${dlc.map(id => `\t\t"${Number(id) + 1}"\n\t\t{\n\t\t\t"manifest"\t\t"1"\n\t\t\t"dlcappid"\t\t"${id}"\n\t\t}`).join('\n')}
\t}
}`;

test('every fully installed Steam app in every library is found, with its build and installed DLC', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-steam-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const main = join(directory, 'Steam'), second = join(directory, 'Games');
  await mkdir(join(main, 'steamapps'), { recursive: true });
  await mkdir(join(second, 'steamapps'), { recursive: true });
  await writeFile(join(main, 'steamapps', 'libraryfolders.vdf'),
    `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${main.replaceAll('\\', '\\\\')}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${second.replaceAll('\\', '\\\\')}"\n\t}\n}`);
  await writeFile(join(main, 'steamapps', 'appmanifest_700.acf'), manifest({ appId: '700', build: '81', dlc: ['701', '702'] }));
  await writeFile(join(second, 'steamapps', 'appmanifest_900.acf'), manifest({ appId: '900', build: '12' }));
  await writeFile(join(second, 'steamapps', 'appmanifest_905.acf'),
    manifest({ appId: '905', build: '0', flags: 1042 }).replace('"buildid"', '"TargetBuildID"\t\t"4410"\n\t"buildid"'));
  await writeFile(join(second, 'steamapps', 'appmanifest_906.acf'), manifest({ appId: '906', build: '7', flags: 6 }));
  await writeFile(join(second, 'steamapps', 'appmanifest_901.acf'), manifest({ appId: '901', build: '3', flags: 1 }));
  await writeFile(join(second, 'steamapps', 'appmanifest_902.acf'), manifest({ appId: '903', build: '3' }));
  await writeFile(join(second, 'steamapps', 'appmanifest_904.acf'), manifest({ appId: '904', build: '3', folder: '..' }));
  const found = await installedSteamApps([main]);
  assert.deepEqual(found.sort((a, b) => a.appId.localeCompare(b.appId)), [
    { appId: '700', build: '81', dlc: ['701', '702'] }, { appId: '900', build: '12', dlc: [] },
    { appId: '905', build: '4410', dlc: [], installing: true }, { appId: '906', build: '7', dlc: [] }]);
});

function store(records) {
  const asked = [];
  const fetcher = async url => {
    url = new URL(url);
    if (url.pathname === '/robots.txt') return new Response('', { status: 404 });
    const id = url.searchParams.get('appids');
    asked.push(id);
    const data = records[id];
    return new Response(JSON.stringify({ [id]: data ? { success: true, data: { steam_appid: Number(id), ...data } } : { success: false } }),
      { headers: { 'content-type': 'application/json' } });
  };
  return { fetcher, asked };
}

test('Add a game lists the owner\'s installed games with their store details, and makes the guide from one', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-add-'));
  const { fetcher, asked } = store({
    700: { type: 'game', name: 'Emberfall Chronicles', release_date: { date: '3 Mar, 2025' }, platforms: { windows: true },
      publishers: ['Lantern Works'], header_image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/700/header.jpg',
      screenshots: [{ path_full: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/700/ss_harbor.1920x1080.jpg?t=5' },
        { path_full: 'https://images.example.org/apps/700/elsewhere.jpg' }] },
    701: { type: 'dlc', name: 'Emberfall: Frost Isles' }, 702: { type: 'dlc', name: 'Emberfall: Artbook' },
    800: { type: 'game', name: 'Abyss Garden', release_date: { date: '1 Jan, 2024' }, platforms: { windows: true } },
    228980: { type: 'tool', name: 'Steamworks Common Redistributables' },
  });
  const gameDevice = { label: 'This PC', installedApps: async () => [
    { appId: '700', build: '81', dlc: ['701', '702'] }, { appId: '228980', build: '5', dlc: [] }, { appId: '800', build: '9', dlc: [], installing: true }] };
  const app = await startPhase4C({ port: 0, directory, provider: demoProvider(), publicFetcher: fetcher, gameDevice });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = { name: 'Add owner', passphrase: 'fixture-passphrase-only' };
  const profile = app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);

  const listed = await api('guide.installed', {});
  assert.equal(listed.device, 'This PC');
  assert.deepEqual(listed.games.map(game => [game.title, game.build, game.dlc]),
    [['Abyss Garden', '9', []], ['Emberfall Chronicles', '81', ['Emberfall: Artbook', 'Emberfall: Frost Isles']]], 'tools are not games');
  assert.deepEqual(listed.games.map(game => [game.installed, game.installing ?? false]), [[false, true], [true, false]],
    'a game still downloading says so');
  const first = asked.length;
  await api('guide.installed', {});
  assert.equal(asked.length, first);

  const game = listed.games.find(row => row.title === 'Emberfall Chronicles');
  const made = await api('guide.create', { name: game.title, region: 'Start of the game', identification: game.id, resumeExisting: true,
    identity: { title: game.title, release: game.release, platform: game.platforms[0], edition: game.edition, launcher: 'Steam',
      patch: 'Steam build ' + game.build, difficulty: 'Unknown', dlc: game.dlc, mods: [] } });
  const identity = app.db.game(app.db.campaign(profile.id, made.id).game).identity;
  assert.equal(identity.patch, 'Steam build 81');
  assert.deepEqual(identity.dlc, ['Emberfall: Artbook', 'Emberfall: Frost Isles']);
  const key = 'guide.presentation.' + app.db.campaign(profile.id, made.id).game;
  const kept = app.db.setting(key);
  assert.equal(kept?.art, game.art, 'the store art is kept for the game');
  assert.equal(kept.hero, 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/700/library_hero.jpg', 'with the wide hero for Home');
  assert.deepEqual(kept.scenes, ['https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/700/ss_harbor.1920x1080.jpg?t=5'],
    'and the store screenshots only from the store\'s own image hosts');
  app.db.set(key, { ...kept, hero: undefined, scenes: undefined, artVersion: undefined });
  const shown = await api('guide.library', {});
  assert.equal(shown.presentations[app.db.campaign(profile.id, made.id).game].hero, kept.hero);
  assert.equal(app.db.setting(key).hero, kept.hero);
  assert.equal(app.db.setting(key).publisher, 'Lantern Works', 'the rest of the record stays');

  app.db.register('Second player', 'fixture-passphrase-two', profile.id);
  const theirs = await demoClient(app, { name: 'Second player', passphrase: 'fixture-passphrase-two' });
  assert.deepEqual(await theirs('guide.installed', {}), { device: null, games: [] });
});

test('a game inside a collection is picked by its program: the install\'s programs are listed, and the game keeps the collection\'s store record', async t => {
  const install = await mkdtemp(join(tmpdir(), 'ggc-collection-'));
  t.after(() => rm(install, { recursive: true, force: true }));
  await mkdir(join(install, 'First Tale', 'bin'), { recursive: true });
  await mkdir(join(install, 'Second Tale'), { recursive: true });
  await writeFile(join(install, 'First Tale', 'bin', 'FIRST_TALE.exe'), Buffer.alloc(3000));
  await writeFile(join(install, 'Second Tale', 'SecondTale.EXE'), Buffer.alloc(5000));
  await writeFile(join(install, 'launcher.exe'), Buffer.alloc(100));
  await writeFile(join(install, 'Second Tale', 'readme.txt'), 'notes');
  const { gameFiles } = await import('./game-devices.mjs');
  assert.deepEqual((await gameFiles(install)).map(file => [file.path, file.size]),
    [['Second Tale\\SecondTale.EXE', 5000], ['First Tale\\bin\\FIRST_TALE.exe', 3000], ['launcher.exe', 100]]);
  assert.deepEqual(await gameFiles(null), []);

  const directory = await mkdtemp(join(tmpdir(), 'ggc-add-collection-'));
  const { fetcher } = store({ 760: { type: 'game', name: 'Tales Collection', release_date: { date: '5 May, 2024' }, platforms: { windows: true },
    header_image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/760/header.jpg', screenshots: [] } });
  const gameDevice = { label: 'This PC', installedApps: async () => [{ appId: '760', build: '30', dlc: [] }],
    gameFiles: async appId => appId === '760' ? gameFiles(install) : [] };
  const app = await startPhase4C({ port: 0, directory, provider: demoProvider(), publicFetcher: fetcher, gameDevice });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = { name: 'Collection owner', passphrase: 'fixture-passphrase-only' };
  const profile = app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const [collection] = (await api('guide.installed', {})).games;
  const { files } = await api('guide.installed.files', { id: collection.id });
  assert.equal(files[0].name, 'SecondTale.EXE');
  const made = await api('guide.create', { name: 'Second Tale', region: 'Start of the game', identification: collection.id, resumeExisting: true,
    identity: { title: 'Second Tale', release: collection.release, platform: collection.platforms[0], edition: collection.edition, launcher: 'Steam',
      patch: 'Steam build 30', difficulty: 'Unknown', dlc: [], mods: [], collection: collection.title, executable: files[0].path } });
  const game = app.db.campaign(profile.id, made.id).game;
  assert.deepEqual([app.db.game(game).identity.title, app.db.game(game).identity.collection, app.db.game(game).identity.executable],
    ['Second Tale', 'Tales Collection', 'Second Tale\\SecondTale.EXE']);
  assert.equal(app.db.setting('guide.presentation.' + game)?.id, '760', 'the game keeps its collection\'s Steam app and art');
  const other = await mkdtemp(join(tmpdir(), 'ggc-add-plain-'));
  const plain = await startPhase4C({ port: 0, directory: other, provider: demoProvider(), publicFetcher: fetcher,
    gameDevice: { label: 'This PC', installedApps: async () => [{ appId: '760', build: '30', dlc: [] }] } });
  t.after(async () => { await plain.close(); await rm(other, { recursive: true, force: true }); });
  plain.db.register(owner.name, owner.passphrase);
  assert.deepEqual(await (await demoClient(plain, owner))('guide.installed.files', { id: '760' }), { files: null });
});

test('the live app, which is given no fetcher, still brings an older game record up to the wide art', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-art-'));
  const { fetcher } = store({ 910: { type: 'game', name: 'Mirror Basin', release_date: { date: '9 Sep, 2025' }, platforms: { windows: true },
    header_image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/910/header.jpg', screenshots: [] } });
  const original = globalThis.fetch;
  globalThis.fetch = (url, options) => new URL(url).hostname === 'store.steampowered.com' ? fetcher(url) : original(url, options);
  const app = await startPhase4C({ port: 0, directory, provider: demoProvider() });
  t.after(async () => { globalThis.fetch = original; await app.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = { name: 'Art owner', passphrase: 'fixture-passphrase-only' };
  const profile = app.db.register(owner.name, owner.passphrase);
  const api = await demoClient(app, owner);
  const { id } = await api('guide.create', { name: 'Mirror run', region: 'Start', identity: { title: 'Mirror Basin', release: '2025',
    platform: 'Windows', edition: 'Steam', patch: 'Unknown', difficulty: 'Unknown', dlc: [], mods: [] } });
  const game = app.db.campaign(profile.id, id).game;
  app.db.set('guide.presentation.' + game, { id: '910', art: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/910/header.jpg' });
  const shown = await api('guide.library', {});
  assert.equal(shown.presentations[game].hero, 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/910/library_hero.jpg');
});