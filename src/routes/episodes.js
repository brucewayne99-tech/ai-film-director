import { all, first, parse, run } from '../lib/db.js';
import { bad, int, oneOf, str } from '../lib/http.js';
import { now, uid } from '../lib/ids.js';
import { getModel } from '../catalog/models.js';
import { createJob } from './jobs.js';
import { controlsFor } from '../catalog/adapters.js';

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
  const takes = await all(db, `SELECT t.clip_id, t.job_id, a.*, ff.url AS first_frame_url, lf.url AS last_frame_url FROM clip_takes t
    JOIN assets a ON a.id = t.asset_id
    LEFT JOIN asset_frames ff ON ff.asset_id = a.id AND ff.which = 'first' LEFT JOIN asset_frames lf ON lf.asset_id = a.id AND lf.which = 'last'
    WHERE t.clip_id IN (SELECT id FROM clips WHERE episode_id = ?) ORDER BY t.created_at DESC`, episodeId);
  const jobs = await all(db, `SELECT * FROM jobs WHERE clip_id IN (SELECT id FROM clips WHERE episode_id = ?)
    OR json_extract(request, '$.clipId') IN (SELECT id FROM clips WHERE episode_id = ?) ORDER BY created_at DESC`, episodeId, episodeId);
  const exports = await all(db, `SELECT * FROM assets WHERE (kind = 'episode' AND json_extract(meta, '$.episodeId') = ?) OR (kind = 'export' AND episode_id = ?)
    ORDER BY created_at DESC`, episodeId, episodeId);
  const scenes = await all(db, 'SELECT * FROM scenes WHERE episode_id = ? ORDER BY position', episodeId);
  const clipOf = (j) => j.clip_id || parse(j.request, {}).clipId;
  return {
    episode: { ...episode, data: parse(episode.data, {}) },
    scenes: scenes.map((x) => ({ ...x, data: parse(x.data, {}) })),
    clips: clips.map((c) => ({
      ...c, settings: parse(c.settings, {}), approved: Boolean(c.approved), locked: Boolean(c.locked),
      characters: parse(c.characters, []), refs: parse(c.refs, []), continuity: c.continuity || 'continuous',
      takes: takes.filter((t) => t.clip_id === c.id).map((t) => ({ ...t, meta: parse(t.meta, {}) })),
      jobs: jobs.filter((j) => clipOf(j) === c.id).map((j) => ({ id: j.id, status: j.status, error: j.error, cost_usd: j.cost_usd, estimate_usd: j.estimate_usd, created_at: j.created_at, provider_task_id: j.provider_task_id })),
    })),
    exports: exports.map((x) => ({ ...x, meta: parse(x.meta, {}) })),
    cost: jobs.reduce((sum, j) => sum + (j.cost_usd || 0), 0),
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

export const CONTINUITY = ['continuous', 'new_scene', 'new_location', 'new_time'];

export async function updateClip(db, clipId, body) {
  const clip = await first(db, 'SELECT * FROM clips WHERE id = ?', clipId);
  if (!clip) throw bad('Clip not found', 404);
  const set = (col, v) => run(db, `UPDATE clips SET ${col} = ? WHERE id = ?`, v, clipId);
  if (clip.locked && ['prompt', 'model_id', 'settings', 'refs', 'characters', 'continuity', 'first_frame', 'last_frame'].some((k) => k in body) && body.locked !== false) {
    throw bad('This clip is approved and locked. Unlock it before changing it.', 409);
  }
  if ('prompt' in body) await set('prompt', str(body.prompt, 12000));
  if ('title' in body) await set('title', str(body.title, 200));
  if ('notes' in body) await set('notes', str(body.notes, 4000));
  if ('model_id' in body) await set('model_id', str(body.model_id, 200) || null);
  if (body.settings && typeof body.settings === 'object') await set('settings', JSON.stringify(body.settings));
  if ('continuity' in body) await set('continuity', oneOf(body.continuity, CONTINUITY, 'continuous'));
  if ('scene_id' in body) await set('scene_id', str(body.scene_id, 40) || null);
  if (Array.isArray(body.characters)) await set('characters', JSON.stringify(body.characters.map((x) => str(x, 40)).filter(Boolean).slice(0, 12)));
  if (Array.isArray(body.refs)) {
    const refs = body.refs.filter((r) => r && typeof r.url === 'string').slice(0, 30).map((r) => ({ url: str(r.url, 1000), role: str(r.role, 40) || 'reference', label: str(r.label, 120) }));
    await set('refs', JSON.stringify(refs));
  }
  if ('first_frame' in body) await set('first_frame', str(body.first_frame, 1000) || null);
  if ('last_frame' in body) await set('last_frame', str(body.last_frame, 1000) || null);
  if ('current_asset' in body) {
    const take = await first(db, 'SELECT id FROM clip_takes WHERE clip_id = ? AND asset_id = ?', clipId, body.current_asset);
    if (!take) throw bad('That take does not belong to this clip');
    await run(db, 'UPDATE clips SET current_asset = ?, approved = 0, locked = 0 WHERE id = ?', body.current_asset, clipId);
  }
  if ('approved' in body) {
    if (body.approved && !clip.current_asset && !('current_asset' in body)) throw bad('Generate a take before approving this clip');
    // Approving locks the clip so a later regenerate cannot replace approved work by accident.
    await run(db, 'UPDATE clips SET approved = ?, locked = ? WHERE id = ?', body.approved ? 1 : 0, body.approved ? 1 : 0, clipId);
  }
  if ('locked' in body && !('approved' in body)) await set('locked', body.locked ? 1 : 0);
  await run(db, 'UPDATE clips SET updated_at = ? WHERE id = ?', now(), clipId);
  return getEpisode(db, clip.episode_id);
}

// Drag-and-drop order: the full list of clip IDs in their new order.
export async function reorderClips(db, episodeId, ids) {
  const clips = await all(db, 'SELECT id FROM clips WHERE episode_id = ?', episodeId);
  if (!Array.isArray(ids) || ids.length !== clips.length || !clips.every((c) => ids.includes(c.id))) throw bad('Send every clip ID of this episode exactly once');
  for (let i = 0; i < ids.length; i++) await run(db, 'UPDATE clips SET position = ?, updated_at = ? WHERE id = ?', i, now(), ids[i]);
  return getEpisode(db, episodeId);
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

const IDENTITY_ORDER = ['face', 'front', 'three_quarter', 'profile_left', 'profile_right', 'full_body', 'outfit', 'back', 'style', 'composition', 'background', 'keyframe'];
const rank = (role) => { const i = IDENTITY_ORDER.indexOf(role); return i < 0 ? IDENTITY_ORDER.length : i; };

// Works out exactly what a clip generation will send, and why, without sending anything.
// Continuity rules:
//  - Continuous action: the previous clip's last frame becomes this clip's first frame, when the model accepts one.
//  - New scene / location / time: the previous frame is NOT carried over; the clip starts from its own first frame
//    (an establishing image) if one is set, otherwise from the prompt and references alone.
// Character references (approved images first, identity angles first) are attached when the model accepts references.
export async function planClip(db, clipId) {
  const clip = await first(db, 'SELECT * FROM clips WHERE id = ?', clipId);
  if (!clip) throw bad('Clip not found', 404);
  const model = clip.model_id ? getModel(clip.model_id) : null;
  const controls = model ? controlsFor(model) || {} : {};
  const settings = parse(clip.settings, {});
  const continuity = clip.continuity || 'continuous';
  const notes = [];
  const input = { ...settings, prompt: clip.prompt || '' };
  delete input.references; delete input.firstFrame; delete input.lastFrame;

  let firstFrame = clip.first_frame || null;
  let firstFrameSource = firstFrame ? 'set on this clip' : null;
  const prev = await first(db, 'SELECT * FROM clips WHERE episode_id = ? AND position < ? ORDER BY position DESC LIMIT 1', clip.episode_id, clip.position);
  if (!firstFrame && continuity === 'continuous' && prev?.current_asset) {
    const frame = await first(db, "SELECT url FROM asset_frames WHERE asset_id = ? AND which = 'last'", prev.current_asset);
    if (frame) { firstFrame = frame.url; firstFrameSource = `last frame of clip ${prev.position + 1}`; }
    else notes.push(`Continuous action: clip ${prev.position + 1}'s last frame has not been captured yet. Open the episode once to capture it, or the clip starts without it.`);
  }
  if (continuity !== 'continuous') notes.push(`${continuity.replace('_', ' ')}: the previous clip's last frame is not carried over.`);
  if (firstFrame && !controls.firstFrame) {
    notes.push(`${model?.name || 'This model'} does not accept a first frame, so ${firstFrameSource} is not sent.`);
    firstFrame = null; firstFrameSource = null;
  }
  let lastFrame = clip.last_frame || null;
  if (lastFrame && !controls.lastFrame) { notes.push(`${model?.name || 'This model'} does not accept a last frame, so it is not sent.`); lastFrame = null; }

  const refs = parse(clip.refs, []);
  const charIds = parse(clip.characters, []);
  const charRefs = charIds.length ? await all(db, `SELECT r.url, r.role, r.approved, c.name FROM character_refs r JOIN characters c ON c.id = r.character_id
    WHERE r.character_id IN (${charIds.map(() => '?').join(',')}) ORDER BY r.approved DESC, r.created_at`, ...charIds) : [];
  const approved = charRefs.filter((r) => r.approved);
  const fromChars = (approved.length ? approved : charRefs).sort((a, b) => rank(a.role) - rank(b.role)).map((r) => ({ url: r.url, role: r.role, label: `${r.name} · ${r.role}` }));
  let references = [...fromChars, ...refs];
  const max = controls.maxRefs || 0;
  if (references.length && !max) { notes.push(`${model?.name || 'This model'} does not accept reference images, so character and scene references are described in the prompt only.`); references = []; }
  else if (references.length > max) { notes.push(`Only the first ${max} references are sent (model limit).`); references = references.slice(0, max); }

  if (firstFrame) input.firstFrame = firstFrame;
  if (lastFrame) input.lastFrame = lastFrame;
  if (references.length) input.references = references.map((r) => ({ url: r.url, role: r.role }));
  return { clip, model, input, continuity, firstFrameSource, references, notes, previousClip: prev ? { id: prev.id, position: prev.position } : null };
}

// Generates (or regenerates) one clip with its saved prompt, model, settings, references and continuity.
export async function generateClip(env, db, clipId, body, origin) {
  const plan = await planClip(db, clipId);
  const { clip } = plan;
  if (clip.locked) throw bad('This clip is approved and locked. Unlock it to generate a new take.', 409);
  if (!clip.model_id) throw bad('Choose a video model for this clip');
  if (!String(clip.prompt || '').trim()) throw bad('Write a prompt for this clip');
  const { job, duplicate } = await createJob(env, db, {
    idemKey: body.idemKey, projectId: clip.project_id, shotId: clip.shot_id, clipId, episodeId: clip.episode_id, mode: body.mode === 'director' ? 'director' : 'manual',
    modelId: clip.model_id, input: plan.input, origin, purpose: 'clip', allowOverLimit: body.allowOverLimit === true,
  });
  return { job, duplicate, plan: { notes: plan.notes, firstFrameSource: plan.firstFrameSource, references: plan.references.length }, episode: await getEpisode(db, clip.episode_id) };
}

// Scenes group clips inside an episode (where and when the action happens).
export async function saveScene(db, episodeId, body, sceneId = null) {
  const ep = await first(db, 'SELECT * FROM episodes WHERE id = ?', episodeId);
  if (!ep) throw bad('Episode not found', 404);
  const fields = { title: str(body.title, 200), location: str(body.location, 300), time_of_day: str(body.time_of_day, 80), summary: str(body.summary, 4000) };
  if (sceneId) {
    for (const [k, v] of Object.entries(fields)) if (k in body) await run(db, `UPDATE scenes SET ${k} = ?, updated_at = ? WHERE id = ? AND episode_id = ?`, v, now(), sceneId, episodeId);
  } else {
    const last = await first(db, 'SELECT MAX(position) AS p FROM scenes WHERE episode_id = ?', episodeId);
    await run(db, `INSERT INTO scenes (id, project_id, episode_id, position, title, location, time_of_day, summary, data, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`, uid('scn_'), ep.project_id, episodeId, (last?.p ?? -1) + 1, fields.title || `Scene ${(last?.p ?? -1) + 2}`, fields.location, fields.time_of_day, fields.summary, now(), now());
  }
  return getEpisode(db, episodeId);
}
export async function deleteScene(db, episodeId, sceneId) {
  await run(db, 'UPDATE clips SET scene_id = NULL WHERE scene_id = ?', sceneId);
  await run(db, 'DELETE FROM scenes WHERE id = ? AND episode_id = ?', sceneId, episodeId);
  return getEpisode(db, episodeId);
}

// A stitched episode file, uploaded by the Studio after it joins the approved clips.
export async function saveExport(db, episodeId, body) {
  const ep = await first(db, 'SELECT * FROM episodes WHERE id = ?', episodeId);
  if (!ep) throw bad('Episode not found', 404);
  const key = str(body.media_key, 200);
  if (!/^up\/[a-z0-9_]+\.(mp4|webm)$/.test(key)) throw bad('Upload the stitched file first');
  const id = uid('ast_');
  await run(db, `INSERT INTO assets (id, project_id, episode_id, source, kind, url, media_key, prompt, meta, created_at) VALUES (?, ?, ?, 'stitched', 'export', ?, ?, ?, ?, ?)`,
    id, ep.project_id, episodeId, str(body.url, 1000), key, `${ep.title} (stitched)`,
    JSON.stringify({ episodeId, clips: Array.isArray(body.clips) ? body.clips.slice(0, 200) : [], seconds: Number(body.seconds) || null, method: str(body.method, 40), bytes: Number(body.bytes) || null }), now());
  return getEpisode(db, episodeId);
}
