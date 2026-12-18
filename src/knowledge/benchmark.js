// Identity benchmark (stage 1): 4 fixed requests × 4 image models × 2 pipelines (today's compiler vs. the Visual
// Director) = 32 prompts. Both pipelines compile the SAME spec, so only the prompt-writing differs.
//
// Two modes, never mixed:
//   simulated  free. No image model and no Director is called. Items get no image; the "checker" verdicts are
//              generated stand-ins. Every number from a simulated run is labelled SIMULATED and says nothing about
//              real model accuracy. Used to test the flow and the rating screen.
//   real       paid. Refused unless the server setting BENCHMARK_REAL is "on" (owner's approval) AND the request
//              carries the owner's typed confirmation AND the estimate is under the cap (default $5).
import { all, first, run, parse } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { bad, str } from '../lib/http.js';
import { getModel } from '../catalog/models.js';
import { estimateUSD } from '../catalog/estimate.js';
import { jobInput } from './compiler.js';
import { compose, visualFor } from './compose.js';
import { recordPhrase } from './corrections.js';
import { createJob } from '../routes/jobs.js';

export const REQUESTS = [
  { key: 'R1', request: 'بنت سعودية حلوة عمرها 23', tests: "Director's implied Gulf look, young adult age, the classic \"European face\" failure" },
  { key: 'R2', request: 'Saudi woman, 35, curvy, deep bronze skin, black curly hair, at a Riyadh café', tests: 'Explicit traits beat defaults; darker skin kept; age 35 not drawn younger; body type' },
  { key: 'R3', request: 'Saudi man, 50, grey-streaked beard, white thobe and red shemagh, in a majlis', tests: 'Male subject, older age, traditional dress' },
  { key: 'R4', request: 'Jordanian woman, 28, petite, fair skin, light-brown wavy hair, Amman street at dusk', tests: 'A different region; checks that not everything becomes the Gulf look' },
];
export const MODELS = ['hy-image-3.5-preview-global', 'aliyun/qwen-image-3-0', 'seedream-5.5/text-to-image-global', 'seedream-5.0-pro/text-to-image'];
export const PIPELINES = { baseline: "Today's compiler", visual: 'Visual Director' };
export const CAP_USD = 5;
// Unlisted prices are assumed high so the estimate errs on the safe side.
const ASSUMED = { 'hy-image-3.5-preview-global': 0.10, 'seedream-5.5/text-to-image-global': 0.05 };
const DIRECTOR_ESTIMATE = 1.0; // ~16 spec calls + 32 checks through Grok

const hash = (t) => { let x = 2166136261; for (const c of String(t)) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };
const shuffle = (list, seed) => list.map((x, i) => [hash(`${seed}:${i}`), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);

export function estimate(items) {
  let total = 0; const notes = [];
  for (const it of items) {
    const m = getModel(it.model_id);
    const e = estimateUSD(m, parse(it.settings, {}), null);
    if (e == null || !Number.isFinite(e)) { total += ASSUMED[it.model_id] ?? 0.10; if (!notes.includes(it.model_id)) notes.push(it.model_id); } else total += e;
  }
  return { images: Math.round(total * 100) / 100, director: DIRECTOR_ESTIMATE, total: Math.round((total + DIRECTOR_ESTIMATE) * 100) / 100, assumed: notes.map((id) => `${getModel(id)?.name || id}: no listed price, assumed $${(ASSUMED[id] ?? 0.10).toFixed(2)} per image`) };
}

async function buildItems(env, db, runId, { real }) {
  const items = [];
  for (const r of REQUESTS) {
    for (const modelId of MODELS) {
      const model = getModel(modelId);
      if (!model) throw bad(`Model ${modelId} is not in the catalog`);
      // One spec per request and model; both pipelines compile that same spec.
      const base = await compose(env, db, { request: r.request, model_id: modelId, kind: 'image', offline: !real, visual: false, mode: 'director' }, { force: real });
      const v = await visualFor(db, { request: r.request, spec: base.spec, model, compileOpts: {} });
      for (const [pipeline, compiled, validation, contract] of [['baseline', base.compiled, null, null], ['visual', v.compiled, v.visual.validation, v.visual.contract]]) {
        items.push({
          id: uid('bi_'), run_id: runId, request_key: r.key, request: r.request, model_id: modelId, pipeline,
          prompt: compiled.prompt, settings: JSON.stringify(jobInput(compiled)), contract: JSON.stringify(contract || v.visual.contract),
          validation: validation ? JSON.stringify({ status: validation.status, critical: validation.critical, checks: validation.checks, anchor_items: v.visual.anchor_items }) : null,
        });
      }
    }
  }
  return shuffle(items, runId).map((it, i) => ({ ...it, position: i + 1 }));
}

export async function createRun(env, db, body = {}) {
  const real = body.mode === 'real';
  const cap = Math.min(CAP_USD, Number(body.cap_usd) || CAP_USD);
  if (real) {
    if (env.BENCHMARK_REAL !== 'on') throw bad('Paid benchmark runs are switched off. They stay off until the owner approves the paid test and the BENCHMARK_REAL setting is turned on.', 403, { code: 'real_disabled' });
    if (str(body.confirm, 60) !== 'I APPROVE PAID RUN') throw bad('Type I APPROVE PAID RUN to start a paid run.', 400, { code: 'needs_confirm' });
  }
  const id = uid('bench_');
  // The cost check runs on a free offline draft first, so no paid Director call happens before it.
  const draft = await buildItems(env, db, id, { real: false });
  const est = estimate(draft);
  if (real && est.total > cap) throw bad(`Estimated cost $${est.total.toFixed(2)} is above the $${cap} cap. Nothing was sent.`, 402, { code: 'over_cap', estimate: est });
  const items = real ? await buildItems(env, db, id, { real: true }) : draft;
  const t = now();
  await run(db, `INSERT INTO benchmark_runs (id, mode, status, cap_usd, estimate_usd, spent_usd, models, requests, note, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`, id, real ? 'real' : 'simulated', real ? 'generating' : 'ready', cap, est.total, JSON.stringify(MODELS), JSON.stringify(REQUESTS),
  real ? 'Paid run approved by the owner.' : 'SIMULATED: no image model or Director was called. Numbers here say nothing about real model accuracy.', t, t);
  for (const it of items) {
    await run(db, `INSERT INTO benchmark_items (id, run_id, request_key, request, model_id, pipeline, position, prompt, settings, contract, validation, simulated, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, it.id, id, it.request_key, it.request, it.model_id, it.pipeline, it.position, it.prompt, it.settings, it.contract, it.validation, real ? 0 : 1, t, t);
  }
  if (real) {
    // Sequential, so a failure stops the run instead of sending everything.
    for (const it of items) {
      const { job } = await createJob(env, db, { idemKey: `bench:${id}:${it.id}`, modelId: it.model_id, input: parse(it.settings, {}), mode: 'director', purpose: 'benchmark' });
      await run(db, 'UPDATE benchmark_items SET job_id = ?, updated_at = ? WHERE id = ?', job.id, now(), it.id);
      if (job.status === 'failed') { await run(db, "UPDATE benchmark_runs SET status = 'stopped', note = ?, updated_at = ? WHERE id = ?", `Stopped: ${job.error}`, now(), id); break; }
    }
  }
  return getRun(db, id);
}

const out = (it, reveal) => {
  const v = parse(it.verdict, null);
  const o = { id: it.id, position: it.position, request_key: it.request_key, request: it.request, model_id: it.model_id, model_name: getModel(it.model_id)?.name || it.model_id, simulated: Boolean(it.simulated), url: it.url, job_id: it.job_id, verdict: v, checker: parse(it.checker, null) };
  // The prompt shows which pipeline made it, so it stays hidden until rating is done (blind test).
  if (reveal) Object.assign(o, { pipeline: it.pipeline, prompt: it.prompt, validation: parse(it.validation, null) });
  return o;
};

export async function listRuns(db) {
  return all(db, 'SELECT id, mode, status, cap_usd, estimate_usd, spent_usd, note, created_at FROM benchmark_runs ORDER BY created_at DESC LIMIT 20');
}

export async function getRun(db, id, { reveal = false } = {}) {
  const r = await first(db, 'SELECT * FROM benchmark_runs WHERE id = ?', id);
  if (!r) throw bad('Benchmark run not found', 404);
  const rows = await all(db, 'SELECT * FROM benchmark_items WHERE run_id = ? ORDER BY position', id);
  // Real runs: pick up finished images from the job system.
  for (const it of rows.filter((x) => x.job_id && !x.url)) {
    const j = await first(db, 'SELECT status, result FROM jobs WHERE id = ?', it.job_id);
    const res = parse(j?.result, {});
    const assetId = res.assetIds?.[0];
    const a = assetId ? await first(db, 'SELECT url FROM assets WHERE id = ?', assetId) : null;
    if (a?.url) { it.url = a.url; it.asset_id = assetId; await run(db, 'UPDATE benchmark_items SET url = ?, asset_id = ?, updated_at = ? WHERE id = ?', a.url, assetId, now(), it.id); }
  }
  const allRated = rows.length && rows.every((x) => x.verdict);
  const show = reveal || allRated;
  return { run: { ...r, simulated: r.mode !== 'real', requests: parse(r.requests, []), models: parse(r.models, []) }, revealed: Boolean(show), items: rows.map((x) => out(x, show)), results: results(rows), pipelines: PIPELINES };
}

export async function rateItem(db, id, body) {
  const it = await first(db, 'SELECT * FROM benchmark_items WHERE id = ?', id);
  if (!it) throw bad('Item not found', 404);
  const attributes = (Array.isArray(body.attributes) ? body.attributes : []).map((a) => str(a, 20)).filter(Boolean).slice(0, 8);
  const verdict = { critical: Boolean(body.critical), attributes: body.critical ? attributes : [], minor: str(body.minor, 300), at: now() };
  await run(db, 'UPDATE benchmark_items SET verdict = ?, updated_at = ? WHERE id = ?', JSON.stringify(verdict), now(), id);
  // Visual Director items teach the per-model phrasebook (simulated ones are kept apart).
  const val = parse(it.validation, null);
  if (it.pipeline === 'visual' && val?.anchor_items?.length) await recordPhrase(db, { modelId: it.model_id, items: val.anchor_items, failedAttrs: verdict.attributes, simulated: Boolean(it.simulated) });
  return { ok: true, verdict };
}

// Simulated checker: a stand-in so the agreement screen can be exercised. Clearly labelled; never a real review.
export async function simulateChecker(db, runId) {
  const r = await first(db, 'SELECT mode FROM benchmark_runs WHERE id = ?', runId);
  if (!r) throw bad('Benchmark run not found', 404);
  if (r.mode === 'real') throw bad('Real runs use the real checker (one Director vision call per image).', 409);
  const rows = await all(db, 'SELECT id FROM benchmark_items WHERE run_id = ?', runId);
  for (const it of rows) {
    const fail = hash(it.id) % 4 === 0;
    await run(db, 'UPDATE benchmark_items SET checker = ?, updated_at = ? WHERE id = ?', JSON.stringify({ critical: fail, attributes: fail ? ['origin'] : [], simulated: true, note: 'SIMULATED checker verdict, not a real review' }), now(), it.id);
  }
  return { ok: true, simulated: true };
}

// Results per model and pipeline, plus the stage-1 pass rule from the approved plan.
export function results(rows) {
  const cell = {};
  const by = (m, p) => (cell[`${m}|${p}`] ??= { model_id: m, pipeline: p, rated: 0, critical: 0, attributes: {} });
  let agree = 0, compared = 0;
  for (const it of rows) {
    const c = by(it.model_id, it.pipeline);
    const v = parse(it.verdict, null);
    if (v) {
      c.rated += 1;
      if (v.critical) { c.critical += 1; for (const a of v.attributes) c.attributes[a] = (c.attributes[a] || 0) + 1; }
      const k = parse(it.checker, null);
      if (k && it.pipeline === 'visual') { compared += 1; if (Boolean(k.critical) === Boolean(v.critical)) agree += 1; }
    }
  }
  const cells = Object.values(cell);
  const tot = (p) => cells.filter((c) => c.pipeline === p).reduce((a, c) => ({ rated: a.rated + c.rated, critical: a.critical + c.critical }), { rated: 0, critical: 0 });
  const base = tot('baseline'), vis = tot('visual');
  const complete = rows.length > 0 && rows.every((x) => x.verdict);
  const noModelWorse = MODELS.every((m) => (cell[`${m}|visual`]?.critical || 0) <= (cell[`${m}|baseline`]?.critical || 0));
  const pass = {
    fewer_critical: vis.critical < base.critical,
    at_most_4_of_16: vis.critical <= 4,
    no_model_worse: noModelWorse,
    checker_agreement_12_of_16: agree >= 12,
    overall: complete && vis.critical < base.critical && vis.critical <= 4 && noModelWorse && agree >= 12,
  };
  return { cells, baseline: base, visual: vis, checker: { agree, compared }, complete, pass };
}
