// Playing the same game more than once, and which save belongs to which run.
const MINUTE = 60_000;
const SITTING = 30 * MINUTE;
const PLAYS_ON = 4 * 60 * MINUTE;
const STILL_OPEN = 10 * MINUTE;

const table = db => {
  db.run(`CREATE TABLE IF NOT EXISTS guide_play_log(id INTEGER PRIMARY KEY, profile TEXT NOT NULL, campaign TEXT NOT NULL,
  opened INTEGER NOT NULL, last INTEGER NOT NULL)`);
  db.run(`CREATE TABLE IF NOT EXISTS guide_run_slots(pc TEXT NOT NULL, slot TEXT NOT NULL, campaign TEXT NOT NULL, sure INTEGER NOT NULL,
  at INTEGER NOT NULL, PRIMARY KEY(pc,slot,campaign))`);
};

export function noteRun(db, profile, campaign, { opened = false, now = Date.now() } = {}) {
  table(db);
  const latest = db.get('SELECT * FROM guide_play_log WHERE profile=? ORDER BY id DESC LIMIT 1', profile);
  if (latest?.campaign === campaign && now - latest.last < SITTING) {
    if (now - latest.last > 20_000) db.run('UPDATE guide_play_log SET last=? WHERE id=?', now, latest.id);
  } else if (opened || !latest || latest.campaign === campaign)
    db.run('INSERT INTO guide_play_log(profile,campaign,opened,last) VALUES(?,?,?,?)', profile, campaign, now, now);
  else {
    const earlier = db.get('SELECT * FROM guide_play_log WHERE campaign=? AND profile=? ORDER BY id DESC LIMIT 1', campaign, profile);
    if (earlier && now - earlier.last > 20_000) db.run('UPDATE guide_play_log SET last=? WHERE id=?', now, earlier.id);
  }
}

export function replaceRun(db, before, after) {
  table(db);
  db.run('UPDATE guide_play_log SET campaign=? WHERE campaign=?', after, before);
  db.run('UPDATE OR REPLACE guide_run_slots SET campaign=? WHERE campaign=?', after, before);
}

export function runOfSave(db, { owner, pc = null, slot = null, at, runs }) {
  if (!runs.length) return null;
  table(db);
  const place = pc ?? 'own:' + owner, where = slot ?? '', marks = runs.map(() => '?').join(','), ids = runs.map(run => run.id);
  const claims = db.all('SELECT * FROM guide_run_slots WHERE campaign IN (' + marks + ') ORDER BY at DESC', ...ids);
  const here = claims.filter(row => row.pc === place), same = here.filter(row => row.slot === where);
  const answered = same.find(row => row.at === at);
  if (answered) return answered.campaign;
  const held = same.find(row => row.sure) ?? null;
  if (held && at < held.at) return held.campaign;

  const log = db.all('SELECT * FROM guide_play_log WHERE opened<=? AND campaign IN (' + marks + ') ORDER BY opened DESC, id DESC', at, ...ids);
  const profileOf = new Map(runs.map(run => [run.id, run.profile]));
  const latest = profile => log.find(row => row.profile === profile) ?? null;
  const playing = row => Boolean(row) && at - row.last < PLAYS_ON;
  const elsewhere = row => claims.some(claim => claim.campaign === row.campaign && claim.pc !== place && claim.at >= row.opened);
  const runHere = profile => {
    const last = latest(profile);
    const another = rows => rows.find(row => row.sure && row.campaign !== last?.campaign && profileOf.get(row.campaign) === profile)?.campaign;
    const other = another(same) ?? (held && profileOf.get(held.campaign) === profile ? null : another(here)) ?? null;
    if (!last) return other ?? runs.find(run => run.profile === profile)?.id ?? null;
    if (!other) return last.campaign;
    if (elsewhere(last)) return other;
    const lives = claims.find(row => row.sure && row.campaign === last.campaign)?.pc;
    if (lives) return lives === place ? last.campaign : other;
    const heard = log.find(row => row.campaign === other);
    return heard && heard.last >= last.opened && at - heard.last < STILL_OPEN ? other : last.campaign;
  };

  let campaign, sure = true;
  const mine = latest(owner);
  if (held) {
    const holder = profileOf.get(held.campaign);
    campaign = runHere(holder !== owner && playing(mine) && !playing(latest(holder)) ? owner : holder);
  } else {
    const others = [...new Set(runs.map(run => run.profile))].filter(profile => profile !== owner).map(latest).filter(playing);
    const visitor = others.filter(row => !(mine && mine.last >= row.opened) && !elsewhere(row)).sort((a, b) => b.opened - a.opened)[0];
    campaign = visitor ? runHere(visitor.profile) : runHere(owner);
    sure = visitor ? !playing(mine) : !others.length;
  }
  if (!campaign) return null;
  db.run(`INSERT INTO guide_run_slots(pc,slot,campaign,sure,at) VALUES(?,?,?,?,?)
    ON CONFLICT(pc,slot,campaign) DO UPDATE SET at=excluded.at,sure=max(sure,excluded.sure)`, place, where, campaign, sure ? 1 : 0, at);
  return campaign;
}

export function lastRun(db, profile) {
  table(db);
  return db.get('SELECT c.id,c.game FROM guide_play_log p JOIN campaigns c ON c.id=p.campaign WHERE p.profile=? ORDER BY p.id DESC LIMIT 1', profile) ?? null;
}

export function openRun(db, profile, runs, now = Date.now()) {
  table(db);
  const row = db.get('SELECT * FROM guide_play_log WHERE profile=? ORDER BY id DESC LIMIT 1', profile);
  return row && now - row.last < PLAYS_ON && runs.some(run => run.id === row.campaign) ? row : null;
}

export function freeName(title, taken) {
  const used = new Set(taken.map(name => name.trim().toLowerCase()));
  for (let n = 2; ; n++) if (!used.has((title + ' · Run ' + n).toLowerCase())) return title + ' · Run ' + n;
}

export function folderOnPc(path, from, to) {
  const pairs = [...Object.keys(from.places ?? {}).map(name => [from.places[name], to.places?.[name]]),
    ...Object.keys(from.installs ?? {}).map(app => [from.installs[app], to.installs?.[app]])]
    .filter(([a, b]) => typeof a === 'string' && typeof b === 'string' && a && b).sort((a, b) => b[0].length - a[0].length);
  const plain = text => text.replace(/\//gu, '\\').replace(/\\+$/u, '');
  const wanted = plain(path);
  for (const [a, b] of pairs) {
    const root = plain(a);
    if (wanted.toLowerCase() !== root.toLowerCase() && !wanted.toLowerCase().startsWith(root.toLowerCase() + '\\')) continue;
    const accounts = new Set((from.places?.steamAccounts ?? []).flatMap(row => [row.account, row.id64]));
    return plain(b) + wanted.slice(root.length).split('\\').map(step => accounts.has(step) || /^7656\d{13}$/u.test(step) ? '*' : step).join('\\');
  }
  return null;
}
