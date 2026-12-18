// Visual Director: attribute contract, pre-generation validator, identity anchor per model, severity-ranked critic,
// targeted repair, scoped corrections, identity benchmark. Every provider call is mocked or never made: nothing here
// measures real image-model accuracy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';
import { ensureSchema } from '../src/lib/db.js';
import { getModel } from '../src/catalog/models.js';
import { buildPayload } from '../src/catalog/adapters.js';
import { buildContract, describe, regionOf } from '../src/knowledge/contract.js';
import { validate, autofix } from '../src/knowledge/validator.js';
import { compileSpec, jobInput } from '../src/knowledge/compiler.js';
import { directVisual, repair, ownerMissing } from '../src/knowledge/visual.js';
import { critique, visionPrompt } from '../src/knowledge/critic.js';
import { draftSpec, normalizeSpec } from '../src/knowledge/spec.js';
import { saveRule, matchRules, recordRuleOutcome, promoteRule } from '../src/knowledge/corrections.js';
import { clearRetrievalCache } from '../src/knowledge/retrieve.js';

const API = 'https://api.icreat.ai/v1/';
const HY = 'hy-image-3.5-preview-global', QWEN = 'aliyun/qwen-image-3-0', SD55 = 'seedream-5.5/text-to-image-global', SD50 = 'seedream-5.0-pro/text-to-image';
const FOUR = [HY, QWEN, SD55, SD50];
const R2 = 'Saudi woman, 35, curvy, deep bronze skin, black curly hair, at a Riyadh café';
const chatReply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 50, completion_tokens: 20 } });
const spec = (s) => normalizeSpec({ subjects: [{ age: 'adult', identity: {} }], ...s }, { kind: 'image' }).spec;
const prompt = (text, modelId = QWEN) => ({ prompt: text, model_id: modelId, playbook: getModel(modelId).playbookKey, subject_texts: [] });
const codes = (v, sev = 'critical') => v.checks.filter((c) => c.severity === sev).map((c) => `${c.code}:${c.attribute}`);

// ---- Contract ---------------------------------------------------------------------------------------------------
test('Contract: the four stage-1 requests become must-haves with the owner\'s words locked', () => {
  const r1 = buildContract('بنت سعودية حلوة عمرها 23', draftSpec('بنت سعودية حلوة عمرها 23'));
  assert.equal(r1.gender, 'woman'); assert.equal(r1.age, 23); assert.equal(r1.region, 'gulf'); assert.equal(r1.category, 'woman|gulf|young');
  assert.ok(['skin', 'hair', 'eyes'].every((a) => r1.items.some((i) => i.attribute === a)), 'origin is backed by visible traits even when nobody described her');
  const r2 = buildContract(R2, spec({}));
  const by = Object.fromEntries(r2.items.map((i) => [i.attribute, i]));
  assert.equal(by.skin.source, 'owner'); assert.ok(by.skin.locked); assert.deepEqual(by.skin.expected.classes, ['deep']);
  assert.equal(by.skin.expected.text, 'deep bronze skin');
  assert.deepEqual(by.body.expected.classes, ['curvy']); assert.deepEqual(by.texture.expected.classes, ['curly']); assert.equal(by.age.expected.value, 35);
  const r3 = buildContract('Saudi man, 50, grey-streaked beard, white thobe and red shemagh, in a majlis', spec({}));
  assert.equal(r3.category, 'man|gulf|mature');
  const r4 = buildContract('Jordanian woman, 28, petite, fair skin, light-brown wavy hair, Amman street at dusk', spec({}));
  assert.equal(r4.region, 'levant'); assert.equal(r4.country, 'Jordanian');
  assert.deepEqual(r4.items.find((i) => i.attribute === 'skin').expected.classes, ['fair']);
  assert.deepEqual(r4.items.find((i) => i.attribute === 'body').expected.classes, ['petite']);
});

test('Contract: Arabic trait words and "dark eyes" are read per attribute, never mixed up', () => {
  const d = describe('بشرة سمراء وشعر أسود وعيون خضراء');
  assert.equal(d.skin[0].cls, 'deep'); assert.equal(d.hair[0].cls, 'black'); assert.equal(d.eyes[0].cls, 'green');
  const e = describe('dark eyes, fair skin, dark-brown hair, hazel-green eyes');
  assert.deepEqual(e.skin.map((x) => x.cls), ['fair']);
  assert.deepEqual(e.hair.map((x) => x.cls), ['brown']);
  assert.deepEqual(e.eyes.map((x) => x.cls).sort(), ['dark', 'hazel']);
  assert.equal(regionOf('a woman in Paris'), null);
});

test('Contract: an uncommon trait the Director chose is kept as its choice (a note, never replaced or removed)', () => {
  const s = spec({ subjects: [{ age: '23', identity: { face: 'ice-blue eyes, black hair, olive skin' } }] });
  const c = buildContract('Saudi woman, 23', s);
  const eyes = c.items.find((i) => i.attribute === 'eyes');
  assert.deepEqual(eyes.expected.classes, ['blue']); assert.equal(eyes.source, 'director');
  const v = validate({ contract: c, request: 'Saudi woman, 23', compiled: prompt('Main subject: a 23-year-old Saudi Arabian woman with Khaleeji Arab features, olive skin, black hair, ice-blue eyes.') });
  assert.equal(v.status, 'pass');
  assert.ok(v.checks.some((x) => x.code === 'uncommon' && x.severity === 'note' && x.attribute === 'eyes'), JSON.stringify(v.checks));
  // Dyed hair and tinted lenses are styling, not natural traits: no note.
  const v2 = validate({ contract: buildContract('Saudi woman, 23', spec({ subjects: [{ age: '23', identity: { face: 'olive skin, dark brown eyes, dyed honey-blonde hair' } }] })), request: 'Saudi woman, 23', compiled: prompt('Main subject: a 23-year-old Saudi Arabian woman with Khaleeji Arab features, olive skin, dyed honey-blonde hair, dark brown eyes with grey tinted lenses.') });
  assert.ok(!v2.checks.some((x) => x.code === 'uncommon'), JSON.stringify(v2.checks));
});

// ---- Validator: missing, contradictory, wrong identity ----------------------------------------------------------
test('Validator: missing must-haves are blocked; a final prompt without visible traits is flagged, never blocked', () => {
  const c = buildContract(R2, spec({}));
  const v = validate({ contract: c, compiled: prompt('A photo of a Saudi woman at a café, cinematic light.'), request: R2 });
  assert.equal(v.status, 'blocked');
  const cs = codes(v);
  for (const a of ['age', 'skin', 'hair', 'body']) assert.ok(cs.includes(`missing:${a}`), `missing ${a}: ${cs}`);
  // A short owner request ("a beautiful Saudi woman") is never blocked for naming only the origin.
  const short = 'a beautiful Saudi woman';
  const v2 = validate({ contract: buildContract(short, spec({}), { approvedProfiles: [] }), request: short, compiled: prompt('A beautiful Saudi Arabian woman at a café.') });
  assert.equal(v2.status, 'pass');
  assert.ok(codes(v2, 'warning').includes('label_only:origin'), 'flagged only because the final prompt lacks the details');
});

test('Validator: contradictions with the requirement and inside the prompt are Critical', () => {
  const c = buildContract(R2, spec({}));
  const v = validate({ contract: c, request: R2, spec: { negatives: ['bronze skin'] },
    compiled: prompt('Main subject: a 35-year-old Saudi Arabian woman with Khaleeji Arab features, fair skin, black curly hair, dark brown eyes, slim model-like frame, curvy hourglass figure, mature face with wrinkles. Avoid: bronze skin.') });
  const cs = codes(v);
  assert.ok(cs.includes('contradiction:skin'), cs);
  assert.ok(cs.includes('contradiction:body'), cs);
  assert.ok(cs.includes('avoided:skin'), cs);
  // Age: 23 with ageing words, and two ages.
  const c23 = buildContract('Saudi girl, 23', spec({}));
  const v2 = validate({ contract: c23, request: 'Saudi girl, 23', compiled: prompt('A 23-year-old Saudi Arabian woman, golden-tan skin, black hair, dark brown eyes, middle-aged look, 40-year-old.') });
  assert.ok(codes(v2).filter((x) => x === 'contradiction:age').length >= 2);
  // Gender: a woman with a beard.
  const v3 = validate({ contract: c23, request: 'Saudi girl, 23', compiled: prompt('A 23-year-old Saudi Arabian woman, golden-tan skin, black hair, dark brown eyes, light stubble beard.') });
  assert.ok(codes(v3).includes('contradiction:gender'));
});

test('Validator: a shade away from what the owner said is Critical; a shade away from the Director\'s choice is only a warning', () => {
  const c = buildContract(R2, spec({}));
  const v = validate({ contract: c, request: R2, compiled: prompt('Main subject: a 35-year-old Saudi Arabian woman with Khaleeji Arab features, deep bronze skin, warm golden-tan glowing skin, black curly hair, dark brown eyes, curvy hourglass figure.') });
  assert.ok(codes(v).includes('contradiction:skin'), JSON.stringify(v.checks));
  const s = spec({ subjects: [{ age: '23', identity: { face: 'warm golden-tan skin, black hair, dark brown eyes' } }] });
  const c2 = buildContract('Saudi woman, 23', s);
  const v2 = validate({ contract: c2, request: 'Saudi woman, 23', compiled: prompt('Main subject: a 23-year-old Saudi Arabian woman with Khaleeji Arab features, warm golden-tan skin, bronze skin, black hair, dark brown eyes.') });
  assert.ok(codes(v2, 'warning').includes('shade:skin'));
  assert.ok(!codes(v2).includes('contradiction:skin'));
});

test('Validator: the owner contradicting themselves becomes a question, not a silent pick', () => {
  const req = 'petite tall Saudi woman, 25';
  const c = buildContract(req, spec({}));
  const v = validate({ contract: c, request: req, compiled: prompt('Main subject: a 25-year-old Saudi Arabian woman with Khaleeji Arab features, olive skin, black hair, dark brown eyes, petite, tall.') });
  const own = v.checks.find((x) => x.code === 'owner_conflict');
  assert.ok(own); assert.equal(own.fixable, false); assert.match(own.message, /Which one do you want/);
});

test('Validator: origin drift is only the Director\'s own appearance words; owner words and context are never touched', () => {
  const req = 'beautiful Saudi woman, 23';
  const c = buildContract(req, spec({}));
  const v = validate({ contract: c, request: req, compiled: prompt('Main subject: a 23-year-old Saudi Arabian woman with European features, olive skin, black hair, dark brown eyes, in front of European architecture, wearing a European-style tailored coat, shot in a Scandinavian minimalist interior, Nordic beauty.') });
  const drift = v.checks.filter((x) => x.code === 'origin_drift').map((x) => x.term);
  assert.deepEqual(drift.sort(), ['european', 'nordic'], JSON.stringify(v.checks));
  assert.ok(!v.checks.some((x) => x.code === 'origin_drift' && /scandinavian/.test(x.term)), 'context left alone');
  // The owner asks for European-looking features: kept exactly, nothing flagged or removed (full pipeline).
  const own = 'Saudi woman, 23, with European-looking features, blue eyes, natural blonde hair';
  const r2 = directVisual(own, spec({}), getModel(QWEN));
  assert.ok(['pass', 'fixed'].includes(r2.validation.status), JSON.stringify(r2.validation.checks));
  assert.ok(!r2.validation.checks.some((x) => ['origin_drift', 'uncommon'].includes(x.code)), JSON.stringify(r2.validation.checks));
  assert.match(r2.compiled.prompt, /European-looking features/); assert.match(r2.compiled.prompt, /blue eyes/); assert.match(r2.compiled.prompt, /natural blonde hair/);
  // Fair skin is never treated as European-looking.
  const v3 = validate({ contract: buildContract(req, spec({}), { approvedProfiles: [] }), request: req, compiled: prompt('Main subject: a 23-year-old Saudi Arabian woman with Khaleeji Arab features, fair porcelain skin, black hair, dark brown eyes.') });
  assert.ok(!v3.checks.some((x) => (x.attribute === 'skin' && x.severity === 'critical') || x.code === 'origin_drift' || x.code === 'style_drift'), JSON.stringify(v3.checks));
  // A restored phrase (one tap "put it back") is accepted.
  const v4 = validate({ contract: buildContract(req, spec({}), { approvedProfiles: [] }), request: req, allowTerms: ['european'], compiled: prompt('Main subject: a 23-year-old Saudi Arabian woman with European features, olive skin, black hair, dark brown eyes.') });
  assert.equal(v4.status, 'pass');
});

test('Autofix removes the Director\'s drifting clauses but never touches owner-locked fields or context', () => {
  const s = spec({ subjects: [{ age: '35', identity: { face: 'oval face, porcelain skin, European features', hair: 'platinum blonde hair' }, physique: { build: 'slim model-like frame' } }], style: { realism: ['European art-house film grain'] }, negatives: ['dark skin', 'text'] });
  s.locks = ['subjects.0.identity.hair'];
  const c = buildContract(R2, s);
  const report = validate({ contract: c, compiled: compileSpec(s, getModel(QWEN), { contract: c }), spec: s, request: R2 });
  const { spec: fixed, fixes } = autofix(s, report);
  assert.doesNotMatch(fixed.subjects[0].identity.face, /porcelain|European/);
  assert.match(fixed.subjects[0].identity.face, /oval face/);
  assert.equal(fixed.subjects[0].identity.hair, 'platinum blonde hair', 'locked field untouched');
  assert.ok(!fixed.negatives.includes('dark skin'));
  assert.ok(fixed.style.realism.includes('European art-house film grain'), 'context phrase kept');
  assert.ok(fixes.some((f) => f.restorable && f.term === 'european'), 'removed origin phrase can be put back');
});

test('Visual pipeline: a drifting Director spec is fixed before the owner sees it, on all four models', () => {
  const s = spec({ subjects: [{ age: '35-year-old', identity: { face: 'beautiful woman with porcelain skin, ice-blue eyes, platinum blonde hair' }, physique: { build: 'slim model-like frame' }, styling: { wardrobe: 'black abaya' } }], environment: { location: 'Riyadh cafe' }, style: { medium: 'photograph', realism: ['Nordic beauty editorial'] }, negatives: ['dark skin', 'text'] });
  for (const id of FOUR) {
    const r = directVisual(R2, s, getModel(id));
    assert.equal(r.validation.status, 'fixed', `${id}: ${JSON.stringify(r.validation.checks.filter((c) => c.severity === 'critical'))}`);
    assert.ok(r.validation.before.critical >= 4);
    assert.match(r.compiled.prompt, /^Main subject: a 35-year-old Saudi Arabian woman with Khaleeji Arab features, with deep bronze skin, black curly hair/);
    assert.doesNotMatch(r.compiled.prompt, /porcelain|platinum|nordic|slim model/i);
    assert.match(r.compiled.prompt, /ice-blue eyes/, 'an uncommon eye colour the Director chose is kept (note only)');
  }
});

test('Safety net: an automatic fix that would remove a trait the owner asked for is undone', () => {
  // The owner asked for "European-looking" features and the Director also wrote a conflicting skin clause next to it.
  const req = 'Saudi woman, 30, deep brown skin, European-looking features';
  const s = spec({ subjects: [{ age: '30', identity: { face: 'European-looking features with fair skin' } }] });
  const r = directVisual(req, s, getModel(QWEN));
  assert.match(r.compiled.prompt, /European-looking features/, 'owner words still there');
  assert.ok(r.contract.items.some((i) => i.attribute === 'explicit' && i.locked && /European-looking features/.test(i.expected.text)));
  assert.doesNotMatch(r.compiled.prompt, /fair skin/, 'the Director\'s contradicting skin clause was still fixed');
  // The check behind the undo: a prompt that lost an owner trait is detected.
  assert.deepEqual(ownerMissing(r.contract, 'A 30-year-old Saudi Arabian woman with deep brown skin.'), ['explicit']);
  assert.deepEqual(ownerMissing(r.contract, r.compiled.prompt), []);
});

// ---- Compiler per model ------------------------------------------------------------------------------------------
test('Compiler: identity anchor first on every model; Hy restates it at the end; Seedream 5.5 and 5.0 keep separate phrasebooks', () => {
  const s = draftSpec(R2);
  const c = buildContract(R2, s);
  const out = Object.fromEntries(FOUR.map((id) => [id, compileSpec(s, getModel(id), { contract: c })]));
  for (const id of FOUR) assert.match(out[id].prompt, /^Main subject: a 35-year-old Saudi Arabian woman/);
  assert.match(out[HY].prompt, /She is clearly a 35-year-old Saudi Arabian woman[^.]*deep bronze skin[^.]*\. All people shown are adults\.$/);
  assert.doesNotMatch(out[QWEN].prompt, /She is clearly/);
  assert.equal(out[SD55].phrasebook.key, 'seedream-5.5');
  assert.equal(out[SD50].phrasebook.key, 'seedream-5.0');
  assert.equal(out[HY].phrasebook.status, 'untested');
  // Without a contract nothing changes (Manual-style and video paths keep the old prompt).
  assert.doesNotMatch(compileSpec(s, getModel(QWEN)).prompt, /Main subject/);
});

test('Qwen experimental options are off by default and only sent when asked for', () => {
  const m = getModel(QWEN);
  const s = draftSpec(R2);
  const plain = compileSpec(s, m, { contract: buildContract(R2, s) });
  assert.equal(plain.provider_options, undefined);
  const payload = buildPayload(m, jobInput(plain));
  assert.equal(payload.parameters.prompt_extend, undefined);
  assert.equal(payload.parameters.negative_prompt, undefined);
  const exp = compileSpec(s, m, { qwenOptions: { prompt_extend: false, negative_prompt: 'European facial features' } });
  const p2 = buildPayload(m, jobInput(exp));
  assert.equal(p2.parameters.prompt_extend, false);
  assert.equal(p2.parameters.negative_prompt, 'European facial features');
  assert.ok(exp.warnings.some((w) => /Experimental Qwen/.test(w)));
});

// ---- Critic and repair -----------------------------------------------------------------------------------------
test('Critic: must-have failures are a major mismatch, minor ones are not; the checker judges visible features only', () => {
  const s = draftSpec(R2);
  const c = buildContract(R2, s);
  const vp = visionPrompt(s, c);
  assert.match(vp, /Never name or guess anyone's nationality or ethnicity/);
  assert.match(vp, /Skin tone is deep bronze skin/);
  assert.match(vp, /skin fair, light and light-medium through olive/);
  const minorOnly = critique(s, QWEN, {}, { checks: [{ requirement: 'Hands and fingers look natural', status: 'fail' }] }, c);
  assert.equal(minorOnly.major_mismatch, false);
  assert.equal(minorOnly.minor_differences.length, 1);
  const major = critique(s, QWEN, {}, { checks: [{ requirement: 'Skin tone is deep bronze skin (not noticeably lighter or darker)', status: 'fail' }, { requirement: 'Hands and fingers look natural', status: 'fail' }] }, c);
  assert.equal(major.major_mismatch, true);
  assert.equal(major.recommendation, 'repair');
  assert.deepEqual(major.repair.attributes, ['skin']);
  assert.equal(major.regenerate.automatic, false);
});

test('Targeted repair rewords only the failed must-have and keeps every other sentence', () => {
  const s = draftSpec(R2);
  const r = repair(R2, s, getModel(QWEN), { failed: ['skin'] });
  assert.equal(r.diff.removed.length, 1); assert.equal(r.diff.added.length, 1);
  assert.match(r.diff.added[0], /^Main subject:.*a clearly deep skin tone/);
  assert.ok(r.diff.unchanged >= 4);
  const again = repair(R2, s, getModel(QWEN), { failed: ['skin'], variants: r.variants });
  assert.deepEqual(again.exhausted, ['skin'], 'says so when the strongest wording is already used');
});

// ---- Scoped corrections ----------------------------------------------------------------------------------------
test('Corrections are applied only to the matching subject, model and context; owner words win; weak rules get flagged', async () => {
  const env = makeEnv(); await ensureSchema(env.DB); const db = env.DB;
  const rule = await saveRule(db, { gender: 'woman', region: 'gulf', age_band: 'young', attribute: 'eyes', model_id: QWEN, context: ['night'], value: 'dark brown eyes', avoid: ['ice-blue'] });
  const base = { gender: 'woman', region: 'gulf', age_band: 'young', model_id: QWEN, context: ['night', 'outdoor'] };
  assert.equal((await matchRules(db, base)).rules.length, 1);
  assert.equal((await matchRules(db, { ...base, model_id: SD55 })).rules.length, 0, 'other model');
  assert.equal((await matchRules(db, { ...base, gender: 'man' })).rules.length, 0, 'other subject');
  assert.equal((await matchRules(db, { ...base, region: 'levant' })).rules.length, 0, 'other region');
  assert.equal((await matchRules(db, { ...base, age_band: 'mature' })).rules.length, 0, 'other age band');
  assert.equal((await matchRules(db, { ...base, context: ['day'] })).rules.length, 0, 'other context');
  const own = await matchRules(db, { ...base, ownerAttrs: ['eyes'] });
  assert.equal(own.rules.length, 0); assert.equal(own.skipped.length, 1);
  // More specific rule wins for the same attribute.
  await saveRule(db, { gender: 'woman', region: 'gulf', age_band: '*', attribute: 'eyes', model_id: QWEN, value: 'hazel eyes' });
  assert.equal((await matchRules(db, base)).rules[0].id, rule.id);
  // Applied in the contract and validator: the avoid term blocks.
  const { rules } = await matchRules(db, base);
  const s = spec({ subjects: [{ age: '23', identity: {} }], environment: { time_of_day: 'night' } });
  const c = buildContract('Saudi woman, 23', s, { rules });
  assert.equal(c.items.find((i) => i.attribute === 'eyes').source, 'rule');
  const v = validate({ contract: c, rules, request: 'Saudi woman, 23', compiled: prompt('Main subject: a 23-year-old Saudi Arabian woman, olive skin, black hair, ice-blue eyes.') });
  assert.ok(v.checks.some((x) => x.code === 'corrected_before'));
  // Fails twice after use → flagged for rewording; works on two models → can be widened.
  await recordRuleOutcome(db, { ruleIds: [rule.id], failedAttrs: ['eyes'], modelId: QWEN });
  await recordRuleOutcome(db, { ruleIds: [rule.id], failedAttrs: ['eyes'], modelId: QWEN });
  assert.equal((await matchRules(db, base)).rules[0]?.id === rule.id, false, 'flagged rule is no longer applied');
  const r2 = await saveRule(db, { gender: 'man', region: 'gulf', attribute: 'age', model_id: HY, value: 'visible grey in the beard' });
  await assert.rejects(promoteRule(db, r2.id), /at least two/);
  await recordRuleOutcome(db, { ruleIds: [r2.id], accepted: true, modelId: HY });
  await recordRuleOutcome(db, { ruleIds: [r2.id], accepted: true, modelId: SD55 });
  assert.equal((await promoteRule(db, r2.id)).model_id, '*');
});

// ---- API end to end --------------------------------------------------------------------------------------------
async function directorProject(t, reply) {
  const env = makeEnv(); clearRetrievalCache();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, { [`${API}chat/completions`]: () => chatReply(reply) });
  const { data: pr } = await api('POST', '/api/projects', { title: 'Visual' });
  const pid = pr.project.id;
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
  return { env, api, calls, pid };
}

test('API: compose returns the must-haves and the check; a correction saved from feedback is used next time on that model only', async (t) => {
  const drift = { spec: { intent: 'portrait', subjects: [{ age: '23', identity: { face: 'porcelain skin, ice-blue eyes' }, styling: { wardrobe: 'black abaya' } }], environment: { location: 'Riyadh rooftop', time_of_day: 'night' } }, explanation: 'x' };
  const { env, api, calls, pid } = await directorProject(t, drift);
  const req = 'Saudi woman, 23, rooftop at night';
  const r = await api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: QWEN, request: req, mode: 'complete' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.visual.contract.items.some((i) => i.attribute === 'origin'));
  assert.ok(['pass', 'fixed'].includes(r.data.visual.validation.status), JSON.stringify(r.data.visual.validation.checks));
  assert.doesNotMatch(r.data.compiled.prompt, /porcelain|ice-blue/);
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0, 'nothing generated');
  // Owner rejects: eyes came out wrong, and corrects it for this kind of scene.
  const fb = await api('POST', '/api/feedback', { spec_id: r.data.id, decision: 'rejected', reasons: ['wrong_eyes'], correction: { attribute: 'eyes', value: 'dark brown eyes', avoid: 'light eyes', use_context: true } });
  assert.equal(fb.status, 200, JSON.stringify(fb.data));
  assert.deepEqual(fb.data.failed_critical, ['eyes']);
  assert.equal(fb.data.rule.model_id, QWEN); assert.equal(fb.data.rule.region, 'gulf'); assert.ok(fb.data.rule.context.includes('night'));
  const again = await api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: QWEN, request: req, mode: 'complete' });
  assert.equal(again.data.visual.rules_applied.length, 1);
  assert.match(again.data.compiled.prompt, /dark brown eyes/);
  const other = await api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: SD55, request: req, mode: 'complete' });
  assert.equal(other.data.visual.rules_applied.length, 0, 'not applied to another model');
  const man = await api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: QWEN, request: 'Saudi man, 23, rooftop at night', mode: 'complete' });
  assert.equal(man.data.visual.rules_applied.length, 0, 'not applied to another kind of subject');
  // Hand-edited prompt is checked against the same must-haves.
  const ed = await api('POST', '/api/intelligence/validate', { request: req, spec: r.data.spec, model_id: QWEN, prompt: 'A pale blonde woman on a rooftop.', contract: r.data.visual.contract });
  assert.equal(ed.data.validation.status, 'blocked');
  const fixed = await api('POST', '/api/intelligence/repair', { request: req, spec: r.data.spec, model_id: QWEN, failed: ['origin'] });
  assert.equal(fixed.status, 200); assert.equal(fixed.data.diff.added.length, 1);
  const lst = await api('GET', '/api/corrections');
  assert.equal(lst.data.rules.length, 1);
  assert.ok(env);
});

test('API: video compose and Manual-style compiles are unchanged by the Visual Director', async (t) => {
  const { api, pid } = await directorProject(t, { spec: { intent: 'walk', subjects: [{ age: '30' }] }, explanation: 'x' });
  await api('PUT', '/api/modes', { project_id: pid, kind: 'video', mode: 'director' });
  const v = await api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'video', model_id: 'aliyun/wan2-7/text-to-video', request: 'Saudi woman walking', mode: 'complete' });
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.equal(v.data.visual, null);
  assert.doesNotMatch(v.data.compiled.prompt, /Main subject/);
});

test('Benchmark: simulated run is free, blind, clearly labelled, and kept apart; paid runs stay locked', async (t) => {
  const env = makeEnv(); clearRetrievalCache();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {});
  const info = await api('GET', '/api/benchmark');
  assert.equal(info.data.real_enabled, false); assert.equal(info.data.requests.length, 4); assert.equal(info.data.models.length, 4);
  const real = await api('POST', '/api/benchmark', { mode: 'real' });
  assert.equal(real.status, 403);
  const run = await api('POST', '/api/benchmark', { mode: 'simulated' });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  assert.equal(calls.length, 0, 'no provider call at all');
  const { run: r, items } = run.data;
  assert.equal(r.mode, 'simulated'); assert.ok(r.simulated); assert.match(r.note, /SIMULATED/);
  assert.equal(items.length, 32);
  assert.ok(r.estimate_usd > 2 && r.estimate_usd < 5, `estimate ${r.estimate_usd}`);
  assert.ok(items.every((i) => i.simulated && !i.url && i.pipeline === undefined && i.prompt === undefined), 'blind until rated');
  await api('POST', `/api/benchmark/${r.id}/simulate-checker`, {});
  for (const it of items) await api('POST', `/api/benchmark/items/${it.id}/verdict`, { critical: it.position % 5 === 0, attributes: it.position % 5 === 0 ? ['origin'] : [] });
  const done = await api('GET', `/api/benchmark/${r.id}`);
  assert.equal(done.data.revealed, true);
  assert.ok(done.data.items.every((i) => i.pipeline && i.prompt));
  assert.equal(done.data.results.complete, true);
  assert.equal(done.data.results.baseline.rated + done.data.results.visual.rated, 32);
  const pb = await api('GET', '/api/visual/phrasebook');
  assert.ok(pb.data.stats.length > 0 && pb.data.stats.every((s) => s.simulated === 1), 'simulated stats never mixed with real');
  // Paid mode: even switched on, it needs the typed confirmation and the cap.
  env.BENCHMARK_REAL = 'on';
  const noConfirm = await api('POST', '/api/benchmark', { mode: 'real' });
  assert.equal(noConfirm.status, 400);
  const overCap = await api('POST', '/api/benchmark', { mode: 'real', confirm: 'I APPROVE PAID RUN', cap_usd: 1 });
  assert.equal(overCap.status, 402);
  assert.equal(calls.length, 0, 'no Director and no generation call before the cap check');
});

test('Regional profiles are listed for review and the review is remembered', async () => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const p = await api('GET', '/api/visual/profiles');
  assert.deepEqual(p.data.profiles.map((x) => x.key), ['gulf', 'levant']);
  assert.ok(p.data.profiles.every((x) => !x.reviewed && x.samples.length >= 4));
  await api('POST', '/api/visual/profiles/gulf/review', { reviewed: true });
  const p2 = await api('GET', '/api/visual/profiles');
  assert.ok(p2.data.profiles.find((x) => x.key === 'gulf').reviewed);
});

test('A regional profile shapes nothing until the owner approves it', async () => {
  const drift = spec({ subjects: [{ age: '23', identity: { face: 'porcelain skin, ice-blue eyes' } }] });
  const req = 'Saudi woman, 23, rooftop at night';
  const off = directVisual(req, drift, getModel(QWEN), { approvedProfiles: [] });
  assert.equal(off.contract.profile_on, false);
  assert.ok(off.contract.items.some((i) => i.attribute === 'origin'), 'the origin the owner named is still required');
  assert.ok(!off.contract.items.some((i) => i.source === 'profile'), 'no traits filled from an unapproved profile');
  assert.ok(!off.validation.checks.some((c) => ['uncommon', 'range_drift'].includes(c.code)), 'no range notes from an unapproved profile');
  assert.match(off.compiled.prompt, /Saudi Arabian woman/);
  const on = directVisual(req, spec({ subjects: [{ age: '23', identity: { face: 'ice-blue eyes' } }] }), getModel(QWEN), { approvedProfiles: ['gulf'] });
  assert.equal(on.contract.profile_on, true);
  assert.ok(on.contract.items.some((i) => i.source === 'profile'), 'missing skin and hair filled from the approved range');
  assert.match(on.compiled.prompt, /ice-blue/, 'uncommon but possible: kept');
  assert.ok(on.validation.checks.some((c) => c.code === 'uncommon' && c.severity === 'note'));
  assert.equal(directVisual(req, drift, getModel(QWEN), { approvedProfiles: ['levant'] }).contract.profile_on, false, 'approving Levant does not switch Gulf on');
  // Through the API: both profiles are off by default; the approval stored in the Visual Director tab turns one on.
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const list = (await api('GET', '/api/visual/profiles')).data.profiles;
  assert.ok(list.every((p) => !p.reviewed), 'both profiles start disabled');
  const body = { request: req, spec: drift, model_id: QWEN, prompt: 'A 23-year-old Saudi Arabian woman with Khaleeji Arab features, ice-blue eyes, black hair, olive skin.' };
  const ed = (await api('POST', '/api/intelligence/validate', body)).data;
  assert.equal(ed.contract.profile_on, false);
  assert.ok(!ed.validation.checks.some((c) => c.code === 'uncommon'));
  await api('POST', '/api/visual/profiles/gulf/review', { reviewed: true });
  const ed2 = (await api('POST', '/api/intelligence/validate', body)).data;
  assert.equal(ed2.contract.profile_on, true);
  assert.equal(ed2.validation.status, ed.validation.status, 'approving a profile never turns a pass into a block');
});

test('Manual Mode: Generate sends the owner\'s prompt exactly as typed on every model, with no Director call, even with profiles approved and corrections saved', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, { [`${API}task/submit/`]: () => ({ task_id: 'tk' }) });
  await api('POST', '/api/visual/profiles/gulf/review', { reviewed: true });
  await api('POST', '/api/corrections', { attribute: 'eyes', value: 'dark brown eyes', avoid: 'blue eyes', gender: 'woman', region: 'gulf', model_id: '*' }).catch(() => {});
  // Deliberately "wrong" for the Gulf range, with odd spacing: Manual Mode must not touch it.
  const typed = 'Saudi woman, 23, ICE-BLUE eyes, platinum blonde hair,  porcelain skin.\nNordic beauty, rooftop at night';
  for (const [i, id] of FOUR.entries()) {
    const m = getModel(id);
    const input = { prompt: typed, aspect: m.cfg?.aspects?.[0], size: m.cfg?.sizes?.[0], resolution: m.cfg?.resolutions?.[0] };
    const r = await api('POST', '/api/jobs', { idemKey: `manual-${i}`, model_id: id, input, mode: 'manual', purpose: 'image' });
    assert.equal(r.status, 200, `${id}: ${JSON.stringify(r.data)}`);
    const sent = calls.filter((c) => c.url.includes('task/submit')).at(-1).body;
    const text = JSON.stringify(sent);
    assert.ok(text.includes(JSON.stringify(typed.trim()).slice(1, -1)), `${id}: prompt sent verbatim`);
    assert.doesNotMatch(text, /Main subject|Khaleeji|All people shown|dark brown eyes|prompt_extend/, `${id}: nothing added`);
  }
  assert.equal(calls.filter((c) => c.url.includes('chat/completions')).length, 0, 'no Director call');
  assert.equal(calls.filter((c) => !c.url.includes('task/submit')).length, 0, 'only the generation calls');
});

test('$1.50 test: typed confirmation, 12 images on the 3 chosen models, under the cap, only once, profiles off', async (t) => {
  const env = makeEnv(); clearRetrievalCache();
  const api = client(env, await signIn(env));
  let n = 0;
  const calls = mockICreat(t, { [`${API}task/submit/`]: () => ({ task_id: `tk${++n}` }),
    [`${API}chat/completions`]: () => chatReply({ spec: { subjects: [{ age: 'adult', identity: {}, styling: { wardrobe: 'white thobe and red shemagh' } }], environment: { location: 'majlis' } }, explanation: '' }) });
  const no = await api('POST', '/api/benchmark', { mode: 'mini', confirm: 'yes' });
  assert.equal(no.status, 400);
  assert.equal(calls.length, 0);
  const c = await api('POST', '/api/benchmark', { mode: 'mini', confirm: 'I APPROVE PAID TEST' });
  assert.equal(c.status, 200, JSON.stringify(c.data).slice(0, 400));
  assert.equal(calls.length, 0, 'creating the test calls nothing');
  const id = c.data.run.id;
  for (const k of ['R1', 'R2', 'R3', 'R4']) assert.equal((await api('POST', `/api/benchmark/${id}/prepare`, { request_key: k })).status, 200);
  assert.equal(calls.filter((x) => x.url.includes('chat/completions')).length, 4, 'one Director call per request, shared by the 3 models');
  assert.equal(calls.filter((x) => x.url.includes('task/submit')).length, 0, 'nothing generated while preparing');
  const r = await api('POST', `/api/benchmark/${id}/send`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 400));
  assert.equal((await api('POST', `/api/benchmark/${id}/send`, {})).status, 409, 'cannot be sent twice');
  const subs = calls.filter((c) => c.url.includes('task/submit'));
  assert.equal(subs.length, 12, 'twelve images sent');
  assert.deepEqual([...new Set(r.data.items.map((i) => i.model_id))].sort(), ['aliyun/qwen-image-3-0', 'hy-image-3.5-preview-global', 'seedream-5.5/text-to-image-global']);
  assert.ok(r.data.items.every((i) => i.pipeline === 'visual' && i.prompt && i.job_id), 'Visual Director prompts, shown right away');
  assert.ok(r.data.run.estimate_usd <= 1.5, `estimate ${r.data.run.estimate_usd}`);
  assert.equal(r.data.run.mode, 'mini'); assert.equal(r.data.run.simulated, false);
  assert.ok(r.data.items.every((i) => !/Khaleeji range|profile/i.test(i.prompt)));
  assert.ok(r.data.items.filter((i) => i.request_key === 'R3').every((i) => /thobe/.test(i.prompt) && /grey-streaked beard/.test(i.prompt)), 'Director wardrobe and the owner\'s beard reach every model');
  const again = await api('POST', '/api/benchmark', { mode: 'mini', confirm: 'I APPROVE PAID TEST' });
  assert.equal(again.status, 409, 'cannot be started twice');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 12);
  const p = await api('GET', '/api/visual/profiles');
  assert.ok(p.data.profiles.every((x) => !x.reviewed), 'both profiles still off');
});
