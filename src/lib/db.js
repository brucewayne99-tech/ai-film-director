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

let ready = null;
export function ensureSchema(db) {
  if (!db) return Promise.resolve();
  ready ??= db.batch(SCHEMA.map((sql) => db.prepare(sql))).catch((e) => { ready = null; throw e; });
  return ready;
}
export const resetSchemaCache = () => { ready = null; };

export const parse = (v, def = null) => { try { return v ? JSON.parse(v) : def; } catch { return def; } };
export const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
export const first = (db, sql, ...args) => db.prepare(sql).bind(...args).first();
export const run = (db, sql, ...args) => db.prepare(sql).bind(...args).run();
