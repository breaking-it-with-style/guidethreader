// Gives a guest's save its own guide when somebody plays on another person's PC.
import { runsOf, trackerSource } from './checklists.mjs';
import { folderOnPc, lastRun, openRun } from './runs.mjs';

export function visitorSaves({ db, remote, builds }) {
  const named = (tracker, player) => tracker + '@' + player;
  function trackerOf(player, runs, rows) {
    for (const run of [...runs].reverse()) {
      const [tracker, owner] = String(trackerSource(db, run.id)?.path ?? '').split(/[\\/]+/u).slice(-3, -1).reverse();
      if (owner === player && rows.some(row => row?.tracker === tracker)) return tracker;
    }
    return null;
  }
  async function visiting(owner, own) {
    const there = remote.places(owner), found = [];
    if (!there) return found;
    for (const { id: player } of db.all('SELECT id FROM profiles WHERE id<>?', owner)) {
      const latest = lastRun(db, player);
      const home = remote.places(player);
      if (!latest || !home) continue;
      const runs = runsOf(db, latest.game), open = openRun(db, player, runs);
      if (!open) continue;
      const rows = await builds(player), tracker = trackerOf(player, runs.filter(run => run.profile === player), rows);
      const build = rows.find(row => row?.tracker === tracker);
      if (!Array.isArray(build?.folders) || !Array.isArray(build.saveFiles)) continue;
      const ownRuns = runs.filter(run => run.profile === owner);
      if (ownRuns.length && trackerOf(owner, ownRuns, own)) continue;
      const folders = [...new Set(build.folders.map(path => folderOnPc(path, home, there)).filter(Boolean))];
      if (folders.length) found.push({ player, since: open.opened, rows, build: { ...build, folders, also: undefined } });
    }
    return found;
  }
  return {
    async watched(owner, own, device) {
      return (await visiting(owner, own)).flatMap(({ player, build }) =>
        remote.watched(player, [build], { device }).map(row => ({ ...row, tracker: named(row.tracker, player) })));
    },
    async find(owner, tracker) {
      const [name, player] = String(tracker ?? '').split('@');
      if (!player) return null;
      const visit = (await visiting(owner, await builds(owner))).find(row => row.player === player && row.build.tracker === name);
      return { async run(input, device) {
        if (!visit) throw Object.assign(new Error('Nobody is visiting this PC for that game.'), { status: 404 });
        const asked = { ...input, tracker: name };
        if (input.op === 'guide.device.save') return remote.receive(player, asked, [visit.build], { device, since: visit.since });
        if (input.op === 'guide.device.memory') return remote.memory(player, asked, [visit.build], { device });
        if (input.op === 'guide.device.live') return input.observation ? remote.observed(player, asked, [visit.build], { device }) : { kept: false };
        throw Object.assign(new Error('A game helper can\'t do this.'), { status: 404 });
      } };
    },
  };
}
