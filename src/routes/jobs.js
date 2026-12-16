import { all, first, parse, run } from '../lib/db.js';
import { bad, str } from '../lib/http.js';
import { now, uid } from '../lib/ids.js';
import { icreat, ProviderError } from '../lib/icreat.js';
import { getModel } from '../catalog/models.js';
import { buildPayload, headersFor } from '../catalog/adapters.js';

const ACTIVE = ['submitted', 'processing'];
export const PENDING = [...ACTIVE, 'storing'];

// Creates a generation job. The payload is validated before anything is sent, the job row is
// written before submission, and an idempotency key prevents duplicate billable submissions.
export async function createJob(env, db, { idemKey, projectId = null, shotId = null, clipId = null, mode = 'manual', modelId, input, origin }) {
  const model = getModel(modelId);
  if (!model) throw bad('Unknown model');
  const kind = model.tasks.some((t) => t.includes('video')) ? 'video' : 'image';
  if (model.idSource === 'unknown') throw bad('This model has no published model ID');
  const payload = buildPayload(model, input);
  const key = str(idemKey, 80) || uid('auto_');
  const existing = await first(db, 'SELECT * FROM jobs WHERE idem_key = ?', key);
  if (existing) return { job: existing, duplicate: true };

  const id = uid('job_');
  const t = now();
  await run(db, `INSERT INTO jobs (id, idem_key, project_id, shot_id, model_id, task_type, request, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`, id, key, projectId, shotId, modelId, kind,
    JSON.stringify({ input, payload, origin, mode, clipId }), t, t);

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
  return { job: await first(db, 'SELECT * FROM jobs WHERE id = ?', id), duplicate: false };
}

// Normalize iCreat's documented result resources and common wrapped response shapes.
// Keep both URLs because url is for preview while download_url is intended for file retrieval.
const outputs = (data) => {
  const candidates = [data?.result, data?.data?.result, data?.results, data?.data?.results, data?.data, data];
  const list = candidates.find(Array.isArray);
  const single = candidates.find((x) => x && typeof x === 'object' && (x.url || x.download_url));
  return (list || (single ? [single] : []))
    .map((item) => typeof item === 'string' ? { url: item, download_url: item } : { url: item?.url, download_url: item?.download_url })
    .filter((item) => [item.download_url, item.url].some((u) => typeof u === 'string' && u.startsWith('https://')));
};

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
    await run(db, 'UPDATE jobs SET status = ?, error = ?, updated_at = ? WHERE id = ?',
      providerStatus === 'FAILED' ? 'failed' : 'cancelled', String(typeof reason === 'string' ? reason : JSON.stringify(reason)).slice(0, 1000), now(), job.id);
  } else {
    await run(db, "UPDATE jobs SET status = 'processing', result = ?, updated_at = ? WHERE id = ?",
      JSON.stringify({ providerStatus: providerStatus || 'UNKNOWN' }), now(), job.id);
  }
  return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
}

// Checks the first bytes so a provider error page is never stored as media.
function sniff(bytes, kind) {
  const b = new Uint8Array(bytes.slice(0, 16));
  const ascii = String.fromCharCode(...b);
  if (b[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return { type: 'image/png', ext: 'png' };
  if (b[0] === 0xff && b[1] === 0xd8) return { type: 'image/jpeg', ext: 'jpg' };
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  if (ascii.slice(4, 8) === 'ftyp') return { type: kind === 'audio' ? 'audio/mp4' : 'video/mp4', ext: 'mp4' };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { type: 'video/webm', ext: 'webm' };
  if (ascii.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { type: 'audio/mpeg', ext: 'mp3' };
  return null;
}

// A job only becomes "completed" after every output file is downloaded, checked and saved in R2.
export async function storeJob(env, db, job, data) {
  const claim = await run(db, `UPDATE jobs SET status = 'storing', updated_at = ? WHERE id = ? AND (status IN ('submitted','processing','store_failed')
    OR (status = 'storing' AND updated_at < ?))`, now(), job.id, new Date(Date.now() - 10 * 60_000).toISOString());
  if (!claim?.meta?.changes) return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
  let resources = outputs(data);
  if (!resources.length) {
    try { resources = outputs(await icreat(env).getResult(job.provider_task_id)); } catch { /* retain the original result for a useful storage error */ }
  }
  const urls = resources.map((x) => x.download_url || x.url);
  const cost = Number.isFinite(Number(data.costUSD)) ? Number(data.costUSD) : null;
  const fail = async (msg) => {
    await run(db, "UPDATE jobs SET status = 'store_failed', cost_usd = COALESCE(?, cost_usd), result = ?, error = ?, updated_at = ? WHERE id = ?",
      cost, JSON.stringify({ urls }), msg, now(), job.id);
    return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
  };
  if (!env.MEDIA) return fail('Generated, but media storage (R2) is not connected, so the file was not saved. Connect R2, then tap "Retry download".');
  if (!urls.length) return fail('iCreat reported success but returned no file URL.');
  const req = parse(job.request, {});
  const stored = [];
  let refreshedResources = null;
  for (let index = 0; index < resources.length; index++) {
    const resource = resources[index];
    const candidates = [...new Set([resource.download_url, resource.url].filter((u) => typeof u === 'string' && u.startsWith('https://')))];
    let res = null, usedUrl = null, lastStatus = null, lastError = null, lastBody = '', lastHost = '';
    for (const candidate of candidates) {
      try {
        const attempt = await fetch(candidate, { redirect: 'follow' });
        if (attempt.ok) { res = attempt; usedUrl = candidate; break; }
        lastStatus = attempt.status;
        lastHost = (() => { try { return new URL(attempt.url || candidate).host; } catch { return 'unknown'; } })();
        lastBody = (await attempt.clone().text().catch(() => '')).slice(0, 500);
      } catch (e) { lastError = e; }
    }
    // If the original signed CDN link has expired, ask iCreat for a fresh result URL once.
    if (!res && [403, 404, 410].includes(lastStatus)) {
      if (!refreshedResources) {
        try { refreshedResources = outputs(await icreat(env).getResult(job.provider_task_id)); }
        catch { try { refreshedResources = outputs(await icreat(env).result(job.provider_task_id)); } catch { refreshedResources = []; } }
      }
      const fresh = refreshedResources[index];
      const freshCandidates = [...new Set([fresh?.download_url, fresh?.url].filter((u) => typeof u === 'string' && u.startsWith('https://')))]
        .filter((u) => !candidates.includes(u));
      for (const candidate of freshCandidates) {
        try {
          const attempt = await fetch(candidate, { redirect: 'follow' });
          if (attempt.ok) { res = attempt; usedUrl = candidate; break; }
          lastStatus = attempt.status;
          lastHost = (() => { try { return new URL(attempt.url || candidate).host; } catch { return 'unknown'; } })();
          lastBody = (await attempt.clone().text().catch(() => '')).slice(0, 500);
        } catch (e) { lastError = e; }
      }
    }
    if (!res) {
      if (lastError && !lastStatus) return fail(`Download failed: ${lastError.message}. Tap Retry download.`);
      if ([403, 404, 410].includes(lastStatus)) {
        const detail = lastBody.replace(/[\\r\\n]+/g, ' ').slice(0, 300);
        console.warn('iCreat media download rejected', { taskId: job.provider_task_id, status: lastStatus, host: lastHost, detail });
        return fail(`iCreat media download was rejected (HTTP ${lastStatus}, host ${lastHost || 'unknown'}). Provider response: ${detail || 'no response body'}. No new generation was submitted.`);
      }
      return fail(`Download failed with HTTP ${lastStatus || 'unknown'}. Tap Retry download.`);
    }
    const bytes = await res.arrayBuffer();
    const kind = sniff(bytes, job.task_type);
    if (!kind || !bytes.byteLength) return fail('The downloaded file is not a valid image or video.');
    const assetId = uid('ast_');
    const key = `gen/${assetId}.${kind.ext}`;
    await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: kind.type } });
    const head = env.MEDIA.head ? await env.MEDIA.head(key) : { size: bytes.byteLength };
    if (!head || head.size !== bytes.byteLength) return fail('The file could not be verified in storage. Tap "Retry download".');
    stored.push({ assetId, key, url: req.origin ? `${req.origin}/media/${key}` : `/media/${key}`, providerUrl: usedUrl, bytes: bytes.byteLength, type: kind.type });
  }
  for (const s of stored) {
    await run(db, `INSERT INTO assets (id, project_id, shot_id, kind, url, media_key, model_id, job_id, prompt, meta, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, s.assetId, job.project_id, job.shot_id, job.task_type, s.url, s.key, job.model_id, job.id,
    String(req.input?.prompt || '').slice(0, 12000), JSON.stringify({ providerUrl: s.providerUrl, bytes: s.bytes, type: s.type, settings: req.input, mode: req.mode, clipId: req.clipId || null, costUSD: cost }), now());
  }
  const ids = stored.map((s) => s.assetId);
  if (job.shot_id) {
    const col = job.task_type === 'video' ? 'video_asset' : 'keyframe_asset';
    await run(db, `UPDATE shots SET ${col} = COALESCE(${col}, ?), status = ?, updated_at = ? WHERE id = ?`,
      ids[0], job.task_type === 'video' ? 'video_ready' : 'keyframe_ready', now(), job.shot_id);
  }
  if (req.clipId) {
    for (const id of ids) await run(db, 'INSERT INTO clip_takes (id, clip_id, job_id, asset_id, created_at) VALUES (?, ?, ?, ?, ?)', uid('tk_'), req.clipId, job.id, id, now());
    await run(db, 'UPDATE clips SET current_asset = ?, approved = 0, updated_at = ? WHERE id = ?', ids[0], now(), req.clipId);
  }
  await run(db, "UPDATE jobs SET status = 'completed', cost_usd = ?, result = ?, error = NULL, updated_at = ? WHERE id = ?",
    cost, JSON.stringify({ urls, assetIds: ids }), now(), job.id);
  return first(db, 'SELECT * FROM jobs WHERE id = ?', job.id);
}

// Retry after a failed download: ask iCreat again (it may return a fresh URL), then store.
export async function retryStore(env, db, job) {
  if (!['store_failed', 'storing'].includes(job.status)) throw bad('Only jobs whose download failed can be retried');
  const data = await icreat(env).result(job.provider_task_id);
  if (String(data?.status || '').toUpperCase() !== 'SUCCEEDED') throw bad(`iCreat now reports status ${data?.status || 'unknown'} for this task`);
  return storeJob(env, db, job, data);
}

export async function pollActiveJobs(env, db, ctx) {
  const since = new Date(Date.now() - 48 * 3600e3).toISOString();
  const jobs = await all(db, "SELECT * FROM jobs WHERE status IN ('submitted','processing','storing') AND created_at > ? ORDER BY updated_at LIMIT 25", since);
  for (const job of jobs) await refreshJob(env, db, ctx, job);
  return jobs.length;
}
