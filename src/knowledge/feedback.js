// Feedback and preference memory. Each decision on a result is stored with what produced it (request, spec,
// compiled prompt, model). Preferences are separate, owner-reviewable text rules, scoped globally or to one project,
// that the retrieval step passes to the Director. This changes what the Studio sends to the models; it does not
// retrain any model.
import { all, first, run, parse } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { bad, str, oneOf } from '../lib/http.js';
import { recordRuleOutcome, recordPhrase, saveRule } from './corrections.js';

// Reason codes the owner can tap, each with the preference it suggests when it repeats.
export const REASONS = {
  wrong_identity: { label: 'Face/identity drifted', pref: 'Keep identity strictly from the approved identity reference; repeat face, eyes, skin and hair details in every prompt.', category: 'identity' },
  plastic_skin: { label: 'Skin looks plastic', pref: 'Natural skin texture with visible pores and slight unevenness; never airbrushed or flawless.', category: 'realism' },
  bad_hands: { label: 'Hands or anatomy wrong', pref: 'Prefer poses where hands hold objects or are partly hidden; always ask for natural five-finger hands.', category: 'realism' },
  wrong_outfit: { label: 'Outfit wrong', pref: 'Describe each garment with color, fabric and cut, and keep outfits identical within a scene.', category: 'wardrobe' },
  wrong_location: { label: 'Location wrong', pref: 'Describe location layout and local details explicitly; reuse the approved location reference.', category: 'location' },
  too_cgi: { label: 'Looks like CGI', pref: 'Write prompts as a real photograph or film still with real light sources; avoid render/3D/8k wording.', category: 'style' },
  wrong_lighting: { label: 'Lighting wrong', pref: 'State the motivated light source, direction and color temperature.', category: 'lighting' },
  stereotyped: { label: 'Looks stereotyped/generic', pref: 'Avoid template faces and cultural clichés; use the owner-defined specific features and everyday local details.', category: 'culture' },
  wrong_framing: { label: 'Framing/camera wrong', pref: 'Always state shot size, angle and lens explicitly.', category: 'camera' },
  bad_motion: { label: 'Motion unnatural', pref: 'One main action and at most one slow camera move per clip.', category: 'motion' },
  flicker: { label: 'Flicker/morphing', pref: 'Shorter clips with a first frame and a simple action; add flicker and morphing to negatives where supported.', category: 'motion' },
  ignored_instructions: { label: 'Ignored my instructions', pref: 'Put the owner\'s exact requirements first in the prompt and keep them unchanged.', category: 'prompt' },
  great: { label: 'Exactly right', pref: null, category: null },
  // Critical (Visual Director): identity-level mismatches. They count as major failures, feed the per-model
  // phrasebook, and can become scoped correction rules.
  wrong_origin_look: { label: 'Wrong origin look', pref: null, category: 'identity', severity: 'critical', attribute: 'origin' },
  wrong_age: { label: 'Wrong age', pref: null, category: 'identity', severity: 'critical', attribute: 'age' },
  wrong_body: { label: 'Wrong body type', pref: null, category: 'identity', severity: 'critical', attribute: 'body' },
  wrong_gender: { label: 'Wrong gender', pref: null, category: 'identity', severity: 'critical', attribute: 'gender' },
  wrong_skin: { label: 'Wrong skin tone', pref: null, category: 'identity', severity: 'critical', attribute: 'skin' },
  wrong_hair: { label: 'Wrong hair colour', pref: null, category: 'identity', severity: 'critical', attribute: 'hair' },
  wrong_eyes: { label: 'Wrong eye colour', pref: null, category: 'identity', severity: 'critical', attribute: 'eyes' },
  ignored_explicit: { label: 'Ignored something I said', pref: null, category: 'identity', severity: 'critical', attribute: 'explicit' },
};
export const criticalAttrs = (reasons = []) => [...new Set(reasons.map((r) => REASONS[r]?.severity === 'critical' && REASONS[r].attribute).filter(Boolean))];

export async function recordFeedback(db, body) {
  const decision = oneOf(body.decision, ['accepted', 'rejected', 'revised', 'final'], null);
  if (!decision) throw bad('Choose accept, reject or revise');
  const spec = body.spec_id ? await first(db, 'SELECT * FROM creative_specs WHERE id = ?', str(body.spec_id, 40)) : null;
  const reasons = (Array.isArray(body.reasons) ? body.reasons : []).filter((r) => REASONS[r]).slice(0, 8);
  const id = uid('fb_');
  const compiled = parse(spec?.compiled, null);
  await run(db, `INSERT INTO feedback (id, project_id, spec_id, job_id, asset_id, request, compiled_prompt, model_id, decision, reasons, note, critic,
    final_asset_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  id, str(body.project_id, 40) || spec?.project_id || null, spec?.id || null, str(body.job_id, 40) || null, str(body.asset_id, 40) || null,
  str(body.request, 4000) || spec?.request || null, str(body.compiled_prompt, 8000) || compiled?.prompt || null, str(body.model_id, 200) || spec?.model_id || null,
  decision, JSON.stringify(reasons), str(body.note, 1000) || null, body.critic ? JSON.stringify(body.critic).slice(0, 8000) : null,
  decision === 'final' ? str(body.asset_id, 40) || null : null, now());
  // Visual Director: rules and phrasebook learn from this result (real results only; simulated ones never land here).
  const visual = parse(spec?.visual, null);
  const failedAttrs = [...new Set([...criticalAttrs(reasons), ...(Array.isArray(body.critical_attributes) ? body.critical_attributes.map((a) => str(a, 20)) : [])])];
  const modelId = str(body.model_id, 200) || spec?.model_id || null;
  if (visual) {
    await recordRuleOutcome(db, { ruleIds: visual.rules || [], failedAttrs, accepted: decision === 'accepted' || decision === 'final', modelId });
    if (decision !== 'revised') await recordPhrase(db, { modelId, items: visual.anchor_items || [], failedAttrs, simulated: false });
  }
  let rule = null;
  if (body.correction && spec) rule = await saveRule(db, { ...body.correction, spec_id: spec.id, feedback_id: id });
  let preference = null;
  if (body.preference?.text) preference = await savePreference(db, { ...body.preference, source_feedback_id: id, project_id: body.preference.scope === 'project' ? (str(body.project_id, 40) || spec?.project_id) : null });
  return { id, preference, rule, failed_critical: failedAttrs, suggestions: await suggestPreferences(db, str(body.project_id, 40) || spec?.project_id || null) };
}

export async function listFeedback(db, { project, limit = 50 } = {}) {
  const rows = project
    ? await all(db, 'SELECT * FROM feedback WHERE project_id = ? ORDER BY created_at DESC LIMIT ?', project, Math.min(200, limit))
    : await all(db, 'SELECT * FROM feedback ORDER BY created_at DESC LIMIT ?', Math.min(200, limit));
  return rows.map((r) => ({ ...r, reasons: parse(r.reasons, []), critic: parse(r.critic, null) }));
}
export async function deleteFeedback(db, id) { await run(db, 'DELETE FROM feedback WHERE id = ?', id); return { ok: true }; }

// Suggests (never auto-applies) a preference when the same rejection reason appears at least twice.
export async function suggestPreferences(db, projectId) {
  const rows = await all(db, `SELECT reasons, project_id FROM feedback WHERE decision IN ('rejected', 'revised') ORDER BY created_at DESC LIMIT 200`);
  const counts = {};
  for (const r of rows) for (const code of parse(r.reasons, [])) {
    counts[code] ??= { all: 0, project: 0 };
    counts[code].all += 1;
    if (projectId && r.project_id === projectId) counts[code].project += 1;
  }
  const existing = new Set((await all(db, 'SELECT text FROM preferences WHERE active = 1')).map((p) => p.text));
  return Object.entries(counts).filter(([code, c]) => REASONS[code]?.pref && c.all >= 2 && !existing.has(REASONS[code].pref))
    .map(([code, c]) => ({ reason: code, label: REASONS[code].label, count: c.all, text: REASONS[code].pref, category: REASONS[code].category, scope: c.project >= 2 ? 'project' : 'global' }));
}

export async function listPreferences(db, { project } = {}) {
  return project
    ? all(db, "SELECT * FROM preferences WHERE scope = 'global' OR project_id = ? ORDER BY scope, updated_at DESC", project)
    : all(db, 'SELECT * FROM preferences ORDER BY scope, updated_at DESC');
}

export async function savePreference(db, body, id = null) {
  const scope = oneOf(body.scope, ['global', 'project'], 'global');
  const text = str(body.text, 600);
  const t = now();
  if (!id) {
    if (!text) throw bad('Write the preference');
    if (scope === 'project' && !body.project_id) throw bad('A project preference needs a project');
    const nid = uid('pref_');
    await run(db, `INSERT INTO preferences (id, scope, project_id, category, text, active, source_feedback_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`, nid, scope, scope === 'project' ? str(body.project_id, 40) : null, str(body.category, 40) || null, text, str(body.source_feedback_id, 40) || null, t, t);
    return first(db, 'SELECT * FROM preferences WHERE id = ?', nid);
  }
  const row = await first(db, 'SELECT * FROM preferences WHERE id = ?', id);
  if (!row) throw bad('Preference not found', 404);
  await run(db, 'UPDATE preferences SET text = ?, category = ?, active = ?, updated_at = ? WHERE id = ?',
    text || row.text, body.category !== undefined ? str(body.category, 40) : row.category, body.active !== undefined ? (body.active ? 1 : 0) : row.active, t, id);
  return first(db, 'SELECT * FROM preferences WHERE id = ?', id);
}
export async function deletePreference(db, id) { await run(db, 'DELETE FROM preferences WHERE id = ?', id); return { ok: true }; }
