// Finds installed games on Windows: Steam, Epic, GOG, Ubisoft, EA, Battle.net, Xbox, and anything else.
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { windowsSteamRoots } from './tracker-local.mjs';
import { demand } from '../base/contracts.mjs';

const number = /^\d{1,12}$/u;
const run = promisify(execFile);

const INSTALLED = 4, DOWNLOADING = 2 | 256 | 512 | 1024;

export async function installedSteamApps(roots) {
  return (await steamApps(roots)).map(({ installFolder, ...app }) => app);
}

async function steamApps(roots) {
  const libraries = new Set();
  for (const path of roots) {
    if (!path || !isAbsolute(path) || /^[/\\]{2}/u.test(path)) continue;
    libraries.add(join(path, 'steamapps'));
    const index = await readFile(join(path, 'steamapps', 'libraryfolders.vdf'), 'utf8').catch(() => '');
    for (const match of index.matchAll(/^\s*"path"\s+"([^"]+)"\s*$/gimu)) {
      const directory = match[1].replaceAll('\\\\', '\\');
      if (isAbsolute(directory) && !/^[/\\]{2}/u.test(directory)) libraries.add(join(directory, 'steamapps'));
    }
  }
  const found = new Map();
  for (const library of libraries) {
    let root, names;
    try { root = await realpath(library); names = await readdir(root); } catch { continue; }
    for (const name of names.filter(file => /^appmanifest_\d{1,12}\.acf$/u.test(file)).slice(0, 50_000)) {
      const path = join(root, name);
      const info = await stat(path).catch(() => null);
      if (!info?.isFile() || info.size > 32_000_000) continue;
      const raw = await readFile(path, 'utf8').catch(() => '');
      if (!/^\s*"AppState"\s*\{/iu.test(raw)) continue;
      const field = key => raw.match(new RegExp('^\\s*"' + key + '"\\s+"([^"\\r\\n]+)"\\s*$', 'imu'))?.[1];
      const appId = field('appid'), build = field('buildid'), flags = field('StateFlags'), folder = field('installdir');
      if (!number.test(appId ?? '') || name !== 'appmanifest_' + appId + '.acf' || !number.test(flags ?? '') ||
        !(Number(flags) & (INSTALLED | DOWNLOADING))) continue;
      if (!folder || basename(folder) !== folder || dirname(join(root, 'common', folder)) !== join(root, 'common')) continue;
      const dlc = [...new Set([...raw.matchAll(/^\s*"dlcappid"\s+"(\d{1,12})"\s*$/gimu)].map(match => match[1]))];
      const installing = !(Number(flags) & INSTALLED);
      const usable = value => number.test(value ?? '') && Number(value) > 0 ? value : null;
      const app = { appId, build: installing ? usable(field('TargetBuildID')) ?? usable(build) : usable(build), dlc,
        installFolder: join(root, 'common', folder) };
      if (!found.has(appId)) found.set(appId, installing ? { ...app, installing: true } : app);
    }
  }
  return [...found.values()];
}

export async function gameFiles(installFolder, { depth = 12, limit = 20_000 } = {}) {
  if (!installFolder || !isAbsolute(installFolder)) return [];
  const found = [];
  const walk = async (folder, level) => {
    if (found.length >= limit) return;
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (found.length >= limit) return;
      const path = join(folder, entry.name);
      if (entry.isDirectory() && level < depth) await walk(path, level + 1);
      else if (entry.isFile() && /\.exe$/iu.test(entry.name)) {
        const info = await stat(path).catch(() => null);
        if (info) found.push({ path: path.slice(installFolder.length).replace(/^[\\/]+/u, '').replaceAll('/', '\\'), name: entry.name, size: info.size });
      }
    }
  };
  await walk(installFolder, 0);
  return found.sort((a, b) => b.size - a.size || a.path.localeCompare(b.path));
}

const STEAM_ID64_BASE = 76561197960265728n;

export async function savePlaces(roots, appId, { folders = windowsKnownFolders } = {}) {
  const known = await folders();
  const apps = await steamApps(roots);
  const steam = roots.find(path => path && isAbsolute(path)) ?? null;
  const users = steam ? (await readdir(join(steam, 'userdata'), { withFileTypes: true }).catch(() => []))
    .filter(entry => entry.isDirectory() && /^[1-9]\d{0,11}$/u.test(entry.name)).map(entry => entry.name) : [];
  return {
    ...known,
    steamUserdata: steam ? join(steam, 'userdata') : null,
    install: apps.find(app => app.appId === String(appId))?.installFolder ?? null,
    steamAccounts: users.map(account => ({ account, id64: String(STEAM_ID64_BASE + BigInt(account)) })),
  };
}

export async function windowsKnownFolders() {
  const home = process.env.USERPROFILE ?? homedir();
  const local = process.env.LOCALAPPDATA ?? join(home, 'AppData', 'Local');
  const fallback = { userProfile: home, documents: join(home, 'Documents'), savedGames: join(home, 'Saved Games'),
    localAppData: local, localLow: join(dirname(local), 'LocalLow'), roamingAppData: process.env.APPDATA ?? join(home, 'AppData', 'Roaming'),
    publicDocuments: join(process.env.PUBLIC ?? 'C:\\Users\\Public', 'Documents'), programData: process.env.ProgramData ?? 'C:\\ProgramData' };
  if (process.platform !== 'win32') return fallback;
  const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = "$s=(New-Object -ComObject Shell.Application).NameSpace('shell:SavedGames');" +
    "[pscustomobject]@{documents=[Environment]::GetFolderPath('MyDocuments');savedGames=$(if($s){$s.Self.Path}else{''})} | ConvertTo-Json -Compress";
  const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 30_000, maxBuffer: 1_048_576, windowsHide: true })
    .catch(() => ({ stdout: '' }));
  let found = {};
  try { found = JSON.parse(stdout); } catch {   }
  const usable = path => typeof path === 'string' && isAbsolute(path) ? path : null;
  return { ...fallback, documents: usable(found.documents) ?? fallback.documents, savedGames: usable(found.savedGames) ?? fallback.savedGames };
}

const LAUNCHER_ID = /^(?:epic|gog|ubisoft|ea|battlenet|xbox|program|folder):[\w.{}@+~-]{1,120}$/u;
export const isAppId = value => typeof value === 'string' && (number.test(value) || LAUNCHER_ID.test(value));
const idPart = value => String(value ?? '').replace(/[^\w.{}@+~-]+/gu, '_').slice(0, 120);
const plainText = (value, limit = 200) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit) : '';
const version = value => typeof value === 'string' && /^[\w.+-]{1,80}$/u.test(value.trim()) ? value.trim() : null;
const localFolder = path => typeof path === 'string' && isAbsolute(path) && !/^[/\\]{2}/u.test(path) ? path.replace(/[\\/]+$/u, '') || path : null;
const folded = path => path.replaceAll('/', '\\').replace(/\\+$/u, '').toLowerCase() + '\\';
const within = (child, parent) => folded(child).startsWith(folded(parent));
const isFolder = path => stat(path).then(info => info.isDirectory(), () => false);

export async function epicApps(folder = join(process.env.ProgramData ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')) {
  const items = [];
  for (const name of (await readdir(folder).catch(() => [])).filter(file => /\.item$/iu.test(file)).slice(0, 50_000)) {
    const path = join(folder, name), info = await stat(path).catch(() => null);
    if (!info?.isFile() || info.size > 32_000_000) continue;
    try { const item = JSON.parse(await readFile(path, 'utf8')); if (item && typeof item === 'object') items.push(item); } catch {   }
  }
  const notGame = item => Array.isArray(item.AppCategories) && !item.AppCategories.includes('games') &&
    item.AppCategories.some(category => /^(?:engines?|plugins?|addons?|tools?|digitalextras)$/iu.test(String(category)));
  return items.filter(item => typeof item.AppName === 'string' && plainText(item.DisplayName) && localFolder(item.InstallLocation) &&
    (!item.MainGameAppName || item.MainGameAppName === item.AppName) && !notGame(item)).map(item => ({
    appId: 'epic:' + idPart(item.AppName), launcher: 'Epic Games Store', title: plainText(item.DisplayName), build: version(item.AppVersionString),
    dlc: items.filter(other => other.MainGameAppName === item.AppName && other.AppName !== item.AppName && plainText(other.DisplayName))
      .map(other => plainText(other.DisplayName)).sort(),
    installFolder: localFolder(item.InstallLocation), ...(item.bIsIncompleteInstall === true ? { installing: true } : {}) }));
}

const REGISTRY_ROOTS = [
  'HKLM:\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', 'HKLM:\\SOFTWARE\\GOG.com\\Games',
  'HKLM:\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs', 'HKLM:\\SOFTWARE\\Ubisoft\\Launcher\\Installs',
  'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'];
export async function windowsRegistry() {
  if (process.platform !== 'win32') return [];
  const powershell = join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;$rows=foreach($r in @(' + REGISTRY_ROOTS.map(root => "'" + root + "'").join(',') +
    ')){if(Test-Path $r){Get-ChildItem $r -ErrorAction SilentlyContinue|ForEach-Object{$k=$_;$v=@{};' +
    'foreach($n in $k.GetValueNames()){if($n){$v[$n]=[string]$k.GetValue($n)}};[pscustomobject]@{root=$r;key=$k.PSChildName;values=$v}}}};' +
    'ConvertTo-Json -InputObject @($rows) -Depth 4 -Compress';
  const { stdout } = await run(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 120_000, maxBuffer: 256 * 1024 * 1024, windowsHide: true });
  const rows = JSON.parse(stdout || '[]');
  return (Array.isArray(rows) ? rows : [rows]).filter(row => typeof row?.root === 'string' && typeof row.key === 'string' && row.values && typeof row.values === 'object');
}

export async function xboxApps(bases) {
  const roots = bases ?? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(letter => letter + ':\\XboxGames');
  const found = [];
  for (const base of roots) {
    for (const entry of await readdir(base, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory()) continue;
      const content = join(base, entry.name, 'Content');
      const config = await readFile(join(content, 'MicrosoftGame.config'), 'utf8').catch(() => '');
      const identity = config.match(/<Identity\b[^>]*\bName="([^"]{1,120})"/u)?.[1];
      if (!identity) continue;
      const shown = config.match(/<ShellVisuals\b[^>]*\bDefaultDisplayName="([^"]{1,200})"/u)?.[1];
      const title = shown && !/^ms-resource:/iu.test(shown) ? plainText(shown.replace(/&amp;/gu, '&').replace(/&apos;/gu, "'").replace(/&quot;/gu, '"')) : plainText(entry.name);
      found.push({ appId: 'xbox:' + idPart(identity), launcher: 'Xbox app', title, build: version(config.match(/<Identity\b[^>]*\bVersion="([^"]{1,80})"/u)?.[1]),
        dlc: [], installFolder: content });
    }
  }
  return found;
}

export async function registryApps(rows) {
  const games = [], programs = [];
  const under = (row, tail) => row.root.replaceAll('/', '\\').toLowerCase().endsWith(tail);
  const value = (row, name) => typeof row.values[name] === 'string' ? row.values[name] : '';
  const gog = rows.filter(row => under(row, '\\gog.com\\games'));
  for (const row of gog) {
    const folder = localFolder(value(row, 'path')), id = value(row, 'gameID') || row.key;
    if (!folder || !value(row, 'exe') || value(row, 'dependsOn') || !plainText(value(row, 'gameName'))) continue;
    games.push({ appId: 'gog:' + idPart(id), launcher: 'GOG', title: plainText(value(row, 'gameName')), build: version(value(row, 'ver') || value(row, 'version')),
      dlc: gog.filter(other => other !== row && (value(other, 'dependsOn') === id || !value(other, 'exe') && localFolder(value(other, 'path')) &&
        folded(localFolder(value(other, 'path'))) === folded(folder))).map(other => plainText(value(other, 'gameName'))).filter(Boolean).sort(),
      installFolder: folder });
  }
  const uninstall = rows.filter(row => under(row, '\\currentversion\\uninstall'));
  for (const row of rows.filter(row => under(row, '\\ubisoft\\launcher\\installs'))) {
    const folder = localFolder(value(row, 'InstallDir'));
    if (!folder || !await isFolder(folder)) continue;
    const named = uninstall.find(other => other.key === 'Uplay Install ' + row.key);
    games.push({ appId: 'ubisoft:' + idPart(row.key), launcher: 'Ubisoft Connect', title: plainText(named && value(named, 'DisplayName')) || plainText(basename(folder)),
      build: version(named && value(named, 'DisplayVersion')), dlc: [], installFolder: folder });
  }
  for (const row of uninstall) {
    const title = plainText(value(row, 'DisplayName'));
    if (!title || /^(?:Steam App \d+|Uplay Install \d+)$/u.test(row.key) || value(row, 'SystemComponent') === '1' || value(row, 'ParentKeyName') ||
      /update|hotfix/iu.test(value(row, 'ReleaseType'))) continue;
    const icon = value(row, 'DisplayIcon').replace(/^"|"?,?-?\d*$/gu, '');
    const folder = localFolder(value(row, 'InstallLocation').replace(/^"|"$/gu, '')) ?? (/\.exe$/iu.test(icon) ? localFolder(dirname(icon)) : null);
    if (!folder) continue;
    const remove = value(row, 'UninstallString');
    const blizzard = /battle\.net/iu.test(remove) && remove.match(/--uid=([\w.-]{1,80})/u)?.[1];
    const ea = /EAInstaller|[\\/]EA Desktop[\\/]|[\\/]Origin[\\/]/iu.test(remove) || /^electronic arts/iu.test(value(row, 'Publisher'));
    const build = version(value(row, 'DisplayVersion'));
    if (blizzard && !/^battle\.?net$/iu.test(blizzard)) games.push({ appId: 'battlenet:' + idPart(blizzard), launcher: 'Battle.net', title, build, dlc: [], installFolder: folder });
    else if (ea && !/^(?:EA app|EA Desktop|Origin)$/iu.test(title)) games.push({ appId: 'ea:' + idPart(row.key), launcher: 'EA app', title, build, dlc: [], installFolder: folder });
    else programs.push({ appId: 'program:' + idPart(row.key), title, build, publisher: plainText(value(row, 'Publisher'), 80) || null, installFolder: folder });
  }
  return { games, programs };
}

export async function windowsLaunchers({ registry = windowsRegistry, epic = epicApps, xbox = xboxApps } = {}) {
  const [rows, fromEpic, fromXbox] = await Promise.all([registry().catch(() => []), epic().catch(() => []), xbox().catch(() => [])]);
  const { games, programs } = await registryApps(rows);
  return { games: [...fromEpic, ...games, ...fromXbox], programs };
}

export function mergeApps(steam, { games = [], programs = [] } = {}) {
  const apps = [...steam], taken = steam.map(app => app.installFolder).filter(Boolean);
  for (const game of games) {
    if (!game.installFolder || apps.some(app => app.appId === game.appId) || taken.some(folder => folded(folder) === folded(game.installFolder))) continue;
    apps.push(game); taken.push(game.installFolder);
  }
  const listed = [];
  for (const program of [...programs].sort((a, b) => a.title.localeCompare(b.title))) {
    if (taken.some(folder => within(program.installFolder, folder)) || /[\\/]steamapps[\\/]/iu.test(program.installFolder) ||
      listed.some(row => row.appId === program.appId || folded(row.installFolder) === folded(program.installFolder))) continue;
    listed.push(program);
  }
  return { apps, programs: listed };
}

export function withPicked(device, picked) {
  if (!device) return device;
  const extra = async () => { const rows = await picked(); return Array.isArray(rows) ? rows : []; };
  return { ...device,
    installedApps: async () => {
      const apps = await device.installedApps();
      return [...apps, ...(await extra()).filter(row => !apps.some(app => app.appId === row.appId))
        .map(row => ({ appId: row.appId, title: row.title, launcher: null, build: null, dlc: [], picked: true }))];
    },
    savePlaces: async appId => {
      const places = await device.savePlaces(appId), own = (await extra()).find(row => row.appId === String(appId));
      return own && !places.install ? { ...places, install: own.installFolder } : places;
    },
    ...(device.gameFiles ? { gameFiles: async appId => {
      const own = (await extra()).find(row => row.appId === String(appId));
      return own ? gameFiles(own.installFolder) : device.gameFiles(appId);
    } } : {}) };
}

const PLACE_LABELS = { documents: 'Documents', savedGames: 'Saved Games', localAppData: 'AppData\\Local', localLow: 'AppData\\LocalLow',
  roamingAppData: 'AppData\\Roaming', publicDocuments: 'Public Documents', userProfile: 'Your user folder', steamUserdata: 'Steam\\userdata' };

export async function browseFolder(path, places = {}) {
  if (!path) {
    const drives = [];
    for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') if (await isFolder(letter + ':\\')) drives.push({ name: letter + ':', path: letter + ':\\' });
    const usual = Object.entries(PLACE_LABELS).filter(([key]) => typeof places[key] === 'string' && isAbsolute(places[key])).map(([key, name]) => ({ name, path: places[key] }));
    return { path: null, parent: null, folders: [...usual, ...drives], files: [] };
  }
  demand(typeof path === 'string' && path.length <= 4_000 && isAbsolute(path) && !/^[/\\]{2}/u.test(path) && !path.split(/[\\/]+/u).includes('..') && await isFolder(path),
    'device_folder', 'That folder could not be opened.', 404);
  const folders = [], files = [];
  for (const entry of (await readdir(path, { withFileTypes: true }).catch(() => [])).slice(0, 200_000)) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) folders.push({ name: entry.name, path: full });
    else if (entry.isFile()) {
      const info = await stat(full).catch(() => null);
      if (info) files.push({ name: entry.name, size: info.size, modified: info.mtimeMs });
    }
  }
  folders.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => b.modified - a.modified);
  return { path, parent: dirname(path) === path ? null : dirname(path), folders: folders.slice(0, 50_000), files: files.slice(0, 50_000) };
}

const NOISY_FOLDER = /^(?:te?mp|cache|caches|.*[ _.-]cache|cache[ _.-].*|logs?|crash.*|user data|webcache|inetcache|history|cookies|microsoft|google|mozilla|bravesoftware|discord|onedrive|nvidia.*|amd|intel|node_modules|\.git|npm-cache|pip|gameguidecreator|openai|anthropic.*|claude.*|codex|programs|tempstate|localcache|ac|d3dscache|dxcache|squirreltemp|connecteddevicesplatform)$/iu;
const NOISY_FILE = /\.(?:log|tmp|temp|etl|lock|lck|ldb|pf|dmp|journal|db-wal|db-shm|wal|crdownload|part|ini|cfg)$|^(?:lockfile|log)$/iu;

export async function recentlyChanged(folders, { minutes = 20, now = Date.now(), budget = 1_000_000, limit = 100 } = {}) {
  const since = now - minutes * 60_000, found = new Map();
  let seen = 0;
  const queue = [...new Set(folders.filter(folder => typeof folder === 'string' && isAbsolute(folder)))].map(folder => [folder, 0]);
  while (queue.length && seen < budget) {
    const [folder, level] = queue.shift();
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      if (++seen > budget) break;
      const full = join(folder, entry.name);
      if (entry.isDirectory()) { if (level < 6 && !NOISY_FOLDER.test(entry.name)) queue.push([full, level + 1]); continue; }
      if (!entry.isFile() || NOISY_FILE.test(entry.name)) continue;
      const info = await stat(full).catch(() => null);
      if (!info || info.mtimeMs < since || info.mtimeMs > now + 60_000) continue;
      const row = found.get(folder) ?? { path: folder, files: [], modified: 0 };
      row.files.push(entry.name); row.modified = Math.max(row.modified, info.mtimeMs);
      found.set(folder, row);
    }
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified).slice(0, limit).map(row => ({ ...row, files: row.files.slice(0, 200) }));
}

export async function programAt(folder, file) {
  demand(typeof folder === 'string' && folder.length <= 4_000 && isAbsolute(folder) && !/^[/\\]{2}/u.test(folder) && !folder.split(/[\\/]+/u).includes('..') &&
    typeof file === 'string' && /^[^\\/:*?"<>|]{1,200}\.exe$/iu.test(file), 'device_program', 'Choose the game\'s program (.exe).');
  demand(await stat(join(folder, file)).then(info => info.isFile(), () => false), 'device_program', 'That program could not be found.', 404);
  return { folder: folder.replace(/[\\/]+$/u, '') || folder, file };
}

export function localGameDevice({ roots = windowsSteamRoots, folders = windowsKnownFolders, launchers = windowsLaunchers, cacheFor = 30_000 } = {}) {
  let cache = null;
  const load = async () => mergeApps(await steamApps(await roots()).catch(() => []), await launchers().catch(() => ({ games: [], programs: [] })));
  const all = () => {
    if (!cache || Date.now() - cache.at > cacheFor) cache = { at: Date.now(), value: load() };
    return cache.value;
  };
  const installOf = async appId => (await all()).apps.find(app => app.appId === String(appId))?.installFolder ?? null;
  const places = async () => { const { install, ...rest } = await savePlaces(await roots(), '', { folders }); return rest; };
  return { label: 'This PC', installedApps: async () => (await all()).apps.map(({ installFolder, ...app }) => app),
    programs: async () => (await all()).programs,
    installFolders: async () => (await all()).apps.map(app => app.installFolder).filter(Boolean),
    savePlaces: async appId => ({ ...await places(), install: await installOf(appId) }),
    gameFiles: async appId => gameFiles(await installOf(appId)),
    browse: async path => browseFolder(path, await places()),
    recent: async extra => {
      const known = await places();
      return recentlyChanged([...['savedGames', 'documents', 'localLow', 'roamingAppData', 'localAppData', 'publicDocuments', 'steamUserdata']
        .map(key => known[key]), ...(extra ?? [])]);
    },
    program: programAt };
}

export async function deviceReport({ roots = windowsSteamRoots, folders = windowsKnownFolders, launchers = windowsLaunchers } = {}) {
  const found = await roots();
  const { apps, programs } = mergeApps(await steamApps(found), await launchers().catch(() => ({ games: [], programs: [] })));
  const { install, ...places } = await savePlaces(found, '', { folders });
  return { apps: apps.map(({ installFolder, ...app }) => app),
    installs: Object.fromEntries(apps.map(app => [app.appId, app.installFolder])), programs: programs.slice(0, 50_000), places };
}

const PLACE_NAMES = ['userProfile', 'documents', 'savedGames', 'localAppData', 'localLow', 'roamingAppData', 'publicDocuments',
  'programData', 'steamUserdata'];
export const windowsPath = value => typeof value === 'string' && value.length <= 4_000 && /^[a-z]:[\\/]/iu.test(value) &&
  !/[\0<>"|?*]/u.test(value.slice(2)) && !value.split(/[\\/]+/u).includes('..') ? value : null;

export function cleanReport(report) {
  const apps = (Array.isArray(report?.apps) ? report.apps : []).slice(0, 100_000).filter(app => isAppId(app?.appId) && !/^(?:program|folder):/u.test(app.appId) &&
    (number.test(app.appId) || plainText(app.title))).map(app => number.test(app.appId) ? {
    appId: app.appId, build: number.test(app.build ?? '') ? app.build : null,
    dlc: (Array.isArray(app.dlc) ? app.dlc : []).filter(id => number.test(String(id))).map(String).slice(0, 20_000),
    ...(app.installing === true ? { installing: true } : {}) } : {
    appId: app.appId, launcher: plainText(app.launcher, 40) || null, title: plainText(app.title), build: version(app.build),
    dlc: (Array.isArray(app.dlc) ? app.dlc : []).map(name => plainText(name)).filter(Boolean).slice(0, 20_000),
    ...(app.installing === true ? { installing: true } : {}) });
  const programs = (Array.isArray(report?.programs) ? report.programs : []).slice(0, 50_000)
    .filter(row => /^program:/u.test(row?.appId ?? '') && isAppId(row.appId) && plainText(row.title) && windowsPath(row.installFolder))
    .map(row => ({ appId: row.appId, title: plainText(row.title), build: version(row.build), publisher: plainText(row.publisher, 80) || null, installFolder: row.installFolder }));
  const installs = Object.fromEntries(apps.map(app => [app.appId, windowsPath(report.installs?.[app.appId])]).filter(([, path]) => path));
  const places = Object.fromEntries(PLACE_NAMES.map(name => [name, windowsPath(report.places?.[name])]));
  places.steamAccounts = (Array.isArray(report.places?.steamAccounts) ? report.places.steamAccounts : []).slice(0, 1_000)
    .filter(row => /^[1-9]\d{0,11}$/u.test(row?.account ?? '') && /^\d{17}$/u.test(row?.id64 ?? ''))
    .map(({ account, id64 }) => ({ account, id64 }));
  const label = typeof report?.label === 'string' ? report.label.replace(/[^\p{L}\p{N} ._'()-]/gu, '').trim().slice(0, 60) : '';
  return { label: label || 'Your PC', apps, installs, programs, places };
}

export function remoteGameDevice(report) {
  return { label: 'Your PC', remote: true, installedApps: async () => report.apps, programs: async () => report.programs ?? [],
    savePlaces: async appId => ({ ...report.places, install: report.installs[String(appId)] ?? null }),
    program: async (folder, file) => {
      demand(windowsPath(folder) && typeof file === 'string' && /^[^\\/:*?"<>|]{1,200}\.exe$/iu.test(file), 'device_program', 'Choose the game\'s program (.exe).');
      return { folder: folder.replace(/[\\/]+$/u, '') || folder, file };
    } };
}

export async function shownFolder(device, path) {
  if (device?.remote) return Boolean(windowsPath(path));
  return Boolean(device?.browse) && await device.browse(path).then(() => true, () => false);
}

export function shownNames(value) {
  return (Array.isArray(value) ? value : []).filter(name => typeof name === 'string' && name.length <= 120 && !/[\\/]/u.test(name)).slice(0, 20_000);
}
