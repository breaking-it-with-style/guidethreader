// Gets the next page ready in the background when somebody is almost through with this one.
import { gotAhead, markSection, moment } from './where-the-player-is.mjs';

const MINUTE = 60_000;
export function timeToWrite({ boxes = 0, ticked = 0, atEnd = false } = {}, opened, now = Date.now()) {
  if (boxes > 0 && ticked > 0 && boxes - ticked <= 1) return true;
  return atEnd === true && now - opened >= (boxes > 0 ? 10 : 2) * MINUTE;
}

export const CONTINUE_MESSAGE = 'Continue the adventure';
const settingKey = profile => 'guide.prepare-continue.' + profile;
const waitingKey = campaign => 'guide.prepared-page.' + campaign;
const offeredKey = campaign => 'guide.next-offered.' + campaign;

export const prepareContinueEnabled = (db, profile) => db.setting(settingKey(profile)) !== false;
export function setPrepareContinue(db, profile, enabled) {
  db.set(settingKey(profile), enabled === true);
  return enabled === true;
}

export function keepOffer(db, campaign, view, { continued = false } = {}) {
  if (view?.routeDocument && !continued && !view.continueReady && nextOffered(db, campaign)) view.continueReady = true;
  return view;
}
export const nextOffered = (db, campaign) => db.setting(offeredKey(campaign))?.offered === true;
export function recordSection(db, campaign, view, { continued = false } = {}) {
  if (view?.routeDocument && !view.routeDocument.revise) try { markSection(db, campaign); } catch {   }
  if (view?.routeDocument || continued) db.set(offeredKey(campaign), { offered: view?.continueReady === true, at: Date.now() });
}

export function stateFingerprint(db, campaign) {
  const last = db.get(`SELECT MAX(id) AS id FROM history WHERE campaign=?`, campaign)?.id ?? 0;
  const journal = db.setting('phase4c.journal.' + campaign)?.updated ?? 0;
  const rules = db.setting('phase4c.run-settings.' + campaign)?.updated ?? 0;
  const adventure = db.get('SELECT region,checkpoint,mode FROM campaigns WHERE id=?', campaign);
  return [last, journal, rules, adventure?.region, adventure?.checkpoint, adventure?.mode].join('|');
}

const REWRITE_EVERY = 10 * MINUTE;
export const REWRITE_EVERY_TURBO = 3 * MINUTE;
export const REWRITE_EVERY_NEAR_END = 3 * MINUTE;
export const STARTING_OVER = 'You’ve moved on since the waiting page was written, so it’s being written again from where you are now.';

export function createPreparedContinue({ db, run, busy = () => false, refresh = async () => {}, rewriteEvery = REWRITE_EVERY,
  nearEndEvery = REWRITE_EVERY_NEAR_END }) {
  const jobs = new Map();
  const pause = profile => (typeof rewriteEvery === 'function' ? rewriteEvery(profile) : null) ?? (typeof rewriteEvery === 'number' ? rewriteEvery : REWRITE_EVERY);
  const forget = campaign => { if (db.setting(waitingKey(campaign))) db.run('DELETE FROM meta WHERE key=?', waitingKey(campaign)); };
  const find = campaign => {
    if (!jobs.has(campaign)) {
      const kept = db.setting(waitingKey(campaign));
      if (kept) jobs.set(campaign, { ...kept, controller: new AbortController(), done: true, promise: Promise.resolve(kept.result) });
    }
    return jobs.get(campaign);
  };
  const cancel = campaign => {
    forget(campaign);
    const job = jobs.get(campaign);
    if (job) { job.controller.abort(); jobs.delete(campaign); }
  };
  const current = (job, profile, campaign) => job && job.profile === profile && job.fingerprint === stateFingerprint(db, campaign);
  const passed = async (job, profile, campaign) => {
    if (!job.result || !job.moment) return false;
    try { await refresh(profile, campaign); return gotAhead(db, campaign, job.moment, job.result.view?.routeDocument?.markdown); }
    catch { return false; }
  };
  const prepare = (profile, campaign) => {
    cancel(campaign);
    if (!prepareContinueEnabled(db, profile)) return false;
    const controller = new AbortController();
    const job = { profile, controller, fingerprint: stateFingerprint(db, campaign), started: Date.now(), done: false };
    job.ready = refresh(profile, campaign).catch(() => {}).then(() => { try { job.moment = moment(db, campaign); } catch { job.moment = null; } });
    job.promise = job.ready.then(() => run(profile, campaign, CONTINUE_MESSAGE, AbortSignal.any([controller.signal, AbortSignal.timeout(1_800_000)])))
      .then(result => {
        job.result = result;
        if (result && jobs.get(campaign) === job) try {
          db.set(waitingKey(campaign), { profile, fingerprint: job.fingerprint, started: job.started, moment: job.moment ?? null, result });
        } catch {   }
        return result;
      }, () => null).finally(() => { job.done = true; });
    jobs.set(campaign, job);
    return true;
  };
  return {
    prepare,
    async ensure(profile, campaign, { start = true, nearEnd = false, here = true } = {}) {
      if (!nextOffered(db, campaign)) return 'none';
      if (!prepareContinueEnabled(db, profile)) return 'off';
      const job = find(campaign);
      if (current(job, profile, campaign)) {
        if (!job.done) return 'writing';
        if (!job.result) return 'failed';
        if (!here) return 'ready';
        const wait = nearEnd ? Math.min(pause(profile), nearEndEvery) : pause(profile);
        if (Date.now() - job.started < wait || !await passed(job, profile, campaign) || busy(campaign)) return 'ready';
        if (jobs.get(campaign) === job) prepare(profile, campaign);
        return jobs.has(campaign) ? 'writing' : 'offered';
      }
      if (!start) return 'offered';
      if (busy(campaign)) return 'busy';
      prepare(profile, campaign);
      return 'writing';
    },
    async take(profile, campaign, signal, onPassed) {
      const job = find(campaign);
      if (!current(job, profile, campaign)) { cancel(campaign); return null; }
      if (job.done && await passed(job, profile, campaign)) { cancel(campaign); onPassed?.(); return null; }
      const result = await Promise.race([job.promise, new Promise((resolve, reject) => {
        if (signal) signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      })]);
      if (jobs.get(campaign) !== job || job.fingerprint !== stateFingerprint(db, campaign)) return null;
      jobs.delete(campaign);
      forget(campaign);
      return result ?? null;
    },
    cancel,
    pending: campaign => Boolean(find(campaign)),
  };
}
