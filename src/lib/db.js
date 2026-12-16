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
