import { all, first, parse, run } from '../lib/db.js';
import { bad, str } from '../lib/http.js';
import { now, uid } from '../lib/ids.js';
import { icreat, ProviderError } from '../lib/icreat.js';
import { getModel } from '../catalog/models.js';
import { buildPayload } from '../catalog/adapters.js';

const ACTIVE = ['submitted', 'processing'];

// Creates a generation job. The payload is validated before anything is sent, the job row is
// written before submission, and an idempotency key prevents duplicate billable submissions.
export async function createJob(env, db, { idemKey, projectId = null, shotId = null, modelId, input, origin }) {
  const model = getModel(modelId);
  if (!model) throw bad('Unknown model');
  const kind = model.tasks.some((t) => t.includes('video')) ? 'video' : 'image';
  const payload = buildPayload(model, input);
  const key = str(idemKey, 80) || uid('auto_');
  const existing = await first(db, 'SELECT * FROM jobs WHERE idem_key = ?', key);
  if (existing) return { job: existing, duplicate: true };

  const id = uid('job_');
  const t = now();
  await run(db, `INSERT INTO jobs (id, idem_key, project_id, shot_id, model_id, task_type, request, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`, id, key, projectId, shotId, modelId, kind,
    JSON.stringify({ input, payload, origin }), t, t);

  let status = 'submitted', taskId = null, error = null;
  try {
    const res = await icreat(env).submit(modelId, payload);
    taskId = res?.task_id || res?.data?.task_id || null;
    if (!taskId) { status = 'unknown'; error = `No task_id in response: ${JSON.stringify(res).slice(0, 300)}`; }
  } catch (e) {
    status = e instanceof ProviderError && e.ambiguous ? 'unknown' : 'failed';
    error = e.message;
  }
  await run(db, 'UPDATE jobs SET provider_task_id = ?, status = ?, error = ?, attempts = 1, submitted_at = ?, updated_at = ? WHERE id = ?',
    taskId, status, error, now(), now(), id);
  return { job: await first(db, 'SELECT * FROM jobs WHERE id = ?', id), duplicate: false };
}

const outputs = (result) => (Array.isArray(result) ? result : result ? [result] : [])
  .map((r) => (typeof r === 'string' ? r : r?.url || r?.download_url))
  .filter((u) => typeof u === 'string' && u.startsWith('https://'));

export async function refreshJob(env, db, ctx, job) {
  if (!job.provider_task_id || !ACTIVE.includes(job.status)) return job;
  let data;
  try {
    data = await icreat(env).result(job.provider_task_id);
  } catch (e) {
    await run(db, 'UPDATE jobs SET error = ?, updated_at = ? WHERE id = ?', e.message, now(), job.id);
    return { ...job, error: e.message };
  }
  const providerStatus = String(data?.status || '').toUpperCase();
  if (providerStatus === 'SUCCEEDED') {
    const urls = outputs(data.result);
    const req = parse(job.request, {});
    const assetIds = [];
    for (const url of urls) {
      const assetId = uid('ast_');
      assetIds.push(assetId);
      await run(db, `INSERT INTO assets (id, project_id, shot_id, kind, url, model_id, job_id, prompt, meta, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, assetId, job.project_id, job.shot_id, job.task_type, url, job.model_id, job.id,
        String(req.input?.prompt || '').slice(0, 12000), JSON.stringify({ providerUrl: url }), now());
      if (env.MEDIA && ctx) ctx.waitUntil(copyToR2(env, db, assetId, url, req.origin, job.task_type));
    }
    if (job.shot_id && assetIds.length) {
      const col = job.task_type === 'video' ? 'video_asset' : 'keyframe_asset';
      await run(db, `UPDATE shots SET ${col} = COALESCE(${col}, ?), status = ?, updated_at = ? WHERE id = ?`,
        assetIds[0], job.task_type === 'video' ? 'video_ready' : 'keyframe_ready', now(), job.shot_id);
    }
    await run(db, "UPDATE jobs SET status = 'completed', cost_usd = ?, result = ?, error = NULL, updated_at = ? WHERE id = ?",
      Number.isFinite(Number(data.costUSD)) ? Number(data.costUSD) : null, JSON.stringify({ urls, assetIds }), now(), job.id);
  } else if (providerStatus === 'FAILED' || providerStatus === 'CANCELLED' || providerStatus === 'CANCELED') {
    const reason = data?.error || data?.message || data?.fail_reason || JSON.stringify(data).slice(0, 400);
    await run(db, 'UPDATE jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?',
      providerStatus === 'FAILED' ? 'failed' : 'cancelled', String(typeof reason === 'string' ? reason : JSON.stringify(reason)).slice(0, 1000), now(), job.id);
  } else {
    await run(db, "UPDATE jobs SET status = 'processing', result = ?, updated_at = ? WHERE id = ?",
      JSON.stringify({ providerStatus: providerStatus || 'UNKNOWN' }), now(), job.id);
  }
  return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
}

// Provider URLs can expire, so finished media is copied into R2 and served from this studio.
async function copyToR2(env, db, assetId, url, origin, kind) {
  try {
    const res = await fetch(url);
    if (!res.ok || !res.body) return;
    const type = res.headers.get('content-type') || (kind === 'video' ? 'video/mp4' : 'image/png');
    const ext = type.includes('mp4') ? 'mp4' : type.includes('webm') ? 'webm' : type.includes('jpeg') ? 'jpg' : type.includes('webp') ? 'webp' : 'png';
    const key = `gen/${assetId}.${ext}`;
    await env.MEDIA.put(key, res.body, { httpMetadata: { contentType: type } });
    if (origin) await run(db, 'UPDATE assets SET url = ?, media_key = ? WHERE id = ?', `${origin}/media/${key}`, key, assetId);
  } catch (e) {
    console.log('R2 copy failed', assetId, e.message);
  }
}

export async function pollActiveJobs(env, db, ctx) {
  const since = new Date(Date.now() - 48 * 3600e3).toISOString();
  const jobs = await all(db, "SELECT * FROM jobs WHERE status IN ('submitted','processing') AND created_at > ? ORDER BY updated_at LIMIT 25", since);
  for (const job of jobs) await refreshJob(env, db, ctx, job);
  return jobs.length;
}
