import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { makeEnv, signIn, client, mockICreat, ctx } from './helpers.js';

const API = 'https://api.icreat.ai/v1/';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0]);
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);
const chat = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }] });

async function setup(t, handlers = {}, envExtra = {}) {
  const env = makeEnv(envExtra);
  const api = client(env, await signIn(env));
  let n = 0;
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: () => chat({ prompt: 'Slow push-in on Lina, rain on the window', notes: 'Kept your wording.', settings: {} }),
    [`${API}task/submit/`]: () => ({ task_id: `tk${++n}` }),
    [`${API}task/result`]: (b) => ({ status: 'SUCCEEDED', result: [{ url: `https://cdn.example.com/${b.task_id}.mp4` }], costUSD: 0.42 }),
    'https://cdn.example.com/': () => new Response(MP4),
    ...handlers,
  });
  const { data } = await api('POST', '/api/projects', { title: 'Ep test', aspect: '9:16' });
  return { env, api, calls, pid: data.project.id };
}

const videoInput = { prompt: 'my exact words', aspect: '9:16', resolution: '720P', duration: 5 };

test('Manual mode: generation calls only the generation API, never the Director', async (t) => {
  const { api, calls, pid } = await setup(t);
  const r = await api('POST', '/api/jobs', { mode: 'manual', project_id: pid, model_id: 'aliyun/wan2-7/text-to-video', input: videoInput });
  assert.equal(r.data.job.status, 'submitted');
  assert.equal(calls.filter((c) => c.url.includes('chat/completions')).length, 0);
  assert.equal(calls.find((c) => c.url.includes('task/submit')).body.input.prompt, 'my exact words');
});

test('Director prompt help is refused in Manual mode and works in AI Director mode', async (t) => {
  const spec = { intent: 'Rain on a window at night', subjects: [], environment: { location: 'apartment window, rain outside' }, camera: { shot_size: 'close-up', movement: 'slow push-in' },
    lighting: { setup: 'street light through rain' }, style: { medium: 'cinematic' }, video: { duration: 5, beats: [{ t: '0-5s', action: 'rain streaks down the glass' }] }, aspect: '9:16' };
  const { api, calls, pid } = await setup(t, { [`${API}chat/completions`]: () => chat({ spec, explanation: 'Quiet rain shot.' }) });
  const refused = await api('POST', '/api/studio/assist', { project_id: pid, kind: 'video', model_id: 'aliyun/wan2-7/text-to-video', request: 'rainy window' });
  assert.equal(refused.status, 409);
  assert.equal(calls.length, 0);
  const modes = await api('PUT', '/api/modes', { project_id: pid, kind: 'video', mode: 'director' });
  assert.equal(modes.data.video, 'director');
  await api('PUT', '/api/modes', { project_id: pid, kind: 'video', director: 'grok-4.6' });
  const ok = await api('POST', '/api/studio/assist', { project_id: pid, kind: 'video', model_id: 'aliyun/wan2-7/text-to-video', request: 'rainy window' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.match(ok.data.prompt, /push-in/i, 'the engine compiles the Director spec for this video model');
  assert.equal(ok.data.director, 'grok-4.6');
  assert.equal(calls.at(-1).body.model, 'grok-4.6');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0, 'assist never generates');
  const img = await api('POST', '/api/studio/assist', { project_id: pid, kind: 'image', model_id: 'google/gemini-3-1-flash-image', request: 'x' });
  assert.equal(img.status, 409, 'Image Studio keeps its own mode');
});

test('A job is completed only after the file is stored and verified in R2', async (t) => {
  const { env, api, pid } = await setup(t);
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: 'aliyun/wan2-7/text-to-video', input: videoInput });
  const done = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(done.data.job.status, 'completed');
  assert.equal(done.data.job.cost_usd, 0.42);
  const [key] = [...env.MEDIA.store.keys()];
  assert.match(key, /^gen\/ast_[a-z0-9]+\.mp4$/);
  const token = await (await import('./helpers.js')).signIn(env);
  const dl = await worker.fetch(new Request(`https://studio.test/media/${key}?download=1`, { headers: { authorization: `Bearer ${token}` } }), env, ctx());
  assert.match(dl.headers.get('content-disposition'), /attachment/);
  assert.equal(dl.headers.get('content-type'), 'video/mp4');
});

test('Without R2 the job is store_failed, and retry stores it once R2 is back', async (t) => {
  const { env, api, pid } = await setup(t);
  const media = env.MEDIA;
  env.MEDIA = undefined;
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: 'aliyun/wan2-7/text-to-video', input: videoInput });
  const first = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(first.data.job.status, 'store_failed');
  assert.match(first.data.job.error, /R2/);
  env.MEDIA = media;
  const retry = await api('POST', `/api/jobs/${r.data.job.id}/store`, {});
  assert.equal(retry.data.job.status, 'completed');
});

test('Expired provider links and non-media responses are not marked successful', async (t) => {
  const { api, pid } = await setup(t, { 'https://cdn.example.com/': () => new Response('<html>expired</html>', { status: 403 }) });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: 'aliyun/wan2-7/text-to-video', input: videoInput });
  const res = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(res.data.job.status, 'store_failed');
  assert.match(res.data.job.error, /HTTP 403/);
  assert.match(res.data.job.error, /<html>expired<\/html>/, 'the provider message is shown unaltered');
  assert.match(res.data.job.error, /cdn\.example\.com/);
  assert.match(res.data.job.error, /No new generation was submitted/);
});

test('Concurrent refreshes store the result once', async (t) => {
  const { env, api, pid } = await setup(t);
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: 'aliyun/wan2-7/text-to-video', input: videoInput });
  await Promise.all([api('POST', `/api/jobs/${r.data.job.id}/refresh`, {}), api('POST', `/api/jobs/${r.data.job.id}/refresh`, {})]);
  assert.equal(env.MEDIA.store.size, 1);
});

test('Episodes: generate clips, replace one without touching others, keep old takes', async (t) => {
  const { api, calls, pid } = await setup(t);
  const ep = await api('POST', `/api/projects/${pid}/episodes`, { title: 'Pilot', clips: 3, clip_seconds: 5, model_id: 'aliyun/wan2-7/text-to-video', settings: { aspect: '9:16', resolution: '720P' } });
  assert.equal(ep.data.clips.length, 3);
  const [c1, c2] = ep.data.clips;
  for (const c of [c1, c2]) {
    await api('PATCH', `/api/clips/${c.id}`, { prompt: `clip ${c.position}` });
    const g = await api('POST', `/api/clips/${c.id}/generate`, { idemKey: `g-${c.id}` });
    await api('POST', `/api/jobs/${g.data.job.id}/refresh`, {});
  }
  const sub = calls.filter((c) => c.url.includes('task/submit'));
  assert.deepEqual(sub[0].body.parameters, { resolution: '720P', ratio: '9:16', duration: 5, watermark: false });
  let e = (await api('GET', `/api/episodes/${ep.data.episode.id}`)).data;
  const before2 = e.clips[1].current_asset;
  const firstTake = e.clips[0].current_asset;
  const re = await api('POST', `/api/clips/${c1.id}/generate`, { idemKey: 'replace-1' });
  await api('POST', `/api/jobs/${re.data.job.id}/refresh`, {});
  e = (await api('GET', `/api/episodes/${ep.data.episode.id}`)).data;
  assert.notEqual(e.clips[0].current_asset, firstTake);
  assert.equal(e.clips[0].takes.length, 2);
  assert.equal(e.clips[1].current_asset, before2);
  const back = await api('PATCH', `/api/clips/${c1.id}`, { current_asset: firstTake, approved: true });
  assert.equal(back.data.clips[0].current_asset, firstTake);
  assert.equal(back.data.clips[0].approved, true);
  assert.ok(Math.abs(e.cost - 1.26) < 1e-9);
  const spend = await api('GET', `/api/spending?project=${pid}`);
  assert.ok(Math.abs(spend.data.byEpisode[0].cost - 1.26) < 1e-9);
});

test('Director config: layers merge by section, Spicy text is per Director, reset restores defaults, export/import round-trips', async (t) => {
  const { api, calls, pid } = await setup(t, { [`${API}chat/completions`]: () => chat({ reply: 'ok', actions: [] }) });
  await api('PATCH', `/api/projects/${pid}`, { spicy: true, director_model: 'kimi-k3' });
  await api('PUT', '/api/director-config', { scope: 'shared', sections: [{ id: 'craft', title: 'Creative approach', text: 'MY SHARED CRAFT' }, { id: 'tone', title: 'Tone', text: 'Always cinematic.' }] });
  await api('PUT', '/api/director-config', { scope: 'director:kimi-k3', sections: [{ id: 'continuity', title: 'Continuity', text: '', enabled: false }], spicy: 'KIMI SPICY TEXT' });
  const eff = await api('GET', `/api/director-config?project=${pid}&model=kimi-k3`);
  const craft = eff.data.effective.sections.find((s) => s.id === 'craft');
  assert.equal(craft.source, 'shared');
  assert.equal(eff.data.effective.spicySource, 'director:kimi-k3');
  await api('POST', `/api/projects/${pid}/director`, { message: 'hi' });
  const sys = calls.at(-1).body.messages[0].content;
  assert.match(sys, /MY SHARED CRAFT/);
  assert.match(sys, /Always cinematic/);
  assert.doesNotMatch(sys, /## Continuity/);
  assert.match(sys, /All characters are adults/, 'locked rule always present');
  assert.match(calls.at(-1).body.messages[1].content, /KIMI SPICY TEXT/);
  const exp = await api('GET', '/api/director-config/export');
  assert.equal(exp.data.configs.length, 2);
  await api('DELETE', '/api/director-config?scope=shared');
  const reset = await api('GET', `/api/director-config?project=${pid}&model=kimi-k3`);
  assert.equal(reset.data.effective.sections.find((s) => s.id === 'craft').source, 'default');
  const imp = await api('POST', '/api/director-config/import', exp.data);
  assert.equal(imp.data.imported, 2);
  const bad = await api('PUT', '/api/director-config', { scope: 'evil;drop', sections: [] });
  assert.equal(bad.status, 400);
});

test('Price overrides and asset search', async (t) => {
  const { api, pid } = await setup(t);
  const o = await api('PUT', '/api/pricing/aliyun%2Fwan2-7%2Ftext-to-video', { price: 0.05, unit: 'second', note: 'from my console' });
  assert.equal(o.data.override.price, 0.05);
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: 'aliyun/wan2-7/text-to-video', input: videoInput });
  await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  const found = await api('GET', '/api/assets?q=exact');
  assert.equal(found.data.assets.length, 1);
  assert.equal(found.data.assets[0].cost_usd, 0.42);
  const none = await api('GET', '/api/assets?q=nothing-matches');
  assert.equal(none.data.assets.length, 0);
});
