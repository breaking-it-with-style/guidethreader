import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';

const actor = { name: 'Held response fixture', passphrase: 'fixture-passphrase-held' };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function setup(t, delay) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-held-'));
  const provider = demoProvider();
  const infer = async request => { await wait(delay); return { model: 'gpt-6.2-sol', effort: request.effort ?? 'high', text: 'Here is your run, kept as written.' }; };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = infer; return account; };
  const app = await startApp({ port: 0, directory, provider, holdAfter: 60, beatEvery: 25 });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register(actor.name, actor.passphrase);
  const origin = 'http://127.0.0.1:' + app.port;
  const token = (await (await fetch(origin + '/companion')).text()).match(/name="guide-token" content="([^"]+)"/)[1];
  let cookie = '';
  const raw = async (op, fields = {}) => {
    const response = await fetch(origin + '/api', { method: 'POST', headers: { origin, cookie, 'content-type': 'application/json', 'x-guide-token': token },
      body: JSON.stringify({ op, ...fields }) });
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: response.status, text: await response.text() };
  };
  await raw('login', actor);
  const { text } = await raw('guide.create', { name: 'Held adventure', region: 'Lantern Harbor', character: 'Wren', identity: fixtureIdentity });
  const { id: campaign } = JSON.parse(text);
  return { app, raw, campaign };
}

test('a slow answer keeps the connection alive, arrives whole and is saved', async t => {
  const { raw, campaign } = await setup(t, 250);
  const rules = '# Run rules\n' + Array.from({ length: 300 }, (_, n) => '- Rule ' + n + ': check the harbor chest ' + n + ' first.').join('\n');
  const offered = JSON.parse((await raw('player.turn', { campaign, message: rules, useModel: true })).text);
  const reply = await raw('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true });
  assert.equal(reply.status, 200);
  assert.match(reply.text, /^ +\{/u, 'the response started early with keep-alive spaces');
  const result = JSON.parse(reply.text);
  assert.equal(result.heldStatus, 200);
  assert.match(result.body.communication[0].text, /kept as written/u);
  const messages = JSON.parse((await raw('guide.messages', { campaign })).text).messages;
  assert.ok(messages.some(row => row.role === 'player' && row.body === rules), 'the long message was saved whole');
  assert.ok(messages.some(row => row.role === 'guide' && /kept as written/u.test(row.body)), 'and the answer with it');
});

test('a quick request answers exactly as before', async t => {
  const { raw, campaign } = await setup(t, 0);
  const quick = await raw('guide.messages', { campaign });
  assert.equal(quick.status, 200);
  assert.ok(Array.isArray(JSON.parse(quick.text).messages), 'not wrapped');
  const missing = await raw('guide.messages', { campaign: 'no-such-adventure' });
  assert.ok(missing.status >= 400 && JSON.parse(missing.text).error, 'a quick error keeps its own status');
});
