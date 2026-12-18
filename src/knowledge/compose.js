// Director Intelligence pipeline, one request at a time:
// understand → detect domains → retrieve knowledge, references and preferences → Director (Grok by default)
// writes a structured spec → expert lint → compile for the chosen model → explain. Nothing is generated here.
// Manual Mode refuses this call, so a Manual prompt always goes to the model unchanged.
import { bad, oneOf, str } from '../lib/http.js';
import { run, all } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { icreat } from '../lib/icreat.js';
import { loadProject } from '../lib/store.js';
import { getModel } from '../catalog/models.js';
import { effectiveConfig, systemPrompt } from '../director/config.js';
import { strategyFor, directorCall } from '../director/adapter.js';
import { getDirector } from '../routes/directors.js';
import { getModes, getPref, setPref } from '../routes/studio.js';
import { recordUsage } from '../routes/projects.js';
import { retrieve, retrieveRefs, activePreferences, contextBlock } from './retrieve.js';
import { SPEC_SCHEMA, normalizeSpec, patchSpec, draftSpec } from './spec.js';
import { compileSpec } from './compiler.js';
import { selectExperts, expertsPrompt, lintSpec } from './experts.js';
import { analyzeScene, directPhotography, isLocked } from './photo.js';
import { impliedLook, regionalize } from './looks.js';
import { detectMode, planQuestions, applyAnswers, ownerBlock, rememberable, creativeSummary, publicAnalysis, parseReply } from './questions.js';
import { savePreference } from './feedback.js';
import { buildContract, regionOf, genderOf, describe } from './contract.js';
import { choosePerson, ownerDescribed, wantsSimilar, loadMemory, saveMemory } from './diversity.js';
import { ageFrom, BEAUTY_RE, HIJAB_RE } from './looks.js';
import { directVisual, repair as repairVisual } from './visual.js';
import { matchRules, markApplied, contextTags } from './corrections.js';
import { validate } from './validator.js';
import { styleKey } from './phrasebook.js';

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

async function director(env, db, projectId, kind, chosen, { force = false } = {}) {
  const modes = await getModes(db, projectId);
  if (modes[kind] !== 'director' && !force) throw bad(`${kind === 'image' ? 'Image' : 'Video'} Studio is in Manual mode: prompts go to the model unchanged and no Director or compiler runs. Switch to AI Director mode first.`, 409);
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
    const { d, cfg, bundle } = await director(env, db, projectId, kind, str(body.director_model, 200), { force: Boolean(opts.force) });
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
  // A person the owner did not describe gets a full visible description from the diversity library (five balanced
  // skin bands, eight features chosen separately, no repeat of a recent face in this project). Owner words, looks
  // picked in the look picker and approved project characters are never replaced. Gulf signature glam is no longer
  // an automatic default: it stays one tap away in the look picker.
  const il = impliedLook(request, request, { describeOnly: true });
  const lookDecisions = [];
  let chosen = null;
  const s0name = applied.spec.subjects?.[0]?.name;
  const isCharacter = Boolean(s0name && characters.includes(s0name));
  const region = regionOf(request);
  const gender = genderOf(request) || genderOf([applied.spec.subjects?.[0]?.age, applied.spec.subjects?.[0]?.identity?.face].join(' '));
  if (kind === 'image' && region && ['woman', 'man'].includes(gender) && !isLocked(applied.locks, 'subjects.0.identity.face') && !isCharacter) {
    if (!applied.spec.subjects.length) applied.spec.subjects.push(normalizeSpec({ subjects: [{ age: gender === 'woman' ? 'young adult woman, about 23' : 'adult man' }] }, { kind }).spec.subjects[0]);
    const s0 = applied.spec.subjects[0];
    if (il?.age && !isLocked(applied.locks, 'subjects.0.age') && (/\d/.test(il.age) || !/\d/.test(s0.age || ''))) s0.age = il.age;
    const owner = ownerDescribed(request, describe);
    for (const k of ['face', 'eyes', 'brows', 'nose', 'lips', 'skin', 'hair']) if (isLocked(applied.locks, `subjects.0.identity.${k}`)) owner[k === 'eyes' ? 'eyeColor' : k] = true;
    const mem = await loadMemory(db, getPref, projectId);
    const similar = wantsSimilar(request, body);
    chosen = choosePerson({ gender, age: ageFrom(request) || Number(String(s0.age || '').match(/\d{2}/)?.[0]) || null, owner, recent: mem.recent, bandCounts: mem.bandCounts, similar, covered: HIJAB_RE.test(request), rng: opts.rng });
    s0.identity = { ...s0.identity };
    for (const [k, v] of Object.entries(chosen.fields)) if (!isLocked(applied.locks, `subjects.0.identity.${k}`)) s0.identity[k] = v;
    if (gender === 'woman' && BEAUTY_RE.test(request) && !/beautiful/i.test(s0.identity.face || '')) s0.identity.face = `strikingly beautiful, ${s0.identity.face || ''}`.replace(/,\s*$/, '');
    if (chosen.makeup && !/makeup|make-up|lipstick|eyeliner|مكياج|ميكب/i.test(request) && !isLocked(applied.locks, 'subjects.0.styling.makeup')) s0.styling = { ...s0.styling, makeup: chosen.makeup };
    await saveMemory(db, setPref, projectId, mem, chosen.features);
    lookDecisions.push({ path: 'subjects.0.identity.face', label: 'Look', value: chosen.text, by: 'director',
      why: chosen.reused ? 'You asked for similar-looking people: the Director kept the same natural features as the last person and changed only the styling.'
        : `You didn't describe ${gender === 'woman' ? 'her' : 'him'}, so the Director chose a look${chosen.seed ? ` (starting idea: ${chosen.seed})` : ''}, varied from the recent people in this project. Change it any time with Change look.` });
  } else if (il && !isLocked(applied.locks, 'subjects.0.identity.face') && !isCharacter && il.prefix && applied.spec.subjects?.[0]) {
    const s0 = applied.spec.subjects[0];
    if (il.age && !isLocked(applied.locks, 'subjects.0.age') && (/\d/.test(il.age) || !/\d/.test(s0.age || ''))) s0.age = il.age;
    if (!/beautiful/i.test(s0.identity?.face || '')) s0.identity = { ...s0.identity, face: `${il.prefix}${s0.identity?.face || ''}` };
    lookDecisions.push({ path: 'subjects.0.identity.face', label: 'Look', value: s0.identity.face, why: il.why, by: 'director' });
  }
  if (region && applied.spec.subjects?.[0]?.identity?.face && (isLocked(applied.locks, 'subjects.0.identity.face') || isCharacter)) {
    // The owner picked or described a look: keep it, and still say who she is (origin, age) to the model.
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
  const compileOpts = { seconds: Number(body.seconds) || undefined, aspect: str(body.aspect, 12), resolution: str(body.resolution, 20) || undefined };
  // Visual Director (images): contract of must-haves → matching scoped corrections → identity-anchored prompt →
  // pre-generation validation with automatic fixes. Free; no model call. body.visual === false keeps the old path.
  let compiled, visual = null;
  if (kind === 'image' && body.visual !== false) {
    const v = await visualFor(db, { request, spec, model, projectId, compileOpts });
    spec = v.spec; compiled = v.compiled; visual = v.visual;
  } else compiled = compileSpec(spec, model, compileOpts);
  const id = uid('spec_');
  await run(db, `INSERT INTO creative_specs (id, project_id, kind, request, spec, model_id, compiled, retrieval, experts, director_model, parent_id, created_at, visual)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`, id, projectId, kind, request, JSON.stringify(spec), model.id, JSON.stringify(compiled),
  JSON.stringify({ domains: retrieval.domains, entries: retrieval.entries.map((e) => e.id), refs: refs.map((r) => r.id), preferences: preferences.map((p) => p.id) }),
  JSON.stringify(experts), directorId, now(), visual ? JSON.stringify(storedVisual(visual)) : null);
  return {
    id, spec, compiled, explanation, notes, lint, experts, director: directorId, visual,
    mode, analysis: publicAnalysis(analysis), summary, owner: applied.owner, delegated: applied.delegated,
    photography: { category: dp.category, lighting: dp.lighting, decisions: dp.decisions },
    remembered: remembered.filter(Boolean).map((p) => p.id),
    retrieval: { domains: retrieval.domains, entries: retrieval.entries.map(({ id: eid, domain, title, kind: k, source_title, source_url, score }) => ({ id: eid, domain, title, kind: k, source_title, source_url, score })), refs, preferences },
  };
}

// Regional profiles the owner approved (Visual Director tab). Without a database nothing is approved.
export async function approvedProfiles(db) {
  if (!db) return [];
  const rows = await all(db, "SELECT key FROM prefs WHERE scope = 'profiles'").catch(() => []);
  return (rows || []).map((r) => r.key);
}

// Visual Director step shared by compose, recompile, revise and the benchmark.
export async function visualFor(db, { request, spec, model, projectId = null, compileOpts = {}, variants = {}, qwenOptions = null }) {
  const pre = buildContract(request, spec, { noProfileFill: true });
  const ownerAttrs = pre.items.filter((i) => i.source === 'owner').map((i) => i.attribute);
  const { rules, skipped } = db ? await matchRules(db, { gender: pre.gender, region: pre.region, age_band: pre.age ? (pre.age < 30 ? 'young' : pre.age < 45 ? 'adult' : 'mature') : '', model_id: model.id, context: contextTags(spec), project_id: projectId, ownerAttrs }) : { rules: [], skipped: [] };
  const v = directVisual(request, spec, model, { rules, variants, qwenOptions, seed: request, compileOpts, approvedProfiles: await approvedProfiles(db) });
  if (db && rules.length) await markApplied(db, rules.map((r) => r.id)).catch(() => {});
  return {
    spec: v.spec, compiled: v.compiled,
    visual: {
      contract: v.contract, validation: v.validation, variants,
      rules_applied: rules.map((r) => ({ id: r.id, attribute: r.attribute, label: r.attribute_label, value: r.value, avoid: r.avoid, category: r.category_label, model: r.model_id, why: r.why })),
      rules_skipped: skipped.map((r) => ({ id: r.id, attribute: r.attribute, why: r.why })),
      phrasebook: v.compiled.phrasebook, anchor_items: v.compiled.anchor?.items || [],
    },
  };
}
export const storedVisual = (v) => ({ contract: v.contract, status: v.validation.status, critical: v.validation.critical, rules: v.rules_applied.map((r) => r.id), anchor_items: v.anchor_items, variants: v.variants || {} });

// Recompile a stored or edited spec for another model (no Director call). With the owner's request, the Visual
// Director contract and validation run too.
export async function recompile(spec, modelId, opts = {}, { db = null, request = '', projectId = null } = {}) {
  const model = getModel(modelId);
  if (!model || model.status === 'listed') throw bad('Choose an integrated generation model');
  const n = normalizeSpec(spec, { kind: spec.kind || (model.tasks.some((t) => t.includes('video')) ? 'video' : 'image') });
  n.spec.locks = spec.locks || n.spec.locks;
  if (request && n.spec.kind !== 'video') {
    const v = await visualFor(db, { request, spec: n.spec, model, projectId, compileOpts: opts });
    return { spec: v.spec, notes: n.notes, compiled: v.compiled, visual: v.visual };
  }
  return { spec: n.spec, notes: n.notes, compiled: compileSpec(n.spec, model, opts) };
}

// Validate a prompt the owner edited by hand, against the same contract (and corrections) as the Director's prompt.
export async function validateEdited(db, body) {
  const model = getModel(str(body.model_id, 200));
  if (!model) throw bad('Choose a model');
  const request = str(body.request, 8000);
  const spec = body.spec && typeof body.spec === 'object' ? body.spec : {};
  const pre = buildContract(request, spec, { noProfileFill: true });
  const ownerAttrs = pre.items.filter((i) => i.source === 'owner').map((i) => i.attribute);
  const { rules } = await matchRules(db, { gender: pre.gender, region: pre.region, age_band: pre.age ? (pre.age < 30 ? 'young' : pre.age < 45 ? 'adult' : 'mature') : '', model_id: model.id, context: contextTags(spec), project_id: str(body.project_id, 40) || null, ownerAttrs });
  const contract = body.contract && typeof body.contract === 'object' ? body.contract : buildContract(request, spec, { rules, seed: request, approvedProfiles: await approvedProfiles(db) });
  const compiled = { prompt: str(body.prompt, 12000), negative: str(body.negative, 2000), model_id: model.id, playbook: model.playbookKey, subject_texts: [] };
  const allowTerms = (Array.isArray(body.allow_terms) ? body.allow_terms : []).map((t) => str(t, 60)).filter(Boolean).slice(0, 20);
  return { validation: { ...validate({ contract, compiled, spec, rules, request, allowTerms }), allow_terms: allowTerms }, contract, model_style: styleKey(model) };
}

// Targeted repair after a Critical failure (from the checker or the owner's reject reasons).
export async function repairRoute(db, body) {
  const model = getModel(str(body.model_id, 200));
  if (!model) throw bad('Choose a model');
  const spec = body.spec && typeof body.spec === 'object' ? body.spec : null;
  if (!spec) throw bad('No specification to repair');
  const failed = (Array.isArray(body.failed) ? body.failed : []).map((a) => str(a, 20)).filter(Boolean);
  if (!failed.length) throw bad('Say which must-have failed');
  const request = str(body.request, 8000);
  const pre = buildContract(request, spec, { noProfileFill: true });
  const { rules } = await matchRules(db, { gender: pre.gender, region: pre.region, age_band: pre.age ? (pre.age < 30 ? 'young' : pre.age < 45 ? 'adult' : 'mature') : '', model_id: model.id, context: contextTags(spec), project_id: str(body.project_id, 40) || null, ownerAttrs: pre.items.filter((i) => i.source === 'owner').map((i) => i.attribute) });
  const r = repairVisual(request, spec, model, { failed, variants: body.variants || {}, rules, approvedProfiles: await approvedProfiles(db), allowTerms: (Array.isArray(body.allow_terms) ? body.allow_terms : []).map((t) => str(t, 60)).filter(Boolean).slice(0, 20) });
  return { compiled: r.compiled, spec: r.spec, contract: r.contract, validation: r.validation, variants: r.variants, exhausted: r.exhausted, diff: r.diff,
    note: r.exhausted.length ? `${r.exhausted.join(', ')} already use the strongest wording for this model. If it still fails, try another model for this kind of subject.` : 'Only the failed must-haves were reworded; the rest of the prompt is unchanged.' };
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
  const rmodel = body.model_id ? getModel(str(body.model_id, 200)) : null;
  if (rmodel && body.request && kind === 'image' && body.visual !== false) {
    const v = await visualFor(db, { request: str(body.request, 8000), spec: n.spec, model: rmodel, projectId });
    out.spec = v.spec; out.compiled = v.compiled; out.visual = v.visual;
  } else if (body.model_id) out.compiled = compileSpec(n.spec, rmodel || body.model_id);
  return out;
}
