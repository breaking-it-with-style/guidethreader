// What a tracker has to give back, explained and checked.
export const TRACKER_LAYOUT = 'game-guide-tracker/1';
const SHAPES = ['find', 'count', 'make', 'progress', 'score'];

export const LAYOUT_GUIDE = `A tracker export is one JSON object:
{
  "layout": "${TRACKER_LAYOUT}",
  "game": { "title": "<the game's full title>" },
  "save": { "slot": "<which save it read>", "capturedAt": "<ISO time the save was read>" },
  "lists": [ { "key": "<stable id>", "title": "<what the list is, e.g. Treasures>", "shape": "find|count|make|progress|score",
      "items": [ { "key": "<stable id>", "name": "<what it is>", "number": <the game's own number or null>,
        "area": "<where, or null>", "detail": "<one short hint, or null>", "done": true|false } ] } ],
  "totals": [ { "key": "<stable id>", "title": "<category>", "area": "<area or null for the whole game>", "done": <n>, "total": <n> } ],
  "state": { <anything else read from the save, nested as needed: stats, flags, records> }
}
Shapes: find = things to find or collect, count = things counted, make = things to craft, progress = steps or quests,
score = results with a best value. Only include what the save itself shows; never guess a done mark.
No two items of a list may look the same: give each the name the game shows, and what has no name of its own the nearest named
place ("Chest 40 m east of the Old Mill").`;

const text = (value, limit) => typeof value === 'string' && value.trim() && value.trim().length <= limit ? value.trim() : null;
const count = value => Number.isInteger(value) && value >= 0 ? value : null;
const read = new WeakMap();

function tellApart(list, alike) {
  const same = new Map();
  for (const item of list.items) { const key = JSON.stringify([item.name, item.number, item.area, item.detail]); same.set(key, [...(same.get(key) ?? []), item]); }
  for (const items of same.values()) if (items.length > 1) {
    alike.push({ list: list.title, name: items[0].name, count: items.length });
    items.forEach((item, n) => { item.detail = (item.detail ? item.detail + ' · ' : '') + (n + 1) + ' of ' + items.length + ' with this name'; });
  }
}

export function readLayout(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (read.has(data)) return read.get(data);
  const title = data.layout === TRACKER_LAYOUT ? text(data.game?.title, 4_000) : null;
  if (!title) { read.set(data, null); return null; }
  const lists = [], listKeys = new Set(), alike = [];
  for (const list of Array.isArray(data.lists) ? data.lists : []) {
    const key = text(list?.key, 4_000), heading = text(list?.title, 4_000);
    if (!key || !heading || !SHAPES.includes(list.shape) || listKeys.has(key)) continue;
    listKeys.add(key);
    const items = [], itemKeys = new Set();
    for (const item of Array.isArray(list.items) ? list.items : []) {
      const itemKey = text(item?.key, 4_000), name = text(item?.name, 4_000);
      if (!itemKey || !name || typeof item.done !== 'boolean' || itemKeys.has(itemKey)) continue;
      itemKeys.add(itemKey);
      items.push({ key: itemKey, name, number: Number.isInteger(item.number) ? item.number : null,
        area: text(item.area, 4_000), detail: text(item.detail, 20_000), done: item.done });
    }
    if (items.length) { lists.push({ key, title: heading, shape: list.shape, items }); tellApart(lists.at(-1), alike); }
  }
  const totals = [];
  for (const row of Array.isArray(data.totals) ? data.totals : []) {
    const key = text(row?.key, 4_000), done = count(row?.done), total = count(row?.total);
    if (!key || done === null || !total || done > total) continue;
    totals.push({ key, title: text(row.title, 4_000) ?? key, area: text(row.area, 4_000), done, total });
  }
  const state = data.state && typeof data.state === 'object' && !Array.isArray(data.state) ? data.state : null;
  const observedAt = Date.parse(data.live?.observedAt ?? '') || null, liveSlot = text(data.live?.slot, 4_000);
  const result = { title, slot: text(data.save?.slot, 4_000), pc: text(data.save?.pc, 4_000), capturedAt: Date.parse(data.save?.capturedAt ?? '') || null, lists, alike, totals, state,
    live: observedAt && liveSlot ? { slot: liveSlot, observedAt } : null };
  read.set(data, result);
  return result;
}
