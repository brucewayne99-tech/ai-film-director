import { all, first, parse, run } from '../lib/db.js';
import { bad, int, oneOf, str } from '../lib/http.js';
import { now } from '../lib/ids.js';
import { getModel } from '../catalog/models.js';
import { dailyLimit, spentToday } from './jobs.js';

// Every generation made through the Studio, newest first, with its stored files.
// Filters: kind (image|video), status (done|pending|failed|store_failed), project, episode, model, q (prompt text).
export async function history(db, q) {
  const where = [], args = [];
  const kind = oneOf(q.get('kind'), ['image', 'video'], null);
  if (kind) { where.push('j.task_type = ?'); args.push(kind); }
  const status = q.get('status');
  if (status === 'done') where.push("j.status = 'completed'");
  else if (status === 'pending') where.push("j.status IN ('queued','submitted','processing','storing','unknown')");
  else if (status === 'failed') where.push("j.status IN ('failed','cancelled')");
  else if (status === 'store_failed') where.push("j.status = 'store_failed'");
  if (q.get('project')) { where.push('j.project_id = ?'); args.push(str(q.get('project'), 40)); }
  if (q.get('episode')) { where.push('j.episode_id = ?'); args.push(str(q.get('episode'), 40)); }
  if (q.get('model')) { where.push('j.model_id = ?'); args.push(str(q.get('model'), 200)); }
  if (q.get('q')) { where.push("json_extract(j.request, '$.input.prompt') LIKE ?"); args.push(`%${str(q.get('q'), 100)}%`); }
  if (q.get('before')) { where.push('j.created_at < ?'); args.push(str(q.get('before'), 40)); }
  const limit = q.get('limit') ? int(q.get('limit'), 1, 60, 24) : 24;
  const jobs = await all(db, `SELECT j.id, j.project_id, j.episode_id, j.clip_id, j.model_id, j.task_type, j.status, j.error, j.cost_usd, j.estimate_usd,
      j.provider_task_id, j.created_at, j.updated_at, j.store_attempts, j.next_retry_at, j.purpose,
      json_extract(j.request, '$.input') AS input, json_extract(j.request, '$.mode') AS mode,
      p.title AS project_title, e.title AS episode_title, e.number AS episode_number, c.position AS clip_position
    FROM jobs j LEFT JOIN projects p ON p.id = j.project_id LEFT JOIN episodes e ON e.id = j.episode_id LEFT JOIN clips c ON c.id = j.clip_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY j.created_at DESC LIMIT ?`, ...args, limit + 1);
  const more = jobs.length > limit;
  const page = jobs.slice(0, limit);
  const ids = page.map((j) => j.id);
  const assets = ids.length ? await all(db, `SELECT a.id, a.job_id, a.kind, a.url, a.media_key, a.created_at, a.favorite, a.deleted_at, f.url AS last_frame
    FROM assets a LEFT JOIN asset_frames f ON f.asset_id = a.id AND f.which = 'last'
    WHERE a.job_id IN (${ids.map(() => '?').join(',')}) ORDER BY a.created_at`, ...ids) : [];
  return {
    items: page.map((j) => ({
      ...j, input: parse(j.input, {}), model_name: getModel(j.model_id)?.name || j.model_id,
      assets: assets.filter((a) => a.job_id === j.id && !a.deleted_at),
    })),
    next: more ? page.at(-1).created_at : null,
  };
}

export async function historyCounts(db) {
  return first(db, `SELECT COUNT(*) AS total,
    SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS done,
    SUM(CASE WHEN status IN ('queued','submitted','processing','storing','unknown') THEN 1 ELSE 0 END) AS pending,
    SUM(CASE WHEN status IN ('failed','cancelled') THEN 1 ELSE 0 END) AS failed,
    SUM(CASE WHEN status = 'store_failed' THEN 1 ELSE 0 END) AS store_failed FROM jobs`);
}

// Hide (soft delete) or restore an asset, mark favorites. Files stay in R2, so hiding can always be undone.
export async function updateAssetFlags(db, assetId, body) {
  const a = await first(db, 'SELECT * FROM assets WHERE id = ?', assetId);
  if (!a) throw bad('Asset not found', 404);
  if ('favorite' in body) await run(db, 'UPDATE assets SET favorite = ? WHERE id = ?', body.favorite ? 1 : 0, assetId);
  if ('hidden' in body) await run(db, 'UPDATE assets SET deleted_at = ? WHERE id = ?', body.hidden ? now() : null, assetId);
  if ('tags' in body) await run(db, 'UPDATE assets SET tags = ? WHERE id = ?', str(body.tags, 300), assetId);
  if ('project_id' in body) await run(db, 'UPDATE assets SET project_id = ? WHERE id = ?', str(body.project_id, 40) || null, assetId);
  return first(db, 'SELECT * FROM assets WHERE id = ?', assetId);
}

// First or last frame of a video, captured in the browser and uploaded. Used for continuity.
export async function saveFrame(db, assetId, body) {
  const a = await first(db, 'SELECT id, kind FROM assets WHERE id = ?', assetId);
  if (!a) throw bad('Asset not found', 404);
  const which = oneOf(body.which, ['first', 'last'], null);
  if (!which) throw bad('which must be first or last');
  const key = str(body.media_key, 200);
  if (!/^frm\/[a-z0-9_]+\.(png|jpg|webp)$/.test(key)) throw bad('Upload the frame with purpose=frame first');
  const url = str(body.url, 1000);
  await run(db, `INSERT INTO asset_frames (asset_id, which, url, media_key, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(asset_id, which) DO UPDATE SET url = excluded.url, media_key = excluded.media_key, created_at = excluded.created_at`, assetId, which, url, key, now());
  return { asset_id: assetId, which, url };
}

export async function limits(db) {
  return { daily_limit_usd: await dailyLimit(db), spent_today_usd: await spentToday(db) };
}
export async function setLimits(db, body) {
  const v = body.daily_limit_usd;
  const value = v === null || v === '' ? null : Number(v);
  if (value !== null && !(value >= 0 && value <= 10_000)) throw bad('Enter a daily limit between $0 and $10,000, or leave it empty for no limit');
  await run(db, `INSERT INTO prefs (scope, key, value) VALUES ('global', 'daily_limit_usd', ?)
    ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value`, value === null ? '' : String(value));
  return limits(db);
}

export const modelChecks = (db) => all(db, 'SELECT * FROM model_checks');
