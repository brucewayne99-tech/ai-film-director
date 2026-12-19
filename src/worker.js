import { HttpError, json, readJson, bad, str } from './lib/http.js';
import { ensureSchema, all, first, schemaVersion } from './lib/db.js';
import { login, requireAuth } from './lib/auth.js';
import { allModels, SYNCED } from './catalog/models.js';
import { controlsFor } from './catalog/adapters.js';
import { loadProject } from './lib/store.js';
import * as P from './routes/projects.js';
import * as D from './routes/directors.js';
import { createJob, refreshJob, pollActiveJobs, retryStore, diagnoseJob, jobAttempts, attachTask } from './routes/jobs.js';
import * as E from './routes/episodes.js';
import * as M from './routes/money.js';
import * as S from './routes/studio.js';
import * as H from './routes/history.js';
import * as CFG from './director/config.js';
import { upload, serve } from './routes/media.js';
import { sessionCookie, clearCookie } from './lib/media-auth.js';
import { DEFAULT_DIRECTOR } from './director/registry.js';
import * as INTEL from './routes/intelligence.js';
import * as ENGINE from './knowledge/engine.js';
import * as PROD from './routes/productions.js';
import { tickActive } from './production/orchestrator.js';

const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
  routes.push({ method, re, keys, handler, ...opts });
};

const needDb = (env) => { if (!env.DB) throw bad('Database (D1 binding DB) is not configured. See README: Cloudflare setup.', 503); return env.DB; };
const project = async (db, id) => { const p = await loadProject(db, id); if (!p) throw bad('Project not found', 404); return p; };

route('GET', '/api/health', async ({ env }) => ({
  ok: true, service: 'AI Film Director Studio', version: 'studio-v2.2', schema: schemaVersion(),
  secrets: Boolean(env.ICREAT_API_KEY && env.APP_PASSWORD), database: Boolean(env.DB), media: Boolean(env.MEDIA),
}), { open: true });
route('POST', '/api/login', async ({ env, request, body }) => {
  const token = await login(request, env, env.DB, body.password);
  return json({ token }, 200, { 'set-cookie': sessionCookie(token, request) });
}, { open: true });
// Sets the media cookie for a session that signed in before private media existed.
route('POST', '/api/session', async ({ request }) => {
  const token = (request.headers.get('authorization') || '').slice(7);
  return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token, request) });
});
route('POST', '/api/logout', async () => json({ ok: true }, 200, { 'set-cookie': clearCookie() }), { open: true });

route('GET', '/api/catalog', async ({ env }) => {
  const checks = env.DB ? Object.fromEntries((await H.modelChecks(env.DB)).map((c) => [c.model_id, c])) : {};
  return {
    synced: SYNCED,
    source: 'iCreat documentation (icreat.ai/hub/docs). iCreat does not document an account model-list endpoint.',
    models: allModels().map((m) => {
      const check = checks[m.id] || null;
      // Verification comes only from real results in this Studio: a stored output proves the model works.
      const verification = m.status === 'listed' || !m.family ? 'unavailable' : check?.successes ? 'verified' : m.status === 'ready' ? 'documented' : 'experimental';
      return { ...m, controls: controlsFor(m), check, verification, liveVerified: Boolean(check?.successes) };
    }),
  };
});

route('GET', '/api/directors', async ({ env }) => ({ directors: await D.listDirectors(env.DB), default: DEFAULT_DIRECTOR }));
route('POST', '/api/directors', async ({ env, body }) => ({ director: await D.saveDirector(needDb(env), body) }));
route('POST', '/api/directors/test', async ({ env, body }) => D.testDirector(env, needDb(env), str(body.model_id, 200)));
route('POST', '/api/directors/hide', async ({ env, body }) => { await D.hideDirector(needDb(env), str(body.model_id, 200)); return { ok: true }; });
route('GET', '/api/directors/discover', async ({ env }) => D.discover(env));

route('GET', '/api/projects', async ({ env }) => ({ projects: await P.listProjects(needDb(env)) }));
route('POST', '/api/projects', async ({ env, body }) => P.createProject(needDb(env), body));
route('GET', '/api/projects/:id', async ({ env, p }) => {
  const b = await project(needDb(env), p.id);
  return { ...b, episodes: await E.listEpisodes(env.DB, p.id), modes: await S.getModes(env.DB, p.id) };
});
route('PATCH', '/api/projects/:id', async ({ env, p, body }) => { await project(needDb(env), p.id); return P.updateProject(env.DB, p.id, body); });
route('DELETE', '/api/projects/:id', async ({ env, p }) => { await P.deleteProject(needDb(env), p.id); return { ok: true }; });
route('POST', '/api/projects/:id/director', async ({ env, p, body, origin }) => P.talkToDirector(env, needDb(env), p.id, body, origin), { bodyLimit: 60_000 });
route('POST', '/api/projects/:id/proposals/:pid', async ({ env, p, body, origin }) => {
  const result = await P.decide(env, needDb(env), p.id, p.pid, body.decision === 'reject' ? 'reject' : 'approve', origin, 'owner', body.edited);
  return { result, project: await loadProject(env.DB, p.id) };
});
route('POST', '/api/projects/:id/shots', async ({ env, p, body }) => P.addShot(needDb(env), p.id, body));
route('POST', '/api/projects/:id/shots/reorder', async ({ env, p, body }) => P.reorderShots(needDb(env), p.id, body.ids));
route('PATCH', '/api/projects/:id/shots/:sid', async ({ env, p, body }) => P.updateShot(needDb(env), p.id, p.sid, body));
route('DELETE', '/api/projects/:id/shots/:sid', async ({ env, p }) => P.deleteShot(needDb(env), p.id, p.sid));
route('POST', '/api/projects/:id/assets', async ({ env, p, body }) => P.addAsset(needDb(env), p.id, body));
route('PATCH', '/api/projects/:id/assets/:aid', async ({ env, p, body }) => P.updateAsset(needDb(env), p.id, p.aid, body));
route('PATCH', '/api/projects/:id/continuity/:cid', async ({ env, p, body }) => P.updateContinuity(needDb(env), p.id, p.cid, body));
route('PUT', '/api/projects/:id/timeline', async ({ env, p, body }) => P.saveTimeline(needDb(env), p.id, body.items));
route('GET', '/api/projects/:id/versions', async ({ env, p }) => ({ versions: await P.versions(needDb(env), p.id) }));
route('POST', '/api/projects/:id/versions/:vid/restore', async ({ env, p }) => P.restoreVersion(needDb(env), p.id, p.vid));
route('GET', '/api/projects/:id/costs', async ({ env, p }) => P.costReport(needDb(env), p.id));
route('POST', '/api/projects/:id/characters/:cid', async ({ env, p, body }) => P.linkCharacter(needDb(env), p.id, p.cid, body.link !== false));

route('GET', '/api/characters', async ({ env }) => ({ characters: await P.listCharacters(needDb(env)) }));
route('POST', '/api/characters', async ({ env, body }) => ({ character: await P.saveCharacter(needDb(env), body) }));
route('PATCH', '/api/characters/:id', async ({ env, p, body }) => ({ character: await P.saveCharacter(needDb(env), body, p.id) }));
route('GET', '/api/characters/:id/versions', async ({ env, p }) => ({ versions: await P.characterVersions(needDb(env), p.id) }));
route('POST', '/api/characters/:id/refs', async ({ env, p, body }) => ({ character: await P.addRef(needDb(env), p.id, body) }));
route('PATCH', '/api/refs/:id', async ({ env, p, body }) => ({ characters: await P.updateRef(needDb(env), p.id, body) }));

route('GET', '/api/assets', async ({ env, url }) => {
  const q = url.searchParams;
  const where = [], args = [];
  if (q.get('kind')) { where.push('a.kind = ?'); args.push(q.get('kind')); }
  if (q.get('project')) { where.push('a.project_id = ?'); args.push(q.get('project')); }
  where.push(q.get('hidden') === '1' ? 'a.deleted_at IS NOT NULL' : 'a.deleted_at IS NULL');
  if (q.get('favorite') === '1') where.push('a.favorite = 1');
  if (q.get('source') === 'generated') where.push('a.job_id IS NOT NULL');
  if (q.get('source') === 'uploaded') where.push('a.job_id IS NULL');
  if (q.get('q')) { where.push('(a.prompt LIKE ? OR a.model_id LIKE ? OR p.title LIKE ?)'); const t = `%${q.get('q').slice(0, 100)}%`; args.push(t, t, t); }
  const assets = q.get('source') === 'reference' ? [] : await all(needDb(env), `SELECT a.*, p.title AS project_title, j.cost_usd AS cost_usd FROM assets a
    LEFT JOIN projects p ON p.id = a.project_id LEFT JOIN jobs j ON j.id = a.job_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY a.created_at DESC LIMIT ? OFFSET ?`, ...args, Math.min(200, Number(q.get('limit')) || 120), Math.max(0, Number(q.get('offset')) || 0));
  const refs = !q.get('source') || q.get('source') === 'reference' ? await all(env.DB, `SELECT r.id, r.url, r.role, r.created_at, c.name AS character FROM character_refs r
    JOIN characters c ON c.id = r.character_id ${q.get('q') ? 'WHERE c.name LIKE ?' : ''} ORDER BY r.created_at DESC LIMIT 200`, ...(q.get('q') ? [`%${q.get('q').slice(0, 100)}%`] : [])) : [];
  return { assets, references: q.get('kind') && q.get('kind') !== 'image' ? [] : refs };
});
route('GET', '/api/history', async ({ env, url }) => H.history(needDb(env), url.searchParams));
route('GET', '/api/history/counts', async ({ env }) => H.historyCounts(needDb(env)));
route('PATCH', '/api/assets/:id', async ({ env, p, body }) => ({ asset: await H.updateAssetFlags(needDb(env), p.id, body) }));
route('POST', '/api/assets/:id/frames', async ({ env, p, body }) => H.saveFrame(needDb(env), p.id, body));
route('GET', '/api/limits', async ({ env }) => H.limits(needDb(env)));
route('PUT', '/api/limits', async ({ env, body }) => H.setLimits(needDb(env), body));
route('GET', '/api/jobs', async ({ env, url }) => {
  const pid = url.searchParams.get('project');
  return { jobs: pid ? await all(needDb(env), 'SELECT * FROM jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 200', pid) : await all(needDb(env), 'SELECT * FROM jobs ORDER BY created_at DESC LIMIT 200') };
});
route('POST', '/api/jobs', async ({ env, body, origin }) => createJob(env, needDb(env), {
  idemKey: body.idemKey, projectId: str(body.project_id, 40) || null, shotId: str(body.shot_id, 40) || null,
  mode: body.mode === 'director' ? 'director' : 'manual', modelId: str(body.model_id, 200), input: body.input || {}, origin,
  purpose: str(body.purpose, 40) || null, allowOverLimit: body.allowOverLimit === true,
}), { bodyLimit: 60_000 });
route('POST', '/api/jobs/:id/store', async ({ env, p }) => {
  const job = await first(needDb(env), 'SELECT * FROM jobs WHERE id = ?', p.id);
  if (!job) throw bad('Job not found', 404);
  return { job: await retryStore(env, env.DB, job) };
});
// Free: re-reads the task result and tests every file link. Never submits a generation.
route('POST', '/api/jobs/:id/diagnose', async ({ env, p }) => {
  const job = await first(needDb(env), 'SELECT * FROM jobs WHERE id = ?', p.id);
  if (!job) throw bad('Job not found', 404);
  return { report: await diagnoseJob(env, env.DB, job), job: await first(env.DB, 'SELECT * FROM jobs WHERE id = ?', p.id) };
});
route('GET', '/api/jobs/:id', async ({ env, p }) => {
  const job = await first(needDb(env), 'SELECT * FROM jobs WHERE id = ?', p.id);
  if (!job) throw bad('Job not found', 404);
  return { job, attempts: await jobAttempts(env.DB, p.id), outputs: await all(env.DB, 'SELECT * FROM job_outputs WHERE job_id = ? ORDER BY output_index', p.id) };
});
route('POST', '/api/jobs/:id/attach-task', async ({ env, p, body }) => {
  const job = await first(needDb(env), 'SELECT * FROM jobs WHERE id = ?', p.id);
  if (!job) throw bad('Job not found', 404);
  return { job: await attachTask(env.DB, job, body.task_id) };
});

// Studio modes and Director prompt help (AI Director mode only)
route('GET', '/api/modes', async ({ env, url }) => S.getModes(needDb(env), url.searchParams.get('project')));
route('PUT', '/api/modes', async ({ env, body }) => S.setMode(needDb(env), str(body.project_id, 40) || null, body.kind, body.mode, body.director));
route('POST', '/api/studio/assist', async ({ env, body }) => ENGINE.assist(env, needDb(env), body));

// Director configuration
route('GET', '/api/director-config', async ({ env, url }) => {
  const scope = url.searchParams.get('scope');
  const project = url.searchParams.get('project'), model = url.searchParams.get('model');
  return {
    defaults: { sections: CFG.DEFAULT_SECTIONS, spicy: CFG.DEFAULT_SPICY, version: CFG.DEFAULTS_VERSION },
    locked: CFG.LOCKED_CORE,
    custom: scope ? await CFG.getRow(needDb(env), CFG.checkScope(scope)) : null,
    effective: await CFG.effectiveConfig(needDb(env), project, model),
  };
});
route('PUT', '/api/director-config', async ({ env, body }) => ({ custom: await CFG.saveRow(needDb(env), CFG.checkScope(body.scope), body) }), { bodyLimit: 400_000 });
route('DELETE', '/api/director-config', async ({ env, url }) => { await CFG.resetRow(needDb(env), url.searchParams.get('scope')); return { ok: true }; });
route('GET', '/api/director-config/export', async ({ env }) => CFG.exportAll(needDb(env)));
route('POST', '/api/director-config/import', async ({ env, body }) => CFG.importAll(needDb(env), body), { bodyLimit: 2_000_000 });

// Episodes and clips
route('GET', '/api/projects/:id/episodes', async ({ env, p }) => ({ episodes: await E.listEpisodes(needDb(env), p.id) }));
route('POST', '/api/projects/:id/episodes', async ({ env, p, body }) => { await project(needDb(env), p.id); return E.createEpisode(env.DB, p.id, body); });
route('GET', '/api/episodes/:eid', async ({ env, p }) => E.getEpisode(needDb(env), p.eid));
route('PATCH', '/api/episodes/:eid', async ({ env, p, body }) => E.updateEpisode(needDb(env), p.eid, body));
route('DELETE', '/api/episodes/:eid', async ({ env, p }) => { await E.deleteEpisode(needDb(env), p.eid); return { ok: true }; });
route('POST', '/api/episodes/:eid/clips', async ({ env, p, body }) => E.addClip(needDb(env), p.eid, body));
route('PATCH', '/api/clips/:cid', async ({ env, p, body }) => E.updateClip(needDb(env), p.cid, body));
route('POST', '/api/clips/:cid/move', async ({ env, p, body }) => E.moveClip(needDb(env), p.cid, Number(body.dir) < 0 ? -1 : 1));
route('DELETE', '/api/clips/:cid', async ({ env, p }) => E.deleteClip(needDb(env), p.cid));
route('PUT', '/api/episodes/:eid/order', async ({ env, p, body }) => E.reorderClips(needDb(env), p.eid, body.ids));
route('POST', '/api/episodes/:eid/scenes', async ({ env, p, body }) => E.saveScene(needDb(env), p.eid, body));
route('PATCH', '/api/episodes/:eid/scenes/:sid', async ({ env, p, body }) => E.saveScene(needDb(env), p.eid, body, p.sid));
route('DELETE', '/api/episodes/:eid/scenes/:sid', async ({ env, p }) => E.deleteScene(needDb(env), p.eid, p.sid));
route('POST', '/api/episodes/:eid/exports', async ({ env, p, body }) => E.saveExport(needDb(env), p.eid, body));
// Free: shows what a clip generation would send (continuity, references) without sending it.
route('GET', '/api/clips/:cid/plan', async ({ env, p }) => {
  const plan = await E.planClip(needDb(env), p.cid);
  return { input: plan.input, continuity: plan.continuity, firstFrameSource: plan.firstFrameSource, references: plan.references, notes: plan.notes, model: plan.model?.id || null };
});
route('POST', '/api/clips/:cid/generate', async ({ env, p, body, origin }) => E.generateClip(env, needDb(env), p.cid, body, origin));

// Pricing and spending
route('GET', '/api/pricing', async ({ env }) => ({ overrides: await M.listOverrides(needDb(env)) }));
route('PUT', '/api/pricing/:model', async ({ env, p, body }) => ({ override: await M.setOverride(needDb(env), p.model, body) }));
route('DELETE', '/api/pricing/:model', async ({ env, p }) => { await M.deleteOverride(needDb(env), p.model); return { ok: true }; });
route('GET', '/api/spending', async ({ env, url }) => M.spending(needDb(env), url.searchParams.get('project')));
route('POST', '/api/jobs/:id/refresh', async ({ env, p, ctx }) => {
  const job = await first(needDb(env), 'SELECT * FROM jobs WHERE id = ?', p.id);
  if (!job) throw bad('Job not found', 404);
  return { job: await refreshJob(env, env.DB, ctx, job) };
});
route('POST', '/api/media', async ({ env, request }) => upload(request, env), { raw: true });

// Director Intelligence: knowledge, references, compose/compile, critic, feedback, preferences.
INTEL.register(route, needDb);
// Story-to-Film productions.
PROD.register(route, needDb);

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/media/')) return serve(request, env, url.pathname.slice(7));
  if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  try {
    const r = routes.find((x) => x.method === request.method && x.re.test(url.pathname));
    if (!r) throw bad(routes.some((x) => x.re.test(url.pathname)) ? 'Method not allowed' : 'Not found', routes.some((x) => x.re.test(url.pathname)) ? 405 : 404);
    if (!r.open && (!env.ICREAT_API_KEY || !env.APP_PASSWORD)) throw bad('Add ICREAT_API_KEY and APP_PASSWORD as Worker secrets in Cloudflare.', 503);
    await ensureSchema(env.DB);
    if (!r.open) await requireAuth(request, env);
    const m = url.pathname.match(r.re);
    const p = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
    const body = r.raw || ['GET', 'DELETE'].includes(request.method) ? {} : await readJson(request, r.bodyLimit);
    const out = await r.handler({ env, ctx, request, url, p, body, origin: url.origin });
    return out instanceof Response ? out : json(out);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    const status = e.status >= 400 ? 502 : 500;
    console.log('Unhandled', e.stack || e.message);
    return json({ error: e.message || 'Server error' }, status);
  }
}

export default {
  fetch: handle,
  async scheduled(_event, env, ctx) {
    if (!env.DB || !env.ICREAT_API_KEY) return;
    await ensureSchema(env.DB);
    ctx.waitUntil(pollActiveJobs(env, env.DB, ctx).then(() => tickActive(env, env.DB)));
  },
};
