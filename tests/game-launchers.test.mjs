import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanReport, deviceReport, epicApps, isAppId, localGameDevice, mergeApps, recentlyChanged, registryApps, remoteGameDevice, withPicked, xboxApps }
  from '../app/game-devices.mjs';

async function folder(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-launchers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('Epic manifests give each game with its version and add-ons; engines are left out and a download in progress is marked', async t => {
  const directory = await folder(t);
  const item = (name, fields) => writeFile(join(directory, name + '.item'), JSON.stringify(fields));
  await item('a', { AppName: 'Heron', DisplayName: 'Hollowmere', InstallLocation: 'D:\\Epic\\Hollowmere', AppVersionString: '1.0.3', AppCategories: ['public', 'games', 'applications'] });
  await item('b', { AppName: 'HeronIsles', MainGameAppName: 'Heron', DisplayName: 'Hollowmere: Ember Isles', InstallLocation: 'D:\\Epic\\Hollowmere' });
  await item('c', { AppName: 'Forge', DisplayName: 'Invented Engine 5', InstallLocation: 'D:\\Epic\\Engine', AppCategories: ['public', 'engines'] });
  await item('d', { AppName: 'Wren', DisplayName: 'Wrenhaven', InstallLocation: 'D:\\Epic\\Wrenhaven', AppVersionString: '++Wren+Release-2.1', bIsIncompleteInstall: true });
  await writeFile(join(directory, 'broken.item'), '{ not json');
  const apps = await epicApps(directory);
  assert.deepEqual(apps.map(app => [app.appId, app.title, app.build, app.dlc, app.installing ?? false]), [
    ['epic:Heron', 'Hollowmere', '1.0.3', ['Hollowmere: Ember Isles'], false],
    ['epic:Wren', 'Wrenhaven', '++Wren+Release-2.1', [], true]]);
  assert.equal(apps[0].launcher, 'Epic Games Store');
  assert.deepEqual(await epicApps(join(directory, 'missing')), []);
});

test('the registry gives GOG, Ubisoft Connect, EA app and Battle.net games, and every other program as the catch-all', async t => {
  const directory = await folder(t);
  const ubisoft = join(directory, 'Ironvale');
  await mkdir(ubisoft);
  const gog = 'HKLM:\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', uninstall = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
  const rows = [
    { root: gog, key: '1207', values: { gameName: 'Saltwind Odyssey', gameID: '1207', path: 'E:\\GOG\\Saltwind', exe: 'E:\\GOG\\Saltwind\\saltwind.exe', ver: '2.3.1' } },
    { root: gog, key: '1208', values: { gameName: 'Saltwind Odyssey - Tidelands', gameID: '1208', path: 'E:\\GOG\\Saltwind', dependsOn: '1207' } },
    { root: 'HKLM:\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs', key: '4321', values: { InstallDir: ubisoft } },
    { root: 'HKLM:\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs', key: '4322', values: { InstallDir: '' } },
    { root: uninstall, key: 'Uplay Install 4321', values: { DisplayName: 'Ironvale Tactics', DisplayVersion: '1.2', InstallLocation: ubisoft } },
    { root: uninstall, key: 'Steam App 9990', values: { DisplayName: 'Lanternfall', InstallLocation: 'C:\\Steam\\steamapps\\common\\Lanternfall' } },
    { root: uninstall, key: 'Gloamspire', values: { DisplayName: 'Gloamspire', InstallLocation: 'F:\\Blizzard\\Gloamspire',
      UninstallString: '"C:\\ProgramData\\Battle.net\\Agent\\Blizzard Uninstaller.exe" --lang=enUS --uid=gloam --displayname="Gloamspire"' } },
    { root: uninstall, key: 'Battle.net', values: { DisplayName: 'Battle.net', InstallLocation: 'C:\\Battle.net',
      UninstallString: '"C:\\ProgramData\\Battle.net\\Agent\\Blizzard Uninstaller.exe" --uid=battle.net' } },
    { root: uninstall, key: '{0F1E2D3C}', values: { DisplayName: 'Starlit Raceway', Publisher: 'Electronic Arts', InstallLocation: 'G:\\EA Games\\Starlit Raceway',
      UninstallString: 'C:\\ProgramData\\EA Desktop\\EAInstaller\\Starlit\\Cleanup.exe uninstall_game' } },
    { root: uninstall, key: 'PaperLantern_is1', values: { DisplayName: 'Paper Lantern Tycoon', DisplayVersion: '2.0', Publisher: 'Invented Studio',
      DisplayIcon: '"H:\\Games\\Paper Lantern\\lantern.exe",0' } },
    { root: uninstall, key: 'Runtime', values: { DisplayName: 'Some Runtime', SystemComponent: '1', InstallLocation: 'C:\\Runtime' } },
    { root: uninstall, key: 'Patch', values: { DisplayName: 'Some Patch', ParentKeyName: 'Office', InstallLocation: 'C:\\Office' } },
    { root: uninstall, key: 'NoFolder', values: { DisplayName: 'Somewhere Unknown' } },
  ];
  const { games, programs } = await registryApps(rows);
  assert.deepEqual(games.map(game => [game.appId, game.launcher, game.title, game.build, game.dlc]), [
    ['gog:1207', 'GOG', 'Saltwind Odyssey', '2.3.1', ['Saltwind Odyssey - Tidelands']],
    ['ubisoft:4321', 'Ubisoft Connect', 'Ironvale Tactics', '1.2', []],
    ['battlenet:gloam', 'Battle.net', 'Gloamspire', null, []],
    ['ea:{0F1E2D3C}', 'EA app', 'Starlit Raceway', null, []]]);
  assert.deepEqual(programs.map(row => [row.appId, row.title, row.installFolder]), [
    ['program:Battle.net', 'Battle.net', 'C:\\Battle.net'], ['program:PaperLantern_is1', 'Paper Lantern Tycoon', 'H:\\Games\\Paper Lantern']]);
  assert.ok(games.every(game => isAppId(game.appId)) && programs.every(row => isAppId(row.appId)));
});

test('Xbox app games are read from their game config, in an XboxGames folder on any drive', async t => {
  const directory = await folder(t);
  const content = join(directory, 'Brindle Hollow', 'Content');
  await mkdir(content, { recursive: true });
  await writeFile(join(content, 'MicrosoftGame.config'), '<Game><Identity Name="Invented.BrindleHollow" Publisher="CN=x" Version="1.0.12.0"/>' +
    '<ShellVisuals DefaultDisplayName="Brindle Hollow &amp; Friends" /></Game>');
  await mkdir(join(directory, 'GameSave'));
  assert.deepEqual(await xboxApps([directory]), [{ appId: 'xbox:Invented.BrindleHollow', launcher: 'Xbox app', title: 'Brindle Hollow & Friends',
    build: '1.0.12.0', dlc: [], installFolder: content }]);
});

test('one install found by two launchers is listed once, and programs that are a game\'s install are not in the catch-all', () => {
  const steam = [{ appId: '4410', build: '12', dlc: [], installFolder: 'C:\\Steam\\steamapps\\common\\Lanternfall' }];
  const { apps, programs } = mergeApps(steam, {
    games: [{ appId: 'epic:Heron', title: 'Hollowmere', installFolder: 'D:\\Epic\\Hollowmere' },
      { appId: 'ea:dup', title: 'Lanternfall', installFolder: 'c:\\steam\\steamapps\\common\\lanternfall\\' }],
    programs: [{ appId: 'program:a', title: 'Zither', installFolder: 'D:\\Epic\\Hollowmere\\Tools' },
      { appId: 'program:b', title: 'Paper Lantern Tycoon', installFolder: 'H:\\Games\\Paper Lantern' },
      { appId: 'program:c', title: 'Paper Lantern Tycoon (copy)', installFolder: 'h:\\games\\paper lantern' }] });
  assert.deepEqual(apps.map(app => app.appId), ['4410', 'epic:Heron']);
  assert.deepEqual(programs.map(row => row.appId), ['program:b']);
});

test('the PC the app runs on lists every launcher\'s games and the games picked by hand, with their install folders', async t => {
  const directory = await folder(t);
  const install = join(directory, 'Thornwick');
  await mkdir(install);
  await writeFile(join(install, 'Thornwick.exe'), 'MZ');
  const device = withPicked(localGameDevice({ roots: async () => [], folders: async () => ({ documents: join(directory, 'Documents') }),
    launchers: async () => ({ games: [{ appId: 'gog:1207', launcher: 'GOG', title: 'Saltwind Odyssey', build: '2.3.1', dlc: [], installFolder: join(directory, 'Saltwind') }],
      programs: [{ appId: 'program:x', title: 'Paper Lantern Tycoon', build: null, publisher: null, installFolder: join(directory, 'Paper') }] }) }),
  async () => [{ appId: 'folder:abc', title: 'Thornwick', installFolder: install, executable: 'Thornwick.exe' }]);
  assert.deepEqual((await device.installedApps()).map(app => [app.appId, app.title]), [['gog:1207', 'Saltwind Odyssey'], ['folder:abc', 'Thornwick']]);
  assert.equal((await device.savePlaces('gog:1207')).install, join(directory, 'Saltwind'));
  assert.equal((await device.savePlaces('folder:abc')).install, install);
  assert.deepEqual((await device.gameFiles('folder:abc')).map(file => file.name), ['Thornwick.exe']);
  assert.deepEqual((await device.programs()).map(row => row.title), ['Paper Lantern Tycoon']);
});

test('a player\'s game helper reports every launcher\'s games and programs, and the app keeps only well-formed ones', async () => {
  const report = await deviceReport({ roots: async () => [], folders: async () => ({ documents: 'C:\\Users\\Player\\Documents' }),
    launchers: async () => ({ games: [{ appId: 'epic:Heron', launcher: 'Epic Games Store', title: 'Hollowmere', build: '1.0.3', dlc: ['Hollowmere: Ember Isles'],
      installFolder: 'D:\\Epic\\Hollowmere' }], programs: [{ appId: 'program:PaperLantern_is1', title: 'Paper Lantern Tycoon', build: '2.0', publisher: 'Invented Studio',
      installFolder: 'H:\\Games\\Paper Lantern' }] }) });
  assert.deepEqual(report.installs, { 'epic:Heron': 'D:\\Epic\\Hollowmere' });
  const kept = cleanReport({ ...report, label: 'Game helper on SECONDPC', apps: [...report.apps,
    { appId: '4410', build: '12', dlc: ['4411', 'x'] }, { appId: 'epic:../../x', title: 'Bad' }, { appId: 'gog:1', title: '' },
    { appId: 'folder:abc', title: 'Not reported by a helper' }],
  programs: [...report.programs, { appId: 'program:y', title: 'Relative', installFolder: 'Games\\y' }] });
  assert.deepEqual(kept.apps, [
    { appId: 'epic:Heron', launcher: 'Epic Games Store', title: 'Hollowmere', build: '1.0.3', dlc: ['Hollowmere: Ember Isles'] },
    { appId: '4410', build: '12', dlc: ['4411'] }]);
  assert.deepEqual(kept.programs.map(row => row.title), ['Paper Lantern Tycoon']);
  const device = remoteGameDevice(kept);
  assert.equal((await device.savePlaces('epic:Heron')).install, 'D:\\Epic\\Hollowmere');
  assert.equal((await device.programs())[0].installFolder, 'H:\\Games\\Paper Lantern');
});

test('"I just saved" lists the folders with freshly changed files, newest first, and skips caches, logs and old files', async t => {
  const directory = await folder(t);
  const now = Date.now();
  const put = async (path, minutesAgo) => {
    await mkdir(join(directory, ...path.slice(0, -1)), { recursive: true });
    const file = join(directory, ...path);
    await writeFile(file, 'data');
    const at = new Date(now - minutesAgo * 60_000);
    await utimes(file, at, at);
  };
  await put(['Saved Games', 'Mosslight', 'slot1.sav'], 1);
  await put(['Documents', 'My Games', 'Quillfire', 'Saves', 'auto.dat'], 5);
  await put(['Documents', 'My Games', 'Quillfire', 'settings.ini'], 1);
  await put(['Local', 'Some App', 'Cache', 'entry.bin'], 1);
  await put(['Local', 'Some App', 'logs', 'today.log'], 1);
  await put(['Documents', 'Old Game', 'save.dat'], 90);
  const found = await recentlyChanged([join(directory, 'Saved Games'), join(directory, 'Documents'), join(directory, 'Local')], { now });
  assert.deepEqual(found.map(row => [row.path, row.files]), [
    [join(directory, 'Saved Games', 'Mosslight'), ['slot1.sav']],
    [join(directory, 'Documents', 'My Games', 'Quillfire', 'Saves'), ['auto.dat']]]);
});
