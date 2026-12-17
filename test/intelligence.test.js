// Director Intelligence: knowledge library, retrieval, compiler, compose pipeline, critic, feedback, references, ingest.
// All provider calls are mocked; nothing here proves visual quality.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';
import { ensureSchema, first, all } from '../src/lib/db.js';
import { seedKnowledge, resetSeedCache, saveEntry } from '../src/knowledge/store.js';
import { SEED_ENTRIES } from '../src/knowledge/packs.js';
import { SEED_SOURCES } from '../src/knowledge/sources.js';
import { retrieve, classifyDomains, clearRetrievalCache } from '../src/knowledge/retrieve.js';
import { compileSpec, fitDuration, jobInput } from '../src/knowledge/compiler.js';
import { normalizeSpec, patchSpec, draftSpec } from '../src/knowledge/spec.js';
import { critique } from '../src/knowledge/critic.js';
import { robotsAllows, htmlToText } from '../src/knowledge/ingest.js';

const API = 'https://api.icreat.ai/v1/';
const chatReply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 50, completion_tokens: 20 } });

async function db() { const env = makeEnv(); await ensureSchema(env.DB); clearRetrievalCache(); return env; }

test('Seed packs: every entry cites a known source, covers all domains, and avoids nationality-to-face rules', () => {
  const keys = new Set(SEED_SOURCES.map((s) => s.key));
  for (const e of SEED_ENTRIES) assert.ok(keys.has(e.source), `${e.key} cites unknown source ${e.source}`);
  const domains = new Set(SEED_ENTRIES.map((e) => e.domain));
  for (const d of ['character', 'culture', 'photography', 'lighting', 'fashion', 'locations', 'realism', 'motion', 'continuity', 'prompting']) assert.ok(domains.has(d), d);
  assert.ok(SEED_ENTRIES.length >= 100);
  assert.equal(new Set(SEED_ENTRIES.map((e) => e.key)).size, SEED_ENTRIES.length, 'unique keys');
  for (const e of SEED_ENTRIES.filter((x) => x.domain === 'culture')) assert.doesNotMatch(e.body, /(typical|usually have|tend to have) (a )?(face|eyes|nose|features)/i, e.key);
});

test('Seeding is idempotent and never overwrites an owner-edited entry; edits keep version history', async () => {
  const env = await db();
  const r1 = await seedKnowledge(env.DB);
  assert.equal(r1.inserted, SEED_ENTRIES.length);
  const row = await first(env.DB, "SELECT * FROM knowledge_entries WHERE seed_key = 'character.eyes'");
  const edited = await saveEntry(env.DB, { body: 'My own eye notes.' }, row.id);
  assert.equal(edited.user_edited, true);
  assert.equal(edited.version, 2);
  resetSeedCache(env.DB);
  await env.DB._sql.exec("UPDATE knowledge_entries SET seed_version = 0");
  await seedKnowledge(env.DB);
  const after = await first(env.DB, 'SELECT * FROM knowledge_entries WHERE id = ?', row.id);
  assert.equal(after.body, 'My own eye notes.');
  const versions = await all(env.DB, 'SELECT * FROM knowledge_versions WHERE entry_id = ?', row.id);
  assert.equal(versions.length, 1);
  assert.match(versions[0].body, /almond/);
  assert.equal((await first(env.DB, 'SELECT COUNT(*) n FROM knowledge_entries')).n, SEED_ENTRIES.length);
});

test('Retrieval benchmark A–E returns relevant domains and entries', async () => {
  const env = await db();
  const top = async (q, kind = 'image') => (await retrieve(env.DB, q, { kind })).entries.map((e) => e.title);
  const A = await top('A realistic young adult Saudi woman with a Gulf aesthetic');
  assert.ok(A.includes('Nationality alone does not fix one face'), A.join(' | '));
  assert.ok(A.includes('Abaya styles'));
  assert.ok(!A.includes("Gulf men's everyday dress") || A.indexOf("Gulf men's everyday dress") > 5, 'men\'s dress is not a top match for a woman');
  const B = await top('smartphone selfie in her bedroom');
  assert.ok(B.slice(0, 3).includes('Smartphone front-camera selfie'), B.join(' | '));
  assert.ok(B.slice(0, 4).some((t) => t === 'Authentic selfie' || t === 'Smartphone and UGC look'), B.join(' | '));
  const C = await top('Saudi university campus environment');
  assert.equal(C[0], 'Saudi university environments');
  const D = await top('cinematic close-up portrait at golden hour');
  assert.ok(D.slice(0, 3).includes('Portrait lenses (85–135 mm)'));
  assert.ok(D.includes('Golden hour and blue hour'));
  const E = await retrieve(env.DB, 'multi-shot sequence: she drives to university then attends a lecture', { kind: 'video' });
  assert.ok(E.domains.some((d) => d.domain === 'continuity'));
  assert.ok(E.entries.some((e) => e.domain === 'continuity'));
  assert.ok(E.entries.some((e) => e.title === 'Car interior shots'));
  assert.deepEqual(classifyDomains('', {}).map((d) => d.domain), ['prompting']);
});

const SPEC = normalizeSpec({
  intent: 'Portrait of Noura in a campus courtyard',
  subjects: [{ name: 'Noura', age: '24', identity: { face: 'oval face, soft jawline', eyes: 'almond dark brown', skin: 'medium olive, warm undertone', hair: 'covered' },
    styling: { wardrobe: 'beige open abaya over cream blouse', accessories: 'small gold watch' }, expression: 'calm half smile' }],
  environment: { location: 'university courtyard with palms', region: 'Riyadh', time_of_day: 'late afternoon' },
  camera: { shot_size: 'medium close-up', lens: '85 mm', aperture: 'f/2' },
  lighting: { setup: 'natural sun', direction: 'from camera left', color_temperature: 'warm' },
  style: { medium: 'photograph', realism: ['natural skin texture'] },
  negatives: ['extra fingers', 'plastic skin'],
  references: [{ role: 'outfit', url: 'https://x.test/o.png' }, { role: 'identity', url: 'https://x.test/f.png' }, { role: 'location', url: 'https://x.test/l.png' }],
  aspect: '4:5',
}, { kind: 'image' }).spec;

test('Compiler: references ordered identity first, negatives only where supported, aspect fitted', () => {
  const nb = compileSpec(SPEC, 'google/gemini-3-pro-image');
  assert.deepEqual(nb.references, ['https://x.test/f.png', 'https://x.test/o.png', 'https://x.test/l.png']);
  assert.match(nb.prompt, /image 1 controls face and identity/);
  assert.match(nb.prompt, /keep the exact face and identity from the reference/);
  assert.equal(nb.negative, '', 'Nano Banana has no negative field');
  assert.match(nb.prompt, /Avoid: extra fingers, plastic skin/);
  assert.equal(nb.settings.aspect, '4:5');
  assert.match(nb.prompt, /All people shown are adults/);
  const t2i = compileSpec(SPEC, 'google/gemini-3-1-flash-image/text-to-image');
  assert.equal(t2i.references.length, 0);
  assert.ok(t2i.warnings.some((w) => /takes no reference images/.test(w)));
  assert.match(t2i.prompt, /oval face/);
  const qwen = compileSpec(SPEC, 'aliyun/qwen-image-3-0');
  assert.ok(qwen.settings.size, 'size-based model gets a size');
  assert.equal(qwen.references.length, 3);
});

test('Compiler: video durations clamp to documented ranges, frames only when supported, @Image syntax for economy', () => {
  const v = normalizeSpec({ ...SPEC, video: { duration: 40, beats: [{ t: '0-3s', action: 'she walks toward camera' }], camera_motion: 'slow dolly back' },
    references: [{ role: 'identity', url: 'https://x.test/f.png' }, { role: 'first_frame', url: 'https://x.test/ff.png' }] }, { kind: 'video' }).spec;
  const sd = compileSpec(v, 'bytedance/seedance-2-0');
  assert.equal(sd.settings.duration, 15);
  assert.ok(sd.warnings.some((w) => /4–15s/.test(w)));
  assert.equal(sd.firstFrame, 'https://x.test/ff.png');
  const sd25 = compileSpec(v, 'bytedance/seedance-2-5');
  assert.equal(sd25.firstFrame, null);
  assert.ok(sd25.references.includes('https://x.test/ff.png'), 'frame sent as reference when no frame input');
  const eco = compileSpec(v, 'bytedance/seedance-2-0-economy');
  assert.match(eco.prompt, /^References: @Image1 controls face and identity/);
  const wan22 = compileSpec(v, 'aliyun/wan2-2/text-to-video-global');
  assert.equal(wan22.settings.duration, 5);
  assert.equal(wan22.negative, 'extra fingers, plastic skin');
  assert.deepEqual(fitDuration(7, { values: [5, 10] }).seconds, 5);
  const input = jobInput(sd);
  assert.equal(input.firstFrame, 'https://x.test/ff.png');
  assert.equal(input.duration, 15);
});

test('Spec: minors are refused into adults, targeted revision changes only the asked fields', () => {
  const { spec, notes } = normalizeSpec({ subjects: [{ age: '16' }] }, { request: 'a teen girl' });
  assert.equal(spec.subjects[0].age, '21+ adult');
  assert.ok(notes.length >= 1);
  const { spec: s2, changed } = patchSpec(SPEC, { subjects: SPEC.subjects, lighting: { color_temperature: 'cool blue hour' } });
  assert.deepEqual(changed, ['lighting.color_temperature']);
  assert.equal(s2.lighting.direction, 'from camera left');
  assert.equal(s2.camera.lens, '85 mm');
  const d = draftSpec('smartphone selfie of a woman', {});
  assert.equal(d.aspect, '9:16');
  assert.match(d.photography.device, /front camera/);
  assert.match(d.camera.lens, /front lens/);
});

test('Compose: Manual mode refuses; Director mode retrieves knowledge, sends it to Grok, compiles and stores the spec', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, { [`${API}chat/completions`]: () => chatReply({ spec: { ...SPEC, subjects: [{ ...SPEC.subjects[0], age: '17' }] }, explanation: 'Warm campus portrait.' }) });
  const { data: pr } = await api('POST', '/api/projects', { title: 'Campus' });
  const pid = pr.project.id;
  const body = { project_id: pid, kind: 'image', model_id: 'google/gemini-3-pro-image', request: 'A realistic young adult Saudi woman with a Gulf aesthetic on campus' };
  const manual = await api('POST', '/api/intelligence/compose', body);
  assert.equal(manual.status, 409);
  assert.equal(calls.length, 0, 'Manual mode makes no Director call');
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
  const res = await api('POST', '/api/intelligence/compose', body);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const chat = calls.find((c) => c.url.endsWith('chat/completions'));
  assert.match(chat.body.messages[1].content, /STUDIO KNOWLEDGE/);
  assert.match(chat.body.messages[1].content, /Nationality alone does not fix one face/);
  assert.match(chat.body.messages[0].content, /Cultural Visual Researcher/);
  assert.equal(res.data.spec.subjects[0].age, '21+ adult', 'minor age corrected');
  assert.ok(res.data.compiled.prompt.length > 50);
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0, 'compose never generates');
  const stored = await api('GET', `/api/intelligence/specs/${res.data.id}`);
  assert.equal(stored.data.model_id, 'google/gemini-3-pro-image');
  const usage = await first(env.DB, "SELECT * FROM director_usage WHERE purpose = 'compose'");
  assert.equal(usage.prompt_tokens, 50);
  // Recompile for another model without a Director call.
  const n = calls.length;
  const re = await api('POST', '/api/intelligence/compile', { spec: res.data.spec, model_id: 'aliyun/wan2-7/text-to-video', seconds: 6 });
  assert.equal(re.status, 200);
  assert.equal(calls.length, n);
});

test('Critic: verified metadata checks are separated from unverified visual requirements; never auto-regenerates', () => {
  const c = critique(SPEC, 'google/gemini-3-pro-image', { content_type: 'image/png', width: 1080, height: 1350, bytes: 1000 });
  assert.ok(c.passed.every((x) => x.verified));
  assert.ok(c.uncertain.length > 5);
  assert.ok(c.uncertain.some((u) => /matches the approved identity reference/.test(u.text)));
  assert.equal(c.recommendation, 'review');
  assert.equal(c.regenerate.automatic, false);
  const bad = critique(SPEC, 'google/gemini-3-pro-image', { content_type: 'image/png', width: 1920, height: 1080, bytes: 1000 }, { checks: [{ requirement: 'Hands and fingers look natural', status: 'fail', fix: 'hide hands' }], artifacts: ['six fingers'] });
  assert.equal(bad.recommendation, 'regenerate');
  assert.ok(bad.failed.some((f) => f.by === 'director-vision' && f.verified === false));
  assert.deepEqual(bad.corrections[0].text, 'hide hands');
});

test('Feedback and preferences: decisions stored with their prompt, repeated reasons suggest a preference, scopes stay separate', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  mockICreat(t, {});
  const { data: pr } = await api('POST', '/api/projects', { title: 'P' });
  const pid = pr.project.id;
  await api('POST', '/api/feedback', { project_id: pid, decision: 'rejected', reasons: ['plastic_skin'], compiled_prompt: 'p1', model_id: 'm' });
  const second = await api('POST', '/api/feedback', { project_id: pid, decision: 'rejected', reasons: ['plastic_skin', 'nonsense'] });
  assert.equal(second.data.suggestions[0].reason, 'plastic_skin');
  assert.equal(second.data.suggestions[0].scope, 'project');
  const g = await api('POST', '/api/preferences', { scope: 'global', text: 'Warm grade' });
  const p = await api('POST', '/api/preferences', { scope: 'project', project_id: pid, text: 'Always 9:16' });
  const other = await api('POST', '/api/projects', { title: 'Q' });
  const list = await api('GET', `/api/preferences?project=${other.data.project.id}`);
  assert.deepEqual(list.data.preferences.map((x) => x.text), ['Warm grade']);
  await api('PATCH', `/api/preferences/${p.data.preference.id}`, { active: false });
  await api('DELETE', `/api/preferences/${g.data.preference.id}`);
  const fb = await api('GET', `/api/feedback?project=${pid}`);
  assert.equal(fb.data.feedback.length, 2);
  assert.deepEqual(fb.data.feedback.find((f) => f.compiled_prompt === 'p1').reasons, ['plastic_skin']);
});

test('Visual references: outside images need source and license, identity authority needs confirmation', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  mockICreat(t, {});
  const noLicense = await api('POST', '/api/visual-refs', { url: 'https://example.com/a.jpg', title: 'Majlis' });
  assert.equal(noLicense.status, 400);
  const out = await api('POST', '/api/visual-refs', { url: 'https://example.com/a.jpg', title: 'Majlis', source: 'example.com', license: 'CC BY 4.0', category: 'interior', tags: 'majlis, sofa' });
  assert.equal(out.data.ref.status, 'candidate');
  const own = await api('POST', '/api/visual-refs', { url: 'https://studio.test/media/up/me.png', title: 'Noura face', category: 'face' });
  const spoof = await api('POST', '/api/visual-refs', { url: 'https://evil.test/media/up/x.png', title: 'x' });
  assert.equal(spoof.status, 400, 'another site\'s /media/ path is not treated as owner material');
  assert.equal(own.data.ref.status, 'approved');
  assert.equal(own.data.ref.identity_authority, false);
  const refused = await api('PATCH', `/api/visual-refs/${own.data.ref.id}`, { identity_authority: true });
  assert.equal(refused.status, 400);
  const ok = await api('PATCH', `/api/visual-refs/${own.data.ref.id}`, { identity_authority: true, confirm_identity: true });
  assert.equal(ok.data.ref.identity_authority, true);
  const r = await api('POST', '/api/intelligence/retrieve', { request: 'majlis interior' });
  assert.equal(r.data.refs.length, 0, 'candidate refs are not used until approved');
  await api('PATCH', `/api/visual-refs/${out.data.ref.id}`, { status: 'approved' });
  const r2 = await api('POST', '/api/intelligence/retrieve', { request: 'majlis interior' });
  assert.equal(r2.data.refs[0].title, 'Majlis');
  assert.match(r2.data.context, /APPROVED VISUAL REFERENCES/);
});

test('Ingest: robots.txt respected, records land as drafts with provenance, overlaps flagged as conflicts', async (t) => {
  assert.equal(robotsAllows('User-agent: *\nDisallow: /private', '/private/x'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/ok', '/private/ok/1'), true);
  assert.equal(robotsAllows('', '/a'), true);
  assert.equal(htmlToText('<p>Hi&amp;<script>x</script>there</p>'), 'Hi& there');
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const page = `<html><title>Lens guide</title><body>${'<p>Portrait lenses compress the background and flatter faces. </p>'.repeat(10)}</body></html>`;
  mockICreat(t, {
    'https://blocked.test/robots.txt': () => new Response('User-agent: *\nDisallow: /', { status: 200 }),
    'https://ok.test/robots.txt': () => new Response('', { status: 404 }),
    'https://ok.test/lenses': () => new Response(page, { headers: { 'content-type': 'text/html' } }),
    [`${API}chat/completions`]: () => chatReply({ records: [
      { domain: 'photography', topic: 'lens', title: 'Portrait lenses (85–135 mm)', body: 'dupe', kind: 'fact' },
      { domain: 'photography', topic: 'lens', title: 'Telephoto portrait lenses flatter faces', body: 'Longer lenses compress perspective.', kind: 'fact', confidence: 0.9, conflicts_with: 'Wide lenses (14–35 mm)' },
      { domain: 'lighting', topic: 'x', title: 'Overcast light', body: 'Clouds act as a big softbox.', kind: 'convention' },
      { domain: 'nope', title: 'x', body: 'y' },
    ] }),
  });
  const blocked = await api('POST', '/api/knowledge/ingest', { url: 'https://blocked.test/page' });
  assert.equal(blocked.status, 422);
  assert.match(blocked.data.error, /robots/);
  const res = await api('POST', '/api/knowledge/ingest', { url: 'https://ok.test/lenses', license: 'All rights reserved (summarized)' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.entries.length, 2);
  const conflict = res.data.entries.find((e) => e.title.startsWith('Telephoto'));
  assert.equal(conflict.status, 'conflict');
  assert.ok(conflict.confidence <= 0.7, 'ingested confidence capped until reviewed');
  assert.equal(res.data.entries.find((e) => e.title === 'Overcast light').status, 'draft');
  assert.equal(res.data.source.title, 'Lens guide');
  const r = await api('POST', '/api/intelligence/retrieve', { request: 'overcast softbox light' });
  assert.ok(!r.data.entries.some((e) => e.title === 'Overcast light'), 'drafts are not retrieved before approval');
});
