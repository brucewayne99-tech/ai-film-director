// Director calls: streaming replies are assembled, a gateway 502 gets exactly one retry, and Story to Film plans
// with the project's own Director. All provider traffic is mocked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';
import { icreat } from '../src/lib/icreat.js';
import { directorCall } from '../src/director/adapter.js';
import { PLAN } from './fixtures/saudi-plan.js';

const API = 'https://api.icreat.ai/v1/';
const sse = (chunks) => new Response(chunks.map((c) => `data: ${typeof c === 'string' ? c : JSON.stringify(c)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
const grok = { model_id: 'grok-4.6', protocol: 'openai', caps: { streaming: true }, params: {} };

test('Streaming Director reply is assembled into one message with usage', async (t) => {
  const calls = mockICreat(t, { [`${API}chat/completions`]: () => sse([
    { choices: [{ delta: { content: '{"plan": {"a":' } }] }, { choices: [{ delta: { content: ' 1}}' } }] },
    { choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }, '[DONE]',
  ]) });
  const res = await directorCall(icreat({ ICREAT_API_KEY: 'k' }), grok, 'sys', [{ role: 'user', content: 'x' }], { strategy: 'text' });
  assert.deepEqual(res.read(), { plan: { a: 1 } });
  assert.equal(res.usage.completion_tokens, 5);
  assert.equal(calls[0].body.stream, true);
});

test('A gateway 502 is retried once, then reported; other errors are not retried', async (t) => {
  let n = 0;
  const calls = mockICreat(t, { [`${API}chat/completions`]: () => (++n === 1 ? new Response('error code: 502', { status: 502 }) : Response.json({ choices: [{ message: { content: '{"ok":true}' } }] })) });
  const res = await directorCall(icreat({ ICREAT_API_KEY: 'k' }), grok, 'sys', [{ role: 'user', content: 'x' }]);
  assert.deepEqual(res.read(), { ok: true });
  assert.equal(calls.length, 2);
  t.mock.restoreAll();
  const c2 = mockICreat(t, { [`${API}chat/completions`]: () => new Response('error code: 502', { status: 502 }) });
  await assert.rejects(directorCall(icreat({ ICREAT_API_KEY: 'k' }), grok, 's', []), /502/);
  assert.equal(c2.length, 2, 'only one retry');
  t.mock.restoreAll();
  const c3 = mockICreat(t, { [`${API}chat/completions`]: () => Response.json({ error: { message: 'bad key' } }, { status: 401 }) });
  await assert.rejects(directorCall(icreat({ ICREAT_API_KEY: 'k' }), grok, 's', []), /401/);
  assert.equal(c3.length, 1);
});

test('Story to Film plans with the project\'s chosen Director and never generates', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, { [`${API}chat/completions`]: () => ({ choices: [{ message: { content: JSON.stringify({ plan: PLAN, explanation: 'ok' }) } }] }) });
  const { data } = await api('POST', '/api/projects', { title: 'P' });
  const pid = data.project.id;
  await api('PUT', '/api/modes', { project_id: pid, kind: 'video', director: 'glm-5.4' });
  const p = await api('POST', '/api/productions', { project_id: pid, story: 'A woman wakes up and drives to university.', target_seconds: 20, video_model: 'bytedance/seedance-2-0-fast', image_model: 'google/gemini-3-pro-image' });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const r = await api('POST', `/api/productions/${p.data.production.id}/plan`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(calls.find((c) => c.url.includes('chat/completions')).body.model, 'glm-5.4');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0);
});

test('Story to Film video quality: chosen at creation, changeable later, fitted to the model', async (t) => {
  const { fitResolution } = await import('../src/production/orchestrator.js');
  assert.equal(fitResolution('1080p', ['480P', '720P', '1080P']).value, '1080P');
  assert.equal(fitResolution('480p', ['720p', '1080p']).value, '720p');
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {});
  const { data } = await api('POST', '/api/projects', { title: 'Q' });
  const p = await api('POST', '/api/productions', { project_id: data.project.id, story: 'A woman walks to the sea at dawn.', target_seconds: 10, video_model: 'aliyun/wan2-7/text-to-video', image_model: 'google/gemini-3-pro-image', policy: { resolution: '480p' } });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.ok(p.data.cost.resolutions.length > 1);
  const first = p.data.cost.resolution;
  assert.match(first, /480|720/i);
  const u = await api('PUT', `/api/productions/${p.data.production.id}/settings`, { resolution: '1080p' });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.match(u.data.cost.resolution, /1080/i);
  assert.equal(calls.length, 0, 'changing quality calls nothing');
});

test('References with an unpriced image model are held (nothing submitted) until the owner sets a price', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: () => ({ choices: [{ message: { content: JSON.stringify({ plan: PLAN }) } }] }),
    [`${API}task/submit/`]: () => ({ task_id: 'tk1' }),
  });
  const { data } = await api('POST', '/api/projects', { title: 'H' });
  const p = await api('POST', '/api/productions', { project_id: data.project.id, story: 'A woman wakes up and drives to university.', target_seconds: 20, video_model: 'bytedance/seedance-2-0-fast', image_model: 'hy-image-3.5-preview-global' });
  const id = p.data.production.id;
  assert.equal((await api('POST', `/api/productions/${id}/plan`, {})).status, 200);
  const r1 = await api('POST', `/api/productions/${id}/references`, { confirm: true, budget_usd: 2 });
  assert.equal(r1.data.submitted.length, 0);
  assert.equal(r1.data.held[0].reason, 'price unknown');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0, 'no paid call without a price');
  await api('PUT', '/api/pricing/hy-image-3.5-preview-global', { price: 0.05, unit: 'image' });
  const r2 = await api('POST', `/api/productions/${id}/references`, { confirm: true, budget_usd: 2 });
  assert.ok(r2.data.submitted.length >= 1, JSON.stringify(r2.data.held));
  assert.ok(r2.data.waiting.length >= 1, 'outfits wait for the approved face');
});

test('A reference refused at submission shows iCreat\'s reason, and the image model can be switched', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  mockICreat(t, {
    [`${API}chat/completions`]: () => ({ choices: [{ message: { content: JSON.stringify({ plan: PLAN }) } }] }),
    [`${API}task/submit/`]: () => Response.json({ error: { message: 'size not supported' } }, { status: 400 }),
  });
  const { data } = await api('POST', '/api/projects', { title: 'F' });
  const p = await api('POST', '/api/productions', { project_id: data.project.id, story: 'A woman wakes up and drives to university.', target_seconds: 20, video_model: 'bytedance/seedance-2-0-fast', image_model: 'google/gemini-3-pro-image' });
  const id = p.data.production.id;
  await api('POST', `/api/productions/${id}/plan`, {});
  const r = await api('POST', `/api/productions/${id}/references`, { confirm: true, budget_usd: 2 });
  const failed = r.data.refs.filter((x) => x.status === 'failed');
  assert.ok(failed.length >= 1, JSON.stringify(r.data.refs.map((x) => x.status)));
  assert.match(failed[0].note, /size not supported/);
  const u = await api('PUT', `/api/productions/${id}/settings`, { image_model: 'hy-image-3.5-preview-global' });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  assert.equal(u.data.production.image_model, 'hy-image-3.5-preview-global');
  assert.ok(u.data.refs.filter((x) => x.status !== 'approved').every((x) => x.model_id === 'hy-image-3.5-preview-global'));
});

test('Look picker: offered as options, and the chosen look becomes the main character exactly', async (t) => {
  const { planQuestions, applyAnswers } = await import('../src/knowledge/questions.js');
  const { LOOKS, BODIES } = await import('../src/knowledge/looks.js');
  const q = planQuestions('a beautiful Saudi girl, 23, in her bedroom', { mode: 'guided', max: 8 });
  const who = q.questions.find((x) => x.id === 'who');
  assert.ok(who && who.options.length >= 6, 'several looks to choose from');
  assert.ok(q.questions.find((x) => x.id === 'body')?.options.length >= 5, 'body options');
  const a = applyAnswers({ subjects: [] }, { who: who.options[0], body: q.questions.find((x) => x.id === 'body').options[2] }, { request: 'a beautiful Saudi girl' });
  assert.equal(a.spec.subjects[0].identity.face, LOOKS[0].text);
  assert.equal(a.spec.subjects[0].physique.build, BODIES[2].text);
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, { [`${API}chat/completions`]: () => ({ choices: [{ message: { content: JSON.stringify({ plan: PLAN }) } }] }) });
  const { data } = await api('POST', '/api/projects', { title: 'L' });
  const look = LOOKS[2].text, body = BODIES[4].text;
  const p = await api('POST', '/api/productions', { project_id: data.project.id, story: 'A Saudi girl, 23, wakes up and drives to university.', target_seconds: 20, video_model: 'bytedance/seedance-2-0-fast', image_model: 'google/gemini-3-pro-image', policy: { cast: { look, body } } });
  const r = await api('POST', `/api/productions/${p.data.production.id}/plan`, {});
  // The chosen look is kept word for word; the Saudi origin and the age the owner wrote are put in front of it.
  assert.ok(r.data.plan.characters[0].identity.endsWith(look));
  assert.match(r.data.plan.characters[0].identity, /^23-year-old Saudi Arabian woman/);
  assert.equal(r.data.plan.characters[0].body, body);
  assert.match(calls[0].body.messages[1].content, /MAIN CHARACTER LOOK/);
  assert.equal((await api('GET', '/api/looks')).data.looks.length, LOOKS.length);
});

test('"بنت سعودية حلوة" is understood: Gulf-aesthetic look, beauty styling, and Revise still works when the Director is down', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  let down = false;
  mockICreat(t, {
    [`${API}chat/completions`]: () => (down ? new Response('error code: 502', { status: 502 }) : { choices: [{ message: { content: JSON.stringify({ plan: PLAN }) } }] }),
  });
  const { data } = await api('POST', '/api/projects', { title: 'S' });
  const p = await api('POST', '/api/productions', { project_id: data.project.id, story: 'بنت سعودية حلوة بعمر ٢٣ تصحى من النوم وتروح الجامعة', target_seconds: 20, video_model: 'bytedance/seedance-2-0-fast', image_model: 'google/gemini-3-pro-image' });
  const id = p.data.production.id;
  const r = await api('POST', `/api/productions/${id}/plan`, {});
  assert.match(r.data.plan.characters[0].identity, /strikingly beautiful.*(kohl|glow|brows)/);
  assert.ok(r.data.events.some((e) => /Gulf|Change look/.test(e.message)));
  const face = r.data.refs.find((x) => x.kind === 'face');
  down = true;
  const rev = await api('POST', `/api/productions/${id}/references/${face.id}`, { action: 'revise', instruction: 'make her smile softly' });
  assert.equal(rev.status, 200, JSON.stringify(rev.data));
  assert.equal(rev.data.fallback, true);
  const room = r.data.refs.find((x) => x.kind === 'location');
  const rev2 = await api('POST', `/api/productions/${id}/references/${room.id}`, { action: 'revise', instruction: 'make it a girly room' });
  assert.equal(rev2.status, 200);
  assert.match(JSON.stringify(rev2.data.refs.find((x) => x.id === room.id).spec), /girly room/);
});

test('Picture maker: "a beautiful Saudi girl" gets a varied, fully described look and flattering, polished skin (not raw texture)', async () => {
  const { draftSpec } = await import('../src/knowledge/spec.js');
  const { applyAnswers } = await import('../src/knowledge/questions.js');
  const { impliedLook } = await import('../src/knowledge/looks.js');
  const { analyzeScene, directPhotography } = await import('../src/knowledge/photo.js');
  const req = 'close-up portrait of a beautiful Saudi girl';
  const base = applyAnswers(draftSpec(req, { direct: false }), {}, { request: req }).spec;
  base.subjects[0].identity.face = impliedLook(req, req).text;
  const s = directPhotography(base, analyzeScene(req, base), { seed: req }).spec;
  assert.match(s.subjects[0].identity.face, /Saudi Arabian woman with Khaleeji Arab features, .*skin with an? \w+ undertone, .*eyes/, 'the Director describes her visibly (no fixed default look)');
  assert.doesNotMatch(s.subjects[0].skin_detail, /redness|capillaries|unevenness/);
  assert.match(s.subjects[0].skin_detail, /retouch|glow|luminous|dewy|radiant|complexion|flush/);
  assert.ok(impliedLook('a man in Riyadh') === null, 'men are not given these looks');
  assert.equal(impliedLook('a woman reading'), null, 'no look without a region or beauty request');
});

test('Saudi girl in Arabic: age kept (Arabic digits), origin named, young, understood without the Director', async () => {
  const { ageFrom, impliedLook } = await import('../src/knowledge/looks.js');
  const { draftSpec } = await import('../src/knowledge/spec.js');
  const { compileSpec } = await import('../src/knowledge/compiler.js');
  assert.equal(ageFrom('بنت سعودية جميلة بعمر ال ٢٣'), 23);
  assert.equal(ageFrom('a Saudi girl, 25, at the beach'), 25);
  assert.equal(ageFrom('girl aged 18'), 21);
  const req = 'بنت سعودية جميلة بعمر ال ٢٣ سيلفي في غرفتها';
  const il = impliedLook(req, 'x');
  assert.equal(il.age, '23-year-old');
  assert.match(il.text, /beautiful 23-year-old Saudi Arabian woman with Khaleeji Arab features, /);
  assert.doesNotMatch(il.text, /hazel-green eyes with sharp black winged eyeliner/, 'Gulf signature glam is not an automatic default');
  const s = draftSpec(req, { kind: 'image' });
  assert.equal(s.subjects.length, 1, 'Arabic "بنت" is a person');
  assert.equal(s.photography.category, 'front_selfie');
  s.subjects[0].age = il.age; s.subjects[0].identity = { face: il.text };
  const prompt = compileSpec(s, 'hy-image-3.5-preview-global').prompt;
  assert.match(prompt, /of a strikingly beautiful 23-year-old Saudi/);
  assert.doesNotMatch(prompt, /[\u0600-\u06ff]/, 'no Arabic text sent to the image model');
  assert.doesNotMatch(prompt, /fine lines|wrinkle/);
});
