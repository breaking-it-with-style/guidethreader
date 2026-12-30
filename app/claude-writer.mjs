// Runs Claude Code in the background (headless, "claude -p") with the player's own plan.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { hash, json } from '../base/contracts.mjs';

export const CLAUDE_MODEL = 'claude-opus-5-5';
const MINUTE = 60_000;
const KEPT_FOR = 55 * MINUTE;
const REFRESH_AFTER = 48 * MINUTE;
const AWAY_FOR = 180 * MINUTE;
const WINDOW = 920_000;
const NEARLY_FULL = 0.7 * WINDOW;
const CHARACTERS_A_TOKEN = 1.8;
export const CLAUDE_SAVE_BUDGET = 1_400_000;
const SILENT_FOR = 10 * MINUTE;

const useKey = profile => 'guide.claude.' + profile;
const problemKey = profile => 'guide.claude-problem.' + profile, restingKey = profile => 'guide.claude-resting.' + profile, planKey = profile => 'guide.claude-plan.' + profile;
const keptKey = campaign => 'guide.claude-conversation.' + campaign;
const firstKey = campaign => 'guide.claude-first-page.' + campaign;
const OPEN = 'guide.claude-open';
const isOwner = (db, profile) => Boolean(db.get('SELECT admin FROM profiles WHERE id=?', profile)?.admin);
export const claudeOn = (db, profile, own = false) => isOwner(db, profile) ? db.setting(useKey(profile)) === true : own && db.setting(useKey(profile)) !== false;
export function setClaude(db, profile, enabled, own = false) {
  if (!isOwner(db, profile) && !own) return false;
  const on = enabled === true;
  db.set(useKey(profile), on);
  if (on) { db.set(restingKey(profile), null); db.set(problemKey(profile), null); }
  return on;
}
export const claudeStatus = (db, profile, own = false) => ({ allowed: isOwner(db, profile) || own, enabled: claudeOn(db, profile, own),
  problem: db.setting(problemKey(profile)) ?? null, plan: db.setting(planKey(profile)) ?? null });

const GROUPS = new Set(['', 'playerState', 'playerState · always', 'playerState · sections', 'playerState · areas', 'playerState · progress',
  'playerState · here', 'playerState · more', 'playerState · equipped', 'stillOpenElsewhere', 'partsAskedForEarlier']);
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const SMALL_PART = 2_000;
export const ENTRIES = ' (changed entries only)', VALUES = ' (changed values only)', SWAPPED = ' (entries out and in)', GONE = '(no longer there)';
const BIG_ENTRY = 80;
const SHORT_LIST = 10;
const INSIDE = ' › ';
const named = entry => typeof entry === 'string' ? false : Array.isArray(entry) ? entry.some(value => typeof value === 'string' && value.trim()) :
  isRecord(entry) && Object.values(entry).some(value => typeof value === 'string' && value.trim());
const placeOf = (entry, n) => { const name = (isRecord(entry) || Array.isArray(entry)) && Object.values(entry).find(value => typeof value === 'string' && value.trim());
  return name ? n + ' (' + name.slice(0, 80) + ')' : String(n); };
const byColumn = (row, columns) => Array.isArray(row) ? Array.isArray(columns) && columns.length === row.length && new Set(columns).size === columns.length ?
  Object.fromEntries(columns.map((column, n) => [column, row[n]])) : null : isRecord(row) ? row : null;
function inside(before, after) {
  const out = {}, gone = [];
  const compare = (old, now, path) => {
    if (json(old) === json(now)) return;
    const name = path.join(INSIDE);
    if (isRecord(old) && isRecord(now)) {
      const table = Array.isArray(now.columns) && Array.isArray(now.rows) && json(old.columns) === json(now.columns);
      for (const key of Object.keys(now)) {
        if (table && key === 'rows' && Array.isArray(old.rows)) list(old.rows, now.rows, [...path, key], now.columns);
        else if (key in old) compare(old[key], now[key], [...path, key]);
        else out[[...path, key].join(INSIDE)] = now[key];
      }
      for (const key of Object.keys(old)) if (!(key in now)) gone.push([...path, key].join(INSIDE));
    } else if (Array.isArray(old) && Array.isArray(now)) list(old, now, path);
    else out[name] = now;
  };
  const list = (old, now, path, columns) => {
    const name = path.join(INSIDE), entries = {}, values = {}, head = columns ? { columns } : {};
    if (json(old) === json(now)) return;
    const worth = changes => json(changes).length < json(now).length / 2;
    if (old.length !== now.length) {
      let from = 0, end = 0;
      while (from < Math.min(old.length, now.length) && json(old[from]) === json(now[from])) from++;
      while (end < Math.min(old.length, now.length) - from && json(old.at(-1 - end)) === json(now.at(-1 - end))) end++;
      const swap = { ...head, from, out: old.slice(from, old.length - end), in: now.slice(from, now.length - end) };
      if ([...swap.out, ...swap.in].every(named) && worth(swap)) out[name + SWAPPED] = swap; else out[name] = now;
      return;
    }
    for (let n = 0; n < now.length; n++) {
      const size = json(now[n])?.length;
      if (json(old[n]) === json(now[n])) continue;
      const was = byColumn(old[n], columns), is = byColumn(now[n], columns), few = size > BIG_ENTRY && was && is ? inside(was, is) : null;
      if (few && json(few).length < size / 2) values[placeOf(now[n], n)] = few; else entries[n] = now[n];
    }
    if (!(now.length <= SHORT_LIST || Object.values(entries).every(named)) || !worth([entries, values])) { out[name] = now; return; }
    if (Object.keys(entries).length) out[name + ENTRIES] = { ...head, entries };
    if (Object.keys(values).length) out[name + VALUES] = values;
  };
  compare(before, after, []);
  if (gone.length) out[GONE] = gone;
  return '' in out ? null : out;
}
export function changedParts(before, after) {
  const changed = {}, partly = {}, gone = [];
  const compare = (old, now, path) => {
    const text = json(now);
    if (json(old) === text) return;
    if (!GROUPS.has(path) || !isRecord(old) || !isRecord(now)) {
      const few = text.length > SMALL_PART && typeof old === 'object' && old && Array.isArray(old) === Array.isArray(now) ?
        Array.isArray(now) ? inside({ list: old }, { list: now }) : inside(old, now) : null;
      if (few && json(few).length < text.length / 2) partly[path] = few; else changed[path] = now;
      return;
    }
    const under = key => path ? path + ' · ' + key : key;
    for (const key of Object.keys(now)) if (key in old) compare(old[key], now[key], under(key)); else changed[under(key)] = now[key];
    for (const key of Object.keys(old)) if (!(key in now)) gone.push(under(key));
  };
  compare(before ?? {}, after ?? {}, '');
  return { changed, partly, gone };
}

const SPEAKER = { user: 'player', assistant: 'you, earlier', developer: 'application data' };
const block = ({ role, content }) => '=== ' + SPEAKER[role] + ' ===\n' + content;
const ASK = '=== player, now: answer this ===\n';
const fullPrompt = ({ talk, state, notes, message }) => [...talk.map(block),
  block({ role: 'developer', content: 'Current adventure state (application data):\n' + json(state) + Object.values(notes).join('') }),
  ASK + message].join('\n\n');

const mark = row => hash(json([row.role, row.content]));
function followUp(kept, request) {
  const said = new Set(kept.talk);
  const talk = request.talk.filter(row => !said.has(mark(row)));
  const { changed, partly, gone } = changedParts(kept.state, request.state);
  const notes = Object.entries(request.notes).filter(([name, text]) => kept.notes[name] !== text).map(([, text]) => text);
  const dropped = Object.keys(kept.notes).filter(name => kept.notes[name] && !request.notes[name]);
  return [
    block({ role: 'developer', content: 'The app read everything again for this next turn. What you were given earlier in this conversation still holds, except for what follows; where two copies differ, the newest one is right.' }),
    block({ role: 'developer', content: (talk.length ? 'New in the conversation the player sees, oldest first, as it was shown to them.' : 'Nothing new was shown to the player.') +
      ' A reply you wrote in this conversation that is not shown there or earlier was set aside before the player saw it (the app writes pages ahead and replaces them as the save changes): do not build on it, and cover what it covered if that still applies.' }),
    ...talk.map(block),
    block({ role: 'developer', content: (Object.keys(changed).length || Object.keys(partly).length ? 'The adventure state was read again. Everything not listed here is unchanged.' :
      'No part of the adventure state changed since your earlier copy.') +
      (Object.keys(changed).length ? '\n\nParts that changed, each one whole. It replaces the earlier copy of that part:\n' + json(changed) : '') +
      (Object.keys(partly).length ? '\n\nBig parts where only some entries changed. Under each part is where in it the new value belongs (' + INSIDE.trim() + ' goes one level deeper), and the new value replaces the old one there. "' +
        ENTRIES.trim() + '" lists the entries of a list that changed, each one whole, by its place in the list counted from 0; "' + VALUES.trim() +
        '" does the same for big entries, by place and name, with only the values in them that changed; "' + SWAPPED.trim() + '" says of a list that grew or shrank which entries were taken out and which came in, from that place on; "' + GONE + '" names what was removed. Every other value and entry of these parts is the same as in your earlier copy:\n' + json(partly) : '') +
      (gone.length ? '\n\nParts that were not sent this time (your earlier copy may be out of date; ask for the part if you need it):\n' + json(gone) : '') +
      (dropped.length ? '\n\nNotes that no longer apply: ' + json(dropped) : '') + notes.join('') }),
    ASK + request.message].join('\n\n');
}

// What Claude Code gets to see of this PC: its own folder in place of the player's, so it keeps its own sign-in there.
export function ownFolder(folder) {
  const windows = Object.fromEntries(['SystemRoot', 'SystemDrive', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP'].filter(name => process.env[name]).map(name => [name, process.env[name]]));
  return { ...(process.platform === 'win32' ? { ...windows, USERPROFILE: folder, APPDATA: join(folder, 'appdata'), LOCALAPPDATA: join(folder, 'appdata') } : {}),
    PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: folder, CLAUDE_CONFIG_DIR: join(folder, 'config') };
}

export function claudeProgram({ program = process.env.GGC_CLAUDE_PROGRAM, folder, silentFor = SILENT_FOR } = {}) {
  if (!program || !folder) return null;
  const config = join(folder, 'config'), work = join(folder, 'work');
  const run = async ({ instructions, session, ...turn }) => {
    const rules = join(work, session + '.md');
    await writeFile(rules, instructions, { mode: 0o600 });
    try { return await start({ rules, session, ...turn }); } finally { await rm(rules, { force: true }); }
  };
  const start = ({ prompt, pictures = [], rules, effort, session, from, signal, onText, onLimit }) => new Promise((resolve, reject) => {
    const args = ['-p', '--model', CLAUDE_MODEL, '--effort', effort, '--system-prompt-file', rules, '--tools', 'WebSearch,WebFetch',
      '--allowedTools', 'WebSearch,WebFetch', '--safe-mode', '--strict-mcp-config', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--session-id', session, ...(from ? ['--resume', from, '--fork-session'] : [])];
    if (pictures.length) args.push('--input-format', 'stream-json');
    const env = { ...ownFolder(folder), DISABLE_AUTOUPDATER: '1', DISABLE_AUTO_COMPACT: '1' };
    const child = spawn(program, args, { cwd: work, env, signal, stdio: ['pipe', 'pipe', 'pipe'] });
    let result = null, rest = '', problem = '', silent = null, fetched = [];
    const heard = () => { clearTimeout(silent); silent = setTimeout(() => { problem = 'Claude stopped responding.'; child.kill('SIGKILL'); }, silentFor); };
    const read = line => {
      let event;
      try { event = JSON.parse(line); } catch { return; }
      if (event.type === 'rate_limit_event') onLimit?.(event.rate_limit_info);
      else if (event.type === 'result') result = event;
      else if (event.type === 'stream_event') {
        if (event.event?.type === 'message_start') onText?.(null);
        else if (event.event?.delta?.type === 'text_delta') onText?.(event.event.delta.text);
      } else if (event.type === 'assistant') for (const part of event.message?.content ?? [])
        if (part.type === 'tool_use' && typeof part.input?.url === 'string') fetched.push(part.input.url);
    };
    heard();
    child.stdout.setEncoding('utf8').on('data', text => { heard(); const lines = (rest + text).split('\n'); rest = lines.pop(); lines.forEach(read); });
    child.stderr.setEncoding('utf8').on('data', text => { problem = (problem + text).slice(-4_000); });
    child.stdin.on('error', () => {});
    child.stdin.end(!pictures.length ? prompt : JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt },
      ...pictures.flatMap(({ name, type, data }, n) => [{ type: 'text', text: 'Picture ' + (n + 1) + ': ' + name }, { type: 'image', source: { type: 'base64', media_type: type, data } }])] } }) + '\n');
    child.on('error', error => { clearTimeout(silent); reject(error); });
    child.on('close', () => {
      clearTimeout(silent);
      if (rest) read(rest);
      if (!result) return reject(Object.assign(Error(problem.trim() || 'Claude ended without an answer.'), { code: 'claude_failed' }));
      resolve({ result, fetched });
    });
  });
  const forget = async session => {
    for (const entry of await readdir(join(config, 'projects'), { recursive: true }).catch(() => []))
      if ([session, session + '.jsonl'].includes(basename(entry))) await rm(join(config, 'projects', entry), { recursive: true, force: true }).catch(() => {});
  };
  const sweep = async keep => {
    for (const entry of await readdir(join(config, 'projects'), { recursive: true }).catch(() => [])) {
      const path = join(config, 'projects', entry), file = await stat(path).catch(() => null);
      if (file?.isFile() && !keep.some(session => entry.includes(session)) && Date.now() - file.mtimeMs > 4 * KEPT_FOR) await rm(path, { force: true }).catch(() => {});
    }
  };
  return { prepare: async (keep = []) => { await mkdir(work, { recursive: true, mode: 0o700 }); await sweep(keep); }, run, forget };
}

export const playerClaude = ({ program, folder }) => profile => existsSync(join(folder, profile, 'config', '.credentials.json')) ?
  claudeProgram({ program, folder: join(folder, profile) }) : null;

const tokens = usage => ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((sum, key) => sum + (usage?.[key] ?? 0), 0);

const pagesRead = fetched => [...new Set(fetched)].filter(url => url.startsWith('https://')).map(url => ({ url, title: new URL(url).hostname }));

export function createClaudeWriter({ db, program, playerProgram, now = Date.now }) {
  if (!program) return null;
  const programOf = profile => isOwner(db, profile) ? program : playerProgram?.(profile) ?? null;
  const on = profile => claudeOn(db, profile, Boolean(programOf(profile)));
  const resting = profile => db.setting(restingKey(profile)) > now();
  const record = (profile, receipt) => db.run('INSERT INTO companion_call_receipts(id,profile,batch,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
    receipt.callId, profile, null, json(receipt));
  const open = () => db.setting(OPEN) ?? {};
  const note = (campaign, change) => { const all = open(); all[campaign] = change(all[campaign]); if (!all[campaign]) delete all[campaign]; db.set(OPEN, all); };
  const inUse = () => Object.values(open()).flatMap(row => [row.session, row.first?.session]).filter(Boolean);
  const warm = at => now() - at < KEPT_FOR;
  const ready = (campaign, rules) => {
    const row = open()[campaign], last = db.setting(keptKey(campaign));
    if (!row || !last || last.session !== row.session || last.rules !== rules || !warm(row.read)) return [];
    const first = row.first && row.first.session !== row.session && warm(row.first.read) ? db.setting(firstKey(campaign)) : null;
    return [last, ...(first?.rules === rules && first.session === row.first.session ? [first] : [])];
  };
  const usedOf = result => ({ input_tokens: tokens(result.usage), output_tokens: result.usage?.output_tokens ?? 0,
    total_tokens: tokens(result.usage) + (result.usage?.output_tokens ?? 0), read_from_kept: result.usage?.cache_read_input_tokens ?? 0,
    newly_read: result.usage?.cache_creation_input_tokens ?? 0 });
  const planOf = (profile, limit) => {
    const windows = limit?.unifiedWindows;
    if (!windows) return null;
    const plan = { fiveHour: windows.five_hour?.utilization ?? null, week: windows.seven_day?.utilization ?? null };
    db.set(planKey(profile), { at: now(), ...plan });
    return plan;
  };
  const rest = (profile, limit) => db.set(restingKey(profile), (limit.resetsAt ?? 0) * 1000 || now() + 15 * MINUTE);
  const writing = new Set();
  let refreshing = false;
  const touched = new Map(), seen = new Map(), guideOf = campaign => campaign.replace(/\.live$/u, '');
  const unused = (campaign, row) => !(touched.get(guideOf(campaign)) > row.read) || now() - (seen.get(guideOf(campaign)) ?? 0) > 5 * MINUTE;
  const refresh = async (campaign, row, which) => {
    const { profile } = row, program = programOf(profile);
    const kept = db.setting(which === 'first' ? firstKey(campaign) : keptKey(campaign)), from = which === 'first' ? row.first.session : row.session;
    if (!kept || kept.session !== from) return;
    const session = randomUUID(), started = now();
    const receipt = { callId: randomUUID(), batch: null, scenario: 'interactive', stage: 'kept-ready', work: 'background', provider: 'claude', continued: true,
      requested: { model: CLAUDE_MODEL, effort: kept.effort }, effective: null, status: 'dispatched', dispatched: true, inferenceMs: null, usage: null, reason: null,
      publication: 'none', at: started };
    record(row.profile, receipt);
    let limit = null, cost = true;
    try {
      await program.prepare(inUse());
      const { result } = await program.run({ prompt: block({ role: 'developer', content: 'The player is taking a break. Nothing is needed now: answer with the one word "ok".' }),
        instructions: kept.instructions, effort: kept.effort, session, from, onLimit: info => { limit = info; } });
      receipt.plan = planOf(profile, limit);
      if (result.is_error) throw Error(String(result.result || result.errors?.[0] || 'Claude returned no answer.'));
      receipt.status = 'completed'; receipt.effective = { model: CLAUDE_MODEL, effort: kept.effort }; receipt.usage = usedOf(result);
      cost = receipt.usage.newly_read > receipt.usage.read_from_kept;
      if (cost) receipt.reason = 'The conversation was no longer ready and was read again at full price.';
    } catch (error) {
      receipt.status = 'failed'; receipt.reason = String(error?.message ?? error).slice(0, 2_000);
      if (limit?.status === 'rejected') rest(profile, limit);
    } finally {
      receipt.inferenceMs = now() - started;
      record(row.profile, receipt);
      if (cost) console.warn('Claude\'s open conversation was not kept ready. ' + receipt.reason);
      const read = receipt.status === 'completed' ? now() : null;
      note(campaign, at => at && { ...at, ...(cost ? { stop: true } : {}), ...(read && at.session === from ? { read } : {}),
        ...(read && at.first?.session === from ? { first: { ...at.first, read } } : {}) });
      program.forget(session).catch(() => {});
    }
  };
  return {
    async keepReady() {
      if (refreshing) return;
      refreshing = true;
      try {
        for (const [campaign, row] of Object.entries(open())) {
          const due = at => now() - at >= REFRESH_AFTER && warm(at);
          if (!warm(row.read) && now() - row.used > AWAY_FOR) { note(campaign, () => null); continue; }
          if (row.stop || unused(campaign, row) || writing.has(campaign) || now() - row.used > AWAY_FOR || !on(row.profile) || resting(row.profile)) continue;
          if (due(row.read)) await refresh(campaign, row, 'last');
          if (row.first && row.first.session !== row.session && row.size > NEARLY_FULL && due(row.first.read)) await refresh(campaign, row, 'first');
        }
      } finally { refreshing = false; }
    },
    touch(campaign, at = now()) { touched.set(campaign, at); seen.set(campaign, now()); },
    leave: campaign => { if (open()[campaign]) note(campaign, () => null); },
    ready: profile => on(profile) && !resting(profile),
    async once(profile, campaign, { instructions, input }, { stage, effort = 'medium', signal, onText, onCall } = {}) {
      const program = programOf(profile);
      const prompt = input.map((row, n) => row.role === 'user' && !input.slice(n + 1).some(later => later.role === 'user') ? ASK + row.content : block(row)).join('\n\n');
      const session = randomUUID(), started = now();
      const receipt = { callId: randomUUID(), batch: null, scenario: 'interactive', stage, work: 'foreground', provider: 'claude', continued: false, promptCharacters: prompt.length,
        requested: { model: CLAUDE_MODEL, effort }, effective: null, status: 'dispatched', dispatched: true, inferenceMs: null, usage: null, reason: null, publication: 'none', at: started };
      record(profile, receipt);
      let limit = null;
      try {
        await program.prepare(inUse());
        const { result, fetched } = await program.run({ prompt, instructions, effort, session, signal, onText, onLimit: info => { limit = info; } });
        signal?.throwIfAborted();
        receipt.plan = planOf(profile, limit);
        if (result.is_error || typeof result.result !== 'string' || !result.result.trim()) throw Error(String(result.result || result.errors?.[0] || 'Claude returned no answer.'));
        receipt.status = 'completed'; receipt.effective = { model: CLAUDE_MODEL, effort }; receipt.usage = usedOf(result);
        db.set(problemKey(profile), null);
        onCall?.(receipt.callId);
        return { text: result.result, model: CLAUDE_MODEL, effort, transport: 'claude', callId: receipt.callId, searchSources: pagesRead(fetched) };
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') { receipt.status = 'cancelled'; throw error; }
        receipt.status = 'failed'; receipt.reason = String(error?.message ?? error).slice(0, 2_000);
        const full = limit?.status === 'rejected';
        if (full) rest(profile, limit);
        db.set(problemKey(profile), { at: now(), limit: full, until: full ? db.setting(restingKey(profile)) : null, reason: receipt.reason });
        console.warn('Claude did not answer in the chat; ChatGPT does. ' + receipt.reason);
        return null;
      } finally {
        receipt.inferenceMs = now() - started;
        record(profile, receipt);
        program.forget(session).catch(() => {});
      }
    },
    askedFor(campaign) {
      const row = open()[campaign], saved = db.setting(keptKey(campaign));
      return row && saved?.session === row.session && warm(row.read) ? saved.asked ?? [] : [];
    },
    async write(profile, campaign, request, { effort = 'medium', background = false, signal, onText, onCall, after = null, stage = null, window = WINDOW } = {}) {
      const program = programOf(profile);
      const saved = after ?? db.setting(keptKey(campaign));
      const rules = after ? saved.rules : hash(request.instructions + effort);
      let kept = after, prompt = request.reply ? block({ role: 'developer', content: request.reply }) : null;
      if (!request.reply) for (const choice of ready(campaign, rules)) {
        const { partsAskedForEarlier: parts, ...state } = request.state, had = new Set(Object.keys(choice.state.partsAskedForEarlier ?? {}));
        if (parts) state.partsAskedForEarlier = choice === saved ? parts : Object.fromEntries(Object.entries(parts).filter(([name]) => had.has(name)));
        const turn = { ...request, state }, text = followUp(choice, turn);
        if (choice.size + text.length / CHARACTERS_A_TOKEN < window) { kept = choice; prompt = text; request = turn; break; }
      }
      prompt ??= fullPrompt(request);
      const session = randomUUID(), started = now();
      const receipt = { callId: randomUUID(), batch: null, scenario: 'interactive', stage: stage ?? (background ? 'prepared-continue' : 'conversation'),
        work: background ? 'background' : 'foreground', provider: 'claude', continued: Boolean(kept), promptCharacters: prompt.length,
        requested: { model: CLAUDE_MODEL, effort }, effective: null, status: 'dispatched', dispatched: true, inferenceMs: null, usage: null,
        reason: null, publication: 'none', at: started };
      record(profile, receipt);
      let limit = null;
      writing.add(campaign);
      try {
        await program.prepare([...inUse(), ...(kept ? [kept.session] : [])]);
        const { result, fetched } = await program.run({ prompt, pictures: request.pictures, instructions: request.instructions ?? saved.instructions, effort, session, from: kept?.session, signal, onText,
          onLimit: info => { limit = info; } });
        signal?.throwIfAborted();
        receipt.plan = planOf(profile, limit);
        if (result.is_error || typeof result.result !== 'string' || !result.result.trim())
          throw Object.assign(Error(String(result.result || result.errors?.[0] || 'Claude returned no answer.')), { code: 'claude_failed' });
        const last = result.usage?.iterations?.at(-1) ?? result.usage;
        receipt.status = 'completed';
        receipt.effective = { model: CLAUDE_MODEL, effort };
        receipt.usage = usedOf(result);
        db.set(problemKey(profile), null);
        const next = { session, rules, effort, at: now(), size: tokens(last) + (last?.output_tokens ?? 0), instructions: request.instructions ?? saved.instructions,
          state: request.reply ? saved.state : request.state, notes: request.reply ? saved.notes : request.notes,
          talk: request.reply ? saved.talk : request.talk.map(mark),
          asked: [...new Set([...(kept?.asked ?? []), ...(request.asked ?? [])])] };
        const before = open()[campaign];
        db.set(keptKey(campaign), next);
        if (!kept) db.set(firstKey(campaign), next);
        note(campaign, row => ({ profile, session, size: next.size, used: now(), read: now(),
          first: !kept ? { session, read: now() } : row?.first && { ...row.first, ...(row.first.session === kept.session ? { read: now() } : {}) } }));
        const current = inUse();
        for (const old of new Set([saved?.session, before?.session, before?.first?.session])) if (old && !current.includes(old)) program.forget(old).catch(() => {});
        onCall?.(receipt.callId);
        return { text: result.result, model: CLAUDE_MODEL, effort, transport: 'claude', callId: receipt.callId, kept: next,
          searchSources: pagesRead(fetched) };
      } catch (error) {
        if (signal?.aborted || error?.name === 'AbortError') { receipt.status = 'cancelled'; throw error; }
        receipt.status = 'failed';
        receipt.reason = String(error?.message ?? error).slice(0, 2_000);
        const full = limit?.status === 'rejected';
        if (full) rest(profile, limit);
        else note(campaign, row => row && !row.failed && kept ? { ...row, failed: true } : null);
        db.set(problemKey(profile), { at: now(), limit: full, until: full ? db.setting(restingKey(profile)) : null, reason: receipt.reason });
        console.warn('Claude did not write this page; it goes to ChatGPT. ' + receipt.reason);
        return null;
      } finally {
        writing.delete(campaign);
        receipt.inferenceMs = now() - started;
        record(profile, receipt);
      }
    },
  };
}
