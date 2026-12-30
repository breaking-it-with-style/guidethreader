// Adds up the totals from what a tracker gives back.
import { readLayout } from './tracker-layout.mjs';

const unwrap = value => (value && typeof value === 'object' && !Array.isArray(value) && 'value' in value && 'status' in value)
  ? unwrap(value.value) : value;
const plain = value => {
  value = unwrap(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
  return value;
};
const gameText = value => String(value ?? '').replace(/<br\s*\/?>/giu, ' ').replace(/<[^>]*>/gu, '').replace(/\s+/gu, ' ').trim();
const title = key => { const words = String(key).replace(/[_-]+/gu, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1); };

export function completionTotals(summary) {
  const value = plain(summary);
  const rows = [];
  const add = (key, count, area) => {
    if (Number.isInteger(count?.completed) && Number.isInteger(count?.total) && count.total > 0)
      rows.push({ key, title: title(key), area, done: count.completed, total: count.total });
  };
  for (const [key, count] of Object.entries(value?.categories ?? {})) add(key, count, null);
  for (const [area, counts] of Object.entries(value?.by_world ?? {}))
    for (const [key, count] of Object.entries(counts ?? {})) add(key, count, area);
  return rows;
}

export function addMissing(target, extra) {
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (!(key in target)) target[key] = value;
    else if (target[key] && value && typeof target[key] === 'object' && typeof value === 'object' && !Array.isArray(target[key]) && !Array.isArray(value))
      addMissing(target[key], value);
  }
  return target;
}

const shared = {
  id: 'shared-layout',
  recognises: data => readLayout(data) !== null,
  titleOf: data => readLayout(data).title,
  capturedAt: data => readLayout(data).capturedAt,
  slot: data => readLayout(data).slot,
  pc: data => readLayout(data).pc,
  live: data => readLayout(data).live,
  lists: data => readLayout(data).lists,
  totals: data => readLayout(data).totals,
  state: data => readLayout(data).state,
};

export const readers = [shared];
