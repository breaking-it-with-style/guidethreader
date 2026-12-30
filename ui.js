const get = (id) => document.getElementById(id);
const token = document.querySelector('meta[name="guide-token"]').content;
const model = get('model');
const effort = get('effort');
const prompt = get('prompt');
const scenario = get('scenario');
const output = get('output');
let state;
let choices = [];
let pending = false;
let customPrompt = '';

async function api(route, body) {
  const headers = { 'X-Guide-Token': token };
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + route, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined });
  const result = await response.json();
  if (!response.ok) throw new Error(errorText(result.error));
  return result;
}

function errorText(error) {
  if (!error) return 'The local request failed.';
  return error.message + ' (' + error.code + (error.requestId ? ', ' + error.requestId : '') + ')';
}

function inform(message, error = false) {
  const status = get('run-note');
  status.textContent = message;
  status.classList.toggle('error', error);
}

function usageForm() {
  get('usage-fields').hidden = !state.session.sharing;
  const before = state.before?.observation;
  const after = state.after?.observation;
  const saved = get('usage-records');
  saved.hidden = !before;
  saved.textContent = before ? 'Before · ' + before + (after ? '\nAfter · ' + after : '') : '';
  get('usage-label').textContent = before ? 'After testing' : 'Before testing';
  get('confirm-row').hidden = Boolean(before);
  for (const id of ['usage-label', 'usage-note', 'save-usage']) get(id).hidden = Boolean(after);
}

function controls() {
  if (!state) return;
  const { session } = state;
  const connected = session.status === 'connected' && session.sharing;
  const name = session.identity?.email || session.identity?.name || '';
  const banner = get('connection');
  banner.textContent = connected
    ? 'Using ChatGPT plan' + (name ? ' · ' + name : '')
    : session.status === 'connected' ? 'Signed in. ChatGPT plan usage needs permission.'
      : session.status === 'reauth_required' ? 'This connection needs to be renewed.'
        : 'Connect your ChatGPT account.';
  if (pending === 'signin') banner.textContent = 'Finish signing in and granting plan access in your browser.';
  if (state.quotaStop) banner.textContent += ' · Testing stopped at a usage limit.';
  get('signin').hidden = Boolean(session.profileId);
  get('reconnect').hidden = !session.profileId;
  get('discover').hidden = !connected || Boolean(state.quotaStop);
  for (const id of ['signin', 'reconnect', 'discover', 'save-usage']) get(id).disabled = Boolean(pending || state.busy);
  model.disabled = !choices.length || Boolean(pending);
  effort.disabled = effort.options.length < 2 || Boolean(pending);
  get('send').disabled = Boolean(pending || state.busy || state.quotaStop || !connected || !state.before || !model.value);
  usageForm();
}

function renderEfforts() {
  const selected = choices.find(({ slug }) => slug === model.value);
  const known = selected?.slug === 'gpt-6.2-sol' ? ['low', 'medium', 'high', 'xhigh', 'max'] : [];
  const metadata = selected?.metadata;
  const catalog = metadata?.supported_reasoning_levels ?? metadata?.supported_reasoning_efforts;
  const reported = Array.isArray(catalog) ? catalog.map((level) => typeof level === 'string' ? level : level?.effort ?? level?.reasoning_effort) : [];
  const possible = reported.filter((level) => ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(level));
  const previous = effort.value;
  effort.replaceChildren(new Option('API default', ''),
    ...(possible.length ? possible : known).map((level) => new Option(level, level)));
  if ([...effort.options].some(({ value }) => value === previous)) effort.value = previous;
  controls();
}

async function discover() {
  const result = await api('models', {});
  const previous = model.value;
  choices = result.models;
  model.replaceChildren(new Option(choices.length ? 'Choose a model' : 'No models listed', ''),
    ...choices.map(({ slug, displayName }) => new Option(displayName + ' (' + slug + ')', slug)));
  if (choices.some(({ slug }) => slug === previous)) model.value = previous;
  else if (choices.some(({ slug }) => slug === result.preferred)) model.value = result.preferred;
  const note = get('model-note');
  note.hidden = choices.some(({ slug }) => slug === result.preferred);
  note.textContent = 'GPT-6.2 Sol is absent from this connection’s model catalog. Select another listed model explicitly to test it.';
  renderEfforts();
}

async function refresh() {
  state = await api('status');
}

async function perform(name, action) {
  pending = name;
  controls();
  inform('');
  try {
    await action();
  } catch (error) {
    inform(error.message, true);
  } finally {
    pending = false;
    try { await refresh(); } catch (error) { inform(error.message, true); }
    controls();
  }
}

function block(tag, text, parent = output) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

function renderText(text) {
  output.replaceChildren();
  try {
    JSON.parse(text);
    block('code', text, block('pre'));
    return;
  } catch {   }
  const fence = String.fromCharCode(96).repeat(3);
  let code;
  let list;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim().startsWith(fence)) {
      if (code) code = undefined;
      else code = block('code', '', block('pre'));
      list = undefined;
    } else if (code) {
      code.append(document.createTextNode(raw + '\n'));
    } else {
      const item = raw.match(/^\s*(?:(\d+)\. |[-*] )(.+)$/);
      if (item) {
        const tag = item[1] ? 'OL' : 'UL';
        if (list?.tagName !== tag) list = block(tag.toLowerCase());
        if (item[1] && !list.children.length) list.start = Number(item[1]);
        block('li', item[2], list);
      } else {
        list = undefined;
        const heading = raw.match(/^(#{1,6})\s+(.+)$/);
        if (heading) block(heading[1].length === 1 ? 'h3' : 'h4', heading[2]);
        else if (raw.trim()) block('p', raw);
      }
    }
  }
}

get('signin').addEventListener('click', () => perform('signin', async () => {
  const session = await api('sign-in', {});
  if (session.sharing) await discover();
}));
get('reconnect').addEventListener('click', () => perform('signin', async () => {
  const session = await api('sign-in', { reconsent: !state.session.sharing });
  if (session.sharing && !state.quotaStop) await discover();
}));
get('discover').addEventListener('click', () => perform('discover', discover));
get('save-usage').addEventListener('click', () => perform('usage', async () => {
  await api('usage', { stage: state.before ? 'after' : 'before', observation: get('usage-note').value, includedOnly: get('included-only').checked });
  get('usage-note').value = '';
  inform('Usage observation saved.');
}));
model.addEventListener('change', renderEfforts);
scenario.addEventListener('change', () => {
  if (!prompt.readOnly) customPrompt = prompt.value;
  prompt.readOnly = Boolean(scenario.value);
  prompt.value = state.tests[scenario.value]?.prompt ?? customPrompt;
});
get('send').addEventListener('click', () => perform('run', async () => {
  const metrics = get('metrics');
  output.replaceChildren();
  block('p', 'Waiting for the completed response…');
  metrics.hidden = true;
  try {
    const run = await api('run', { model: model.value, effort: effort.value, instructions: get('instructions').value, prompt: prompt.value, scenario: scenario.value });
    if (run.text) renderText(run.text);
    else output.replaceChildren();
    metrics.hidden = false;
    metrics.textContent = [
      run.returnedModel ?? run.requestedModel,
      ...(run.returnedReasoning?.effort ? ['reasoning ' + run.returnedReasoning.effort] : []),
      run.latencyMs + ' ms',
      run.usage?.total_tokens !== undefined ? run.usage.total_tokens + ' tokens' : 'token usage unavailable',
      'Saved run ' + run.runId,
    ].join(' · ');
    if (run.error) inform(errorText(run.error), true);
  } catch (error) {
    output.replaceChildren();
    throw error;
  }
}));

try {
  await refresh();
  get('instructions').value = state.companion;
  for (const [id, test] of Object.entries(state.tests)) scenario.add(new Option(test.label, id));
  controls();
  if (state.session.sharing && !state.busy && !state.quotaStop) await perform('discover', discover);
} catch (error) {
  inform(error.message, true);
  get('connection').textContent = 'Local connection unavailable.';
}
