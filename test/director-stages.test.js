import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeEnv, signIn, client, mockICreat } from './helpers.js';

const API = 'https://api.icreat.ai/v1/';
const VIDEO = 'bytedance/seedance-2-0-fast';
const chat = (obj, usage = { prompt_tokens: 1000, completion_tokens: 500 }) => ({ choices: [{ message: { content: JSON.stringify(obj) } }], usage });

async function setup(t, reply) {
  const env = makeEnv();
  const api = client(env, await signIn(env));
  let n = 0;
  const calls = mockICreat(t, {
    [`${API}chat/completions`]: (body) => chat(reply(body)),
    [`${API}task/submit/`]: () => ({ task_id: `tk${++n}` }),
  });
  const { data } = await api('POST', '/api/projects', { title: 'Staged', automation: 'manual' });
  return { env, api, calls, pid: data.project.id };
}

const episodePlan = {
  reply: 'Two scenes, four clips.',
  actions: [
    { type: 'upsert_character', name: 'Lina', description: 'Woman, 27', hair: 'long dark wavy' },
    { type: 'plan_episode', title: 'Pilot', clipSeconds: 5, modelId: VIDEO, params: { aspect: '9:16', resolution: '720p' },
      scenes: [{ title: 'Porch', location: 'Brick porch', timeOfDay: 'night', summary: 'She arrives' }, { title: 'Kitchen', location: 'Kitchen', timeOfDay: 'night' }],
      clips: [
        { scene: 1, title: 'Arrival', continuity: 'new_scene', characters: ['Lina'], prompt: 'Lina walks up the steps in the rain' },
        { scene: 1, title: 'Knock', continuity: 'continuous', characters: ['Lina'], prompt: 'She knocks twice' },
        { scene: 2, title: 'Inside', continuity: 'new_location', characters: ['Lina'], prompt: 'Warm kitchen, she dries her hair' },
        { scene: 2, title: 'Bad', continuity: 'sideways', prompt: 'x' },
      ] },
    { type: 'generate_clip', episode: 1, clip: 1 },
  ],
};

test('Stages limit which actions the Director may propose', async (t) => {
  const { api, calls, pid } = await setup(t, () => episodePlan);
  const r = await api('POST', `/api/projects/${pid}/director`, { message: 'Develop the idea', stage: 'develop' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rejected = r.data.rejected.map((x) => x.reason);
  assert.ok(rejected.some((x) => /plan_episode" is not part of this stage/.test(x)));
  assert.ok(rejected.some((x) => /generate_clip" is not part of this stage/.test(x)));
  const sys = calls.find((c) => c.url.includes('chat/completions')).body.messages;
  assert.match(sys.at(-1).content, /CURRENT STAGE: Develop the idea/);
});

test('The Director plans an episode as scenes and clips with continuity; generation waits for approval', async (t) => {
  const { api, calls, pid } = await setup(t, () => ({ ...episodePlan, actions: episodePlan.actions.map((a) => (a.type === 'plan_episode' ? { ...a, clips: a.clips.slice(0, 3) } : a)) }));
  const r = await api('POST', `/api/projects/${pid}/director`, { message: 'Plan episode 1', stage: 'auto' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 0, 'nothing is generated without approval');
  const proposals = r.data.project.proposals;
  // Approve in the order the Director proposed them (the list is newest first): characters before the episode plan.
  for (const p of [...proposals].reverse().filter((x) => x.action.type !== 'generate_clip')) await api('POST', `/api/projects/${pid}/proposals/${p.id}`, { decision: 'approve' });
  const eps = (await api('GET', `/api/projects/${pid}/episodes`)).data.episodes;
  assert.equal(eps.length, 1);
  const ep = (await api('GET', `/api/episodes/${eps[0].id}`)).data;
  assert.equal(ep.scenes.length, 2);
  assert.deepEqual(ep.clips.map((c) => c.continuity), ['new_scene', 'continuous', 'new_location']);
  assert.equal(ep.clips[0].characters.length, 1, 'characters are linked by name');
  assert.equal(ep.clips[2].scene_id, ep.scenes[1].id);
  const gen = proposals.find((x) => x.action.type === 'generate_clip');
  const res = await api('POST', `/api/projects/${pid}/proposals/${gen.id}`, { decision: 'approve' });
  assert.equal(res.data.result.status, 'applied', JSON.stringify(res.data.result));
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 1);
  const again = await api('POST', `/api/projects/${pid}/proposals/${gen.id}`, { decision: 'approve' });
  assert.equal(calls.filter((c) => c.url.includes('task/submit')).length, 1, 'approving twice never submits twice');
  assert.equal(again.data.result.status, 'applied');
});

test('Clips with an unknown continuity value are rejected with a reason; Director usage is recorded', async (t) => {
  const { env, api, pid } = await setup(t, () => episodePlan);
  const r = await api('POST', `/api/projects/${pid}/director`, { message: 'Plan', stage: 'breakdown' });
  assert.ok(r.data.rejected.some((x) => /unknown continuity "sideways"/.test(x.reason)));
  const usage = env.DB._sql.prepare('SELECT * FROM director_usage').all();
  assert.equal(usage.length, 1);
  assert.equal(usage[0].prompt_tokens, 1000);
  assert.equal(usage[0].purpose, 'director:breakdown');
});
