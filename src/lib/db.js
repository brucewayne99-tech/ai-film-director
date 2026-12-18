const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT, genre TEXT,
    status TEXT DEFAULT 'development', aspect TEXT DEFAULT '9:16', director_model TEXT, spicy INTEGER DEFAULT 0,
    automation TEXT DEFAULT 'assist', language TEXT, concept TEXT, bible TEXT, script TEXT,
    created_at TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS characters (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, traits TEXT,
    locked INTEGER DEFAULT 0, version INTEGER DEFAULT 1, created_at TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS project_characters (project_id TEXT, character_id TEXT, PRIMARY KEY (project_id, character_id))`,
  `CREATE TABLE IF NOT EXISTS character_refs (id TEXT PRIMARY KEY, character_id TEXT, role TEXT, url TEXT,
    media_key TEXT, approved INTEGER DEFAULT 0, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS character_versions (id TEXT PRIMARY KEY, character_id TEXT, version INTEGER, snapshot TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS locations (id TEXT PRIMARY KEY, project_id TEXT, name TEXT, data TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS shots (id TEXT PRIMARY KEY, project_id TEXT, position INTEGER, scene TEXT, data TEXT,
    status TEXT DEFAULT 'planned', keyframe_asset TEXT, video_asset TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS continuity (id TEXT PRIMARY KEY, project_id TEXT, shot_id TEXT, issue TEXT, fix TEXT,
    status TEXT DEFAULT 'open', created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, project_id TEXT, shot_id TEXT, kind TEXT, url TEXT,
    media_key TEXT, model_id TEXT, job_id TEXT, prompt TEXT, meta TEXT, approved INTEGER DEFAULT 0, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, idem_key TEXT UNIQUE, project_id TEXT, shot_id TEXT,
    model_id TEXT, task_type TEXT, request TEXT, provider_task_id TEXT, status TEXT, cost_usd REAL, result TEXT,
    error TEXT, attempts INTEGER DEFAULT 0, created_at TEXT, submitted_at TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS directors (model_id TEXT PRIMARY KEY, label TEXT, provider TEXT, caps TEXT, params TEXT,
    status TEXT, source TEXT, notes TEXT, tested_at TEXT, test_report TEXT, hidden INTEGER DEFAULT 0, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS director_messages (id TEXT PRIMARY KEY, project_id TEXT, director_model TEXT, role TEXT,
    content TEXT, data TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, project_id TEXT, message_id TEXT, action TEXT,
    status TEXT DEFAULT 'pending', note TEXT, created_at TEXT, decided_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS timeline (id TEXT PRIMARY KEY, project_id TEXT, track TEXT, asset_id TEXT, position INTEGER,
    trim_in REAL DEFAULT 0, trim_out REAL, data TEXT)`,
  `CREATE TABLE IF NOT EXISTS versions (id TEXT PRIMARY KEY, project_id TEXT, kind TEXT, snapshot TEXT, author TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT, ts INTEGER)`,
  `CREATE TABLE IF NOT EXISTS director_configs (scope TEXT PRIMARY KEY, sections TEXT, spicy TEXT, base_version INTEGER, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS prefs (scope TEXT, key TEXT, value TEXT, PRIMARY KEY (scope, key))`,
  `CREATE TABLE IF NOT EXISTS episodes (id TEXT PRIMARY KEY, project_id TEXT, number INTEGER, title TEXT, clip_seconds INTEGER,
    status TEXT DEFAULT 'draft', data TEXT, created_at TEXT, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, episode_id TEXT, project_id TEXT, position INTEGER, shot_id TEXT,
    prompt TEXT, model_id TEXT, settings TEXT, current_asset TEXT, approved INTEGER DEFAULT 0, updated_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS clip_takes (id TEXT PRIMARY KEY, clip_id TEXT, job_id TEXT, asset_id TEXT, created_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS pricing (model_id TEXT PRIMARY KEY, price REAL, unit TEXT, note TEXT, updated_at TEXT)`,
  `CREATE INDEX IF NOT EXISTS clips_episode ON clips (episode_id, position)`,
  `CREATE INDEX IF NOT EXISTS shots_project ON shots (project_id, position)`,
  `CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, updated_at)`,
  `CREATE INDEX IF NOT EXISTS assets_project ON assets (project_id, created_at)`,
];

// Numbered migrations. Version 1 is the original schema (idempotent CREATE IF NOT EXISTS, so it is safe on
// databases created before migrations existed). Later versions run once each and are recorded in schema_migrations.
// Never edit an applied migration: add a new one.
async function columns(db, table) {
  const rows = (await db.prepare(`PRAGMA table_info(${table})`).all()).results || [];
  return new Set(rows.map((r) => r.name));
}
async function addColumns(db, table, defs) {
  const have = await columns(db, table);
  for (const [name, type] of Object.entries(defs)) {
    if (have.has(name)) continue;
    try { await db.prepare(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`).run(); }
    catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
  }
}

export const MIGRATIONS = [
  { version: 1, name: 'base schema', up: (db) => db.batch(SCHEMA.map((sql) => db.prepare(sql))) },
  {
    version: 2, name: 'media diagnostics, raw provider results, store retries, output ledger',
    up: async (db) => {
      await addColumns(db, 'jobs', { raw_result: 'TEXT', store_attempts: 'INTEGER DEFAULT 0', next_retry_at: 'TEXT', clip_id: 'TEXT', episode_id: 'TEXT' });
      await db.batch([
        // One row per HTTP request made to fetch a provider file, kept for diagnosis.
        db.prepare(`CREATE TABLE IF NOT EXISTS download_attempts (id TEXT PRIMARY KEY, job_id TEXT, run_id TEXT, purpose TEXT,
          output_index INTEGER, url_kind TEXT, host TEXT, path TEXT, query_keys TEXT, link_expires_at TEXT, variant TEXT,
          status INTEGER, final_host TEXT, location TEXT, content_type TEXT, content_length INTEGER, body_snippet TEXT,
          error TEXT, ms INTEGER, created_at TEXT)`),
        db.prepare('CREATE INDEX IF NOT EXISTS download_attempts_job ON download_attempts (job_id, created_at)'),
        // One row per provider output file. Written before the R2 put so a crash never leaves an untracked object.
        db.prepare(`CREATE TABLE IF NOT EXISTS job_outputs (job_id TEXT, output_index INTEGER, asset_id TEXT, media_key TEXT,
          state TEXT, bytes INTEGER, content_type TEXT, provider_url_kind TEXT, created_at TEXT, updated_at TEXT,
          PRIMARY KEY (job_id, output_index))`),
        db.prepare('CREATE INDEX IF NOT EXISTS jobs_retry ON jobs (status, next_retry_at)'),
      ]);
    },
  },
  {
    version: 3, name: 'continuity, scenes, frames, model checks, presets, history, spend estimates',
    up: async (db) => {
      await addColumns(db, 'jobs', { estimate_usd: 'REAL', purpose: 'TEXT' });
      await addColumns(db, 'clips', { continuity: "TEXT DEFAULT 'continuous'", scene_id: 'TEXT', characters: 'TEXT', refs: 'TEXT',
        first_frame: 'TEXT', last_frame: 'TEXT', title: 'TEXT', notes: 'TEXT', locked: 'INTEGER DEFAULT 0', seconds: 'INTEGER' });
      await addColumns(db, 'assets', { favorite: 'INTEGER DEFAULT 0', tags: 'TEXT', deleted_at: 'TEXT', source: 'TEXT', episode_id: 'TEXT' });
      await addColumns(db, 'characters', { style: 'TEXT', cover_asset: 'TEXT' });
      await db.batch([
        db.prepare(`CREATE TABLE IF NOT EXISTS scenes (id TEXT PRIMARY KEY, project_id TEXT, episode_id TEXT, position INTEGER, title TEXT,
          location TEXT, time_of_day TEXT, summary TEXT, data TEXT, created_at TEXT, updated_at TEXT)`),
        db.prepare('CREATE INDEX IF NOT EXISTS scenes_episode ON scenes (episode_id, position)'),
        db.prepare(`CREATE TABLE IF NOT EXISTS asset_frames (asset_id TEXT, which TEXT, url TEXT, media_key TEXT, created_at TEXT,
          PRIMARY KEY (asset_id, which))`),
        db.prepare(`CREATE TABLE IF NOT EXISTS model_checks (model_id TEXT PRIMARY KEY, successes INTEGER DEFAULT 0, failures INTEGER DEFAULT 0,
          last_success_at TEXT, last_failure_at TEXT, last_error TEXT, last_job_id TEXT)`),
        db.prepare('CREATE TABLE IF NOT EXISTS prompt_presets (id TEXT PRIMARY KEY, kind TEXT, name TEXT, text TEXT, created_at TEXT)'),
        db.prepare(`CREATE TABLE IF NOT EXISTS director_usage (id TEXT PRIMARY KEY, project_id TEXT, director_model TEXT, purpose TEXT,
          prompt_tokens INTEGER, completion_tokens INTEGER, cost_usd REAL, created_at TEXT)`),
        db.prepare('CREATE INDEX IF NOT EXISTS jobs_created ON jobs (created_at)'),
        db.prepare('CREATE INDEX IF NOT EXISTS assets_created ON assets (created_at)'),
      ]);
    },
  },
  {
    version: 4, name: 'director knowledge, visual references, specs, feedback, preferences, productions',
    up: async (db) => {
      const t = (sql) => db.prepare(sql);
      await db.batch([
        // Knowledge library. Seed entries carry seed_key/seed_version; user_edited=1 rows are never overwritten by a reseed.
        t(`CREATE TABLE IF NOT EXISTS knowledge_sources (id TEXT PRIMARY KEY, key TEXT UNIQUE, title TEXT, url TEXT, publisher TEXT,
          kind TEXT, license TEXT, reliability TEXT, accessed_at TEXT, check_status TEXT, checked_at TEXT, notes TEXT, created_at TEXT)`),
        t(`CREATE TABLE IF NOT EXISTS knowledge_entries (id TEXT PRIMARY KEY, domain TEXT, topic TEXT, title TEXT, body TEXT,
          kind TEXT, tags TEXT, source_id TEXT, confidence REAL, status TEXT, version INTEGER DEFAULT 1, origin TEXT,
          seed_key TEXT UNIQUE, seed_version INTEGER, user_edited INTEGER DEFAULT 0, ingest_id TEXT, conflict_with TEXT,
          created_at TEXT, updated_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS knowledge_domain ON knowledge_entries (domain, status)'),
        t(`CREATE TABLE IF NOT EXISTS knowledge_versions (id TEXT PRIMARY KEY, entry_id TEXT, version INTEGER, title TEXT, body TEXT,
          tags TEXT, status TEXT, changed_by TEXT, created_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS knowledge_versions_entry ON knowledge_versions (entry_id, version)'),
        t(`CREATE TABLE IF NOT EXISTS knowledge_ingests (id TEXT PRIMARY KEY, source_id TEXT, url TEXT, title TEXT, status TEXT,
          chars INTEGER, entries INTEGER, error TEXT, created_at TEXT, updated_at TEXT)`),
        // Visual reference library. identity_authority stays 0 unless the owner explicitly assigns that role.
        t(`CREATE TABLE IF NOT EXISTS visual_refs (id TEXT PRIMARY KEY, url TEXT, media_key TEXT, asset_id TEXT, title TEXT,
          description TEXT, tags TEXT, category TEXT, region TEXT, style TEXT, lighting TEXT, composition TEXT, subject TEXT,
          source TEXT, license TEXT, attribution TEXT, status TEXT, identity_authority INTEGER DEFAULT 0, project_id TEXT,
          character_id TEXT, created_at TEXT, updated_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS visual_refs_status ON visual_refs (status, category)'),
        // Feedback, preferences and compiled specs.
        t(`CREATE TABLE IF NOT EXISTS creative_specs (id TEXT PRIMARY KEY, project_id TEXT, kind TEXT, request TEXT, spec TEXT,
          model_id TEXT, compiled TEXT, retrieval TEXT, experts TEXT, director_model TEXT, parent_id TEXT, created_at TEXT)`),
        t(`CREATE TABLE IF NOT EXISTS feedback (id TEXT PRIMARY KEY, project_id TEXT, spec_id TEXT, job_id TEXT, asset_id TEXT,
          request TEXT, compiled_prompt TEXT, model_id TEXT, decision TEXT, reasons TEXT, note TEXT, critic TEXT, final_asset_id TEXT,
          created_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS feedback_project ON feedback (project_id, created_at)'),
        t(`CREATE TABLE IF NOT EXISTS preferences (id TEXT PRIMARY KEY, scope TEXT, project_id TEXT, category TEXT, text TEXT,
          active INTEGER DEFAULT 1, source_feedback_id TEXT, created_at TEXT, updated_at TEXT)`),
        // Story-to-film productions.
        t(`CREATE TABLE IF NOT EXISTS productions (id TEXT PRIMARY KEY, project_id TEXT, episode_id TEXT, title TEXT, story TEXT,
          target_seconds INTEGER, video_model TEXT, image_model TEXT, status TEXT, stage TEXT, plan TEXT, budget_usd REAL,
          policy TEXT, approved_at TEXT, spent_usd REAL DEFAULT 0, export_asset_id TEXT, error TEXT, created_at TEXT, updated_at TEXT)`),
        t(`CREATE TABLE IF NOT EXISTS production_refs (id TEXT PRIMARY KEY, production_id TEXT, ref_key TEXT, kind TEXT, subject TEXT,
          label TEXT, spec TEXT, prompt TEXT, model_id TEXT, status TEXT, asset_id TEXT, url TEXT, job_id TEXT, version INTEGER DEFAULT 1,
          parent_id TEXT, depends_on TEXT, stale INTEGER DEFAULT 0, note TEXT, created_at TEXT, updated_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS production_refs_prod ON production_refs (production_id, ref_key, version)'),
        t(`CREATE TABLE IF NOT EXISTS production_shots (id TEXT PRIMARY KEY, production_id TEXT, shot_key TEXT, position INTEGER,
          scene_key TEXT, data TEXT, seconds INTEGER, clip_id TEXT, ref_keys TEXT, status TEXT, attempts INTEGER DEFAULT 0,
          stale INTEGER DEFAULT 0, qc TEXT, job_id TEXT, asset_id TEXT, created_at TEXT, updated_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS production_shots_prod ON production_shots (production_id, position)'),
        t(`CREATE TABLE IF NOT EXISTS production_events (id TEXT PRIMARY KEY, production_id TEXT, kind TEXT, message TEXT, data TEXT,
          created_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS production_events_prod ON production_events (production_id, created_at)'),
      ]);
    },
  },
  {
    version: 5, name: 'visual director: scoped corrections, phrasebook stats, identity benchmark, spec contract',
    up: async (db) => {
      const t = (sql) => db.prepare(sql);
      await db.batch([
        // A correction is a scoped rule: subject category + attribute + model (+ optional context and project).
        t(`CREATE TABLE IF NOT EXISTS correction_rules (id TEXT PRIMARY KEY, gender TEXT, region TEXT, age_band TEXT, attribute TEXT,
          model_id TEXT, context TEXT, project_id TEXT, value TEXT, avoid TEXT, note TEXT, status TEXT DEFAULT 'active',
          applied INTEGER DEFAULT 0, failed_after INTEGER DEFAULT 0, ok_models TEXT, source_feedback_id TEXT, spec_id TEXT,
          created_at TEXT, updated_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS correction_rules_match ON correction_rules (status, gender, region)'),
        // Phrasebook results per model, attribute and wording variant. simulated=1 rows come from simulated runs and
        // are never mixed into real numbers.
        t(`CREATE TABLE IF NOT EXISTS phrase_stats (model_id TEXT, attribute TEXT, variant INTEGER, simulated INTEGER DEFAULT 0,
          hits INTEGER DEFAULT 0, misses INTEGER DEFAULT 0, updated_at TEXT, PRIMARY KEY (model_id, attribute, variant, simulated))`),
        t(`CREATE TABLE IF NOT EXISTS benchmark_runs (id TEXT PRIMARY KEY, mode TEXT, status TEXT, cap_usd REAL, estimate_usd REAL,
          spent_usd REAL DEFAULT 0, models TEXT, requests TEXT, note TEXT, created_at TEXT, updated_at TEXT)`),
        t(`CREATE TABLE IF NOT EXISTS benchmark_items (id TEXT PRIMARY KEY, run_id TEXT, request_key TEXT, request TEXT, model_id TEXT,
          pipeline TEXT, position INTEGER, prompt TEXT, settings TEXT, contract TEXT, validation TEXT, job_id TEXT, asset_id TEXT,
          url TEXT, simulated INTEGER DEFAULT 1, verdict TEXT, checker TEXT, created_at TEXT, updated_at TEXT)`),
        t('CREATE INDEX IF NOT EXISTS benchmark_items_run ON benchmark_items (run_id, position)'),
        t('ALTER TABLE creative_specs ADD COLUMN visual TEXT'),
      ]);
    },
  },
  {
    version: 6, name: "owner's $1.50 test: prepared flag on benchmark items",
    up: async (db) => { await addColumns(db, 'benchmark_items', { prepared: 'INTEGER DEFAULT 0' }); },
  },
];

let ready = null;
async function migrate(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT, applied_at TEXT)').run();
  const done = new Set(((await db.prepare('SELECT version FROM schema_migrations').all()).results || []).map((r) => r.version));
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue;
    await m.up(db);
    await db.prepare('INSERT OR IGNORE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').bind(m.version, m.name, new Date().toISOString()).run();
  }
}
export function ensureSchema(db) {
  if (!db) return Promise.resolve();
  ready ??= migrate(db).catch((e) => { ready = null; throw e; });
  return ready;
}
export const resetSchemaCache = () => { ready = null; };
export const schemaVersion = () => MIGRATIONS.at(-1).version;

export const parse = (v, def = null) => { try { return v ? JSON.parse(v) : def; } catch { return def; } };
export const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
export const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
export const run = (db, sql, ...args) => db.prepare(sql).bind(...args).run();
