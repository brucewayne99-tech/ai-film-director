// Director Intelligence pipeline, one request at a time:
// understand → detect domains → retrieve knowledge, references and preferences → Director (Grok by default)
// writes a structured spec → expert lint → compile for the chosen model → explain. Nothing is generated here.
// Manual Mode refuses this call, so a Manual prompt always goes to the model unchanged.
import { bad, oneOf, str } from '../lib/http.js';
import { run } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { icreat } from '../lib/icreat.js';
import { loadProject } from '../lib/store.js';
import { getModel } from '../catalog/models.js';
import { effectiveConfig, systemPrompt } from '../director/config.js';
import { strategyFor, directorCall } from '../director/adapter.js';
import { getDirector } from '../routes/directors.js';
import { getModes } from '../routes/studio.js';
import { recordUsage } from '../routes/projects.js';
import { retrieve, retrieveRefs, activePreferences, contextBlock } from './retrieve.js';
import { SPEC_SCHEMA, normalizeSpec, patchSpec, draftSpec } from './spec.js';
import { compileSpec } from './compiler.js';
import { selectExperts, expertsPrompt, lintSpec } from './experts.js';

const CONTRACT = (experts) => `## Your job now
Turn the owner's request into a structured creative specification. Use the retrieved Studio knowledge where it fits, respect the owner's preferences, keep every requirement the owner stated, and do not invent facial features from nationality or ethnicity: use the owner's description or the identity references. All people are adults (21+).

## Expert checklist (apply each that is relevant)
${expertsPrompt(experts)}

## Output format
Reply with one JSON object: {"spec": ${SPEC_SCHEMA}, "explanation": "two or three plain sentences for the owner: the key choices and why"}`;

const REVISE = `## Your job now
The owner wants a targeted revision of an existing specification. Return ONLY the fields that must change, as a partial spec object with the same shape, and leave everything else out so it stays exactly as approved.

## Output format
Reply with one JSON object: {"patch": { ...only changed fields... }, "explanation": "one sentence: what changed"}`;

async function director(env, db, projectId, kind, chosen) {
  const modes = await getModes(db, projectId);
  if (modes[kind] !== 'director') throw bad(`${kind === 'image' ? 'Image' : 'Video'} Studio is in Manual mode: prompts go to the model unchanged and no Director or compiler runs. Switch to AI Director mode first.`, 409);
  const bundle = projectId ? await loadProject(db, projectId) : null;
  const d = await getDirector(db, chosen || modes.directors[kind] || bundle?.project.director_model);
  const cfg = await effectiveConfig(db, projectId, d.model_id);
  return { d, cfg, bundle };
}

// Full compose. `opts.offline` skips the Director (used by tests and when the owner asks for a quick draft).
export async function compose(env, db, body, opts = {}) {
  const kind = oneOf(body.kind, ['image', 'video'], 'image');
  const projectId = str(body.project_id, 40) || null;
  const request = str(body.request, 8000);
  if (!request) throw bad('Describe what you want first');
  const model = getModel(str(body.model_id, 200));
  if (!model || model.status === 'listed') throw bad('Choose an integrated generation model');

  const retrieval = await retrieve(db, request, { kind, limit: 12 });
  const refs = await retrieveRefs(db, request, { projectId });
  const preferences = await activePreferences(db, projectId);
  const experts = selectExperts(retrieval.domains, kind);
  const userRefs = (Array.isArray(body.references) ? body.references : []).slice(0, 16);

  let spec, explanation = '', directorId = null, notes = [];
  if (opts.offline || body.offline) {
    spec = draftSpec(request, { kind, aspect: str(body.aspect, 12) });
    spec.references = normalizeSpec({ references: userRefs }, { kind }).spec.references;
    explanation = 'Draft built without the Director from your words and Studio defaults.';
  } else {
    const { d, cfg, bundle } = await director(env, db, projectId, kind, str(body.director_model, 200));
    directorId = d.model_id;
    const project = bundle?.project;
    const context = [
      `Kind: ${kind}. Target model: ${model.name}. ${kind === 'video' ? `Requested length: ${Number(body.seconds) || 'not set'} s.` : ''}`,
      project ? `Project: ${JSON.stringify({ title: project.title, genre: project.genre, aspect: project.aspect, bible: project.bible })}` : '',
      bundle?.characters?.length ? `Project characters (owner-defined): ${JSON.stringify(bundle.characters.map((c) => ({ name: c.name, description: c.description, ...c.traits })))}` : '',
      userRefs.length ? `Reference images attached by the owner (keep their roles): ${JSON.stringify(userRefs)}` : '',
      body.aspect ? `Aspect requested: ${str(body.aspect, 12)}` : '',
      project?.spicy ? `SPICY MODE (owner's instructions):\n${cfg.spicy}` : '',
      contextBlock({ entries: retrieval.entries, refs, preferences }),
      `OWNER REQUEST:\n${request}`,
    ].filter(Boolean).join('\n\n');
    const strategy = strategyFor(d.caps) === 'json' && d.protocol !== 'anthropic' ? 'json' : 'text';
    const res = await directorCall(icreat(env), d, systemPrompt(cfg, CONTRACT(experts)), [{ role: 'user', content: context }], { strategy });
    await recordUsage(db, projectId, d, 'compose', res.usage).catch(() => {});
    const out = res.read();
    if (!out || typeof out !== 'object' || !out.spec) throw bad('The Director did not return a specification', 502);
    const n = normalizeSpec(out.spec, { kind, request });
    spec = n.spec; notes = n.notes;
    // Owner-attached references always survive, whatever the Director returned.
    for (const r of normalizeSpec({ references: userRefs }, { kind }).spec.references) if (!spec.references.some((x) => x.url === r.url)) spec.references.push(r);
    explanation = String(out.explanation || '').slice(0, 800);
  }
  const lint = lintSpec(spec, experts, { sequence: Boolean(body.sequence) });
  const compiled = compileSpec(spec, model, { seconds: Number(body.seconds) || undefined, aspect: str(body.aspect, 12), resolution: str(body.resolution, 20) || undefined });
  const id = uid('spec_');
  await run(db, `INSERT INTO creative_specs (id, project_id, kind, request, spec, model_id, compiled, retrieval, experts, director_model, parent_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`, id, projectId, kind, request, JSON.stringify(spec), model.id, JSON.stringify(compiled),
  JSON.stringify({ domains: retrieval.domains, entries: retrieval.entries.map((e) => e.id), refs: refs.map((r) => r.id), preferences: preferences.map((p) => p.id) }),
  JSON.stringify(experts), directorId, now());
  return {
    id, spec, compiled, explanation, notes, lint, experts, director: directorId,
    retrieval: { domains: retrieval.domains, entries: retrieval.entries.map(({ id: eid, domain, title, kind: k, source_title, source_url, score }) => ({ id: eid, domain, title, kind: k, source_title, source_url, score })), refs, preferences },
  };
}

// Recompile a stored or edited spec for another model (no Director call).
export function recompile(spec, modelId, opts = {}) {
  const model = getModel(modelId);
  if (!model || model.status === 'listed') throw bad('Choose an integrated generation model');
  const n = normalizeSpec(spec, { kind: spec.kind || (model.tasks.some((t) => t.includes('video')) ? 'video' : 'image') });
  return { spec: n.spec, notes: n.notes, compiled: compileSpec(n.spec, model, opts) };
}

// Targeted revision: the Director returns only changed fields; everything else stays exactly as it was.
export async function revise(env, db, body, opts = {}) {
  const kind = oneOf(body.kind, ['image', 'video'], 'image');
  const projectId = str(body.project_id, 40) || null;
  const base = body.spec && typeof body.spec === 'object' ? body.spec : null;
  if (!base) throw bad('No specification to revise');
  const instruction = str(body.instruction, 2000);
  let patch = body.patch && typeof body.patch === 'object' ? body.patch : null;
  let explanation = '';
  if (!patch) {
    if (!instruction) throw bad('Say what to change');
    if (opts.patcher) patch = opts.patcher(base, instruction);
    else {
      const { d, cfg } = await director(env, db, projectId, kind, str(body.director_model, 200));
      const res = await directorCall(icreat(env), d, systemPrompt(cfg, REVISE), [{ role: 'user', content: `CURRENT SPEC:\n${JSON.stringify(base)}\n\nCHANGE REQUEST:\n${instruction}` }], { strategy: strategyFor(d.caps) === 'json' && d.protocol !== 'anthropic' ? 'json' : 'text' });
      await recordUsage(db, projectId, d, 'revise', res.usage).catch(() => {});
      const out = res.read();
      patch = out?.patch && typeof out.patch === 'object' ? out.patch : null;
      explanation = String(out?.explanation || '');
      if (!patch) throw bad('The Director did not return a change', 502);
    }
  }
  const { spec, changed } = patchSpec(base, patch);
  const n = normalizeSpec(spec, { kind });
  const out = { spec: n.spec, changed, explanation, notes: n.notes };
  if (body.model_id) out.compiled = compileSpec(n.spec, getModel(str(body.model_id, 200)) || body.model_id);
  return out;
}
