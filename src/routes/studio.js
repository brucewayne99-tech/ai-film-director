import { first, run } from '../lib/db.js';
import { bad, oneOf, str } from '../lib/http.js';

// Per-project, per-studio operating mode. "manual" = only the generation model is ever called.
const MODES = ['manual', 'director'];
export async function getModes(db, projectId) {
  const scope = `project:${projectId || 'none'}`;
  const rows = db ? (await db.prepare("SELECT key, value FROM prefs WHERE scope = ?").bind(scope).all()).results : [];
  const get = (k, def) => rows.find((r) => r.key === k)?.value || def;
  return { image: get('mode:image', 'manual'), video: get('mode:video', 'manual'), directors: { image: get('director:image', null), video: get('director:video', null) } };
}
export async function setMode(db, projectId, kind, mode, director) {
  if (director !== undefined) {
    await run(db, 'INSERT INTO prefs (scope, key, value) VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value',
      `project:${projectId || 'none'}`, `director:${oneOf(kind, ['image', 'video'], 'image')}`, str(director, 200));
    if (!mode) return getModes(db, projectId);
  }
  await run(db, 'INSERT INTO prefs (scope, key, value) VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value',
    `project:${projectId || 'none'}`, `mode:${oneOf(kind, ['image', 'video'], 'image')}`, oneOf(mode, MODES, 'manual'));
  return getModes(db, projectId);
}

export { first };

// Small key/value settings (e.g. which regional profiles the owner has reviewed).
export async function getPref(db, scope, key) {
  const r = await first(db, 'SELECT value FROM prefs WHERE scope = ? AND key = ?', scope, key);
  try { return r?.value ? JSON.parse(r.value) : null; } catch { return r?.value || null; }
}
export async function setPref(db, scope, key, value) {
  if (value == null) { await run(db, 'DELETE FROM prefs WHERE scope = ? AND key = ?', scope, key); return; }
  await run(db, 'INSERT INTO prefs (scope, key, value) VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value', scope, key, value);
}
