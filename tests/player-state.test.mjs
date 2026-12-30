import assert from 'node:assert/strict';
import test from 'node:test';
import { compactSection, nearbyState, progressSummary, readSaveParts, selectPlayerState, tabulate } from '../app/player-state.mjs';
import { companionInstructions } from '../app/conversation.mjs';

const wrap = value => ({ value, status: 'decoded', origin: 'fixture' });
const shopStock = Array.from({ length: 120 }, (_, n) => ({ name: 'Trinket ' + n, buy_price: 10 + n, currently_sold: n % 2 === 0, native_row: n }));
const save = {
  hero_stats: wrap({ level: wrap(23), hp: wrap(141), mp: wrap(88), strength: wrap(31), gold: wrap(4512) }),
  location: wrap('Cinder Wastes'),
  armory: wrap({ swords: [
    { name: 'Ash Blade', equipped: true, ever_obtained: true, attack: 9 },
    { name: 'Glass Saber', equipped: false, ever_obtained: true, attack: 6 },
    { name: 'Star Edge', equipped: false, ever_obtained: false, attack: 14 },
  ], filler: Array.from({ length: 200 }, (_, n) => ({ name: 'Shield ' + n, ever_obtained: true, defense: n, equipped: false })) }),
  market: wrap({ tier: 3, stock: [...shopStock, { name: 'Phoenix Plume', buy_price: 900, currently_sold: false, unlocks_at_tier: 5 }] }),
  quest_log: wrap({ 'Cinder Wastes': { side_quests: [{ name: 'Lost caravan', completed: false }, { name: 'Ember wolves', completed: true }] },
    'Frost Hollow': { side_quests: Array.from({ length: 150 }, (_, n) => ({ name: 'Frost task ' + n, completed: false })) } }),
  debug_blob: wrap({ native_actor: 'x', placements: [{ world_xyz_cm: { x: 1 } }], payload_crc32: 5 }),
  chapter_counters: wrap({ 'Cinder Wastes': { label: 'Cinder Wastes', value_raw: wrap(300) }, mask: { bits_raw: [1, 0, 1], header_raw: 'a1f0' } }),
};
const sections = Object.fromEntries(Object.entries(save).map(([name, value]) => [name, compactSection(value)]));

test('technical fields and never-owned catalogue rows are dropped, everything about the player stays', () => {
  assert.deepEqual(sections.hero_stats, { level: 23, hp: 141, mp: 88, strength: 31, gold: 4512 });
  assert.deepEqual(sections.armory.swords.map(row => row.name), ['Ash Blade', 'Glass Saber']);
  assert.equal(sections.debug_blob, undefined);
  assert.equal(JSON.stringify(sections.market).includes('native_row'), false);
  assert.deepEqual(sections.chapter_counters, { 'Cinder Wastes': { label: 'Cinder Wastes', value_raw: 300 } });
});

test('small sections and equipped gear always reach the companion, whatever the question', () => {
  const state = selectPlayerState(sections, { message: 'hey', budget: 6000 });
  assert.deepEqual(state.always.hero_stats, { level: 23, hp: 141, mp: 88, strength: 31, gold: 4512 });
  assert.equal(state.always.location, 'Cinder Wastes');
  assert.deepEqual(state.equipped.map(row => row.name), ['Ash Blade']);
  assert.ok(JSON.stringify(state).length <= 6000 + 1500);
  assert.deepEqual(state.otherSections.map(row => row.section).sort(), ['armory', 'market', 'quest_log']);
});

test('a question that names an item brings in that item from a big section, in the owner\'s typing style', () => {
  const state = selectPlayerState(sections, { message: 'can i buy a phoenix plume yet or nah', budget: 6000 });
  assert.deepEqual(state.matches.map(row => row.section + ': ' + row.entry.name), ['market: Phoenix Plume']);
  assert.equal(state.matches[0].entry.unlocks_at_tier, 5);
});

test('naming a section brings it in whole when it fits, and the current area brings in that area\'s part', () => {
  const shop = selectPlayerState(sections, { message: 'whats in the market rn', budget: 20000 });
  assert.ok(shop.sections.market, 'the named section is included');
  const area = selectPlayerState(sections, { message: 'anything left to do here', currentArea: 'Cinder Wastes', budget: 6000 });
  assert.deepEqual(area.areas['quest_log · Cinder Wastes'].side_quests.map(row => row.name), ['Lost caravan', 'Ember wolves']);
  assert.equal(area.areas['quest_log · Frost Hollow'], undefined);
});

test('the companion is told the save is the best record of what the player has', () => {
  const rule = companionInstructions.split('\n').find(line => line.includes('playerState'));
  assert.match(rule, /stats/u);
  assert.match(rule, /otherSections/u);
});

test('progress for every section reaches the companion whatever words the player uses', () => {
  const other = {
    ...save,
    bestiary: wrap({ entries: Array.from({ length: 40 }, (_, n) => ({ name: 'Beast ' + n, seen: n < 30, defeated: n < 12 })) }),
    journal: wrap({ seals: { Bestiary: { sealed: false }, Recipes: { sealed: true }, Maps: { sealed: false } },
      groups: [{ name: 'Harbor', done: 8, total: 9, stamped: false }, { name: 'Ruins', done: 4, total: 4, stamped: true }] }),
    world_flags: wrap(Object.fromEntries(Array.from({ length: 300 }, (_, n) => ['flag_' + n, n % 3 === 0]))),
  };
  const progress = progressSummary(other);
  assert.match(progress.bestiary[0], /^entries: 40 entries; seen 30\/40 \(not yet: Beast 30, .*Beast 39\); defeated 12\/40 \(done: Beast 0, .*Beast 11\)$/u);
  assert.ok(progress.journal.includes('seals: 3 entries; sealed 1/3 (not yet: Bestiary, Maps)'));
  assert.ok(progress.journal.includes('groups: 2 entries; stamped 1/2 (not yet: Harbor 8/9)'), 'how close each group is');
  assert.ok(progress.armory.some(line => line.includes('ever_obtained 2/3') && line.includes('not yet: Star Edge')));
  assert.deepEqual(progress.world_flags, ['300 yes/no values, 100 yes']);
  const trimmed = Object.fromEntries(Object.entries(other).map(([name, value]) => [name, compactSection(value)]));
  for (const message of ['wat do i got left for 100 percent', 'which pages am i still missing the stamp on', 'ok and which of those can i do now']) {
    const state = selectPlayerState(trimmed, { message, budget: 6000, progress });
    assert.ok(state.always.journal || state.progress.journal, message);
    assert.deepEqual(state.progress.bestiary, progress.bestiary, message);
    assert.equal(state.progress.hero_stats, undefined, 'small sections already go whole');
  }
});
const brewing = wrap({
  recipes: Array.from({ length: 40 }, (_, n) => ({ reward: 'Tonic ' + n, brewed: n < 3, times_brewed: n < 3 ? 1 : 0,
    reagents: [{ name: 'Moss ' + (n % 7), count: 2, held: n % 5, stored: n % 3, pending_store: n % 2, shortfall: 0 }] })),
  reagent_shelf: Array.from({ length: 30 }, (_, n) => ({ name: 'Moss ' + n, quantity: n, bench_quantity: n * 2, pending_store: n % 4 })),
});
const otherGame = {
  hero: wrap({ level: 12, coin: 300 }),
  alchemy: brewing,
  fishing_log: wrap({ catches: Array.from({ length: 60 }, (_, n) => ({ name: 'Fish ' + n, caught: n < 20, record_length_cm: n * 3 })) }),
  bestiary: wrap({ entries: Array.from({ length: 80 }, (_, n) => ({ name: 'Beast ' + n, seen: n < 30, defeated: n < 12, lore_page: n })) }),
  stables: wrap({ mounts: Array.from({ length: 50 }, (_, n) => ({ name: 'Mount ' + n, owned: n < 4, stamina: n, temper: n % 3 })) }),
};
const trimmedOther = Object.fromEntries(Object.entries(otherGame).map(([name, value]) => [name, compactSection(value)]));
const sent = state => [...Object.keys(state.sections), ...Object.keys(state.areas)];
const has = (state, name) => sent(state).some(label => label === name || label.startsWith(name + ' · '));

test('the player\'s standing rules bring in the save detail they ask for, on a plain "whats next"', () => {
  const standing = 'Every section, audit the brewing bench: which tonics are first brews, shared reagent balances, and stored versus pending reagents.';
  for (const message of ['k whats next', 'yes and whats the answer', 'ok continue']) {
    const state = selectPlayerState(trimmedOther, { message, standing, budget: 14_000 });
    assert.ok(has(state, 'alchemy'), message + ': ' + sent(state));
    assert.ok(JSON.stringify(state).includes('pending_store'), 'stored versus pending is in the data');
  }
});

test('the whole save goes with every page when it fits, even the parts nothing mentions', () => {
  for (const message of ['k whats next', 'yes and whats the answer', 'continue']) {
    const state = selectPlayerState(trimmedOther, { message });
    for (const name of ['alchemy', 'fishing_log', 'bestiary', 'stables'])
      assert.ok(name in state.sections, message + ': ' + name + ' goes whole, got ' + sent(state));
    assert.equal(state.sections.bestiary.entries.rows.length, 80);
  }
});

test('room left after what the texts touch still carries more of the save, smallest first', () => {
  const sizes = Object.fromEntries(['fishing_log', 'bestiary', 'stables'].map(name => [name, JSON.stringify(tabulate(trimmedOther[name])).length]));
  const smallest = Object.keys(sizes).sort((a, b) => sizes[a] - sizes[b])[0];
  const standing = 'Every section, audit the brewing bench and its reagents.';
  const alchemy = JSON.stringify(tabulate(trimmedOther.alchemy)).length;
  const state = selectPlayerState(trimmedOther, { message: 'ok whats next', standing, budget: alchemy + sizes[smallest] + 400 });
  assert.ok(has(state, 'alchemy'), 'what the rules touch still comes first');
  assert.ok(has(state, smallest), 'then the smallest section nothing mentions: ' + sent(state));
  const flags = selectPlayerState({ log: { opened: false, count: 0, ...Object.fromEntries(Array.from({ length: 40 }, (_, n) => ['page_' + n, 'Page text '.repeat(6) + n])) } },
    { message: 'hey', budget: 2_000, piece: 50 });
  const listed = flags.otherSections.find(row => row.section === 'log').parts;
  assert.equal(listed.find(part => part.part === 'opened').sent, true);
  assert.equal(listed.find(part => part.part === 'count').sent, true);
});

test('what the guide said it needed comes with the next turn, and the message still comes first', () => {
  const recent = 'Bench: 3/40 tonics brewed. I still need the reagent shelf rows to confirm stored versus pending moss.';
  const next = selectPlayerState(trimmedOther, { message: 'alright whats next', recent, budget: 14_000 });
  assert.ok(has(next, 'alchemy'), String(sent(next)));
  const standing = 'Bench, bench, brewing bench: audit reagents, stored and pending, every section. '.repeat(30);
  const fish = selectPlayerState(trimmedOther, { message: 'how many fish have i caught', recent, standing, budget: 5_000 });
  assert.equal(sent(fish)[0].split(' · ')[0], 'fishing_log', String(sent(fish)));
});

test('a section is found by what it records, not only by its name, in the owner\'s typing style', () => {
  const state = selectPlayerState(trimmedOther, { message: 'wat can i make at the bench rn, enough reagents?', budget: 14_000 });
  assert.ok(has(state, 'alchemy'), String(sent(state)));
});

test('long lists go as columns and rows, with every value kept', () => {
  const state = selectPlayerState(trimmedOther, { message: 'show me my fishing log', budget: 50_000 });
  const table = state.sections.fishing_log.catches;
  assert.deepEqual(table.columns, ['name', 'caught', 'record_length_cm']);
  assert.equal(table.rows.length, 60);
  assert.deepEqual(table.rows[5], ['Fish 5', true, 15]);
  assert.ok(JSON.stringify(table).length < JSON.stringify(trimmedOther.fishing_log.catches).length * 0.7);
  assert.match(companionInstructions.split('\n').find(line => line.includes('playerState')), /columns, rows/u);
});

test('the guide checks that a place is open before sending the player there', () => {
  const rule = companionInstructions.split('\n').find(line => line.includes('must be opened first'));
  assert.ok(rule, 'the reachability rule is in the instructions');
  assert.match(rule, /research what opens it/u);
  assert.match(rule, /not started, does not show it is open/u);
  assert.match(rule, /do not route them there/u);
  assert.match(rule, /what it needs/u);
  assert.match(rule, /with the numbers from the save/u);
});

test('every part of the save is listed with what it records, and any part can be read by name', () => {
  const state = selectPlayerState(trimmedOther, { message: 'hey', budget: 200 });
  const alchemy = state.otherSections.find(row => row.section === 'alchemy');
  assert.deepEqual(alchemy.parts.map(part => part.part), ['recipes', 'reagent_shelf']);
  assert.ok(alchemy.parts[1].fields.includes('pending_store'));
  const room = JSON.stringify(tabulate(trimmedOther.alchemy.reagent_shelf)).length + JSON.stringify(tabulate(trimmedOther.fishing_log.catches)).length + 100;
  const read = readSaveParts(trimmedOther, ['Alchemy · Reagent Shelf', 'fishing log > catches', 'stables', 'alchemy · nowhere'], { limit: room });
  assert.deepEqual(Object.keys(read.parts), ['alchemy · reagent_shelf', 'fishing_log · catches']);
  assert.deepEqual(read.missing, ['alchemy · nowhere']);
  assert.equal(read.tooBig[0].part, 'stables', 'a part too big to send is named with its own smaller parts');
  assert.ok(read.tooBig[0].parts[0].startsWith('mounts'));
});
test('the live guide starts with what is around the player, and every other part of the save is listed and can be asked for', () => {
  const rows = (count, make) => Array.from({ length: count }, (_, n) => make(n));
  const sections = {
    level: 12,
    current_map: { chests: rows(20, n => ({ name: 'Chest ' + n, opened: n < 4 })), prowlers: rows(300, n => ({ name: 'Prowler ' + n, drops: ['Moss', 'Thorn'], hp: n })) },
    armory: rows(80, n => ({ name: 'Blade ' + n, equipped: n === 7, owned: n < 10, power: n, makers_note: 'forged in the tidal works' })),
    songbook: { 'Songs (Basic / Expert)': rows(60, n => ({ name: 'Song ' + n, best: n })), 'Other songs': rows(60, n => ({ name: 'Tune ' + n, best: n })) },
    islands: { Harbor: { wells: rows(40, n => ({ name: 'Well ' + n, drained: false })) }, Marsh: { wells: rows(40, n => ({ name: 'Pit ' + n, drained: false })) } },
    places: rows(90, n => 'Harbor / Street ' + n),
  };
  const state = nearbyState(sections, { place: 'Harbor / Quay', about: 'what is around here: current map, nearby', progress: { armory: ['80 entries; owned 10/80 (done: Blade 1 (rusty), Blade 2); equipped 1/80'], songbook: ['60 entries'] } });
  assert.equal(state.always.level, 12);
  assert.equal(state.always.places.length, 90, 'the list of places is never cut');
  assert.ok(state.here['current_map · chests'] && state.here['islands · Harbor']);
  assert.ok(!('islands · Marsh' in state.here));
  assert.match(state.more.current_map.parts, /^prowlers \d+k \(name, drops, hp\)$/u);
  assert.equal(state.more.armory.columns, 'name, equipped, owned, power, makers_note');
  assert.deepEqual(state.equipped, { armory: ['Blade 7'] });
  assert.deepEqual(state.progress, { armory: ['80 entries; owned 10/80; equipped 1/80'] });
  for (const [name, value] of Object.entries(sections)) {
    if (name in state.always || name in state.here) continue;
    assert.ok(state.more[name], name);
    for (const key of Object.keys(Array.isArray(value) ? {} : value)) if (!(name + ' · ' + key in state.here)) {
      assert.ok(state.more[name].parts.includes(key));
      const read = readSaveParts(sections, [name + ' · ' + key]);
      assert.deepEqual(read.parts[name + ' · ' + key], tabulate(value[key]));
    }
  }
  assert.ok(JSON.stringify(state).length < JSON.stringify(sections).length / 3);
});

test('of a big list only the columns and rows asked for are read', () => {
  const sections = { bench: { plans: [
    { name: 'Lamp', made: false, parts: [{ name: 'Tin', held: 2, short: 3 }, { name: 'Wick', held: 9, short: 0 }], note: 'long' },
    { name: 'Kite', made: true, parts: [{ name: 'Silk', held: 0, short: 1 }], note: 'long' },
    { name: 'Oar', made: false, parts: [{ name: 'Ash', held: 8, short: 0 }], note: 'long' }] }, crew: { Wren: { level: 9, hat: 'red' }, Moss: { level: 3, hat: 'blue' } } };
  const read = request => { const { parts, missing } = readSaveParts(sections, [request]); return missing.length ? missing : Object.entries(parts)[0]; };
  assert.deepEqual(read('bench · plans [name, parts.name, parts.short] where made = false'), ['bench · plans [name, parts.name, parts.short] where made = false',
    [{ name: 'Lamp', parts: [{ name: 'Tin', short: 3 }, { name: 'Wick', short: 0 }] }, { name: 'Oar', parts: [{ name: 'Ash', short: 0 }] }]]);
  assert.deepEqual(read('bench · plans [name] where parts.short > 0 and made != true')[1], [{ name: 'Lamp' }]);
  assert.deepEqual(read('- `bench · plans [name] where name = kite | oar`')[1], [{ name: 'Kite' }, { name: 'Oar' }]);
  assert.deepEqual(read('crew [level] where level >= 5')[1], { Wren: { level: 9 } });
  assert.deepEqual(read('crew [level where level >= 5]'), ['crew [level] where level >= 5', { Wren: { level: 9 } }]);
  assert.deepEqual(read('crew where hat = blue')[1], { Moss: { level: 3, hat: 'blue' } });
  assert.deepEqual(read('bench · plans [name] where made'), ['bench · plans [name] where made'], 'a condition it can\'t read is not ignored');
  assert.deepEqual(read('bench · plans')[1].rows.length, 3);
});

test('a part asked for with the name of the list it was read off in front is still found', () => {
  const sections = { stall: { stock: [{ name: 'Pear', held: 3 }, { name: 'Apple', held: 0 }] }, held: [{ name: 'Rope', held: 2 }, { name: 'Nail', held: 0 }] };
  assert.deepEqual(readSaveParts(sections, ['more · held', 'more · held [name] where held > 0', 'More · stall · stock where held > 0']), {
    parts: { held: sections.held, 'held [name] where held > 0': [{ name: 'Rope' }], 'stall · stock where held > 0': [{ name: 'Pear', held: 3 }] }, missing: [], tooBig: [] });
  assert.deepEqual(readSaveParts({ more: { held: 1 }, held: 2 }, ['more · held']).parts, { 'more · held': 1 }, 'a section that is really called that comes first');
  assert.deepEqual(readSaveParts(sections, ['more · nowhere', 'more']).missing, ['more · nowhere', 'more']);
});
