import { actionFrom, auditRows, record, R, PASS, FAIL } from './rules.mjs';

const escape = (value) => String(value).replace(/[&<>"']/g, (symbol) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[symbol]);
const words = (value) => value.toLowerCase().replaceAll('_', ' ');
const valueText = (value) => value === null || value === undefined ? 'Unknown' : String(value);
const stageState = (stage) => stage.status === 'NOT APPLICABLE' ? 'Not applicable' : stage.value === true ? 'Confirmed'
  : stage.value === false ? 'Not done' : 'Unknown';
const availabilityText = (value) => ({
  ACHIEVABLE: 'Available now', UNLOCKED: 'Unlocked', LOCKED: 'Locked',
  COMPLETE: 'Complete', INCOMPLETE: 'Incomplete', DEFERRED: 'Deferred', UNAFFORDABLE: 'Insufficient resources',
  UNKNOWN: 'Unknown', 'NOT APPLICABLE': 'Not applicable',
})[value] ?? 'Unknown';
const conditionText = ({ key, kind, stage, value }) => (kind === 'flag' ? words(key) : key + ' · ' + words(stage)) +
  (value ? '' : ' is off');
const amountText = ({ item, amount }) => amount + ' ' + item;
const rewardText = (reward) => amountText(reward) + (reward.when ? ' · ' + reward.when : ' · Guaranteed when this action succeeds');

export function makeView(snapshot, state, mode, plan = null) {
  const actions = mode === 'complete' ? [...state.objectives.values()].filter(({ issue }) => !issue).map(actionFrom)
    : mode === 'interactive' ? plan?.approved ?? [] : [];
  const blockers = plan?.blockers ?? [];
  return {
    chapter: snapshot.campaign.chapter, game: snapshot.campaign.game, edition: snapshot.campaign.edition, mode,
    player: snapshot.campaign.player, paused: snapshot.campaign.paused,
    actions: actions.map((action) => {
      const item = state.objectives.get(action.id);
      return {
        ...action, title: item.entry.spec.title, priority: item.entry.spec.priority, availability: item.availability,
        progress: item.progress, stages: item.stages,
      };
    }),
    audit: mode === 'audit' ? auditRows(state, [...state.objectives.keys()]) : [],
    inventory: [...state.inventory].map(([item, observation]) => ({
      item, actual: observation.status === PASS ? observation.value : null,
      projected: plan?.projected?.[item] ?? null,
    })),
    showsProjection: Boolean(plan?.projected),
    blockers,
  };
}

function stageControls(id, stages) {
  if (!stages.length) return '<p>Completion evidence is unavailable.</p>';
  return '<ul class="checks">' + stages.map((stage) => '<li><label><input type="checkbox" data-criterion="' +
    escape(stage.stage) + '" data-id="' + escape(id) + '"' + (stage.value === true && stage.status === PASS ? ' checked' : '') +
    (stage.status === 'NOT APPLICABLE' ? ' disabled' : '') + '> <span>' + escape(stage.goal) +
    ' <small>' + escape(stageState(stage)) + '</small></span></label>' +
    (stage.status === 'NOT APPLICABLE' ? '' : '<button type="button" data-id="' + escape(id) + '" data-not-done="' +
      escape(stage.stage) + '">Not done</button>') + '</li>').join('') + '</ul>';
}

function chapter(view) {
  return '<header class="chapter"><p class="quiet">' + escape(view.edition) + '</p><h2>' + escape(view.chapter) +
    '</h2><p>' + escape(view.game) + ' · ' + escape(view.player) + (view.paused ? ' · Paused' : '') + '</p></header>';
}

function inventory(view) {
  return '<section class="resource"><h3>Resources</h3><table><thead><tr><th>Resource</th><th>Recorded</th>' +
    (view.showsProjection ? '<th>Projection if actions succeed</th>' : '') + '</tr></thead><tbody>' + view.inventory.map(
    ({ item, actual, projected }) => '<tr><th scope="row">' + escape(item) + '</th><td>' + valueText(actual) + '</td>' +
    (view.showsProjection ? '<td>' + valueText(projected) + '</td>' : '') + '</tr>'
    ).join('') + '</tbody></table></section>';
}

const visible = (name, content) => '<div data-field="' + name + '">' + content + '</div>';
function actionCard(action) {
  const { id, title, access, steps, stages, priority, unlock, costs, rewards, prerequisites, visual, evidence, progress, availability } = action;
  return '<article data-objective="' + escape(id) + '"><h3>' + escape(title) + '</h3><p class="status">' +
    escape(priority === 'mandatory' ? 'Mandatory objective' : 'Recommended milestone') + ' · ' + escape(availabilityText(availability)) +
    ' · Progress ' + escape(availabilityText(progress).toLowerCase()) + '</p>' +
    visible('location', '<strong>Location</strong> ' + escape(access?.location || 'Unverified')) +
    visible('route', '<strong>Access</strong> ' + escape(access?.route || 'Unverified')) +
    visible('menu', '<strong>Menu</strong> ' + escape(access?.menu || (action.costs.length ? 'Unverified or unavailable' : 'No menu recorded'))) +
    visible('unlock', '<strong>Unlock</strong> ' + escape(availabilityText(unlock)) +
      (prerequisites.length ? ' · ' + escape(prerequisites.map(conditionText).join(', ')) : ' · No prerequisites')) +
    visible('steps', '<ol>' + steps.map((step) => '<li>' + escape(step) + '</li>').join('') + '</ol>') +
    visible('goals', '<h4>Confirm what you observed</h4>' + stageControls(id, stages)) +
    visible('cost', '<strong>Cost</strong> ' + (costs.length ? escape(costs.map(amountText).join(', ')) : 'None') +
      (availability === 'UNKNOWN' && costs.length ? ' · Check the audit for unresolved evidence' : '')) +
    visible('reward', '<strong>Reward</strong> ' + (rewards.length ? escape(rewards.map(rewardText).join(' / ')) : 'None')) +
    (visual ? visible('visual', '<figure><figcaption>' + escape(visual.kind === 'schematic' ? 'Approximate text schematic' : 'Evidence-linked image placeholder') +
      '</figcaption><pre>' + escape(visual.text) + '</pre><small>Reference ' + escape(evidence.join(', ')) + '</small></figure>') : '') +
    visible('reference', '<small>Fact record ' + escape(evidence.join(', ')) + '</small>') + '</article>';
}

function progressAudit(view) {
  return '<section><h3>Progress audit</h3><p>Open an objective to review the evidence and record what happened.</p>' +
    view.audit.map((row) => '<details data-audit="' + escape(row.id) + '"><summary>' + escape(row.title) + ' · ' +
      escape(availabilityText(row.progress)) + ' · ' + escape(availabilityText(row.availability)) + '</summary>' +
      '<p>' + escape(row.priority === 'mandatory' ? 'Mandatory objective' : 'Recommended milestone') +
      ' · ' + escape(availabilityText(row.unlock)) + '</p>' +
      (row.issues.length ? '<ul>' + row.issues.map((issue) => '<li>' + escape(issue) + '</li>').join('') + '</ul>' : '') +
      stageControls(row.id, row.stages) + '</details>').join('') + '</section>';
}

export function renderGuide(view) {
  const blockers = view.blockers.length ? '<section class="blockers"><h3>Outstanding checks</h3><ul>' +
    view.blockers.map(({ target, reason }) => '<li>' + escape(target) + ' · ' + escape(reason) + '</li>').join('') +
    '</ul></section>' : '';
  const body = view.mode === 'audit' ? progressAudit(view)
    : view.actions.length ? '<ol class="actions-guide">' + view.actions.map((action) => '<li>' + actionCard(action) + '</li>').join('') + '</ol>'
      : '<p>Generate a plan to see the next validated actions.</p>';
  return chapter(view) + blockers + inventory(view) + body;
}

export function verifyRendered(view, html) {
  const checks = [];
  for (const action of view.actions) {
    const start = html.indexOf('<article data-objective="' + escape(action.id) + '">');
    const end = html.indexOf('</article>', start);
    const fragment = start >= 0 && end > start ? html.slice(start, end) : '';
    const fields = {
      location: [action.access?.location || 'Unverified'], route: [action.access?.route || 'Unverified'],
      menu: action.access?.menu ? [action.access.menu] : [],
      unlock: [availabilityText(action.unlock), ...action.prerequisites.map(conditionText)], steps: action.steps,
      goals: action.stages.map((stage) => stage.goal), cost: action.costs.map(amountText), reward: action.rewards.map(rewardText),
      reference: action.evidence, ...(action.visual ? { visual: [action.visual.text, ...action.evidence] } : {}),
    };
    const lost = Object.entries(fields).filter(([field, values]) => {
      const marker = '<div data-field="' + field + '">';
      const from = fragment.indexOf(marker);
      const section = from < 0 ? '' : fragment.slice(from, fragment.indexOf('</div>', from));
      return !section || values.some((value) => !section.includes(escape(value)));
    }).map(([field]) => field);
    if (lost.length) checks.push(record(R.render, action.id, FAIL, 'Missing approved rendered fields · ' + lost.join(', ')));
  }
  for (const row of view.audit) {
    const marker = '<details data-audit="' + escape(row.id) + '">';
    const start = html.indexOf(marker);
    const region = start >= 0 ? html.slice(start, html.indexOf('</details>', start)) : '';
    if (!region || row.stages.some(({ goal }) => !region.includes(escape(goal))) ||
      !region.includes(escape(availabilityText(row.progress))) || !region.includes(escape(availabilityText(row.availability)))) {
      checks.push(record(R.render, row.id, FAIL, 'Audit lost a current state or completion criterion.'));
    }
  }
  if (!html.includes(escape(view.chapter)) || !html.includes('<th>Recorded</th>') ||
    view.inventory.some(({ item, actual }) => !html.includes('<th scope="row">' + escape(item) + '</th><td>' + valueText(actual) + '</td>')) ||
    (view.showsProjection && !html.includes('<th>Projection if actions succeed</th>'))) {
    checks.push(record(R.render, 'view', FAIL, 'Chapter or resource table is incomplete.'));
  }
  if (!checks.length) checks.push(record(R.render, 'view', PASS, 'Required chapter, action, state and resource fields reached the renderer.'));
  return checks;
}
