import assert from 'node:assert/strict';
import test from 'node:test';
import { relaid, adapt, advance, ahead, applyEdits, numbered, emptyList, saveMade, skipped, tick, whyWrite } from '../app/steps.mjs';

const step = (text, place, ...things) => ({ text, place, things });
const start = () => applyEdits(emptyList(), [{ op: 'add', after: null, steps: [step('Open the Brass Key crate', 'Harbor / Quay', 'key'),
  step('Cross the Rope Bridge', 'Harbor / Rope Bridge'), step('Take Tin Whistle and Copper Bell', 'Harbor / Old Mill', 'whistle', 'bell'),
  step('Beat the miller', 'Harbor / Old Mill'), step('Light the beacon', 'Harbor / Old Mill', 'beacon'), step('Take Silver Oar', 'Harbor / Lookout', 'oar')] }]).list;
const texts = list => list.steps.map(row => row.text);
const marks = list => list.steps.map(row => row.done);

test('the tracker finishes steps, and a death or an older save opens them again', () => {
  let { list, finished } = advance(start(), new Set(['key', 'whistle']));
  assert.deepEqual(finished, [1], 'a step with two things waits for both');
  ({ list, finished } = advance(list, new Set(['key', 'whistle', 'bell'])));
  assert.deepEqual(finished, [2, 3], 'the walk there is behind the player too');
  ({ list } = advance(list, new Set(['key', 'whistle', 'bell', 'beacon'])));
  assert.deepEqual(marks(list), ['tracker', 'passed', 'tracker', 'passed', 'tracker', null]);
  assert.equal(advance(list, new Set(['key', 'whistle', 'bell', 'beacon'])).list, list, 'nothing new changes nothing');
  const back = advance(list, new Set(['key', 'whistle', 'bell']));
  assert.deepEqual(back.reopened, [5]);
  assert.deepEqual(advance(list, new Set(['key'])).list.steps.map(row => row.done), ['tracker', 'passed', null, null, null, null], 'the fight after it is ahead again');
  const ticked = tick(list, 6, true);
  assert.equal(advance(ticked, new Set(['key'])).list.steps[5].done, 'player', 'their own tick is theirs');
});

test('an item or a record ticks its step by its count, using it up changes nothing, and going back does', () => {
  const proof = { in: 'bag', name: 'Pear', field: 'held', atLeast: 3 };
  const made = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [{ ...step('Shake the pear tree', 'Harbor'), proof }, { ...step('Buy rope', 'Harbor'), proof: { ...proof, name: 'Rope', atLeast: 1 } },
    { ...step('Win the race', 'Harbor'), needs: [{ ...proof, name: 'Rope', atLeast: 1 }, { ...proof, name: 'Oil', atLeast: 5 }] }, step('Take the oar', 'Harbor', 'oar')] }],
    { amount: row => ({ Pear: 2, Rope: 1 })[row.name] ?? null }).list;
  assert.deepEqual(made.steps.map(row => Boolean(row.proof)), [true, false, false, false], 'a count that is there already proves nothing');
  assert.deepEqual(made.steps[2].needs.map(row => row.name), ['Rope'], 'only what they have now');
  const see = (list, held, more) => advance(list, new Set(), { met: row => held >= row.atLeast, ...more }).list;
  assert.equal(see(made, 2), made);
  const got = see(made, 3, { clock: 100 });
  assert.equal(got.steps[0].done, 'tracker');
  assert.equal(see(got, 0, { clock: 120 }).steps[0].done, 'tracker', 'eaten');
  assert.equal(see(got, 2, { clock: 90, back: true }).steps[0].done, null, 'lost with a death');
  assert.equal(see(got, 0, { clock: 150, back: true }).steps[0].done, 'tracker', 'eaten long before the save a death goes back to');
  assert.equal(see(got, 0, { back: true }).steps[0].done, null, 'without a clock a death can not tell');
});

test('what the player ticked and the save can not show stays ticked, whatever they go back to', () => {
  const route = () => applyEdits(emptyList(), [{ op: 'add', after: null, steps: [step('Save at the quay', 'Harbor / Quay'), step('Take the key', 'Harbor / Quay', 'key'), step('Beat the miller', 'Harbor / Mill'), step('Take the oar', 'Harbor / Quay', 'oar')] }]).list;
  for (const clock of [60, 100, 130, null]) {
    let list = advance(tick(route(), 1, true), new Set(), { clock: 101 }).list;
    list = advance(tick(advance(list, new Set(['key']), { clock: 110 }).list, 3, true), new Set(['key', 'oar']), { clock: 150 }).list;
    for (let deaths = 0; deaths < 5; deaths++) list = advance(list, new Set(), { clock, back: true, recent: true }).list;
    assert.deepEqual(marks(list), ['player', null, 'player', null], 'what the save shows is gone opens, their word stays');
  }
});

test('a save ticks its step only when that is what comes next, there, and going back does not undo it', () => {
  const route = () => applyEdits(emptyList(), [{ op: 'add', after: null, steps: [step('Take the key', 'Harbor / Quay', 'key'), step('Beat the miller', 'Harbor / Mill'), { ...step('Save', 'Harbor / Mill'), save: true }, step('Take the oar', 'Harbor / Mill', 'oar')] }]).list;
  let list = advance(route(), new Set(['key']), { clock: 90 }).list;
  assert.equal(saveMade(list, 'Mill'), list, 'saved before the fight: that is not this save');
  list = tick(list, 2, true);
  assert.equal(saveMade(list, 'Harbor / Quay'), list, 'saved somewhere else');
  assert.equal(saveMade(list, ''), list, 'nobody knows where');
  list = advance(saveMade(list, 'Mill'), new Set(['key']), { clock: 100 }).list;
  assert.deepEqual(marks(list), ['tracker', 'player', 'tracker', null]);
  list = advance(list, new Set(['key', 'oar']), { clock: 130 }).list;
  for (const clock of [100, 60, null]) assert.deepEqual(marks(advance(list, new Set(), { clock, back: true }).list), [null, 'player', 'tracker', null], 'they go back to the save, they do not lose it');
  assert.equal(applyEdits(emptyList(), [{ op: 'add', after: null, steps: [{ ...step('Take the key and save', 'Harbor', 'key'), save: true }] }]).list.steps[0].save, undefined, 'what the save shows decides');
});

test('what was reached while the step was being written ticks it, what was there before proves nothing', () => {
  const pears = atLeast => ({ in: 'bag', name: 'Pear', field: 'held', atLeast }), amount = held => row => held;
  const written = (then, now) => applyEdits(emptyList(), [{ op: 'add', after: null, steps: [{ ...step('Shake the pear tree', 'Harbor'), proof: pears(3) }] }], { amount: amount(now), before: amount(then) }).list;
  const done = list => advance(list, new Set(), { met: () => true }).list.steps[0].done;
  assert.equal(done(written(2, 3)), 'tracker');
  assert.equal(done(written(null, 3)), 'tracker', 'not in the save at all before');
  assert.equal(written(3, 3).steps[0].proof, undefined);
});

test('an unticked step is behind them once they get further, and does not hold the page', () => {
  const route = () => tick(tick(start(), 2, true), 2, false);
  assert.equal(ahead(advance(route(), new Set(['key'])).list)[0].id, 2, 'open while they are at it');
  const further = advance(advance(route(), new Set(['key'])).list, new Set(['key', 'whistle', 'bell'])).list;
  assert.deepEqual(marks(further).slice(0, 3), ['tracker', 'passed', 'tracker'], 'the save shows a later step done');
  assert.deepEqual(marks(advance(tick(route(), 4, true), new Set(['key'])).list).slice(0, 4), ['tracker', 'passed', null, 'player'], 'they ticked a later step; what the save can show stays open');
  assert.equal(advance(tick(further, 2, false), new Set(['key', 'whistle', 'bell'])).list.steps[1].done, null, 'unticked after that, it is open');
});

test('a step nobody ticked opens again when it was done after the save they are back at, and stays open', () => {
  const route = () => applyEdits(emptyList(), [{ op: 'add', after: null, steps: [step('Take the key', 'Harbor / Quay', 'key'), step('Pick the orange', 'Harbor / Quay'), step('Take the oar', 'Harbor / Quay', 'oar'), step('Take the bell', 'Harbor / Mill', 'bell'), step('Take the lamp', 'Harbor / Mill', 'lamp')] }]).list;
  let list = advance(route(), new Set(['key']), { clock: 90 }).list;
  list = advance(list, new Set(['key', 'bell']), { clock: 130 }).list;
  assert.deepEqual(marks(list), ['tracker', 'passed', null, 'tracker', null]);
  const back = advance(list, new Set(['key', 'bell']), { clock: 100, back: true });
  assert.deepEqual(marks(back.list), ['tracker', null, null, 'tracker', null], 'open, though a later step was kept');
  assert.deepEqual(back.reopened, [2]);
  list = advance(back.list, new Set(['key', 'bell']), { clock: 105 }).list;
  assert.deepEqual(marks(list), ['tracker', null, null, 'tracker', null], 'and it stays open');
  assert.deepEqual(marks(advance(list, new Set(['key', 'bell', 'lamp']), { clock: 140 }).list), ['tracker', 'passed', null, 'tracker', 'tracker'], 'until they get further');
  list = tick(list, 2, true);
  for (let deaths = 0; deaths < 5; deaths++) list = advance(advance(list, new Set(['key', 'bell']), { clock: 130 }).list, new Set(['key']), { clock: 100, back: true }).list;
  assert.deepEqual(marks(list), ['tracker', 'player', null, null, null]);
});

test('a death that keeps some things and drops others opens what nobody can be sure of', () => {
  const route = () => applyEdits(emptyList(), [{ op: 'add', after: null, steps: [step('Take the key', 'Harbor', 'key'), step('Take the lamp', 'Harbor', 'lamp'), step('Pick the orange', 'Harbor'), step('Take the oar', 'Harbor', 'oar'), step('Take the bell', 'Harbor', 'bell')] }]).list;
  const played = (more, ticked = false) => {
    let list = advance(route(), new Set(['key']), { clock: 80, ...more(0) }).list;
    list = advance(list, new Set(['key', 'lamp']), { clock: 90, ...more(0) }).list;
    if (ticked) list = advance(tick(list, 3, true), new Set(['key', 'lamp']), { clock: 130, ...more(1) }).list;
    return advance(list, new Set(['key', 'lamp', 'oar', 'bell']), { clock: 170, ...more(1) }).list;
  };
  for (const clock of [150, 175]) assert.deepEqual(marks(advance(played(() => ({})), new Set(['key', 'lamp']), { clock, back: true }).list), ['tracker', 'tracker', null, null, null]);
  for (const ticked of [false, true]) {
    const having = count => ({ held: row => row.text.includes('orange') ? count : null }), list = played(n => having(4 + n), ticked), done = ticked ? 'player' : 'passed';
    const after = (count, more) => marks(advance(list, new Set(['key', 'lamp', 'oar']), { clock: 150, ...having(count), ...more }).list)[2];
    assert.equal(after(5, { back: true }), done, 'still there');
    assert.equal(after(4, { back: true }), null, 'gone');
    assert.equal(after(4, { recent: true }), null, 'gone a moment later');
    assert.equal(after(4), done, 'eaten');
  }
});

test('a tick by mistake on something the save does show is put right by the next save', () => {
  const list = advance(tick(start(), 1, true), new Set(), { clock: 100, saved: true }).list, see = more => marks(advance(list, new Set(), more).list)[0];
  assert.equal(see({ clock: 100, saved: true }), 'player', 'the save is from before the tick');
  assert.equal(see({ clock: 160, saved: true }), null);
  assert.equal(see({ clock: 160 }), 'player', 'the running game may show it a moment later');
});

test('the model is only needed at the start, when steps run low, off the route, or after a death', () => {
  const list = start(), at = (place, more) => whyWrite(list, { place, ...more });
  assert.equal(whyWrite(emptyList()), 'start');
  assert.equal(at('Harbor / Quay'), null);
  assert.equal(at('Harbor / Old Mill / Cellar'), null, 'inside a place further along the list');
  assert.equal(at('Harbor / Catacombs'), 'elsewhere');
  assert.equal(at('Harbor / Catacombs', { settled: false }), null, 'only passing through');
  assert.equal(at(''), null, 'no place known');
  assert.equal(at('Harbor / Quay', { died: true }), 'died');
  assert.equal(whyWrite(tick(tick(list, 1, true), 2, true), { place: 'Harbor / Old Mill' }), 'low');
  const unseen = { ...list, steps: list.steps.map(row => ({ ...row, things: [] })) };
  assert.equal(whyWrite(unseen, { place: 'Harbor / Quay' }), null);
  assert.equal(whyWrite(unseen, { place: 'Harbor / Lookout' }), 'low', 'nothing left the tracker can see, and they are at the last of it');
});

test('edits change only what is ahead, and one that does not fit changes nothing', () => {
  const list = advance(start(), new Set(['key'])).list;
  const { list: edited, problems, later } = applyEdits(list, [{ op: 'change', id: 2, text: 'Take the ferry' }, { op: 'drop', id: 5 },
    { op: 'add', after: 3, steps: [step('Talk to the miller', 'Harbor / Old Mill')] }, { op: 'add', after: null, steps: [step('Buy rope', 'Harbor / Quay')] },
    { op: 'drop', id: 1 }, { op: 'change', id: 99, text: 'x' }, { op: 'add', after: 3, steps: [] }, { op: 'sing' }]);
  assert.deepEqual(texts(edited), ['Open the Brass Key crate', 'Buy rope', 'Take the ferry', 'Take Tin Whistle and Copper Bell', 'Talk to the miller', 'Beat the miller', 'Take Silver Oar']);
  assert.deepEqual([problems.length, later.length], [1, 2], 'a step finished in the meantime is nothing to tell, and what is not wrong in the guide can wait');
  assert.equal(new Set(edited.steps.map(row => row.id)).size, 7, 'ids are never used twice');
  assert.equal(list.steps.length, 6, 'the list it came from is left as it was');
});

test('a step goes where the model puts it, and what was done out of order goes before what is still to do', () => {
  const list = advance(start(), new Set(['key', 'oar'])).list;
  assert.deepEqual(marks(list), ['tracker', 'passed', null, 'passed', null, 'tracker']);
  const { list: edited } = applyEdits(list, [{ op: 'add', after: 3, steps: [step('Talk to the miller', 'Harbor / Old Mill')] }, { op: 'add', after: null, steps: [step('Rest', 'Harbor / Quay')] }]);
  assert.deepEqual(texts(edited).slice(2), ['Take Silver Oar', 'Rest', 'Take Tin Whistle and Copper Bell', 'Beat the miller', 'Talk to the miller', 'Light the beacon']);
  assert.deepEqual(marks(advance(edited, new Set(['key', 'oar'])).list), ['tracker', 'passed', 'tracker', null, null, null, null, null], 'a new step is not taken for one they skipped');
});

test('where a step sends the player is checked against the tracker, and the step stays as written', () => {
  const places = { whistle: 'Harbor', oar: 'Island', bell: 'The Harbor' };
  const steps = [step('Take Tin Whistle', 'Harbor / Old Mill', 'whistle'),
    step('Take Silver Oar', 'Harbor / Quay', 'oar', 'eye'), step('Rest', ''), step('Ring the bell', 'Harbor / Quay', 'bell')];
  const write = agreed => applyEdits(emptyList(), [{ op: 'add', after: null, steps }], { known: id => id !== 'eye', whereIs: id => places[id] ?? null, agreed });
  const { list, problems, later, asked } = write();
  assert.equal(problems.length, 2);
  assert.match(problems.join(' '), /nothing called eye.*oar in Island, the step says Harbor \/ Quay/u);
  assert.equal(list.steps[2].place, 'Harbor / Quay');
  assert.match(later.join(' '), /Step 3 had no place/u);
  assert.equal(write(new Set(asked)).problems.length, 1);
  assert.deepEqual(list.steps[1].things, ['oar']);
  assert.equal(list.steps.length, 4);
});

test('a whole playthrough keeps its finished steps in order and never starts over', () => {
  let list = emptyList(), done = new Set(), n = 0;
  for (let round = 0; round < 400; round++) {
    if (whyWrite(list)) list = applyEdits(list, [{ op: 'add', after: ahead(list).at(-1)?.id ?? null,
      steps: Array.from({ length: 6 }, () => step('Step ' + ++n, 'Place ' + n, 'thing ' + n)) }]).list;
    done = new Set([...done, ahead(list)[0].things[0]]);
    ({ list } = advance(list, done));
    assert.ok(ahead(list).length >= 4, 'there is always something next');
  }
  assert.deepEqual(texts(list), Array.from({ length: n }, (_, index) => 'Step ' + (index + 1)));
});

test('a hand tick follows the save once the tracker has it, and an unticked walk stays open', () => {
  const { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [
    { text: 'Walk there.', place: 'Harbor', things: [] }, { text: 'Open it.', place: 'Harbor', things: ['box'] }] }]);
  const mine = advance(tick(list, 2, true), new Set()).list;
  assert.equal(mine.steps[1].done, 'player', 'the tracker does not have it yet');
  const both = advance(mine, new Set(['box'])).list;
  assert.deepEqual(both.steps.map(step => step.done), ['passed', 'tracker']);
  assert.equal(advance(both, new Set()).list.steps[1].done, null, 'they died');
  const open = tick(both, 1, false);
  assert.equal(advance(open, new Set(['box'])).list.steps[0].done, null);
  assert.equal(advance(tick(open, 1, true), new Set(['box'])).list.steps[0].done, 'player');
});

test('one step for a whole area covers every room in it', () => {
  const { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [step('Play the New Isles; nobody has written about them yet', 'New Isles'), ...['a', 'b', 'c', 'd', 'e'].map(name => step('Take ' + name, 'Harbor / Quay', name))] }]);
  for (const room of ['Gate', 'Cave / Back room', 'Shore']) assert.equal(whyWrite(list, { place: 'New Isles / ' + room }), null);
});

test('what was skipped goes where the route comes by again, with its preparation, in the right order', () => {
  const has = (name, atLeast = 1) => ({ in: 'bag', name, field: 'owned', atLeast });
  const at = (text, place, more = {}) => ({ text, place, things: [], ...more });
  let { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [at('Put the apron on', 'Harbor / Docks', { page: { title: 'Harbor' } }), at('Cook the stew', 'Harbor / Docks', { proof: has('Stew') }), at('Take the ladle', 'Harbor / Docks', { proof: has('Ladle') }),
    at('Use the ladle twice', 'Harbor / Town', { proof: [has('First swing'), has('Second swing')] }), at('Take the bell', 'Harbor / Fort', { things: ['bell'] }), at('Take the chest', 'Harbor / Fort', { things: ['chest'] }),
    at('Win the fight', 'Harbor / Fort'), at('Go back and save', 'Harbor / Docks'), at('Sail on', 'Harbor / Sea')] }]);
  const save = { Stew: 0, Ladle: 0, 'First swing': 1, 'Second swing': 0 }, met = row => row.name in save ? save[row.name] >= row.atLeast : null;
  const go = (done, place, settled = true) => { list = adapt(advance(list, new Set(done), { met }).list, { place, settled }); return list.steps.map(step => step.id); };
  assert.deepEqual(go(['bell'], 'Harbor / Fort', false), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(list.steps.map(step => step.done), ['passed', null, null, null, 'tracker', null, null, null, null], 'not done is not done, whatever came after it');
  assert.deepEqual(go(['bell'], 'Harbor / Fort'), [5, 6, 7, 8, 1, 2, 3, 4, 9]);
  assert.deepEqual(list.steps.map(step => step.done), ['tracker', ...Array(8).fill(null)]);
  assert.equal(list.steps[0].page.title, 'Harbor');
  assert.equal(list.steps.filter(step => step.page).length, 1);
  assert.equal(whyWrite(list, { place: 'Harbor / Fort' }), null, 'no model for that');
  assert.deepEqual(go(['bell'], 'Harbor / Fort'), [5, 6, 7, 8, 1, 2, 3, 4, 9], 'once');
  save['Second swing'] = 1; save.Stew = save.Ladle = 1;
  go(['bell', 'chest'], 'Harbor / Docks');
  assert.deepEqual(list.steps.filter(step => step.done === 'tracker').map(step => step.id), [5, 6, 2, 3, 4]);
});

test('a skipped step is only for the model when the route never goes there again, and never when the save can not tell', () => {
  const proof = name => ({ in: 'bag', name, atLeast: 1 }), more = ['a', 'b', 'c', 'd', 'e'].map(name => step('Take ' + name, 'Harbor / Fort', name));
  const { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [{ text: 'Cook', place: 'Harbor / Docks', things: [], proof: proof('Stew') }, step('Take the bell', 'Harbor / Fort', 'bell'), ...more] }]);
  const after = answer => adapt(advance(list, new Set(['bell']), { met: () => answer }).list, { place: 'Harbor / Fort', settled: true });
  assert.deepEqual(skipped(after(false), 'Harbor / Fort'), [1]);
  assert.equal(whyWrite(after(false), { place: 'Harbor / Fort' }), 'skipped');
  assert.equal(whyWrite(after(false), { place: 'Harbor / Fort', settled: false }), null);
  assert.equal(whyWrite(after(false), { place: 'Harbor / Docks' }), null, 'they are there');
  assert.equal(after(null).steps[0].done, 'passed');
  assert.equal(whyWrite(after(null), { place: 'Harbor / Fort' }), null);
});

test('nothing is asked where the steps are right as they are', () => {
  const thing = (name, place) => step('Take ' + name, place, name), fort = ['b', 'c', 'd', 'e', 'f'].map(name => thing(name, 'Harbor / Fort'));
  const { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [thing('a', 'Harbor / Shop'), ...fort] }]), now = advance(list, new Set(['a'])).list;
  assert.equal(whyWrite(now, { place: 'Harbor / Shop' }), 'elsewhere');
  assert.equal(whyWrite(now, { place: 'Harbor / Shop', nothing: true }), null, 'back at a place that is finished');
  const ahead = advance(list, new Set(['d'])).list;
  assert.equal(whyWrite(ahead, { place: 'Harbor / Shop', low: 1 }), null);
  const last = advance(list, new Set(['a', 'b', 'c', 'd', 'e'])).list;
  assert.equal(whyWrite(last, { place: 'Harbor / Fort' }), 'low');
  assert.equal(whyWrite(last, { place: 'Harbor / Fort', dry: true }), null);
  assert.equal(whyWrite(advance(last, new Set(['a', 'b', 'c', 'd', 'e', 'f'])).list, { place: 'Harbor / Fort', dry: true }), 'low');
});

test('the way ahead changed, or it only got longer or shorter', () => {
  const list = (...ids) => ({ steps: ids.map(id => ({ id: Math.abs(id), done: id < 0 ? 'tracker' : null })) }), before = list(-1, 2, 3, 4);
  assert.equal(relaid(before, list(-1, 2, 3, 4, 5)), false, 'added at the end');
  assert.equal(relaid(before, list(-1, -2, 3, 4, 5)), false, 'finished meanwhile');
  assert.equal(relaid(before, list(-1, 5, 2, 3, 4)), true, 'something comes first now');
  assert.equal(relaid(before, list(-1, 3, 2, 4)), true);
  assert.equal(relaid(before, list(-1, 2, 4)), true);
  assert.equal(relaid(list(), list(1, 2)), false);
});

test('a change can name only the words that change, and the rest of the step stays to the letter', () => {
  const { list } = applyEdits(emptyList(), [{ op: 'add', after: null, steps: [{ text: '**Lamp oil: 2 of 5.**\n\nThe 2 jars are by the gate.', place: 'Quay' }] }]);
  const { list: next, problems } = applyEdits(list, [{ op: 'change', id: 1, swap: [['2 of 5', '3 of 5'], ['by the gate', 'under the stairs']] }]);
  assert.deepEqual(problems, []);
  assert.equal(next.steps[0].text, '**Lamp oil: 3 of 5.**\n\nThe 2 jars are under the stairs.');
  assert.equal(next.steps[0].place, 'Quay');
  const headed = { next: 3, steps: [{ id: 1, text: 'Cross the bridge.', place: 'Mill', things: [], done: null }, { id: 2, text: 'Feed the owl, 4 seeds.', place: 'Mill', things: [],
    page: { title: 'The Mill', area: 'Valley', intro: 'Rank 6 · 4 seeds', id: 2 }, done: null }] };
  const line = applyEdits(headed, [{ op: 'change', id: 2, swap: [['Rank 6', 'Rank 7'], ['4 seeds', '9 seeds']] }]);
  assert.deepEqual([line.problems, line.list.steps[1].text, line.list.steps[1].page], [[], 'Feed the owl, 9 seeds.', { title: 'The Mill', area: 'Valley', intro: 'Rank 7 · 9 seeds', id: 2 }]);
  const wrong = applyEdits(next, [{ op: 'change', id: 1, swap: [['nowhere', 'x'], ['2 jars', '3 jars']] }]);
  assert.match(wrong.problems[0], /doesn't have the words "nowhere"/u);
  assert.match(wrong.list.steps[0].text, /3 jars/u);
});

test('what was only passed can go and a page gets another heading, while what is done stays', () => {
  const steps = [{ ...step('Win the duel in the fog', 'Fog'), page: { title: '2 — Fog', area: 'Fog', intro: 'Two duels.' } }, step('Walk back', 'Fog'), step('Take the key', 'Harbor', 'key'), step('Take the oar', 'Harbor', 'oar')];
  const list = advance(applyEdits(emptyList(), [{ op: 'add', after: null, steps }]).list, new Set(['key'])).list;
  assert.deepEqual(marks(list), ['passed', 'passed', 'tracker', null]);
  const { list: edited, problems } = applyEdits(list, [{ op: 'change', id: 1, page: { title: '2 — Harbor', intro: 'Gear up.' } }, { op: 'drop', id: 1 }, { op: 'drop', id: 2 }, { op: 'drop', id: 3 }]);
  assert.deepEqual([texts(edited), problems], [['Take the key', 'Take the oar'], []], 'the key is done, so it stays');
  assert.deepEqual(edited.steps[0].page, { title: '2 — Harbor', area: 'Fog', intro: 'Gear up.', id: 1 }, 'still the same page, now starting with the key');
  const again = applyEdits(edited, [{ op: 'change', id: 3, text: 'Something else', page: { title: '2 — Harbor: Dusk' } }]).list.steps[0];
  assert.deepEqual([again.page.title, again.page.id, again.text, again.done], ['2 — Harbor: Dusk', 1, 'Take the key', 'tracker'], 'only the heading of a finished step changes');
});

test('headings are numbered in the order the pages stand, each part on its own', () => {
  const titles = (...names) => numbered({ next: 9, steps: names.map((title, n) => ({ id: n + 1, text: 'x', place: 'Harbor', things: [], done: null, ...(title ? { page: { title, id: n + 1 } } : {}) })) }).steps.map(step => step.page?.title);
  assert.deepEqual(titles('2.17.4 — Mill', '2.18.1 — Quay', '2.18.3 — Inn: Rest', null, '2.18.2 — Quay: Below', '2.18.10 — Beacon'), ['2.17.4 — Mill', '2.18.1 — Quay', '2.18.2 — Inn: Rest', undefined, '2.18.3 — Quay: Below', '2.18.10 — Beacon']);
  assert.deepEqual(titles('1.1 — Quay', '1.2 — Inn', '1.2 — Mill'), ['1.1 — Quay', '1.2 — Inn', '1.3 — Mill'], 'no number twice');
  assert.deepEqual(titles('10 Bells', '3 Oars', 'The Mill'), ['10 Bells', '3 Oars', 'The Mill'], 'a name with a number in it is a name');
  const right = { next: 2, steps: [{ id: 1, page: { title: '1.1 — Quay' } }] };
  assert.equal(numbered(right), right);
});
