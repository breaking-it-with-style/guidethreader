import { GuideError } from './store.mjs';
import { contextFor, VARIANTS } from './context.mjs';
import { buildState, validatePlan, validateAudit, validateDiscovery, record, R, PASS, FAIL, UNKNOWN, isBlocking } from './rules.mjs';
import { makeView, renderGuide, verifyRendered } from './render.mjs';

export const MAX_REPAIRS = 1;

function reviewedView(snapshot, state, mode, plan) {
  const view = makeView(snapshot, state, mode, plan);
  const html = renderGuide(view);
  const checks = verifyRendered(view, html);
  return { view, html, checks };
}

function planBlockers(result, state) {
  const blockers = result.checks.filter(isBlocking);
  for (const [id, item] of state.objectives) {
    if (item.entry.spec?.priority !== 'mandatory' || !['LOCKED', 'DEFERRED', 'UNKNOWN', 'UNAFFORDABLE'].includes(item.availability)) continue;
    const { type, access } = item.entry.spec;
    const missingAccess = !access?.location || !access?.route || (type === 'recipe' && !access.menu);
    const reason = item.deferral && item.earliest.status !== PASS ? item.deferral.reason
      : item.conditions?.filter((entry) => entry.status !== PASS).map((entry) => entry.text).join(' ') ||
        (missingAccess ? 'A verified location, access route or recipe label is missing.' : '') ||
        (item.funds?.status !== PASS ? item.funds?.reason : '') || 'Required evidence is unresolved.';
    blockers.push(record(R.reconcile, id, item.availability === UNKNOWN ? UNKNOWN : FAIL, reason));
  }
  const unique = new Map();
  for (const item of blockers) {
    const target = state.objectives.get(item.target)?.entry.spec?.title ?? item.target;
    unique.set(target + item.reason, { target, reason: item.reason });
  }
  return [...unique.values()];
}

function score(result, state) {
  return result.approved.reduce((value, action) => value + (state.objectives.get(action.id).entry.spec.priority === 'mandatory' ? 1_000 : 1), 0);
}

export class GuideEngine {
  constructor(store, infer) {
    this.store = store;
    this.infer = infer;
  }

  view(id) {
    const snapshot = this.store.snapshot(id);
    const state = buildState(snapshot);
    const saved = snapshot.campaign.mode === 'interactive' && this.store.currentGuide(snapshot.campaign);
    let plan;
    if (saved) {
      const checked = validatePlan({ actions: saved.view.actions }, state, [...state.objectives.keys()]);
      plan = { ...checked, blockers: [...saved.view.blockers, ...planBlockers(checked, state).filter((item) =>
        !saved.view.blockers.some((old) => old.target === item.target && old.reason === item.reason))] };
    }
    const { html, checks } = reviewedView(snapshot, state, snapshot.campaign.mode, plan);
    if (checks.some(isBlocking)) throw new GuideError(500, 'render_blocked', 'A required guide field did not reach the player view.');
    return {
      campaign: { id, player: snapshot.campaign.player, mode: snapshot.campaign.mode, paused: snapshot.campaign.paused,
        revision: snapshot.campaign.revision },
      html, planRevision: saved ? saved.revision : null, history: snapshot.history.slice(-6).map(({ kind, body }) => ({ kind, body })),
      inventory: snapshot.campaign.items, flags: snapshot.campaign.flags,
    };
  }

  async run(body, configuration = {}) {
    const { task, campaign, variant = 'short-first', model = 'gpt-6.2-sol', repair = true, note = '' } = body;
    const effort = body.effort ?? 'high';
    if (!['plan', 'audit', 'discovery'].includes(task) || !VARIANTS.includes(variant) || typeof repair !== 'boolean' ||
      typeof model !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,199}$/.test(model) || effort !== 'high') {
      throw new GuideError(400, 'invalid_task', 'Choose a substantive task, a listed model, and explicit High effort.');
    }
    const initial = this.store.campaign(campaign);
    if (initial.paused) throw new GuideError(409, 'campaign_paused', 'Resume this campaign before sending a request.');
    if (typeof note !== 'string' || note.length > 500) throw new GuideError(400, 'invalid_note', 'Keep the planning note under 500 characters.');
    if (note.trim()) this.store.recordConversation(campaign, 'planning note', note.trim());
    const snapshot = this.store.snapshot(campaign);
    const cards = task === 'discovery' ? this.store.holdout(campaign) : [];
    const ctx = contextFor(snapshot, task, variant, { ...configuration, cards });
    const id = this.store.beginTrial(snapshot.campaign, task, variant, ctx.manifest);
    if (ctx.checks.some(isBlocking)) {
      this.store.finish(id, 'CONTEXT_BLOCKED', null, [...ctx.checks, ...ctx.evidenceIssues]);
      return this.summary(id);
    }

    let feedback = [];
    let best = null;
    let lastNumber = 0;
    const attempts = task === 'plan' && repair ? 1 + MAX_REPAIRS : 1;
    for (let number = 1; number <= attempts; number++) {
      const payload = ctx.attempt(feedback);
      if (!payload) {
        this.store.finish(id, best ? 'PARTIAL' : 'CONTEXT_BLOCKED', this.planPublication(snapshot, ctx, best),
          [record(R.coverage, 'repair context', FAIL, 'Targeted repair feedback does not fit alongside the mandatory context.')], lastNumber);
        return this.summary(id);
      }
      lastNumber = number;
      const trace = await this.infer({ model, effort, payload, trialId: id });
      const checks = number === 1 ? [...ctx.checks, ...ctx.evidenceIssues] : [];
      if (trace.error) {
        checks.push(record(R.effort, 'inference', UNKNOWN, trace.error.code + ' · ' + trace.error.message));
        this.store.recordAttempt(id, number, { ...trace, estimatedInputTokens: payload.estimatedInputTokens }, checks);
        this.store.finish(id, trace.error.status === 429 ? 'QUOTA_STOP' : 'INFERENCE_ERROR', null);
        return this.summary(id);
      }
      const effortMatches = trace.returnedModel === model && trace.effectiveEffort === effort;
      checks.push(record(R.effort, 'inference', effortMatches ? PASS : FAIL,
        effortMatches ? 'Returned the requested model and explicit effort.'
          : 'Requested ' + model + '/' + effort + ', returned ' + (trace.returnedModel ?? 'unknown') + '/' + (trace.effectiveEffort ?? 'unknown') + '.'));
      if (!effortMatches) {
        this.store.recordAttempt(id, number, { ...trace, estimatedInputTokens: payload.estimatedInputTokens }, checks);
        this.store.finish(id, 'MODEL_MISMATCH', null);
        return this.summary(id);
      }
      let candidate;
      try {
        candidate = JSON.parse(trace.output);
      } catch {
        checks.push(record(R.identity, task, FAIL, 'The model response did not parse as JSON.'));
      }
      if (task === 'audit') {
        checks.push(...validateAudit(candidate, ctx.state, ctx.scopeIds));
        const output = reviewedView(snapshot, ctx.state, 'audit');
        checks.push(...output.checks);
        this.store.recordAttempt(id, number, { ...trace, estimatedInputTokens: payload.estimatedInputTokens }, checks);
        this.store.finish(id, checks.some(isBlocking) ? 'REVIEW_FAILED' : 'PASS', checks.some(isBlocking) ? null : output);
        return this.summary(id);
      }
      if (task === 'discovery') {
        const review = validateDiscovery(candidate, cards, ctx.scopeIds);
        checks.push(...review.checks);
        this.store.recordAttempt(id, number, { ...trace, estimatedInputTokens: payload.estimatedInputTokens, review: review.findings }, checks);
        const outcome = checks.some(isBlocking) ? 'REVIEW_FAILED' : cards.length ? 'PASS' : 'NOT_APPLICABLE';
        this.store.finish(id, outcome, null);
        return this.summary(id);
      }

      const result = validatePlan(candidate, ctx.state, ctx.scopeIds);
      checks.push(...result.checks);
      if (result.approved.length && (!best || score(result, ctx.state) >= score(best, ctx.state))) best = result;
      if (!result.checks.some(isBlocking) && candidate) {
        const output = reviewedView(snapshot, ctx.state, 'interactive', { ...result, blockers: planBlockers(result, ctx.state) });
        checks.push(...output.checks);
        this.store.recordAttempt(id, number, { ...trace, estimatedInputTokens: payload.estimatedInputTokens }, checks);
        this.store.finish(id, output.checks.some(isBlocking) ? 'RENDER_BLOCKED' : 'PASS', output.checks.some(isBlocking) ? null : output);
        return this.summary(id);
      }
      this.store.recordAttempt(id, number, { ...trace, estimatedInputTokens: payload.estimatedInputTokens }, checks);
      feedback = checks.filter(isBlocking).map(({ id: rule, target, reason }) => ({ rule, target, reason }));
    }

    const output = this.planPublication(snapshot, ctx, best);
    const exhausted = record(R.reconcile, 'plan', FAIL, 'Stopped after ' + lastNumber + ' attempt(s). Only independently validated actions can be published.');
    this.store.finish(id, output ? 'PARTIAL' : 'VALIDATION_FAILED', output, [exhausted, ...(output?.checks ?? [])], lastNumber);
    return this.summary(id);
  }

  planPublication(snapshot, ctx, best) {
    if (!best) return null;
    const output = reviewedView(snapshot, ctx.state, 'interactive', { ...best, blockers: planBlockers(best, ctx.state) });
    return output.checks.some(isBlocking) ? null : output;
  }

  summary(id) {
    const trial = this.store.trial(id);
    return {
      id, outcome: trial.outcome, guideRevision: trial.publication?.id ?? null,
      attempts: trial.attempts.map(({ attempt, requestedModel, requestedEffort, returnedModel, effectiveEffort, latencyMs, usage, error }) =>
        ({ attempt, requestedModel, requestedEffort, returnedModel, effectiveEffort, latencyMs, totalTokens: usage?.total_tokens ?? null, error })),
      findings: trial.attempts.at(-1)?.review ?? [],
    };
  }

  async dispatch(route, body) {
    if (route === 'campaigns') return this.store.listCampaigns();
    if (route === 'view') return this.view(body.campaign);
    if (route === 'mode') {
      this.store.setMode(body.campaign, body.mode, body.paused);
      return this.view(body.campaign);
    }
    if (route === 'evidence') {
      this.store.recordEvidence(body);
      return this.view(body.campaign);
    }
    if (route === 'run') return this.run(body);
    if (route === 'trial') {
      const trial = typeof body.id === 'string' ? this.store.trial(body.id) : null;
      if (!trial) throw new GuideError(404, 'trial_unknown', 'This local trial is unavailable.');
      return trial;
    }
    throw new GuideError(404, 'route_unavailable', 'Guide endpoint unavailable.');
  }
}
