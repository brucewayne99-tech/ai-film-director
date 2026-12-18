import { all, first, run } from '../lib/db.js';
import { bad, oneOf, str } from '../lib/http.js';
import { now } from '../lib/ids.js';
import { getModel } from '../catalog/models.js';

// Manual price overrides. Official prices come from the catalog (iCreat pricing page, with source and date).
export const listOverrides = (db) => all(db, 'SELECT * FROM pricing ORDER BY model_id');

export async function setOverride(db, modelId, body) {
  if (!getModel(modelId) && !/^[\w./:@-]+$/.test(modelId)) throw bad('Unknown model');
  const price = Number(body.price);
  if (!(price >= 0) || price > 1000) throw bad('Enter a price in USD');
  await run(db, `INSERT INTO pricing (model_id, price, unit, note, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(model_id) DO UPDATE SET price = excluded.price, unit = excluded.unit, note = excluded.note, updated_at = excluded.updated_at`,
  modelId, price, oneOf(body.unit, ['second', 'image', 'video', 'M tokens'], 'second'), str(body.note, 300), now());
  return first(db, 'SELECT * FROM pricing WHERE model_id = ?', modelId);
}

export const deleteOverride = (db, modelId) => run(db, 'DELETE FROM pricing WHERE model_id = ?', modelId);

// Actual spend from the costUSD values iCreat returned.
export async function spending(db, projectId) {
  const where = projectId ? 'WHERE j.project_id = ?' : '';
  const args = projectId ? [projectId] : [];
  const byProject = await all(db, `SELECT j.project_id, p.title, COUNT(*) AS jobs, COALESCE(SUM(j.cost_usd), 0) AS cost,
    SUM(CASE WHEN j.cost_usd IS NULL AND j.status = 'completed' THEN 1 ELSE 0 END) AS unpriced
    FROM jobs j LEFT JOIN projects p ON p.id = j.project_id ${where} GROUP BY j.project_id ORDER BY cost DESC`, ...args);
  const byKind = await all(db, `SELECT j.task_type AS kind, COUNT(*) AS jobs, COALESCE(SUM(j.cost_usd), 0) AS cost FROM jobs j ${where} GROUP BY j.task_type`, ...args);
  const byModel = await all(db, `SELECT j.model_id, COUNT(*) AS jobs, COALESCE(SUM(j.cost_usd), 0) AS cost FROM jobs j ${where} GROUP BY j.model_id ORDER BY cost DESC LIMIT 30`, ...args);
  const byEpisode = await all(db, `SELECT e.id, e.title, e.project_id, COUNT(j.id) AS jobs, COALESCE(SUM(j.cost_usd), 0) AS cost
    FROM jobs j JOIN clips c ON c.id = json_extract(j.request, '$.clipId') JOIN episodes e ON e.id = c.episode_id ${where} GROUP BY e.id ORDER BY e.number`, ...args);
  const total = byProject.reduce((s, r) => s + r.cost, 0);
  return { total, byProject, byKind, byModel, byEpisode, note: 'Totals use the costUSD iCreat returned for each finished job. Jobs without a returned cost count as $0 and are listed as unpriced.' };
}
