import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLinks, citationReader, lineNames, pageNames } from '../app/guide-citations.mjs';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';

const filler = ' Walk along the path, open the door and talk to the keeper before you leave the area.'.repeat(30);
const page = (title, body) => `<html><head><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p><p>${filler}</p></body></html>`;
const HARBOR = 'https://guides.example/lanternfall/harbor', TOWER = 'https://guides.example/lanternfall/bell-tower',
  WIKI = 'https://wiki.example/lanternfall/harbor-charms';
const pages = {
  [HARBOR]: page('Lantern Harbor collectibles', 'The Brine Lantern sits under the Gullwing Pier. The Saltglass Charm is on the crane above the Fishmonger stall.'),
  [TOWER]: page('Bell Tower collectibles', 'The Rusted Bell hangs at the top. Climb the Ivy Wall to the Owl Nest for the Feather Pin.'),
  [WIKI]: page('Harbor charms', 'Saltglass Charm: crane above the Fishmonger stall in Lantern Harbor. Brine Lantern: Gullwing Pier.'),
};
function site(extra = {}) {
  const asked = [];
  const fetcher = async url => {
    const href = String(url);
    asked.push(href);
    if (href.endsWith('/robots.txt')) return new Response('User-agent: *\nAllow: /\n', { status: 200, headers: { 'content-type': 'text/plain' } });
    const body = { ...pages, ...extra }[href];
    return body ? new Response(body, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) :
      new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } });
  };
  return { asked, fetcher, read: citationReader({ fetcher, publicHost: async host => host.endsWith('.example') }) };
}
const read = async (text, sources = []) => site().read(text, { sources });

test('a line\'s names are its bold text and the capitalised words inside sentences, not its links or first words', () => {
  const names = lineNames('- [ ] **Brine Lantern** — Look under the Gullwing Pier at low tide. ([guides.example](https://guides.example/x))');
  assert.deepEqual([...names].sort(), ['brine', 'gullwing', 'lantern', 'pier']);
  assert.equal(pageNames('<p>too short to judge</p>'), null, 'a page with almost no readable text is not judged');
});

test('a link to a neighbouring page that does not state the line moves to the reply\'s page that does', async () => {
  const line = '- [ ] **Saltglass Charm** — On the crane above the **Fishmonger** stall in **Lantern Harbor**. ([guides.example](' + TOWER + '))';
  const text = line + '\n- [ ] **Brine Lantern** — Under the **Gullwing Pier**. ([guides.example](' + HARBOR + '))';
  const { text: fixed, changes } = checkLinks(text, await read(text));
  assert.equal(fixed.split('\n')[0], line.replace(TOWER, HARBOR), 'only the link changes; the words stay');
  assert.equal(fixed.split('\n')[1], text.split('\n')[1], 'a right link is kept');
  assert.deepEqual(changes.map(row => row.to), [HARBOR]);
});

test('a page the web search used can take the link, and with no page that states it the link is dropped, not the words', async () => {
  const line = 'The **Saltglass Charm** is on the crane above the **Fishmonger** stall. ([guides.example](' + TOWER + '))';
  const moved = checkLinks(line, await read(line, [{ url: WIKI, title: 'Harbor charms' }]));
  assert.match(moved.text, new RegExp('\\(\\[wiki\\.example\\]\\(' + WIKI.replaceAll('.', '\\.') + '\\)\\)$', 'u'));
  const dropped = checkLinks(line, await read(line));
  assert.equal(dropped.text, 'The **Saltglass Charm** is on the crane above the **Fishmonger** stall.');
});

test('right links, unreadable pages, lines with few names and replies without links are left exactly as written', async () => {
  const right = '**Brine Lantern** under the **Gullwing Pier** in **Lantern Harbor**. ([guides.example](' + HARBOR + '))';
  assert.equal(checkLinks(right, await read(right)).text, right);
  const unreadable = '**Saltglass Charm** above the **Fishmonger** stall. ([gone.example](https://gone.example/page))';
  assert.equal(checkLinks(unreadable, await read(unreadable)).text, unreadable, 'a page that cannot be read is not judged');
  const vague = 'Go at night. ([guides.example](' + TOWER + '))';
  assert.equal(checkLinks(vague, await read(vague)).text, vague, 'too few names to judge');
  const plainText = 'Sure, the harbor is worth a second visit later.';
  assert.equal(checkLinks(plainText, await read(plainText)).text, plainText);
  assert.equal((await read(plainText)).size, 0, 'no links, no pages read');
});

async function chat(t, fetcher, reply) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-citations-'));
  const provider = demoProvider();
  const infer = async request => ({ model: 'gpt-6.2-sol', effort: request.effort ?? 'high', text: reply, searchSources: [{ url: HARBOR, title: 'Harbor' }] });
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const app = await startApp({ port: 0, directory, provider, publicFetcher: fetcher, publicHost: async host => host.endsWith('.example') });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register('Citation owner', 'fixture-passphrase-only');
  const api = await demoClient(app, { name: 'Citation owner', passphrase: 'fixture-passphrase-only' });
  const { id: campaign } = await api('guide.create', { name: 'Citation adventure', region: 'Lantern Harbor', character: 'Wren', identity: fixtureIdentity });
  const offered = await api('player.turn', { campaign, message: 'wheres the saltglass charm in the harbor', useModel: true });
  return offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
}
const answer = '**Saltglass Charm** — on the crane above the **Fishmonger** stall in **Lantern Harbor**. ([guides.example](' + TOWER + '))\n<<<JOURNAL>>>\nUNCHANGED';

test('a chat answer links the page that states it, and is otherwise exactly what the model wrote', async t => {
  const { fetcher } = site();
  const reply = await chat(t, fetcher, answer);
  assert.equal(reply.answerStatus, 'full');
  assert.equal(reply.communication[0].text, answer.split('\n')[0].replace(TOWER, HARBOR));
});

test('when the guide pages cannot be read the chat answer goes out exactly as written', async t => {
  const reply = await chat(t, async () => { throw Error('offline'); }, answer);
  assert.equal(reply.answerStatus, 'full');
  assert.equal(reply.communication[0].text, answer.split('\n')[0]);
});
