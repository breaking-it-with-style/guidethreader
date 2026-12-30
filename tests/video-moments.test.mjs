import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp } from '../app/server.mjs';
import { demoClient, demoProvider } from '../app/demo.mjs';
import { fixtureIdentity } from '../app/example-guide.mjs';
import { storePlayerState } from '../app/checklists.mjs';
import { boxedInstructions } from '../app/two-boxes.mjs';
import { companionInstructions } from '../app/conversation.mjs';
import { pageChatInstructions } from '../app/page-chat.mjs';
import { clock, findMoments, momentsIn, splitRequests, videoShelf, videosTold } from '../app/video-moments.mjs';

const VIDEOS = [
  { id: 'aaaaaaaaaaa', title: 'Lantern Bay - Chapter 2 All Collectibles', by: 'North', minutes: 31, at: momentsIn('Chapter 2 Chest #1 of 3 (Brass Key) - 3:18\nChapter 2 Chest #2 of 3 (Tin Whistle) - 5:41\nMail #4: Harbor news - 6:00') },
  { id: 'bbbbbbbbbbb', title: 'Lantern Bay 100% Part 7', by: 'South', minutes: 90, at: momentsIn('0:00 Intro\n1:02:03 – Mission 7-1-1: Freight Recall\nMission 7-1-1 Chests (2) - 1:03:00, 1:04:10\nM7.1.2 - 1:09:00') },
  { id: 'ccccccccccc', title: 'Lantern Bay: how to beat the Harbor Warden', by: 'East', minutes: 6, at: [] },
];

test('a description gives its moments, however the uploader wrote them', () => {
  assert.deepEqual(momentsIn('0:00 - Mail #1: Welcome\nBrass Key - 12:34\n[1:02:03] The Warden\nMission 9-3-3 Chests (6) - 43:31, 43:44\n14:26 - 27:05 Shell grinding\nhttps://x.example/12:34\nNo time here\n5:00'), [
    [0, 'Mail #1: Welcome'], [754, 'Brass Key'], [3723, 'The Warden'], [2611, 'Mission 9-3-3 Chests (6), 1 of 2'], [2624, 'Mission 9-3-3 Chests (6), 2 of 2'], [866, 'Shell grinding']]);
  assert.deepEqual([0, 754, 3723].map(clock), ['0:00', '12:34', '1:02:03']);
});

test('a thing is found by its name, number and place, and what no video shows is not', () => {
  const first = name => findMoments(VIDEOS, name)[0];
  assert.deepEqual(first('Chapter 2 chest Tin Whistle'), { time: '5:41', shows: 'Chapter 2 Chest #2 of 3 (Tin Whistle)', video: VIDEOS[0].title, by: 'North', link: 'https://youtu.be/aaaaaaaaaaa?t=341' });
  assert.equal(first('Freight Recall mission').link, 'https://youtu.be/bbbbbbbbbbb?t=3723');
  assert.deepEqual(findMoments(VIDEOS, 'mission 7-1-1 chests').slice(0, 2).map(row => row.time), ['1:03:00', '1:04:10']);
  assert.equal(first('mission 7-1-2').time, '1:09:00');
  assert.deepEqual(findMoments([...VIDEOS, { id: 'ddddddddddd', title: 'Lantern Bay run', by: 'West', minutes: 60, at: [[60, 'Old Fort'], [90, 'Old Fort yard']] }], 'Old Fort yard chest Tin Whistle').map(row => row.shows), ['Old Fort yard', 'Chapter 2 Chest #2 of 3 (Tin Whistle)']);
  assert.deepEqual(findMoments(VIDEOS, 'chapter 2 chests').map(row => row.time).slice(0, 2), ['3:18', '5:41']);
  assert.equal(first('Harbor Warden boss').link, 'https://youtu.be/ccccccccccc?t=0');
  assert.deepEqual(findMoments(VIDEOS, 'Silver Oar'), []);
  assert.deepEqual(findMoments(VIDEOS, 'Chapter 2'.replace('2', '9')).filter(row => /Chest/u.test(row.shows)).length, 0);
  assert.deepEqual(videosTold(VIDEOS), { moments: 9, videos: 3, by: ['North', 'South', 'East'] });
  assert.equal(videosTold(null), null);
  assert.deepEqual(splitRequests(['- video: Brass Key', 'bag · rope', 'Videos: `7-1-1 chests`', 'video room · keys']), { videos: ['Brass Key', '7-1-1 chests'], parts: ['bag · rope', 'video room · keys'] });
});

test('the videos of a game serve whoever plays it, and a changed file is read again', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'ggc-videos-')), file = join(folder, 'lantern-bay', 'videos.json');
  t.after(() => rm(folder, { recursive: true, force: true }));
  const shelf = videoShelf(folder);
  assert.equal(await shelf.of('Lantern Bay'), null);
  await mkdir(join(folder, 'lantern-bay')); await mkdir(join(folder, 'no-videos'));
  await writeFile(file, JSON.stringify({ game: 'Lantern Bay', videos: VIDEOS }));
  assert.equal((await shelf.of('LANTERN BAY™ Enhanced')).length, 3);
  assert.equal(await shelf.of('Lantern Bay 2'), null);
  await writeFile(file, '{'); await utimes(file, new Date(), new Date(Date.now() + 5_000));
  assert.equal(await shelf.of('Lantern Bay'), null);
  assert.equal(await videoShelf(join(folder, 'nowhere')).of('Lantern Bay'), null);
});

test('the rule about video moments is in every guide', () => {
  for (const instructions of [companionInstructions, boxedInstructions]) for (const rule of [/Video moments/u, /"video: Harbor District chest 3 Brass Key"/u, /never make up a time or an address/u, /never in place of them/u]) assert.match(instructions, rule);
  assert.match(pageChatInstructions, /videoMoments/u);
});

test('the writer hears that there are videos, asks by name and gets the moments', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ggc-video-')), provider = demoProvider(), calls = [];
  const infer = async request => {
    calls.push(request);
    const last = request.input.at(-1).content;
    return { model: 'gpt-6.2-sol', effort: request.effort, text: /^Save parts/u.test(last) ? 'By the crane ([Video 5:41](https://youtu.be/aaaaaaaaaaa?t=341)).' : '<<<READ SAVE>>>\nbag · rope\nvideo: Tin Whistle chest\nvideo: Silver Oar' };
  };
  provider.infer = infer;
  const forProfile = provider.forProfile;
  provider.forProfile = profile => Object.assign(forProfile(profile), { infer });
  const folder = join(directory, 'tracker-programs', 'fixture');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'videos.json'), JSON.stringify({ game: fixtureIdentity.title, videos: VIDEOS }));
  const app = await startApp({ port: 0, directory, provider });
  t.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  app.db.register('Video owner', 'fixture-passphrase-only');
  const api = await demoClient(app, { name: 'Video owner', passphrase: 'fixture-passphrase-only' });
  const { id: campaign } = await api('guide.create', { name: 'Video run', region: 'Harbor', character: 'Wren', identity: fixtureIdentity });
  storePlayerState(app.db, campaign, { bag: { rope: 3 } });
  const offered = await api('player.turn', { campaign, message: 'where is the tin whistle', useModel: true });
  const answer = offered.approval ? await api('player.approve', { id: offered.approval.id, approve: true, cap: 90, creditsDisabled: true }) : offered;
  assert.match(JSON.stringify(calls[0].input), /Video moments are collected for this game/u);
  const told = calls[1].input.at(-1).content;
  assert.match(told, /"rope":3|· rope":3/u);
  assert.match(told, /https:\/\/youtu\.be\/aaaaaaaaaaa\?t=341/u);
  assert.match(told, /"Silver Oar":\[\]/u);
  assert.match(told, /"missing":\[\]/u);
  assert.match(JSON.stringify(answer), /youtu\.be\/aaaaaaaaaaa\?t=341/u);
});
