CREATE TABLE games (id TEXT PRIMARY KEY, title TEXT NOT NULL) STRICT;
CREATE TABLE editions (id TEXT PRIMARY KEY, game_id TEXT NOT NULL REFERENCES games, label TEXT NOT NULL,
  chapter TEXT NOT NULL, version TEXT NOT NULL, items_json TEXT NOT NULL CHECK(json_valid(items_json)),
  flags_json TEXT NOT NULL CHECK(json_valid(flags_json))) STRICT;
CREATE TABLE sources (id TEXT PRIMARY KEY, edition_id TEXT NOT NULL REFERENCES editions, version TEXT NOT NULL,
  kind TEXT NOT NULL, url TEXT, locator TEXT NOT NULL, note TEXT NOT NULL) STRICT;
CREATE TABLE objectives (id TEXT PRIMARY KEY, edition_id TEXT NOT NULL REFERENCES editions, ordinal INTEGER NOT NULL,
  UNIQUE (edition_id, ordinal)) STRICT;
CREATE TABLE knowledge (objective_id TEXT NOT NULL REFERENCES objectives, version INTEGER NOT NULL,
  source_id TEXT NOT NULL REFERENCES sources, state TEXT NOT NULL CHECK(state IN ('VERIFIED', 'RETIRED')),
  spec_json TEXT NOT NULL CHECK(json_valid(spec_json)), PRIMARY KEY(objective_id, version)) STRICT;
CREATE UNIQUE INDEX current_knowledge ON knowledge(objective_id) WHERE state = 'VERIFIED';
CREATE TABLE dependencies (objective_id TEXT NOT NULL, knowledge_version INTEGER NOT NULL, ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('flag', 'objective')), target TEXT NOT NULL, stage TEXT NOT NULL,
  expected INTEGER NOT NULL CHECK(expected IN (0, 1)), PRIMARY KEY(objective_id, knowledge_version, ordinal),
  FOREIGN KEY(objective_id, knowledge_version) REFERENCES knowledge) STRICT;
CREATE TABLE review_material (candidate_id TEXT NOT NULL, source_id TEXT NOT NULL REFERENCES sources,
  version INTEGER NOT NULL, text TEXT NOT NULL, expected_relevant INTEGER NOT NULL CHECK(expected_relevant IN (0, 1)),
  PRIMARY KEY(candidate_id, version)) STRICT;
CREATE TABLE players (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE campaigns (id TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players, edition_id TEXT NOT NULL REFERENCES editions,
  mode TEXT NOT NULL CHECK(mode IN ('complete','interactive','audit')), paused INTEGER NOT NULL CHECK(paused IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 0, UNIQUE(player_id, edition_id)) STRICT;
CREATE TABLE mode_events (id INTEGER PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns, mode TEXT NOT NULL,
  paused INTEGER NOT NULL, recorded_at TEXT NOT NULL) STRICT;
CREATE TABLE evidence (campaign_id TEXT NOT NULL REFERENCES campaigns, id TEXT NOT NULL, version INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('objective', 'flag', 'inventory')), target TEXT NOT NULL, stage TEXT NOT NULL,
  value_json TEXT NOT NULL CHECK(json_valid(value_json)), classification TEXT NOT NULL CHECK(classification IN
  ('DIRECT','DERIVED','MANUAL','NOT APPLICABLE','UNRESOLVED')), source TEXT NOT NULL, edition_version TEXT NOT NULL,
  identity TEXT NOT NULL, basis_json TEXT NOT NULL CHECK(json_valid(basis_json)), expires_at TEXT, recorded_at TEXT NOT NULL,
  PRIMARY KEY(campaign_id,id,version)) STRICT;
CREATE INDEX evidence_target ON evidence(campaign_id,kind,target,stage);
CREATE TABLE deferrals (campaign_id TEXT NOT NULL REFERENCES campaigns, objective_id TEXT NOT NULL REFERENCES objectives,
  version INTEGER NOT NULL, reason TEXT NOT NULL, earliest_json TEXT NOT NULL CHECK(json_valid(earliest_json)),
  recorded_at TEXT NOT NULL, PRIMARY KEY(campaign_id,objective_id,version)) STRICT;
CREATE TABLE conversations (id INTEGER PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns, kind TEXT NOT NULL,
  body TEXT NOT NULL, evidence_id TEXT, evidence_version INTEGER, recorded_at TEXT NOT NULL,
  FOREIGN KEY(campaign_id,evidence_id,evidence_version) REFERENCES evidence) STRICT;
CREATE TABLE rules (id TEXT NOT NULL, version INTEGER NOT NULL, validator TEXT NOT NULL, description TEXT NOT NULL,
  PRIMARY KEY(id,version)) STRICT;
CREATE TABLE trials (id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns, task TEXT NOT NULL,
  variant TEXT NOT NULL, campaign_revision INTEGER NOT NULL, manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)),
  outcome TEXT NOT NULL, started_at TEXT NOT NULL) STRICT;
CREATE TABLE attempts (trial_id TEXT NOT NULL REFERENCES trials, attempt INTEGER NOT NULL,
  trace_json TEXT NOT NULL CHECK(json_valid(trace_json)), PRIMARY KEY(trial_id,attempt)) STRICT;
CREATE TABLE validations (id INTEGER PRIMARY KEY, trial_id TEXT NOT NULL REFERENCES trials, attempt INTEGER NOT NULL,
  rule_id TEXT NOT NULL, rule_version INTEGER NOT NULL, target TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN
  ('PASS','FAIL','UNKNOWN','NOT APPLICABLE')), reason TEXT NOT NULL, FOREIGN KEY(rule_id,rule_version) REFERENCES rules) STRICT;
CREATE TABLE guide_revisions (id INTEGER PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns,
  trial_id TEXT NOT NULL REFERENCES trials, campaign_revision INTEGER NOT NULL, facts_json TEXT NOT NULL CHECK(json_valid(facts_json)),
  rendered_html TEXT NOT NULL, published_at TEXT NOT NULL, UNIQUE(trial_id)) STRICT;
CREATE TABLE planned_actions (guide_revision_id INTEGER NOT NULL REFERENCES guide_revisions,
  objective_id TEXT NOT NULL REFERENCES objectives, ordinal INTEGER NOT NULL, data_json TEXT NOT NULL CHECK(json_valid(data_json)),
  PRIMARY KEY(guide_revision_id, objective_id), UNIQUE(guide_revision_id, ordinal)) STRICT;
