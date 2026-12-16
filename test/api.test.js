import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { makeEnv, signIn, client, mockICreat, ctx } from './helpers.js';

const API = 'https://api.icreat.ai/v1/';

test('health is open and reports configuration', async () => {
  const env = makeEnv();
  const res = await worker.fetch(new Request('https://s.test/api/health'), env, ctx());
  const data = await res.json();
  assert.equal(data.database, true);
  assert.equal(data.secrets, true);
});

test('API requires a valid session token', async () => {
  const env = makeEnv();
  const api = client(env, 'v1.9999999999999.bad');
  assert.equal((await api('GET', '/api/projects')).status, 401);
});

test('wrong password is rejected and repeated failures are rate limited', async () => {
  const env = makeEnv();
  let last;
  for (let i = 0; i < 9; i++) {
    last = await worker.fetch(new Request('https://s.test/api/login', { method: 'POST', body: JSON.stringify({ password: 'nope' }) }), env, ctx());
  }
  assert.equal(last.status, 429);
});

test('projects persist and update', async () => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const created = await api('POST', '/api/projects', { title: 'Rain', aspect: '9:16', spicy: true, director_model: 'kimi-k3' });
  assert.equal(created.status, 200);
  const id = created.data.project.id;
  const upd = await api('PATCH', `/api/projects/${id}`, { genre: 'Drama', automation: 'manual' });
  assert.equal(upd.data.project.genre, 'Drama');
  assert.equal(upd.data.project.director_model, 'kimi-k3');
  const list = await api('GET', '/api/projects');
  assert.equal(list.data.projects.length, 1);
});

test('catalog marks integration status and exposes controls only for adapters', async () => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const { data } = await api('GET', '/api/catalog');
  const nb = data.models.find((m) => m.id === 'google/gemini-3-1-flash-image/text-to-image');
  assert.equal(nb.status, 'ready');
  assert.deepEqual(nb.controls.sizes, ['1K', '2K', '4K']);
  const listed = data.models.find((m) => m.id === 'kwaivgi/kling-v3-omni');
  assert.equal(listed.status, 'listed');
  assert.equal(listed.controls, null);
  assert.ok(data.models.every((m) => m.liveVerified === false));
});

test('image job: payload compiled per model, prompt unchanged, idempotent, result saved to R2', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {
    [`${API}task/submit/`]: () => ({ task_id: 'tk1' }),
    [`${API}task/result`]: () => ({ status: 'SUCCEEDED', result: [{ type: 'Image', url: 'https://cdn.example.com/a.png' }], costUSD: 0.04 }),
    'https://cdn.example.com/': () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]), { headers: { 'content-type': 'image/png' } }),
  });
  const input = { prompt: 'Close-up, wet hair, iPhone 18 Pro Max shot', aspect: '9:16', size: '2K', references: [{ url: 'https://studio.test/media/up/abc.png', role: 'face' }] };
  const first = await api('POST', '/api/jobs', { idemKey: 'k-1', model_id: 'google/gemini-3-1-flash-image', input });
  assert.equal(first.data.job.status, 'submitted');
  const submit = calls.find((c) => c.url.includes('task/submit'));
  assert.equal(submit.url, `${API}task/submit/google/gemini-3-1-flash-image`);
  assert.match(submit.body.image[0], /^https:\/\/studio\.test\/media\/up\/abc\.png\?exp=\d+&sig=[\w-]+$/, 'Studio files are sent to iCreat as short-lived signed links');
  assert.deepEqual({ ...submit.body, image: submit.body.image.map((u) => u.split('?')[0]) }, { prompt: input.prompt, image: ['https://studio.test/media/up/abc.png'], aspect_ratio: '9:16', image_size: '2K' });
  assert.equal(submit.headers.authorization, 'Bearer sk-test-key');

  const again = await api('POST', '/api/jobs', { idemKey: 'k-1', model_id: 'google/gemini-3-1-flash-image', input });
  assert.equal(again.data.duplicate, true);
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 1);

  const c = ctx();
  const refreshed = await api('POST', `/api/jobs/${first.data.job.id}/refresh`, {}, c);
  await Promise.all(c.waits);
  assert.equal(refreshed.data.job.status, 'completed');
  assert.equal(refreshed.data.job.cost_usd, 0.04);
  assert.equal(env.MEDIA.store.size, 1);
  const assets = await api('GET', '/api/assets');
  assert.match(assets.data.assets[0].url, /^https:\/\/studio\.test\/media\/gen\//);
});

test('ambiguous network failure marks the job unknown and is never resubmitted', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  let submits = 0;
  t.mock.method(globalThis, 'fetch', async () => { submits++; throw new TypeError('network down'); });
  const res = await api('POST', '/api/jobs', { idemKey: 'k-2', model_id: 'aliyun/wan2-7/text-to-video', input: { prompt: 'x', aspect: '9:16', resolution: '720P', duration: 5 } });
  assert.equal(res.data.job.status, 'unknown');
  assert.equal(submits, 1);
});

test('invalid controls are rejected before anything is sent', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {});
  const res = await api('POST', '/api/jobs', { model_id: 'aliyun/wan2-7/text-to-video', input: { prompt: 'x', aspect: '9:16', resolution: '720P', duration: 30 } });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /4–15/);
  const listed = await api('POST', '/api/jobs', { model_id: 'kwaivgi/kling-v3-omni', input: { prompt: 'x' } });
  assert.equal(listed.status, 400);
  assert.equal(calls.length, 0);
});

test('provider errors are shown as returned', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  mockICreat(t, { [`${API}task/submit/`]: () => new Response(JSON.stringify({ error: { message: 'content rejected by provider' } }), { status: 400 }) });
  const res = await api('POST', '/api/jobs', { model_id: 'google/gemini-3-1-flash-image/text-to-image', input: { prompt: 'x', aspect: '1:1', size: '1K' } });
  assert.equal(res.data.job.status, 'failed');
  assert.match(res.data.job.error, /content rejected by provider/);
  assert.doesNotMatch(res.data.job.error, /sk-test-key/);
});

test('media upload stores to R2 and is served only to the owner or a signed link', async () => {
  const env = makeEnv();
  const login = await worker.fetch(new Request('https://s.test/api/login', { method: 'POST', body: JSON.stringify({ password: env.APP_PASSWORD }) }), env, ctx());
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /^afd_session=.+HttpOnly; SameSite=Lax/);
  assert.match(cookie, /Secure/);
  const { token } = await login.json();
  const up = await worker.fetch(new Request('https://s.test/api/media', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png' }, body: new Uint8Array([9, 8, 7]) }), env, ctx());
  const { key, url } = await up.json();
  assert.match(url, /^https:\/\/s\.test\/media\/up\//);
  const anon = await worker.fetch(new Request(`https://s.test/media/${key}`), env, ctx());
  assert.equal(anon.status, 401, 'files are private');
  const got = await worker.fetch(new Request(`https://s.test/media/${key}`, { headers: { cookie: cookie.split(';')[0] } }), env, ctx());
  assert.equal(got.status, 200);
  assert.match(got.headers.get('cache-control'), /^private/);
  const { signMediaUrl } = await import('../src/lib/media-auth.js');
  const signed = await signMediaUrl(env, url, 60);
  assert.equal((await worker.fetch(new Request(signed), env, ctx())).status, 200, 'a signed link works without a session');
  const tampered = signed.replace(/sig=./, 'sig=x');
  assert.equal((await worker.fetch(new Request(tampered), env, ctx())).status, 401);
  const expired = await signMediaUrl(env, url, -10);
  assert.equal((await worker.fetch(new Request(expired), env, ctx())).status, 401, 'expired links are refused');
  assert.equal(got.headers.get('content-type'), 'image/png');
  const bad = await worker.fetch(new Request('https://s.test/api/media', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'text/html' }, body: 'x' }), env, ctx());
  assert.equal(bad.status, 415);
});

test('reference URLs must be public HTTPS', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  mockICreat(t, {});
  for (const url of ['http://example.com/a.png', 'https://127.0.0.1/a.png', 'https://localhost/a.png']) {
    const res = await api('POST', '/api/jobs', { model_id: 'google/gemini-3-1-flash-image', input: { prompt: 'x', aspect: '1:1', size: '1K', references: [{ url }] } });
    assert.equal(res.status, 400, url);
  }
});

test('works without database: clear setup error', async () => {
  const env = makeEnv({ DB: undefined });
  const res = await worker.fetch(new Request('https://s.test/api/login', { method: 'POST', body: JSON.stringify({ password: 'secret-pass' }) }), env, ctx());
  const token = (await res.json()).token;
  const api = client(env, token);
  const r = await api('GET', '/api/projects');
  assert.equal(r.status, 503);
  assert.match(r.data.error, /D1/);
});
