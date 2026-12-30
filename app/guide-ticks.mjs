// Remembers which boxes were checked by hand.
const storeKey = campaign => 'guide.ticks.' + campaign;
const LIMIT = 200_000;
const TEXT_LIMIT = 200_000;
const MODEL_LIMIT = 1_000;
const short = text => text.length > MODEL_LIMIT ? text.slice(0, MODEL_LIMIT).trimEnd() + '…' : text;

const tidy = value => String(value ?? '').normalize('NFKC').replace(/\s+/gu, ' ').trim();
export const tickId = (context, label) => tidy(context).toLowerCase() + ' | ' + tidy(label).toLowerCase();

export function readTicks(db, campaign) {
  return Object.values(db.setting(storeKey(campaign))?.ticks ?? {});
}

export function validTick({ context, label, done }) {
  return typeof context === 'string' && tidy(context).length <= TEXT_LIMIT && typeof label === 'string' &&
    tidy(label).length > 0 && tidy(label).length <= TEXT_LIMIT && typeof done === 'boolean';
}

export function markTick(db, campaign, { context, label, done }) {
  const ticks = { ...(db.setting(storeKey(campaign))?.ticks ?? {}) };
  const id = tickId(context, label);
  delete ticks[id];
  if (done) ticks[id] = { context: tidy(context), label: tidy(label), at: Date.now() };
  db.set(storeKey(campaign), { ticks: Object.fromEntries(Object.entries(ticks).slice(-LIMIT)) });
  return readTicks(db, campaign);
}

export function ticksForModel(db, campaign) {
  return readTicks(db, campaign).map(row => '- ' + (row.context ? short(row.context) + ' — ' : '') + short(row.label) +
    ' (ticked ' + new Date(row.at).toISOString().slice(0, 10) + ')').join('\n');
}
