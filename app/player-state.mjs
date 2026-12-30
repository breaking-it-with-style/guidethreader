// Makes a big save small, so the AI only gets what matters for where the player is.
const TECHNICAL = /^(?:native_.*|placements|parent_maps|sublevel.*|streaming.*|world_xyz.*|elevation.*|map_ids.*|.*_raw|.*crc.*|.*sha\d*|.*md5|.*_id|id|.*_index)$/u;
const unwrap = value => (value && typeof value === 'object' && !Array.isArray(value) && 'value' in value && 'status' in value) ? unwrap(value.value) : value;
const hidden = (key, value) => TECHNICAL.test(key) && !(/_raw$/u.test(key) && Number.isFinite(unwrap(value)));
const empty = value => value === undefined || value === null || (Array.isArray(value) && !value.length) ||
  (typeof value === 'object' && !Array.isArray(value) && !Object.keys(value).length);

export function compactSection(value) {
  value = unwrap(value);
  if (Array.isArray(value)) {
    const rows = value.map(compactSection).filter(row => !empty(row) && !(row && typeof row === 'object' && row.ever_obtained === false));
    return rows.length ? rows : undefined;
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (hidden(key, item)) continue;
      const kept = compactSection(item);
      if (!empty(kept)) out[key] = kept;
    }
    return Object.keys(out).length ? out : undefined;
  }
  return value;
}

export function compactSave(play) {
  const sections = {};
  for (const [name, value] of Object.entries(play ?? {})) {
    if (hidden(name, value)) continue;
    const kept = compactSection(value);
    if (!empty(kept)) sections[name] = kept;
  }
  return sections;
}

const NAME_FIELDS = ['name', 'title', 'boss', 'category', 'reward'];
const ownCount = row => Number.isFinite(unwrap(row?.done)) && Number.isFinite(unwrap(row?.total)) ? ' ' + unwrap(row.done) + '/' + unwrap(row.total) : '';
const rowName = (row, key) => { for (const field of NAME_FIELDS) if (typeof row?.[field] === 'string') return row[field] + ownCount(row); return key === null ? null : key + ownCount(row); };
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
function recordsOf(value) {
  if (Array.isArray(value)) { const rows = value.map(unwrap).filter(isRecord); return rows.length >= 2 ? rows.map(row => [rowName(row, null), row]) : null; }
  if (!isRecord(value)) return null;
  const entries = Object.entries(value).map(([key, row]) => [key, unwrap(row)]);
  return entries.length >= 2 && entries.every(([, row]) => isRecord(row)) ? entries.map(([key, row]) => [rowName(row, key), row]) : null;
}
function countRecords(rows, listUpTo) {
  const counts = new Map();
  for (const [name, row] of rows) for (const [field, raw] of Object.entries(row)) {
    const value = unwrap(raw);
    if (typeof value !== 'boolean' || TECHNICAL.test(field)) continue;
    const count = counts.get(field) ?? { yes: 0, of: 0, missing: [], done: [] };
    count.of++; if (value) { count.yes++; if (name) count.done.push(name); } else if (name) count.missing.push(name);
    counts.set(field, count);
  }
  const names = ({ missing, done }) => !missing.length ? ''
    : missing.length <= 15 || missing.length <= listUpTo && missing.length <= done.length ? ' (not yet: ' + missing.join(', ') + ')'
    : done.length && done.length <= listUpTo ? ' (done: ' + done.join(', ') + ')'
    : missing.length <= listUpTo ? ' (not yet: ' + missing.join(', ') + ')' : '';
  return [...counts].filter(([, count]) => count.of >= 2).map(([field, count]) => field + ' ' + count.yes + '/' + count.of + names(count));
}
export function progressSummary(play, { listUpTo = 40, depth = 8, sectionLimit = 30_000 } = {}) {
  const summary = {};
  const prefix = path => path.length ? path.join(' · ') + ': ' : '';
  const walk = (value, path, level) => {
    value = unwrap(value);
    const rows = recordsOf(value);
    const counted = rows ? countRecords(rows, listUpTo) : [];
    if (rows && (counted.length || Array.isArray(value)))
      return [prefix(path) + rows.length + ' entries' + (counted.length ? '; ' + counted.join('; ') : '')];
    if (!isRecord(value) || level > depth) return [];
    const plainValues = [], nested = [];
    const lists = Object.values(value).map(unwrap).filter(Array.isArray);
    if (lists.length > 12) return [prefix(path) + lists.length + ' lists, ' + lists.reduce((sum, list) => sum + list.length, 0) + ' entries'];
    for (const [key, raw] of Object.entries(value)) {
      if (hidden(key, raw)) continue;
      const item = unwrap(raw);
      if (typeof item === 'number' || typeof item === 'boolean') { if (level <= 2) plainValues.push(key + ' ' + item); }
      else if (item && typeof item === 'object') nested.push(...walk(item, [...path, key], level + 1));
    }
    if (plainValues.length > 20) {
      const flags = plainValues.filter(entry => / (?:true|false)$/u.test(entry));
      const numbers = plainValues.filter(entry => !/ (?:true|false)$/u.test(entry)).slice(0, 20);
      plainValues.length = 0;
      plainValues.push(...numbers, flags.length + ' yes/no values, ' + flags.filter(entry => entry.endsWith(' true')).length + ' yes');
    }
    return [...(plainValues.length ? [prefix(path) + plainValues.join(', ')] : []), ...nested];
  };
  for (const [name, value] of Object.entries(play ?? {})) {
    if (TECHNICAL.test(name)) continue;
    const lines = [];
    let room = sectionLimit;
    for (const line of walk(value, [], 1)) {
      if (line.length > room) { lines.push('(more in the full section)'); break; }
      lines.push(line); room -= line.length;
    }
    if (lines.length) summary[name] = lines;
  }
  return summary;
}

const fold = value => String(value ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/gu, ' ').trim();
const STOP = new Set(['about', 'after', 'again', 'also', 'anything', 'been', 'before', 'could', 'does', 'from', 'have', 'here', 'into',
  'just', 'know', 'like', 'many', 'more', 'much', 'need', 'only', 'other', 'over', 'same', 'should', 'some', 'than', 'that', 'their',
  'them', 'then', 'there', 'they', 'thing', 'things', 'this', 'what', 'whats', 'when', 'where', 'which', 'while', 'will', 'with',
  'would', 'your', 'yours', 'left', 'still', 'yet', 'right', 'now', 'next', 'game']);
const singular = word => word.replace(/ies$/u, 'y').replace(/(?<!s)s$/u, '');
const wordsOf = value => fold(value).split(' ').filter(word => word.length >= 4 && !STOP.has(word)).map(singular);
const size = value => (JSON.stringify(value) ?? '').length;

function* named(value, section) {
  if (Array.isArray(value)) for (const item of value) yield* named(item, section);
  else if (value && typeof value === 'object') {
    if (typeof value.name === 'string') yield { section, entry: value };
    for (const item of Object.values(value)) if (item && typeof item === 'object') yield* named(item, section);
  }
}

const askedFor = (name, asked) => { const words = wordsOf(String(name).replaceAll('_', ' ')); return words.length > 0 && words.every(word => asked.has(word)); };
const mentions = (name, asked) => wordsOf(String(name).replaceAll('_', ' ')).some(word => asked.has(word));

const LIST_AS_TABLE = 3;
export function tabulate(value) {
  if (Array.isArray(value)) {
    const rows = value.map(tabulate);
    if (rows.length < LIST_AS_TABLE || !rows.every(isRecord)) return rows;
    const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
    return { columns, rows: rows.map(row => columns.map(column => row[column] ?? null)) };
  }
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, tabulate(item)]));
  return value;
}

function fieldWords(value, out = new Set(), depth = 0) {
  if (depth > 5 || !value || typeof value !== 'object') return out;
  if (Array.isArray(value)) { for (const item of value.slice(0, 200)) fieldWords(item, out, depth + 1); return out; }
  const entries = Object.entries(value);
  for (const [key, item] of entries.slice(0, 2_000)) {
    if (entries.length <= 40) for (const word of wordsOf(key.replaceAll('_', ' '))) out.add(word);
    fieldWords(item, out, depth + 1);
  }
  return out;
}
function weighWords(texts) {
  const weights = new Map();
  for (const { text, weight } of texts) {
    const counts = new Map();
    for (const word of wordsOf(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
    for (const [word, count] of counts) weights.set(word, (weights.get(word) ?? 0) + weight * Math.log1p(count));
  }
  return weights;
}

function describe(value) {
  if (Array.isArray(value)) {
    const rows = value.filter(isRecord);
    return { rows: value.length, ...(rows.length ? { fields: [...new Set(rows.slice(0, 500).flatMap(row => Object.keys(row)))].slice(0, 300) } : {}) };
  }
  if (!isRecord(value)) return {};
  const keys = Object.keys(value);
  return keys.length > 300 ? { entries: keys.length, examples: keys.slice(0, 5) } : { fields: keys.slice(0, 300) };
}

const loose = value => String(value).toLowerCase().replace(/[\s_]+/gu, ' ').trim();
const SELECTION = /^(.*?)(?:\s*\[(?!\s*where\s)(.+?)(?:\]|(?=\s+where\s)))?(?:\s*\[?\s*where\s+(.+?)\]?)?$/isu;
const reach = (value, path) => path.length ? Array.isArray(value) ? value.flatMap(item => reach(item, path)) :
  (key => key === undefined ? [] : reach(value[key], path.slice(1)))(isRecord(value) ? Object.keys(value).find(name => loose(name) === loose(path[0])) : undefined) : [value];
const steps = text => text.split('.').map(step => step.trim()).filter(Boolean);
function columnsOf(value, wanted) {
  if (Array.isArray(value)) return value.map(item => columnsOf(item, wanted));
  if (!isRecord(value)) return value;
  const out = {};
  for (const [name, item] of Object.entries(value)) {
    const under = wanted.filter(([first]) => loose(first) === loose(name));
    if (under.length) out[name] = under.some(path => path.length === 1) ? item : columnsOf(item, under.map(path => path.slice(1)));
  }
  return out;
}
const CONDITION = /^(.+?)\s*(!=|<=|>=|=|<|>)\s*(.*)$/u;
function rowMeets(row, [path, sign, wanted]) {
  const same = value => wanted.split('|').some(one => loose(one) === loose(value)), values = reach(row, path), number = Number(wanted);
  if (sign === '=') return values.some(same);
  if (sign === '!=') return !values.some(same);
  return values.some(value => typeof value === 'number' && Number.isFinite(number) && (sign === '<' ? value < number : sign === '>' ? value > number : sign === '<=' ? value <= number : value >= number));
}
function selected(value, fields, where) {
  const wanted = fields ? fields.split(',').map(steps).filter(path => path.length) : null;
  const conditions = where ? where.split(/\s+and\s+/iu).map(text => text.trim().match(CONDITION)).map(found => found && [steps(found[1]), found[2], found[3].replace(/^["']|["']$/gu, '').trim()]) : [];
  if (conditions.includes(null)) return undefined;
  const keep = row => conditions.every(condition => rowMeets(row, condition)), cut = row => wanted ? columnsOf(row, wanted) : row;
  if (Array.isArray(value)) return value.filter(keep).map(cut);
  if (isRecord(value) && Object.keys(value).length && Object.values(value).every(isRecord)) return Object.fromEntries(Object.entries(value).filter(([, row]) => keep(row)).map(([key, row]) => [key, cut(row)]));
  return isRecord(value) && keep(value) ? cut(value) : undefined;
}

const LISTS = new Set(['more', 'here', 'always', 'progress', 'other sections']);
function find(sections, request) {
  const path = request.split(/\s*([·>/])\s*/u).map(step => step.replace(/^[-*\s`"']+|[`"'\s]+$/gu, '')), found = [];
  let value = sections;
  for (let n = 0; n < path.length;) {
    if (!path[n]) { n += 2; continue; }
    let key, end = path.length;
    for (; isRecord(value) && end > n; end -= end - n > 1 ? 2 : 1) {
      const asked = loose(path.slice(n, end).join(' '));
      key = Object.keys(value).find(name => loose(name.replace(/\s*([·>/])\s*/gu, ' $1 ')) === asked);
      if (key !== undefined) break;
    }
    if (key === undefined && !n && path.length > 1 && LISTS.has(loose(path[0]))) { n = 2; continue; }
    if (key === undefined) return { missing: path.filter((step, at) => at % 2 === 0 && step).join(' · ') };
    value = value[key]; found.push(key); n = end + 1;
  }
  return found.length ? { label: found.join(' · '), value } : null;
}

export function readSaveParts(sections, requests, { limit = 300_000 } = {}) {
  const parts = {}, missing = [], tooBig = [];
  let room = limit;
  for (const request of requests) {
    let part = find(sections, String(request));
    if (!part) continue;
    if (part.missing) {
      const [, name, fields, where] = String(request).replace(/^[-*\s`]+|[`\s]+$/gu, '').match(SELECTION) ?? [], whole = fields || where ? find(sections, name) : null;
      const value = whole?.label ? selected(whole.value, fields, where) : undefined;
      if (value !== undefined) part = { label: whole.label + (fields ? ' [' + fields.trim() + ']' : '') + (where ? ' where ' + where.trim() : ''), value };
    }
    if (part.missing) { missing.push(part.missing); continue; }
    const { label, value } = part;
    if (label in parts) continue;
    const shown = tabulate(value);
    if (size(shown) > room) {
      tooBig.push({ part: label, size: size(shown), ...(isRecord(value) ? { parts: Object.keys(value).slice(0, 2_000).map(key => key + ' (' + size(value[key]) + ')') } : {}) });
      continue;
    }
    room -= size(shown); parts[label] = shown;
  }
  return { parts, missing, tooBig };
}

const NEAR_PART = 8_000;
const rough = value => Math.max(1, Math.round(size(value) / 1_000)) + 'k';
function columnNames(value, deep = true) {
  const rows = (Array.isArray(value) ? value : isRecord(value) ? Object.values(value) : []).filter(isRecord), inner = new Map();
  if (!rows.length || !Array.isArray(value) && rows.length !== Object.keys(value).length) return isRecord(value) ? Object.keys(value).slice(0, 60).join(', ') : '';
  for (const row of rows.slice(0, 500)) for (const [key, item] of Object.entries(row)) if (!inner.get(key)) inner.set(key, deep && item && typeof item === 'object' ? columnNames(item, false) : '');
  return [...inner].slice(0, 60).map(([key, under]) => under ? key + '{' + under + '}' : key).join(', ');
}
const MANY = 4_000;
const listed = (name, value) => name + ' ' + rough(value) + (size(value) >= MANY ? (columns => columns ? ' (' + columns + ')' : '')(columnNames(value)) : '');
const countsOnly = line => line.replace(/ \((?:not yet|done): (?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/gu, '');
export function nearbyState(sections, { place = '', about = '', progress = null, small = 1_200 } = {}) {
  const state = { always: {}, here: {}, equipped: {}, progress: {}, more: {} }, words = new Set(wordsOf(about)), at = fold(place);
  for (const [name, value] of Object.entries(sections ?? {})) {
    if (empty(value)) continue;
    if (size(value) <= small || fold(name) === 'places') { state.always[name] = value; continue; }
    const around = mentions(name, words), keyed = isRecord(value), shown = around ? tabulate(value) : null, sent = new Set();
    const worn = new Set([...named(value, name)].filter(({ entry }) => entry.equipped === true).map(({ entry }) => entry.name));
    if (worn.size) state.equipped[name] = [...worn];
    if (around && size(shown) <= NEAR_PART) { state.here[name] = shown; continue; }
    if (keyed) for (const key of Object.keys(value)) {
      const folded = fold(key);
      if (!around && !(at && folded && (at.includes(folded) || folded.includes(at)))) continue;
      const part = tabulate(value[key]);
      if (size(part) <= NEAR_PART) { state.here[name + ' · ' + key] = part; sent.add(key); }
    }
    if (progress?.[name]) { const counts = [progress[name]].flat().map(line => countsOnly(String(line))).filter(line => /\d+\/\d+/u.test(line)); if (counts.length) state.progress[name] = counts; }
    const keys = keyed ? Object.keys(value) : [];
    state.more[name] = { size: rough(value), ...(keyed && keys.length <= 60 ? { parts: keys.filter(key => !sent.has(key)).map(key => listed(key, value[key])).join('; ') }
      : { rows: keyed ? keys.length : value.length, ...(keyed ? { such_as: keys.slice(0, 5) } : {}), columns: columnNames(value) }) };
  }
  return state;
}

export function selectPlayerState(sections, { message = '', currentArea = '', recent = '', standing = '', budget = 1_000_000, small = 1_200, piece = 40_000, progress = null } = {}) {
  const asked = new Set(wordsOf(message));
  let room = budget;
  const take = value => { const n = size(value); if (n > room) return false; room -= n; return true; };
  const always = {}, big = [];
  for (const [name, value] of Object.entries(sections)) {
    if (empty(value)) continue;
    if (size(value) <= small) { always[name] = value; room -= size(value); } else big.push(name);
  }
  const state = { always, equipped: [], sections: {}, areas: {}, matches: [], otherSections: [] };
  const keyed = name => sections[name] && typeof sections[name] === 'object' && !Array.isArray(sections[name]);
  const whole = new Set();
  for (const name of big) if (mentions(name, asked)) {
    const shown = tabulate(sections[name]);
    if (take(shown)) { state.sections[name] = shown; whole.add(name); }
  }
  const rest = () => big.filter(name => !whole.has(name));
  for (const name of rest().filter(keyed)) for (const key of Object.keys(sections[name]))
    if (askedFor(key, asked)) { const part = tabulate(sections[name][key]); if (take(part)) state.areas[name + ' · ' + key] = part; }
  if (asked.size) {
    const found = [];
    for (const name of rest()) for (const hit of named(sections[name], name)) {
      const score = wordsOf(hit.entry.name).filter(word => asked.has(word)).length;
      if (score) found.push({ ...hit, score: score * 2 + (mentions(name, asked) ? 1 : 0) });
    }
    found.sort((a, b) => b.score - a.score);
    for (const { section, entry } of found.slice(0, 500)) if (take(entry)) state.matches.push({ section, entry });
  }
  const here = fold(currentArea);
  if (here) for (const name of rest().filter(keyed)) for (const key of Object.keys(sections[name])) {
    const label = name + ' · ' + key, folded = fold(key);
    if (state.areas[label] || !folded || !(folded === here || here.includes(folded) || folded.includes(here))) continue;
    const part = tabulate(sections[name][key]);
    if (take(part)) state.areas[label] = part;
  }
  for (const name of big) for (const { entry } of named(sections[name], name))
    if (entry.equipped === true && state.equipped.length < 500 && take(entry)) state.equipped.push({ section: name, ...entry });
  const nameWords = name => wordsOf(String(name).replaceAll('_', ' '));
  const units = [];
  for (const name of rest()) {
    const shown = tabulate(sections[name]);
    if (size(shown) <= Math.min(budget / 3, piece) || !keyed(name)) units.push({ name, words: nameWords(name), fields: fieldWords(sections[name]), value: shown });
    else for (const key of Object.keys(sections[name])) if (!state.areas[name + ' · ' + key])
      units.push({ name, key, words: [...nameWords(name), ...nameWords(key)], fields: fieldWords(sections[name][key]), value: tabulate(sections[name][key]) });
  }
  const shared = new Map();
  for (const unit of units) for (const word of new Set([...unit.words, ...unit.fields])) shared.set(word, (shared.get(word) ?? 0) + 1);
  const rarity = word => Math.log(1 + units.length / (shared.get(word) ?? units.length));
  const scorer = texts => {
    const weights = weighWords(texts);
    const weigh = word => (weights.get(word) ?? 0) * rarity(word);
    return unit => {
      let byName = 0, byField = 0;
      for (const word of new Set(unit.words)) byName += weigh(word);
      for (const word of unit.fields) byField += weigh(word);
      return 3 * byName + byField / Math.max(1, unit.fields.size / 8);
    };
  };
  const tiers = [message, recent, standing].map(text => scorer([{ text, weight: 1 }]));
  for (const unit of units) unit.scores = tiers.map(score => score(unit));
  const tier = unit => unit.scores.findIndex(score => score > 0);
  const order = [...units.filter(unit => tier(unit) >= 0)
    .sort((a, b) => (tier(a) - tier(b)) || (b.scores[tier(b)] - a.scores[tier(a)])),
  ...units.filter(unit => tier(unit) < 0).sort((a, b) => size(a.value) - size(b.value))];
  for (const unit of order) {
    if (unit.key === undefined) {
      const sent = Object.keys(state.areas).filter(label => label.startsWith(unit.name + ' · '));
      if (size(unit.value) > room + sent.reduce((sum, label) => sum + size(state.areas[label]), 0)) continue;
      for (const label of sent) { room += size(state.areas[label]); delete state.areas[label]; }
      take(unit.value); state.sections[unit.name] = unit.value; whole.add(unit.name);
    } else if (take(unit.value)) state.areas[unit.name + ' · ' + unit.key] = unit.value;
  }
  state.otherSections = rest().map(name => {
    const value = sections[name];
    const parts = keyed(name) && Object.keys(value).length <= 60 ? Object.keys(value).map(key => ({ part: key, size: size(value[key]),
      ...((name + ' · ' + key) in state.areas ? { sent: true } : describe(value[key])) })) : null;
    return { section: name, size: size(value), ...(parts ? { parts } : describe(value)) };
  });
  if (progress) {
    state.progress = {};
    for (const name of Object.keys(progress)) if (!(name in always)) state.progress[name] = progress[name];
  }
  return state;
}