// Story-to-Film autopilot, end to end with MOCKED Grok and MOCKED iCreat generation. Proves the workflow
// (planning, approvals, budgets, idempotency, recovery, review, assembly, MP4 persistence). It does not prove
// real model behaviour or visual quality.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.js';
import { makeEnv, signIn, client, mockICreat, ctx } from './helpers.js';
import * as mb from '../public/vendor/mediabunny.min.mjs';
import { stitchMp4 } from '../public/js/stitch.js';
import { getModel } from '../src/catalog/models.js';
import { unitPrice } from '../src/catalog/estimate.js';
import { normalizePlan, directShots, allocateDurations, requiredRefs, dependencyGraph } from '../src/production/plan.js';

const API = 'https://api.icreat.ai/v1/';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3]);
const fx = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url));
const STORY = 'A young adult Saudi woman wakes up in her bedroom, brushes her teeth in the bathroom, gets dressed, drives to university, and attends a lecture.';
const VIDEO = 'bytedance/seedance-2-0-fast'; // 4–15 s, first/last frame, 9 references, per-second price from the catalog
const IMAGE = 'google/gemini-3-pro-image'; // $0.14 per 1K/2K image (docs page)

const PLAN = {
  title: 'Morning to Lecture', logline: 'An ordinary morning becomes a quiet portrait of independence.',
  characters: [{ key: 'noura', name: 'Noura', age: '23', identity: 'oval face, soft jawline, almond dark-brown eyes, medium skin with warm undertone, small mole under the left eye, thick natural brows',
    body: 'average height, slim', wardrobe: [
      { key: 'noura_home', description: 'loose cotton pajama set in pale sage, hair in a low messy bun', scenes: ['s1', 's2'] },
      { key: 'noura_day', description: 'open beige linen abaya over a cream blouse and wide navy trousers, soft beige chiffon shayla loosely draped, white sneakers, small gold watch', scenes: ['s3', 's4', 's5'] }] }],
  locations: [
    { key: 'bedroom', name: 'Noura\'s bedroom', description: 'Riyadh apartment bedroom, bed left of a large window with sheer curtains, wardrobe on the right, split AC high on the wall', time_of_day: 'early morning', light: 'soft window light from frame left' },
    { key: 'bathroom', name: 'Bathroom', description: 'white tiles, sink with mirror, toothbrush cup, warm light above the mirror', time_of_day: 'morning', light: 'warm vanity light' },
    { key: 'car', name: 'Inside her car', description: 'white compact SUV, beige interior, phone mount', time_of_day: 'morning', light: 'bright sun through windshield' },
    { key: 'lecture_hall', name: 'Lecture hall', description: 'tiered seating, projector screen, women\'s campus', time_of_day: 'late morning', light: 'overhead LED panels and side windows' }],
  props: [{ key: 'suv', name: 'white compact SUV', description: 'her own car', needs_reference: true }, { key: 'toothbrush', name: 'toothbrush', needs_reference: false }],
  scenes: [
    { key: 's1', title: 'Wake up', location: 'bedroom', time_of_day: 'early morning', wardrobe: { noura: 'noura_home' } },
    { key: 's2', title: 'Brush teeth', location: 'bathroom', wardrobe: { noura: 'noura_home' } },
    { key: 's3', title: 'Get dressed', location: 'bedroom', wardrobe: { noura: 'noura_day' } },
    { key: 's4', title: 'Drive', location: 'car', wardrobe: { noura: 'noura_day' } },
    { key: 's5', title: 'Lecture', location: 'lecture_hall', wardrobe: { noura: 'noura_day' } }],
  shots: [
    { key: 'sh1', scene: 's1', action: 'Noura wakes, stretches and sits up in bed', characters: ['noura'], importance: 2 },
    { key: 'sh2', scene: 's1', action: 'She looks at the morning light and smiles', characters: ['noura'], importance: 3 },
    { key: 'sh3', scene: 's2', action: 'She brushes her teeth at the sink', characters: ['noura'], props: ['toothbrush'], importance: 1 },
    { key: 'sh4', scene: 's3', action: 'She checks her outfit in the wardrobe mirror', characters: ['noura'], importance: 2 },
    { key: 'sh5', scene: 's4', action: 'She drives through Riyadh traffic', characters: ['noura'], props: ['suv'], importance: 2 },
    { key: 'sh6', scene: 's5', action: 'She takes notes and listens to the lecturer', characters: ['noura'], importance: 3, shot_size: 'MS', movement: 'static', transition: 'dissolve' }],
};

test('Plan rules: shot director, duration director and dependencies (pure functions)', () => {
  const { plan, notes } = normalizePlan(PLAN);
  assert.equal(plan.characters[0].age, '23');
  assert.equal(notes.length, 0);
  const { reasons } = directShots(plan);
  const size = (k) => plan.shots.find((s) => s.key === k).shot_size;
  assert.equal(size('sh1'), 'WS', 'first shot sets the space');
  assert.equal(size('sh2'), 'CU', 'emotional beat');
  assert.equal(size('sh3'), 'INSERT', 'object detail');
  assert.equal(size('sh4'), 'MWS', 'outfit');
  assert.equal(size('sh6'), 'MS', 'owner-chosen size kept');
  assert.equal(plan.shots.find((s) => s.key === 'sh5').movement, 'tracking');
  assert.ok(reasons.every((r) => r.why));
  assert.equal(plan.shots.find((s) => s.key === 'sh4').continuity, 'new_scene', 'back in the bedroom after the bathroom');
  assert.equal(plan.shots.find((s) => s.key === 'sh2').continuity, 'continuous');
  for (const total of [10, 20, 40, 60]) {
    const p2 = normalizePlan(PLAN).plan; directShots(p2);
    const d = allocateDurations(p2, total, { min: 4, max: 15 });
    for (const row of d.timeline) assert.ok(row.seconds >= 4 && row.seconds <= 15);
    if (total >= 24) assert.equal(d.total, total, `${total}s fits exactly`);
    else assert.ok(d.warnings.length, `${total}s needs fewer shots`);
    const key3 = d.timeline.find((r) => r.shot === 'sh2')?.seconds, key1 = d.timeline.find((r) => r.shot === 'sh3')?.seconds;
    if (total === 60) assert.ok(key3 > key1, 'key beat longer than an insert (not equal split)');
  }
  const fixed = allocateDurations(normalizePlan(PLAN).plan, 30, { fixed: 5 });
  assert.ok(fixed.timeline.every((r) => r.seconds === 5));
  const refs = requiredRefs(plan);
  assert.deepEqual(refs.map((r) => r.ref_key).sort(), ['char:noura:body', 'char:noura:face', 'loc:bathroom', 'loc:bedroom', 'loc:car', 'loc:lecture_hall', 'outfit:noura_day', 'outfit:noura_home', 'prop:suv'].sort());
  const g = dependencyGraph(plan, refs);
  assert.deepEqual(g.affected('prop:suv'), ['shot:sh5'], 'changing the car only affects the driving shot');
  assert.ok(g.affected('char:noura:face').includes('outfit:noura_day'));
  assert.equal(g.affected('char:noura:face').filter((k) => k.startsWith('shot:')).length, 6);
});

async function setup(t) {
  const env = makeEnv();
  const token = await signIn(env);
  const api = client(env, token);
  let n = 0;
  const tasks = new Map(); // task id -> { video, fail }
  const failOnce = new Set();
  const mockState = { failNextVideo: 0 };
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: (body) => {
      const sys = body.messages[0].content;
      if (/directing a short film/.test(sys)) return { choices: [{ message: { content: JSON.stringify({ plan: PLAN, explanation: 'Five scenes, six shots.' }) } }], usage: { prompt_tokens: 900, completion_tokens: 700 } };
      if (/Return only the shot fields/.test(sys)) return { choices: [{ message: { content: JSON.stringify({ patch: { movement: 'dolly in', shot_size: 'MCU' } }) } }], usage: {} };
      if (/Return only the fields of the image/.test(sys)) return { choices: [{ message: { content: JSON.stringify({ patch: { lighting: { setup: 'warm bedside lamp, pre-dawn' } } }) } }], usage: {} };
      return { choices: [{ message: { content: '{}' } }] };
    },
    [`${API}task/submit/`]: (body, all) => {
      const url = all.at(-1).url;
      const id = `tk${++n}`;
      const video = url.includes('seedance');
      const fail = video && mockState.failNextVideo > 0 ? (mockState.failNextVideo--, true) : false;
      tasks.set(id, { video, fail });
      return { task_id: id };
    },
    [`${API}task/result`]: (b) => {
      const tk = tasks.get(b.task_id);
      if (tk.fail) return { status: 'FAILED', error: 'mock provider failure' };
      return { status: 'SUCCEEDED', result: [{ url: `https://cdn.example.com/${b.task_id}.${tk.video ? 'mp4' : 'png'}` }], costUSD: tk.video ? 0.9 : 0.14 };
    },
    'https://cdn.example.com/': (_b, all) => {
      const u = all.at(-1).url;
      const num = Number(u.match(/tk(\d+)/)[1]);
      return u.endsWith('.png') ? new Response(PNG, { headers: { 'content-type': 'image/png' } }) : new Response(fx(num % 2 ? 'a.mp4' : 'b.mp4'), { headers: { 'content-type': 'video/mp4' } });
    },
  });
  const upload = async (bytes, type) => (await worker.fetch(new Request('https://studio.test/api/media', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body: bytes }), env, ctx())).json();
  const { data } = await api('POST', '/api/projects', { title: 'Morning' });
  return { env, api, calls, upload, pid: data.project.id, mockState };
}
const submits = (calls) => calls.filter((c) => c.url.includes('task/submit'));

test('Autopilot end to end (mocked): plan → references → approvals → budget → production → failure recovery → review → MP4', async (t) => {
  const { env, api, calls, upload, pid, mockState } = await setup(t);
  // 1. Story → production plan (Grok mocked).
  let r = await api('POST', '/api/productions', { project_id: pid, story: STORY, target_seconds: 40, video_model: VIDEO, image_model: IMAGE, policy: { max_retries: 1, concurrency: 2 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const id = r.data.production.id;
  r = await api('POST', `/api/productions/${id}/plan`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.plan.shots.length, 6);
  assert.equal(r.data.plan.timeline.reduce((n, x) => n + x.seconds, 0), 40, 'durations sum to the target');
  assert.ok(r.data.plan.timeline.every((x) => x.seconds >= 4 && x.seconds <= 15), 'within the model\'s documented range');
  assert.equal(r.data.refs.length, 9);
  assert.equal(submits(calls).length, 0, 'planning spends no generation credits');
  const chat = calls.find((c) => c.url.endsWith('chat/completions'));
  assert.match(chat.body.messages[1].content, /STUDIO KNOWLEDGE/);
  assert.match(chat.body.messages[1].content, /clip length 4–15s/);

  // 2. References are paid: refused without confirmation.
  r = await api('POST', `/api/productions/${id}/references`, {});
  assert.equal(r.status, 402);
  assert.equal(r.data.code, 'needs_approval');
  r = await api('POST', `/api/productions/${id}/references`, { confirm: true, budget_usd: 5 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.submitted.sort(), ['char:noura:face', 'loc:bathroom', 'loc:bedroom', 'loc:car', 'loc:lecture_hall', 'prop:suv'].sort(), 'identity-dependent refs wait for the approved face');
  assert.deepEqual(r.data.waiting.sort(), ['char:noura:body', 'outfit:noura_day', 'outfit:noura_home'].sort());
  // Repeating the request does not submit duplicates.
  const before = submits(calls).length;
  await api('POST', `/api/productions/${id}/references`, { confirm: true });
  assert.equal(submits(calls).length, before, 'no duplicate reference jobs');
  r = await api('POST', `/api/productions/${id}/tick`, {});
  const ref = (k) => r.data.refs.find((x) => x.ref_key === k);
  assert.equal(ref('char:noura:face').status, 'review');
  assert.ok(ref('char:noura:face').url);
  // 3. Individual approval; the face unlocks the dependent references, which receive it as identity reference.
  r = await api('POST', `/api/productions/${id}/references/${ref('char:noura:face').id}`, { action: 'approve' });
  r = await api('POST', `/api/productions/${id}/references`, { confirm: true });
  assert.deepEqual(r.data.submitted.sort(), ['char:noura:body', 'outfit:noura_day', 'outfit:noura_home'].sort());
  const outfitJob = submits(calls).at(-1).body;
  assert.ok(JSON.stringify(outfitJob).includes('/media/'), 'approved face is sent with the outfit reference');
  r = await api('POST', `/api/productions/${id}/tick`, {});
  for (const x of r.data.refs.filter((y) => y.status === 'review' && y.ref_key !== 'loc:bedroom')) await api('POST', `/api/productions/${id}/references/${x.id}`, { action: 'approve' });
  // 4. Targeted revision of one reference: only the lighting changes.
  const bedroom = (await api('GET', `/api/productions/${id}`)).data.refs.find((x) => x.ref_key === 'loc:bedroom');
  await api('POST', `/api/productions/${id}/references/${bedroom.id}`, { action: 'reject', reasons: ['wrong_lighting'], note: 'too bright' });
  r = await api('POST', `/api/productions/${id}/references/${bedroom.id}`, { action: 'revise', instruction: 'make it pre-dawn with a warm lamp' });
  assert.deepEqual(r.data.changed, ['lighting.setup']);
  const revised = r.data.refs.find((x) => x.ref_key === 'loc:bedroom');
  assert.equal(revised.spec.environment.location, bedroom.spec.environment.location, 'location text unchanged');
  assert.equal(revised.spec.camera.lens, bedroom.spec.camera.lens, 'camera unchanged');
  // Production cannot start while a reference is open.
  r = await api('POST', `/api/productions/${id}/start`, { confirm: true, budget_usd: 20 });
  assert.equal(r.status, 409);
  r = await api('POST', `/api/productions/${id}/references`, { confirm: true });
  assert.deepEqual(r.data.submitted, ['loc:bedroom']);
  r = await api('POST', `/api/productions/${id}/tick`, {});
  const v2 = r.data.refs.find((x) => x.ref_key === 'loc:bedroom');
  assert.equal(v2.version, 2, 'new version; the rejected one stays in history');
  assert.ok(r.data.ref_history.filter((x) => x.ref_key === 'loc:bedroom').length === 2);
  await api('POST', `/api/productions/${id}/references/${v2.id}`, { action: 'approve' });
  r = await api('GET', `/api/productions/${id}`);
  assert.equal(r.data.summary.refs_ready, true);
  assert.equal(r.data.production.status, 'ready');
  assert.equal(submits(calls).filter((c) => c.url.includes('seedance')).length, 0, 'no video before references are approved');

  // 5. Cost preview: per-clip estimate from the published per-second price.
  const cost = r.data.cost;
  assert.equal(cost.items.filter((i) => i.type === 'clip').length, 6);
  const perSec = unitPrice(getModel(VIDEO), { resolution: cost.resolution }).amount;
  assert.ok(Math.abs(cost.clips_usd - 40 * perSec) < 0.01, `clips ${cost.clips_usd} vs ${40 * perSec}`);
  assert.equal(cost.unknown_items, 0);
  assert.ok(cost.committed_usd > 0, 'reference spend is tracked');

  // 6. Budget gate.
  r = await api('POST', `/api/productions/${id}/start`, { budget_usd: 20 });
  assert.equal(r.status, 402);
  r = await api('POST', `/api/productions/${id}/start`, { confirm: true, budget_usd: 3 });
  assert.equal(r.data.code, 'over_budget');
  // 7. Start; the first clip fails at the provider once (simulated) and is retried within policy.
  mockState.failNextVideo = 1;
  r = await api('POST', `/api/productions/${id}/start`, { confirm: true, budget_usd: 12 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.summary.shots_generating, 2, 'concurrency 2');
  for (let i = 0; i < 8; i++) r = await api('POST', `/api/productions/${id}/tick`, {});
  const keys = (await env.DB.prepare("SELECT idem_key FROM jobs WHERE idem_key LIKE 'prod:%:shot:%'").all()).results.map((x) => x.idem_key);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.some((k) => k.endsWith('sh1:a2')), 'failed shot retried with a new attempt key');
  assert.equal(keys.length, 7, '6 shots + 1 retry, no duplicates across 8 ticks');
  assert.ok(r.data.events.some((e) => e.kind === 'clip_failed' && /Retrying within your policy/.test(e.message)));
  assert.equal(r.data.production.status, 'review');
  assert.ok(r.data.shots.every((s) => s.qc && s.qc.uncertain.length > 0), 'visual checks are not claimed as verified');

  // 8. Recovery: a crash mid-submit leaves "submitting"; the next tick finds the existing job instead of paying again.
  const sh3 = r.data.shots.find((s) => s.shot_key === 'sh3');
  await api('POST', `/api/productions/${id}/shots/${sh3.id}`, { action: 'reject', reasons: ['bad_hands'] });
  const nSub = submits(calls).length;
  r = await api('POST', `/api/productions/${id}/shots/${sh3.id}`, { action: 'regenerate', instruction: 'push in slowly on the hands', confirm: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(submits(calls).length, nSub + 1);
  const sh3b = r.data.shots.find((s) => s.shot_key === 'sh3');
  assert.equal(sh3b.data.movement, 'dolly in');
  assert.equal(sh3b.data.shot_size, 'MCU');
  assert.equal(sh3b.data.action, sh3.data.action, 'action unchanged by targeted revision');
  await env.DB.prepare("UPDATE production_shots SET status = 'submitting' WHERE id = ?").bind(sh3.id).run();
  await env.DB.prepare("UPDATE productions SET status = 'producing' WHERE id = ?").bind(id).run();
  r = await api('POST', `/api/productions/${id}/tick`, {});
  r = await api('POST', `/api/productions/${id}/tick`, {});
  assert.equal(submits(calls).length, nSub + 1, 'resume after a crash does not resubmit');
  // Compare versions: two takes for sh3; pick the newer one.
  const takes = r.data.shots.find((s) => s.shot_key === 'sh3').data.takes;
  assert.equal(takes.length, 2);
  await api('POST', `/api/productions/${id}/shots/${sh3.id}`, { action: 'select_take', asset_id: takes[1].asset_id });

  // 9. A changed approved reference marks only dependent clips stale.
  r = await api('GET', `/api/productions/${id}`);
  for (const s of r.data.shots) await api('POST', `/api/productions/${id}/shots/${s.id}`, { action: 'accept' });
  r = await api('GET', `/api/productions/${id}`);
  assert.equal(r.data.production.status, 'assembling');

  // 10. Assembly in the Studio's stitcher (same code as the browser), upload, save, verify MP4, retrieve.
  const list = (await api('GET', `/api/productions/${id}/assembly`)).data.clips;
  assert.equal(list.length, 6);
  assert.equal(list[5].transition, 'dissolve');
  const sources = [];
  for (const c of list) sources.push(Buffer.from((await env.MEDIA.get(c.media_key)).body));
  const out = await stitchMp4(mb, sources);
  assert.equal(out.method, 'remux');
  const up = await upload(new Uint8Array(out.buffer), 'video/mp4');
  assert.ok(up.key, JSON.stringify(up));
  const ep = await api('POST', `/api/episodes/${r.data.production.episode_id}/exports`, { url: up.url, media_key: up.key, seconds: out.seconds, method: out.method, bytes: out.buffer.byteLength });
  const exp = ep.data.exports[0];
  r = await api('POST', `/api/productions/${id}/complete`, { asset_id: exp.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.verified.container, 'mp4');
  assert.equal(r.data.production.status, 'complete');
  // Retrieve it back and decode it.
  const stored = Buffer.from((await env.MEDIA.get(up.key)).body);
  const input = new mb.Input({ source: new mb.BufferSource(stored), formats: mb.ALL_FORMATS });
  const dur = await input.computeDuration();
  assert.ok(dur > 1, `decoded duration ${dur}`);
  // Originals are preserved.
  for (const c of list) assert.ok(await env.MEDIA.get(c.media_key));
  // Spend never exceeded the approved budget.
  const spend = await env.DB.prepare("SELECT SUM(CASE WHEN purpose = 'clip' THEN COALESCE(cost_usd, estimate_usd) ELSE 0 END) clips, SUM(CASE WHEN purpose = 'reference' THEN COALESCE(cost_usd, estimate_usd) ELSE 0 END) refs FROM jobs WHERE idem_key LIKE ?").bind(`prod:${id}:%`).first();
  assert.ok(spend.clips <= 12 && spend.refs <= 5, JSON.stringify(spend));
});

test('Autopilot: a new approved reference marks only dependent shots stale; budget hold stops submissions', async (t) => {
  const { env, api, calls, pid } = await setup(t);
  const id = (await api('POST', '/api/productions', { project_id: pid, story: STORY, target_seconds: 40, video_model: VIDEO, image_model: IMAGE })).data.production.id;
  await api('POST', `/api/productions/${id}/plan`, {});
  await api('POST', `/api/productions/${id}/references`, { confirm: true, budget_usd: 5 });
  let r = await api('POST', `/api/productions/${id}/tick`, {});
  await api('POST', `/api/productions/${id}/references/${r.data.refs.find((x) => x.ref_key === 'char:noura:face').id}`, { action: 'approve' });
  await api('POST', `/api/productions/${id}/references`, { confirm: true });
  r = await api('POST', `/api/productions/${id}/tick`, {});
  for (const x of r.data.refs.filter((y) => y.status === 'review')) await api('POST', `/api/productions/${id}/references/${x.id}`, { action: 'approve' });
  // Budget for only ~2 clips: production holds instead of overspending.
  await env.DB.prepare("INSERT INTO pricing (model_id, price, unit, updated_at) VALUES (?, 0.5, 'second', 'now')").bind(VIDEO).run();
  r = await api('POST', `/api/productions/${id}/start`, { confirm: true, budget_usd: 9 });
  assert.equal(r.data.code, 'over_budget', 'estimate uses your price override');
  await env.DB.prepare('DELETE FROM pricing').run();
  r = await api('POST', `/api/productions/${id}/start`, { confirm: true, budget_usd: 6.6 });
  for (let i = 0; i < 4; i++) r = await api('POST', `/api/productions/${id}/tick`, {});
  const videoJobs = (await env.DB.prepare("SELECT SUM(estimate_usd) s, COUNT(*) n FROM jobs WHERE idem_key LIKE 'prod:%:shot:%'").first());
  assert.ok(videoJobs.s <= 6.6 + 1e-9, `committed ${videoJobs.s}`);
  for (let i = 0; i < 4; i++) r = await api('POST', `/api/productions/${id}/tick`, {});
  for (const s of r.data.shots.filter((x) => x.status === 'review')) await api('POST', `/api/productions/${id}/shots/${s.id}`, { action: 'accept' });
  // Regenerate the SUV reference and approve the new version → only the driving shot goes stale.
  r = await api('GET', `/api/productions/${id}`);
  const suv = r.data.refs.find((x) => x.ref_key === 'prop:suv');
  r = await api('POST', `/api/productions/${id}/references`, { confirm: true, ref_keys: ['prop:suv'] });
  r = await api('POST', `/api/productions/${id}/tick`, {});
  const suv2 = r.data.refs.find((x) => x.ref_key === 'prop:suv');
  assert.equal(suv2.version, suv.version + 1);
  r = await api('POST', `/api/productions/${id}/references/${suv2.id}`, { action: 'approve' });
  const stale = r.data.shots.filter((s) => s.stale).map((s) => s.shot_key);
  assert.ok(stale.every((k) => k === 'sh5'), `stale: ${stale}`);
  assert.ok(r.data.events.some((e) => e.kind === 'stale' && /prop:suv affects 1 item/.test(e.message)));
});
