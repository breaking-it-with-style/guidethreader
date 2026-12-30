// In the browser: the checklists.
import { api, by, run, selected } from '/companion.js';

const SHAPE_LABEL = { find: 'Find', count: 'Count', make: 'Make', progress: 'Progress', score: 'Score' };

export function setupChecklists() {
  const dialog = by('checklist-dialog'), status = by('checklist-status');
  const tabs = by('checklist-lists'), areaSelect = by('checklist-area'), list = by('checklist-items'), hide = by('checklist-hide-done');
  const researchForm = by('checklist-research'), researchStatus = by('checklist-research-status');
  let campaign = null, lists = [], current = null, watching = 0;

  const when = at => at ? new Date(at).toLocaleString() : '';
  function showChecks(target, checks) {
    target.replaceChildren(...checks.flatMap(check => {
      const row = document.createElement('li');
      const heading = document.createElement('strong');
      heading.textContent = check.list + ' · ' + check.area + ' · checked ' + when(check.checked);
      row.append(heading);
      for (const line of check.summary) { const text = document.createElement('p'); text.textContent = line; row.append(text); }
      const links = (check.guideSources ?? []).filter(source => source.url);
      if (links.length) {
        const from = document.createElement('small');
        from.append('Guides: ');
        links.forEach((source, index) => {
          const link = document.createElement('a');
          link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = source.title;
          from.append(...(index ? [', ', link] : [link]));
        });
        row.append(from);
      }
      return [row];
    }));
  }
  async function watchResearch() {
    const ticket = ++watching;
    for (;;) {
      const { job, checks } = await api('checklist.research.status', { campaign });
      if (ticket !== watching) return;
      if (!job) { researchStatus.textContent = ''; return; }
      if (job.state === 'running') {
        researchStatus.textContent = 'Checking guides for ' + job.area + '… ' + Math.round((Date.now() - job.started) / 1000) + 's';
        researchForm.querySelector('button').disabled = true;
        await new Promise(resolve => setTimeout(resolve, 2000));
        continue;
      }
      researchForm.querySelector('button').disabled = false;
      researchStatus.textContent = job.state === 'done' ? 'Guide check finished for ' + job.area + '. These are leads to confirm, not corrections.'
        : 'The guide check did not finish: ' + String(job.error ?? 'unknown error').replace(/\.+$/u, '') + '. Nothing was changed.';
      showChecks(by('checklist-research-results'), checks);
      if (job.state === 'done') await refresh();
      return;
    }
  }
  let drawn = null;
  function showSummary(result) {
    drawn = JSON.stringify(result.lists);
    lists = result.lists;
    status.textContent = !lists.length
      ? 'No lists for this game yet. They fill in by themselves once a tracker reads your save, or check against guides below.'
      : result.source?.live ? 'From your running game, ' + when(result.source.live.observedAt) + '. Ticks you make here stay until the save confirms them.'
      : result.source ? 'From the game\'s own data' + (result.source.capturedAt ? ', save captured ' + when(result.source.capturedAt) : '') +
        ' (read ' + when(result.source.imported) + '). Ticks you make here stay until the save confirms them.' : '';
    if (!lists.some(item => item.id === current)) current = lists[0]?.id ?? null;
    drawTabs();
    return showList();
  }
  function drawTabs() {
    tabs.replaceChildren(...lists.map(item => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = item.title + ' ' + item.done + '/' + item.total;
      button.title = SHAPE_LABEL[item.shape] ?? '';
      button.setAttribute('aria-pressed', String(item.id === current));
      button.addEventListener('click', run(async () => { current = item.id; drawTabs(); await showList(); }));
      return button;
    }));
  }
  async function showList() {
    const chosen = lists.find(item => item.id === current);
    if (!chosen) list.replaceChildren();
    by('checklist-area-label').hidden = by('checklist-hide-label').hidden = !chosen;
    if (!chosen) return;
    const areas = chosen.areas.filter(entry => entry.area);
    const previous = areaSelect.value;
    areaSelect.replaceChildren(new Option('All areas', ''), ...areas.map(entry =>
      new Option(entry.area + ' ' + entry.done + '/' + entry.total, entry.area)));
    areaSelect.value = areas.some(entry => entry.area === previous) ? previous : '';
    by('checklist-area-label').hidden = !areas.length;
    const { items, checks } = await api('checklist.items', { campaign, list: chosen.id, ...(areaSelect.value ? { area: areaSelect.value } : {}) });
    if (chosen.id !== current) return;
    list.replaceChildren();
    showChecks(by('checklist-checks'), areaSelect.value ? checks : []);
    if (areaSelect.value) researchForm.elements.area.value = areaSelect.value;
    for (const item of items) {
      if (hide.checked && item.done) continue;
      const row = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox'; box.checked = item.done;
      box.addEventListener('change', run(async () => {
        await api('checklist.mark', { campaign, list: chosen.id, key: item.key, done: box.checked });
        await refresh();
      }));
      const name = document.createElement('strong');
      name.textContent = (item.number !== null ? '#' + String(item.number).padStart(2, '0') + ' ' : '') + item.name;
      label.append(box, name);
      const where = [areaSelect.value ? '' : item.area, item.detail].filter(Boolean).join(' · ');
      if (where) { const small = document.createElement('small'); small.textContent = where; label.append(small); }
      if (item.markedBy === 'player') { const mark = document.createElement('em'); mark.textContent = 'ticked by you'; label.append(mark); }
      row.append(label);
      list.append(row);
    }
  }
  const refresh = async () => showSummary(await api('checklist.summary', { campaign }));

  setInterval(async () => {
    if (!dialog.open || !campaign || document.hidden) return;
    const asked = campaign, result = await api('checklist.summary', { campaign }).catch(() => null);
    if (result && asked === campaign && dialog.open && JSON.stringify(result.lists) !== drawn) await showSummary(result);
  }, 10_000);
  by('checklists-open').addEventListener('click', run(async () => {
    campaign = selected();
    if (!campaign) return;
    if (!dialog.open) dialog.showModal();
    status.textContent = 'Loading lists…';
    by('checklist-research-results').replaceChildren();
    await refresh();
    void watchResearch().catch(() => {});
  }));
  researchForm.addEventListener('submit', run(async event => {
    event.preventDefault();
    const categories = researchForm.elements.categories.value.split(',').map(value => value.trim()).filter(Boolean);
    await api('checklist.research', { campaign, area: researchForm.elements.area.value.trim(), categories });
    by('checklist-research-results').replaceChildren();
    await watchResearch();
  }));
  document.addEventListener('checklist-open', ({ detail }) => { current = detail; by('checklists-open').click(); });
  dialog.addEventListener('close', () => { watching++; });
  areaSelect.addEventListener('change', run(showList));
  hide.addEventListener('change', run(showList));
  document.addEventListener('guide-campaign', ({ detail }) => {
    if (campaign && campaign !== detail) { campaign = null; watching++; dialog.close(); }
  });
}
