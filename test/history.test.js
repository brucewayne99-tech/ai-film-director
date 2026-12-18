import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';

const API = 'https://api.icreat.ai/v1/';
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 9, 9]);
const VIDEO = 'aliyun/wan2-7/text-to-video';
const input = (p) => ({ prompt: p, aspect: '9:16', resolution: '720P', duration: 5 });

async function setup(t, handlers = {}) {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  let n = 0;
  const calls = mockICreat(t, {
    [`${API}task/submit/`]: () => ({ task_id: `tk${++n}` }),
    [`${API}task/result`]: (b) => (b.task_id === 'tk3' ? { status: 'FAILED', error: 'content rejected by provider' } : { status: 'SUCCEEDED', result: [{ url: `https://cdn.example.com/${b.task_id}.mp4` }], costUSD: 0.5 }),
    'https://cdn.example.com/tk2': () => new Response('gone', { status: 403 }),
    'https://cdn.example.com/': () => new Response(MP4),
    ...handlers,
  });
  const { data } = await api('POST', '/api/projects', { title: 'History test' });
  return { env, api, calls, pid: data.project.id };
}

test('History lists every generation with its files, status, model and cost, newest first, with filters and paging', async (t) => {
  const { api, pid } = await setup(t);
  for (const p of ['sunrise over the harbor', 'storm at night', 'rejected one', 'pending one']) {
    const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO, input: input(p) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    if (p !== 'pending one') await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  }
  const all = (await api('GET', '/api/history')).data;
  assert.equal(all.items.length, 4);
  assert.equal(all.items[0].input.prompt, 'pending one');
  const done = all.items.find((i) => i.input.prompt === 'sunrise over the harbor');
  assert.equal(done.status, 'completed');
  assert.equal(done.assets.length, 1);
  assert.match(done.assets[0].url, /\/media\/gen\//);
  assert.equal(done.cost_usd, 0.5);
  assert.equal(done.project_title, 'History test');
  assert.equal(done.model_name, 'Wan 2.7 Text-to-Video');
  assert.equal((await api('GET', '/api/history?status=store_failed')).data.items[0].input.prompt, 'storm at night');
  const failed = (await api('GET', '/api/history?status=failed')).data.items;
  assert.equal(failed[0].error, 'content rejected by provider');
  assert.equal((await api('GET', '/api/history?status=pending')).data.items.length, 1);
  assert.equal((await api('GET', '/api/history?q=harbor')).data.items.length, 1);
  const p1 = (await api('GET', '/api/history?limit=2')).data;
  assert.equal(p1.items.length, 2);
  const p2 = (await api('GET', `/api/history?limit=2&before=${encodeURIComponent(p1.next)}`)).data;
  assert.equal(p2.items.length, 2);
  assert.notEqual(p2.items[0].id, p1.items[1].id);
  const counts = (await api('GET', '/api/history/counts')).data;
  assert.deepEqual({ ...counts }, { total: 4, done: 1, pending: 1, failed: 1, store_failed: 1 });
});

test('Hiding an asset removes it from History and the library but keeps the file; it can be restored', async (t) => {
  const { env, api, pid } = await setup(t);
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO, input: input('keep me') });
  await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  const [item] = (await api('GET', '/api/history')).data.items;
  const id = item.assets[0].id;
  await api('PATCH', `/api/assets/${id}`, { hidden: true, favorite: true });
  assert.equal((await api('GET', '/api/history')).data.items[0].assets.length, 0);
  assert.equal((await api('GET', '/api/assets')).data.assets.length, 0);
  assert.equal(env.MEDIA.store.size, 1, 'the file is not deleted');
  assert.equal((await api('GET', '/api/assets?hidden=1')).data.assets.length, 1);
  await api('PATCH', `/api/assets/${id}`, { hidden: false });
  assert.equal((await api('GET', '/api/assets?favorite=1')).data.assets.length, 1);
});

test('The daily spending limit blocks paid requests that would exceed it, before anything is sent', async (t) => {
  const { api, calls, pid } = await setup(t);
  const set = await api('PUT', '/api/limits', { daily_limit_usd: 1 });
  assert.equal(set.data.daily_limit_usd, 1);
  // Wan 2.7 720P is priced per second on its model page; 5 s is the estimate.
  const r1 = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO, input: input('first') });
  const est = r1.data.job.estimate_usd;
  assert.ok(est > 0, 'an estimate is stored on the job');
  const before = calls.filter((c) => c.url.includes('task/submit')).length;
  let blocked = null;
  for (let i = 0; i < 10 && !blocked; i++) {
    const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO, input: input(`again ${i}`) });
    if (r.status === 402) blocked = r;
  }
  assert.ok(blocked, 'eventually blocked');
  assert.equal(blocked.data.code, 'daily_limit');
  const after = calls.filter((c) => c.url.includes('task/submit')).length;
  const ok = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO, input: input('override'), allowOverLimit: true });
  assert.equal(ok.status, 200, 'an explicit override is possible');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, after + 1);
  assert.ok(after > before);
  await api('PUT', '/api/limits', { daily_limit_usd: '' });
  assert.equal((await api('GET', '/api/limits')).data.daily_limit_usd, null);
});

test('A model becomes "verified" only after a real result is stored from it', async (t) => {
  const { api, pid } = await setup(t);
  const before = (await api('GET', '/api/catalog')).data.models.find((m) => m.id === VIDEO);
  assert.equal(before.verification, 'documented');
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO, input: input('x') });
  await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  const after = (await api('GET', '/api/catalog')).data.models.find((m) => m.id === VIDEO);
  assert.equal(after.verification, 'verified');
  assert.equal(after.check.successes, 1);
  const listed = (await api('GET', '/api/catalog')).data.models.find((m) => m.status === 'listed');
  assert.equal(listed.verification, 'unavailable');
});
