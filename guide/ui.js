const get = (id) => document.getElementById(id);
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const token = document.querySelector('meta[name="guide-token"]').content;
const model = get('model');
const preferred = 'gpt-6.2-sol';
let view;
let pending = false;

async function post(route, data = {}) {
  const response = await fetch(route, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Guide-Token': token }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || 'The localhost request failed.');
  return result;
}
const api = (op, data) => post('/api/guide/' + op, data);
const notify = (message, error = false) => {
  get('notice').textContent = message;
  get('notice').classList.toggle('error', error);
};
const storageKey = 'game-guide-creator.campaign';

function subjects() {
  const inventory = get('kind').value === 'inventory';
  const values = inventory ? view?.inventory : view?.flags;
  const previous = get('subject').value;
  get('subject').replaceChildren(...(values ?? []).map((name) => new Option(name.replaceAll('_', ' '), name)));
  if (values?.includes(previous)) get('subject').value = previous;
  get('quantity').hidden = !inventory;
  get('flag').hidden = inventory;
}

function controls() {
  get('campaign').disabled = pending;
  for (const button of modeButtons) {
    button.disabled = pending || !view;
    button.setAttribute('aria-pressed', String(button.dataset.mode === view?.campaign.mode));
  }
  get('pause').disabled = pending || !view;
  get('pause').textContent = view?.campaign.paused ? 'Resume campaign' : 'Pause campaign';
  const complete = view?.campaign.mode === 'complete';
  const audit = view?.campaign.mode === 'audit';
  get('assistance').hidden = !view || complete;
  get('assistance-title').textContent = audit ? 'Verify the progress audit' : 'Plan next actions';
  get('run').textContent = audit ? 'Run AI audit' : 'Plan next actions';
  get('run').disabled = pending || !view || view.campaign.paused || !model.value;
  for (const id of ['model', 'models', 'note', 'kind', 'subject', 'quantity', 'flag', 'observation-note', 'save']) get(id).disabled = pending || !view;
  get('guide-content').toggleAttribute('data-pending', pending);
  for (const check of get('guide-content').querySelectorAll('input, button')) check.disabled = pending || check.hasAttribute('data-unavailable');
}

function show(next) {
  view = next;
  get('campaign').value = view.campaign.id;
  localStorage.setItem(storageKey, view.campaign.id);
  const open = new Set([...get('guide-content').querySelectorAll('details[open][data-audit]')].map((item) => item.dataset.audit));
  get('guide-content').innerHTML = view.html;
  for (const item of get('guide-content').querySelectorAll('details[data-audit]')) item.open = open.has(item.dataset.audit);
  for (const field of get('guide-content').querySelectorAll('input[disabled]')) field.setAttribute('data-unavailable', '');
  const history = view.history.map(({ kind, body }) => {
    const row = document.createElement('li');
    row.textContent = kind + ' · ' + body;
    return row;
  });
  if (!history.length) {
    const empty = document.createElement('li');
    empty.textContent = 'No observations recorded for this player.';
    history.push(empty);
  }
  get('history').replaceChildren(...history);
  subjects();
}

async function act(fn) {
  if (pending) return;
  pending = true;
  controls();
  notify('');
  try {
    await fn();
  } catch (error) {
    notify(error.message, true);
    if (view) {
      try { show(await api('view', { campaign: view.campaign.id })); } catch {   }
    }
  } finally {
    pending = false;
    controls();
  }
}

get('campaign').addEventListener('change', () => act(async () => {
  show(await api('view', { campaign: get('campaign').value }));
  get('note').value = '';
}));
for (const button of modeButtons) button.addEventListener('click', () => act(async () => {
  show(await api('mode', { campaign: view.campaign.id, mode: button.dataset.mode, paused: view.campaign.paused }));
}));
get('pause').addEventListener('click', () => act(async () => {
  show(await api('mode', { campaign: view.campaign.id, mode: view.campaign.mode, paused: !view.campaign.paused }));
}));
get('guide-content').addEventListener('change', (event) => {
  const { criterion, id } = event.target.dataset;
  if (!criterion) return;
  act(async () => {
    show(await api('evidence', { campaign: view.campaign.id, kind: 'objective', key: id, stage: criterion,
      value: event.target.checked ? true : null, note: get('observation-note').value }));
    get('observation-note').value = '';
    notify('Player evidence saved.');
  });
});
get('guide-content').addEventListener('click', (event) => {
  const button = event.target.closest('[data-not-done]');
  if (!button) return;
  act(async () => {
    show(await api('evidence', { campaign: view.campaign.id, kind: 'objective', key: button.dataset.id,
      stage: button.dataset.notDone, value: false, note: get('observation-note').value }));
    get('observation-note').value = '';
    notify('Incomplete status recorded from your observation.');
  });
});
get('kind').addEventListener('change', subjects);
get('model').addEventListener('change', controls);
get('save').addEventListener('click', () => act(async () => {
  const kind = get('kind').value;
  const field = kind === 'inventory' ? get('quantity') : get('flag');
  if (kind === 'inventory' && !field.validity.valid) throw new Error('Enter a whole non-negative quantity or leave it empty.');
  const value = field.value === '' ? null : kind === 'inventory' ? field.valueAsNumber : field.value === 'true';
  show(await api('evidence', { campaign: view.campaign.id, kind, key: get('subject').value, value, note: get('observation-note').value }));
  get('observation-note').value = '';
  field.value = '';
  notify('Player evidence saved.');
}));
get('models').addEventListener('click', () => act(async () => {
  const { models } = await post('/api/models');
  const previous = model.value;
  model.replaceChildren(new Option('Choose a model', ''), ...models.map(({ displayName, slug }) => new Option(displayName + ' (' + slug + ')', slug)));
  if (models.some(({ slug }) => slug === previous)) model.value = previous;
  else if (models.some(({ slug }) => slug === preferred)) model.value = preferred;
  if (!model.value) notify('Choose a model from your account catalog.');
}));
get('run').addEventListener('click', () => act(async () => {
  notify('Checking the current evidence and generating guidance…');
  const task = view.campaign.mode === 'audit' ? 'audit' : 'plan';
  const result = await api('run', { task, campaign: view.campaign.id, note: get('note').value,
    model: model.value, effort: 'high' });
  show(await api('view', { campaign: view.campaign.id }));
  if (result.guideRevision) {
    get('note').value = '';
    notify(result.outcome === 'PARTIAL' ? 'Validated actions are shown with the remaining blockers.' :
      task === 'audit' ? 'The reported audit matches the recorded campaign evidence.' : 'The validated plan is ready.');
  } else {
    const apiError = result.attempts.at(-1)?.error?.message;
    notify(apiError || (result.outcome === 'MODEL_MISMATCH' ? 'The runtime returned a different model or effort.' :
      'The review could not validate new guidance. Check the recorded progress or evidence.'), true);
  }
}));

await act(async () => {
  const campaigns = await api('campaigns');
  get('campaign').replaceChildren(...campaigns.map(({ id, player, game }) => new Option(player + ' · ' + game, id)));
  const last = localStorage.getItem(storageKey);
  const id = campaigns.some((item) => item.id === last) ? last : campaigns[0]?.id;
  if (!id) throw new Error('The local fixture campaigns are missing.');
  show(await api('view', { campaign: id }));
});
