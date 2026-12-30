// Passes messages between the page and the helper when they can't talk directly.
const encodedChunkSize = 4 * 1024 * 1024;

export function createRelay({ helper, api, pause, onState = () => {}, standBy = async () => false, hidden = () => false }) {
  let stopped = false, reported = 0, state = {};
  let memoryWatches = [];
  const pending = new Map();
  const running = new Set();
  const announce = next => { state = next; onState(next); };

  async function copySave(watch, latest, signature, chunks) {
    const tracker = watch.tracker;
    const scope = { folders: watch.folders, files: watch.files };
    let readChunk = async (file, offset) => (await helper('/part', { ...scope, folder: latest.folder, ...file, offset })).data;
    if (!chunks) {
      const save = await helper('/read', scope);
      if (!save.files?.length || save.folder !== latest.folder || save.files.length !== latest.files.length) return;
      const originals = new Map(save.files.map(file => [file.name, file]));
      for (const { name, modified, size } of latest.files) {
        const file = originals.get(name);
        if (!file || file.modified !== modified ||
          file.data.length / 4 * 3 - (file.data.endsWith('==') ? 2 : file.data.endsWith('=') ? 1 : 0) !== size) return;
      }
      readChunk = async ({ name }, offset) => originals.get(name).data.slice(offset / 3 * 4, offset / 3 * 4 + encodedChunkSize);
    }
    const folderLeaf = String(latest.folder ?? '').split(/[\\/]+/u).filter(Boolean).pop() ?? null;
    const part = watch.part ? { part: watch.part } : {};
    const { transfer } = await api('guide.device.save', { tracker, ...part, signature, files: latest.files, step: 'start', folderLeaf });
    for (const [index, file] of latest.files.entries())
      for (let offset = 0; offset < file.size; offset += encodedChunkSize / 4 * 3)
        await api('guide.device.save', { tracker, ...part, transfer, index, step: 'append', offset, data: await readChunk(file, offset) });
    await api('guide.device.save', { tracker, ...part, transfer, step: 'finish' });
  }
  const copied = (watch, latest, signature, chunks) => copySave(watch, latest, signature, chunks).then(() => {
    if (state.problem) announce({ ...state, problem: null });
    return true;
  }, error => {
    announce({ ...state, problem: error.status === 413 && !chunks ? 'Update the game helper to copy larger saves.' : 'The save copy will be retried. ' + error.message });
    return false;
  });

  async function pass() {
    if (!reported) {
      const probe = await api('guide.device.report', { probe: true });
      if (!probe.use) { announce({ state: 'local', label: probe.label }); stopped = true; return 0; }
    }
    let hello;
    try { hello = await helper('/hello'); } catch { announce({ state: 'missing' }); return hidden() ? 60_000 : 15_000; }
    if (await standBy(hello)) { memoryWatches = []; reported = 0; return 30_000; }
    const waits = hello.waits === true;
    if (Date.now() - reported > 5 * 60_000) {
      const report = await helper('/games');
      const answer = await api('guide.device.report', { report: { ...report, label: hello.label } });
      reported = Date.now();
      if (!answer.use) { announce({ state: 'local', label: answer.label }); stopped = true; return 0; }
      announce({ state: 'connected', label: answer.label, games: answer.games, outdated: !(hello.chunks === true && hello.live === true && waits && hello.link === true) });
    }
    const { saves } = await api('guide.device.watch', {});
    memoryWatches = hello.memory === true ? saves.filter(row => row.live?.memory) : [];
    if (hello.live === true) for (const watch of saves.filter(row => row.live && !row.live.memory)) {
      const seen = await helper('/observe', { live: watch.live }).catch(() => null);
      await api('guide.device.live', { tracker: watch.tracker, observation: seen?.observation ?? null }).catch(() => null);
    }
    const keyOf = watch => watch.tracker + (watch.part ? '#' + watch.part : '');
    if (waits) {
      const byKey = new Map(saves.map(watch => [keyOf(watch), watch]));
      const { changed } = await helper('/saves', { wait: 15_000, watches: saves.map(watch => ({ key: keyOf(watch), folders: watch.folders, files: watch.files, have: watch.have })) });
      let all = true;
      for (const found of changed) {
        const watch = byKey.get(found.key);
        if (watch) all = await copied(watch, found, JSON.stringify([found.folder, found.files]), true) && all;
      }
      return all ? 0 : 10_000;
    }
    for (const watch of saves) {
      const latest = await helper('/latest', { folders: watch.folders, files: watch.files }).catch(() => null);
      if (!latest?.files?.length) continue;
      const signature = JSON.stringify([latest.folder, latest.files]), key = keyOf(watch);
      if (signature.slice(0, 4_000_000) === watch.have) { pending.delete(key); continue; }
      if (pending.get(key) !== signature) { pending.set(key, signature); continue; }
      pending.delete(key);
      await copied(watch, latest, signature, hello.chunks === true);
    }
    return hidden() ? 60_000 : 15_000;
  }

  async function follow(watch) {
    const scope = { program: watch.live.program };
    const want = ask => ({ ...scope, reads: ask.reads, since: ask.since, ...(ask.modules ? { modules: ask.modules } : {}) });
    if (!(await helper('/memory', { ...scope, reads: [] })).pid) {
      if (running.delete(watch.tracker)) await api('guide.device.memory', { tracker: watch.tracker, seen: null });
      return;
    }
    running.add(watch.tracker);
    let ask = await api('guide.device.memory', { tracker: watch.tracker });
    for (let round = 0; round < 2_000; round += 1) {
      const seen = await helper('/memory', want(ask));
      if (!seen.pid) return;
      ask = await api('guide.device.memory', { tracker: watch.tracker, seen });
      if (ask.done) return;
    }
  }

  return {
    start() {
      const saves = async () => {
        while (!stopped) {
          const rest = await pass().catch(error => { if (state.state) announce({ ...state, problem: error.message }); return 15_000; });
          if (!stopped && rest) await pause(rest);
        }
      };
      const games = async () => {
        while (!stopped) {
          for (const watch of memoryWatches) await follow(watch).catch(() => null);
          await pause(!running.size ? 15_000 : 1_000);
        }
      };
      void saves();
      void games();
    },
    stop() { stopped = true; },
  };
}
