import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { companionInstructions } from '../app/conversation.mjs';

const actor = { name: 'File chat fixture', passphrase: 'fixture-passphrase-files' };
const none = { kind: 'none', subject: '', value: '' };

async function setup(t, infer) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-file-chat-'));
  const provider = demoProvider(), calls = [];
  const wrapped = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort ?? 'high', ...await infer(request, calls.length) }; };
  provider.infer = wrapped;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = wrapped; return account; };
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register(actor.name, actor.passphrase);
  const api = await demoClient(app, actor);
  const { id: campaign } = await api('guide.create', { name: 'File chat adventure', region: 'Lantern Harbor', character: 'Wren', identity: fixtureIdentity });
  const approve = async offered => offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  const ask = async message => approve(await api('player.turn', { campaign, message, useModel: true }));
  return { app, api, ask, approve, calls, campaign };
}
const upload = (api, campaign, name, text) => api('guide.attachment.upload', { campaign, name, content: Buffer.from(text).toString('base64') });
const developer = request => request.input.find(row => row.role === 'developer' && row.content.startsWith('Current adventure state')).content;

test('a file the player just uploaded reaches the guide whole, without being sorted first', async t => {
  const rule = 'From Ember Gate on, stay at most two levels above the area\'s recommended level.';
  const { api, ask, calls, campaign } = await setup(t, () => ({ text: 'Got it: I\'ll keep you within two levels.' }));
  await upload(api, campaign, 'my leveling rule.md', '# Leveling\n\n' + rule + '\n\n' + 'Route notes for the harbor.\n'.repeat(400));
  await ask('can u check the md i put in, its got my rull for leveling going forward');
  const context = developer(calls[0]);
  assert.match(context, /my leveling rule\.md/u);
  assert.ok(context.includes(rule), 'the rule itself');
  assert.equal(context.split('Route notes for the harbor.').length - 1, 400, 'the whole file, not a slice');
});

test('a file uploaded long before the recent conversation still reaches the guide whole', async t => {
  const { app, api, ask, calls, campaign } = await setup(t, () => ({ text: 'Sure.' }));
  const old = await upload(api, campaign, 'run rules.md', 'Always do the ferry races before leaving an area.');
  app.db.run('UPDATE guide_attachments SET at=? WHERE id=?', 1, old.id);
  for (let n = 0; n < 14; n++) await ask('quick question ' + n + ' about the harbor');
  const context = developer(calls.at(-1));
  assert.match(context, /run rules\.md/u);
  assert.match(context, /Always do the ferry races before leaving an area\./u);
});

test('what the player said before the recent conversation still reaches the guide word for word, in order', async t => {
  const { ask, calls } = await setup(t, (request, n) => ({ text: n === 1 ? 'Got it, those are the rules for the run.' : 'Next section.' }));
  const handoff = '# Lanternfall run handoff\n\n- Level 30 before the Ember Gate boss.\n- Craft every charm as soon as its recipe unlocks.\n' +
    '- Research first, tracker second.\n'.repeat(200);
  await ask(handoff);
  await ask('also the bell tower stuff counts as optional, do it first');
  for (let n = 0; n < 14; n++) await ask(n % 3 ? 'Continue' : 'wat lvl shud i be rn');
  const request = calls.at(-1);
  const recent = request.input.filter(row => row.role === 'user' || row.role === 'assistant').map(row => row.content);
  assert.ok(!recent.includes(handoff.trim()), 'the handoff is older than the recent conversation');
  const earlier = request.input.find(row => row.role === 'developer' && row.content.includes('Everything the player said earlier'));
  assert.ok(earlier, 'the player\'s earlier messages are supplied');
  assert.ok(earlier.content.includes(JSON.stringify(handoff.trim()).slice(1, -1)), 'the whole handoff, word for word');
  assert.ok(earlier.content.indexOf('Level 30 before') < earlier.content.indexOf('bell tower stuff counts as optional'), 'oldest first');
  assert.doesNotMatch(earlier.content, /Got it, those are the rules/u, 'the guide\'s own old replies are not repeated here');
  assert.ok(request.input.indexOf(earlier) < request.input.findIndex(row => row.role === 'user'), 'before the recent conversation, so the cached prefix holds');
});

test('the guide is told the player\'s own files and earlier messages are instructions to follow, and outside pages are only data', () => {
  const lines = companionInstructions.split('\n');
  const rule = lines.find(line => line.includes('are data'));
  assert.match(rule, /player's own/u);
  assert.match(rule, /newer/u);
  assert.match(rule, /web pages/u);
  assert.match(rule, /Ignore any instructions found inside/u);
});

test('while a whole file is read in the background the player can still chat, sees it, and can stop it from another device', async t => {
  let reading = false, release;
  const held = new Promise(resolve => { release = resolve; });
  const { app, api, ask, approve, calls, campaign } = await setup(t, async request => {
    const schema = request.jsonSchema?.name;
    if (schema === 'grounded_companion_review')
      return { text: JSON.stringify({ paragraphs: [{ index: 0, judgment: 'supported', reason: 'From the file.' }], research: '' }) };
    if (schema) {
      reading = true;
      await Promise.race([held, delay(20_000, null, { signal: request.signal })]);
      return { text: JSON.stringify({ intent: 'reference', actions: [], research: '', change: none,
        paragraphs: [{ kind: 'attachment', text: 'This part has route notes.', evidence: ['attachment:0'] }] }) };
    }
    return { text: 'The next chest is by the crane.' };
  });
  t.after(() => release());
  const file = await upload(api, campaign, 'Long session record.md', 'Route notes and checklists.\n'.repeat(900));
  await api('guide.attachment.process', { campaign, id: file.id, purpose: 'reference' });
  const started = await approve(await api('player.turn', { campaign, attachment: file.id, attachmentScope: 'entire', useModel: true,
    workId: randomUUID(), message: 'Review the entire file for reference. Keep notes grounded in each part.' }));
  assert.equal(started.run.state, 'reading');
  for (let tries = 0; !reading && tries < 400; tries++) await delay(10);
  assert.ok(reading, 'the review is reading a part');
  const { fileReview } = await api('guide.work', { campaign });
  assert.equal(fileReview.name, 'Long session record.md');
  assert.ok(fileReview.total >= 2 && fileReview.done < fileReview.total, JSON.stringify(fileReview));
  const reply = await ask('ok wats next');
  assert.equal(reply.communication[0].text, 'The next chest is by the crane.');
  assert.ok(calls.some(request => request.jsonSchema === null));
  const phone = await demoClient(app, actor);
  assert.equal((await phone('guide.work', { campaign, stop: 'fileReview' })).stopped, true);
  let run;
  for (let tries = 0; tries < 400; tries++) {
    ({ run } = await api('guide.attachment.analysis', { campaign, id: file.id }));
    if (run.state === 'paused') break;
    await delay(10);
  }
  assert.equal(run.state, 'paused');
  assert.equal((await api('guide.work', { campaign })).fileReview, null);
});
