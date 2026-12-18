// Diversity library: balanced skin bands (a creative mechanism, not a claim about real populations), features chosen
// independently, no repeat of a recent face, an explicit "similar-looking" override, locked characters, and short
// requests ("a beautiful Saudi woman") filled in by the Director instead of being blocked. All offline and free:
// these tests check the words sent to the model, not what any image model would draw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';
import { SKIN_BANDS, SEEDS, CORE, wantsSimilar, ownerDescribed, pickBand, greyFor, choosePerson } from '../src/knowledge/diversity.js';
import { describe as describeText } from '../src/knowledge/contract.js';

const API = 'https://api.icreat.ai/v1/';
const IMG = 'hy-image-3.5-preview-global';
// Small seeded generator so every run is the same.
const seeded = (s = 1) => () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
const shared = (a, b) => CORE.filter((k) => a[k] && b[k] && a[k] === b[k]).length;

function series(n, { rng = seeded(7), gender = 'woman', age = 25, memory = true } = {}) {
  const recent = [], bandCounts = {}, out = [];
  for (let i = 0; i < n; i++) {
    const p = choosePerson({ gender, age, recent: memory ? recent : [], bandCounts: memory ? bandCounts : {}, rng });
    out.push(p);
    recent.unshift(p.features); recent.splice(8);
    if (p.band) bandCounts[p.band] = (bandCounts[p.band] || 0) + 1;
  }
  return out;
}

test('Skin: five equal bands; without memory each is about 20%, with project memory every 5 people use all 5', () => {
  assert.equal(SKIN_BANDS.length, 5);
  const free = series(1000, { memory: false });
  for (const b of SKIN_BANDS) {
    const share = free.filter((p) => p.band === b.key).length / free.length;
    assert.ok(share > 0.16 && share < 0.24, `${b.key}: ${share}`);
  }
  const people = series(30);
  for (let i = 0; i < 30; i += 5) assert.equal(new Set(people.slice(i, i + 5).map((p) => p.band)).size, 5, `group ${i / 5 + 1}`);
});

test('Skin is never tied to a face: every face shape appears with every skin band', () => {
  const people = series(1500, { memory: false });
  const faces = [...new Set(people.map((p) => p.features.face))];
  for (const b of SKIN_BANDS) {
    const inBand = new Set(people.filter((p) => p.band === b.key).map((p) => p.features.face));
    for (const f of faces) assert.ok(inBand.has(f), `${f} never appears with band ${b.key}`);
  }
});

test('No repeat: 20 people in a row, no two of the last 8 share 4 or more of the 8 core features', () => {
  const people = series(20);
  for (let i = 0; i < people.length; i++) {
    for (let j = Math.max(0, i - 8); j < i; j++) assert.ok(shared(people[i].features, people[j].features) < 4, `person ${i} vs ${j}`);
  }
  assert.ok(new Set(people.map((p) => CORE.map((k) => p.features[k]).join('/'))).size >= 12);
});

test('Styling does not count as a new face: makeup and hairstyle are outside the core features', () => {
  for (const k of ['mood', 'hairStyle', 'lenses', 'seed']) assert.ok(!CORE.includes(k), k);
  const a = series(1)[0].features;
  const restyled = { ...a, mood: 'bold', hairStyle: 'in a high ponytail', lenses: 'grey' };
  assert.equal(shared(a, restyled), CORE.filter((k) => a[k]).length, 'same person with new makeup and hair still counts as the same face');
});

test('Profiles are starting ideas, not templates: each sets at most 2 features and never skin', () => {
  assert.equal(SEEDS.length, 12);
  for (const s of SEEDS) {
    assert.ok(Object.keys(s.set || {}).length <= 2, s.key);
    assert.ok(!('skin' in (s.set || {})) && !('band' in (s.set || {})), s.key);
  }
});

test('No single option dominates a feature', () => {
  const people = series(1000, { memory: false });
  for (const k of ['face', 'eyeShape', 'eyeColor', 'brows', 'nose', 'lips', 'hairColor', 'texture']) {
    const counts = {};
    for (const p of people) counts[p.features[k]] = (counts[p.features[k]] || 0) + 1;
    const top = Math.max(...Object.values(counts)) / people.length;
    assert.ok(top < 0.6, `${k}: top option ${Math.round(top * 100)}%`);
    assert.ok(Object.keys(counts).length >= 3, `${k}: only ${Object.keys(counts).length} options`);
  }
});

test('Grey hair: no fixed age; a small chance that grows with age; never when the owner named a hair colour', () => {
  const rate = (age) => { const r = seeded(age); let n = 0; for (let i = 0; i < 2000; i++) if (greyFor(age, r)) n++; return n / 2000; };
  const r25 = rate(25), r40 = rate(40), r60 = rate(60);
  assert.ok(r25 > 0 && r25 < 0.1, `25: ${r25}`);
  assert.ok(r40 > r25 && r40 < 0.4, `40: ${r40}`);
  assert.ok(r60 > r40 && r60 < 0.6, `60: ${r60} (not everyone is grey at 60)`);
  const owner = ownerDescribed('a 60-year-old Saudi woman with black hair', describeText);
  const r = seeded(3);
  for (let i = 0; i < 200; i++) assert.ok(!choosePerson({ gender: 'woman', age: 60, owner, rng: r }).features.grey);
});

test('Override: "similar-looking" (English or Arabic) keeps the same natural features; styling may change', () => {
  for (const t of ['two similar-looking sisters', 'twins at a café', 'they look alike', 'بنتين متشابهات', 'نفس الملامح']) assert.ok(wantsSimilar(t), t);
  assert.ok(!wantsSimilar('a Saudi woman at a café'));
  assert.ok(wantsSimilar('x', { allow_similar: true }));
  const [first] = series(1);
  const again = choosePerson({ gender: 'woman', age: 25, recent: [first.features], similar: true, rng: seeded(99) });
  assert.equal(again.reused, true);
  for (const k of CORE) assert.equal(again.features[k], first.features[k], k);
});

test('Owner words win: features the owner described are never chosen by the library', () => {
  const owner = ownerDescribed('a Saudi woman with a round face, green eyes, a small nose and deep brown skin', describeText);
  for (const k of ['face', 'eyeColor', 'nose', 'skin']) assert.equal(owner[k], true, k);
  const r = seeded(5);
  for (let i = 0; i < 50; i++) {
    const p = choosePerson({ gender: 'woman', owner, rng: r });
    assert.ok(!p.fields.face && !p.fields.nose && !p.fields.skin && !p.band, JSON.stringify(p.fields));
    assert.doesNotMatch(p.fields.eyes || '', /\b(brown|hazel|green|black|amber|grey|blue)\b/);
  }
});

test('pickBand always takes the least-used band', () => {
  const r = seeded(1);
  assert.equal(pickBand({ A: 3, B: 3, C: 1, D: 3, E: 3 }, r).key, 'C');
  const tie = new Set(Array.from({ length: 50 }, () => pickBand({ A: 2, B: 2, C: 1, D: 1, E: 2 }, r).key));
  assert.deepEqual([...tie].sort(), ['C', 'D']);
});

// ---- Through the API (offline compose: no Director call, no generation) ------------------------------------------
async function setup(t) {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {});
  const { data } = await api('POST', '/api/projects', { title: 'Diversity' });
  const pid = data.project.id;
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
  const compose = (request, extra = {}) => api('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: IMG, request, mode: 'complete', offline: true, ...extra });
  return { env, api, calls, pid, compose };
}
const face = (r) => r.data.spec.subjects[0].identity;

test('API: "a beautiful Saudi woman" is filled in by the Director and is not blocked', async (t) => {
  const { compose, calls } = await setup(t);
  const r = await compose('a beautiful Saudi woman');
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  const id = face(r);
  for (const k of ['skin', 'eyes', 'hair', 'face']) assert.ok(id[k], `the Director added ${k}`);
  assert.match(r.data.compiled.prompt, /Saudi/);
  assert.match(r.data.compiled.prompt, /undertone/);
  const v = r.data.visual.validation;
  assert.notEqual(v.status, 'blocked', JSON.stringify(v.checks.filter((c) => c.severity === 'critical')));
  assert.ok(!v.checks.some((c) => c.code === 'label_only'), 'no "origin without features" warning once the Director described her');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0, 'nothing generated');
});

test('API: an incomplete final prompt is still flagged (only a warning, never a silent pass)', async () => {
  const { validate } = await import('../src/knowledge/validator.js');
  const { buildContract } = await import('../src/knowledge/contract.js');
  const { normalizeSpec } = await import('../src/knowledge/spec.js');
  const { getModel } = await import('../src/catalog/models.js');
  const spec = normalizeSpec({ subjects: [{ age: 'adult woman', identity: {} }] }, { kind: 'image' }).spec;
  const contract = buildContract('a beautiful Saudi woman', spec, { approvedProfiles: [] });
  const v = validate({ contract, compiled: { prompt: 'a beautiful Saudi woman in a café', model_id: IMG, playbook: getModel(IMG).playbookKey, subject_texts: [] }, spec, rules: [], request: 'a beautiful Saudi woman' });
  const lab = v.checks.find((c) => c.code === 'label_only');
  assert.ok(lab, 'the Director failed to add features: flagged');
  assert.equal(lab.severity, 'warning');
  assert.notEqual(v.status, 'blocked');
});

test('API: people in one project do not repeat; "similar-looking" reuses the face when asked', async (t) => {
  const { compose } = await setup(t);
  const people = [];
  for (let i = 0; i < 6; i++) people.push(face(await compose('a Saudi woman at a café')));
  const key = (id) => [id.face, id.eyes, id.brows, id.nose, id.lips, id.skin].join('|');
  assert.equal(new Set(people.map(key)).size, 6, 'six different faces');
  assert.equal(new Set(people.map((p) => p.skin.split(' with ')[0])).size >= 5, true, 'all five skin bands used in six people');
  const sim = await compose('a similar-looking Saudi woman at a café');
  const s = face(sim);
  assert.equal([s.face, s.brows, s.nose, s.lips].join('|'), [people.at(-1).face, people.at(-1).brows, people.at(-1).nose, people.at(-1).lips].join('|'));
  assert.match(sim.data.photography.decisions.find((d) => d.label === 'Look').why, /similar-looking/);
  const box = face(await compose('a Saudi woman at a café', { allow_similar: true }));
  assert.equal(box.nose, s.nose, 'the "allow similar" switch works the same way');
});

test('API: an approved project character keeps her saved look (story continuity)', async (t) => {
  const { api, pid, compose } = await setup(t);
  await api('POST', `/api/projects/${pid}/characters`, { name: 'Noura', description: 'oval face, small mole under the left eye' });
  const r = await compose('Noura, a Saudi woman, at a café', { answers: { who: 'Noura' } });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  assert.ok(!r.data.photography.decisions.some((d) => d.label === 'Look' && d.by === 'director'), 'no new look chosen for a saved character');
});

test('API: both regional profiles stay off by default, and the chooser works without them', async (t) => {
  const { api, compose } = await setup(t);
  const p = await api('GET', '/api/visual/profiles');
  assert.deepEqual(p.data.profiles.map((x) => [x.key, x.reviewed]).sort(), [['gulf', null], ['levant', null]]);
  const r = await compose('a Saudi man in a thobe, 40');
  assert.equal(r.status, 200);
  assert.equal(r.data.visual.contract.profile_on, false);
  assert.ok(face(r).skin && face(r).marks, 'men get skin and facial hair, no makeup');
  assert.ok(!r.data.spec.subjects[0].styling?.makeup);
});
