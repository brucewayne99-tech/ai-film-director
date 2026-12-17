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
import { analyzeScene, directPhotography, isLocked } from './photo.js';
import { impliedLook, regionalize } from './looks.js';
import { detectMode, planQuestions, applyAnswers, ownerBlock, rememberable, creativeSummary, publicAnalysis, parseReply } from './questions.js';
import { savePreference } from './feedback.js';

const CONTRACT = (experts) => `## Your job now
Turn the owner's request into a structured creative specification. Use the retrieved Studio knowledge where it fits, respect the owner's preferences, keep every requirement the owner stated, and use the owner's description or the identity references for faces. All people are adults (21+).
The owner may write in Arabic: understand it fully and write the specification in English. Keep the age the owner gave exactly (e.g. "بعمر ٢٣" = 23-year-old); never make a person look older than asked.
When the owner asks for a Saudi or Gulf woman (or a beautiful one) without describing her, the Studio supplies a Gulf-aesthetic look (state her origin as Saudi/Khaleeji Arab, never a generic or European face); keep it and make the whole image flattering and glamorous rather than plain.
Use a project character's appearance only when the request or the owner's choices name that character; an unnamed or new person is a new character and must not borrow anyone else's looks.
Choose the photographic approach for THIS scene (who holds the camera, lens, distance, light source that is physically possible at this place and time). Never default to a smartphone or selfie look unless the owner asked for it. Only name camera settings that change the picture. Describe skin by what this framing and light reveal, without repeating stock phrases, and never as airbrushed or flawless when realism is wanted.

## Expert checklist (apply each that is relevant)
${expertsPrompt(experts)}

## Output format
Reply with one JSON object: {"spec": ${SPEC_SCHEMA}, "explanation": "two or three plain sentences for the owner: the key choices and why"}`;

const REVISE = `## Your job now
The owner wants a targeted revision of an existing specification. Return ONLY the fields that must change, as a partial spec object with the same shape, and leave everything else out so it stays exactly as approved.

## Output format
Reply with one JSON object: {"patch": { ...only changed fields... }, "explanation": "one sentence: what changed"}`;

const MODE_NOTE = {
  guided: 'The owner answered the questions below; fill only what they left open.',
  complete: 'The owner gave a complete brief: write the specification now and fill gaps with the most plausible choices.',
  director: 'The owner delegated the creative choices to you: decide everything they did not specify and explain the most important choices in the explanation.',
};

async function characterNames(db, projectId) {
  if (!projectId) return [];
  const b = await loadProject(db, projectId).catch(() => null);
  return (b?.characters || []).map((c) => c.name).filter(Boolean);
}

// Free brief step: which questions to ask before writing (no model call). Manual Mode refuses it like compose.
export async function brief(env, db, body) {
  const kind = oneOf(body.kind, ['image', 'video'], 'image');
  const projectId = str(body.project_id, 40) || null;
  const request = str(body.request, 8000);
  if (!request) throw bad('Describe what you want first');
  const modes = await getModes(db, projectId);
  if (modes[kind] !== 'director') throw bad(`${kind === 'image' ? 'Image' : 'Video'} Studio is in Manual mode: prompts go to the model unchanged and no Director or compiler runs. Switch to AI Director mode first.`, 409);
  const characters = await characterNames(db, projectId);
  let answers = body.answers && typeof body.answers === 'object' ? { ...body.answers } : {};
  if (body.reply && Array.isArray(body.questions)) answers = { ...answers, ...parseReply(str(body.reply, 4000), body.questions) };
  const plan = planQuestions(request, { mode: body.mode, kind, answers, characters, max: Math.min(8, Number(body.max) || 5) });
  return { ...plan, answers };
}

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
  const mode = detectMode(request, body.mode);
  const answers = body.answers && typeof body.answers === 'object' ? body.answers : {};
  const characters = await characterNames(db, projectId);
  const pre = applyAnswers({ subjects: [] }, answers, { request, kind, characters });

  let spec, explanation = '', directorId = null, notes = [];
  const offline = Boolean(opts.offline || body.offline);
  if (offline) {
    spec = draftSpec(request, { kind, aspect: str(body.aspect, 12), direct: false });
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
      `MODE: ${MODE_NOTE[mode]}`,
      ownerBlock(pre.owner),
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
  // Owner choices are applied last-but-one and locked; the photography engine then fills only open fields.
  const applied = applyAnswers(spec, answers, { request, kind, characters });
  // Owner's standing direction: "a (beautiful) Saudi/Gulf woman" gets one of the Gulf-aesthetic looks unless the
  // owner chose or described the face. Shown in the summary as the Director's choice so it is easy to change.
  const il = impliedLook(request, request);
  const lookDecisions = [];
  if (il && !isLocked(applied.locks, 'subjects.0.identity.face') && !(applied.spec.subjects?.[0]?.name && characters.includes(applied.spec.subjects[0].name))) {
    if (!applied.spec.subjects.length) applied.spec.subjects.push(normalizeSpec({ subjects: [{ age: 'young adult woman, about 23' }] }, { kind }).spec.subjects[0]);
    const s0 = applied.spec.subjects[0];
    if (il.age && !isLocked(applied.locks, 'subjects.0.age') && (/\d/.test(il.age) || !/\d/.test(s0.age || ''))) s0.age = il.age;
    if (il.look) s0.identity = { ...s0.identity, face: il.text, eyes: '', brows: '', nose: '', lips: '', hair: s0.identity?.hair && isLocked(applied.locks, 'subjects.0.identity.hair') ? s0.identity.hair : '' };
    else if (!/beautiful/i.test(s0.identity?.face || '')) s0.identity = { ...s0.identity, face: `${il.prefix}${s0.identity?.face || ''}` };
    lookDecisions.push({ path: 'subjects.0.identity.face', label: 'Look', value: s0.identity.face, why: il.why, by: 'director' });
  } else if (il && applied.spec.subjects?.[0]?.identity?.face) {
    // The owner picked or described a look: keep it, and still say who she is (Saudi/Gulf, her age) to the model.
    applied.spec.subjects[0].identity.face = regionalize(applied.spec.subjects[0].identity.face, request);
  }
  const analysis = analyzeScene(request, applied.spec, { kind });
  const dp = directPhotography(applied.spec, analysis, { locks: applied.locks, seed: request });
  dp.decisions.unshift(...lookDecisions);
  spec = dp.spec;
  const summary = creativeSummary(spec, { decisions: dp.decisions, source: offline ? 'draft' : 'director' });
  const remembered = [];
  for (const r of rememberable(answers)) {
    remembered.push(await savePreference(db, { scope: projectId ? 'project' : 'global', project_id: projectId, category: 'style', text: r.text }).catch(() => null));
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
    mode, analysis: publicAnalysis(analysis), summary, owner: applied.owner, delegated: applied.delegated,
    photography: { category: dp.category, lighting: dp.lighting, decisions: dp.decisions },
    remembered: remembered.filter(Boolean).map((p) => p.id),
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
  const improve = Boolean(body.improve);
  const instruction = improve ? 'Improve the wording of the descriptive fields so they are clearer, more specific and more visual. Do not change any choice, subject, clothing, pose, camera, light or setting.' : str(body.instruction, 2000);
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
  let { spec, changed } = patchSpec(base, patch);
  // Owner-locked choices survive an "improve wording" pass untouched. A change the owner asked for in words
  // becomes their new choice and stays locked.
  const locks = Array.isArray(base.locks) ? base.locks : [];
  const kept = [];
  if (improve) {
    const at = (o, path) => path.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
    for (const l of locks) {
      if (!changed.some((c) => c === l || l.startsWith(`${c}.`) || c.startsWith(`${l}.`))) continue;
      if (JSON.stringify(at(spec, l)) === JSON.stringify(at(base, l))) continue;
      spec = JSON.parse(JSON.stringify(spec));
      const ks = l.split('.'); let x = spec; for (const k of ks.slice(0, -1)) { if (x[k] == null) x[k] = /^\d+$/.test(k) ? [] : {}; x = x[k]; } x[ks.at(-1)] = at(base, l);
      kept.push(l);
    }
  } else spec.locks = [...new Set([...locks, ...changed.filter((c) => !/^(assumptions|photography\.decisions)/.test(c))])];
  const n = normalizeSpec(spec, { kind });
  const out = { spec: n.spec, changed, kept, explanation, notes: n.notes, summary: creativeSummary(n.spec) };
  if (body.model_id) out.compiled = compileSpec(n.spec, getModel(str(body.model_id, 200)) || body.model_id);
  return out;
}
