import { all, first, parse, run } from '../lib/db.js';
import { bad } from '../lib/http.js';
import { now, uid } from '../lib/ids.js';
import { getModel } from '../catalog/models.js';
import { controlsFor } from '../catalog/adapters.js';
import { createJob } from '../routes/jobs.js';
import { promptFromWords } from '../knowledge/engine.js';

const IDENTITY_ORDER = ['face', 'front', 'three_quarter', 'profile_left', 'profile_right', 'full_body', 'back', 'outfit', 'style'];

async function snapshot(db, projectId, kind, value, author) {
  await run(db, 'INSERT INTO versions (id, project_id, kind, snapshot, author, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    uid('ver_'), projectId, kind, JSON.stringify(value ?? null), author, now());
}

async function setProjectField(db, project, field, value, author) {
  const current = await first(db, `SELECT ${field} AS v FROM projects WHERE id = ?`, project.id);
  if (current?.v) await snapshot(db, project.id, field, parse(current.v), author);
  await run(db, `UPDATE projects SET ${field} = ?, updated_at = ? WHERE id = ?`, JSON.stringify(value), now(), project.id);
}

const TRAIT_KEYS = ['hair', 'skin', 'body', 'wardrobe', 'accessories', 'distinguishing', 'voice', 'look'];

export async function upsertCharacter(db, projectId, a) {
  const existing = await first(db, `SELECT c.* FROM characters c JOIN project_characters pc ON pc.character_id = c.id
    WHERE pc.project_id = ? AND lower(c.name) = lower(?)`, projectId, a.name.trim());
  let traits = Object.fromEntries(TRAIT_KEYS.filter((k) => a[k]).map((k) => [k, String(a[k]).slice(0, 1000)]));
  if (existing) {
    // Identity lock: only wardrobe, accessories and voice may change.
    if (existing.locked) traits = Object.fromEntries(Object.entries(traits).filter(([k]) => ['wardrobe', 'accessories', 'voice'].includes(k)));
    const merged = { ...parse(existing.traits, {}), ...traits };
    await run(db, 'INSERT INTO character_versions (id, character_id, version, snapshot, created_at) VALUES (?, ?, ?, ?, ?)',
      uid('cv_'), existing.id, existing.version, JSON.stringify(existing), now());
    await run(db, 'UPDATE characters SET description = ?, traits = ?, version = version + 1, updated_at = ? WHERE id = ?',
      existing.locked ? existing.description : (a.description || existing.description), JSON.stringify(merged), now(), existing.id);
    return existing.id;
  }
  const id = uid('chr_');
  await run(db, 'INSERT INTO characters (id, name, description, traits, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    id, a.name.trim().slice(0, 120), String(a.description || '').slice(0, 4000), JSON.stringify(traits), now(), now());
  await run(db, 'INSERT OR IGNORE INTO project_characters (project_id, character_id) VALUES (?, ?)', projectId, id);
  return id;
}

async function clipByNumber(db, projectId, episodeNumber, clipNumber) {
  const ep = await first(db, 'SELECT id FROM episodes WHERE project_id = ? AND number = ?', projectId, Number(episodeNumber));
  if (!ep) throw bad(`Episode ${episodeNumber} not found`);
  const c = await first(db, 'SELECT * FROM clips WHERE episode_id = ? ORDER BY position LIMIT 1 OFFSET ?', ep.id, Number(clipNumber) - 1);
  if (!c) throw bad(`Clip ${clipNumber} of episode ${episodeNumber} not found`);
  return c;
}

async function findShot(db, projectId, shotId) {
  return first(db, "SELECT * FROM shots WHERE project_id = ? AND (id = ? OR json_extract(data, '$.id') = ?)", projectId, shotId, shotId);
}

// Turns a Director "generate" action into a job request, attaching references by their role:
// identity references come first so they act as the identity authority.
export async function compileGeneration(db, projectId, a) {
  const model = getModel(a.modelId);
  const controls = controlsFor(model) || {};
  const shot = await findShot(db, projectId, a.shotId);
  if (!shot) throw bad(`Shot ${a.shotId} not found`);
  const project = await first(db, 'SELECT aspect FROM projects WHERE id = ?', projectId);
  const p = a.params || {};
  const input = {
    prompt: a.prompt,
    aspect: controls.aspects?.includes(p.aspect) ? p.aspect : controls.aspects?.includes(project?.aspect) ? project.aspect : controls.aspects?.[0],
    size: controls.sizes?.includes(p.size) ? p.size : controls.sizes?.[0],
    resolution: controls.resolutions?.includes(p.resolution) ? p.resolution : controls.resolutions?.[0],
    duration: p.duration ?? parse(shot.data, {}).seconds ?? controls.duration?.min,
    audio: p.audio !== false,
    negative: p.negative,
    references: [],
  };
  const names = Array.isArray(a.useCharacterRefs) ? a.useCharacterRefs : [];
  if (names.length) {
    const refs = await all(db, `SELECT r.*, c.name FROM character_refs r JOIN characters c ON c.id = r.character_id
      JOIN project_characters pc ON pc.character_id = c.id WHERE pc.project_id = ?`, projectId);
    const wanted = refs.filter((r) => names.some((n) => n.toLowerCase() === r.name.toLowerCase()))
      .sort((x, y) => (y.approved - x.approved) || (IDENTITY_ORDER.indexOf(x.role) - IDENTITY_ORDER.indexOf(y.role)));
    input.references.push(...wanted.map((r) => ({ url: r.url, role: r.role, character: r.name })));
  }
  if (a.stage === 'video' && a.useKeyframe !== false && shot.keyframe_asset) {
    const kf = await first(db, 'SELECT url FROM assets WHERE id = ?', shot.keyframe_asset);
    if (kf) {
      if (controls.firstFrame) input.firstFrame = kf.url;
      else input.references.unshift({ url: kf.url, role: 'keyframe' });
    }
  }
  if (a.usePreviousLastFrame) {
    const prev = await first(db, 'SELECT * FROM shots WHERE project_id = ? AND position < ? ORDER BY position DESC LIMIT 1', projectId, shot.position);
    const frame = prev && await first(db, "SELECT url FROM assets WHERE shot_id = ? AND kind = 'frame' ORDER BY created_at DESC LIMIT 1", prev.id);
    if (frame) { if (controls.firstFrame) input.firstFrame = frame.url; else input.references.unshift({ url: frame.url, role: 'previous_frame' }); }
  }
  if (controls.maxRefs != null) input.references = input.references.slice(0, controls.maxRefs);
  return { shot, model, input };
}

// Applies one approved action. Returns a short result for the proposal record.
export async function applyAction(env, db, projectId, a, { author, origin }) {
  const project = { id: projectId };
  switch (a.type) {
    case 'set_concept': {
      const { type, ...concept } = a;
      await setProjectField(db, project, 'concept', concept, author);
      if (concept.title) await run(db, 'UPDATE projects SET title = ? WHERE id = ?', String(concept.title).slice(0, 200), projectId);
      if (concept.genre) await run(db, 'UPDATE projects SET genre = ? WHERE id = ?', String(concept.genre).slice(0, 100), projectId);
      return 'Concept updated';
    }
    case 'set_bible': await setProjectField(db, project, 'bible', a.bible, author); return 'Director bible updated';
    case 'set_script': await setProjectField(db, project, 'script', { scenes: a.scenes, voiceover: a.voiceover || '' }, author); return 'Script updated';
    case 'upsert_character': await upsertCharacter(db, projectId, a); return `Character ${a.name} saved`;
    case 'upsert_location': {
      const { type, name, ...data } = a;
      const ex = await first(db, 'SELECT id FROM locations WHERE project_id = ? AND lower(name) = lower(?)', projectId, name.trim());
      if (ex) await run(db, 'UPDATE locations SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify(data), now(), ex.id);
      else await run(db, 'INSERT INTO locations (id, project_id, name, data, updated_at) VALUES (?, ?, ?, ?, ?)', uid('loc_'), projectId, name.trim(), JSON.stringify(data), now());
      return `Location ${name} saved`;
    }
    case 'set_shots': {
      const old = await all(db, 'SELECT * FROM shots WHERE project_id = ? ORDER BY position', projectId);
      if (old.length) await snapshot(db, projectId, 'shots', old.map((s) => ({ ...s, data: parse(s.data) })), author);
      const keep = new Map(old.map((s) => [parse(s.data, {}).id, s]));
      await run(db, 'DELETE FROM shots WHERE project_id = ?', projectId);
      let pos = 0;
      for (const s of a.shots) {
        const prev = keep.get(s.id);
        await run(db, `INSERT INTO shots (id, project_id, position, scene, data, status, keyframe_asset, video_asset, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, prev?.id || uid('sh_'), projectId, pos++, String(s.scene || ''), JSON.stringify(s),
          prev?.status || 'planned', prev?.keyframe_asset || null, prev?.video_asset || null, now());
      }
      return `${a.shots.length} shots planned`;
    }
    case 'update_shot': {
      const shot = await findShot(db, projectId, a.shotId);
      if (!shot) throw bad(`Shot ${a.shotId} not found`);
      const data = parse(shot.data, {});
      await snapshot(db, projectId, `shot:${data.id || shot.id}`, data, author);
      const { id, ...changes } = a.changes;
      await run(db, 'UPDATE shots SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify({ ...data, ...changes }), now(), shot.id);
      return `Shot ${a.shotId} updated (${Object.keys(changes).join(', ')})`;
    }
    case 'continuity_note': {
      const shot = a.shotId ? await findShot(db, projectId, a.shotId) : null;
      await run(db, 'INSERT INTO continuity (id, project_id, shot_id, issue, fix, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        uid('ct_'), projectId, shot?.id || null, String(a.issue).slice(0, 2000), String(a.fix || '').slice(0, 2000), now());
      return 'Continuity note added';
    }
    case 'generate': {
      const { shot, model, input } = await compileGeneration(db, projectId, a);
      // Images from the Director chat go through the same prompt engine as the Picture maker: the chat's text is
      // the request, and the engine writes the final prompt (spec, photography, Visual Director checks).
      let via = '';
      if (model && !model.tasks.some((t) => t.includes('video')) && String(input.prompt || '').trim()) {
        try {
          const r = await promptFromWords(env, db, { kind: 'image', project_id: projectId, model_id: model.id, request: input.prompt, aspect: input.aspect,
            references: input.references.map((x) => ({ url: x.url, role: x.role === 'face' ? 'identity' : x.role })), force: true });
          input.prompt = r.compiled.prompt;
          if (r.compiled.negative && !input.negative) input.negative = r.compiled.negative;
          via = ' · prompt by the Studio prompt engine';
        } catch { via = ' · prompt engine unavailable, the Director\'s prompt was used as written'; }
      }
      const { job, duplicate } = await createJob(env, db, { idemKey: a._idemKey, projectId, shotId: shot.id, modelId: a.modelId, input, origin });
      return duplicate ? `Already submitted as ${job.id}` : `Job ${job.id}: ${job.status}${job.error ? ` (${job.error})` : ''}${via}`;
    }
    case 'plan_episode': {
      const { createEpisode, saveScene } = await import('../routes/episodes.js');
      const model = a.modelId ? getModel(a.modelId) : null;
      const seconds = Number(a.clipSeconds) || 5;
      const ep = await createEpisode(db, projectId, { title: a.title, clips: 0, clip_seconds: seconds, model_id: model?.id, settings: a.params || {} });
      const epId = ep.episode.id;
      const scenes = Array.isArray(a.scenes) ? a.scenes.slice(0, 60) : [];
      for (const sc of scenes) await saveScene(db, epId, { title: sc.title, location: sc.location, time_of_day: sc.timeOfDay, summary: sc.summary });
      const sceneRows = await all(db, 'SELECT id FROM scenes WHERE episode_id = ? ORDER BY position', epId);
      const chars = await all(db, 'SELECT c.id, c.name FROM characters c JOIN project_characters pc ON pc.character_id = c.id WHERE pc.project_id = ?', projectId);
      let pos = 0;
      for (const c of a.clips) {
        const m = getModel(c.modelId || a.modelId) || null;
        const ids = (Array.isArray(c.characters) ? c.characters : []).map((n) => chars.find((x) => x.name.toLowerCase() === String(n).toLowerCase())?.id).filter(Boolean);
        await run(db, `INSERT INTO clips (id, episode_id, project_id, position, prompt, model_id, settings, continuity, scene_id, characters, title, notes, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, uid('clp_'), epId, projectId, pos, String(c.prompt).slice(0, 12000), m?.id || null,
        JSON.stringify({ ...(a.params || {}), duration: Number(c.seconds) || seconds }), pos === 0 && !c.continuity ? 'new_scene' : (c.continuity || 'continuous'),
        sceneRows[Number(c.scene) - 1]?.id || null, JSON.stringify(ids), String(c.title || '').slice(0, 200), String(c.notes || '').slice(0, 2000), now());
        pos++;
      }
      return `Episode "${ep.episode.title}" planned: ${scenes.length} scenes, ${a.clips.length} clips`;
    }
    case 'update_clip': {
      const c = await clipByNumber(db, projectId, a.episode, a.clip);
      const ch = a.changes || {};
      const { updateClip } = await import('../routes/episodes.js');
      const body = {};
      if (typeof ch.prompt === 'string') body.prompt = ch.prompt;
      if (ch.modelId) body.model_id = ch.modelId;
      if (ch.continuity) body.continuity = ch.continuity;
      if (typeof ch.notes === 'string') body.notes = ch.notes;
      if (typeof ch.title === 'string') body.title = ch.title;
      if (ch.seconds) body.settings = { ...parse(c.settings, {}), duration: Number(ch.seconds) };
      if (Array.isArray(ch.characters)) {
        const chars = await all(db, 'SELECT c.id, c.name FROM characters c JOIN project_characters pc ON pc.character_id = c.id WHERE pc.project_id = ?', projectId);
        body.characters = ch.characters.map((n) => chars.find((x) => x.name.toLowerCase() === String(n).toLowerCase())?.id).filter(Boolean);
      }
      await snapshot(db, projectId, `clip:${c.id}`, c, author);
      await updateClip(db, c.id, body);
      return `Episode ${a.episode} clip ${a.clip} updated (${Object.keys(body).join(', ')})`;
    }
    case 'generate_clip': {
      const c = await clipByNumber(db, projectId, a.episode, a.clip);
      const { generateClip } = await import('../routes/episodes.js');
      const r = await generateClip(env, db, c.id, { idemKey: a._idemKey, mode: 'director' }, origin);
      return r.duplicate ? `Already submitted as ${r.job.id}` : `Job ${r.job.id}: ${r.job.status}${r.job.error ? ` (${r.job.error})` : ''}${r.plan.notes.length ? ` Notes: ${r.plan.notes.join(' ')}` : ''}`;
    }
    case 'review': {
      let target = a.shotId || '';
      if (a.target === 'clip') { const c = await clipByNumber(db, projectId, a.episode, a.clip); target = `Episode ${a.episode}, clip ${a.clip}`; await run(db, 'UPDATE clips SET notes = ? WHERE id = ?', `Director review (${a.verdict}): ${(a.issues || []).join('; ')} ${a.suggestion || ''}`.slice(0, 4000), c.id); }
      await run(db, 'INSERT INTO continuity (id, project_id, shot_id, issue, fix, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        uid('ct_'), projectId, null, `[${a.verdict}] ${target}: ${(Array.isArray(a.issues) ? a.issues : []).join('; ')}`.slice(0, 2000), String(a.suggestion || '').slice(0, 2000), now());
      return `Review saved for ${target}: ${a.verdict}`;
    }
    default: throw bad('Unknown action');
  }
}
