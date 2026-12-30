// Where the two boxes go on a page, what a box says is missing, and which box comes off after a death. No AI in it.
const text = value => typeof value === 'string' ? value.trim() : '';
const BOX = /^\s*[-*+] \[[ xX]\]\s*/u;
export const bold = step => String(step?.text ?? '').match(/\*\*(.+?)\*\*/u)?.[1]?.replace(/[.:]$/u, '') ?? String(step?.text ?? '').split('\n')[0];
const HALVED = 4;

export function pagesIn(list) {
  const pages = [];
  for (const step of list.steps) {
    if (step.page || !pages.length) pages.push({ id: 'live-' + (step.page?.id ?? 0), page: step.page ?? null, steps: [] });
    pages.at(-1).steps.push(step);
  }
  return pages.map(row => {
    const at = row.steps.findIndex(step => step.id === row.page?.middle), half = row.page?.middle ? at < 0 ? Math.ceil(row.steps.length / 2) : at + 1 : row.steps.length < HALVED ? 0 : Math.ceil(row.steps.length / 2);
    const cut = half < row.steps.length ? half : 0;
    return { ...row, first: row.steps.slice(0, cut), second: row.steps.slice(cut) };
  });
}
export function withMiddles(list) {
  const middles = new Map(pagesIn(list).filter(row => row.page && !row.page.middle && row.first.length).map(row => [row.steps[0].id, row.first.at(-1).id]));
  return middles.size ? { ...list, steps: list.steps.map(step => middles.has(step.id) ? { ...step, page: { ...step.page, middle: middles.get(step.id) } } : step) } : list;
}
export const boxesIn = list => pagesIn(list).flatMap(row => [...(row.first.length ? [{ page: row.id, box: 'middle', steps: row.first }] : []), { page: row.id, box: 'end', steps: row.second }]);
const checkOf = (checks, { page, box }) => checks[page]?.[box] ?? null;
export const writesNext = row => row.first.length ? 'middle' : 'end';

export function setBox(checks, page, box, mark) {
  const { [box]: was, ...rest } = checks[page] ?? {}, { [page]: own, ...others } = checks;
  const mine = mark ? { ...rest, [box]: mark } : rest;
  return Object.keys(mine).length ? { ...others, [page]: mine } : others;
}

export function position(list, checks) {
  const boxes = boxesIn(list), last = boxes.findLastIndex(row => checkOf(checks, row));
  return { boxes, behind: last + 1, next: boxes[last + 1] ?? null };
}
export function withDone(list, checks) {
  const { boxes, behind } = position(list, checks), done = new Set(boxes.slice(0, behind).flatMap(row => row.steps.map(step => step.id)));
  return { ...list, steps: list.steps.map(step => ({ ...step, done: done.has(step.id) ? 'player' : null })) };
}
export const withoutDone = list => ({ ...list, steps: list.steps.map(({ done, open, at, ...step }) => step) });

export function pageWanted(list, checks, nothing = null) {
  const last = pagesIn(list).at(-1);
  return last && last.id !== nothing && checks[last.id]?.[writesNext(last)] ? { after: last.id, since: checks[last.id][writesNext(last)].when } : null;
}

export const marked = (when, clocks) => ({ when, clocks: { ...clocks, ...(Number.isFinite(clocks.save) ? { save: clocks.save + 0.001 } : {}) } });
export function wentBack(list, checks, { was = {}, clocks = {}, from = 'save', begun = null }) {
  const now = clocks[from], before = was[from];
  if (!Number.isFinite(now) || !Number.isFinite(before) || now === before) return { checks, off: [] };
  let next = checks;
  const off = [];
  for (const { page, box } of boxesIn(list)) {
    const mark = checks[page]?.[box], at = mark?.clocks?.[from];
    if (!Number.isFinite(at) || at <= now) continue;
    if (now < before && !(now < begun)) { off.push({ page, box }); next = setBox(next, page, box, null); }
    else next = setBox(next, page, box, { ...mark, clocks: { ...mark.clocks, [from]: now } });
  }
  return { checks: next, off };
}
export const loadedNewer = (was, now, passed) => [was, now, passed].every(Number.isFinite) && now - was > passed / 1000 + 60;
export const redo = off => off.length ? { page: off[0].page, box: off[0].box === 'end' ? 'middle' : null } : null;

export function lacking(step, { done, nameOf, met }) {
  const things = (step.things ?? []).filter(id => !done.has(id)).map(id => nameOf(id) || bold(step)), had = new Set((step.got ?? []).map(name => name.toLowerCase()));
  const names = step.things?.length ? things : [].concat(step.proof ?? []).some(row => met(row) === false) ? [step.gets?.[0] ?? bold(step)] : [];
  return names.filter(name => !had.has(name.toLowerCase()));
}

export function namedThings(gets, open, place) {
  const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase(), names = (Array.isArray(gets) ? gets : []).map(row => typeof row === 'string' ? { name: row } : row).filter(row => text(row?.name));
  const things = [], unclear = [];
  for (const { name, in: list } of names) {
    const rows = open.filter(row => same(row.name, name)), listed = rows.filter(row => same(row.title, list)), found = listed.length ? listed : rows;
    const here = found.length > 1 ? found.filter(row => row.area && String(place ?? '').split('/').some(part => same(part, row.area))) : found, fit = here.length ? here : found;
    if (fit.length === 1) things.push(fit[0].id);
    else if (fit.length) unclear.push(text(name) + ' (' + [...new Set(fit.map(row => row.title))].join(', ') + ')');
  }
  return { names: names.map(row => text(row.name)), things, unclear };
}

export function readTable(table, { old = null, known = () => true, amount = () => null } = {}) {
  const counted = row => row && typeof row === 'object' && text(row.name) && amount(row) !== null, had = new Map((old?.rows ?? []).map(row => [row.name.toLowerCase(), row]));
  let next = Math.max(0, ...(old?.rows ?? []).map(row => row.id)) + 1;
  const rows = (Array.isArray(table?.rows) ? table.rows : []).filter(row => text(row?.name)).map(row => {
    const name = text(row.name), before = had.get(name.toLowerCase());
    had.delete(name.toLowerCase());
    const made = typeof row.made === 'string' ? known(row.made) ? row.made : null : counted(row.made) && Number.isFinite(row.made.atLeast) ? row.made : null;
    return { id: before?.id ?? next++, name, ...(text(row.note) ? { note: text(row.note) } : {}), ...(made ? { made } : {}), ...(before?.mine ? { mine: true } : {}),
      needs: (Array.isArray(row.needs) ? row.needs : []).filter(need => text(need?.name)).map(need => ({ name: text(need.name), need: Number.isFinite(need.need) && need.need > 0 ? need.need : null,
        ...(counted(need.have) ? { have: need.have } : {}), ...(text(need.note) ? { note: text(need.note) } : {}) })) };
  });
  return rows.length ? { title: text(table.title) || 'To make', rows } : null;
}
export const countTable = (table, { done, amount }) => ({ title: table.title, rows: table.rows.map(({ made, needs, ...row }) => ({ ...row, mine: row.mine === true, seen: Boolean(made),
  made: !made ? null : typeof made === 'string' ? done.has(made) : (value => value === null ? null : value >= made.atLeast)(amount(made)),
  ...(made?.atLeast > 1 ? { level: { have: amount(made), need: made.atLeast } } : {}),
  needs: needs.map(({ have, ...need }) => ({ ...need, have: have ? amount(have) : null })) })) });
export const checkRow = (list, step, row, done) => ({ ...list, steps: list.steps.map(one => one.id !== step || !one.table ? one : { ...one, table: { ...one.table, rows: one.table.rows.map(({ mine, ...rest }) => rest.id === row ? { ...rest, ...(done ? { mine: true } : {}) } : { ...rest, ...(mine ? { mine } : {}) }) } }) });
export const untracked = list => [...new Set(list.steps.flatMap(step => (step.table?.rows ?? []).flatMap(row => [...(row.made ? [] : [row.name]), ...row.needs.filter(need => !need.have).map(need => need.name)])))];

const said = value => value.replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1').replace(/\*\*/gu, '').trim().replace(/[.!]$/u, '').toLowerCase();
export const withoutBoxes = value => String(value ?? '').split('\n').flatMap((line, _, lines) => {
  if (!BOX.test(line)) return [line];
  const rest = line.replace(BOX, '');
  if (lines.some(other => !BOX.test(other) && [...other.matchAll(/\*\*(.+?)\*\*/gu)].some(([, name]) => said(name) === said(rest)))) return [];
  if (/^saved\b|[:,]\s*done[.!]?$/iu.test(rest.trim())) return [];
  return /^(?:done|collected|finished|saved|defeated|beaten|won|cleared|completed|\*\*.+?\*\*\s+\p{L}+)[.!]?$/iu.test(rest.trim()) ? [] : [line.match(/^\s*/u)[0] + '- ' + rest];
}).join('\n').trim();

export function takeOver({ title, markdown, area, place }) {
  const parts = String(markdown ?? '').replace(/\r\n?/gu, '\n').split('\n').filter(row => row.replace(/^#+\s+/u, '').trim() !== title || !/^#/u.test(row)).join('\n')
    .split(/\n[ \t]*(?:-[ \t]*){3,}(?=\n|$)/u).map(withoutBoxes).filter(Boolean);
  return withMiddles({ next: Math.max(1, parts.length) + 1, steps: (parts.length ? parts : [title]).map((part, n) => ({ id: n + 1, text: part, place, things: [], raw: true, ...(n ? {} : { page: { id: 1, title, area: area ?? '', intro: '' } }) })) });
}

export function takeSteps({ next, steps }) {
  return withMiddles({ next, steps: steps.map(({ id, text: own, place, things, proof, gets, page, done }, n) => ({ id, text: withoutBoxes(own), place, things: done === 'player' ? [] : things ?? [],
    ...(proof && done !== 'player' ? { proof } : {}), ...(gets ? { gets } : {}), ...(page || !n ? { page: page ?? { id: 0, title: place, area: '', intro: '' } } : {}) })) });
}

const plainTable = table => '**' + table.title + '**\n\n| Item | Needs |\n| --- | --- |\n' + table.rows.map(row => '| ' + row.name + ' | ' + (row.needs.map(need => need.name + (need.need ? ' × ' + need.need : '')).join(', ') || '—') + ' |').join('\n');
const missingText = names => names.length ? { missing: [...new Set(names)] } : {};

export function drawPage(row, { title, intro, checks, hasNext, state, count, lacks }) {
  const own = checks[row.id] ?? {}, trigger = writesNext(row), blocks = [], add = markdown => { if (typeof blocks.at(-1)?.markdown === 'string') blocks.at(-1).markdown += '\n\n' + markdown; else blocks.push({ markdown }); };
  const body = (step, n) => { if (step.raw || /^#{1,6}\s/u.test(step.text)) return step.text; const [first, ...rest] = step.text.replace(/^\d+[.)]\s+/u, '').split('\n'); return (n + 1) + '. ' + first + rest.map(line => '\n' + (line.trim() ? '   ' + line : '')).join(''); };
  const lines = [];
  const put = (steps, from) => steps.forEach((step, n) => {
    if (n) add('---');
    add(body(step, from + n)); lines.push(body(step, from + n));
    if (step.table) { blocks.push({ table: { step: step.id, ...count(step.table) } }); lines.push(plainTable(step.table)); }
  });
  const here = state.after === row.id, about = box => {
    if (state.asked?.page === row.id && state.asked.box === box) return { note: 'The change you asked for didn’t come through. ' + state.asked.why, retry: true };
    if (here && box === trigger && own[box]) {
      if (state.writing) return { note: box === 'end' ? 'The next page is being written. It opens here when it’s ready.' : 'The next page is being written. Keep playing.' };
      if (state.failed) return { note: 'The next page didn’t get written. ' + state.failed, retry: true };
      if (state.nothing) return { note: 'That’s everything there is to do for now.' };
      return { note: 'The next page is about to be written.' };
    }
    if (box === 'middle') return { note: own.middle ? 'The next page is ready.' : hasNext ? 'The next page is already there.' : 'Check this when you get here. It starts the next page.' };
    if (!own.end || hasNext) return { note: box === trigger && !hasNext ? 'Check this when you’re done here. The next page gets written then.' : 'Opens the next page.' };
    return { note: state.nothing && here ? 'That’s everything there is to do for now.' : own.middle ? 'The next page opens here when it’s ready.' : 'Check the middle box too, so the next page gets written.' };
  };
  const box = (kind, heading, steps) => blocks.push({ box: kind, title: heading, done: Boolean(own[kind]), ...about(kind), ...(own[kind] ? missingText(steps.flatMap(lacks)) : {}) });
  if (intro) add('*' + intro + '*');
  if (row.first.length) { put(row.first, 0); box('middle', 'I’m here and got everything above', row.first); }
  put(row.second, row.first.length);
  box('end', 'I finished this page', row.second);
  if (row.first.length && !own.middle && !hasNext) blocks.push({ reminder: true });
  return { markdown: '## ' + title + '\n' + (intro ? '*' + intro + '*\n' : '') + '\n' + lines.join('\n\n'), blocks };
}
