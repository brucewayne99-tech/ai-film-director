import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { makeEnv, signIn, client, mockICreat, ctx, fakeD1 } from './helpers.js';
import { ensureSchema, resetSchemaCache, MIGRATIONS } from '../src/lib/db.js';
import { linkExpiry, cleanSnippet } from '../src/lib/provider-files.js';

const API = 'https://api.icreat.ai/v1/';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3]);
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 9, 9]);
const videoInput = { prompt: 'my exact words', aspect: '9:16', resolution: '720P', duration: 5 };
const IMAGE_MODEL = 'google/gemini-3-1-flash-image';
const VIDEO_MODEL = 'aliyun/wan2-7/text-to-video';

async function setup(t, handlers = {}) {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  let n = 0;
  const calls = mockICreat(t, {
    [`${API}task/submit/`]: () => ({ task_id: `tk${++n}` }),
    [`${API}task/result`]: (b) => ({ status: 'SUCCEEDED', result: [{ type: 'Video', url: `https://cdn.example.com/${b.task_id}.mp4`, download_url: `https://dl.example.com/${b.task_id}.mp4` }], costUSD: 0.42 }),
    'https://cdn.example.com/': () => new Response(MP4, { headers: { 'content-length': String(MP4.length) } }),
    'https://dl.example.com/': () => new Response(MP4, { headers: { 'content-length': String(MP4.length) } }),
    ...handlers,
  });
  const { data } = await api('POST', '/api/projects', { title: 'Media test', aspect: '9:16' });
  return { env, api, calls, pid: data.project.id };
}
const submits = (calls) => calls.filter((c) => c.url.includes('task/submit')).length;
const headerOf = (call, name) => { const h = call.headers || {}; return h[name] ?? h[name.toLowerCase()]; };

test('Every download attempt is recorded, and the raw iCreat result is kept', async (t) => {
  const { env, api, pid } = await setup(t, {
    'https://dl.example.com/': () => new Response('<Error><Code>AccessDenied</Code>\r\n<Message>Request has expired</Message></Error>', { status: 403 }),
    'https://cdn.example.com/': () => new Response('error code: 1010', { status: 403 }),
  });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  const res = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(res.data.job.status, 'store_failed');
  assert.ok(res.data.job.next_retry_at, 'an automatic retry is scheduled');
  const detail = await api('GET', `/api/jobs/${r.data.job.id}`);
  const raw = JSON.parse(detail.data.job.raw_result);
  assert.equal(raw.result[0].download_url, 'https://dl.example.com/tk1.mp4');
  const at = detail.data.attempts;
  assert.equal(at.length, 4, 'download_url and url, each plain and browser-like');
  const dl = at.find((a) => a.url_kind === 'download_url');
  assert.equal(dl.host, 'dl.example.com');
  assert.equal(dl.status, 403);
  assert.equal(dl.body_snippet, '<Error><Code>AccessDenied</Code> <Message>Request has expired</Message></Error>', 'line breaks become spaces; letters are kept');
  assert.ok(at.some((a) => a.url_kind === 'url' && a.body_snippet === 'error code: 1010'), 'the second link\'s answer is not overwritten');
  assert.equal(env.MEDIA.store.size, 0);
});

test('A browser-like request is tried when the plain request is refused', async (t) => {
  const { env, api, pid, calls } = await setup(t, {
    'https://dl.example.com/': (_b, all) => headerOf(all.at(-1), 'user-agent') ? new Response(MP4) : new Response('Forbidden', { status: 403 }),
  });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  const res = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(res.data.job.status, 'completed');
  assert.equal(env.MEDIA.store.size, 1);
  const third = calls.filter((c) => c.url.startsWith('https://dl.example.com/'));
  assert.equal(third.length, 2);
  for (const c of third) assert.equal(headerOf(c, 'authorization'), undefined, 'the API key is never sent to a third-party host');
});

test('The API key is sent only to iCreat file hosts', async (t) => {
  const { api, pid, calls } = await setup(t, {
    [`${API}task/result`]: (b) => ({ status: 'SUCCEEDED', result: [{ url: `https://files.icreat.ai/${b.task_id}.mp4` }] }),
    'https://files.icreat.ai/': (_b, all) => headerOf(all.at(-1), 'authorization') === 'Bearer sk-test-key' ? new Response(MP4) : new Response('{"error":"unauthorized"}', { status: 401 }),
  });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  const res = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(res.data.job.status, 'completed');
  assert.equal(calls.filter((c) => c.url.startsWith('https://files.icreat.ai/')).length, 3);
});

test('Diagnose is free: it reads the result and tests links but never submits or stores', async (t) => {
  let fixed = false;
  const { env, api, pid, calls } = await setup(t, {
    'https://dl.example.com/': () => (fixed ? new Response(MP4) : new Response('denied', { status: 403 })),
    'https://cdn.example.com/': () => (fixed ? new Response(MP4) : new Response('denied', { status: 403 })),
  });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  const before = submits(calls);
  const d = await api('POST', `/api/jobs/${r.data.job.id}/diagnose`, {});
  assert.equal(d.status, 200);
  assert.equal(submits(calls), before, 'no generation submitted');
  assert.equal(env.MEDIA.store.size, 0, 'nothing stored');
  assert.equal(d.data.report.attempts.length, 8, '2 links x 4 variants (plain, manual redirect, browser, referer)');
  assert.match(d.data.report.summary, /All 8 requests failed/);
  assert.equal(d.data.job.status, 'store_failed', 'diagnose does not change the job state');
  fixed = true;
  const d2 = await api('POST', `/api/jobs/${r.data.job.id}/diagnose`, {});
  assert.match(d2.data.report.summary, /succeeded/);
  assert.match(d2.data.report.attempts[0].body_snippet, /video\/mp4/);
  const retry = await api('POST', `/api/jobs/${r.data.job.id}/store`, {});
  assert.equal(retry.data.job.status, 'completed');
  assert.equal(submits(calls), before);
});

test('A partly failed multi-image job keeps stored outputs and downloads only the missing one on retry', async (t) => {
  let secondFails = true;
  const { env, api, pid, calls } = await setup(t, {
    [`${API}task/result`]: () => ({ status: 'SUCCEEDED', result: [{ url: 'https://img.example.com/1.png' }, { url: 'https://img.example.com/2.png' }], costUSD: 0.1 }),
    'https://img.example.com/1.png': () => new Response(PNG),
    'https://img.example.com/2.png': () => (secondFails ? new Response('nope', { status: 403 }) : new Response(PNG)),
  });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: IMAGE_MODEL, input: { prompt: 'two images', aspect: '1:1', size: '1K' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const res = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(res.data.job.status, 'store_failed');
  assert.match(res.data.job.error, /output 2 of 2/);
  assert.equal(env.MEDIA.store.size, 1, 'output 1 is stored and tracked in the ledger');
  const assetsBefore = (await api('GET', '/api/assets')).data.assets.length;
  assert.equal(assetsBefore, 0, 'no assets appear until the whole job is stored');
  secondFails = false;
  const firstDownloads = calls.filter((c) => c.url === 'https://img.example.com/1.png').length;
  const retry = await api('POST', `/api/jobs/${r.data.job.id}/store`, {});
  assert.equal(retry.data.job.status, 'completed');
  assert.equal(calls.filter((c) => c.url === 'https://img.example.com/1.png').length, firstDownloads, 'output 1 is not downloaded again');
  assert.equal(env.MEDIA.store.size, 2, 'no duplicate or orphan objects');
  assert.equal((await api('GET', '/api/assets')).data.assets.length, 2);
});

test('The cron retries failed downloads automatically with backoff', async (t) => {
  let up = false;
  const { env, api, pid } = await setup(t, {
    'https://dl.example.com/': () => (up ? new Response(MP4) : new Response('busy', { status: 403 })),
    'https://cdn.example.com/': () => new Response('busy', { status: 403 }),
  });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  env.DB._sql.prepare("UPDATE jobs SET next_retry_at = '2000-01-01T00:00:00.000Z'").run();
  up = true;
  const c = ctx();
  await worker.scheduled({}, env, c);
  await Promise.all(c.waits);
  const job = (await api('GET', `/api/jobs/${r.data.job.id}`)).data.job;
  assert.equal(job.status, 'completed');
  assert.equal(job.store_attempts, 2);
});

test('Large files stream to R2 when the runtime supports fixed-length streams', async (t) => {
  let used = 0;
  globalThis.FixedLengthStream = class extends TransformStream { constructor(n) { super(); used = n; } };
  t.after(() => { delete globalThis.FixedLengthStream; });
  const big = new Uint8Array(3 * 1024 * 1024); big.set(MP4);
  const { env, api, pid } = await setup(t, { 'https://dl.example.com/': () => new Response(big, { headers: { 'content-length': String(big.length) } }) });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  const res = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(res.data.job.status, 'completed');
  assert.equal(used, big.length);
  assert.equal([...env.MEDIA.store.values()][0].body.length, big.length);
});

test('An unknown submission can be linked to its iCreat task ID', async (t) => {
  const { api, pid } = await setup(t, { [`${API}task/submit/`]: () => { throw new TypeError('network down'); } });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  assert.equal(r.data.job.status, 'unknown');
  const bad = await api('POST', `/api/jobs/${r.data.job.id}/attach-task`, { task_id: 'x' });
  assert.equal(bad.status, 400);
  const ok = await api('POST', `/api/jobs/${r.data.job.id}/attach-task`, { task_id: 'task-abc123' });
  assert.equal(ok.data.job.status, 'submitted');
  const done = await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  assert.equal(done.data.job.status, 'completed');
});

test('Migrations upgrade a database created before migrations existed, and run once', async () => {
  const db = fakeD1();
  resetSchemaCache();
  await MIGRATIONS[0].up(db);
  db._sql.prepare("INSERT INTO jobs (id, status) VALUES ('old', 'completed')").run();
  await ensureSchema(db);
  const cols = db._sql.prepare('PRAGMA table_info(jobs)').all().map((c) => c.name);
  for (const c of ['raw_result', 'store_attempts', 'next_retry_at', 'clip_id']) assert.ok(cols.includes(c), c);
  assert.equal(db._sql.prepare("SELECT status FROM jobs WHERE id = 'old'").get().status, 'completed', 'existing rows are kept');
  resetSchemaCache();
  await ensureSchema(db);
  assert.equal(db._sql.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get().n, MIGRATIONS.length);
});

test('Link expiry is read from signed URLs without keeping the signature', () => {
  assert.equal(linkExpiry('https://x.example.com/a.mp4?X-Amz-Date=20261216T100000Z&X-Amz-Expires=3600&X-Amz-Signature=abc'), '2026-12-16T11:00:00.000Z');
  assert.equal(linkExpiry('https://x.example.com/a.mp4?Expires=1797000000&Signature=abc'), new Date(1797000000e3).toISOString());
  assert.equal(linkExpiry('https://x.example.com/a.mp4'), null);
  assert.equal(cleanSnippet('a\r\nb sk-1', { ICREAT_API_KEY: 'sk-1' }), 'a b [redacted]');
});

test('Diagnose explains the likely 403 cause in plain words (no download, no generation)', async () => {
  const { explainFailure } = await import('../src/lib/provider-files.js');
  const r = (o) => ({ variant: 'plain', status: 403, host: 'files.example.com', ...o });
  assert.equal(explainFailure([r({ body_snippet: '<Error><Code>SignatureDoesNotMatch</Code></Error>' })]).cause, 'signature');
  assert.equal(explainFailure([r({ body_snippet: '<Error><Code>AccessDenied</Code><Message>Request has expired</Message></Error>' })]).cause, 'expired');
  assert.equal(explainFailure([r({ body_snippet: '[server=cloudflare cf-ray=yes] error code: 1010' }), r({ variant: 'browser', body_snippet: '[server=cloudflare cf-ray=yes] error code: 1010' })]).cause, 'worker_blocked');
  assert.equal(explainFailure([r({ body_snippet: '[server=cloudflare cf-ray=yes cf-mitigated=challenge] <html>Just a moment...</html>' })]).cause, 'worker_blocked');
  assert.equal(explainFailure([r({ status: 401, body_snippet: '{"error":"Unauthorized"}' })]).cause, 'needs_key');
  assert.equal(explainFailure([r({ body_snippet: '<Error><Code>AccessDenied</Code></Error>' })]).cause, 'storage_denied');
  assert.equal(explainFailure([r({ body_snippet: 'nothing useful' })]), null, 'no guess without evidence');
  assert.equal(explainFailure([r({ body_snippet: 'error code: 1010' }), { variant: 'browser', status: 200 }]), null, 'not explained as a failure when one variant worked');
});

test('Diagnose names a Cloudflare block on Worker requests as the likely cause', async (t) => {
  const blocked = () => new Response('error code: 1010', { status: 403, headers: { server: 'cloudflare', 'cf-ray': '8f00-FRA' } });
  const { api, pid, calls } = await setup(t, { 'https://dl.example.com/': blocked, 'https://cdn.example.com/': blocked });
  const r = await api('POST', '/api/jobs', { project_id: pid, model_id: VIDEO_MODEL, input: videoInput });
  await api('POST', `/api/jobs/${r.data.job.id}/refresh`, {});
  const before = submits(calls);
  const d = await api('POST', `/api/jobs/${r.data.job.id}/diagnose`, {});
  assert.equal(d.data.report.likely_cause, 'worker_blocked');
  assert.match(d.data.report.summary, /refuses requests that come from a Cloudflare Worker/);
  assert.match(d.data.report.attempts[0].body_snippet, /server=cloudflare/);
  assert.equal(submits(calls), before, 'no generation submitted');
});
