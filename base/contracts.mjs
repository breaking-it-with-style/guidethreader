// Words and small checks everything uses, and the name of the ChatGPT model.
import { createHash, randomUUID } from 'node:crypto';

export const RULE_VERSION = '1.1.0';
export const SUBSTANTIVE_MODEL = 'gpt-6.2-sol';
export const MODES = ['complete', 'interactive', 'audit'];
export const TAGS = ['KNOWN', 'UNKNOWN', 'MISSING', 'UNAVAILABLE', 'NOT_APPLICABLE', 'CONFLICT', 'STALE'];
export const STAGES = ['eligibility', 'registration', 'acquired', 'owned', 'equipped', 'mastered', 'used', 'completed', 'claimed',
  'unlocked', 'captured', 'turned_in', 'crafted'];
export const STAGE_ALIAS = { completion: 'completed', acquisition: 'acquired', ownership: 'owned', reward_claim: 'claimed' };
export const json = JSON.stringify;
export const decode = JSON.parse;
export const uid = randomUUID;
export const hash = (value) => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : canonical(value)).digest('hex');

export class Fault extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}
export function demand(condition, code, message, status = 400) {
  if (!condition) throw new Fault(code, message, status);
}
export function text(value, field, max = 200) {
  demand(typeof value === 'string' && value.trim() && value.length <= max, 'invalid_input', field + ' is required and must fit ' + max + ' characters.');
  return value.trim();
}
export function playerMessage(value){
  demand(typeof value==='string'&&value.trim(),'invalid_input','Enter a message for the companion.');
  return value.trim();
}
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map((key) => json(key) + ':' + canonical(value[key])).join(',') + '}';
  return json(value);
}
export const normalize = (value) => String(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
export function scope(value) {
  const fields = ['title', 'release', 'platform', 'edition', 'patch', 'difficulty'];
  const result = Object.fromEntries(fields.map((field) => [field, text(value?.[field], field)]));
  for(const field of ['launcher','releaseRegion','collection','executable']){
    if(value?.[field]!==undefined&&value[field]!=='')result[field]=text(value[field],field);
  }
  for (const field of ['dlc', 'mods']) {
    demand(Array.isArray(value?.[field]) && value[field].every((entry) => typeof entry === 'string' && entry.length <= 100), 'scope_unknown', 'Explicit ' + field + ' inventory required.');
    result[field] = [...new Set(value[field])].sort();
  }
  return result;
}
export function tagged(state, value, reason = '') {
  demand(TAGS.includes(state), 'bad_tag', 'Unknown state tag.');
  demand(state === 'KNOWN' ? value !== null && value !== undefined : value === null || value === undefined, 'bad_value', 'Tagged value conflicts with its state.');
  return { state, value: value ?? null, reason };
}
export const stages = (value) => STAGE_ALIAS[value] ?? value;
export const safeError = (error) => error instanceof Fault ? { code: error.code, message: error.message, status: error.status } :
  { code: 'operation_failed', message: 'The operation could not complete.', status: 500 };
