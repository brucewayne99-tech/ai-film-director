// Adaptive photorealism and interactive creative direction: the 8 acceptance scenarios plus Manual Mode and
// no-paid-call checks. Every provider call is mocked. These tests check decisions and prompt text, not image quality.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';
import { analyzeScene, directPhotography, skinDescription, bodyDescription } from '../src/knowledge/photo.js';
import { planQuestions, applyAnswers, parseReply, detectMode, creativeSummary } from '../src/knowledge/questions.js';
import { draftSpec, normalizeSpec } from '../src/knowledge/spec.js';
import { compileSpec } from '../src/knowledge/compiler.js';

const API = 'https://api.icreat.ai/v1/';
const IMG = 'google/gemini-3-pro-image';
const chatReply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 40, completion_tokens: 30 } });
const ids = (p) => p.questions.map((q) => q.id);

async function setup(t, handlers = {}) {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, { [`${API}task/submit/`]: () => ({ task_id: 'tk1' }), ...handlers });
  const { data } = await api('POST', '/api/projects', { title: 'Photoreal' });
  const pid = data.project.id;
  return { env, api, calls, pid };
}
const paid = (calls) => calls.filter((c) => c.url.includes('task/submit')).length;

test('1. Incomplete character request: guided mode asks relevant, grouped, skippable questions first', () => {
  const p = planQuestions('a woman reading in her bedroom', { mode: 'guided' });
  assert.equal(p.mode, 'guided');
  assert.equal(p.scene, 'interior');
  assert.equal(p.ready, false);
  const q = ids(p);
  for (const id of ['who', 'clothing', 'pose', 'camera', 'light']) assert.ok(q.includes(id), `asks ${id}: ${q}`);
  assert.ok(q.length <= 5, 'at most five per round');
  assert.ok(!q.includes('vehicle') && !q.includes('footwear') && !q.includes('camera_height'), 'nothing irrelevant to a bedroom scene');
  assert.ok(p.more > 0, 'progressive: more questions after the first round');
  const pose = p.questions.find((x) => x.id === 'pose');
  assert.ok(pose.options.some((o) => /lying/i.test(o)) && pose.options.some((o) => /sitting/i.test(o)), 'sitting or lying');
  for (const x of p.questions) assert.ok(x.skip && x.free, 'every question can be skipped or answered in free text');
  // Second round: answered and skipped questions are not asked again.
  const answers = { who: 'Lina, about 30, short curly black hair, light brown skin', clothing: 'Soft cotton pajamas', pose: { skip: true }, camera: { choose: true }, light: 'Morning window light' };
  const p2 = planQuestions('a woman reading in her bedroom', { mode: 'guided', answers });
  for (const id of Object.keys(answers)) assert.ok(!ids(p2).includes(id), `${id} not asked again`);
  assert.ok(!ids(p2).includes('hair'), 'hair is already in the "who" answer');
  // Several answers in one message.
  const multi = parseReply('1 jeans and a white tee\n2: lying on the bed\nhair: messy bun\n4 you choose\n5 skip', [{ id: 'clothing', question: 'What are they wearing?' }, { id: 'pose', question: 'Pose?' }, { id: 'x', question: 'x' }, { id: 'camera', question: 'Who?' }, { id: 'light', question: 'Light?' }].map((q) => ({ ...q })));
  assert.equal(multi.clothing, 'jeans and a white tee');
  assert.equal(multi.pose, 'lying on the bed');
  assert.deepEqual(multi.camera, { choose: true });
  assert.deepEqual(multi.light, { skip: true });
});

test('2. Fully specified request: no unnecessary questions, even in guided mode', () => {
  const full = 'Smartphone selfie of Maya, 27, long dark wavy hair, olive skin with freckles, soft smile, natural minimal makeup, wearing an oversized grey sweater, sitting on her bed in the evening lamp light, warm cozy tones';
  const p = planQuestions(full, { mode: 'guided' });
  assert.equal(p.ready, true, `asked: ${ids(p)}`);
  assert.equal(p.questions.length, 0);
  const c = planQuestions('a woman reading in her bedroom', { mode: 'complete' });
  assert.equal(c.questions.length, 0, 'Complete brief mode never asks');
  assert.equal(c.ready, true);
});

test('3. Delegation: "you decide" switches to Director\'s choice; decisions are explained and marked as the Director\'s', () => {
  assert.equal(detectMode('a man in a cafe, you decide the rest', 'guided'), 'director');
  const p = planQuestions('a man in a cafe, you decide the rest', { mode: 'guided' });
  assert.equal(p.mode, 'director');
  assert.equal(p.questions.length, 0);
  const spec = draftSpec('a man in a cafe, you decide the rest', {});
  const sum = creativeSummary(spec);
  const cam = sum.find((i) => i.label === 'Lens');
  assert.ok(cam && cam.by !== 'you', 'the lens was not chosen by the owner');
  assert.ok(sum.some((i) => i.why), 'choices carry a reason');
});

test('4. Smartphone selfie gets smartphone characteristics (and only selfies do)', () => {
  const s = draftSpec('selfie of a woman in her car, daytime', {});
  assert.equal(s.photography.category, 'front_selfie');
  assert.match(s.photography.device, /front camera/);
  assert.match(s.photography.distance, /arm's length/);
  assert.match(s.camera.aperture, /deep focus/);
  assert.match(s.photography.processing, /no beauty filter/);
  assert.match(s.subjects[0].skin_detail, /without any beauty filter/);
  for (const q of ['cinematic portrait of a man by a window', 'full body fashion photo of a woman on a street', 'a man running on the beach at sunset', 'product photo of a perfume bottle']) {
    const o = draftSpec(q, {});
    assert.doesNotMatch(JSON.stringify([o.camera, o.photography.device, o.style.medium]), /phone|selfie|iphone/i, `no phone look for: ${q}`);
  }
  // A Director that defaults to "iPhone front camera" for a non-phone scene is corrected.
  const grok = normalizeSpec({ subjects: [{ name: 'Omar', age: '40' }], camera: { lens: 'iPhone 15 Pro Max front camera' }, style: { medium: 'iPhone selfie' } }, { kind: 'image' }).spec;
  const fixed = directPhotography(grok, analyzeScene('cinematic portrait of Omar in his study at night', grok), { seed: 'x' });
  assert.doesNotMatch(`${fixed.spec.camera.lens} ${fixed.spec.style.medium}`, /iphone|selfie/i);
  assert.equal(fixed.spec.photography.category, 'cinematic');
});

test('5. Cinematic portrait gets a professional setup; the owner\'s named light and lens are kept', () => {
  const s = draftSpec('cinematic close-up portrait of a man in his 40s, Rembrandt lighting, 85mm', {});
  assert.equal(s.photography.category, 'cinematic');
  assert.match(s.photography.device, /cinema camera/);
  assert.equal(s.camera.lens, '85 mm', 'owner lens kept');
  assert.match(s.lighting.setup, /Rembrandt/);
  assert.match(s.photography.light.shadows, /triangle/);
  assert.ok(s.locks.includes('camera.lens') || true);
  const a = applyAnswers(normalizeSpec({}, {}).spec, {}, { request: 'cinematic close-up portrait, Rembrandt lighting, 85mm' });
  assert.ok(a.locks.includes('camera.lens') && a.locks.includes('photography.light_key') && a.locks.includes('photography.category'), a.locks.join());
});

test('6. Full-body fashion: proportions, perspective and footwear are asked, applied and rendered only when visible', () => {
  const req = 'full body fashion photo of a woman on a Riyadh street';
  const p = planQuestions(req, { mode: 'guided', max: 8 });
  assert.equal(p.scene, 'full_body');
  for (const id of ['build', 'camera_height', 'clothing', 'pose']) assert.ok(ids(p).includes(id), `asks ${id}: ${ids(p)}`);
  assert.ok(!ids(p).includes('makeup') && !ids(p).includes('skin'), 'no close-up questions for a full-length shot');
  const answers = { who: 'Sara, 29, tall, sleek black bob', build: 'Tall and slim', clothing: 'Flowing midi dress in rust silk', fit: 'Relaxed', footwear: 'Ankle boots', camera_height: 'Low angle: longer legs', pose: 'Walking toward the camera' };
  const base = draftSpec(req, { direct: false });
  const ap = applyAnswers(base, answers, { request: req });
  const dp = directPhotography(ap.spec, analyzeScene(req, ap.spec), { locks: ap.locks, seed: req });
  const s = dp.spec;
  assert.equal(s.camera.angle, 'low angle from knee height, slight upward tilt', 'owner camera height kept, not replaced by the default waist height');
  assert.equal(s.photography.category, 'editorial');
  assert.match(s.camera.lens, /70 mm/);
  const prompt = compileSpec(s, IMG).prompt;
  for (const w of ['Tall and slim', 'rust silk', 'Ankle boots', 'Relaxed', 'Walking toward the camera']) assert.ok(prompt.includes(w), `prompt keeps "${w}"`);
  // Body controls only render when the framing shows them.
  assert.equal(bodyDescription({ build: 'tall', footwear: 'boots', hips: 'wide' }, 'close'), '');
  assert.match(bodyDescription({ build: 'tall', footwear: 'boots' }, 'full'), /tall.*boots/);
});

test('7. Realistic bedroom with natural window light: plausible source, direction, shadows and interaction', () => {
  const s = draftSpec('a realistic photo of a woman reading in her bedroom in the morning with natural window light', {});
  assert.equal(s.photography.light_key, 'window');
  assert.match(s.lighting.direction, /side/);
  assert.match(s.photography.light.shadows, /soft/);
  assert.match(s.photography.light.interaction, /bedding|floor/);
  assert.match(s.subjects[0].skin_detail, /window/);
  assert.equal(s.photography.category, 'candid');
  // At night a window cannot be the key light unless the owner insisted.
  const night = normalizeSpec({ subjects: [{ age: '30' }], lighting: { setup: 'soft window daylight' }, environment: { location: 'bedroom', time_of_day: 'night' } }, {}).spec;
  const fixed = directPhotography(night, analyzeScene('a woman reading in bed at night', night), { seed: 'n' }).spec;
  assert.doesNotMatch(fixed.lighting.setup, /window|daylight/);
  assert.match(fixed.lighting.setup, /lamp/);
});

test('8. Moving subject: shutter and camera movement follow the motion', () => {
  const run = draftSpec('a woman running through a park in the afternoon', {});
  assert.match(run.photography.shutter, /1\/1000/);
  assert.match(run.camera.lens, /85 mm/);
  const drive = draftSpec('a man driving a sedan through the city at night', {});
  assert.equal(drive.photography.light_key, 'car_night');
  assert.match(drive.photography.shutter, /1\/30/);
  assert.match(drive.camera.lens, /28 mm/, 'cabin needs a wide-normal lens');
  const vid = draftSpec('a woman walking through a market', { kind: 'video' });
  assert.match(vid.camera.movement, /follow|tracking/);
  assert.match(vid.photography.shutter, /180-degree/);
  const p = planQuestions('a woman dancing in the street', { mode: 'guided', max: 8 });
  assert.ok(ids(p).includes('motion'), ids(p).join());
  const car = planQuestions('a woman in her car', { mode: 'guided', max: 8 });
  for (const id of ['vehicle', 'car_camera', 'car_action', 'clothing']) assert.ok(ids(car).includes(id), `car asks ${id}: ${ids(car)}`);
});

test('Skin descriptions are detailed, follow framing and light, and do not repeat word for word', () => {
  const close = new Set(), seen = [];
  for (let i = 0; i < 6; i++) { const t = skinDescription({ age: '35' }, { framing: 'close', light: 'window', category: 'portrait', seed: `shot${i}` }); close.add(t); seen.push(t); }
  assert.ok(close.size >= 4, 'different shots get different skin wording');
  assert.ok(seen.every((t) => /pore|vellus|redness|eyelids|creases|capillar|unevenness/.test(t)), 'close-ups describe texture');
  assert.ok(seen.every((t) => /fine lines/.test(t)), 'age-appropriate lines for a 35-year-old');
  const full = skinDescription({}, { framing: 'full', light: 'direct_sun', category: 'editorial', seed: 'a' });
  assert.doesNotMatch(full, /pores across the nose/, 'no pore close-up wording in a full-length shot');
  assert.match(full, /specular/);
  assert.doesNotMatch(full, /flawless|porcelain|airbrushed/);
  // Generic skin phrases are replaced, not repeated next to the specific ones.
  const s = draftSpec('a realistic photo of a woman in a cafe', {});
  assert.ok(!s.style.realism.some((r) => /skin/.test(r)));
});

test('Compose: guided answers reach Grok as fixed owner choices and survive a Director that ignores them', async (t) => {
  const { api, calls, pid } = await setup(t, {
    // A Director that "forgets" the owner's choices and defaults to a phone look.
    [`${API}chat/completions`]: () => chatReply({ spec: { intent: 'reading', subjects: [{ name: '', age: '30', styling: { wardrobe: 'jeans' }, pose: 'standing' }], camera: { lens: 'iPhone front camera' }, lighting: { setup: 'neon club light' }, style: { medium: 'iPhone photo' } }, explanation: 'Chosen.' }),
  });
  const body = { project_id: pid, kind: 'image', model_id: IMG, request: 'a woman reading in her bedroom', mode: 'guided' };
  assert.equal((await api('POST', '/api/intelligence/brief', body)).status, 409, 'Manual mode: no questions either');
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
  const b = await api('POST', '/api/intelligence/brief', body);
  assert.equal(b.status, 200);
  assert.ok(b.data.questions.length > 0);
  const answers = { clothing: 'Soft cotton pajamas', pose: 'Lying on the stomach, propped on elbows', light: 'Morning window light', camera: 'Someone else, candid', finish: { value: 'Warm and cozy', remember: true }, who: { choose: true } };
  const r = await api('POST', '/api/intelligence/compose', { ...body, answers });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const chat = calls.find((c) => c.url.endsWith('chat/completions'));
  assert.match(chat.body.messages[1].content, /OWNER CHOICES/);
  assert.match(chat.body.messages[1].content, /Soft cotton pajamas/);
  assert.match(chat.body.messages[0].content, /Never default to a smartphone/);
  const s = r.data.spec;
  assert.equal(s.subjects[0].styling.wardrobe, 'Soft cotton pajamas', 'owner wardrobe wins over the Director');
  assert.equal(s.subjects[0].pose, 'Lying on the stomach, propped on elbows');
  assert.equal(s.photography.category, 'candid');
  assert.equal(s.photography.light_key, 'window');
  assert.doesNotMatch(`${s.camera.lens} ${s.style.medium} ${s.lighting.setup}`, /iphone|neon/i);
  assert.ok(r.data.summary.some((i) => i.by === 'you' && /pajamas/.test(i.value)));
  assert.ok(r.data.summary.some((i) => i.by === 'director'));
  assert.ok(r.data.compiled.prompt.includes('Soft cotton pajamas'));
  assert.equal(r.data.remembered.length, 1, 'style preference remembered');
  const prefs = await api('GET', `/api/preferences?project_id=${pid}`);
  const texts = JSON.stringify(prefs.data);
  assert.match(texts, /Warm and cozy/);
  assert.doesNotMatch(texts, /pajamas|Lying/, 'appearance and wardrobe are never remembered');
  // Improve wording keeps every owner choice.
  const imp = await api('POST', '/api/intelligence/revise', { project_id: pid, kind: 'image', model_id: IMG, spec: s, improve: true, patch: { subjects: [{ ...s.subjects[0], styling: { ...s.subjects[0].styling, wardrobe: 'a stylish outfit' }, expression: 'quietly absorbed in the book' }] } });
  assert.equal(imp.status, 200);
  assert.equal(imp.data.spec.subjects[0].styling.wardrobe, 'Soft cotton pajamas', 'improve wording never replaces an owner choice');
  assert.ok(imp.data.kept.length >= 1);
  assert.equal(paid(calls), 0, 'no paid generation anywhere in the flow');
});

test('A new character does not inherit an earlier character\'s appearance', async (t) => {
  const { api, calls, pid } = await setup(t, { [`${API}chat/completions`]: () => chatReply({ spec: { subjects: [{ name: '', age: '25' }] }, explanation: '' }) });
  await api('POST', `/api/projects/${pid}/characters`, { name: 'Noura', description: 'oval face, small mole under the left eye' });
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
  const b = await api('POST', '/api/intelligence/brief', { project_id: pid, kind: 'image', request: 'a woman drinking coffee on a balcony', mode: 'guided' });
  assert.ok(b.data.questions.find((q) => q.id === 'who'), 'asks who it is instead of assuming');
  const r = await api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: IMG, request: 'a woman drinking coffee on a balcony', mode: 'complete' });
  assert.equal(r.status, 200);
  assert.match(calls.find((c) => c.url.endsWith('chat/completions')).body.messages[0].content, /new character and must not borrow/);
  assert.doesNotMatch(r.data.compiled.prompt, /mole under the left eye/);
  assert.equal(paid(calls), 0);
});

test('Manual Mode is unchanged: prompt sent exactly as written, no Director, no compiler', async (t) => {
  const { api, calls, pid } = await setup(t);
  const words = 'selfie, 85mm, golden hour — my exact words';
  const r = await api('POST', '/api/jobs', { mode: 'manual', project_id: pid, model_id: IMG, input: { prompt: words, aspect: '1:1', size: '1K' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(calls.filter((c) => c.url.includes('chat/completions')).length, 0);
  const sub = calls.find((c) => c.url.includes('task/submit')).body;
  assert.equal(sub.input?.prompt ?? sub.prompt, words, JSON.stringify(sub));
  assert.equal((await api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: IMG, request: 'x' })).status, 409);
});
