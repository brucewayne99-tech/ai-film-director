import { first, run } from '../lib/db.js';
import { bad, oneOf, str } from '../lib/http.js';
import { icreat } from '../lib/icreat.js';
import { loadProject } from '../lib/store.js';
import { getModel } from '../catalog/models.js';
import { controlsFor } from '../catalog/adapters.js';
import { effectiveConfig, systemPrompt } from '../director/config.js';
import { extractJson } from '../director/core.js';
import { strategyFor, directorCall } from '../director/adapter.js';
import { getDirector } from './directors.js';

// Per-project, per-studio operating mode. "manual" = only the generation model is ever called.
const MODES = ['manual', 'director'];
export async function getModes(db, projectId) {
  const scope = `project:${projectId || 'none'}`;
  const rows = db ? (await db.prepare("SELECT key, value FROM prefs WHERE scope = ?").bind(scope).all()).results : [];
  const get = (k, def) => rows.find((r) => r.key === k)?.value || def;
  return { image: get('mode:image', 'manual'), video: get('mode:video', 'manual'), directors: { image: get('director:image', null), video: get('director:video', null) } };
}
export async function setMode(db, projectId, kind, mode, director) {
  if (director !== undefined) {
    await run(db, 'INSERT INTO prefs (scope, key, value) VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value',
      `project:${projectId || 'none'}`, `director:${oneOf(kind, ['image', 'video'], 'image')}`, str(director, 200));
    if (!mode) return getModes(db, projectId);
  }
  await run(db, 'INSERT INTO prefs (scope, key, value) VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value',
    `project:${projectId || 'none'}`, `mode:${oneOf(kind, ['image', 'video'], 'image')}`, oneOf(mode, MODES, 'manual'));
  return getModes(db, projectId);
}

const ASSIST_CONTRACT = `## Output format
Reply with one JSON object: {"prompt": "the prompt for the generation model, in English", "notes": "one or two sentences for the owner about your choices", "settings": {"aspect": "", "duration": null, "resolution": ""}}
Write the prompt for the given model and its playbook. Keep the owner's wording and intent; add craft, do not remove what they asked for.`;

// AI Director mode: the Director drafts a prompt. Nothing is generated here, and Manual mode refuses this call.
export async function assistPrompt(env, db, body) {
  const kind = oneOf(body.kind, ['image', 'video'], 'image');
  const projectId = str(body.project_id, 40) || null;
  const modes = await getModes(db, projectId);
  if (modes[kind] !== 'director') throw bad(`${kind === 'image' ? 'Image' : 'Video'} Studio is in Manual mode: no Director calls are made. Switch to AI Director mode first.`, 409);
  const model = getModel(str(body.model_id, 200));
  if (!model || model.status === 'listed') throw bad('Choose an integrated generation model');
  const bundle = projectId ? await loadProject(db, projectId) : null;
  const director = await getDirector(db, str(body.director_model, 200) || modes.directors[kind] || bundle?.project.director_model);
  const cfg = await effectiveConfig(db, projectId, director.model_id);
  const project = bundle?.project;
  const shot = body.shot_id && bundle ? bundle.shots.find((s) => s.id === body.shot_id) : null;
  const context = [
    `Target model: ${model.name} (${model.id}). Controls: ${JSON.stringify(controlsFor(model))}. Playbook: ${model.playbook}`,
    project ? `Project: ${JSON.stringify({ title: project.title, genre: project.genre, aspect: project.aspect, bible: project.bible, concept: project.concept })}` : 'No project open.',
    bundle?.characters.length ? `Characters: ${JSON.stringify(bundle.characters.map((c) => ({ name: c.name, description: c.description, ...c.traits })))}` : '',
    shot ? `Shot: ${JSON.stringify(shot.data)}` : '',
    project?.spicy ? `SPICY MODE (owner's instructions):\n${cfg.spicy}` : '',
    `OWNER REQUEST:\n${str(body.request, 8000) || '(none)'}`,
    body.draft ? `OWNER'S CURRENT DRAFT PROMPT:\n${str(body.draft, 8000)}` : '',
  ].filter(Boolean).join('\n\n');
  const strategy = strategyFor(director.caps) === 'json' && director.protocol !== 'anthropic' ? 'json' : 'text';
  const res = await directorCall(icreat(env), director, systemPrompt(cfg, ASSIST_CONTRACT), [{ role: 'user', content: context }], { strategy });
  const out = res.read();
  if (typeof out.prompt !== 'string' || !out.prompt.trim()) throw bad('The Director did not return a prompt', 502);
  return { prompt: out.prompt, notes: String(out.notes || ''), settings: out.settings || {}, director: director.model_id };
}

export { first };

// Small key/value settings (e.g. which regional profiles the owner has reviewed).
export async function getPref(db, scope, key) {
  const r = await first(db, 'SELECT value FROM prefs WHERE scope = ? AND key = ?', scope, key);
  try { return r?.value ? JSON.parse(r.value) : null; } catch { return r?.value || null; }
}
export async function setPref(db, scope, key, value) {
  if (value == null) { await run(db, 'DELETE FROM prefs WHERE scope = ? AND key = ?', scope, key); return; }
  await run(db, 'INSERT INTO prefs (scope, key, value) VALUES (?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value', scope, key, value);
}
