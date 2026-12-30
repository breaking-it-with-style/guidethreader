import { isDeepStrictEqual } from 'node:util';

export const R = Object.freeze({
  coverage: 'GGC-001', identity: 'GGC-002', evidence: 'GGC-003', access: 'GGC-004',
  goals: 'GGC-005', deps: 'GGC-006', resources: 'GGC-007', menu: 'GGC-008',
  rewards: 'GGC-009', visual: 'GGC-010', deferral: 'GGC-011', reconcile: 'GGC-012',
  review: 'GGC-013', render: 'GGC-014', discovery: 'GGC-015', effort: 'GGC-016',
});
export const PASS = 'PASS';
export const FAIL = 'FAIL';
export const UNKNOWN = 'UNKNOWN';
export const NA = 'NOT APPLICABLE';

const substantive = ({ task }) => ['plan', 'audit', 'discovery'].includes(task);
const play = ({ task }) => ['complete', 'plan', 'audit'].includes(task);
const matchesSpec = (test) => ({ task, entries }) => play({ task }) && entries.some((entry) => entry.spec && test(entry.spec));
const registry = [
  ['coverage', 'coverage', 'Require every applicable rule, dependency and versioned source in the bounded request.', () => true],
  ['identity', 'identity', 'Use a stable objective once. Only player evidence changes progress.', play],
  ['evidence', 'provenance', 'Use current evidence scoped to the correct edition, subject and version. Do not resolve conflicting observations by assertion.', () => true],
  ['access', 'access', 'For actionable guidance, use the supported location and access route.', play],
  ['goals', 'criteria', 'Preserve real completion goals and distinguish registration, acquisition, ownership and reward claim.', play],
  ['deps', 'dependencies', 'Resolve unlocks and prerequisites from player evidence independently of completion.', play],
  ['resources', 'inventory', 'Apply costs and verified discounts sequentially. Only unconditional rewards can enter the projection.', matchesSpec((s) => s.costs.length || s.rewards.length)],
  ['menu', 'visibleLabel', 'Use the verified player-visible menu path. An unknown display label blocks the action.', matchesSpec((s) => s.type === 'recipe' || Boolean(s.access?.menu))],
  ['rewards', 'conditionalRewards', 'Retain conditions on possible rewards and keep current inventory separate from projected inventory.', matchesSpec((s) => s.rewards.length)],
  ['visual', 'visualProvenance', 'Show an approved schematic or a labeled evidence placeholder when present.', matchesSpec((s) => Boolean(s.visual))],
  ['deferral', 'deferral', 'Respect a deferral until its recorded earliest opportunity becomes available.', play],
  ['reconcile', 'manifestReconciliation', 'Identify known achievable mandatory objectives omitted from the plan. Recommended milestones are optional.', play],
  ['review', 'sourceComparison', 'Separately compare candidate claims to versioned source records before presentation.', play],
  ['render', 'renderCoverage', 'Keep essential approved fields visible in the player view and encode all data as text.', play],
  ['discovery', 'heldOutReview', 'Compare the known IDs with separate evidence cards. Report supported candidates for review without publishing them.', ({ task }) => task === 'discovery'],
  ['effort', 'effectiveModel', 'Require the exact requested model and explicit reasoning effort for substantive inference.', substantive],
];
export const RULE_LIST = Object.freeze(registry.map(([name, validator, description, applies]) => Object.freeze({
  id: R[name], version: 1, validator, description, applies,
})));
const byId = new Map(RULE_LIST.map((rule) => [rule.id, rule]));

export function record(id, target, status, reason) {
  return { id, version: byId.get(id).version, target, status, reason };
}
const verdict = (id, target, pass, yes, no) => record(id, target, pass ? PASS : FAIL, pass ? yes : no);
const asIndex = (entries) => new Map(entries.map((entry) => [entry.id, entry]));
export const factId = (row) => 'K:' + row.id + '@' + row.version;
export const evidenceId = (row) => 'E:' + row.id + '@' + row.version;
const same = (left, right) => isDeepStrictEqual(left, right);
const keyFor = (kind, key, stage = '') => JSON.stringify([kind,key,stage]);

export function knowledgeIssue(entry, snapshot) {
  if (!entry?.spec || !entry.source || entry.version < 1) return 'Current knowledge or readable source is missing.';
  if (entry.sourceVersion !== snapshot.campaign.version) return 'Source edition is stale or mismapped.';
  if (entry.spec.id !== entry.id) return 'Knowledge identity is mismapped.';
  return '';
}

export function evidenceIndex(snapshot, now = Date.now()) {
  const byRef = new Map(snapshot.evidence.map((row) => [evidenceId(row), row]));
  const rows = new Map();
  for (const row of snapshot.evidence) {
    const key = keyFor(row.kind, row.key, row.stage);
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(row);
  }
  function issue(row, ancestors = new Set()) {
    if (ancestors.has(evidenceId(row))) return 'Circular derived evidence.';
    if (row.identity !== row.key || row.editionVersion !== snapshot.campaign.version || !row.source) return 'Evidence has stale edition, wrong identity or missing provenance.';
    if (row.expiresAt && (!Number.isFinite(Date.parse(row.expiresAt)) || Date.parse(row.expiresAt) <= now)) return 'Evidence has expired.';
    if (row.classification === 'DIRECT' && !row.source.startsWith('fixture-tracker/')) return 'Unregistered direct-evidence source.';
    if (row.classification === 'DERIVED') {
      const lineage = new Set([...ancestors, evidenceId(row)]);
      if (!row.basis.length || row.basis.some((ref) => {
        const basis = byRef.get(ref);
        return !basis || issue(basis, lineage) || basis.value === null ||
          ['UNRESOLVED', 'NOT APPLICABLE'].includes(basis.classification) ||
          rows.get(keyFor(basis.kind, basis.key, basis.stage)).some((other) =>
            other !== basis && other.classification !== 'DERIVED' &&
            !['UNRESOLVED', 'NOT APPLICABLE'].includes(other.classification) && !issue(other, lineage) && !same(other.value, basis.value));
      })) return 'Derived evidence has an absent, stale, conflicting or circular basis.';
    }
    return '';
  }
  function read(kind, key, stage = '') {
    const candidates = rows.get(keyFor(kind, key, stage)) ?? [];
    const problems = candidates.map((row) => {
      const reason = issue(row);
      return reason ? evidenceId(row) + ' · ' + reason : '';
    }).filter(Boolean);
    const accepted = candidates.filter((row) => !issue(row) && (row.classification === 'NOT APPLICABLE' ||
      (row.classification !== 'UNRESOLVED' && row.value !== null)));
    const refs = candidates.map(evidenceId);
    if (!accepted.length) return { status: UNKNOWN, value: null, refs, problems: problems.length ? problems : ['No current observation.'] };
    if (!accepted.every((row) => same(row.value, accepted[0].value) && (row.classification === 'NOT APPLICABLE') === (accepted[0].classification === 'NOT APPLICABLE'))) {
      return { status: UNKNOWN, value: null, refs, problems: [...problems, 'Current observations conflict.'] };
    }
    return { status: accepted[0].classification === 'NOT APPLICABLE' ? NA : PASS, value: accepted[0].value, refs, problems };
  }
  return { read };
}

export function requiredRules(scope) {
  return RULE_LIST.filter((rule) => rule.applies(scope));
}

export function requireCheck(manifest, required, objectiveIds, refs) {
  const missing = required.filter((rule) => !manifest.rules.some((item) =>
    item.id === rule.id && item.version === rule.version && item.validator === rule.validator) ||
    !manifest.requiredValidators.includes(rule.validator));
  const idsAbsent = objectiveIds.filter((id) => !manifest.objectives.includes(id));
  const refsAbsent = refs.filter((id) => !manifest.evidence.some((item) => item.ref === id));
  return verdict(R.coverage, 'request', !missing.length && !idsAbsent.length && !refsAbsent.length,
    'Required rules, validators, objectives and evidence are present.',
    'Missing mandatory coverage · ' + [...missing.map(({ id }) => id), ...idsAbsent, ...refsAbsent].join(', '));
}

function dependencyResult(condition, byObjective, snapshot, evidence) {
  if (condition.kind === 'flag' && !snapshot.campaign.flags.includes(condition.key)) {
    return { status: UNKNOWN, text: 'Unknown flag ' + condition.key + '.' };
  }
  if (condition.kind === 'objective') {
    const target = byObjective.get(condition.key);
    if (knowledgeIssue(target, snapshot) || !target.spec.criteria.some(({ stage }) => stage === condition.stage)) {
      return { status: UNKNOWN, text: 'Missing dependency ' + condition.key + ' · ' + condition.stage + '.' };
    }
  }
  const state = evidence.read(condition.kind, condition.key, condition.stage);
  const name = condition.key + (condition.stage ? ' · ' + condition.stage : '');
  if (state.status !== PASS) return { status: UNKNOWN, text: name + ' is unresolved. ' + state.problems.join(' ') };
  return { status: state.value === condition.value ? PASS : FAIL, text: name + (state.value === condition.value ? ' is satisfied.' : ' is unsatisfied.') };
}

export function buildState(snapshot) {
  const evidence = evidenceIndex(snapshot);
  const byObjective = asIndex(snapshot.catalog);
  const deferrals = asIndex(snapshot.deferrals);
  const inventory = new Map(snapshot.campaign.items.map((item) => [item, evidence.read('inventory', item)]));
  const available = new Map([...inventory].map(([item, row]) => [item, row.status === PASS ? row.value : null]));
  const objectives = new Map();
  const condition = (requirement) => dependencyResult(requirement, byObjective, snapshot, evidence);
  for (const entry of snapshot.catalog) {
    const missing = knowledgeIssue(entry, snapshot);
    if (missing) {
      objectives.set(entry.id, { entry, issue: missing, progress: UNKNOWN, unlock: UNKNOWN, availability: UNKNOWN, stages: [] });
      continue;
    }
    const { spec } = entry;
    const stages = spec.criteria.map((item) => ({ ...item, ...evidence.read('objective', entry.id, item.stage) }));
    const applicable = stages.filter((stage) => stage.status !== NA);
    const progress = !stages.length || !applicable.length ? (stages.length ? NA : UNKNOWN)
      : applicable.some((stage) => stage.status === PASS && stage.value === false) ? 'INCOMPLETE'
        : applicable.every((stage) => stage.status === PASS && stage.value === true) ? 'COMPLETE' : UNKNOWN;
    const conditions = entry.requirements.map(condition);
    const unlock = conditions.some((item) => item.status === FAIL) ? 'LOCKED'
      : conditions.some((item) => item.status === UNKNOWN) ? UNKNOWN : 'UNLOCKED';
    const deferral = deferrals.get(entry.id);
    const earliest = deferral ? condition(deferral.earliest) : null;
    const costs = effectiveCosts(spec, evidence);
    const funds = canAfford(costs, available, inventory);
    const lacksAccess = !spec.access?.location || !spec.access?.route || (spec.type === 'recipe' && !spec.access.menu);
    const availability = progress === 'COMPLETE' ? 'COMPLETE' : progress === NA ? NA
      : earliest && earliest.status !== PASS ? 'DEFERRED'
        : unlock === 'LOCKED' ? 'LOCKED'
          : unlock === UNKNOWN || lacksAccess || funds.status === UNKNOWN ? UNKNOWN
            : funds.status === FAIL ? 'UNAFFORDABLE' : 'ACHIEVABLE';
    objectives.set(entry.id, { entry, stages, progress, unlock, conditions, deferral, earliest, costs, funds, availability });
  }
  return { objectives, available, inventory, evidence };
}

function effectiveCosts(spec, evidence) {
  const counts = new Map();
  const problems = [];
  for (const { item, amount } of spec.costs) counts.set(item, (counts.get(item) ?? 0) + amount);
  for (const { flag, item, amount } of spec.discounts) {
    const discount = evidence.read('flag', flag);
    if (discount.status !== PASS) problems.push('Discount flag ' + flag + ' is unresolved.');
    else if (discount.value) counts.set(item, Math.max(0, (counts.get(item) ?? 0) - amount));
  }
  return { items: [...counts].map(([item, amount]) => ({ item, amount })), problems };
}

function canAfford(costs, amounts, inventory) {
  if (costs.problems.length) return { status: UNKNOWN, reason: costs.problems.join(' ') };
  const unresolved = costs.items.filter(({ item, amount }) => amount > 0 && amounts.get(item) == null);
  if (unresolved.length) return { status: UNKNOWN, reason: unresolved.map(({ item }) => item + ' quantity is unresolved. ' +
    (inventory?.get(item)?.problems.join(' ') ?? '')).join(' ') };
  const shortage = costs.items.filter(({ item, amount }) => amount > 0 && amounts.get(item) < amount);
  if (shortage.length) return { status: FAIL, reason: shortage.map(({ item, amount }) =>
    item + ' needs ' + amount + ', only ' + amounts.get(item) + ' projected.').join(' ') };
  return { status: PASS, reason: 'All verified costs are affordable in this sequence.' };
}

export function actionFrom(item) {
  const { entry, costs, unlock } = item;
  const spec = entry.spec;
  return {
    id: entry.id, access: spec.access, steps: spec.steps, criteria: spec.criteria,
    prerequisites: entry.requirements, unlock, costs: costs.items, rewards: spec.rewards,
    evidence: [factId(entry)], visual: spec.visual,
  };
}

function reviewClaims(proposed, expected, item) {
  const id = expected.id;
  const actualFields = Object.fromEntries(Object.keys(expected).map((field) => [field, proposed[field]]));
  const differences = Object.keys(expected).filter((field) => !same(actualFields[field], expected[field]));
  if (differences.length) return record(R.review, id, FAIL, 'Independent source comparison rejected fields · ' + differences.join(', ') + '.');
  return record(R.review, id, PASS, 'Claims match ' + factId(item.entry) + ' at ' + item.entry.locator + '.');
}

function validateAction(proposed, item, amounts, state) {
  const id = proposed.id;
  if (item.issue) return [record(R.evidence, id, UNKNOWN, item.issue)];
  const { entry, conditions, unlock, costs, deferral, earliest, progress } = item;
  const expected = actionFrom(item);
  const spec = entry.spec;
  const route = proposed.access;
  const accessKnown = Boolean(spec.access?.location && spec.access?.route);
  const sourceMatches = same(proposed.evidence, expected.evidence);
  const menuRelevant = spec.type === 'recipe' || Boolean(spec.access?.menu) || Boolean(route?.menu);
  const funds = canAfford(costs, amounts, state.inventory);
  const resources = costs.items.length || spec.rewards.length;
  const goals = same(proposed.criteria, expected.criteria) && proposed.criteria?.length > 0;
  const steps = same(proposed.steps, expected.steps) && proposed.steps?.length > 0;
  const unlockStatus = unlock === UNKNOWN ? UNKNOWN : unlock === 'LOCKED' || !same(proposed.prerequisites, expected.prerequisites) ||
    proposed.unlock !== expected.unlock ? FAIL : PASS;
  return [
    record(R.evidence, id, sourceMatches ? PASS : FAIL, sourceMatches ? 'Uses the current verified source reference.' : 'Evidence is missing, stale or for another objective.'),
    record(R.access, id, !accessKnown ? UNKNOWN : route?.location === spec.access.location && route?.route === spec.access.route && steps ? PASS : FAIL,
      !accessKnown ? 'Verified location and route are unavailable.' : route?.location === spec.access.location && route?.route === spec.access.route && steps
        ? 'Location, access route and execution steps match.' : 'Location, access route or execution steps are absent or unsupported.'),
    record(R.goals, id, !spec.criteria.length ? UNKNOWN : progress === NA ? FAIL : goals && progress !== 'COMPLETE' ? PASS : FAIL,
      !spec.criteria.length ? 'True completion criteria are unavailable.' : progress === 'COMPLETE' ? 'The player already has all required evidence.'
        : progress === NA ? 'This target is not applicable.' : goals ? 'Required stages and completion checks match.' : 'Completion criteria differ from the verified record.'),
    record(R.deps, id, unlockStatus, unlockStatus === PASS ? 'Unlock and prerequisites match verified state.'
      : 'Unlock or prerequisites are missing, unsupported, unknown or unsatisfied. ' + conditions.map((value) => value.text).join(' ')),
    record(R.deferral, id, !deferral ? NA : earliest.status === PASS ? PASS : earliest.status,
      !deferral ? 'No deferral applies.' : earliest.status === PASS ? 'The earliest documented opportunity has arrived.' : deferral.reason + ' ' + earliest.text),
    record(R.menu, id, !menuRelevant ? NA : !spec.access?.menu ? (spec.type === 'recipe' ? UNKNOWN : FAIL) : route?.menu === spec.access.menu ? PASS : FAIL,
      !menuRelevant ? 'No menu path applies.' : !spec.access?.menu ? 'A player-visible label is missing or the plan invents one.'
        : route?.menu === spec.access.menu ? 'Visible menu label matches.' : 'Visible menu label is missing or unsupported.'),
    record(R.resources, id, !resources && same(proposed.costs, expected.costs) ? NA :
      !same(proposed.costs, expected.costs) ? FAIL : funds.status,
      !resources && same(proposed.costs, expected.costs) ? 'No inventory change applies.' :
        !same(proposed.costs, expected.costs) ? 'Costs differ from the verified discounted amounts.' : funds.reason),
    record(R.rewards, id, !spec.rewards.length && same(proposed.rewards, expected.rewards) ? NA :
      same(proposed.rewards, expected.rewards) ? PASS : FAIL,
      !spec.rewards.length && same(proposed.rewards, expected.rewards) ? 'No reward applies.' :
        same(proposed.rewards, expected.rewards) ? 'Reward and outcome conditions match.' : 'Reward or outcome condition is unsupported.'),
    record(R.visual, id, !spec.visual && proposed.visual === null ? NA : same(proposed.visual, spec.visual) ? PASS : FAIL,
      !spec.visual && proposed.visual === null ? 'No visual applies.' : same(proposed.visual, spec.visual)
        ? 'Uses the approved schematic or evidence placeholder.' : 'Unsupported imagery or missing approximation label.'),
    reviewClaims(proposed, expected, item),
  ];
}

function applyProjection(action, amounts) {
  for (const { item, amount } of action.costs) if (amount > 0) amounts.set(item, amounts.get(item) - amount);
  for (const { item, amount, when } of action.rewards) {
    if (!when && amounts.get(item) != null) amounts.set(item, amounts.get(item) + amount);
  }
}

export const isBlocking = ({ status }) => status === FAIL || status === UNKNOWN;

export function validatePlan(candidate, state, scopeIds) {
  const checks = [];
  const seen = new Set();
  const approved = [];
  const amounts = new Map(state.available);
  const mandatory = scopeIds.map((id) => state.objectives.get(id)).filter((item) =>
    item.availability === 'ACHIEVABLE' && item.entry.spec.priority === 'mandatory');
  if (!Array.isArray(candidate?.actions)) checks.push(record(R.identity, 'plan', FAIL, 'A typed action array is required.'));
  for (const proposed of Array.isArray(candidate?.actions) ? candidate.actions : []) {
    const id = typeof proposed?.id === 'string' ? proposed.id : '(missing ID)';
    if (!scopeIds.includes(id) || seen.has(id)) {
      checks.push(record(R.identity, id, FAIL, 'Unknown, out-of-scope or duplicate objective identity.'));
      continue;
    }
    seen.add(id);
    const item = state.objectives.get(id);
    checks.push(record(R.identity, id, PASS, 'Known objective in scope.'));
    const tested = validateAction(proposed, item, amounts, state);
    checks.push(...tested);
    if (tested.some(isBlocking)) continue;
    const action = actionFrom(item);
    const after = new Map(amounts);
    applyProjection(action, after);
    const displacement = item.entry.spec.priority === 'recommended' && mandatory.find((other) =>
      !approved.some((value) => value.id === other.entry.id) && canAfford(other.costs, amounts).status === PASS &&
      canAfford(other.costs, after).status === FAIL);
    if (displacement) {
      checks.push(record(R.resources, id, FAIL, 'Competes with mandatory objective ' + displacement.entry.id + '.'));
      continue;
    }
    approved.push(action);
    applyProjection(action, amounts);
  }
  const omitted = mandatory.filter((item) => !approved.some((action) => action.id === item.entry.id));
  for (const item of omitted) checks.push(record(R.reconcile, item.entry.id, FAIL, 'Currently achievable mandatory objective was omitted or rejected.'));
  if (!omitted.length) checks.push(record(R.reconcile, 'plan', PASS, 'All currently achievable mandatory objectives in the manifest are represented.'));
  return { approved, checks, omitted: omitted.map((item) => item.entry.id), projected: Object.fromEntries(amounts) };
}

export function validateAudit(candidate, state, scopeIds) {
  const checks = [];
  const known = new Set();
  for (const finding of Array.isArray(candidate?.findings) ? candidate.findings : []) {
    const id = typeof finding?.id === 'string' ? finding.id : '(missing ID)';
    if (!scopeIds.includes(id) || known.has(id)) {
      checks.push(record(R.identity, id, FAIL, 'Unknown, out-of-scope or duplicate audit identity.'));
      continue;
    }
    known.add(id);
    const expected = state.objectives.get(id);
    checks.push(verdict(R.review, id, finding.progress === expected.progress && finding.availability === expected.availability,
      'Audit matches recorded evidence and computed availability.', 'Audit confused progress or availability with an unsupported status.'));
  }
  for (const id of scopeIds) if (!known.has(id)) checks.push(record(R.reconcile, id, FAIL, 'Known objective missing from audit.'));
  if (!checks.some(isBlocking)) checks.push(record(R.reconcile, 'audit', PASS, 'All known objectives and states reconcile.'));
  return checks;
}

export function validateDiscovery(candidate, cards, scopeIds) {
  const findings = [];
  const checks = [];
  const seen = new Set();
  for (const result of Array.isArray(candidate?.findings) ? candidate.findings : []) {
    const card = cards.find((item) => item.id === result?.candidate_id && item.source === result.source_id && item.version === result.source_version);
    const id = typeof result?.candidate_id === 'string' ? result.candidate_id : '(missing ID)';
    if (!card || !card.relevant || scopeIds.includes(id) || seen.has(id)) {
      checks.push(record(R.discovery, id, FAIL, 'Proposed discovery is duplicate, already known, or unsupported by held-out evidence.'));
      continue;
    }
    seen.add(id);
    findings.push({ id, source: card.source, version: card.version, excerpt: card.text, disposition: 'REVIEW ONLY' });
    checks.push(record(R.discovery, id, PASS, 'Held-out card supports a distinct objective awaiting review.'));
  }
  const missing = cards.filter((card) => card.relevant && !scopeIds.includes(card.id) && !seen.has(card.id));
  for (const card of missing) checks.push(record(R.discovery, card.id, FAIL, 'An independently held-out objective was missed.'));
  if (!cards.length) checks.push(record(R.discovery, 'review', NA, 'No held-out cards for this edition.'));
  return { findings, checks };
}

export function auditRows(state, scopeIds) {
  return scopeIds.map((id) => {
    const item = state.objectives.get(id);
    const issues = [
      item.issue, ...item.stages.flatMap((stage) => stage.problems.filter((problem) => !problem.startsWith('No current observation'))),
      ...(item.conditions ?? []).filter((check) => check.status !== PASS).map((check) => check.text),
      item.deferral && item.earliest.status !== PASS ? item.deferral.reason : '',
      item.funds?.status !== PASS ? item.funds?.reason : '',
      item.entry.spec?.type === 'recipe' && !item.entry.spec.access?.menu ? 'Player-visible recipe label is unverified.' : '',
    ].filter(Boolean);
    return {
      id, title: item.entry.spec?.title ?? id, priority: item.entry.spec?.priority ?? 'unknown',
      progress: item.progress, unlock: item.unlock, availability: item.availability, stages: item.stages, issues,
    };
  });
}
