// Everything that reads and writes the database.
import { DatabaseSync, backup } from 'node:sqlite';
import { open, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { migrations, SCHEMA_VERSION } from './schema.mjs';
import { installCustomizations } from './customizations.mjs';
import { demand, decode, json, uid, hash, normalize, scope, text, tagged, stages, STAGES, MODES, canonical, playerMessage } from './contracts.mjs';

const defaultPrefs = { policy: 'flexible', categories: [], excluded: [], priorities: [], preparations: [], shopBeforeSave: false,
  reveal: 'current', routing: 'balanced' };
const policies = ['story','optional','exhaustive','all-campaigns','achievements','maximum','specialized','custom','flexible'];
export const SESSION_FOREVER = 8_640_000_000_000_000;
export class GuideDB {
  constructor(path, target = SCHEMA_VERSION) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000');
    const current = this.get('PRAGMA user_version').user_version;
    demand(current <= target && target <= SCHEMA_VERSION, 'schema_version', 'Database migration direction or version is unsupported.');
    for (let index = current; index < target; index++) {
      this.tx(() => {
        for (const sql of migrations[index]) this.db.exec(sql);
        this.db.exec('PRAGMA user_version=' + (index + 1));
      });
    }
    if(target===SCHEMA_VERSION)installCustomizations(this);
  }
  get(sql, ...params) { return this.db.prepare(sql).get(...params); }
  all(sql, ...params) { return this.db.prepare(sql).all(...params); }
  run(sql, ...params) { return this.db.prepare(sql).run(...params); }
  tx(operation) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = operation(); this.db.exec('COMMIT'); return result; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  close() { this.db.close(); }
  setting(key, fallback = null) {
    const row = this.get('SELECT value FROM meta WHERE key=?', key);
    return row ? decode(row.value) : fallback;
  }
  set(key, value) { this.run('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, json(value)); }
  profile(id) {
    const p = this.get('SELECT id,name,admin FROM profiles WHERE id=?', id);
    demand(p, 'profile_required', 'Select an authorized profile.', 401);
    return p;
  }
  register(name, secret, caller) {
    const count = this.get('SELECT COUNT(*) AS n FROM profiles').n;
    demand(!count || this.profile(caller).admin, 'admin_required', 'An operator must create additional profiles.', 403);
    const label = text(name, 'Profile name', 60);
    demand(typeof secret === 'string' && secret.length >= 8 && secret.length <= 256, 'password_length', 'Use a passphrase of 8 to 256 characters.');
    demand(!this.get('SELECT id FROM profiles WHERE name=? COLLATE NOCASE', label), 'profile_exists', 'That profile name is already used.');
    const id = uid(), salt = randomBytes(16).toString('hex');
    this.run('INSERT INTO profiles VALUES(?,?,?,?,?)', id, label, salt, scryptSync(secret, salt, 64).toString('hex'), Number(!count));
    return this.profile(id);
  }
  login(name, secret) {
    const p = this.get('SELECT * FROM profiles WHERE name=? COLLATE NOCASE', text(name, 'Profile name', 60));
    demand(p, 'login_unknown_profile', 'There\'s no guide profile called "' + text(name, 'Profile name', 60) + '". Check the name.', 401);
    demand(typeof secret === 'string' && secret.length <= 256, 'login_rejected', 'That passphrase isn\'t right for ' + p.name + '.', 401);
    const calculated = scryptSync(secret, p.salt, 64);
    demand(timingSafeEqual(calculated, Buffer.from(p.verifier,'hex')), 'login_rejected', 'That passphrase isn\'t right for ' + p.name + '.', 401);
    const token = randomBytes(32).toString('base64url');
    this.run('INSERT INTO sessions VALUES(?,?,?)', hash(token), p.id, SESSION_FOREVER);
    return { profile: this.profile(p.id), token };
  }
  authenticate(token, now = Date.now()) {
    demand(typeof token === 'string' && /^[\w-]{43}$/.test(token), 'profile_required', 'Sign in to your local profile.', 401);
    const row = this.get('SELECT profile FROM sessions WHERE digest=? AND expires>?', hash(token), now);
    return this.profile(row?.profile ?? '');
  }
  game(id) {
    const row = this.get('SELECT * FROM games WHERE id=?', id);
    demand(row, 'game_missing', 'Select an existing game.', 404);
    return { ...row, identity: decode(row.identity) };
  }
  addGame(identity, id = uid()) {
    this.run('INSERT INTO games(id,identity) VALUES(?,?)', id, json(scope(identity)));
    return this.game(id);
  }
  campaign(profile, id) {
    const row = this.get('SELECT * FROM campaigns WHERE id=? AND profile=?', id ?? '', profile ?? '');
    demand(row, 'campaign_scope', 'Campaign unavailable for this profile.', 404);
    return { ...row, preferences: decode(row.preferences), checkpoint: decode(row.checkpoint), paused: Boolean(row.paused) };
  }
  addCampaign(profile, { game, name, character, slot, region }) {
    this.profile(profile); this.game(game);
    const id = uid();
    this.tx(() => {
      const member = text(character,'Character'), saveSlot = text(slot,'Save slot');
      this.run('INSERT INTO campaigns(id,profile,game,name,character,slot,mode,region,checkpoint,preferences) VALUES(?,?,?,?,?,?,?,?,?,?)',
        id, profile, game, text(name,'Campaign'), member, saveSlot, 'complete', text(region,'Region'), '{}', json(defaultPrefs));
      this.run('INSERT INTO actors VALUES(?,?,?,?)', id, 'primary', member, saveSlot);
    });
    return this.campaign(profile,id);
  }
  history(campaign, role, kind, body, at = Date.now()) {
    return this.run('INSERT INTO history(campaign,role,kind,body,at) VALUES(?,?,?,?,?)', campaign, role, kind, playerMessage(body), at).lastInsertRowid;
  }
  change(profile, id, changes, {transaction=true}={}) {
    this.campaign(profile,id);
    const save=() => {
      const c = this.campaign(profile,id);
      if (changes.mode !== undefined) demand(MODES.includes(changes.mode), 'bad_mode', 'Choose a guide mode.');
      if (changes.paused !== undefined) demand(typeof changes.paused === 'boolean', 'bad_pause', 'Pause state must be boolean.');
      const p = { ...defaultPrefs, ...c.preferences };
      if (changes.preferences) {
        for (const key of Object.keys(defaultPrefs)) if (Object.hasOwn(changes.preferences,key)) p[key] = changes.preferences[key];
        demand(policies.includes(p.policy) && ['current','all'].includes(p.reveal) && typeof p.shopBeforeSave === 'boolean', 'bad_preferences', 'Choose applicable policy and spoiler settings.');
        demand(['balanced','local','unlocks'].includes(p.routing),'bad_routing','Choose an available routing preference.');
        for (const key of ['categories','excluded','priorities','preparations']) demand(Array.isArray(p[key]) && p[key].length <= 500 &&
          p[key].every((item) => typeof item === 'string'), 'bad_preferences', 'Preference list is invalid.');
        this.history(id,'player','scope',json({ before:c.preferences, after:p }));
      }
      const region = changes.region === undefined ? c.region : text(changes.region,'Region');
      const checkpoint = changes.checkpoint ?? c.checkpoint;
      demand(checkpoint && typeof checkpoint === 'object' && !Array.isArray(checkpoint), 'bad_checkpoint', 'Checkpoint must be an object.');
      const modified = canonical(p) !== canonical(c.preferences) || region !== c.region || canonical(checkpoint) !== canonical(c.checkpoint) ||
        (changes.paused !== undefined && changes.paused !== c.paused);
      this.run('UPDATE campaigns SET mode=?,region=?,checkpoint=?,preferences=?,paused=?,revision=revision+? WHERE id=?',
        changes.mode??c.mode,region,json(checkpoint),json(p),Number(changes.paused??c.paused),Number(modified),id);
      return this.campaign(profile,id);
    };
    return transaction?this.tx(save):save();
  }
  observe(profile,id,input, { source = 'MANUAL', now = Date.now(), transaction = true } = {}) {
    const campaign = this.campaign(profile,id);
    const key = text(input.key,'Event key'), kind = text(input.kind,'Kind'), subject = text(input.subject,'Subject');
    const stage = stages(kind);
    const value = tagged(input.state, input.value);
    demand(STAGES.includes(stage) || ['inventory','flag','tier','equipment','ability','xp','level','retry','encounter'].includes(kind), 'invalid_kind', 'Unsupported observation kind.');
    if (STAGES.includes(stage)) demand(this.get('SELECT id FROM objectives WHERE game=? AND id=?',campaign.game,subject), 'objective_missing', 'Select a known objective.');
    if (value.state === 'KNOWN' && ['inventory','tier','xp','level','retry'].includes(kind)) demand(Number.isSafeInteger(value.value)&&value.value>=(kind==='level'?1:0), 'bad_quantity', 'Use a valid whole observed quantity.');
    if(kind==='encounter'){
      demand(this.get('SELECT 1 FROM objectives WHERE game=? AND id=?',campaign.game,subject),
        'objective_missing','Select a known encounter.');
      demand(value.state!=='KNOWN'||['available','unavailable','cleared'].includes(value.value),
        'bad_encounter','Report an available, unavailable, or cleared encounter.');
    }
    if (value.state === 'KNOWN' && (kind === 'flag' || STAGES.includes(stage))) demand(typeof value.value === 'boolean','bad_boolean','A known stage requires true or false.');
    const captured = input.captured ?? now;
    const expiry = input.expiry ?? null;
    demand(Number.isSafeInteger(captured)&&captured>=0&&captured<=now+30_000 && (expiry===null || (Number.isSafeInteger(expiry)&&expiry>captured)), 'bad_clock', 'Observation timestamps are invalid.');
    const save = () => {
      const duplicate = this.get('SELECT id,kind,subject,state,value,source FROM events WHERE campaign=? AND event_key=?',id,key);
      if (duplicate) {
        demand(duplicate.kind===stage && duplicate.subject===subject && duplicate.state===value.state && duplicate.value===json(value.value) && duplicate.source===source,
          'idempotency_conflict','That event key belongs to different evidence.',409);
        return { event:duplicate.id, duplicate:true };
      }
      const current = this.get('SELECT e.* FROM current_state s JOIN events e ON e.id=s.event WHERE s.campaign=? AND s.kind=? AND s.subject=?',id,stage,subject);
      if (input.expected !== undefined) demand(input.expected === (current?.id ?? null),'stale_observation','The current observation changed. Refresh and retry.',409);
      const authoritative = !current || captured >= current.captured;
      const event = Number(this.run('INSERT INTO events(campaign,event_key,subject,kind,state,value,source,captured,received,expiry,supersedes) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        id,key,subject,stage,value.state,json(value.value),source,captured,now,expiry,authoritative ? current?.id??null : null).lastInsertRowid);
      if (authoritative) this.run('INSERT INTO current_state VALUES(?,?,?,?) ON CONFLICT(campaign,kind,subject) DO UPDATE SET event=excluded.event',id,stage,subject,event);
      this.history(id,'player',current?'correction':'observation',input.note?.trim() || stage + ' · ' + subject + ' · ' + value.state);
      this.run('UPDATE campaigns SET revision=revision+1 WHERE id=?',id);
      return { event, authoritative };
    };
    return transaction?this.tx(save):save();
  }
  observations(campaign, now=Date.now()) {
    return this.all("SELECT e.*, EXISTS(SELECT 1 FROM events o WHERE o.campaign=e.campaign AND o.kind=e.kind AND o.subject=e.subject AND o.captured=e.captured AND o.source<>e.source AND o.state='KNOWN' AND o.value<>e.value AND (o.expiry IS NULL OR o.expiry>?)) AS conflicts FROM current_state s JOIN events e ON e.id=s.event WHERE s.campaign=?",now,campaign).map((record) => {
      const state=record.expiry!==null&&record.expiry<=now?'STALE':record.state==='KNOWN'&&record.conflicts?'CONFLICT':record.state;
      return {...record,state,value:state==='KNOWN'?decode(record.value):null};
    });
  }
  addActor(profile,id,{ key,name,slot }) {
    this.campaign(profile,id);
    this.tx(()=>{ this.run('INSERT INTO actors VALUES(?,?,?,?)',id,text(key,'Actor key'),text(name,'Actor name'),text(slot,'Slot'));
      this.run('UPDATE campaigns SET revision=revision+1 WHERE id=?',id); });
  }
  async snapshot(directory) {
    await mkdir(directory,{recursive:true});
    const name = 'guide-'+uid()+'.sqlite';
    const path = join(directory,name);
    const file = await open(path,'wx'); await file.close();
    await backup(this.db,path);
    return name;
  }
  integrity() { return this.get('PRAGMA integrity_check').integrity_check === 'ok'; }
  timing(campaign,stage,ms,detail={}) {
    this.run('INSERT INTO metrics(campaign,stage,ms,at,detail) VALUES(?,?,?,?,?)',campaign,stage,ms,Date.now(),json(detail));
  }
}
