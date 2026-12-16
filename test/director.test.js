import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';
import { extractJson, validateResponse, buildContext } from '../src/director/core.js';

const API = 'https://api.icreat.ai/v1/';
const chatReply = (obj) => ({ choices: [{ message: { content: typeof obj === 'string' ? obj : JSON.stringify(obj) } }], usage: { total_tokens: 10 } });

const PLAN = {
  reply: 'Here is the plan.',
  questions: ['Should the ending be hopeful?'],
  actions: [
    { type: 'set_concept', title: 'Rain Door', logline: 'A stranger at the door.', genre: 'Drama' },
    { type: 'set_bible', bible: { palette: 'cold blue outside, warm amber inside' } },
    { type: 'upsert_character', name: 'Lina', description: 'Woman, 27', hair: 'long dark wavy', wardrobe: 'striped sweater' },
    { type: 'set_shots', shots: [{ id: 'SH1', seconds: 5, action: 'Lina knocks', imagePrompt: 'Lina at door', videoPrompt: 'She knocks' }, { id: 'SH2', seconds: 5, action: 'Door opens' }] },
    { type: 'generate', shotId: 'SH1', stage: 'keyframe', modelId: 'google/gemini-3-1-flash-image', prompt: 'Lina at the door, rain', useCharacterRefs: ['Lina'] },
    { type: 'generate', shotId: 'SH1', stage: 'video', modelId: 'made/up-model', prompt: 'x' },
  ],
};

async function setup(t, directorReplies, extra = {}) {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const queue = [...directorReplies];
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: () => chatReply(queue.shift()),
    [`${API}task/submit/`]: () => ({ task_id: 'tk-gen' }),
    ...extra,
  });
  const { data } = await api('POST', '/api/projects', { title: 'Test', director_model: 'deepseek-v4-flash', spicy: true });
  return { env, api, calls, id: data.project.id };
}

test('Director plan: non-billable actions auto-apply, billable ones wait, unknown models are rejected', async (t) => {
  const { api, calls, id } = await setup(t, [PLAN]);
  const res = await api('POST', `/api/projects/${id}/director`, { message: 'A woman knocks on a door in the rain.' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const chat = calls.find((c) => c.url.endsWith('chat/completions'));
  assert.equal(chat.body.model, 'deepseek-v4-flash');
  assert.match(chat.body.messages[1].content, /Spicy Mode is ON/);
  assert.match(chat.body.messages[0].content, /All characters are adults/);
  assert.equal(res.data.rejected.length, 1);
  assert.match(res.data.rejected[0].reason, /not in the catalog/);
  const p = res.data.project;
  assert.equal(p.project.title, 'Rain Door');
  assert.equal(p.shots.length, 2);
  assert.equal(p.characters[0].name, 'Lina');
  const pending = p.proposals.filter((x) => x.status === 'pending');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].action.type, 'generate');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0, 'nothing billable before approval');
});

test('Approving a generate proposal submits once, with identity references first', async (t) => {
  const { api, calls, id } = await setup(t, [PLAN]);
  const res = await api('POST', `/api/projects/${id}/director`, { message: 'go' });
  const lina = res.data.project.characters[0];
  await api('POST', `/api/characters/${lina.id}/refs`, { role: 'outfit', url: 'https://studio.test/media/up/outfit.png' });
  await api('POST', `/api/characters/${lina.id}/refs`, { role: 'face', url: 'https://studio.test/media/up/face.png', approved: true });
  const prop = res.data.project.proposals.find((x) => x.status === 'pending');
  const ok = await api('POST', `/api/projects/${id}/proposals/${prop.id}`, { decision: 'approve' });
  assert.equal(ok.data.result.status, 'applied', JSON.stringify(ok.data));
  const submit = calls.find((c) => c.url.includes('task/submit'));
  assert.deepEqual(submit.body.image.map((u) => u.split('?')[0]), ['https://studio.test/media/up/face.png', 'https://studio.test/media/up/outfit.png']);
  assert.equal(submit.body.aspect_ratio, '9:16');
  const twice = await api('POST', `/api/projects/${id}/proposals/${prop.id}`, { decision: 'approve' });
  assert.equal(twice.data.result.status, 'applied');
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 1);
});

test('Manual automation keeps every action as a proposal', async (t) => {
  const { api, id } = await setup(t, [PLAN]);
  await api('PATCH', `/api/projects/${id}`, { automation: 'manual' });
  const res = await api('POST', `/api/projects/${id}/director`, { message: 'go' });
  assert.equal(res.data.project.shots.length, 0);
  assert.equal(res.data.project.proposals.filter((p) => p.status === 'pending').length, 5);
});

test('Invalid JSON triggers exactly one repair request', async (t) => {
  const { api, calls, id } = await setup(t, ['Sure! I think {broken', { reply: 'Fixed', actions: [] }]);
  const res = await api('POST', `/api/projects/${id}/director`, { message: 'hello' });
  assert.equal(res.data.reply, 'Fixed');
  const chats = calls.filter((c) => c.url.endsWith('chat/completions'));
  assert.equal(chats.length, 2);
  assert.match(chats[1].body.messages.at(-1).content, /could not be used/);
});

test('Switching Directors keeps the project and uses the new model', async (t) => {
  const { api, calls, id } = await setup(t, [PLAN, { reply: 'Second opinion', actions: [] }]);
  await api('POST', `/api/projects/${id}/director`, { message: 'plan it' });
  await api('PATCH', `/api/projects/${id}`, { director_model: 'kimi-k3' });
  const res = await api('POST', `/api/projects/${id}/director`, { message: 'review' });
  const chats = calls.filter((c) => c.url.endsWith('chat/completions'));
  assert.equal(chats[1].body.model, 'kimi-k3');
  assert.match(chats[1].body.messages[1].content, /Rain Door/);
  assert.equal(res.data.project.shots.length, 2);
});

test('Revision update_shot changes only requested fields and keeps a version', async (t) => {
  const { api, id } = await setup(t, [PLAN, { reply: 'Slower', actions: [{ type: 'update_shot', shotId: 'SH1', changes: { movement: 'slow push-in' } }] }]);
  await api('POST', `/api/projects/${id}/director`, { message: 'plan' });
  const res = await api('POST', `/api/projects/${id}/director`, { message: 'make the camera slower in shot 1' });
  const sh1 = res.data.project.shots.find((s) => s.data.id === 'SH1');
  assert.equal(sh1.data.movement, 'slow push-in');
  assert.equal(sh1.data.action, 'Lina knocks');
  const v = await api('GET', `/api/projects/${id}/versions`);
  assert.ok(v.data.versions.some((x) => x.kind === 'shot:SH1'));
});

test('Custom Director (e.g. a Spicy LLM) can be added, tested and used with measured strategy', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: (body) => {
      if (body.tools?.[0]?.function?.name === 'ping') return { choices: [{ message: { tool_calls: [{ function: { name: 'ping', arguments: '{"value":1}' } }] } }] };
      if (body.tools) return { choices: [{ message: { tool_calls: [{ function: { name: 'director_response', arguments: JSON.stringify({ reply: 'via tools', actions: [] }) } }] } }] };
      return chatReply({ ok: true });
    },
  });
  const saved = await api('POST', '/api/directors', { model_id: 'my-spicy-llm', label: 'My Spicy LLM', params: { temperature: 0.9 } });
  assert.equal(saved.data.director.status, 'untested');
  const tested = await api('POST', '/api/directors/test', { model_id: 'my-spicy-llm' });
  assert.equal(tested.data.report.reachable, true);
  assert.equal(tested.data.director.caps.tools, true);
  const { data } = await api('POST', '/api/projects', { title: 'P', director_model: 'my-spicy-llm' });
  const res = await api('POST', `/api/projects/${data.project.id}/director`, { message: 'hi' });
  assert.equal(res.data.reply, 'via tools');
  const last = calls.at(-1);
  assert.equal(last.body.model, 'my-spicy-llm');
  assert.equal(last.body.temperature, 0.9);
  assert.equal(last.body.tool_choice.function.name, 'director_response');
});

test('Director list includes built-ins with unknown capabilities until tested', async () => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const { data } = await api('GET', '/api/directors');
  const ds = data.directors.find((d) => d.model_id === 'deepseek-v4-flash');
  assert.equal(ds.caps.tools, null);
  assert.equal(ds.status, 'untested');
});

test('extractJson handles surrounding text and braces in strings', () => {
  assert.deepEqual(extractJson('Here: {"reply":"a } b","actions":[]} done'), { reply: 'a } b', actions: [] });
});

test('validateResponse drops bad actions with reasons', () => {
  const out = validateResponse({ reply: 'x', actions: [{ type: 'hack' }, { type: 'set_shots', shots: [] }, { type: 'continuity_note', issue: 'door color' }] }, { isUsableModel: () => null });
  assert.equal(out.actions.length, 1);
  assert.equal(out.rejected.length, 2);
});

test('Spicy Mode off is stated in context', () => {
  const ctx = buildContext({ project: { title: 't', spicy: false }, characters: [], locations: [], shots: [], continuity: [], assets: [], models: [], history: [] });
  assert.match(ctx, /Spicy Mode is OFF/);
});

test('Claude Directors use the Anthropic messages endpoint with tools when tested', async (t) => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const calls = mockICreat(t, {
    [`${API}messages`]: (body) => body.tools?.[0]?.name === 'ping'
      ? { content: [{ type: 'tool_use', name: 'ping', input: { value: 1 } }] }
      : body.tools ? { content: [{ type: 'tool_use', name: 'director_response', input: { reply: 'claude via tools', actions: [] } }] }
        : { content: [{ type: 'text', text: '{"ok": true}' }] },
  });
  const tested = await api('POST', '/api/directors/test', { model_id: 'claude-sonnet-5' });
  assert.equal(tested.data.report.protocol, 'anthropic');
  assert.equal(tested.data.director.caps.tools, true);
  const { data } = await api('POST', '/api/projects', { title: 'P', director_model: 'claude-sonnet-5' });
  const res = await api('POST', `/api/projects/${data.project.id}/director`, { message: 'hi' });
  assert.equal(res.data.reply, 'claude via tools');
  const last = calls.at(-1);
  assert.equal(last.url, `${API}messages`);
  assert.match(last.body.system, /All characters are adults/);
  assert.equal(last.body.tool_choice.name, 'director_response');
});

test('Grok 4.6 is a built-in Director with documented tool calling', async () => {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  const { data } = await api('GET', '/api/directors');
  const grok = data.directors.find((d) => d.model_id === 'grok-4.6');
  assert.ok(grok);
  assert.equal(grok.caps.tools, true);
  assert.ok(data.directors.length >= 50);
});
