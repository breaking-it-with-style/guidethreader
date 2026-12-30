import { DatabaseSync, backup } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { RULE_LIST } from './rules.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
const timestamp = () => new Date().toISOString();
const json = JSON.stringify;
const parse = JSON.parse;
export const MODES = ['complete', 'interactive', 'audit'];

export class GuideError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
  toJSON() { return { status: this.status, code: this.code, message: this.message }; }
}

export class GuideStore {
  constructor(path) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
      const { user_version: version } = this.db.prepare('PRAGMA user_version').get();
      if (version === 0) this.transaction(() => {
        this.db.exec(schema);
        this.seed();
        this.db.exec('PRAGMA user_version = 1;');
      });
      else if (version !== 1) throw new Error('Unsupported guide schema version ' + version);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  run(sql, ...parameters) { return this.db.prepare(sql).run(...parameters); }
  get(sql, ...parameters) { return this.db.prepare(sql).get(...parameters); }
  all(sql, ...parameters) { return this.db.prepare(sql).all(...parameters); }
  transaction(operation) {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = operation();
      this.db.exec('COMMIT;');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
  }
  close() { this.db.close(); }

  seed() {
    for (const edition of fixture.editionData) {
      this.run('INSERT INTO games VALUES (?, ?)', edition.game, edition.gameName);
      this.run('INSERT INTO editions VALUES (?, ?, ?, ?, ?, ?, ?)', edition.edition, edition.game, edition.editionName,
        edition.chapter, edition.version, json(edition.items), json(edition.flags));
      const source = edition.edition + '.fixture';
      this.run('INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?)', source, edition.edition, edition.version,
        'SYNTHETIC', null, 'guide/fixtures.json', edition.origin);
      for (const [index, entry] of edition.objectives.entries()) {
        const { requirements, ...spec } = entry;
        this.run('INSERT INTO objectives VALUES (?, ?, ?)', entry.id, edition.edition, index + 1);
        this.run('INSERT INTO knowledge VALUES (?, ?, ?, ?, ?)', entry.id, 1, source, 'VERIFIED', json(spec));
        for (const [ordinal, requirement] of requirements.entries()) {
          this.run('INSERT INTO dependencies VALUES (?, ?, ?, ?, ?, ?, ?)', entry.id, 1, ordinal, requirement.kind,
            requirement.key, requirement.stage, Number(requirement.value));
        }
      }
      for (const item of edition.holdout) {
        this.run('INSERT INTO sources VALUES (?, ?, ?, ?, ?, ?, ?)', item.source, edition.edition, edition.version,
          'SYNTHETIC_REVIEW', null, 'guide/fixtures.json', 'Held-out supplemental record');
        this.run('INSERT INTO review_material VALUES (?, ?, ?, ?, ?)', item.id, item.source, item.version, item.text, Number(!item.exclude));
      }
    }
    for (const { id, name } of fixture.players) this.run('INSERT INTO players VALUES (?, ?)', id, name);
    for (const campaign of fixture.campaigns) {
      this.run('INSERT INTO campaigns VALUES (?, ?, ?, ?, ?, ?)', campaign.id, campaign.player, campaign.edition, 'complete', 0, 0);
      this.run('INSERT INTO mode_events (campaign_id, mode, paused, recorded_at) VALUES (?, ?, ?, ?)', campaign.id, 'complete', 0, timestamp());
      const edition = this.get('SELECT version FROM editions WHERE id = ?', campaign.edition);
      for (const [kind, values] of [['inventory', campaign.inventory], ['flag', campaign.flags]]) {
        for (const [key, value] of Object.entries(values)) {
          this.insertEvidence({ campaign: campaign.id, id: 'manual.' + kind + '.' + key, version: 1, kind, key, stage: '',
            value, classification: 'MANUAL', source: 'fixture/starting-state', editionVersion: edition.version, identity: key });
        }
      }
      for (const deferral of campaign.deferrals) this.run('INSERT INTO deferrals VALUES (?, ?, ?, ?, ?, ?)', campaign.id,
        deferral.id, 1, deferral.reason, json(deferral.earliest), timestamp());
    }
    for (const rule of RULE_LIST) this.run('INSERT INTO rules VALUES (?, ?, ?, ?)', rule.id, rule.version, rule.validator, rule.description);
  }

  listCampaigns() {
    return this.all('SELECT c.id, p.name AS player, g.title AS game, e.label AS edition, e.chapter FROM campaigns c JOIN players p ON p.id = c.player_id JOIN editions e ON e.id = c.edition_id JOIN games g ON g.id = e.game_id ORDER BY p.id, e.id');
  }

  campaign(id) {
    if (typeof id !== 'string') throw new GuideError(400, 'campaign_required', 'Choose a campaign.');
    const row = this.get('SELECT c.*, p.name AS player, e.chapter, e.label AS edition, e.version, e.items_json, e.flags_json, g.title AS game FROM campaigns c JOIN players p ON p.id = c.player_id JOIN editions e ON e.id = c.edition_id JOIN games g ON g.id = e.game_id WHERE c.id = ?', id);
    if (!row) throw new GuideError(404, 'campaign_unknown', 'Choose an existing campaign.');
    const { items_json, flags_json, ...campaign } = row;
    return { ...campaign, paused: Boolean(row.paused), items: parse(items_json), flags: parse(flags_json) };
  }

  snapshot(id) {
    const campaign = this.campaign(id);
    const catalog = this.all("SELECT o.id, o.ordinal, k.version, k.spec_json, s.id AS source, s.version AS sourceVersion, s.url, s.locator, s.note FROM objectives o LEFT JOIN knowledge k ON k.objective_id = o.id AND k.state = 'VERIFIED' LEFT JOIN sources s ON s.id = k.source_id WHERE o.edition_id = ? ORDER BY o.ordinal", campaign.edition_id).map((row) => ({
      id: row.id, ordinal: row.ordinal, version: row.version, source: row.source,
      sourceVersion: row.sourceVersion, url: row.url, locator: row.locator, note: row.note,
      spec: row.spec_json ? parse(row.spec_json) : null,
      requirements: row.version ? this.all('SELECT kind, target AS key, stage, expected FROM dependencies WHERE objective_id = ? AND knowledge_version = ? ORDER BY ordinal', row.id, row.version)
        .map(({ kind, key, stage, expected }) => ({ kind, key, stage, value: Boolean(expected) })) : [],
    }));
    const evidence = this.all('SELECT e.* FROM evidence e WHERE campaign_id = ? AND version = (SELECT MAX(new.version) FROM evidence new WHERE new.campaign_id = e.campaign_id AND new.id = e.id) ORDER BY e.id', id).map((row) => ({
      id: row.id, version: row.version, kind: row.kind, key: row.target, stage: row.stage, value: parse(row.value_json),
      classification: row.classification, source: row.source, editionVersion: row.edition_version, identity: row.identity,
      basis: parse(row.basis_json), expiresAt: row.expires_at,
    }));
    const deferrals = this.all('SELECT d.objective_id AS id, d.version, d.reason, d.earliest_json FROM deferrals d WHERE campaign_id = ? AND version = (SELECT MAX(new.version) FROM deferrals new WHERE new.campaign_id = d.campaign_id AND new.objective_id = d.objective_id) ORDER BY d.objective_id', id)
      .map(({ earliest_json, ...row }) => ({ ...row, earliest: parse(earliest_json) }));
    const history = this.all('SELECT id, kind, body, evidence_id AS evidenceId, evidence_version AS evidenceVersion FROM conversations WHERE campaign_id = ? ORDER BY id DESC LIMIT 12', id).reverse();
    return { campaign, catalog, evidence, deferrals, history };
  }

  setMode(id, mode, paused) {
    const campaign = this.campaign(id);
    if (!MODES.includes(mode) || typeof paused !== 'boolean') throw new GuideError(400, 'invalid_mode', 'Choose a valid guide mode and pause state.');
    if (campaign.mode !== mode || campaign.paused !== paused) {
      this.transaction(() => {
        this.run('UPDATE campaigns SET mode = ?, paused = ? WHERE id = ?', mode, Number(paused), id);
        this.run('INSERT INTO mode_events (campaign_id, mode, paused, recorded_at) VALUES (?, ?, ?, ?)', id, mode, Number(paused), timestamp());
      });
    }
  }

  insertEvidence({ campaign, id, version, kind, key, stage, value, classification, source, editionVersion, identity, basis = [], expiresAt = null }) {
    this.run('INSERT INTO evidence VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', campaign, id, version, kind, key, stage,
      json(value), classification, source, editionVersion, identity, json(basis), expiresAt, timestamp());
  }

  recordEvidence(input, { manual = true } = {}) {
    const current = this.snapshot(input.campaign);
    const { kind, key, value } = input;
    const stage = input.stage ?? '';
    const objective = current.catalog.find((row) => row.id === key);
    const valid = (kind === 'objective' && objective?.spec?.criteria.some((item) => item.stage === stage) && (value === null || typeof value === 'boolean')) ||
      (kind === 'flag' && current.campaign.flags.includes(key) && !stage && (value === null || typeof value === 'boolean')) ||
      (kind === 'inventory' && current.campaign.items.includes(key) && !stage && (value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000)));
    if (!valid) throw new GuideError(400, 'invalid_evidence', 'Choose a known objective, stage, or resource and a valid value.');
    const note = input.note ?? '';
    if (typeof note !== 'string' || note.length > 500) throw new GuideError(400, 'invalid_note', 'Keep the evidence note under 500 characters.');
    const id = manual ? 'manual.' + kind + '.' + key + (stage ? '.' + stage : '') : input.id;
    const source = manual ? 'player/manual' : input.source;
    return this.transaction(() => {
      const previous = this.get('SELECT * FROM evidence WHERE campaign_id = ? AND id = ? ORDER BY version DESC LIMIT 1', input.campaign, id);
      if (previous && (previous.kind !== kind || previous.target !== key || previous.stage !== stage)) {
        throw new GuideError(409, 'evidence_identity', 'An evidence identity cannot change its target or stage.');
      }
      const version = (previous?.version ?? 0) + 1;
      const classification = manual ? (value === null ? 'UNRESOLVED' : 'MANUAL') : input.classification;
      this.insertEvidence({ campaign: input.campaign, id, version, kind, key, stage, value, classification, source,
        editionVersion: manual ? current.campaign.version : input.editionVersion, identity: manual ? key : input.identity,
        basis: manual ? [] : input.basis, expiresAt: manual ? null : input.expiresAt });
      const body = note.trim() || (kind === 'objective' ? key + ' · ' + stage : kind + ' · ' + key) + ' = ' + json(value);
      this.run('INSERT INTO conversations (campaign_id, kind, body, evidence_id, evidence_version, recorded_at) VALUES (?, ?, ?, ?, ?, ?)',
        input.campaign, previous ? 'correction' : 'observation', body, id, version, timestamp());
      this.run('UPDATE campaigns SET revision = revision + 1 WHERE id = ?', input.campaign);
      return { id, version };
    });
  }

  recordConversation(campaign, kind, body) {
    this.campaign(campaign);
    this.run('INSERT INTO conversations (campaign_id, kind, body, recorded_at) VALUES (?, ?, ?, ?)', campaign, kind, body, timestamp());
  }

  holdout(id) {
    const campaign = this.campaign(id);
    return this.all('SELECT r.candidate_id AS id, r.source_id AS source, r.version, r.text, r.expected_relevant AS relevant, s.version AS editionVersion FROM review_material r JOIN sources s ON s.id = r.source_id WHERE s.edition_id = ? ORDER BY r.candidate_id', campaign.edition_id);
  }

  beginTrial(campaign, task, variant, manifest) {
    const id = randomUUID();
    this.run('INSERT INTO trials VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, campaign.id, task, variant,
      campaign.revision, json(manifest), 'STARTED', timestamp());
    return id;
  }

  recordAttempt(id, attempt, trace, checks) {
    this.transaction(() => {
      this.run('INSERT INTO attempts VALUES (?, ?, ?)', id, attempt, json(trace));
      for (const check of checks) this.insertValidation(id, attempt, check);
    });
  }

  insertValidation(id, attempt, check) {
    this.run('INSERT INTO validations (trial_id, attempt, rule_id, rule_version, target, status, reason) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, attempt, check.id, check.version, check.target, check.status, check.reason);
  }

  finish(id, outcome, publication, checks = [], attempt = 0) {
    return this.transaction(() => {
      const trial = this.get('SELECT * FROM trials WHERE id = ?', id);
      const current = this.campaign(trial.campaign_id);
      if (current.revision !== trial.campaign_revision) {
        outcome = 'STALE_STATE';
        publication = null;
      }
      this.run('UPDATE trials SET outcome = ? WHERE id = ?', outcome, id);
      for (const check of checks) this.insertValidation(id, attempt, check);
      if (!publication) return { outcome, revision: null };
      const result = this.run('INSERT INTO guide_revisions (campaign_id, trial_id, campaign_revision, facts_json, rendered_html, published_at) VALUES (?, ?, ?, ?, ?, ?)',
        trial.campaign_id, id, current.revision, json(publication.view), publication.html, timestamp());
      const revision = Number(result.lastInsertRowid);
      for (const [index, action] of publication.view.actions.entries()) this.run('INSERT INTO planned_actions VALUES (?, ?, ?, ?)',
        revision, action.id, index, json(action));
      return { outcome, revision };
    });
  }

  currentGuide(campaign) {
    const row = this.get("SELECT g.id, g.campaign_revision, g.facts_json FROM guide_revisions g JOIN trials t ON t.id = g.trial_id WHERE g.campaign_id = ? AND g.campaign_revision = ? AND t.task = 'plan' ORDER BY g.id DESC LIMIT 1", campaign.id, campaign.revision);
    return row ? { revision: row.id, view: parse(row.facts_json) } : null;
  }

  trial(id) {
    const row = this.get('SELECT * FROM trials WHERE id = ?', id);
    if (!row) return null;
    const { manifest_json, ...result } = row;
    return { ...result, manifest: parse(manifest_json), attempts: this.all('SELECT attempt, trace_json FROM attempts WHERE trial_id = ? ORDER BY attempt', id)
      .map(({ attempt, trace_json }) => ({ attempt, ...parse(trace_json) })),
    validations: this.all('SELECT attempt, rule_id, rule_version, target, status, reason FROM validations WHERE trial_id = ? ORDER BY id', id),
    publication: this.get('SELECT id, rendered_html AS html FROM guide_revisions WHERE trial_id = ?', id) ?? null,
    };
  }

  async backupTo(path) {
    const reserved = await open(path, 'wx');
    await reserved.close();
    return backup(this.db, path);
  }
}
