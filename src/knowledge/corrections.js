// Context-aware correction memory. A correction the owner makes once becomes a SCOPED rule:
//   subject category (gender, region, age band) + visual attribute + model (+ optional context tags, project).
// It is applied only where all of that matches, never to unrelated subjects, and the owner's explicit words for the
// same attribute always win. Each rule keeps its own score: if the attribute still fails twice after the rule was
// applied, the rule is flagged for rewording instead of asking the owner again. A rule starts on one model and can
// be widened to all models only after it worked on at least two.
import { all, first, run, parse } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { bad, str, oneOf } from '../lib/http.js';
import { attrLabel } from './contract.js';

export const RULE_ATTRS = ['skin', 'hair', 'texture', 'eyes', 'body', 'age', 'origin', 'gender'];
const tags = (v) => (Array.isArray(v) ? v : []).map((t) => str(t, 40).toLowerCase()).filter(Boolean).slice(0, 6);

// Context tags of a spec: time of day, light, indoor/outdoor. Rules with tags only apply when all of them match.
export function contextTags(spec = {}) {
  const t = [spec.environment?.time_of_day, spec.lighting?.setup, spec.photography?.light_key].filter(Boolean).join(' ').toLowerCase();
  const loc = String(spec.environment?.location || '').toLowerCase();
  const out = new Set();
  if (/night|neon|club|after dark|midnight/.test(t)) out.add('night');
  if (/golden|sunset|sunrise/.test(t)) out.add('golden-hour');
  if (/blue hour|dusk|twilight/.test(t)) out.add('dusk');
  if (/day|noon|morning|afternoon|daylight|sun\b/.test(t) && !out.size) out.add('day');
  if (/warm|tungsten|candle|lamp|practical/.test(t)) out.add('warm-light');
  if (/street|beach|desert|park|garden|outdoor|rooftop|road|market|souq|corniche|mountain/.test(loc)) out.add('outdoor');
  else if (loc) out.add('indoor');
  return [...out];
}

const label = (r) => `${r.gender || 'person'}${r.region && r.region !== '*' ? `, ${r.region === 'gulf' ? 'Saudi/Gulf' : r.region === 'levant' ? 'Levantine' : r.region}` : ''}${r.age_band && r.age_band !== '*' ? `, ${r.age_band}` : ''}`;
const out = (r) => r && ({ ...r, context: parse(r.context, []), avoid: parse(r.avoid, []), ok_models: parse(r.ok_models, []), category_label: label(r), attribute_label: attrLabel(r.attribute) });

export async function listRules(db, { project = null, status = null } = {}) {
  const rows = await all(db, `SELECT * FROM correction_rules ${status ? 'WHERE status = ?' : ''} ORDER BY updated_at DESC LIMIT 300`, ...(status ? [status] : []));
  return rows.map(out).filter((r) => !project || !r.project_id || r.project_id === project);
}

// Rules that apply to this subject on this model in this context. `ownerAttrs`: attributes the owner stated in the
// request; rules for those are skipped (owner words win), and reported as skipped.
export async function matchRules(db, { gender, region, age_band: band, model_id: modelId, context = [], project_id: projectId = null, ownerAttrs = [] }) {
  if (!gender) return { rules: [], skipped: [] };
  const rows = (await all(db, "SELECT * FROM correction_rules WHERE status = 'active' AND gender = ? AND (region = ? OR region = '*')", gender, region || '*')).map(out);
  const rules = [], skipped = [];
  for (const r of rows) {
    if (r.age_band && r.age_band !== '*' && r.age_band !== band) continue;
    if (r.model_id !== '*' && r.model_id !== modelId) continue;
    if (r.project_id && r.project_id !== projectId) continue;
    if (r.context.length && !r.context.every((t) => context.includes(t))) continue;
    if (ownerAttrs.includes(r.attribute)) { skipped.push({ ...r, why: 'You described this yourself in the request, so your words were used instead.' }); continue; }
    rules.push({ ...r, why: `Your earlier correction for ${r.category_label}${r.model_id === '*' ? ' (all models)' : ' on this model'}${r.context.length ? ` in ${r.context.join(', ')} scenes` : ''}.` });
  }
  // The most specific rule per attribute wins (model-specific over all-models, context over none, project over global).
  const score = (r) => (r.model_id !== '*' ? 4 : 0) + (r.context.length ? 2 : 0) + (r.project_id ? 1 : 0);
  const best = new Map();
  for (const r of rules.sort((a, b) => score(b) - score(a))) if (!best.has(r.attribute)) best.set(r.attribute, r);
  return { rules: [...best.values()], skipped };
}

// Creates a rule from a correction on a stored spec. scope: 'project' | 'global'. Context is opt-in.
export async function saveRule(db, body) {
  const attribute = oneOf(body.attribute, RULE_ATTRS, null);
  if (!attribute) throw bad(`Choose what was wrong: ${RULE_ATTRS.join(', ')}`);
  const value = str(body.value, 300);
  const avoid = tags(body.avoid).length ? tags(body.avoid) : (Array.isArray(body.avoid) ? [] : str(body.avoid, 200).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 6));
  if (!value && !avoid.length) throw bad('Say what it should be (or which words to avoid)');
  let gender = str(body.gender, 20), region = str(body.region, 20), band = str(body.age_band, 20), modelId = str(body.model_id, 200), context = tags(body.context), projectId = null, specId = null;
  if (body.spec_id) {
    const row = await first(db, 'SELECT * FROM creative_specs WHERE id = ?', str(body.spec_id, 40));
    if (!row) throw bad('Specification not found', 404);
    const visual = parse(row.visual, {});
    const c = visual.contract || {};
    gender ||= c.gender || ''; region ||= c.region || '*'; band ||= c.age ? (c.age < 30 ? 'young' : c.age < 45 ? 'adult' : 'mature') : '*';
    modelId ||= row.model_id;
    if (body.use_context) context = context.length ? context : contextTags(parse(row.spec, {}));
    projectId = body.scope === 'project' ? row.project_id : null;
    specId = row.id;
  } else if (body.scope === 'project') projectId = str(body.project_id, 40) || null;
  if (!gender) throw bad('Which kind of subject is this for (woman or man)?');
  if (!modelId) throw bad('Which model is this correction for?');
  const id = uid('rule_');
  const t = now();
  await run(db, `INSERT INTO correction_rules (id, gender, region, age_band, attribute, model_id, context, project_id, value, avoid, note, status,
    applied, failed_after, ok_models, source_feedback_id, spec_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, 0, '[]', ?, ?, ?, ?)`,
  id, gender, region || '*', band || '*', attribute, modelId, JSON.stringify(context), projectId, value, JSON.stringify(avoid), str(body.note, 300) || null,
  str(body.feedback_id, 40) || null, specId, t, t);
  return out(await first(db, 'SELECT * FROM correction_rules WHERE id = ?', id));
}

export async function updateRule(db, id, body) {
  const r = out(await first(db, 'SELECT * FROM correction_rules WHERE id = ?', id));
  if (!r) throw bad('Rule not found', 404);
  const status = body.status ? oneOf(body.status, ['active', 'paused', 'needs_rewording'], r.status) : r.status;
  const value = body.value !== undefined ? str(body.value, 300) : r.value;
  // Rewording a flagged rule gives it a fresh start.
  const reset = body.value !== undefined && body.value !== r.value;
  await run(db, 'UPDATE correction_rules SET status = ?, value = ?, failed_after = ?, updated_at = ? WHERE id = ?', reset ? 'active' : status, value, reset ? 0 : r.failed_after, now(), id);
  return out(await first(db, 'SELECT * FROM correction_rules WHERE id = ?', id));
}

// Widen a rule to all models only once it has worked on two or more different models.
export async function promoteRule(db, id) {
  const r = out(await first(db, 'SELECT * FROM correction_rules WHERE id = ?', id));
  if (!r) throw bad('Rule not found', 404);
  if (r.model_id === '*') return r;
  if (new Set(r.ok_models).size < 2) throw bad(`This correction has worked on ${r.ok_models.length} model(s) so far. It can be used for all models after it works on at least two.`, 409);
  await run(db, "UPDATE correction_rules SET model_id = '*', updated_at = ? WHERE id = ?", now(), id);
  return out(await first(db, 'SELECT * FROM correction_rules WHERE id = ?', id));
}
export async function deleteRule(db, id) { await run(db, 'DELETE FROM correction_rules WHERE id = ?', id); return { ok: true }; }

export async function markApplied(db, ruleIds = []) {
  for (const id of ruleIds) await run(db, 'UPDATE correction_rules SET applied = applied + 1 WHERE id = ?', id);
}

// Outcome of a result that used some rules: failed attributes count against their rule; an accepted result counts
// as "worked on this model".
export async function recordRuleOutcome(db, { ruleIds = [], failedAttrs = [], accepted = false, modelId }) {
  for (const id of ruleIds) {
    const r = out(await first(db, 'SELECT * FROM correction_rules WHERE id = ?', id));
    if (!r) continue;
    if (failedAttrs.includes(r.attribute)) {
      const n = r.failed_after + 1;
      await run(db, 'UPDATE correction_rules SET failed_after = ?, status = ?, updated_at = ? WHERE id = ?', n, n >= 2 ? 'needs_rewording' : r.status, now(), id);
    } else if (accepted && modelId && !r.ok_models.includes(modelId)) {
      await run(db, 'UPDATE correction_rules SET ok_models = ?, updated_at = ? WHERE id = ?', JSON.stringify([...r.ok_models, modelId]), now(), id);
    }
  }
}

// Phrasebook results. simulated results are stored apart and never shown as real accuracy.
export async function recordPhrase(db, { modelId, items = [], failedAttrs = [], simulated = false }) {
  for (const it of items) {
    const miss = failedAttrs.includes(it.attribute) ? 1 : 0;
    await run(db, `INSERT INTO phrase_stats (model_id, attribute, variant, simulated, hits, misses, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (model_id, attribute, variant, simulated) DO UPDATE SET hits = hits + excluded.hits, misses = misses + excluded.misses, updated_at = excluded.updated_at`,
    modelId, it.attribute, it.variant || 0, simulated ? 1 : 0, 1 - miss, miss, now());
  }
}
export const phraseStats = (db) => all(db, 'SELECT * FROM phrase_stats ORDER BY simulated, model_id, attribute, variant');
