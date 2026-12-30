// The list of steps itself: adding, changing and checking off. No AI in it.
export const RUNNING_LOW = 5;

const fold = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[’'`]/gu, '').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/gu, ' ').trim();
const text = value => typeof value === 'string' ? value.trim() : '';
const inside = (a, b) => Boolean(a && b) && (' ' + a + ' ').includes(' ' + b + ' ');
export const samePlace = (a, b) => { const one = fold(a), two = fold(b); return inside(one, two) || inside(two, one); };
export const emptyList = () => ({ next: 1, steps: [] });
export const ahead = list => list.steps.filter(step => !step.done);
export function relaid(before, after) {
  const done = new Set(after.steps.filter(step => step.done).map(step => step.id)), next = ahead(after).map(step => step.id);
  return ahead(before).map(step => step.id).filter(id => !done.has(id)).some((id, n) => next[n] !== id);
}

const shown = (proof, met) => { const rows = [].concat(proof).map(met); return rows.every(row => row === true) ? true : rows.includes(false) ? false : null; };
export function advance(list, done, { met = () => false, clock = null, back = false, saved = false, held = () => null, recent = false } = {}) {
  const before = new Map(list.steps.map(step => [step.id, step.done]));
  const has = step => step.things.length ? step.things.every(id => done.has(id)) : step.proof ? shown(step.proof, met) : null;
  const there = list.steps.map((step, n) => ({ step, n })).filter(({ step }) => step.done && has(step));
  const lost = step => step.things.length > 0 && step.done === 'tracker' && !has(step), went = list.steps.findIndex(lost), gone = Math.min(...list.steps.filter(lost).map(step => step.at ?? Infinity));
  const kept = there.filter(({ step, n }) => clock === null ? went < 0 || n < went : step.at < gone).reduce((best, row) => !best || clock === null || row.step.at >= best.step.at ? row : best, null);
  const beyond = (step, n) => !kept || (clock === null || step.at === kept.step.at ? n > kept.n : !(step.at < kept.step.at));
  let steps = list.steps.map((step, n) => {
    const now = has(step), count = step.done && now === null ? held(step) : null;
    const word = now === null && (step.done === 'player' || step.save && step.done === 'tracker');
    const fewer = (back || recent) && count !== null && count < step.held?.then, still = count !== null && count > step.held?.from && count >= step.held?.then;
    const undone = !word && back && clock !== null && !(step.at < clock), doubt = fewer || !word && !still && (undone || back && beyond(step, n));
    const wrong = step.done === 'player' && now === false && (back || saved && step.at < clock);
    const mine = undone || wrong ? null : step.done;
    if (step.things.length) return { ...step, done: now ? 'tracker' : mine === 'player' ? 'player' : null };
    if (doubt && step.done && now === null) return { ...step, done: null, again: true };
    if (step.proof) {
      const kept = step.done === 'tracker' && (!back || clock !== null && !undone);
      return { ...step, unknown: now === null || undefined, done: now || kept ? 'tracker' : mine === 'tracker' || mine === 'passed' && now === false ? null : mine };
    }
    return step;
  });
  const further = back ? -1 : steps.findLastIndex(step => step.done && !before.get(step.id));
  steps = steps.map(({ again, open, ...step }, n) => ({ ...step, ...(again && !step.done && n > further ? { again } : {}), ...(open && !step.done && n > further ? { open } : {}) }));
  const opened = steps.findIndex(step => !step.done && before.get(step.id) === 'tracker');
  if (opened >= 0) steps = steps.map((step, n) => n > opened && step.done === 'passed' ? { ...step, done: null } : step);
  const reached = steps.findLastIndex(step => step.done === 'tracker' || step.done === 'player');
  steps = steps.map((step, n) => n <= reached && !step.done && !step.open && !step.again && !step.things.length && (!step.proof || step.unknown) ? { ...step, done: 'passed' } : step);
  steps = steps.map(step => 'unknown' in step ? (({ unknown, ...rest }) => rest)(step) : step);
  if (clock !== null) steps = steps.map(({ at, ...step }) => step.done ? { ...step, at: at ?? clock } : step);
  steps = steps.map(({ held: was, ...step }) => {
    const count = has(step) === null ? held(step) : null;
    if (count === null) return was && has(step) === null ? { ...step, held: was } : step;
    const then = !step.done ? undefined : recent && count < was?.then ? was.then : count;
    return { ...step, held: { from: was?.from ?? count, ...(then === undefined ? {} : { then }) } };
  });
  const changed = steps.filter(step => step.done !== before.get(step.id));
  return { list: changed.length || steps.some((step, n) => step.at !== list.steps[n].at || step.held?.from !== list.steps[n].held?.from || step.held?.then !== list.steps[n].held?.then) ? { ...list, steps } : list, finished: changed.filter(step => step.done).map(step => step.id),
    reopened: changed.filter(step => !step.done).map(step => step.id) };
}
export function saveMade(list, place) {
  const reached = lastDone(list), next = list.steps.findIndex((step, n) => n > reached && !step.done);
  if (!list.steps[next]?.save || !samePlace(list.steps[next].place, place)) return list;
  return { ...list, steps: list.steps.map((step, n) => n === next ? { ...step, done: 'tracker' } : step) };
}
const lastDone = list => list.steps.findLastIndex(step => step.done === 'tracker' || step.done === 'player');
export const leftBehind = list => { const reached = lastDone(list); return list.steps.filter((step, n) => n < reached && !step.done && (step.things.length || step.proof)); };
const wentOn = (list, place) => { const reached = lastDone(list), here = step => samePlace(step.place, place);
  return list.steps.some((step, n) => n > reached && !step.done && here(step)) && !leftBehind(list).some(here); };
export function adapt(list, { place = '', settled = false } = {}) {
  if (!settled || !fold(place) || !wentOn(list, place)) return list;
  let steps = [...list.steps];
  for (const { id } of leftBehind(list)) {
    const reached = lastDone({ steps }), n = steps.findIndex(step => step.id === id);
    if (n > reached || samePlace(steps[n].place, place)) continue;
    const stop = steps.findIndex((step, k) => k > reached && !step.done && samePlace(step.place, steps[n].place));
    if (stop < 0) continue;
    const open = step => step && (!step.done || step.done === 'passed');
    let from = n, to = n;
    while (open(steps[from - 1])) from--;
    while (to + 1 < reached && open(steps[to + 1])) to++;
    const run = steps.slice(from, to + 1).map(({ at, ...step }) => ({ ...step, done: null })), target = steps[stop].id;
    const page = run.findLast(step => step.page)?.page, next = steps[to + 1];
    if (page && !next.page) steps[to + 1] = { ...next, page };
    steps.splice(from, run.length);
    steps.splice(steps.findIndex(step => step.id === target) + 1, 0, ...run.map(({ page, ...step }) => step));
  }
  return steps.some((step, k) => step.id !== list.steps[k].id) ? { ...list, steps } : list;
}
export function numbered(list) {
  const parts = new Map(), given = new Map();
  for (const { id, page } of list.steps) {
    const [, part, number] = /^((?:\d+\.)*)(\d+)(?=\s*[—–:-]\s|(?<=\.\d+)\s)/u.exec(page?.title ?? '') ?? [];
    if (number) parts.set(part, [...(parts.get(part) ?? []), { id, title: page.title.slice(part.length + number.length), number: Number(number) }]);
  }
  for (const [part, rows] of parts) {
    let last = -1;
    rows.map(row => row.number).sort((a, b) => a - b).forEach((number, n) => { last = Math.max(number, last + 1); given.set(rows[n].id, part + last + rows[n].title); });
  }
  const right = step => !given.has(step.id) || given.get(step.id) === step.page.title;
  return list.steps.every(right) ? list : { ...list, steps: list.steps.map(step => right(step) ? step : { ...step, page: { ...step.page, title: given.get(step.id) } }) };
}
export const skipped = (list, place) => !wentOn(list, place) ? [] : leftBehind(list).filter(step => fold(step.place) && !samePlace(step.place, place)).map(step => step.id);
export const tick = (list, id, done) => { const ticked = list.steps.findIndex(step => step.id === id);
  return { ...list, steps: list.steps.map((step, n) => n === ticked ? { ...step, done: done ? 'player' : null, open: !done, at: undefined } : done && n < ticked && step.open ? { ...step, open: false } : step) }; };

export function whyWrite(list, { place = '', settled = true, died = false, nothing = false, dry = false, low = RUNNING_LOW } = {}) {
  if (!list.steps.length) return 'start';
  if (died) return 'died';
  const left = ahead(list);
  if (dry ? !left.length : left.length < low || fold(place) && !left.some(step => step.things.length || step.proof) && !samePlace(left[0].place, place) && left.slice(-low).some(step => samePlace(step.place, place))) return 'low';
  if (settled && fold(place) && left.every(step => fold(step.place)) && !left.some(step => samePlace(step.place, place)) && !nothing) return 'elsewhere';
  if (settled && fold(place) && skipped(list, place).length) return 'skipped';
  return null;
}

function asPlayed(steps) {
  const first = steps.findIndex(step => !step.done), late = step => step.done === 'tracker' || step.done === 'player';
  if (first < 0 || !steps.slice(first).some(late)) return steps;
  const done = [], open = [];
  let page = null;
  for (const step of steps.slice(first)) {
    if (late(step)) { const { page: own, ...rest } = step; page = own ?? page; done.push(rest); continue; }
    open.push({ ...step, done: null, ...(page && !step.page ? { page } : {}) });
    page = null;
  }
  if (!first && open[0]?.page) { done[0].page = open[0].page; delete open[0].page; }
  return [...steps.slice(0, first), ...done, ...open];
}

export function applyEdits(list, edits, { known = () => true, whereIs = () => null, amount = () => null, before: given = amount, counts = () => null, namesakes = () => [], agreed = new Set() } = {}) {
  const counted = row => text(row?.name) && Number.isFinite(row.atLeast) && row.atLeast > 0, enough = row => amount(row) >= row.atLeast;
  let next = list.next;
  const problems = [], later = [], asked = [];
  let steps = [...list.steps];
  const at = id => steps.findIndex(step => step.id === id);
  const made = (id, step, before) => {
    const things = [...new Set((Array.isArray(step.things) ? step.things : []).map(text).filter(Boolean))].filter(thing => {
      if (!known(thing)) problems.push('Step ' + id + ': the tracker has nothing called ' + thing + '. The step stays, without it.');
      return known(thing);
    });
    const place = text(step.place) || things.map(whereIs).find(Boolean) || text(before?.place);
    if (!text(step.place)) later.push('Step ' + id + ' had no place; it now says "' + place + '".');
    else for (const thing of things) {
      const there = whereIs(thing);
      const key = there + ' | ' + place;
      if (there && !agreed.has(key) && !place.split('/').some(part => samePlace(there, part))) asked.push(key), problems.push('Step ' + id + ': the tracker has ' + thing + ' in ' + there + ', the step says ' + step.place + '.');
    }
    const rows = [].concat(step.proof ?? []).filter(counted), proof = !things.length && rows.length && !(rows.every(enough) && rows.every(row => given(row) >= row.atLeast)) ? rows.length === 1 ? rows[0] : rows : null, needs = (Array.isArray(step.needs) ? step.needs : []).filter(row => counted(row) && enough(row));
    const same = things.length || rows.length ? [] : namesakes(step).filter(row => !agreed.has('named | ' + row.ids.join()));
    for (const row of same) asked.push('named | ' + row.ids.join()), problems.push('Step ' + id + ' has no things, but the tracker lists "' + row.name + '" as ' + row.ids.join(' and ') + '. If the step is done when that is, give it those things. If it is only about it, leave the step as it is.');
    if (!things.length && !rows.length && !same.length && counts(step)) later.push('Step ' + id + ' has no proof, but the save counts ' + counts(step) + '. If getting that is what the step is for, give it one.');
    return { id, text: text(step.text), place, things, ...(proof ? { proof } : {}), ...(needs.length ? { needs } : {}), ...(step.save === true && !things.length && !rows.length ? { save: true } : {}), ...(Array.isArray(step.gets) && step.gets.some(text) ? { gets: step.gets.map(text).filter(Boolean) } : {}), ...(step.table ? { table: step.table } : {}), ...(step.page && text(step.page.title) ? { page: { ...step.page, id: step.page.id ?? id } } : {}), done: null };
  };
  for (const edit of Array.isArray(edits) ? edits : []) {
    if (edit?.op === 'add') {
      const fresh = (Array.isArray(edit.steps) ? edit.steps : []).filter(step => text(step?.text));
      const after = edit.after ?? null, found = after === null ? -1 : at(after);
      if (!fresh.length || after !== null && found < 0) { problems.push(fresh.length ? 'There is no step ' + after + ' to add after; nothing was added there.' : 'An add had no steps.'); continue; }
      let to = found + 1;
      while (steps[to]?.done) to++;
      let last = steps[to - 1] ?? steps[to];
      const added = fresh.map(step => last = made(next++, step, last));
      if (after === null && steps[to]?.page && !added[0].page) {
        added[0].page = steps[to].page;
        const { page, ...rest } = steps[to];
        steps[to] = rest;
      }
      steps.splice(to, 0, ...added);
    } else if (edit?.op === 'change' || edit?.op === 'drop') {
      const found = at(edit.id);
      if (found < 0) { later.push('There was no step ' + edit.id + ' to ' + edit.op + '.'); continue; }
      if (steps[found].done && !(edit.op === 'drop' && steps[found].done === 'passed')) {
        const { page } = steps[found];
        if (edit.op === 'change' && page && edit.page) steps[found] = { ...steps[found], page: { ...page, ...edit.page, id: page.id, title: text(edit.page.title) || page.title } };
        continue;
      }
      if (edit.op === 'drop') {
        const [{ page }] = steps.splice(found, 1);
        if (page && steps[found] && !steps[found].page) steps[found] = { ...steps[found], page };
      }
      else if (Array.isArray(edit.swap) && !('text' in edit)) {
        let words = steps[found].text, page = steps[found].page;
        for (const pair of edit.swap) {
          const [from, to] = Array.isArray(pair) ? pair : [];
          if (typeof from !== 'string' || !from || typeof to !== 'string') later.push('A swap in step ' + edit.id + ' was not two texts.');
          else if (![words, page?.title, page?.intro].some(part => String(part ?? '').includes(from))) problems.push('Step ' + edit.id + ' doesn\'t have the words "' + from + '", so they were not changed.');
          else {
            const put = part => typeof part === 'string' ? part.split(from).join(to) : part;
            words = put(words);
            if (page) page = { ...page, title: text(put(page.title)) || page.title, intro: put(page.intro) };
          }
        }
        if (text(words)) steps[found] = { ...made(edit.id, { ...steps[found], ...edit, text: words, page }, steps[found]), ...(steps[found].raw ? { raw: true } : {}) };
      }
      else if ('text' in edit && !text(edit.text)) later.push('Step ' + edit.id + ' can\'t be left without text; it stayed as it was.');
      else steps[found] = made(edit.id, { ...steps[found], ...edit }, steps[found]);
    } else later.push('An edit had no known "op".');
  }
  return { list: { next, steps: asPlayed(steps) }, problems, later, asked };
}
