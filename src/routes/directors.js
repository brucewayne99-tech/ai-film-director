import { all, first, parse, run } from '../lib/db.js';
import { bad, str } from '../lib/http.js';
import { now } from '../lib/ids.js';
import { icreat } from '../lib/icreat.js';
import { BUILT_IN_DIRECTORS, DEFAULT_DIRECTOR } from '../director/registry.js';
import { probeDirector } from '../director/adapter.js';

// Directors = built-in list merged with rows saved in D1 (custom models, measured capabilities, settings).
export async function listDirectors(db) {
  const rows = db ? await all(db, 'SELECT * FROM directors') : [];
  const saved = new Map(rows.map((r) => [r.model_id, r]));
  const merge = (base, row) => ({
    ...base,
    ...(row && {
      label: row.label || base.label,
      provider: row.provider || base.provider,
      caps: { ...base.caps, ...parse(row.caps, {}) },
      params: { ...base.params, ...parse(row.params, {}) },
      status: row.status,
      notes: row.notes ?? base.notes,
      tested_at: row.tested_at,
      test_report: parse(row.test_report),
      hidden: Boolean(row.hidden),
    }),
  });
  const list = BUILT_IN_DIRECTORS.map((b) => merge({ ...b, status: 'untested' }, saved.get(b.model_id)));
  for (const r of rows) {
    if (BUILT_IN_DIRECTORS.some((b) => b.model_id === r.model_id)) continue;
    list.push(merge({ model_id: r.model_id, label: r.model_id, provider: '', protocol: parse(r.params, {}).protocol === 'anthropic' ? 'anthropic' : 'openai', idSource: 'user', docs: null, caps: {}, params: { temperature: 0.7, max_tokens: 12000 }, builtIn: false }, r));
  }
  return list.filter((d) => !d.hidden);
}

export async function getDirector(db, modelId) {
  const list = await listDirectors(db);
  return list.find((d) => d.model_id === (modelId || DEFAULT_DIRECTOR)) || list.find((d) => d.model_id === DEFAULT_DIRECTOR);
}

const PARAM_KEYS = ['temperature', 'max_tokens', 'reasoning_effort', 'extra', 'protocol'];

export async function saveDirector(db, body) {
  const model_id = str(body.model_id, 200);
  if (!/^[\w./:@-]+$/.test(model_id)) throw bad('Enter the exact model ID from iCreat');
  const params = Object.fromEntries(PARAM_KEYS.filter((k) => body.params?.[k] !== undefined && body.params[k] !== '').map((k) => [k, body.params[k]]));
  if (params.extra && typeof params.extra === 'string') { try { params.extra = JSON.parse(params.extra); } catch { throw bad('Extra parameters must be JSON'); } }
  const caps = body.caps && typeof body.caps === 'object' ? Object.fromEntries(['tools', 'json', 'streaming', 'reasoning', 'vision', 'context'].filter((k) => k in body.caps).map((k) => [k, body.caps[k]])) : {};
  const existing = await first(db, 'SELECT * FROM directors WHERE model_id = ?', model_id);
  await run(db, `INSERT INTO directors (model_id, label, provider, caps, params, status, notes, hidden, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(model_id) DO UPDATE SET label = excluded.label, provider = excluded.provider, caps = excluded.caps, params = excluded.params, notes = excluded.notes, hidden = 0, updated_at = excluded.updated_at`,
    model_id, str(body.label, 120) || existing?.label || model_id, str(body.provider, 80) || existing?.provider || '',
    JSON.stringify({ ...parse(existing?.caps, {}), ...caps }), JSON.stringify({ ...parse(existing?.params, {}), ...params }),
    existing?.status || 'untested', str(body.notes, 1000), now());
  return getDirector(db, model_id);
}

export async function testDirector(env, db, modelId) {
  const director = await getDirector(db, modelId);
  const report = await probeDirector(icreat(env), modelId, director?.model_id === modelId ? director.protocol : 'openai');
  const caps = { json: report.json, tools: report.tools };
  const status = report.reachable ? 'tested' : 'unreachable';
  const existing = await first(db, 'SELECT * FROM directors WHERE model_id = ?', modelId);
  await run(db, `INSERT INTO directors (model_id, label, caps, params, status, tested_at, test_report, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(model_id) DO UPDATE SET caps = ?, status = ?, tested_at = ?, test_report = ?, updated_at = ?`,
    modelId, modelId, JSON.stringify(caps), '{}', status, now(), JSON.stringify(report), now(),
    JSON.stringify({ ...parse(existing?.caps, {}), ...caps }), status, now(), JSON.stringify(report), now());
  return { report, director: await getDirector(db, modelId) };
}

export async function hideDirector(db, modelId) {
  await run(db, `INSERT INTO directors (model_id, hidden, updated_at) VALUES (?, 1, ?) ON CONFLICT(model_id) DO UPDATE SET hidden = 1`, modelId, now());
}

// Best effort: iCreat does not document a model-list endpoint, so failure here is expected and harmless.
export async function discover(env) {
  try {
    const data = await icreat(env).listModels();
    const ids = (data?.data || data?.models || []).map((m) => m?.id || m?.model || m).filter((x) => typeof x === 'string');
    return { ok: true, ids, note: 'Returned by GET /v1/models, which iCreat does not document.' };
  } catch (e) {
    return { ok: false, ids: [], note: `No model list available from the API (${e.message}). Add models by ID instead.` };
  }
}
