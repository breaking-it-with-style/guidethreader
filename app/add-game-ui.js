// In the browser: the questions when you add a game.
import { api, by, line, run } from '/companion.js';
import { pickFolder } from '/guide-folders.js';

const STEPS = ['add-step-game', 'add-step-style', 'add-step-tracker', 'add-step-where', 'add-step-difficulty'];
const MODES = { complete: 'Full walkthrough', interactive: 'Help as I play', audit: 'Progress and builds' };
const START = 'Start of the game';

export function setupAddGame({ onCreated }) {
  const panel = by('new-adventure'), search = by('add-search'), where = by('add-where'), difficulty = by('add-difficulty');
  let choice = null, mode = null, region = null, history = [], loaded = false, searching = 0;
  let tracker = null, saveFolder = null, saveNames = null, browse = false;
  const builds = !document.body.dataset.noTrackerBuilder;
  const trackable = item => builds && Boolean(item?.id && !item.starter && (item.installed || item.installing || item.picked));

  function show(step) {
    for (const id of STEPS) by(id).hidden = id !== step;
    by('add-back').hidden = step === STEPS[0];
    by('add-summary').textContent = [choice?.title, mode && MODES[mode], tracker === false ? 'No tracker' : null, region].filter(Boolean).join(' · ');
    by(step).querySelector('button, input')?.focus();
  }
  function go(step) { history.push(STEPS.find(id => !by(id).hidden)); show(step); }
  function reset() {
    choice = mode = region = tracker = saveFolder = null; history = [];
    search.reset(); where.reset(); difficulty.reset(); where.hidden = true; resetCollection(); resetOther();
    by('add-tracker-folder-status').textContent = '';
    by('add-search-results').replaceChildren(); by('add-search-status').textContent = '';
    show(STEPS[0]);
  }
  function card(target, item) {
    const button = line(target, '', 'button');
    button.type = 'button';
    button.className = 'add-game-card';
    if (item.art) { const art = line(button, '', 'img'); art.src = item.art; art.alt = ''; art.referrerPolicy = 'no-referrer'; art.loading = 'lazy'; }
    line(button, item.title, 'strong');
    const from = item.launcher ?? (item.edition === 'Steam' ? 'Steam' : null);
    const note = item.installing ? 'Installing now' + (from ? ' · ' + from : '') : item.installed ? 'Installed' + (from ? ' · ' + from : '') + (item.dlc?.length ? ' · ' + item.dlc.length + ' DLC' : '') :
      item.manual ? 'Add by name' : item.release;
    if (note) line(button, note, 'small');
    button.addEventListener('click', () => { choice = item; go('add-step-style'); });
  }
  async function loadInstalled() {
    if (loaded) return;
    loaded = true;
    const status = by('add-device-status'), list = by('add-installed');
    status.textContent = 'Looking for games on this PC…';
    let result;
    try { result = await api('guide.installed', {}); } catch { status.textContent = 'Type the name of the game you are playing.'; return; }
    list.replaceChildren();
    if (!result.device) {
      status.textContent = document.body.dataset.openAccounts ? 'Type the name of the game you are playing.' : 'Type the name of the game you are playing. To pick from the games on your PC, install the game helper from Settings.';
      loaded = false;
      return;
    }
    status.textContent = result.games.length ? 'On ' + result.device.toLowerCase() : 'No installed games were found on this PC. Type the name instead.';
    for (const item of [...result.games.filter(game => game.installing), ...result.games.filter(game => !game.installing)]) card(list, item);
    installed = result.games;
    const select = by('add-collection-app');
    select.replaceChildren(new Option('Choose one', ''), ...installed.map(game => new Option(game.title, game.id)));
    by('add-collection').hidden = !installed.length;
    browse = Boolean(result.browse);
    const programs = result.programs ?? [];
    by('add-other-program').replaceChildren(new Option('Choose one', ''),
      ...programs.map(row => new Option(row.title + (row.publisher ? ' · ' + row.publisher : ''), row.id)));
    otherPrograms = programs;
    by('add-other-program').parentElement.hidden = !programs.length;
    by('add-other-browse').hidden = !browse;
    by('add-other').hidden = !programs.length && !browse;
    by('add-tracker-folder-line').hidden = !browse;
  }

  let otherPrograms = [], other = null;
  const otherName = by('add-other-name');
  function resetOther() {
    by('add-other').open = false; by('add-other-program').value = ''; other = null; otherName.reset(); otherName.hidden = true;
  }
  const nameIt = title => { otherName.hidden = false; otherName.elements.title.value = title; otherName.elements.title.focus(); };
  by('add-other-program').addEventListener('change', () => {
    const row = otherPrograms.find(item => item.id === by('add-other-program').value);
    other = row ? { program: row.id } : null;
    if (row) nameIt(row.title); else otherName.hidden = true;
  });
  by('add-other-browse').addEventListener('click', run(async () => {
    const picked = await pickFolder({ title: 'Find your game\'s program', program: true });
    if (!picked) return;
    by('add-other-program').value = '';
    other = { folder: picked.folder, file: picked.file };
    nameIt(picked.file.replace(/\.exe$/iu, '').replace(/[_.]+/gu, ' ').replace(/\s+/gu, ' ').trim());
  }));
  otherName.addEventListener('submit', run(async () => {
    const title = otherName.elements.title.value.trim();
    if (!other || !title) return;
    const { choice: picked } = await api('guide.installed.pick', { ...other, title });
    choice = { ...picked, picked: true };
    go('add-step-style');
  }));

  let installed = [], program = null;
  const named = by('add-collection-name');
  function resetCollection() {
    by('add-collection').open = false; by('add-collection-app').value = ''; program = null;
    by('add-collection-files').replaceChildren(); by('add-collection-status').textContent = ''; named.reset(); named.hidden = true;
  }
  by('add-collection-app').addEventListener('change', run(async () => {
    const app = installed.find(game => game.id === by('add-collection-app').value);
    const files = by('add-collection-files'), status = by('add-collection-status');
    files.replaceChildren(); program = null; named.reset(); named.hidden = true;
    if (!app) return;
    status.textContent = 'Looking inside ' + app.title + '…';
    const result = await api('guide.installed.files', { id: app.id });
    if (by('add-collection-app').value !== app.id) return;
    if (!result.files?.length) {
      status.textContent = result.files ? 'No programs were found in this install. Type the game\'s name instead.' :
        'This PC can\'t list the programs in an install. Type the game\'s name instead.';
      named.hidden = false; named.elements.title.focus();
      return;
    }
    status.textContent = 'Pick your game\'s program. The biggest are listed first; a game\'s own is usually one of them.';
    for (const file of result.files) {
      const button = line(files, '', 'button');
      button.type = 'button';
      button.className = 'add-collection-file';
      line(button, file.name.replace(/\.exe$/iu, ''), 'strong');
      line(button, file.path + ' · ' + (file.size / 1048576).toFixed(file.size < 10485760 ? 1 : 0) + ' MB', 'small');
      button.addEventListener('click', () => {
        program = file.path;
        for (const other of files.children) other.setAttribute('aria-pressed', String(other === button));
        named.hidden = false;
        named.elements.title.value = file.name.replace(/\.exe$/iu, '').replace(/[_.]+/gu, ' ').replace(/\s+/gu, ' ').trim();
        named.elements.title.focus();
      });
    }
    named.hidden = true;
  }));
  named.addEventListener('submit', event => {
    event.preventDefault();
    const app = installed.find(game => game.id === by('add-collection-app').value), title = named.elements.title.value.trim();
    if (!app || !title) return;
    choice = { ...app, title, collection: app.title, executable: program };
    go('add-step-style');
  });

  panel.addEventListener('toggle', () => { if (panel.open) { reset(); void loadInstalled().catch(() => {}); } });
  search.addEventListener('submit', run(async event => {
    event.preventDefault();
    const title = search.elements.title.value.trim();
    if (!title) return;
    const ticket = ++searching, results = by('add-search-results'), status = by('add-search-status');
    status.textContent = 'Searching…';
    const response = await api('guide.identify', { title });
    if (ticket !== searching) return;
    results.replaceChildren();
    status.textContent = response.note ?? '';
    for (const item of response.choices) card(results, item);
    card(results, { title, manual: true });
  }));
  for (const button of by('add-step-style').querySelectorAll('[data-mode]'))
    button.addEventListener('click', () => { mode = button.dataset.mode; go(trackable(choice) ? 'add-step-tracker' : 'add-step-where'); });
  for (const button of by('add-step-tracker').querySelectorAll('[data-tracker]'))
    button.addEventListener('click', () => { tracker = button.dataset.tracker === 'yes'; if (!tracker) saveFolder = null; go('add-step-where'); });
  by('add-tracker-folder').addEventListener('click', run(async () => {
    const picked = await pickFolder({ title: 'Where does ' + choice.title + ' keep its saves?', id: choice.id });
    if (!picked) return;
    saveFolder = picked.folder; saveNames = picked.names ?? null;
    by('add-tracker-folder-status').textContent = 'Saves: ' + saveFolder + '. Now choose Yes.';
  }));
  for (const button of by('add-step-where').querySelectorAll('[data-start]'))
    button.addEventListener('click', () => {
      if (button.dataset.start === 'fresh') { region = choice?.starter?.region ?? START; go('add-step-difficulty'); return; }
      where.hidden = false; where.elements.region.focus();
    });
  where.addEventListener('submit', event => { event.preventDefault(); region = where.elements.region.value.trim(); if (region) go('add-step-difficulty'); });
  by('add-back').addEventListener('click', () => {
    const previous = history.pop() ?? STEPS[0];
    if (previous === 'add-step-game') choice = null;
    if (previous === 'add-step-style') mode = null;
    if (previous === 'add-step-tracker') { tracker = saveFolder = null; by('add-tracker-folder-status').textContent = ''; }
    if (previous === 'add-step-where') { region = null; where.hidden = true; }
    show(previous);
  });
  document.addEventListener('guide-starter', ({ detail }) => { choice = { title: detail.name, starter: detail }; go('add-step-style'); });

  async function create(level) {
    const item = choice;
    const identity = item.starter ? { ...item.starter.identity } : {
      title: item.title, release: item.release || 'Unknown', platform: item.platforms?.[0] ?? 'Unknown', edition: item.edition ?? 'Unknown',
      ...(item.edition === 'Steam' ? { launcher: 'Steam' } : item.launcher ? { launcher: item.launcher } : {}),
      patch: item.build ? (item.edition === 'Steam' ? 'Steam build ' : 'Version ') + item.build : 'Unknown',
      difficulty: 'Unknown', dlc: item.dlc ?? [], mods: [],
      ...(item.collection ? { collection: item.collection } : {}), ...(item.executable ? { executable: item.executable } : {}) };
    if (level && !item.starter) identity.difficulty = level;
    const result = await api('guide.create', { name: item.starter?.name ?? item.title, region: region ?? START,
      identification: item.id, resumeExisting: true, identity,
      ...(tracker === false || !builds ? { tracker: false } : saveFolder ? { saveFolder, ...(saveNames ? { saveNames } : {}) } : {}) });
    if (!result.reused && mode && mode !== 'complete') await api('campaign.change', { campaign: result.id, mode });
    const started = region ?? START;
    panel.open = false;
    loaded = false;
    await onCreated(result, started);
  }
  difficulty.addEventListener('submit', run(async event => { event.preventDefault(); await create(difficulty.elements.difficulty.value.trim()); }));
  by('add-difficulty-skip').addEventListener('click', run(() => create('')));
  return { open() { panel.open = true; } };
}
