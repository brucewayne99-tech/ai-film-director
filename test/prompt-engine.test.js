// One prompt engine for every screen. These tests fail when a screen or route writes a generation prompt on its own
// path instead of going through src/knowledge/engine.js, so a prompt fix made once reaches every tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';

const API = 'https://api.icreat.ai/v1/';
const ROOT = new URL('..', import.meta.url).pathname;
const chatReply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 50, completion_tokens: 50, total_tokens: 100 } });
const files = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : []; });
const rel = (p) => relative(ROOT, p).replaceAll('\\', '/');
const importsOf = (src, name) => new RegExp(`import\\s*{[^}]*\\b${name}\\b[^}]*}\\s*from`).test(src);

// The engine itself and its internal steps. Nothing else may compile or anchor a prompt.
const ENGINE_FILES = ['src/knowledge/engine.js', 'src/knowledge/compose.js', 'src/knowledge/visual.js', 'src/knowledge/compiler.js',
  'src/knowledge/critic.js' /* reads the compiled prompt to review a result; never sends one */];
// Director calls allowed outside the engine, none of which sends its text to a generation model: knowledge ingest,
// the result critic, and Story to Film planning and spec/shot patches (whose specs then go through the engine).
// The Director chat's image prompts are rewritten by the engine before submit (src/director/apply.js).
const DIRECTOR_CALL_FILES = ['src/knowledge/compose.js', 'src/knowledge/ingest.js', 'src/routes/intelligence.js', 'src/production/orchestrator.js'];

test('Guard: only the prompt engine compiles or anchors a generation prompt', () => {
  const offenders = files(join(ROOT, 'src')).filter((p) => !ENGINE_FILES.includes(rel(p)))
    .filter((p) => { const s = readFileSync(p, 'utf8'); return importsOf(s, 'compileSpec') || importsOf(s, 'visualFor') || importsOf(s, 'directVisual'); })
    .map(rel);
  assert.deepEqual(offenders, [], `These files build prompts outside src/knowledge/engine.js. Use finishPrompt / compose from the engine instead: ${offenders.join(', ')}`);
});

test('Guard: no screen asks a Director for a free-written prompt', () => {
  const offenders = files(join(ROOT, 'src')).filter((p) => !DIRECTOR_CALL_FILES.includes(rel(p)))
    .filter((p) => importsOf(readFileSync(p, 'utf8'), 'directorCall')).map(rel);
  assert.deepEqual(offenders, [], `New Director call outside the allowed list: ${offenders.join(', ')}. If it writes a generation prompt, route it through the engine.`);
  const studio = readFileSync(join(ROOT, 'src/routes/studio.js'), 'utf8');
  assert.doesNotMatch(studio, /ASSIST_CONTRACT|"prompt": "the prompt for the generation model/, 'the old free-write contract is gone');
  for (const p of files(join(ROOT, 'public/js'))) {
    assert.doesNotMatch(readFileSync(p, 'utf8'), /\/api\/studio\/assist/, `${rel(p)} still calls the old free-write button`);
  }
});

const SPEC = {
  intent: 'A pastry chef plating a dessert in a small restaurant kitchen',
  subjects: [{ name: '', role: 'main', age: '30-year-old adult', identity: { face: 'oval face, light stubble', hair: 'short dark hair' }, styling: { wardrobe: 'white chef jacket' }, action: 'plating a dessert with tweezers' }],
  environment: { location: 'small restaurant kitchen, steel counters', time_of_day: 'evening service' },
  camera: { shot_size: 'medium shot', lens: '50 mm' }, lighting: { setup: 'overhead kitchen fluorescents with warm pass lamps' },
  style: { medium: 'photograph', realism: ['natural skin texture'] }, negatives: ['extra fingers'], aspect: '4:5',
};

async function setup(t) {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: () => chatReply({ spec: SPEC, explanation: 'Kitchen realism.' }),
    [`${API}task/submit/`]: () => ({ task_id: 'tk1' }),
  });
  const { data } = await api('POST', '/api/projects', { title: 'Engine' });
  const pid = data.project.id;
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
  return { env, api, calls, pid };
}

test('Picture maker "Write prompt" and Compose give the same engine prompt for the same request', async (t) => {
  const { api, calls, pid } = await setup(t);
  const body = { project_id: pid, kind: 'image', model_id: 'google/gemini-3-pro-image', request: 'a pastry chef plating dessert in a small kitchen', mode: 'director' };
  const a = await api('POST', '/api/studio/assist', body);
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const c = await api('POST', '/api/intelligence/compose', body);
  assert.equal(c.status, 200);
  assert.equal(a.data.prompt, c.data.compiled.prompt, 'both buttons use one engine');
  assert.ok(a.data.visual?.validation, 'images get the Visual Director check');
  assert.match(a.data.prompt, /chef jacket/);
  const chat = calls.filter((x) => x.url.endsWith('chat/completions'));
  assert.equal(chat.length, 2);
  assert.match(chat[0].body.messages[1].content, /STUDIO KNOWLEDGE|OWNER REQUEST/, 'assist sends the engine brief, not a free-write request');
  assert.equal(calls.filter((x) => x.url.includes('task/submit')).length, 0, 'writing a prompt never generates');
});

test('Write prompt with an empty request improves the draft through the engine; Manual Mode refuses', async (t) => {
  const { api, calls, pid } = await setup(t);
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'manual' });
  const refused = await api('POST', '/api/studio/assist', { project_id: pid, kind: 'image', model_id: 'google/gemini-3-pro-image', draft: 'chef' });
  assert.equal(refused.status, 409);
  assert.equal(calls.length, 0);
  await api('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
  const ok = await api('POST', '/api/studio/assist', { project_id: pid, kind: 'image', model_id: 'google/gemini-3-pro-image', draft: 'chef plating dessert' });
  assert.equal(ok.status, 200);
  assert.match(calls[0].body.messages[1].content, /chef plating dessert/);
});

test('Director chat images go through the engine before they are submitted', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const queue = [
    { reply: 'Plan.', actions: [
      { type: 'set_shots', shots: [{ id: 'SH1', seconds: 5, action: 'Chef plates dessert' }] },
      { type: 'generate', shotId: 'SH1', stage: 'keyframe', modelId: 'google/gemini-3-1-flash-image', prompt: 'chef plating dessert' },
    ] },
    { spec: SPEC, explanation: 'Kitchen realism.' },
  ];
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: () => chatReply(queue.shift()),
    [`${API}task/submit/`]: () => ({ task_id: 'tk1' }),
  });
  const { data } = await api('POST', '/api/projects', { title: 'Chat', director_model: 'deepseek-v4-flash' });
  const res = await api('POST', `/api/projects/${data.project.id}/director`, { message: 'go' });
  const prop = res.data.project.proposals.find((x) => x.status === 'pending');
  const ok = await api('POST', `/api/projects/${data.project.id}/proposals/${prop.id}`, { decision: 'approve' });
  assert.equal(ok.data.result.status, 'applied', JSON.stringify(ok.data));
  const submit = calls.find((c) => c.url.includes('task/submit'));
  assert.notEqual(submit.body.prompt, 'chef plating dessert', 'the raw chat text is not sent');
  assert.match(submit.body.prompt, /white chef jacket/);
  assert.match(JSON.stringify(ok.data.result), /Studio prompt engine/);
});
