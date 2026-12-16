import { all, first, parse, run } from '../lib/db.js';
import { bad, int, oneOf, str } from '../lib/http.js';
import { now, uid } from '../lib/ids.js';
import { getModel } from '../catalog/models.js';
import { createJob } from './jobs.js';

// Episodes are ordered clip slots. Every generation adds a "take"; replacing a clip never touches the others,
// and old takes stay available.

export async function listEpisodes(db, projectId) {
  return all(db, `SELECT e.*, (SELECT COUNT(*) FROM clips c WHERE c.episode_id = e.id) AS clips,
    (SELECT COUNT(*) FROM clips c WHERE c.episode_id = e.id AND c.current_asset IS NOT NULL) AS ready,
    (SELECT COUNT(*) FROM clips c WHERE c.episode_id = e.id AND c.approved = 1) AS approved
    FROM episodes e WHERE e.project_id = ? ORDER BY e.number`, projectId);
}

export async function getEpisode(db, episodeId) {
  const episode = await first(db, 'SELECT * FROM episodes WHERE id = ?', episodeId);
  if (!episode) throw bad('Episode not found', 404);
  const clips = await all(db, 'SELECT * FROM clips WHERE episode_id = ? ORDER BY position', episodeId);
  const takes = await all(db, `SELECT t.clip_id, t.job_id, a.* FROM clip_takes t JOIN assets a ON a.id = t.asset_id
    WHERE t.clip_id IN (SELECT id FROM clips WHERE episode_id = ?) ORDER BY t.created_at DESC`, episodeId);
  const jobs = await all(db, `SELECT * FROM jobs WHERE json_extract(request, '$.clipId') IN (SELECT id FROM clips WHERE episode_id = ?)
    ORDER BY created_at DESC`, episodeId);
  const exports = await all(db, "SELECT * FROM assets WHERE kind = 'episode' AND json_extract(meta, '$.episodeId') = ? ORDER BY created_at DESC", episodeId);
  return {
    episode: { ...episode, data: parse(episode.data, {}) },
    clips: clips.map((c) => ({
      ...c, settings: parse(c.settings, {}), approved: Boolean(c.approved),
      takes: takes.filter((t) => t.clip_id === c.id).map((t) => ({ ...t, meta: parse(t.meta, {}) })),
      jobs: jobs.filter((j) => parse(j.request, {}).clipId === c.id).map((j) => ({ id: j.id, status: j.status, error: j.error, cost_usd: j.cost_usd, created_at: j.created_at })),
    })),
    exports,
    cost: jobs.reduce((s, j) => s + (j.cost_usd || 0), 0),
  };
}

export async function createEpisode(db, projectId, body) {
  const last = await first(db, 'SELECT MAX(number) AS n FROM episodes WHERE project_id = ?', projectId);
  const id = uid('ep_');
  const seconds = int(body.clip_seconds, 2, 60, 5);
  await run(db, 'INSERT INTO episodes (id, project_id, number, title, clip_seconds, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, projectId, (last?.n || 0) + 1, str(body.title, 200) || `Episode ${(last?.n || 0) + 1}`, seconds, JSON.stringify({ notes: str(body.notes, 2000) }), now(), now());
  const model = getModel(str(body.model_id, 200));
  const settings = body.settings && typeof body.settings === 'object' ? body.settings : {};
  if (body.from_shots) {
    const shots = await all(db, 'SELECT * FROM shots WHERE project_id = ? ORDER BY position', projectId);
    let i = 0;
    for (const s of shots) {
      const d = parse(s.data, {});
      await run(db, 'INSERT INTO clips (id, episode_id, project_id, position, shot_id, prompt, model_id, settings, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        uid('clp_'), id, projectId, i++, s.id, d.videoPrompt || d.action || '', model?.id || d.videoModel || null, JSON.stringify({ ...settings, duration: d.seconds || seconds }), now());
    }
  } else {
    const n = int(body.clips, 0, 120, 6);
    for (let i = 0; i < n; i++) {
      await run(db, 'INSERT INTO clips (id, episode_id, project_id, position, prompt, model_id, settings, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        uid('clp_'), id, projectId, i, '', model?.id || null, JSON.stringify({ ...settings, duration: seconds }), now());
    }
  }
  return getEpisode(db, id);
}

export async function updateEpisode(db, episodeId, body) {
  if ('title' in body) await run(db, 'UPDATE episodes SET title = ?, updated_at = ? WHERE id = ?', str(body.title, 200), now(), episodeId);
  if ('status' in body) await run(db, 'UPDATE episodes SET status = ?, updated_at = ? WHERE id = ?', oneOf(body.status, ['draft', 'in_production', 'done'], 'draft'), now(), episodeId);
  return getEpisode(db, episodeId);
}

export async function deleteEpisode(db, episodeId) {
  // Clips and their records go; generated media stays in the Asset Library.
  await run(db, 'DELETE FROM clip_takes WHERE clip_id IN (SELECT id FROM clips WHERE episode_id = ?)', episodeId);
  await run(db, 'DELETE FROM clips WHERE episode_id = ?', episodeId);
  await run(db, 'DELETE FROM episodes WHERE id = ?', episodeId);
}

export async function addClip(db, episodeId, body) {
  const ep = await first(db, 'SELECT * FROM episodes WHERE id = ?', episodeId);
  if (!ep) throw bad('Episode not found', 404);
  const last = await first(db, 'SELECT MAX(position) AS p FROM clips WHERE episode_id = ?', episodeId);
  await run(db, 'INSERT INTO clips (id, episode_id, project_id, position, prompt, model_id, settings, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    uid('clp_'), episodeId, ep.project_id, (last?.p ?? -1) + 1, str(body.prompt, 12000), str(body.model_id, 200) || null, JSON.stringify(body.settings || { duration: ep.clip_seconds }), now());
  return getEpisode(db, episodeId);
}

export async function updateClip(db, clipId, body) {
  const clip = await first(db, 'SELECT * FROM clips WHERE id = ?', clipId);
  if (!clip) throw bad('Clip not found', 404);
  if ('prompt' in body) await run(db, 'UPDATE clips SET prompt = ? WHERE id = ?', str(body.prompt, 12000), clipId);
  if ('model_id' in body) await run(db, 'UPDATE clips SET model_id = ? WHERE id = ?', str(body.model_id, 200) || null, clipId);
  if (body.settings && typeof body.settings === 'object') await run(db, 'UPDATE clips SET settings = ? WHERE id = ?', JSON.stringify(body.settings), clipId);
  if ('current_asset' in body) {
    const take = await first(db, 'SELECT id FROM clip_takes WHERE clip_id = ? AND asset_id = ?', clipId, body.current_asset);
    if (!take) throw bad('That take does not belong to this clip');
    await run(db, 'UPDATE clips SET current_asset = ?, approved = 0 WHERE id = ?', body.current_asset, clipId);
  }
  if ('approved' in body) await run(db, 'UPDATE clips SET approved = ? WHERE id = ?', body.approved ? 1 : 0, clipId);
  await run(db, 'UPDATE clips SET updated_at = ? WHERE id = ?', now(), clipId);
  return getEpisode(db, clip.episode_id);
}

export async function moveClip(db, clipId, dir) {
  const clip = await first(db, 'SELECT * FROM clips WHERE id = ?', clipId);
  if (!clip) throw bad('Clip not found', 404);
  const other = await first(db, `SELECT * FROM clips WHERE episode_id = ? AND position ${dir < 0 ? '<' : '>'} ? ORDER BY position ${dir < 0 ? 'DESC' : 'ASC'} LIMIT 1`, clip.episode_id, clip.position);
  if (other) {
    await run(db, 'UPDATE clips SET position = ? WHERE id = ?', other.position, clip.id);
    await run(db, 'UPDATE clips SET position = ? WHERE id = ?', clip.position, other.id);
  }
  return getEpisode(db, clip.episode_id);
}

export async function deleteClip(db, clipId) {
  const clip = await first(db, 'SELECT * FROM clips WHERE id = ?', clipId);
  if (!clip) throw bad('Clip not found', 404);
  await run(db, 'DELETE FROM clip_takes WHERE clip_id = ?', clipId);
  await run(db, 'DELETE FROM clips WHERE id = ?', clipId);
  return getEpisode(db, clip.episode_id);
}

// Generates (or regenerates) one clip with its saved prompt, model and settings.
export async function generateClip(env, db, clipId, body, origin) {
  const clip = await first(db, 'SELECT * FROM clips WHERE id = ?', clipId);
  if (!clip) throw bad('Clip not found', 404);
  if (!clip.model_id) throw bad('Choose a video model for this clip');
  if (!String(clip.prompt || '').trim()) throw bad('Write a prompt for this clip');
  const settings = parse(clip.settings, {});
  const { job, duplicate } = await createJob(env, db, {
    idemKey: body.idemKey, projectId: clip.project_id, shotId: clip.shot_id, clipId, mode: body.mode === 'director' ? 'director' : 'manual',
    modelId: clip.model_id, input: { ...settings, prompt: clip.prompt }, origin,
  });
  return { job, duplicate, episode: await getEpisode(db, clip.episode_id) };
}
