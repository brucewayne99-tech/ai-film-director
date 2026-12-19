// Story-to-Film orchestrator. A production is a persistent state machine stored in D1:
//   draft → planned → references (generate + approve) → ready → producing → review → assembling → complete
// Every paid step is gated: references need an approved reference budget, video needs an approved production
// budget and policy. Each provider job has a deterministic idempotency key (prod:<id>:ref:<key>:v<n>,
// prod:<id>:shot:<key>:a<n>), so a resumed or repeated tick can never submit the same paid job twice.
// A result that fails to download is retried by the existing storage retry, never by a new generation.
import { all, first, run, parse } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { bad, str, oneOf } from '../lib/http.js';
import { icreat } from '../lib/icreat.js';
import { getModel } from '../catalog/models.js';
import { controlsFor } from '../catalog/adapters.js';
import { estimateUSD } from '../catalog/estimate.js';
import { createJob, refreshJob } from '../routes/jobs.js';
import { createEpisode } from '../routes/episodes.js';
import { getDirector } from '../routes/directors.js';
import { recordUsage } from '../routes/projects.js';
import { effectiveConfig, systemPrompt } from '../director/config.js';
import { strategyFor, directorCall } from '../director/adapter.js';
import { retrieve, contextBlock, activePreferences } from '../knowledge/retrieve.js';
import { jobInput, modelProfile } from '../knowledge/compiler.js';
import { finishPrompt, specWords } from '../knowledge/engine.js';
import { analyzeScene, directPhotography } from '../knowledge/photo.js';
import { getModes } from '../routes/studio.js';
import { impliedLook, regionalize } from '../knowledge/looks.js';
import { loadProject } from '../lib/store.js';

// The Director this project uses (Movie maker choice, else the project's), so every call goes to the same model.
async function projectDirector(db, prod) {
  const modes = await getModes(db, prod.project_id).catch(() => null);
  const p = await first(db, 'SELECT director_model FROM projects WHERE id = ?', prod.project_id).catch(() => null);
  return getDirector(db, modes?.directors?.video || p?.director_model || null);
}

// Same adaptive photography engine as the Studio: fills camera, light, skin and body detail the plan left open,
// per shot, so each shot gets its own plausible setup and skin wording does not repeat.
const photograph = (spec, kind, seed) => directPhotography(spec, analyzeScene(spec.intent || '', spec, { kind }), { locks: spec.locks || [], seed }).spec;
import { patchSpec, normalizeSpec } from '../knowledge/spec.js';
import { critique } from '../knowledge/critic.js';
import { recordFeedback } from '../knowledge/feedback.js';
import { selectExperts, expertsPrompt } from '../knowledge/experts.js';
import { PLAN_SCHEMA, normalizePlan, directShots, allocateDurations, requiredRefs, dependencyGraph, shotRefKeys, shotSpec, refSpec } from './plan.js';

const ACTIVE_JOB = ['queued', 'submitted', 'processing', 'storing'];
const DEFAULT_POLICY = { max_retries: 1, concurrency: 2, allow_unknown_price: false, resolution: null, aspect: '16:9', audio: false, first_frames: false };

async function event(db, pid, kind, message, data = null) {
  await run(db, 'INSERT INTO production_events (id, production_id, kind, message, data, created_at) VALUES (?, ?, ?, ?, ?, ?)', uid('pev_'), pid, kind, String(message).slice(0, 500), data ? JSON.stringify(data).slice(0, 4000) : null, now());
}
async function load(db, id) {
  const p = await first(db, 'SELECT * FROM productions WHERE id = ?', id);
  if (!p) throw bad('Production not found', 404);
  return { ...p, plan: parse(p.plan, null), policy: { ...DEFAULT_POLICY, ...parse(p.policy, {}) } };
}
const setProd = (db, id, fields) => {
  const keys = Object.keys(fields);
  return run(db, `UPDATE productions SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map((k) => (fields[k] && typeof fields[k] === 'object' ? JSON.stringify(fields[k]) : fields[k])), now(), id);
};
// Latest version of each reference.
async function latestRefs(db, pid) {
  const rows = await all(db, 'SELECT * FROM production_refs WHERE production_id = ? ORDER BY ref_key, version', pid);
  const map = new Map();
  for (const r of rows) map.set(r.ref_key, { ...r, spec: parse(r.spec, null), depends_on: parse(r.depends_on, []), stale: Boolean(r.stale) });
  return { latest: [...map.values()], all: rows.map((r) => ({ ...r, spec: undefined })) };
}
const shotRows = async (db, pid) => (await all(db, 'SELECT * FROM production_shots WHERE production_id = ? ORDER BY position', pid))
  .map((s) => ({ ...s, data: parse(s.data, {}), ref_keys: parse(s.ref_keys, []), qc: parse(s.qc, null), stale: Boolean(s.stale) }));

// Money committed by this production's jobs: actual cost when known, else the estimate. A job that failed before
// the provider accepted it costs nothing; a provider-side failure is counted (conservative).
async function committed(db, pid) {
  const r = await first(db, `SELECT SUM(COALESCE(cost_usd, estimate_usd, 0)) usd, SUM(CASE WHEN cost_usd IS NULL AND estimate_usd IS NULL THEN 1 ELSE 0 END) unknown,
    SUM(CASE WHEN purpose = 'reference' THEN COALESCE(cost_usd, estimate_usd, 0) ELSE 0 END) refs_usd,
    SUM(CASE WHEN status = 'completed' THEN COALESCE(cost_usd, estimate_usd, 0) ELSE 0 END) done_usd
    FROM jobs WHERE idem_key LIKE ? AND (status != 'failed' OR provider_task_id IS NOT NULL)`, `prod:${pid}:%`);
  return { usd: r?.usd || 0, unknown: r?.unknown || 0, refs_usd: r?.refs_usd || 0, done_usd: r?.done_usd || 0 };
}

export async function createProduction(db, body) {
  const projectId = str(body.project_id, 40);
  if (!projectId || !(await first(db, 'SELECT id FROM projects WHERE id = ?', projectId))) throw bad('Open a project first');
  const story = str(body.story, 6000);
  if (story.length < 10) throw bad('Write the story idea first');
  const video = getModel(str(body.video_model, 200));
  const image = getModel(str(body.image_model, 200));
  if (!video || video.status === 'listed' || !video.tasks.some((t) => t.includes('video'))) throw bad('Choose an integrated video model');
  if (!image || image.status === 'listed' || !image.tasks.some((t) => t.includes('image'))) throw bad('Choose an integrated image model for references');
  const target = Math.max(5, Math.min(600, Math.round(Number(body.target_seconds) || 20)));
  const id = uid('prod_');
  const policy = { ...DEFAULT_POLICY, ...(body.policy && typeof body.policy === 'object' ? pickPolicy(body.policy) : {}) };
  if (policy.resolution) policy.resolution = fitResolution(policy.resolution, modelProfile(video).resolutions).value;
  await run(db, `INSERT INTO productions (id, project_id, title, story, target_seconds, video_model, image_model, status, stage, policy, spent_usd, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', 'Story saved', ?, 0, ?, ?)`, id, projectId, str(body.title, 120) || story.slice(0, 60), story, target, video.id, image.id, JSON.stringify(policy), now(), now());
  await event(db, id, 'created', `Production created: ${target}s with ${video.name}; references with ${image.name}.`);
  return view(db, id);
}
// Matches the owner's quality choice (480p, 720p, 1080p…) to what this video model documents; the nearest
// documented value is used when the exact one is not offered.
export function fitResolution(want, list = []) {
  if (!want || !list.length) return { value: list.includes(want) ? want : null, note: '' };
  const exact = list.find((r) => r.toLowerCase() === String(want).toLowerCase());
  if (exact) return { value: exact, note: '' };
  const n = (r) => Number((String(r).match(/\d+/) || [0])[0]) * (/k$/i.test(r) ? 540 : 1);
  const best = list.reduce((a, b) => (Math.abs(n(b) - n(want)) < Math.abs(n(a) - n(want)) ? b : a));
  return { value: best, note: `${want} is not offered by this model; using ${best}.` };
}

// Video quality for the clips not yet made. Already generated clips keep their quality.
export async function updateSettings(db, id, body) {
  const prod = await load(db, id);
  if (prod.status === 'complete') throw bad('This film is finished', 409);
  const policy = { ...prod.policy };
  let note = '';
  if (body.resolution !== undefined) {
    const list = modelProfile(prod.video_model).resolutions;
    const f = fitResolution(str(body.resolution, 20), list);
    if (!f.value) throw bad('This video model has no documented resolution choices');
    policy.resolution = f.value; note = f.note;
    await event(db, id, 'settings', `Video quality set to ${f.value}${['producing', 'review'].includes(prod.status) ? ' for clips not made yet' : ''}.${note ? ` ${note}` : ''}`);
  }
  if (body.image_model !== undefined) {
    const m = getModel(str(body.image_model, 200));
    if (!m || m.status === 'listed' || !m.tasks.some((t) => t.includes('image'))) throw bad('Choose an integrated image model for references');
    await setProd(db, id, { image_model: m.id });
    // References not approved yet use the new model for their next take; approved ones stay as they are.
    await run(db, "UPDATE production_refs SET model_id = ?, updated_at = ? WHERE production_id = ? AND status NOT IN ('approved', 'superseded', 'generating')", m.id, now(), id);
    await event(db, id, 'settings', `Reference image model set to ${m.name}.`);
  }
  await setProd(db, id, { policy });
  return { ...(await view(db, id)), note };
}

function pickPolicy(p) {
  const out = {};
  if (p.max_retries !== undefined) out.max_retries = Math.max(0, Math.min(3, Math.round(Number(p.max_retries) || 0)));
  if (p.concurrency !== undefined) out.concurrency = Math.max(1, Math.min(4, Math.round(Number(p.concurrency) || 1)));
  if (p.allow_unknown_price !== undefined) out.allow_unknown_price = Boolean(p.allow_unknown_price);
  if (p.resolution !== undefined) out.resolution = str(p.resolution, 20) || null;
  if (p.aspect !== undefined) out.aspect = str(p.aspect, 12) || '16:9';
  if (p.audio !== undefined) out.audio = Boolean(p.audio);
  if (p.first_frames !== undefined) out.first_frames = Boolean(p.first_frames);
  // The owner's chosen look and body for the main character (from the look picker or their own words).
  if (p.cast && typeof p.cast === 'object') out.cast = { look: str(p.cast.look, 1200), body: str(p.cast.body, 600) };
  return out;
}

const PLAN_CONTRACT = (experts) => `## Your job now
You are directing a short film from the owner's story idea. Produce a complete production plan: characters (adults, 21+), each character's wardrobe per scene, locations with layout and set dressing, key props, scenes, and a shot list in story order.
The owner may write in Arabic: understand it, and write the plan in English except names. When the owner asks for a Saudi/Gulf woman or a beautiful woman without describing her, make her glamorous and beautiful (the Studio applies a Gulf-aesthetic look to the main character), and keep wardrobe, makeup and settings polished and flattering.
Choose each shot's size, angle, movement, lens, lighting and composition to serve the story; one main action per shot; give each shot an importance (1 minor, 2 normal, 3 key beat) and a transition.
Describe faces only from the owner's words or in neutral, specific terms; never derive features from nationality or ethnicity. Use culture for wardrobe, places and objects.
## Expert checklist
${expertsPrompt(experts)}
## Output format
Reply with one JSON object: {"plan": ${PLAN_SCHEMA}, "explanation": "two sentences for the owner"}`;

// Asks the Director for a plan (or uses opts.planner in tests), then runs the shot and duration directors.
export async function planProduction(env, db, id, opts = {}) {
  const prod = await load(db, id);
  if (['producing', 'assembling', 'complete'].includes(prod.status)) throw bad('This production is already in production; edit shots instead of replanning.', 409);
  let raw, explanation = '';
  if (opts.planner) raw = await opts.planner(prod.story);
  else {
    // The project's own Director (Movie maker choice, else the project's Director), not the global default.
    const modes = await getModes(db, prod.project_id).catch(() => null);
    const bundle = await loadProject(db, prod.project_id).catch(() => null);
    const d = await getDirector(db, str(opts.director_model, 200) || modes?.directors?.video || bundle?.project.director_model || null);
    const cfg = await effectiveConfig(db, prod.project_id, d.model_id);
    const retrieval = await retrieve(db, prod.story, { kind: 'video', limit: 14 });
    const experts = selectExperts(retrieval.domains, 'video');
    const prefs = await activePreferences(db, prod.project_id);
    const video = modelProfile(prod.video_model);
    const context = [
      `Target length: ${prod.target_seconds}s. Video model: ${video.name}, clip length ${video.duration?.fixed ? `${video.duration.fixed}s fixed` : `${video.duration?.min}–${video.duration?.max}s`}, references per clip: ${video.maxRefs}.`,
      contextBlock({ entries: retrieval.entries, preferences: prefs }),
      bundle?.project.spicy && cfg.spicy ? `SPICY MODE (owner's instructions):\n${cfg.spicy}` : '',
      prod.policy.cast?.look || prod.policy.cast?.body ? `MAIN CHARACTER LOOK (owner's choice, use exactly as the identity${prod.policy.cast.body ? ' and body' : ''} of the main character):\n${[prod.policy.cast.look && `Face and hair: ${prod.policy.cast.look}`, prod.policy.cast.body && `Body: ${prod.policy.cast.body}`].filter(Boolean).join('\n')}` : '',
      `STORY IDEA:\n${prod.story}`,
      opts.notes ? `OWNER NOTES FOR THIS PLAN:\n${str(opts.notes, 2000)}` : '',
    ].filter(Boolean).join('\n\n');
    const strategy = strategyFor(d.caps) === 'json' && d.protocol !== 'anthropic' ? 'json' : 'text';
    const res = await directorCall(icreat(env), d, systemPrompt(cfg, PLAN_CONTRACT(experts)), [{ role: 'user', content: context }], { strategy });
    await recordUsage(db, prod.project_id, d, 'production_plan', res.usage).catch(() => {});
    const out = res.read();
    raw = out?.plan;
    explanation = String(out?.explanation || '').slice(0, 800);
  }
  if (!raw || !Array.isArray(raw.shots) || !raw.shots.length) throw bad('The Director did not return a shot list', 502);
  // The owner's look is applied to the main character exactly, whatever the Director wrote. Without one, a request
  // for a (beautiful) Saudi/Gulf woman gets a varied look from the diversity library (no fixed default face).
  const cast = prod.policy.cast;
  let lookNote = '';
  if (!cast?.look && Array.isArray(raw.characters) && raw.characters[0]) {
    const il = impliedLook(prod.story, prod.id);
    if (il?.age) raw.characters[0].age = il.age;
    if (il?.text) { raw.characters[0].identity = il.text; lookNote = il.why; }
    else if (il?.prefix && !/beautiful/i.test(raw.characters[0].identity || '')) { raw.characters[0].identity = `${il.prefix}${raw.characters[0].identity || ''}`; lookNote = il.why; }
  }
  if (cast && Array.isArray(raw.characters) && raw.characters[0]) {
    if (cast.look) raw.characters[0].identity = regionalize(cast.look, prod.story);
    if (cast.body) raw.characters[0].body = cast.body;
  }
  const r = await applyPlan(db, prod, raw, { replace: true });
  if (lookNote) await event(db, id, 'look', lookNote);
  await event(db, id, 'planned', `Plan ready: ${r.plan.scenes.length} scenes, ${r.plan.shots.filter((s) => !s.skipped).length} shots, ${r.refsNeeded} references.`, { notes: r.notes });
  return { ...(await view(db, id)), explanation, planNotes: r.notes, shotReasons: r.reasons };
}

// Validates and stores a plan (from the Director or the owner's edits) and syncs reference and shot rows.
// Approved references whose definition changed become stale, and so does everything that depends on them.
async function applyPlan(db, prod, raw, { replace = false } = {}) {
  const { plan, notes } = normalizePlan(raw);
  const { reasons } = directShots(plan);
  const video = modelProfile(prod.video_model);
  const durations = allocateDurations(plan, prod.target_seconds, video.duration);
  plan.timeline = durations.timeline;
  plan.duration_warnings = durations.warnings;
  const policy = prod.policy;
  const needed = requiredRefs(plan, { firstFrames: policy.first_frames && video.firstFrame });
  const { latest } = await latestRefs(db, prod.id);
  const byKey = new Map(latest.map((r) => [r.ref_key, r]));
  const t = now();
  const staleKeys = new Set();
  const graph = dependencyGraph(plan, needed);
  for (const n of needed) {
    const spec = refSpec(plan, n, []);
    const specText = JSON.stringify({ ...spec, references: [] });
    const row = byKey.get(n.ref_key);
    if (!row) {
      await run(db, `INSERT INTO production_refs (id, production_id, ref_key, kind, subject, label, spec, model_id, status, version, depends_on, stale, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 1, ?, 0, ?, ?)`, uid('pref_'), prod.id, n.ref_key, n.kind, n.subject, n.label, specText, prod.image_model, JSON.stringify(n.depends_on), t, t);
    } else if (JSON.stringify({ ...(row.spec || {}), references: [] }) !== specText) {
      await run(db, 'UPDATE production_refs SET spec = ?, label = ?, depends_on = ?, stale = CASE WHEN status = \'approved\' THEN 1 ELSE stale END, updated_at = ? WHERE id = ?', specText, n.label, JSON.stringify(n.depends_on), t, row.id);
      if (row.status === 'approved') { staleKeys.add(n.ref_key); for (const k of graph.affected(n.ref_key)) staleKeys.add(k); }
    }
  }
  const refKeys = new Set(needed.map((n) => n.ref_key));
  const shots = await shotRows(db, prod.id);
  const shotByKey = new Map(shots.map((s) => [s.shot_key, s]));
  for (const [i, s] of plan.shots.entries()) {
    const keys = shotRefKeys(plan, s, refKeys);
    const row = shotByKey.get(s.key);
    const data = { ...s, prompt_override: row?.data?.prompt_override || null };
    if (!row) {
      await run(db, `INSERT INTO production_shots (id, production_id, shot_key, position, scene_key, data, seconds, ref_keys, status, attempts, stale, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`, uid('psh_'), prod.id, s.key, i, s.scene, JSON.stringify(data), s.seconds, JSON.stringify(keys), s.skipped ? 'skipped' : 'planned', t, t);
    } else {
      const changed = JSON.stringify({ ...row.data, prompt_override: null, seconds: null }) !== JSON.stringify({ ...data, prompt_override: null, seconds: null }) || row.seconds !== s.seconds;
      const hasTake = Boolean(row.asset_id);
      await run(db, 'UPDATE production_shots SET position = ?, scene_key = ?, data = ?, seconds = ?, ref_keys = ?, status = ?, stale = ?, updated_at = ? WHERE id = ?',
        i, s.scene, JSON.stringify(data), s.seconds, JSON.stringify(keys), s.skipped ? 'skipped' : row.status === 'skipped' ? 'planned' : row.status,
        (hasTake && (changed || staleKeys.has(`shot:${s.key}`))) || row.stale ? 1 : 0, t, row.id);
    }
  }
  const planKeys = new Set(plan.shots.map((s) => s.key));
  for (const s of shots) if (!planKeys.has(s.shot_key)) await run(db, "UPDATE production_shots SET status = 'removed', updated_at = ? WHERE id = ?", t, s.id);
  for (const k of staleKeys) if (k.startsWith('shot:')) await run(db, 'UPDATE production_shots SET stale = 1 WHERE production_id = ? AND shot_key = ? AND asset_id IS NOT NULL', prod.id, k.slice(5));
  for (const k of staleKeys) if (!k.startsWith('shot:')) await run(db, "UPDATE production_refs SET stale = 1 WHERE production_id = ? AND ref_key = ? AND status = 'approved'", prod.id, k);
  const status = ['draft', 'planned', 'references', 'ready'].includes(prod.status) || replace ? 'planned' : prod.status;
  await setProd(db, prod.id, { plan, status: ['producing', 'review'].includes(prod.status) ? prod.status : status, stage: 'Plan ready: review it, then create the references' });
  if (staleKeys.size) await event(db, prod.id, 'stale', `Plan change affects ${staleKeys.size} approved item(s); they are marked for regeneration.`, [...staleKeys]);
  return { plan, notes: [...notes, ...durations.warnings], reasons, refsNeeded: needed.length };
}

// Owner edits to the plan (characters, wardrobe, shots, durations…).
export async function updatePlan(db, id, body) {
  const prod = await load(db, id);
  if (!prod.plan) throw bad('Plan the production first');
  const next = body.plan && typeof body.plan === 'object' ? body.plan : prod.plan;
  if (body.target_seconds) await setProd(db, id, { target_seconds: Math.max(5, Math.min(600, Math.round(Number(body.target_seconds)))) });
  if (body.policy) await setProd(db, id, { policy: { ...prod.policy, ...pickPolicy(body.policy) } });
  const fresh = await load(db, id);
  const r = await applyPlan(db, fresh, next);
  await event(db, id, 'plan_edit', 'Plan edited by the owner.');
  return { ...(await view(db, id)), planNotes: r.notes };
}

// Cost preview. Unknown prices are reported as unknown, never guessed.
export async function costPreview(db, prod, refs, shots) {
  const image = getModel(prod.image_model), video = getModel(prod.video_model);
  const ovr = async (m) => first(db, 'SELECT * FROM pricing WHERE model_id = ?', m);
  const io = await ovr(image.id), vo = await ovr(video.id);
  const vprof = modelProfile(video);
  const res = prod.policy.resolution || (vprof.resolutions.includes('720p') ? '720p' : vprof.resolutions.includes('720P') ? '720P' : vprof.resolutions[0]);
  const items = [];
  for (const r of refs.filter((x) => x.status !== 'approved' || x.stale)) {
    const c = r.spec ? (await finishPrompt(db, { kind: 'image', spec: photograph(normalizeSpec(r.spec, { kind: 'image' }).spec, 'image', r.ref_key), model: image })).compiled : null;
    items.push({ type: 'reference', key: r.ref_key, label: r.label, usd: estimateUSD(image, { size: c?.settings.size, aspect: c?.settings.aspect }, io) });
  }
  for (const s of shots.filter((x) => !['skipped', 'removed', 'accepted'].includes(x.status) || x.stale)) {
    items.push({ type: 'clip', key: s.shot_key, label: `${s.shot_key} · ${s.seconds}s`, usd: estimateUSD(video, { duration: s.seconds, resolution: res }, vo) });
  }
  const known = items.filter((i) => i.usd != null);
  const refsUsd = known.filter((i) => i.type === 'reference').reduce((n, i) => n + i.usd, 0);
  const clipsUsd = known.filter((i) => i.type === 'clip').reduce((n, i) => n + i.usd, 0);
  const clipCount = items.filter((i) => i.type === 'clip').length;
  const avgClip = clipCount ? clipsUsd / Math.max(1, known.filter((i) => i.type === 'clip').length) : 0;
  const allowance = avgClip * Math.min(clipCount, Math.ceil(clipCount * 0.25)) * Math.max(1, prod.policy.max_retries);
  const spent = await committed(db, prod.id);
  const unknown = items.filter((i) => i.usd == null).length;
  return {
    items, references_usd: +refsUsd.toFixed(3), clips_usd: +clipsUsd.toFixed(3), regeneration_allowance_usd: +allowance.toFixed(3),
    audio: video.tasks && controlsFor(video)?.audio ? (prod.policy.audio ? 'included in the clip price when the model generates audio (as documented); no separate audio cost estimated' : 'off') : 'this model has no audio option',
    total_usd: +(refsUsd + clipsUsd + allowance).toFixed(3), unknown_items: unknown,
    note: unknown ? `${unknown} item(s) have no published price, so the total is incomplete. Set a price in Settings → Limits & prices to include them.` : 'Estimates from published iCreat prices or your overrides; the provider bills the actual cost.',
    resolution: res, resolutions: vprof.resolutions, budget_usd: prod.budget_usd, refs_budget_usd: prod.policy.refs_budget_usd ?? null,
    committed_usd: +spent.usd.toFixed(3), spent_completed_usd: +spent.done_usd.toFixed(3), remaining_usd: prod.budget_usd != null ? +(prod.budget_usd - spent.usd).toFixed(3) : null,
  };
}

// Whole production state for the workspace.
export async function view(db, id) {
  const prod = await load(db, id);
  const { latest, all: history } = await latestRefs(db, id);
  const shots = await shotRows(db, id);
  const events = await all(db, 'SELECT * FROM production_events WHERE production_id = ? ORDER BY created_at DESC LIMIT 60', id);
  const cost = await costPreview(db, prod, latest, shots);
  const graph = prod.plan ? dependencyGraph(prod.plan, latest.map((r) => ({ ref_key: r.ref_key, depends_on: r.depends_on }))) : null;
  const refsReady = latest.length > 0 && latest.every((r) => r.status === 'approved' && !r.stale);
  const live = shots.filter((s) => !['skipped', 'removed'].includes(s.status));
  return {
    production: { ...prod, plan: undefined }, plan: prod.plan, refs: latest, ref_history: history, shots, events, cost,
    graph: graph && { edges: graph.edges },
    summary: {
      refs_total: latest.length, refs_approved: latest.filter((r) => r.status === 'approved' && !r.stale).length, refs_ready: refsReady,
      refs_waiting: latest.filter((r) => r.status === 'review').length, refs_generating: latest.filter((r) => r.status === 'generating').length,
      shots_total: live.length, shots_accepted: live.filter((s) => s.status === 'accepted' && !s.stale).length,
      shots_generating: live.filter((s) => s.status === 'generating').length, shots_review: live.filter((s) => s.status === 'review').length,
      shots_failed: live.filter((s) => s.status === 'failed').length, stale: latest.filter((r) => r.stale).length + live.filter((s) => s.stale).length,
      seconds: live.reduce((n, s) => n + (s.seconds || 0), 0),
    },
  };
}

// ---- References -------------------------------------------------------------------------------------------

async function compiledRef(db, prod, ref, approved) {
  const image = getModel(ref.model_id || prod.image_model);
  const base = ref.spec || refSpec(prod.plan, ref, approved);
  // Fill reference images from approved refs this one depends on (identity first).
  const deps = approved.filter((a) => (ref.depends_on || []).includes(a.ref_key) && a.url);
  const roleOf = { face: 'identity', full_body: 'full_body', outfit: 'outfit', location: 'location', prop: 'prop' };
  const spec = photograph(normalizeSpec({ ...base, references: deps.map((a) => ({ role: roleOf[a.kind] || 'style', url: a.url, note: a.label })) }, { kind: 'image' }).spec, 'image', ref.ref_key);
  // Same engine as the Picture maker: the Visual Director checks and anchors the must-haves of this reference.
  const { compiled } = await finishPrompt(db, { kind: 'image', request: specWords(base), spec, model: image, projectId: prod.project_id, compileOpts: { aspect: base.aspect } });
  if (ref.prompt) compiled.prompt = ref.prompt; // owner-edited prompt is sent unchanged
  return { image, compiled };
}

// Generates (or regenerates) references. Paid: needs confirm=true and an approved reference budget.
export async function generateRefs(env, db, id, body, origin) {
  const prod = await load(db, id);
  if (!prod.plan) throw bad('Plan the production first');
  if (body.confirm !== true) throw bad('Generating references uses iCreat credits. Confirm with the reference budget first.', 402, { code: 'needs_approval' });
  const budget = Number(body.budget_usd ?? prod.policy.refs_budget_usd);
  if (!(budget >= 0)) throw bad('Set a budget for references', 402, { code: 'needs_budget' });
  const policy = { ...prod.policy, refs_budget_usd: budget };
  await setProd(db, id, { policy, status: 'references', stage: 'Creating references' });
  const { latest } = await latestRefs(db, id);
  const approved = latest.filter((r) => r.status === 'approved' && !r.stale);
  const want = new Set(Array.isArray(body.ref_keys) && body.ref_keys.length ? body.ref_keys : latest.filter((r) => ['pending', 'rejected', 'failed'].includes(r.status) || r.stale).map((r) => r.ref_key));
  // Dependencies first: a reference waits until what it depends on is approved (identity before outfits/frames).
  const ready = latest.filter((r) => want.has(r.ref_key) && r.status !== 'generating' && (r.depends_on || []).every((k) => approved.some((a) => a.ref_key === k)));
  const waiting = latest.filter((r) => want.has(r.ref_key) && !ready.includes(r)).map((r) => r.ref_key);
  const submitted = [], held = [];
  for (const ref of ready) {
    let row = ref;
    if (ref.status === 'approved' || ref.status === 'rejected' || ref.status === 'failed' || ref.stale || ref.job_id) {
      // A new take is a new version; the earlier one stays in history.
      const nid = uid('pref_');
      await run(db, `INSERT INTO production_refs (id, production_id, ref_key, kind, subject, label, spec, prompt, model_id, status, version, parent_id, depends_on, stale, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, 0, ?, ?)`, nid, id, ref.ref_key, ref.kind, ref.subject, ref.label, JSON.stringify(ref.spec), ref.prompt || null, ref.model_id, ref.version + 1, ref.id, JSON.stringify(ref.depends_on), now(), now());
      row = { ...ref, id: nid, version: ref.version + 1, job_id: null };
    }
    const { image, compiled } = await compiledRef(db, prod, row, approved);
    const input = jobInput(compiled);
    const est = estimateUSD(image, input, await first(db, 'SELECT * FROM pricing WHERE model_id = ?', image.id));
    const spent = await committed(db, id);
    if (est == null && !policy.allow_unknown_price) { held.push({ ref_key: row.ref_key, reason: 'price unknown' }); continue; }
    if (spent.refs_usd + (est || 0) > budget + 1e-9) { held.push({ ref_key: row.ref_key, reason: 'reference budget reached' }); continue; }
    try {
      const { job } = await createJob(env, db, { idemKey: `prod:${id}:ref:${row.ref_key}:v${row.version}`, projectId: prod.project_id, mode: 'director', purpose: 'reference', modelId: image.id, input, origin, allowOverLimit: Boolean(body.allow_over_limit) });
      await run(db, "UPDATE production_refs SET status = ?, job_id = ?, prompt = ?, note = ?, updated_at = ? WHERE id = ?", job.status === 'failed' ? 'failed' : 'generating', job.id, compiled.prompt, job.status === 'failed' ? String(job.error || 'iCreat refused the request').slice(0, 300) : null, now(), row.id);
      submitted.push(row.ref_key);
    } catch (e) {
      if (e.status === 402) { held.push({ ref_key: row.ref_key, reason: e.message }); break; }
      throw e;
    }
  }
  await event(db, id, 'refs', `References: ${submitted.length} submitted${held.length ? `, ${held.length} held (${held[0].reason})` : ''}${waiting.length ? `, ${waiting.length} waiting for approved dependencies` : ''}.`, { submitted, held, waiting });
  return { ...(await view(db, id)), submitted, held, waiting };
}

// Owner decisions on a reference version.
export async function refAction(env, db, id, refId, body, opts = {}) {
  const prod = await load(db, id);
  const ref = await first(db, 'SELECT * FROM production_refs WHERE id = ? AND production_id = ?', refId, id);
  if (!ref) throw bad('Reference not found', 404);
  const action = oneOf(body.action, ['approve', 'reject', 'edit_prompt', 'revise', 'use_asset', 'set_model'], null);
  const t = now();
  if (action === 'approve') {
    if (!ref.url) throw bad('There is no image to approve yet');
    // Approving a new version invalidates what was built on the previous one.
    const prev = await first(db, "SELECT * FROM production_refs WHERE production_id = ? AND ref_key = ? AND status = 'approved' AND id != ?", id, ref.ref_key, ref.id);
    await run(db, "UPDATE production_refs SET status = 'superseded' WHERE production_id = ? AND ref_key = ? AND status = 'approved' AND id != ?", id, ref.ref_key, ref.id);
    await run(db, "UPDATE production_refs SET status = 'approved', stale = 0, updated_at = ? WHERE id = ?", t, ref.id);
    if (prev) await markAffected(db, prod, ref.ref_key);
    await recordFeedback(db, { project_id: prod.project_id, decision: 'accepted', asset_id: ref.asset_id, compiled_prompt: ref.prompt, model_id: ref.model_id, request: ref.label }).catch(() => {});
  } else if (action === 'reject') {
    await run(db, "UPDATE production_refs SET status = 'rejected', note = ?, updated_at = ? WHERE id = ?", str(body.note, 500) || null, t, ref.id);
    await recordFeedback(db, { project_id: prod.project_id, decision: 'rejected', reasons: body.reasons, note: body.note, asset_id: ref.asset_id, compiled_prompt: ref.prompt, model_id: ref.model_id, request: ref.label }).catch(() => {});
  } else if (action === 'edit_prompt') {
    // The owner's prompt is used exactly as written for the next take.
    await run(db, "UPDATE production_refs SET prompt = ?, status = CASE WHEN status IN ('generating') THEN status ELSE 'pending' END, job_id = CASE WHEN status = 'generating' THEN job_id ELSE job_id END, updated_at = ? WHERE id = ?", str(body.prompt, 6000), t, ref.id);
  } else if (action === 'revise') {
    // Targeted revision: only the fields the Director (or the owner) returns change.
    const spec = parse(ref.spec, null) || refSpec(prod.plan, { ...ref, depends_on: parse(ref.depends_on, []) }, []);
    let patch = body.patch, fallback = false;
    if (!patch) {
      if (!body.instruction) throw bad('Say what to change');
      if (opts.patcher) patch = opts.patcher(spec, body.instruction);
      else {
        try {
          const d = await projectDirector(db, prod);
          const res = await directorCall(icreat(env), d, 'Return only the fields of the image specification that must change, as {"patch": {...}}. Leave everything else out. The owner may write in Arabic; write the changed fields in English.', [{ role: 'user', content: `SPEC:\n${JSON.stringify(spec)}\n\nCHANGE:\n${str(body.instruction, 1000)}` }], { strategy: 'text' });
          await recordUsage(db, prod.project_id, d, 'production_revise', res.usage).catch(() => {});
          patch = res.read()?.patch;
        } catch (e) {
          if (!(e.status >= 500 || e.status === 0)) throw e;
        }
        // The Director did not answer (or returned nothing usable): the owner's words go into the description
        // directly, so the change still happens on the next take.
        if (!patch || typeof patch !== 'object' || !Object.keys(patch).length) {
          const words = str(body.instruction, 600);
          patch = ['location', 'prop'].includes(ref.kind)
            ? { environment: { set_dressing: [spec.environment?.set_dressing, words].filter(Boolean).join('; ') } }
            : { subjects: (spec.subjects?.length ? spec.subjects : [{}]).map((s0, i) => (i ? s0 : { ...s0, styling: { ...(s0.styling || {}), accessories: [s0.styling?.accessories, words].filter(Boolean).join('; ') } })) };
          fallback = true;
        }
      }
    }
    if (!patch || typeof patch !== 'object') throw bad('No change was produced', 502);
    const { spec: next, changed } = patchSpec(spec, patch);
    await run(db, "UPDATE production_refs SET spec = ?, prompt = NULL, note = ?, status = CASE WHEN status = 'generating' THEN status ELSE 'pending' END, updated_at = ? WHERE id = ?", JSON.stringify(next), `Revised: ${changed.join(', ')}`, t, ref.id);
    await event(db, id, 'revise', `${ref.label}: revised ${changed.join(', ') || 'nothing'}${fallback ? ' (the Director did not answer, so your words were added directly)' : ''}.`);
    return { ...(await view(db, id)), changed, fallback };
  } else if (action === 'use_asset') {
    // The owner supplies their own image (uploaded or from history) instead of generating one.
    const asset = await first(db, 'SELECT * FROM assets WHERE id = ?', str(body.asset_id, 40));
    if (!asset || asset.kind !== 'image') throw bad('Choose an image from your library');
    await run(db, "UPDATE production_refs SET asset_id = ?, url = ?, status = 'review', updated_at = ? WHERE id = ?", asset.id, asset.url, t, ref.id);
  } else if (action === 'set_model') {
    const m = getModel(str(body.model_id, 200));
    if (!m || m.status === 'listed') throw bad('Choose an integrated image model');
    await run(db, 'UPDATE production_refs SET model_id = ?, updated_at = ? WHERE id = ?', m.id, t, ref.id);
  } else throw bad('Unknown action');
  await event(db, id, 'ref', `${ref.label}: ${action}.`);
  await refreshStatus(db, id);
  return view(db, id);
}

async function markAffected(db, prod, refKey) {
  const { latest } = await latestRefs(db, prod.id);
  const g = dependencyGraph(prod.plan, latest.map((r) => ({ ref_key: r.ref_key, depends_on: r.depends_on })));
  const hit = g.affected(refKey);
  for (const k of hit) {
    if (k.startsWith('shot:')) await run(db, 'UPDATE production_shots SET stale = 1 WHERE production_id = ? AND shot_key = ? AND asset_id IS NOT NULL', prod.id, k.slice(5));
    else await run(db, "UPDATE production_refs SET stale = 1 WHERE production_id = ? AND ref_key = ? AND status = 'approved'", prod.id, k);
  }
  if (hit.length) await event(db, prod.id, 'stale', `New ${refKey} affects ${hit.length} item(s): ${hit.slice(0, 8).join(', ')}${hit.length > 8 ? '…' : ''}. Only these need regenerating.`, hit);
  return hit;
}

async function refreshStatus(db, id) {
  const prod = await load(db, id);
  if (['producing', 'review', 'assembling', 'complete'].includes(prod.status)) return;
  const { latest } = await latestRefs(db, id);
  const ok = latest.length && latest.every((r) => r.status === 'approved' && !r.stale);
  await setProd(db, id, ok ? { status: 'ready', stage: 'All references approved: review the cost and start production' } : { stage: `${latest.filter((r) => r.status === 'approved' && !r.stale).length} of ${latest.length} references approved` });
}

// ---- Production -------------------------------------------------------------------------------------------

export async function startProduction(env, db, id, body, origin) {
  const prod = await load(db, id);
  if (body.confirm !== true) throw bad('Starting production uses iCreat credits. Review the cost and confirm with a budget.', 402, { code: 'needs_approval' });
  const { latest } = await latestRefs(db, id);
  const pending = latest.filter((r) => r.status !== 'approved' || r.stale);
  if (pending.length) throw bad(`Approve every reference first (${pending.length} still open: ${pending.slice(0, 4).map((r) => r.label).join(', ')}).`, 409);
  const budget = Number(body.budget_usd);
  if (!(budget > 0)) throw bad('Set the production budget', 402, { code: 'needs_budget' });
  const policy = { ...prod.policy, ...(body.policy ? pickPolicy(body.policy) : {}) };
  const shots = await shotRows(db, id);
  const cost = await costPreview(db, { ...prod, policy, budget_usd: budget }, latest, shots);
  if (cost.unknown_items && !policy.allow_unknown_price) throw bad(`${cost.unknown_items} clip(s) have no published price. Set a price override or allow unknown prices in the policy.`, 402, { code: 'unknown_price' });
  const spent = await committed(db, id);
  if (spent.usd - spent.refs_usd + cost.clips_usd > budget + 1e-9) throw bad(`The clips are estimated at $${cost.clips_usd.toFixed(2)}, above the $${budget.toFixed(2)} budget.`, 402, { code: 'over_budget', cost });
  let episodeId = prod.episode_id;
  if (!episodeId) {
    const ep = await createEpisode(db, prod.project_id, { title: prod.title, clips: 0, clip_seconds: 5 });
    episodeId = ep.episode?.id || ep.id || (await first(db, 'SELECT id FROM episodes WHERE project_id = ? ORDER BY created_at DESC LIMIT 1', prod.project_id)).id;
  }
  // One episode clip per shot, so the Movie Maker and the stitcher see the production.
  for (const s of shots.filter((x) => !['skipped', 'removed'].includes(x.status) && !x.clip_id)) {
    const cid = uid('clp_');
    await run(db, `INSERT INTO clips (id, episode_id, project_id, position, prompt, model_id, settings, title, continuity, seconds, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, cid, episodeId, prod.project_id, s.position, s.data.action || '', prod.video_model, JSON.stringify({ duration: s.seconds }), `${s.shot_key} · ${s.data.shot_size}`,
    s.data.continuity === 'continuous' ? 'continuous' : s.data.continuity === 'time_jump' ? 'new_time' : 'new_scene', s.seconds, now());
    await run(db, 'UPDATE production_shots SET clip_id = ? WHERE id = ?', cid, s.id);
  }
  await setProd(db, id, { status: 'producing', stage: 'Generating clips', budget_usd: budget, policy, approved_at: now(), episode_id: episodeId });
  await event(db, id, 'start', `Production started with a $${budget.toFixed(2)} budget (estimate $${cost.clips_usd.toFixed(2)} for ${cost.items.filter((i) => i.type === 'clip').length} clips).`, { policy });
  return tick(env, db, id, origin);
}

async function compiledShot(db, prod, shot, refsByKey) {
  const video = getModel(prod.video_model);
  const refRows = shot.ref_keys.map((k) => refsByKey.get(k)).filter((r) => r?.url);
  const spec = photograph(normalizeSpec(shotSpec(prod.plan, { ...shot.data, seconds: shot.seconds }, refRows), { kind: 'video' }).spec, 'video', shot.shot_key);
  spec.aspect = prod.policy.aspect || '16:9';
  const { compiled } = await finishPrompt(db, { kind: 'video', spec, model: video, compileOpts: { seconds: shot.seconds, resolution: prod.policy.resolution || undefined, audio: prod.policy.audio } });
  if (shot.data.prompt_override) compiled.prompt = shot.data.prompt_override;
  return { video, spec, compiled };
}

// One orchestration step. Safe to call any number of times (cron, the workspace, or after a crash).
export async function tick(env, db, id, origin) {
  const prod = await load(db, id);
  const t = now();
  // 1. Progress jobs (free status queries) and collect finished results.
  const { latest } = await latestRefs(db, id);
  for (const r of latest.filter((x) => x.status === 'generating' && x.job_id)) {
    let job = await first(db, 'SELECT * FROM jobs WHERE id = ?', r.job_id);
    if (job && ACTIVE_JOB.includes(job.status) && env.ICREAT_API_KEY) job = await refreshJob(env, db, null, job);
    if (job?.status === 'completed') {
      const asset = await first(db, 'SELECT * FROM assets WHERE id = ?', parse(job.result, {}).assetIds?.[0]);
      await run(db, "UPDATE production_refs SET status = 'review', asset_id = ?, url = ?, updated_at = ? WHERE id = ?", asset?.id || null, asset?.url || null, t, r.id);
      await event(db, id, 'ref_ready', `${r.label}: ready for your review.`);
    } else if (job && ['failed', 'cancelled'].includes(job.status)) {
      await run(db, "UPDATE production_refs SET status = 'failed', note = ?, updated_at = ? WHERE id = ?", String(job.error || '').slice(0, 300), t, r.id);
      await event(db, id, 'ref_failed', `${r.label}: generation failed (${String(job.error || '').slice(0, 120)}).`);
    }
  }
  const shots = await shotRows(db, id);
  for (const s of shots.filter((x) => x.status === 'generating' && x.job_id)) {
    let job = await first(db, 'SELECT * FROM jobs WHERE id = ?', s.job_id);
    if (job && ACTIVE_JOB.includes(job.status) && env.ICREAT_API_KEY) job = await refreshJob(env, db, null, job);
    if (!job) continue;
    if (job.status === 'completed') {
      const asset = await first(db, 'SELECT * FROM assets WHERE id = ?', parse(job.result, {}).assetIds?.[0]);
      const meta = parse(asset?.meta, {});
      const { spec } = await compiledShot(db, prod, s, new Map(latest.map((r) => [r.ref_key, r])));
      const qc = critique(spec, prod.video_model, { content_type: meta.type, bytes: meta.bytes });
      const takes = [...(s.data.takes || []), { job_id: job.id, asset_id: asset?.id, url: asset?.url, at: t, attempt: s.attempts }];
      await run(db, "UPDATE production_shots SET status = 'review', asset_id = ?, qc = ?, data = ?, stale = 0, updated_at = ? WHERE id = ?", asset?.id || null, JSON.stringify(qc), JSON.stringify({ ...s.data, takes }), t, s.id);
      await event(db, id, 'clip_ready', `Shot ${s.shot_key}: clip ready (${qc.failed.length ? `${qc.failed.length} check(s) failed` : 'file checks passed; visual checks need your review'}).`);
    } else if (['failed', 'cancelled'].includes(job.status)) {
      // Provider failure: retry within policy (a new attempt key), otherwise stop and show it.
      const can = s.attempts <= prod.policy.max_retries && prod.status === 'producing';
      await run(db, 'UPDATE production_shots SET status = ?, updated_at = ? WHERE id = ?', can ? 'retry' : 'failed', t, s.id);
      await event(db, id, 'clip_failed', `Shot ${s.shot_key}: generation failed (${String(job.error || '').slice(0, 120)}). ${can ? 'Retrying within your policy.' : 'Retry limit reached: needs your decision.'}`);
    } else if (job.status === 'store_failed') {
      await run(db, "UPDATE production_shots SET status = 'storing', updated_at = ? WHERE id = ?", t, s.id);
    } else if (job.status === 'unknown') {
      await run(db, "UPDATE production_shots SET status = 'needs_attention', updated_at = ? WHERE id = ?", t, s.id);
      await event(db, id, 'attention', `Shot ${s.shot_key}: iCreat's answer was unclear; not resubmitted to avoid paying twice. Check History → Diagnose.`);
    }
  }
  // Shots whose download failed are picked up again once the storage retry succeeds.
  for (const s of (await shotRows(db, id)).filter((x) => x.status === 'storing' && x.job_id)) {
    const job = await first(db, 'SELECT * FROM jobs WHERE id = ?', s.job_id);
    if (job?.status === 'completed') await run(db, "UPDATE production_shots SET status = 'generating' WHERE id = ?", s.id);
  }
  // 2. Submit next shots within budget and concurrency.
  const fresh = await load(db, id);
  if (fresh.status === 'producing') {
    const all2 = await shotRows(db, id);
    const active = all2.filter((x) => x.status === 'generating').length;
    const queue = all2.filter((x) => ['planned', 'retry', 'queued'].includes(x.status) || (x.status === 'submitting'));
    const refsByKey = new Map((await latestRefs(db, id)).latest.filter((r) => r.status === 'approved').map((r) => [r.ref_key, r]));
    let slots = Math.max(0, fresh.policy.concurrency - active);
    for (const s of queue) {
      if (!slots) break;
      const { video, compiled } = await compiledShot(db, fresh, s, refsByKey);
      const input = jobInput(compiled);
      const attempt = s.status === 'submitting' ? s.attempts : s.attempts + 1;
      const idem = `prod:${id}:shot:${s.shot_key}:a${attempt}`;
      const existing = await first(db, 'SELECT * FROM jobs WHERE idem_key = ?', idem);
      if (!existing) {
        const est = estimateUSD(video, input, await first(db, 'SELECT * FROM pricing WHERE model_id = ?', video.id));
        const spent = await committed(db, id);
        if (est == null && !fresh.policy.allow_unknown_price) { await hold(db, id, `Shot ${s.shot_key} has no published price.`); break; }
        if (spent.usd - spent.refs_usd + (est || 0) > fresh.budget_usd + 1e-9) { await hold(db, id, `Budget reached: $${(spent.usd - spent.refs_usd).toFixed(2)} of $${fresh.budget_usd.toFixed(2)} committed; shot ${s.shot_key} (~$${(est || 0).toFixed(2)}) is waiting for your approval.`); break; }
      }
      // Mark before submitting: if the Worker stops here, the next tick finds the job by its key instead of paying again.
      await run(db, "UPDATE production_shots SET status = 'submitting', attempts = ?, updated_at = ? WHERE id = ?", attempt, now(), s.id);
      let job;
      try {
        ({ job } = await createJob(env, db, { idemKey: idem, projectId: fresh.project_id, clipId: s.clip_id, episodeId: fresh.episode_id, mode: 'director', purpose: 'clip', modelId: video.id, input, origin, allowOverLimit: Boolean(fresh.policy.allow_over_daily_limit) }));
      } catch (e) {
        if (e.status === 402) { await run(db, "UPDATE production_shots SET status = 'queued' WHERE id = ?", s.id); await hold(db, id, e.message); break; }
        await run(db, "UPDATE production_shots SET status = 'failed', updated_at = ? WHERE id = ?", now(), s.id);
        await event(db, id, 'clip_failed', `Shot ${s.shot_key}: could not submit (${e.message}).`);
        continue;
      }
      if (s.clip_id) await run(db, 'UPDATE clips SET prompt = ?, settings = ?, updated_at = ? WHERE id = ?', compiled.prompt, JSON.stringify(compiled.settings), now(), s.clip_id);
      await run(db, "UPDATE production_shots SET status = ?, job_id = ?, data = ?, updated_at = ? WHERE id = ?", job.status === 'failed' ? 'retry' : 'generating', job.id,
        JSON.stringify({ ...s.data, last_prompt: compiled.prompt, last_settings: compiled.settings, warnings: compiled.warnings }), now(), s.id);
      if (job.status === 'failed') { if (attempt > fresh.policy.max_retries) await run(db, "UPDATE production_shots SET status = 'failed' WHERE id = ?", s.id); }
      else slots -= 1;
      await event(db, id, 'submit', `Shot ${s.shot_key}: submitted (attempt ${attempt}).`);
    }
    const after = (await shotRows(db, id)).filter((x) => !['skipped', 'removed'].includes(x.status));
    if (after.every((x) => ['review', 'accepted'].includes(x.status))) await setProd(db, id, { status: 'review', stage: 'All clips generated: review each clip' });
    else await setProd(db, id, { stage: `${after.filter((x) => ['review', 'accepted'].includes(x.status)).length} of ${after.length} clips generated` });
  }
  await refreshStatus(db, id);
  return view(db, id);
}
async function hold(db, id, msg) {
  await setProd(db, id, { stage: msg });
  await event(db, id, 'hold', msg);
}

// Clip review: accept, reject, choose an earlier take, replace with an owner video, or regenerate with changes.
export async function shotAction(env, db, id, shotId, body, origin, opts = {}) {
  const prod = await load(db, id);
  const s = (await shotRows(db, id)).find((x) => x.id === shotId);
  if (!s) throw bad('Shot not found', 404);
  const action = oneOf(body.action, ['accept', 'reject', 'select_take', 'replace', 'regenerate', 'edit', 'skip', 'restore'], null);
  const t = now();
  if (action === 'accept') {
    if (!s.asset_id) throw bad('There is no clip to accept yet');
    await run(db, "UPDATE production_shots SET status = 'accepted', stale = 0, updated_at = ? WHERE id = ?", t, s.id);
    if (s.clip_id) await run(db, 'UPDATE clips SET current_asset = ?, approved = 1, updated_at = ? WHERE id = ?', s.asset_id, t, s.clip_id);
    await recordFeedback(db, { project_id: prod.project_id, decision: 'accepted', asset_id: s.asset_id, compiled_prompt: s.data.last_prompt, model_id: prod.video_model, request: s.data.action, critic: s.qc }).catch(() => {});
  } else if (action === 'reject') {
    await run(db, "UPDATE production_shots SET status = 'rejected', updated_at = ? WHERE id = ?", t, s.id);
    await recordFeedback(db, { project_id: prod.project_id, decision: 'rejected', reasons: body.reasons, note: body.note, asset_id: s.asset_id, compiled_prompt: s.data.last_prompt, model_id: prod.video_model, request: s.data.action, critic: s.qc }).catch(() => {});
  } else if (action === 'select_take') {
    const take = (s.data.takes || []).find((x) => x.asset_id === body.asset_id);
    if (!take) throw bad('That take does not belong to this shot');
    await run(db, "UPDATE production_shots SET asset_id = ?, status = 'review', updated_at = ? WHERE id = ?", take.asset_id, t, s.id);
  } else if (action === 'replace') {
    const asset = await first(db, 'SELECT * FROM assets WHERE id = ?', str(body.asset_id, 40));
    if (!asset || asset.kind !== 'video') throw bad('Choose a video from your library');
    const takes = [...(s.data.takes || []), { asset_id: asset.id, url: asset.url, at: t, replaced: true }];
    await run(db, "UPDATE production_shots SET asset_id = ?, status = 'review', stale = 0, data = ?, updated_at = ? WHERE id = ?", asset.id, JSON.stringify({ ...s.data, takes }), t, s.id);
  } else if (action === 'edit' || action === 'regenerate') {
    // Edit camera/action/prompt (free); regenerate submits a new attempt within the approved budget.
    const data = { ...s.data };
    // Field edits arrive in body.fields (body.action is the command itself).
    const fields = body.fields && typeof body.fields === 'object' ? body.fields : {};
    for (const k of ['action', 'shot_size', 'movement', 'angle', 'lens', 'lighting', 'composition', 'start_state', 'end_state']) if (fields[k] !== undefined) data[k] = str(fields[k], 500);
    if (body.prompt_override !== undefined) data.prompt_override = str(body.prompt_override, 6000) || null;
    if (body.instruction) {
      const base = { action: data.action, shot_size: data.shot_size, movement: data.movement, angle: data.angle, lens: data.lens, lighting: data.lighting, composition: data.composition };
      let patch = opts.patcher ? opts.patcher(base, body.instruction) : null;
      if (!patch) {
        const d = await projectDirector(db, prod);
        const res = await directorCall(icreat(env), d, 'Return only the shot fields that must change, as {"patch": {...}} using keys action, shot_size, movement, angle, lens, lighting, composition.', [{ role: 'user', content: `SHOT:\n${JSON.stringify(base)}\n\nCHANGE:\n${str(body.instruction, 1000)}` }], { strategy: 'text' });
        await recordUsage(db, prod.project_id, d, 'production_shot_revise', res.usage).catch(() => {});
        patch = res.read()?.patch || {};
      }
      Object.assign(data, patchSpec(base, patch).spec);
    }
    await run(db, 'UPDATE production_shots SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify(data), t, s.id);
    if (action === 'regenerate') {
      if (body.confirm !== true) throw bad('Regenerating uses iCreat credits. Confirm first.', 402, { code: 'needs_approval' });
      if (!['producing', 'review'].includes(prod.status)) throw bad('Start production first', 409);
      if (s.status === 'generating') throw bad('This shot is already generating', 409);
      await run(db, "UPDATE production_shots SET status = 'queued', updated_at = ? WHERE id = ?", t, s.id);
      await setProd(db, id, { status: 'producing' });
      await event(db, id, 'regenerate', `Shot ${s.shot_key}: regenerate requested.`);
      return tick(env, db, id, origin);
    }
  } else if (action === 'skip' || action === 'restore') {
    await run(db, 'UPDATE production_shots SET status = ?, updated_at = ? WHERE id = ?', action === 'skip' ? 'skipped' : s.asset_id ? 'review' : 'planned', t, s.id);
  } else throw bad('Unknown action');
  await event(db, id, 'shot', `Shot ${s.shot_key}: ${action}.`);
  const live = (await shotRows(db, id)).filter((x) => !['skipped', 'removed'].includes(x.status));
  if (['producing', 'review'].includes(prod.status) && live.every((x) => x.status === 'accepted' && !x.stale)) await setProd(db, id, { status: 'assembling', stage: 'All clips accepted: assemble the film' });
  return view(db, id);
}

// Assembly order for the stitcher: accepted clips in shot order, with transitions.
export async function assemblyList(db, id) {
  const shots = (await shotRows(db, id)).filter((s) => s.status === 'accepted');
  const out = [];
  for (const s of shots) {
    const a = await first(db, 'SELECT id, url, media_key, meta FROM assets WHERE id = ?', s.asset_id);
    out.push({ shot: s.shot_key, asset_id: s.asset_id, url: a?.url, media_key: a?.media_key, seconds: s.seconds, transition: s.data.transition || 'cut' });
  }
  return out;
}

// Completion: only after the stitched MP4 is stored in R2 and its bytes start like an MP4 (ftyp box).
export async function completeProduction(env, db, id, body) {
  const prod = await load(db, id);
  const asset = await first(db, 'SELECT * FROM assets WHERE id = ?', str(body.asset_id, 40));
  if (!asset || asset.kind !== 'export') throw bad('Save the assembled film first');
  if (!env.MEDIA) throw bad('Media storage (R2) is not configured', 503);
  const obj = await env.MEDIA.get(asset.media_key);
  if (!obj) throw bad('The film file was not found in storage', 409);
  const bytes = new Uint8Array(await new Response(obj.body).arrayBuffer());
  const isMp4 = bytes.length > 12 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
  const isWebm = bytes.length > 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (!isMp4 && !isWebm) throw bad('The stored file is not a playable MP4 or WebM', 409);
  const meta = parse(asset.meta, {});
  await setProd(db, id, { status: 'complete', stage: `Film ready (${isMp4 ? 'MP4' : 'WebM'}, ${(bytes.length / 1e6).toFixed(1)} MB)`, export_asset_id: asset.id });
  await event(db, id, 'complete', `Film saved and verified: ${isMp4 ? 'MP4' : 'WebM'} ${bytes.length} bytes, ${meta.seconds ? `${meta.seconds}s` : 'length unknown'}.`);
  return { ...(await view(db, id)), verified: { container: isMp4 ? 'mp4' : 'webm', bytes: bytes.length, url: asset.url } };
}

export async function listProductions(db, projectId) {
  return all(db, `SELECT id, project_id, title, status, stage, target_seconds, video_model, image_model, budget_usd, export_asset_id, created_at, updated_at
    FROM productions WHERE (? IS NULL OR project_id = ?) ORDER BY updated_at DESC LIMIT 50`, projectId || null, projectId || null);
}

// Cron: advance productions that are generating (free status queries; submissions stay within approved budgets).
export async function tickActive(env, db) {
  const rows = await all(db, "SELECT id FROM productions WHERE status IN ('producing', 'references') ORDER BY updated_at LIMIT 5");
  for (const r of rows) { try { await tick(env, db, r.id, null); } catch (e) { console.warn('production tick failed', r.id, e.message); } }
  return rows.length;
}
