import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { withoutSettings, companionInstructions } from '../app/conversation.mjs';
import { splitRunSettings } from '../app/run-setup.mjs';

const actor = { name: 'Run setup fixture', passphrase: 'fixture-passphrase-setup' };

async function setup(t, infer) {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-run-setup-'));
  const provider = demoProvider(), calls = [];
  const wrapped = async request => { calls.push(request); return { model: 'gpt-6.2-sol', effort: request.effort ?? 'high', ...await infer(request, calls.length) }; };
  provider.infer = wrapped;
  const forProfile = provider.forProfile;
  provider.forProfile = id => { const account = forProfile(id); account.infer = wrapped; return account; };
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register(actor.name, actor.passphrase);
  const api = await demoClient(app, actor);
  const { id: campaign } = await api('guide.create', { name: 'Setup adventure', region: 'Lantern Harbor', character: 'Wren', identity: fixtureIdentity });
  const approve = async offered => offered.approval ? api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  const ask = async message => approve(await api('player.turn', { campaign, message, useModel: true }));
  return { app, api, ask, calls, campaign };
}
const state = request => request.input.find(row => row.role === 'developer' && row.content.startsWith('Current adventure state')).content;
const reply = response => response.communication?.[0]?.text ?? response.text;

test('a new adventure opens with the guide asking about the run, once', async t => {
  const { api, calls, campaign } = await setup(t, () => ({ text: 'unused' }));
  const opened = await api('guide.setup', { campaign, action: 'open' });
  assert.equal(opened.setup, 'open');
  const { messages } = await api('guide.messages', { campaign });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].role, 'guide');
  assert.match(messages[0].body, /before I write any of the guide/iu);
  await api('guide.setup', { campaign, action: 'open' });
  assert.equal((await api('guide.messages', { campaign })).messages.length, 1, 'opening again does not repeat it');
  assert.equal(calls.length, 0, 'the greeting is not a model call');
  assert.equal((await api('guide.view', { campaign })).runSetup.setup, 'open');
});

test('an adventure that already has a conversation never gets the setup greeting', async t => {
  const { api, ask, campaign } = await setup(t, () => ({ text: 'Sure.' }));
  await ask('where do i go first');
  const opened = await api('guide.setup', { campaign, action: 'open' });
  assert.equal(opened.setup, null);
  assert.equal((await api('guide.messages', { campaign })).messages.length, 2);
});

test('setup is the model\'s conversation; confirmed run settings are kept, shown and sent from then on', async t => {
  const settings = '- Hard difficulty, version 1.4 with the Tidewalker DLC\n- 100% run: every chest and trophy\n- Stay at most two levels above recommended';
  const { api, ask, calls, campaign } = await setup(t, (request, n) => ({ text: [
    'Nice. Hard has no mid-fight saves in this game, so: do you want boss prep in every section?',
    'Here is what I have:\n\n' + settings + '\n\nAnything to change?',
    'Locked in. Let\'s start.\n\n## 1.1 — The harbor\n\n1. Talk to the ferryman.\n\n<<<RUN SETTINGS>>>\n' + settings + '\n<<<WALKTHROUGH>>>\n<<<JOURNAL>>>\nUNCHANGED',
    'You are at the harbor gate.',
  ][n - 1] }));
  await api('guide.setup', { campaign, action: 'open' });
  const first = await ask('hard mode, v1.4 w the tidewalker dlc. going for 100 percent evrything. dont want to overlevel more than 2');
  assert.match(reply(first), /boss prep/u, 'the model\'s own question reaches the player unchanged');
  assert.match(state(calls[0]), /Setup is open/u);
  assert.equal(calls[0].input.findIndex(row => row.role === 'assistant' && /before I write any of the guide/iu.test(row.content)) >= 0, true,
    'the model sees its greeting');
  await ask('yea boss prep every time');
  const started = await ask('looks good go');
  assert.doesNotMatch(reply(started), /RUN SETTINGS|Stay at most two levels/u, 'the settings block is kept, not shown in the reply');
  assert.match(reply(started), /Talk to the ferryman/u);
  assert.ok(started.documentSection, 'the first walkthrough section is saved to the guide');
  const view = await api('guide.view', { campaign });
  assert.equal(view.runSetup.setup, 'done', 'setup ends when the guide starts');
  assert.equal(view.runSetup.settings.text, settings);
  await ask('where am i');
  assert.ok(state(calls.at(-1)).includes(settings), 'sent with every later turn');
  assert.doesNotMatch(state(calls.at(-1)), /Setup is open/u);
});

test('a rule changed in plain words reaches the model, and the updated settings replace the old ones', async t => {
  const before = '- Normal difficulty\n- Skip the fishing minigame';
  const after = '- Normal difficulty\n- Do the fishing minigame in every area';
  const { api, ask, calls, campaign } = await setup(t, (request, n) => ({ text: n === 1 ? 'Noted.\n\n<<<RUN SETTINGS>>>\n' + before :
    'Switched: fishing is in from now on.\n\n<<<RUN SETTINGS>>>\n' + after + '\n<<<JOURNAL>>>\nUNCHANGED' }));
  await ask('normal difficulty and i dont care about fishing');
  const changed = await ask('from now on, include the fishing minigame in every area');
  assert.equal(calls.length, 2, 'the change went to the model');
  assert.match(reply(changed), /Switched: fishing is in/u);
  assert.equal((await api('guide.view', { campaign })).runSetup.settings.text, after);
  await ask('remember that i already got the harbor rod');
  assert.equal(calls.length, 3, '"remember that…" goes to the model too');
});

test('skipping setup closes it without a model call', async t => {
  const { api, calls, campaign } = await setup(t, () => ({ text: 'unused' }));
  await api('guide.setup', { campaign, action: 'open' });
  assert.equal((await api('guide.setup', { campaign, action: 'skip' })).setup, 'done');
  assert.equal(calls.length, 0);
});

test('the settings block is cut out without touching the rest of the reply', () => {
  const text = 'Answer line.\n\nMore.\n<<<RUN SETTINGS>>>\n- one\n- two\n<<<CONTINUE>>>';
  assert.deepEqual(splitRunSettings(text), { reply: 'Answer line.\n\nMore.\n<<<CONTINUE>>>', settings: '- one\n- two' });
  assert.deepEqual(splitRunSettings('Hi.\n<<<RUN SETTINGS>>>\n- one\n<<<WALKTHROUGH: The Harbor, part 1>>>'), { reply: 'Hi.\n<<<WALKTHROUGH: The Harbor, part 1>>>', settings: '- one' });
  assert.deepEqual(splitRunSettings('No block here.'), { reply: 'No block here.', settings: null });
});

test('the instructions carry the owner\'s completion standard from his own guides', () => {
  assert.match(companionInstructions, /what that means for this game, beyond achievements or trophies/u);
  assert.match(companionInstructions, /exact total/u);
  assert.match(companionInstructions, /departure checklist/u);
  assert.match(companionInstructions, /where the player stands/u);
  assert.match(companionInstructions, /kept until it is done/u);
  assert.match(companionInstructions, /optional things the game does not record count too/u);
  assert.match(companionInstructions, /three passes/u);
  assert.match(companionInstructions, /every party member and guest/u);
});

test('a section goes straight to its first step, and preparation is a step like any other', () => {
  const lines = companionInstructions.split('\n');
  const opening = lines.find(line => line.startsWith('- Start a walkthrough section'));
  assert.match(opening, /straight to the first step/u);
  assert.match(opening, /no preview or summary/u);
  assert.match(opening, /appears once/u);
  const doing = lines.find(line => line.startsWith('- Everything the player has to do is a numbered step'));
  assert.match(doing, /own checkbox/u);
  assert.match(doing, /gear.*crafting/u);
  assert.match(doing, /Leave out what needs no action/u);
  assert.doesNotMatch(companionInstructions, /what is new in this section/u);
});

test('directions are complete rather than capped, and steps follow the way the player walks', () => {
  const lines = companionInstructions.split('\n');
  const directions = lines.find(line => line.startsWith('- Directions are complete enough'));
  assert.match(directions, /where the last one left the player/u);
  assert.match(directions, /never leave directions out to keep a section short/u);
  const order = lines.find(line => line.startsWith('- Put steps in the order'));
  assert.match(order, /say exactly which detail is not known/u);
  assert.doesNotMatch(companionInstructions, /one or two sentences of exact directions/u);
});

test('the guide is told its mode and the sections written so far, and a mode change reaches it', async t => {
  const part = n => '## ' + n + ' — Harbor part ' + n + '\n\n1. Walk to marker ' + n + '.\n\n<<<WALKTHROUGH>>>\n<<<JOURNAL>>>\nUNCHANGED';
  const { api, ask, calls, campaign } = await setup(t, (request, n) => ({ text: part(n) }));
  const json = request => JSON.parse(state(request).split('\n\nAdventure journal')[0].replace(/^[^{]*/u, ''));
  await ask('start the walkthru from the very beginning');
  assert.equal(json(calls[0]).adventure.guideMode, 'complete', 'a new adventure is a complete walkthrough by default');
  await ask('continue');
  await ask('ok next');
  assert.deepEqual(json(calls[2]).guideSoFar, ['1 — Harbor part 1', '2 — Harbor part 2'], 'the written sections, in order');
  await api('campaign.change', { campaign, mode: 'interactive' });
  await ask('whats next from here');
  assert.equal(json(calls[3]).adventure.guideMode, 'interactive');
  assert.match(companionInstructions, /guideMode/u);
  assert.match(companionInstructions, /in the game's own order from start to finish/u);
  assert.match(companionInstructions, /follows the player/u);
});

test('a long rules document is kept whole and is the last thing the guide reads before the message', async t => {
  const rules = '# Run rules\n' + Array.from({ length: 400 }, (_, n) => '- Rule ' + n + ': research first, then check the save; marsh chest ' + n + ' gets directions.').join('\n');
  assert.ok(rules.length > 20_000);
  const { api, ask, calls, campaign } = await setup(t, (request, n) => ({ text: n === 1 ? 'Kept all of it.\n\n<<<RUN SETTINGS>>>\n' + rules : 'Sure.' }));
  await ask(rules);
  assert.equal((await api('guide.view', { campaign })).runSetup.settings.text, rules, 'nothing cut');
  await ask('ok wat do i craft first');
  const last = state(calls.at(-1));
  assert.ok(last.endsWith(rules), 'the rules close the state, right before the player\'s message');
  assert.match(companionInstructions, /Saying you follow a rule is not following it/u);
  assert.match(companionInstructions, /copied word for word/u);
  assert.match(companionInstructions, /never only a count/u);
  assert.match(companionInstructions, /open pages on at least two different sites/u);
  assert.match(companionInstructions, /never as one page's directions reworded/u);
  assert.match(companionInstructions, /no reason to leave out the second/u);
  assert.doesNotMatch(companionInstructions, /start from the most complete guide/u);
  for (const rule of [/never send them to one the game saves into by itself/u, /always with what is counted and where/u, /A video comes on top of the written directions/u]) assert.match(companionInstructions, rule);
});

test('the instructions tell the guide to run setup and keep the run settings', () => {
  assert.match(companionInstructions, /setup is open/u);
  assert.match(companionInstructions, /<<<RUN SETTINGS>>>/u);
  assert.match(companionInstructions, /exactly as they wrote it/u);
});

test('a way back is one sentence, and a long way is a list instead of a paragraph', () => {
  const lines = companionInstructions.split('\n');
  const back = lines.find(line => line.startsWith('- That is for ground they have not covered'));
  assert.match(back, /one short sentence/u);
  assert.match(back, /Never list the old turns/u);
  assert.ok(lines.indexOf(back) === lines.findIndex(line => line.startsWith('- Directions are complete enough')) + 1);
  assert.match(companionInstructions, /controller in hand/u);
  assert.match(companionInstructions, /the number THAT page gives it/u);
});

test('rules sent as a message and kept as run settings go along once, with every other word of the message', () => {
  const rules = Array.from({ length: 40 }, (_, n) => `- Rule ${n}: look behind lamp ${n}.`).join('\n');
  assert.equal(withoutSettings('Here you go!\n' + rules + '\nI saved at the inn.', rules), '(My run settings, which stand below word for word.)\nHere you go!\nI saved at the inn.');
  assert.equal(withoutSettings('- Rule 3: look behind lamp 3.', rules), '- Rule 3: look behind lamp 3.', 'a short message stays as it is');
  assert.equal(withoutSettings(rules, 'Something else.'), rules);
  assert.equal(withoutSettings(rules, undefined), rules);
});
