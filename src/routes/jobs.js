import { all, first, parse, run } from '../lib/db.js';
import { bad, str } from '../lib/http.js';
import { now, uid } from '../lib/ids.js';
import { icreat, ProviderError } from '../lib/icreat.js';
import { getModel } from '../catalog/models.js';
import { buildPayload, headersFor } from '../catalog/adapters.js';
import { signInput } from '../lib/media-auth.js';
import { estimateUSD } from '../catalog/estimate.js';
import { attempt, saveAttempt, storeVariants, diagnoseVariants, streamToR2, StoreError, sniff, cleanSnippet, explainFailure } from '../lib/provider-files.js';

const ACTIVE = ['submitted', 'processing'];
export const PENDING = [...ACTIVE, 'storing'];

// Spending limit per calendar day (UTC), set in Settings. null = no limit.
export async function dailyLimit(db) {
  const row = await first(db, "SELECT value FROM prefs WHERE scope = 'global' AND key = 'daily_limit_usd'");
  const n = Number(row?.value);
  return row?.value != null && row.value !== '' && Number.isFinite(n) ? n : null;
}
// Today's committed spend: actual cost of finished jobs, plus the estimate of jobs still running.
export async function spentToday(db) {
  const since = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const row = await first(db, `SELECT COALESCE(SUM(CASE WHEN cost_usd IS NOT NULL THEN cost_usd
    WHEN status IN ('queued','submitted','processing','storing','unknown') THEN COALESCE(estimate_usd, 0) ELSE 0 END), 0) AS spent
    FROM jobs WHERE created_at >= ?`, since);
  return Number(row?.spent || 0);
}

export async function recordModelCheck(db, modelId, ok, error, jobId) {
  await run(db, `INSERT INTO model_checks (model_id, successes, failures, last_success_at, last_failure_at, last_error, last_job_id)
    VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(model_id) DO UPDATE SET
    successes = successes + excluded.successes, failures = failures + excluded.failures,
    last_success_at = COALESCE(excluded.last_success_at, last_success_at), last_failure_at = COALESCE(excluded.last_failure_at, last_failure_at),
    last_error = CASE WHEN excluded.failures > 0 THEN excluded.last_error ELSE last_error END, last_job_id = excluded.last_job_id`,
  modelId, ok ? 1 : 0, ok ? 0 : 1, ok ? now() : null, ok ? null : now(), ok ? null : String(error || '').slice(0, 500), jobId);
}

// Creates a generation job. The payload is validated before anything is sent, the job row is
// written before submission, and an idempotency key prevents duplicate billable submissions.
export async function createJob(env, db, { idemKey, projectId = null, shotId = null, clipId = null, episodeId = null, mode = 'manual', purpose = null, modelId, input, origin, allowOverLimit = false }) {
  const model = getModel(modelId);
  if (!model) throw bad('Unknown model');
  const kind = model.tasks.some((t) => t.includes('video')) ? 'video' : 'image';
  if (model.idSource === 'unknown') throw bad('This model has no published model ID');
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('Generation settings are missing');
  // Validate with the stored (unsigned) links, then sign Studio media links so iCreat can fetch private files.
  buildPayload(model, input);
  const payload = buildPayload(model, await signInput(env, input));
  const key = str(idemKey, 80) || uid('auto_');
  const existing = await first(db, 'SELECT * FROM jobs WHERE idem_key = ?', key);
  if (existing) return { job: existing, duplicate: true };

  const override = await first(db, 'SELECT * FROM pricing WHERE model_id = ?', modelId);
  const estimate = estimateUSD(model, input, override);
  const limit = await dailyLimit(db);
  if (limit != null && !allowOverLimit) {
    const spent = await spentToday(db);
    if (spent + (estimate || 0) > limit) {
      throw bad(`Daily spending limit reached: $${spent.toFixed(2)} of $${limit.toFixed(2)} used today${estimate != null ? `, and this request is about $${estimate.toFixed(2)}` : ''}. Raise the limit in Settings or wait until tomorrow (UTC).`, 402, { code: 'daily_limit', spent, limit, estimate });
    }
  }

  const id = uid('job_');
  const t = now();
  await run(db, `INSERT INTO jobs (id, idem_key, project_id, shot_id, clip_id, episode_id, model_id, task_type, request, status, estimate_usd, purpose, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`, id, key, projectId, shotId, clipId, episodeId, modelId, kind,
    JSON.stringify({ input, payload, origin, mode, clipId }), estimate, purpose, t, t);

  let status = 'submitted', taskId = null, error = null;
  try {
    const res = await icreat(env).submit(modelId, payload, headersFor(model));
    taskId = res?.task_id || res?.data?.task_id || null;
    if (!taskId) { status = 'unknown'; error = `No task_id in response: ${JSON.stringify(res).slice(0, 300)}`; }
  } catch (e) {
    status = e instanceof ProviderError && e.ambiguous ? 'unknown' : 'failed';
    error = e.message;
  }
  await run(db, 'UPDATE jobs SET provider_task_id = ?, status = ?, error = ?, attempts = 1, submitted_at = ?, updated_at = ? WHERE id = ?',
    taskId, status, error, now(), now(), id);
  if (status === 'failed') await recordModelCheck(db, modelId, false, error, id);
  return { job: await first(db, 'SELECT * FROM jobs WHERE id = ?', id), duplicate: false };
}

// iCreat's documented SUCCEEDED shape is result: [{ type, url, download_url }]. A few wrapped shapes are accepted too.
// Both links are kept: url is the preview/access link, download_url the attachment link.
export const outputs = (data) => {
  const candidates = [data?.result, data?.data?.result, data?.results, data?.data?.results, data?.data, data];
  const list = candidates.find(Array.isArray);
  const single = candidates.find((x) => x && typeof x === 'object' && !Array.isArray(x) && (x.url || x.download_url));
  return (list || (single ? [single] : []))
    .map((item) => typeof item === 'string' ? { url: item } : { url: item?.url, download_url: item?.download_url, type: item?.type })
    .filter((item) => [item.download_url, item.url].some((u) => typeof u === 'string' && u.startsWith('https://')));
};
const linksOf = (resource) => [['download_url', resource?.download_url], ['url', resource?.url]]
  .filter(([, u]) => typeof u === 'string' && u.startsWith('https://'))
  .filter(([, u], i, arr) => arr.findIndex(([, v]) => v === u) === i);

// Keeps the complete provider response (it never contains our API key) for later inspection.
const rawOf = (data) => JSON.stringify(data ?? null).slice(0, 20_000);

export async function refreshJob(env, db, ctx, job) {
  if (!job.provider_task_id) return job;
  const stale = job.status === 'storing' && Date.now() - new Date(job.updated_at).getTime() > 10 * 60_000;
  if (!ACTIVE.includes(job.status) && !stale) return job;
  let data;
  try {
    data = await icreat(env).result(job.provider_task_id);
  } catch (e) {
    await run(db, 'UPDATE jobs SET error = ?, updated_at = ? WHERE id = ?', e.message, now(), job.id);
    return { ...job, error: e.message };
  }
  const providerStatus = String(data?.status || '').toUpperCase();
  if (providerStatus === 'SUCCEEDED') return storeJob(env, db, job, data);
  if (['FAILED', 'CANCELLED', 'CANCELED'].includes(providerStatus)) {
    const reason = data?.error || data?.message || data?.fail_reason || JSON.stringify(data).slice(0, 400);
    await run(db, 'UPDATE jobs SET status = ?, error = ?, raw_result = ?, updated_at = ? WHERE id = ?',
      providerStatus === 'FAILED' ? 'failed' : 'cancelled', String(typeof reason === 'string' ? reason : JSON.stringify(reason)).slice(0, 1000), rawOf(data), now(), job.id);
    if (providerStatus === 'FAILED') await recordModelCheck(db, job.model_id, false, typeof reason === 'string' ? reason : JSON.stringify(reason), job.id);
  } else {
    await run(db, "UPDATE jobs SET status = 'processing', result = ?, updated_at = ? WHERE id = ?",
      JSON.stringify({ providerStatus: providerStatus || 'UNKNOWN' }), now(), job.id);
  }
  return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
}

// Backoff for automatic storage retries after a failed download: about 24 hours in total.
const RETRY_MINUTES = [5, 15, 60, 180, 360, 720];
const nextRetry = (attempts) => (attempts < RETRY_MINUTES.length ? new Date(Date.now() + RETRY_MINUTES[attempts] * 60_000).toISOString() : null);

// A job only becomes "completed" after every output file is downloaded, checked and saved in R2.
// Outputs already stored by an earlier attempt are kept and not downloaded again.
export async function storeJob(env, db, job, data, { purpose = 'store' } = {}) {
  const claim = await run(db, `UPDATE jobs SET status = 'storing', raw_result = ?, updated_at = ? WHERE id = ? AND (status IN ('submitted','processing','store_failed')
    OR (status = 'storing' AND updated_at < ?))`, rawOf(data), now(), job.id, new Date(Date.now() - 10 * 60_000).toISOString());
  if (!claim?.meta?.changes) return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
  const resources = outputs(data);
  const urls = resources.map((x) => x.download_url || x.url);
  const cost = Number.isFinite(Number(data?.costUSD)) ? Number(data.costUSD) : null;
  const attempts = Number(job.store_attempts || 0) + 1;
  const fail = async (msg) => {
    const retryAt = env.MEDIA ? nextRetry(attempts - 1) : null;
    await run(db, `UPDATE jobs SET status = 'store_failed', cost_usd = COALESCE(?, cost_usd), result = ?, error = ?, store_attempts = ?,
      next_retry_at = ?, updated_at = ? WHERE id = ?`, cost, JSON.stringify({ urls }), msg, attempts, retryAt, now(), job.id);
    return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
  };
  if (!env.MEDIA) return fail('Generated, but media storage (R2) is not connected, so the file was not saved. Connect R2, then tap "Retry download".');
  if (!resources.length) return fail('iCreat reported success but returned no file link.');
  const req = parse(job.request, {});
  const runId = uid('run_');
  for (let index = 0; index < resources.length; index++) {
    const done = await first(db, "SELECT * FROM job_outputs WHERE job_id = ? AND output_index = ? AND state = 'stored'", job.id, index);
    if (done) continue;
    const links = linksOf(resources[index]);
    let stored = null, last = null;
    for (const [urlKind, url] of links) {
      for (const variant of storeVariants(url)) {
        const { res, record } = await attempt(env, url, variant);
        await saveAttempt(db, job.id, runId, purpose, index, urlKind, record);
        last = { ...record, urlKind };
        if (!res) continue;
        const assetId = uid('ast_');
        const key = `gen/${assetId}`;
        // Ledger row first: if the Worker dies mid-upload, cleanup can find and remove the partial object.
        await run(db, `INSERT INTO job_outputs (job_id, output_index, asset_id, media_key, state, provider_url_kind, created_at, updated_at)
          VALUES (?, ?, ?, ?, 'writing', ?, ?, ?) ON CONFLICT(job_id, output_index) DO UPDATE SET asset_id = excluded.asset_id,
          media_key = excluded.media_key, state = 'writing', provider_url_kind = excluded.provider_url_kind, updated_at = excluded.updated_at`,
        job.id, index, assetId, key, urlKind, now(), now());
        try {
          const out = await streamToR2(env, res, key);
          await run(db, "UPDATE job_outputs SET state = 'stored', media_key = ?, bytes = ?, content_type = ?, updated_at = ? WHERE job_id = ? AND output_index = ?",
            out.key, out.bytes, out.type, now(), job.id, index);
          stored = out;
        } catch (e) {
          await run(db, "UPDATE job_outputs SET state = 'failed', updated_at = ? WHERE job_id = ? AND output_index = ?", now(), job.id, index);
          last = { ...record, urlKind, error: e.message, status: record.status };
          if (e instanceof StoreError && e.code === 'not_media') continue;
          return fail(`${e.message} Tap "Retry download". No new generation was submitted.`);
        }
        break;
      }
      if (stored) break;
    }
    if (!stored) {
      const where = last ? `${last.urlKind} on ${last.final_host || last.host}` : 'no link';
      const detail = last?.error && !last.status ? `network error: ${last.error}` : `HTTP ${last?.status ?? 'unknown'}${last?.body_snippet ? `, provider said: ${last.body_snippet.slice(0, 200)}` : ''}`;
      const expired = last?.link_expires_at && new Date(last.link_expires_at) < new Date() ? ` The link's own expiry time (${last.link_expires_at}) has passed.` : '';
      console.warn('Provider file download failed', { job: job.id, task: job.provider_task_id, output: index, host: last?.final_host || last?.host, status: last?.status });
      return fail(`Could not download output ${index + 1} of ${resources.length} (${where}, ${detail}).${expired} No new generation was submitted. Open "Diagnose" for every attempt.`);
    }
  }
  const rows = await all(db, "SELECT * FROM job_outputs WHERE job_id = ? AND state = 'stored' ORDER BY output_index", job.id);
  const ids = [];
  for (const o of rows) {
    if (await first(db, 'SELECT id FROM assets WHERE id = ?', o.asset_id)) { ids.push(o.asset_id); continue; }
    const kind = o.content_type?.startsWith('video/') ? 'video' : o.content_type?.startsWith('audio/') ? 'audio' : 'image';
    await run(db, `INSERT INTO assets (id, project_id, shot_id, episode_id, source, kind, url, media_key, model_id, job_id, prompt, meta, created_at)
      VALUES (?, ?, ?, ?, 'generated', ?, ?, ?, ?, ?, ?, ?, ?)`, o.asset_id, job.project_id, job.shot_id, job.episode_id || null, kind === 'audio' ? job.task_type : kind,
    req.origin ? `${req.origin}/media/${o.media_key}` : `/media/${o.media_key}`, o.media_key, job.model_id, job.id,
    String(req.input?.prompt || '').slice(0, 12000), JSON.stringify({ providerUrlKind: o.provider_url_kind, bytes: o.bytes, type: o.content_type, settings: req.input, mode: req.mode, clipId: req.clipId || null, costUSD: cost, outputIndex: o.output_index }), now());
    ids.push(o.asset_id);
  }
  if (job.shot_id && ids.length) {
    const col = job.task_type === 'video' ? 'video_asset' : 'keyframe_asset';
    await run(db, `UPDATE shots SET ${col} = COALESCE(${col}, ?), status = ?, updated_at = ? WHERE id = ?`,
      ids[0], job.task_type === 'video' ? 'video_ready' : 'keyframe_ready', now(), job.shot_id);
  }
  if (req.clipId && ids.length) {
    for (const id of ids) {
      if (!(await first(db, 'SELECT id FROM clip_takes WHERE clip_id = ? AND asset_id = ?', req.clipId, id))) {
        await run(db, 'INSERT INTO clip_takes (id, clip_id, job_id, asset_id, created_at) VALUES (?, ?, ?, ?, ?)', uid('tk_'), req.clipId, job.id, id, now());
      }
    }
    await run(db, 'UPDATE clips SET current_asset = ?, approved = 0, updated_at = ? WHERE id = ?', ids[0], now(), req.clipId);
  }
  await run(db, "UPDATE jobs SET status = 'completed', cost_usd = ?, result = ?, error = NULL, store_attempts = ?, next_retry_at = NULL, updated_at = ? WHERE id = ?",
    cost, JSON.stringify({ urls, assetIds: ids }), attempts, now(), job.id);
  await recordModelCheck(db, job.model_id, true, null, job.id);
  return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
}

// Retry after a failed download: ask iCreat for the task result again (a status query, not a generation), then store.
export async function retryStore(env, db, job, purpose = 'retry') {
  if (!['store_failed', 'storing'].includes(job.status)) throw bad('Only jobs whose download failed can be retried');
  if (!job.provider_task_id) throw bad('This job has no iCreat task ID');
  const data = await icreat(env).result(job.provider_task_id);
  if (String(data?.status || '').toUpperCase() !== 'SUCCEEDED') throw bad(`iCreat now reports status ${data?.status || 'unknown'} for this task`);
  return storeJob(env, db, job, data, { purpose });
}

// Diagnose: free. Re-reads the task result from iCreat (a status query) and tries every link with every request
// variant, recording status, host, content type and the start of the body. Nothing is stored and nothing is generated.
export async function diagnoseJob(env, db, job) {
  if (!job.provider_task_id) throw bad('This job has no iCreat task ID, so there is nothing to diagnose');
  const runId = uid('diag_');
  let data, resultError = null;
  try { data = await icreat(env).result(job.provider_task_id); } catch (e) { resultError = e.message; }
  if (data) await run(db, 'UPDATE jobs SET raw_result = ?, updated_at = ? WHERE id = ?', rawOf(data), now(), job.id);
  const resources = data ? outputs(data) : [];
  const report = [];
  for (let index = 0; index < resources.length; index++) {
    for (const [urlKind, url] of linksOf(resources[index])) {
      for (const variant of diagnoseVariants(url)) {
        const { res, record } = await attempt(env, url, variant, { timeoutMs: 20_000 });
        if (res) {
          const reader = res.body?.getReader();
          const chunk = reader ? (await reader.read()).value : null;
          reader?.cancel().catch(() => {});
          const kind = chunk ? sniff(chunk) : null;
          record.body_snippet = kind ? `file starts like ${kind.type}` : `not a recognized media file: ${cleanSnippet(new TextDecoder().decode(chunk || new Uint8Array()), env, 200)}`;
        }
        await saveAttempt(db, job.id, runId, 'diagnose', index, urlKind, record);
        report.push({ output: index + 1, link: urlKind, ...record });
      }
    }
  }
  const ok = report.filter((r) => r.status >= 200 && r.status < 300);
  return {
    runId, taskId: job.provider_task_id, providerStatus: data?.status ?? null, resultError, outputs: resources.length,
    rawResult: data ?? null, attempts: report,
    summary: resultError ? `Could not read the task result: ${resultError}`
      : !resources.length ? `iCreat returned status ${data?.status || 'unknown'} with no file links.`
      : ok.length ? `${ok.length} of ${report.length} requests succeeded (${[...new Set(ok.map((r) => `${r.link}/${r.variant}`))].join(', ')}). "Retry download" can store this result.`
      : `All ${report.length} requests failed. Statuses: ${[...new Set(report.map((r) => r.status ?? 'network error'))].join(', ')}. Hosts: ${[...new Set(report.map((r) => r.final_host || r.host))].join(', ')}.${explainFailure(report) ? ` Likely cause: ${explainFailure(report).text}` : ''}`,
    likely_cause: explainFailure(report)?.cause || null,
  };
}

export async function jobAttempts(db, jobId) {
  return all(db, 'SELECT * FROM download_attempts WHERE job_id = ? ORDER BY created_at DESC LIMIT 200', jobId);
}

// Removes R2 objects left by uploads that never finished (state 'writing' for over an hour) or that failed.
export async function cleanupOrphans(env, db) {
  if (!env.MEDIA?.delete) return 0;
  const cutoff = new Date(Date.now() - 3600e3).toISOString();
  const rows = await all(db, "SELECT * FROM job_outputs WHERE state IN ('writing','failed') AND updated_at < ? LIMIT 50", cutoff);
  for (const r of rows) {
    for (const ext of ['', '.png', '.jpg', '.webp', '.mp4', '.webm', '.mp3']) await env.MEDIA.delete(`${r.media_key}${ext}`).catch(() => {});
    await run(db, "UPDATE job_outputs SET state = 'discarded', updated_at = ? WHERE job_id = ? AND output_index = ?", now(), r.job_id, r.output_index);
  }
  return rows.length;
}

// For a job whose submission outcome is unknown: attach the iCreat task ID shown in the iCreat console.
export async function attachTask(db, job, taskId) {
  const id = str(taskId, 200);
  if (!/^[\w.:-]{4,200}$/.test(id)) throw bad('Enter the task ID exactly as iCreat shows it');
  if (!['unknown', 'failed'].includes(job.status)) throw bad('Only jobs with an unknown or failed submission can be linked to a task');
  await run(db, "UPDATE jobs SET provider_task_id = ?, status = 'submitted', error = NULL, updated_at = ? WHERE id = ?", id, now(), job.id);
  return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
}

export async function pollActiveJobs(env, db, ctx) {
  const since = new Date(Date.now() - 48 * 3600e3).toISOString();
  const jobs = await all(db, "SELECT * FROM jobs WHERE status IN ('submitted','processing','storing') AND created_at > ? ORDER BY updated_at LIMIT 25", since);
  for (const job of jobs) await refreshJob(env, db, ctx, job);
  // Automatic storage retries (free status queries + downloads), with backoff, for about 24 hours.
  const due = await all(db, "SELECT * FROM jobs WHERE status = 'store_failed' AND next_retry_at IS NOT NULL AND next_retry_at <= ? ORDER BY next_retry_at LIMIT 5", now());
  for (const job of due) {
    try { await retryStore(env, db, job, 'auto-retry'); }
    catch (e) { await run(db, 'UPDATE jobs SET next_retry_at = ?, error = ?, updated_at = ? WHERE id = ?', nextRetry(Number(job.store_attempts || 0)), e.message, now(), job.id); }
  }
  await cleanupOrphans(env, db);
  return jobs.length + due.length;
}
