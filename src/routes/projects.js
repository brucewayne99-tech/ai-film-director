import { all, first, parse, run } from '../lib/db.js';
import { bad, int, oneOf, str } from '../lib/http.js';
import { now, uid } from '../lib/ids.js';
import { loadProject } from '../lib/store.js';
import { icreat } from '../lib/icreat.js';
import { checkMediaUrl } from '../lib/urls.js';
import { getModel, usable } from '../catalog/models.js';
import { controlsFor } from '../catalog/adapters.js';
import { CONTRACT, BILLABLE, STAGES, buildContext, validateResponse } from '../director/core.js';
import { dailyLimit, spentToday } from './jobs.js';
import { effectiveConfig, systemPrompt } from '../director/config.js';
import { runDirector } from '../director/adapter.js';
import { applyAction, upsertCharacter } from '../director/apply.js';
import { getDirector } from './directors.js';

const ASPECTS = ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9'];

export async function listProjects(db) {
  return all(db, `SELECT p.id, p.title, p.genre, p.status, p.aspect, p.director_model, p.updated_at,
    (SELECT COUNT(*) FROM shots s WHERE s.project_id = p.id) AS shots,
    (SELECT COUNT(*) FROM assets a WHERE a.project_id = p.id) AS assets,
    (SELECT COALESCE(SUM(cost_usd), 0) FROM jobs j WHERE j.project_id = p.id) AS cost
    FROM projects p ORDER BY p.updated_at DESC`);
}

export async function createProject(db, body) {
  const id = uid('prj_');
  await run(db, `INSERT INTO projects (id, title, description, genre, aspect, director_model, spicy, automation, language, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, id, str(body.title, 200) || 'Untitled film', str(body.description, 4000), str(body.genre, 100),
    oneOf(body.aspect, ASPECTS, '9:16'), str(body.director_model, 200) || null, body.spicy ? 1 : 0,
    oneOf(body.automation, ['manual', 'assist'], 'assist'), str(body.language, 80) || 'English', now(), now());
  return loadProject(db, id);
}

export async function updateProject(db, id, body) {
  const fields = {
    title: (v) => str(v, 200), description: (v) => str(v, 4000), genre: (v) => str(v, 100), status: (v) => oneOf(v, ['development', 'pre-production', 'production', 'post-production', 'done', 'archived'], 'development'),
    aspect: (v) => oneOf(v, ASPECTS, '9:16'), director_model: (v) => str(v, 200) || null, spicy: (v) => (v ? 1 : 0),
    automation: (v) => oneOf(v, ['manual', 'assist'], 'assist'), language: (v) => str(v, 80),
  };
  for (const [k, fn] of Object.entries(fields)) {
    if (k in body) await run(db, `UPDATE projects SET ${k} = ?, updated_at = ? WHERE id = ?`, fn(body[k]), now(), id);
  }
  for (const k of ['concept', 'bible', 'script']) {
    if (k in body && body[k] && typeof body[k] === 'object') await run(db, `UPDATE projects SET ${k} = ?, updated_at = ? WHERE id = ?`, JSON.stringify(body[k]), now(), id);
  }
  return loadProject(db, id);
}

export async function deleteProject(db, id) {
  for (const t of ['shots', 'locations', 'continuity', 'assets', 'timeline', 'versions', 'director_messages', 'proposals', 'project_characters']) {
    await run(db, `DELETE FROM ${t} WHERE project_id = ?`, id);
  }
  await run(db, 'UPDATE jobs SET project_id = NULL WHERE project_id = ?', id);
  await run(db, 'DELETE FROM projects WHERE id = ?', id);
}

const priceText = (m) => {
  const t = m.priceTable;
  if (t?.amount != null) return `$${t.amount}/${t.unit}`;
  if (t?.table) return `${Object.entries(t.table).map(([k, v]) => `${k} $${v}`).join(', ')} per ${t.unit}`;
  return m.price?.listed != null ? `$${m.price.listed}/${m.price.unit}` : null;
};
export const modelSummary = (checks = {}) => usable().map((x) => ({
  id: x.id, kind: x.tasks.some((t) => t.includes('video')) ? 'video' : 'image', tasks: x.tasks, controls: controlsFor(x), playbook: x.playbook,
  verification: checks[x.id]?.successes ? 'verified' : x.status === 'ready' ? 'documented' : 'experimental', price: priceText(x),
}));

// Compact episode data for the Director: scenes, clips, continuity, takes and the last job of each clip.
async function episodesForDirector(db, projectId) {
  const eps = await all(db, 'SELECT * FROM episodes WHERE project_id = ? ORDER BY number', projectId);
  const chars = await all(db, 'SELECT c.id, c.name FROM characters c JOIN project_characters pc ON pc.character_id = c.id WHERE pc.project_id = ?', projectId);
  const out = [];
  for (const e of eps.slice(0, 20)) {
    const scenes = await all(db, 'SELECT * FROM scenes WHERE episode_id = ? ORDER BY position', e.id);
    const clips = await all(db, `SELECT c.*, (SELECT COUNT(*) FROM clip_takes t WHERE t.clip_id = c.id) AS takes FROM clips c WHERE c.episode_id = ? ORDER BY c.position`, e.id);
    const jobs = await all(db, 'SELECT clip_id, status, error, cost_usd, created_at FROM jobs WHERE episode_id = ? ORDER BY created_at DESC', e.id);
    out.push({ ...e, scenes, clips: clips.map((c) => ({ ...c, settings: parse(c.settings, {}), approved: Boolean(c.approved), locked: Boolean(c.locked),
      scene_number: scenes.findIndex((s) => s.id === c.scene_id) + 1 || null,
      character_names: parse(c.characters, []).map((id) => chars.find((x) => x.id === id)?.name).filter(Boolean),
      last_job: jobs.find((j) => j.clip_id === c.id) || null })) });
  }
  return out;
}

// Records Director token use. Cost uses the Director's listed per-million-token price when known (an estimate).
export async function recordUsage(db, projectId, director, purpose, usage) {
  const list = (Array.isArray(usage) ? usage : [usage]).filter(Boolean);
  const pt = list.reduce((s, u) => s + (u.prompt_tokens ?? u.input_tokens ?? 0), 0);
  const ct = list.reduce((s, u) => s + (u.completion_tokens ?? u.output_tokens ?? 0), 0);
  const m = String(director.price || '').match(/\$([\d.]+)\s*\/\s*M/i);
  const cost = m ? ((pt + ct) * Number(m[1])) / 1e6 : null;
  await run(db, 'INSERT INTO director_usage (id, project_id, director_model, purpose, prompt_tokens, completion_tokens, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    uid('du_'), projectId, director.model_id, purpose, pt, ct, cost, now());
}

function isUsableModel(modelId, kind) {
  const model = getModel(modelId);
  if (!model) return `model "${modelId}" is not in the catalog`;
  if (model.status === 'listed') return `model "${modelId}" is not integrated yet`;
  const isVideo = model.tasks.some((t) => t.includes('video'));
  if ((kind === 'video') !== isVideo) return `model "${modelId}" cannot make a ${kind}`;
  return null;
}

// Runs the selected Director on the full project context and records its proposals.
export async function talkToDirector(env, db, projectId, body, origin) {
  const data = await loadProject(db, projectId);
  if (!data) throw bad('Project not found', 404);
  const message = str(body.message, 12000);
  if (!message) throw bad('Write a message to the Director');
  const director = await getDirector(db, str(body.director_model, 200) || data.project.director_model);
  if (!director) throw bad('No Director model configured');
  const userMsgId = uid('msg_');
  await run(db, 'INSERT INTO director_messages (id, project_id, director_model, role, content, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    userMsgId, projectId, director.model_id, 'user', message, now());

  const cfg = await effectiveConfig(db, projectId, director.model_id);
  const stage = STAGES[body.stage] ? body.stage : 'auto';
  const checks = Object.fromEntries((await all(db, 'SELECT * FROM model_checks')).map((c) => [c.model_id, c]));
  const spent = await first(db, 'SELECT COALESCE(SUM(cost_usd), 0) AS cost FROM jobs WHERE project_id = ?', projectId);
  const spend = { projectSpentUSD: Number(spent?.cost || 0), dailyLimitUSD: await dailyLimit(db), spentTodayUSD: await spentToday(db) };
  const context = buildContext({ ...data, spicyText: cfg.spicy, models: modelSummary(checks), episodes: await episodesForDirector(db, projectId), spend, stage,
    history: data.messages.slice(-10).map((m) => ({ role: m.role, content: m.content })) });
  const out = await runDirector({ client: icreat(env), director, system: systemPrompt(cfg, CONTRACT), context, userMessage: message,
    validate: (raw) => validateResponse(raw, { isUsableModel, allowed: STAGES[stage].actions }) });
  await recordUsage(db, projectId, director, `director:${stage}`, out.usage).catch(() => {});

  const msgId = uid('msg_');
  await run(db, 'INSERT INTO director_messages (id, project_id, director_model, role, content, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    msgId, projectId, director.model_id, 'director', out.reply,
    JSON.stringify({ questions: out.questions, rejected: out.rejected, strategy: out.strategy, usage: out.usage, stage }), now());

  const autoApply = data.project.automation === 'assist';
  const results = [];
  for (const action of out.actions) {
    const pid = uid('prp_');
    if (action.type === 'generate') action._idemKey = pid;
    await run(db, 'INSERT INTO proposals (id, project_id, message_id, action, created_at) VALUES (?, ?, ?, ?, ?)', pid, projectId, msgId, JSON.stringify(action), now());
    if (autoApply && !BILLABLE.has(action.type)) results.push(await decide(env, db, projectId, pid, 'approve', origin, director.model_id));
  }
  return { reply: out.reply, questions: out.questions, rejected: out.rejected, applied: results, project: await loadProject(db, projectId) };
}

export async function decide(env, db, projectId, proposalId, decision, origin, author = 'owner', edited) {
  const p = await first(db, 'SELECT * FROM proposals WHERE id = ? AND project_id = ?', proposalId, projectId);
  if (!p) throw bad('Proposal not found', 404);
  if (p.status !== 'pending') return { id: p.id, status: p.status, note: p.note };
  if (decision === 'reject') {
    await run(db, "UPDATE proposals SET status = 'rejected', decided_at = ? WHERE id = ?", now(), p.id);
    return { id: p.id, status: 'rejected' };
  }
  const action = { ...parse(p.action, {}), ...(edited && typeof edited === 'object' ? edited : {}), _idemKey: p.id };
  try {
    const note = await applyAction(env, db, projectId, action, { author, origin });
    await run(db, "UPDATE proposals SET status = 'applied', action = ?, note = ?, decided_at = ? WHERE id = ?", JSON.stringify(action), note, now(), p.id);
    return { id: p.id, status: 'applied', note };
  } catch (e) {
    await run(db, "UPDATE proposals SET note = ? WHERE id = ?", `Failed: ${e.message}`, p.id);
    return { id: p.id, status: 'pending', note: `Failed: ${e.message}` };
  }
}

// ----- shots, assets, continuity, timeline -----
export async function updateShot(db, projectId, shotId, body) {
  const shot = await first(db, 'SELECT * FROM shots WHERE id = ? AND project_id = ?', shotId, projectId);
  if (!shot) throw bad('Shot not found', 404);
  if (body.data && typeof body.data === 'object') await run(db, 'UPDATE shots SET data = ?, updated_at = ? WHERE id = ?', JSON.stringify({ ...parse(shot.data, {}), ...body.data }), now(), shotId);
  for (const col of ['keyframe_asset', 'video_asset']) {
    if (col in body) {
      const a = body[col] ? await first(db, 'SELECT id FROM assets WHERE id = ? AND project_id = ?', body[col], projectId) : null;
      if (body[col] && !a) throw bad('Asset not found');
      await run(db, `UPDATE shots SET ${col} = ?, updated_at = ? WHERE id = ?`, body[col] || null, now(), shotId);
    }
  }
  if (body.status) await run(db, 'UPDATE shots SET status = ? WHERE id = ?', oneOf(body.status, ['planned', 'keyframe_ready', 'video_ready', 'approved', 'needs_revision'], 'planned'), shotId);
  return loadProject(db, projectId);
}

export async function addShot(db, projectId, body) {
  const last = await first(db, 'SELECT MAX(position) AS p FROM shots WHERE project_id = ?', projectId);
  const id = uid('sh_');
  const data = { id: str(body.id, 20) || `SH${(last?.p ?? -1) + 2}`, seconds: 5, ...(body.data || {}) };
  await run(db, 'INSERT INTO shots (id, project_id, position, scene, data, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, projectId, (last?.p ?? -1) + 1, str(data.scene, 40), JSON.stringify(data), now());
  return loadProject(db, projectId);
}

export async function reorderShots(db, projectId, ids) {
  if (!Array.isArray(ids)) throw bad('ids must be a list');
  for (let i = 0; i < ids.length; i++) await run(db, 'UPDATE shots SET position = ? WHERE id = ? AND project_id = ?', i, ids[i], projectId);
  return loadProject(db, projectId);
}

export async function deleteShot(db, projectId, shotId) {
  await run(db, 'DELETE FROM shots WHERE id = ? AND project_id = ?', shotId, projectId);
  return loadProject(db, projectId);
}

export async function addAsset(db, projectId, body) {
  const kind = oneOf(body.kind, ['image', 'video', 'audio', 'frame', 'export', 'episode'], 'image');
  const url = checkMediaUrl(body.url);
  const id = uid('ast_');
  await run(db, 'INSERT INTO assets (id, project_id, shot_id, kind, url, media_key, prompt, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id, projectId, str(body.shot_id, 40) || null, kind, url, str(body.media_key, 200) || null, str(body.prompt, 12000), JSON.stringify(body.meta || {}), now());
  return { id, project: await loadProject(db, projectId) };
}

export async function updateAsset(db, projectId, assetId, body) {
  if ('approved' in body) await run(db, 'UPDATE assets SET approved = ? WHERE id = ? AND project_id = ?', body.approved ? 1 : 0, assetId, projectId);
  if ('note' in body) {
    const a = await first(db, 'SELECT meta FROM assets WHERE id = ?', assetId);
    await run(db, 'UPDATE assets SET meta = ? WHERE id = ?', JSON.stringify({ ...parse(a?.meta, {}), note: str(body.note, 2000) }), assetId);
  }
  return loadProject(db, projectId);
}

export async function updateContinuity(db, projectId, noteId, body) {
  await run(db, 'UPDATE continuity SET status = ?, fix = COALESCE(?, fix) WHERE id = ? AND project_id = ?',
    oneOf(body.status, ['open', 'approved', 'fixed', 'dismissed'], 'open'), body.fix ?? null, noteId, projectId);
  return loadProject(db, projectId);
}

export async function saveTimeline(db, projectId, items) {
  if (!Array.isArray(items) || items.length > 500) throw bad('Invalid timeline');
  await run(db, 'DELETE FROM timeline WHERE project_id = ?', projectId);
  let i = 0;
  for (const it of items) {
    const asset = await first(db, 'SELECT id FROM assets WHERE id = ? AND project_id = ?', it.asset_id, projectId);
    if (!asset) continue;
    const trimIn = Math.max(0, Number(it.trim_in) || 0);
    const trimOut = it.trim_out == null || it.trim_out === '' ? null : Math.max(trimIn, Number(it.trim_out));
    await run(db, 'INSERT INTO timeline (id, project_id, track, asset_id, position, trim_in, trim_out, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      uid('tl_'), projectId, oneOf(it.track, ['video', 'audio', 'voice'], 'video'), it.asset_id, i++, trimIn, trimOut,
      JSON.stringify({ caption: str(it.data?.caption, 300), transition: oneOf(it.data?.transition, ['cut', 'fade'], 'cut'), volume: Math.min(1, Math.max(0, Number(it.data?.volume ?? 1))) }));
  }
  return loadProject(db, projectId);
}

export async function versions(db, projectId) {
  return all(db, 'SELECT id, kind, author, created_at, snapshot FROM versions WHERE project_id = ? ORDER BY created_at DESC LIMIT 100', projectId);
}

export async function restoreVersion(db, projectId, versionId) {
  const v = await first(db, 'SELECT * FROM versions WHERE id = ? AND project_id = ?', versionId, projectId);
  if (!v || !['concept', 'bible', 'script'].includes(v.kind)) throw bad('Only concept, bible and script versions can be restored here');
  await run(db, `UPDATE projects SET ${v.kind} = ?, updated_at = ? WHERE id = ?`, v.snapshot, now(), projectId);
  return loadProject(db, projectId);
}

export async function costReport(db, projectId) {
  const rows = await all(db, `SELECT model_id, task_type, status, COUNT(*) AS jobs, COALESCE(SUM(cost_usd), 0) AS cost
    FROM jobs WHERE project_id = ? GROUP BY model_id, task_type, status ORDER BY cost DESC`, projectId);
  return { rows, total: rows.reduce((s, r) => s + r.cost, 0), note: 'Costs are the costUSD values iCreat returned; jobs without a returned cost count as 0.' };
}

// ----- characters -----
export async function listCharacters(db) {
  const chars = await all(db, 'SELECT * FROM characters ORDER BY updated_at DESC');
  const refs = await all(db, 'SELECT * FROM character_refs ORDER BY created_at');
  const links = await all(db, 'SELECT * FROM project_characters');
  return chars.map((c) => ({ ...c, traits: parse(c.traits, {}), locked: Boolean(c.locked), refs: refs.filter((r) => r.character_id === c.id), projects: links.filter((l) => l.character_id === c.id).map((l) => l.project_id) }));
}

export async function saveCharacter(db, body, id) {
  if (id) {
    const c = await first(db, 'SELECT * FROM characters WHERE id = ?', id);
    if (!c) throw bad('Character not found', 404);
    await run(db, 'INSERT INTO character_versions (id, character_id, version, snapshot, created_at) VALUES (?, ?, ?, ?, ?)', uid('cv_'), id, c.version, JSON.stringify(c), now());
    await run(db, 'UPDATE characters SET name = ?, description = ?, traits = ?, locked = ?, version = version + 1, updated_at = ? WHERE id = ?',
      str(body.name, 120) || c.name, str(body.description, 4000), JSON.stringify(body.traits || parse(c.traits, {})), body.locked ? 1 : 0, now(), id);
  } else {
    if (!str(body.name)) throw bad('Name is required');
    id = uid('chr_');
    await run(db, 'INSERT INTO characters (id, name, description, traits, locked, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, str(body.name, 120), str(body.description, 4000), JSON.stringify(body.traits || {}), body.locked ? 1 : 0, now(), now());
  }
  if (body.project_id) await run(db, 'INSERT OR IGNORE INTO project_characters (project_id, character_id) VALUES (?, ?)', body.project_id, id);
  return (await listCharacters(db)).find((c) => c.id === id);
}

export async function linkCharacter(db, projectId, characterId, link) {
  if (link) await run(db, 'INSERT OR IGNORE INTO project_characters (project_id, character_id) VALUES (?, ?)', projectId, characterId);
  else await run(db, 'DELETE FROM project_characters WHERE project_id = ? AND character_id = ?', projectId, characterId);
  return loadProject(db, projectId);
}

export const REF_ROLES = ['face', 'front', 'three_quarter', 'profile_left', 'profile_right', 'full_body', 'back', 'outfit', 'style'];

export async function addRef(db, characterId, body) {
  if (!(await first(db, 'SELECT id FROM characters WHERE id = ?', characterId))) throw bad('Character not found', 404);
  await run(db, 'INSERT INTO character_refs (id, character_id, role, url, media_key, approved, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    uid('ref_'), characterId, oneOf(body.role, REF_ROLES, 'face'), checkMediaUrl(body.url), str(body.media_key, 200) || null, body.approved ? 1 : 0, now());
  return (await listCharacters(db)).find((c) => c.id === characterId);
}

export async function updateRef(db, refId, body) {
  if (body.delete) await run(db, 'DELETE FROM character_refs WHERE id = ?', refId);
  else {
    if ('approved' in body) await run(db, 'UPDATE character_refs SET approved = ? WHERE id = ?', body.approved ? 1 : 0, refId);
    if (body.role) await run(db, 'UPDATE character_refs SET role = ? WHERE id = ?', oneOf(body.role, REF_ROLES, 'face'), refId);
  }
  return listCharacters(db);
}

export async function characterVersions(db, characterId) {
  return all(db, 'SELECT * FROM character_versions WHERE character_id = ? ORDER BY version DESC', characterId);
}

export { upsertCharacter };
