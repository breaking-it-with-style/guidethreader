import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { boxedInstructions } from '../app/two-boxes.mjs';
import { companionInstructions } from '../app/conversation.mjs';
import { findMap, lookAtMaps, mapShelf, pictureType, splitMaps } from '../app/guide-maps.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const MAPS = [
  { name: '7-1-1 Freight Recall', file: '7-1-1.png', text: ['1. Tin Whistle: from the start east', 'Boss: from chest 1 south'] },
  { name: '7-1-2 Night Freight', file: '7-1-2.png', text: ['1. Brass Key: north of the start'] },
  { name: '7-1-3 Dry Dock', file: null, text: ['1. Rope: beside the start'] },
];
async function shelfWith(t, game = 'Lantern Bay') {
  const folder = await mkdtemp(join(tmpdir(), 'ggc-maps-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(join(folder, 'lantern-bay', 'maps'), { recursive: true });
  await writeFile(join(folder, 'lantern-bay', 'maps.json'), JSON.stringify({ game, maps: MAPS }));
  await writeFile(join(folder, 'lantern-bay', 'maps', '7-1-1.png'), PNG);
  return mapShelf(folder);
}

test('lines that ask for a map are told apart from parts of the save and videos', () => {
  assert.deepEqual(splitMaps(['- map: 7-1-1', 'bag · rope', 'Maps: `7-1-2`', 'video: 7-1-1 chests', 'map room · keys']), { maps: ['7-1-1', '7-1-2'], rest: ['bag · rope', 'video: 7-1-1 chests', 'map room · keys'] });
});

test('a map is found by its number or its words, and a number it does not have never matches', () => {
  assert.equal(findMap(MAPS, '7-1-2')?.name, '7-1-2 Night Freight');
  assert.equal(findMap(MAPS, 'mission 7-1-1 Freight Recall')?.name, '7-1-1 Freight Recall');
  assert.equal(findMap(MAPS, 'Night Freight')?.name, '7-1-2 Night Freight');
  assert.equal(findMap(MAPS, '7-1-9'), null);
  assert.equal(findMap(MAPS, 'Harbor office'), null);
});

test('a game\'s own map comes with its words, its picture and the address for the page', async t => {
  const maps = await shelfWith(t), shelf = await maps.of('Lantern Bay');
  assert.equal(await maps.of('Another Game'), null);
  const { told, pictures } = await lookAtMaps(['7-1-1', '7-1-2', '7-1-3', '9-9-9'], { shelf, maps });
  assert.deepEqual(told['7-1-1'], { map: '7-1-1 Freight Recall', show: '/guide-maps/lantern-bay/7-1-1.png', about: MAPS[0].text, picture: 'picture 1 below' });
  assert.deepEqual(pictures, [{ name: '7-1-1 Freight Recall', type: 'image/png', data: PNG.toString('base64') }]);
  for (const name of ['7-1-2', '7-1-3']) { assert.equal(told[name].show, undefined); assert.match(told[name].picture, /can't be shown/u); assert.equal(told[name].about.length, 1); }
  assert.match(told['9-9-9'], /No map with that name/u);
});

test('asking for a whole place tells which other maps have that name', async () => {
  const shelf = { folder: 'lantern-bay', maps: ['Salt Mine: Upper Floor', 'Salt Mine: Lower Floor', 'Harbor'].map(name => ({ name, file: null, text: ['1. Rope: north.'] })) }, maps = { picture: () => null };
  const { told } = await lookAtMaps(['Salt Mine', 'Salt Mine: Lower Floor', 'Harbor'], { shelf, maps });
  assert.deepEqual(told['Salt Mine']['other maps with this name'], ['Salt Mine: Lower Floor']);
  for (const name of ['Salt Mine: Lower Floor', 'Harbor']) assert.equal('other maps with this name' in told[name], false);
});

test('only a picture inside a game\'s maps folder has an address', async t => {
  const maps = await shelfWith(t);
  assert.equal(maps.asset('/guide-maps/lantern-bay/7-1-1.png')[1], 'image/png');
  for (const url of ['/guide-maps/lantern-bay/../maps.json', '/guide-maps/lantern-bay/maps.json', '/guide-maps/../x/a.png', '/guide-maps/lantern-bay/%2e%2e/a.png', '/guide-maps/a.png']) assert.equal(maps.asset(url), null, url);
});

test('a map on a guide site is found on its page, opened and shown with its own address', async () => {
  const page = 'https://guides.example/harbor-run', image = 'https://guides.example/up/Harbor-Run-Map.png';
  const fetcher = async address => String(address).endsWith('/robots.txt') ? new Response('<Error/>', { status: 403, headers: { 'content-type': 'application/xml' } }) :
    String(address) === image ? new Response(PNG, { headers: { 'content-type': 'image/png' } }) : new Response('no', { status: 404 });
  const findPictures = async text => text.replace(page, image);
  const { told, pictures } = await lookAtMaps([page + ' Harbor Run Map', 'https://guides.example/gone Lost Map'], { fetcher, findPictures: async text => text.includes('gone') ? '[Lost Map (picture on this page)](https://guides.example/gone)' : findPictures(text), publicHost: async () => true });
  assert.deepEqual(told[page + ' Harbor Run Map'], { map: 'Harbor Run Map', show: image, picture: 'picture 1 below' });
  assert.equal(pictures[0].data, PNG.toString('base64'));
  assert.match(told['https://guides.example/gone Lost Map'], /No picture with that name/u);
});

test('what a picture is goes by its bytes', () => {
  assert.equal(pictureType(PNG), 'image/png');
  assert.equal(pictureType(Buffer.from('RIFF0000WEBPVP8 ')), 'image/webp');
  assert.equal(pictureType(Buffer.from('<html>not a picture')), null);
});

test('the rules say that maps can be looked at', () => {
  for (const rules of [companionInstructions, boxedInstructions]) { assert.match(rules, /"map: Harbor Run"/u); assert.doesNotMatch(rules, /You can't see the map/u); }
});

test('the writer asks for a map, sees it, and the page can show it', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-maps-app-')), home = join(directory, 'tracker-programs', 'lantern-bay');
  await mkdir(join(home, 'maps'), { recursive: true });
  await writeFile(join(home, 'maps.json'), JSON.stringify({ game: fixtureIdentity.title, maps: MAPS }));
  await writeFile(join(home, 'maps', '7-1-1.png'), PNG);
  const runs = [], reply = '1. **Tin Whistle**: east of the start.\n\n![7-1-1 map](/guide-maps/lantern-bay/7-1-1.png)';
  const program = { prepare: async () => {}, forget: async () => {}, run: async turn => { runs.push(turn);
    return { result: { is_error: false, result: turn.pictures ? reply : '<<<READ SAVE>>>\nmap: 7-1-1', usage: {} }, fetched: [] }; } };
  const app = await startApp({ port: 0, directory, provider: demoProvider(), claude: program });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const actor = { name: 'Map owner', passphrase: 'fixture-passphrase-only' }, { id: profile } = app.db.register(actor.name, actor.passphrase);
  app.db.run('UPDATE profiles SET admin=1 WHERE id=?', profile);
  const api = await demoClient(app, actor);
  await api('guide.claude', { enabled: true });
  const { id: campaign } = await api('guide.create', { name: 'Map run', region: 'Harbor', character: 'Wren', identity: fixtureIdentity });
  const offered = await api('player.turn', { campaign, message: 'where is the tin whistle', useModel: true });
  const answer = offered.approval ? await api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  assert.match(runs[0].prompt, /Maps were made for this game/u);
  assert.equal(runs[0].pictures, undefined);
  assert.equal(runs[1].pictures[0].type, 'image/png');
  assert.match(runs[1].prompt, /from the start east/u);
  assert.match(JSON.stringify(answer), /\]\(\/guide-maps\/lantern-bay\/7-1-1\.png\)/u);
  const shown = await fetch('http://127.0.0.1:' + app.port + '/guide-maps/lantern-bay/7-1-1.png');
  assert.equal(shown.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await shown.arrayBuffer()), PNG);
  const gone = await fetch('http://127.0.0.1:' + app.port + '/guide-maps/lantern-bay/7-1-2.png');
  await gone.arrayBuffer();
  assert.ok(gone.status >= 400);
});
