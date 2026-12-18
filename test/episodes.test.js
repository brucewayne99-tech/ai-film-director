import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { makeEnv, signIn, client, mockICreat, ctx } from './helpers.js';

const API = 'https://api.icreat.ai/v1/';
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 9, 9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
const MODEL = 'bytedance/seedance-2-0-fast'; // documents first_frame, last_frame and 9 reference images
const T2V = 'bytedance/seedance-2-0/text-to-video'; // no frames, no references

async function setup(t) {
  const env = makeEnv();
  const token = await signIn(env);
  const api = client(env, token);
  let n = 0;
  const calls = mockICreat(t, {
    [`${API}task/submit/`]: () => ({ task_id: `tk${++n}` }),
    [`${API}task/result`]: (b) => ({ status: 'SUCCEEDED', result: [{ url: `https://cdn.example.com/${b.task_id}.mp4` }], costUSD: 0.3 }),
    'https://cdn.example.com/': () => new Response(MP4),
  });
  const upload = async (bytes, type, purpose) => {
    const res = await worker.fetch(new Request(`https://studio.test/api/media${purpose ? `?purpose=${purpose}` : ''}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': type }, body: bytes }), env, ctx());
    return res.json();
  };
  const { data } = await api('POST', '/api/projects', { title: 'Continuity' });
  const ep = (await api('POST', `/api/projects/${data.project.id}/episodes`, { title: 'Pilot', clips: 3, clip_seconds: 5, model_id: MODEL, settings: { aspect: '9:16', resolution: '720p' } })).data;
  return { env, api, calls, upload, pid: data.project.id, ep };
}
const submitted = (calls) => calls.filter((c) => c.url.includes('task/submit')).map((c) => c.body);

test('Continuous action uses the previous clip\'s last frame; a new scene does not', async (t) => {
  const { api, calls, upload, ep } = await setup(t);
  const [c1, c2, c3] = ep.clips;
  for (const [c, p] of [[c1, 'She opens the door'], [c2, 'She steps inside'], [c3, 'Morning, the city street']]) await api('PATCH', `/api/clips/${c.id}`, { prompt: p });
  const g1 = await api('POST', `/api/clips/${c1.id}/generate`, { idemKey: 'c1' });
  await api('POST', `/api/jobs/${g1.data.job.id}/refresh`, {});
  let e = (await api('GET', `/api/episodes/${ep.episode.id}`)).data;
  const take1 = e.clips[0].current_asset;
  // Before the frame is captured, the plan says so instead of guessing.
  let plan = (await api('GET', `/api/clips/${c2.id}/plan`)).data;
  assert.equal(plan.input.firstFrame, undefined);
  assert.match(plan.notes.join(' '), /has not been captured yet/);
  // The Studio captures clip 1's last frame and uploads it.
  const frame = await upload(PNG, 'image/png', 'frame');
  assert.match(frame.key, /^frm\//);
  await api('POST', `/api/assets/${take1}/frames`, { which: 'last', url: frame.url, media_key: frame.key });
  plan = (await api('GET', `/api/clips/${c2.id}/plan`)).data;
  assert.equal(plan.input.firstFrame, frame.url);
  assert.equal(plan.firstFrameSource, 'last frame of clip 1');
  const g2 = await api('POST', `/api/clips/${c2.id}/generate`, { idemKey: 'c2' });
  const body2 = submitted(calls).at(-1);
  const ff = body2.content.find((x) => x.role === 'first_frame');
  assert.ok(ff, 'first_frame sent to iCreat');
  assert.match(ff.image_url.url, /\/media\/frm\/.+\?exp=\d+&sig=/, 'as a signed private link');
  await api('POST', `/api/jobs/${g2.data.job.id}/refresh`, {});
  // Clip 3 is a new scene: the previous last frame must not be forced into it.
  await api('PATCH', `/api/clips/${c3.id}`, { continuity: 'new_scene' });
  e = (await api('GET', `/api/episodes/${ep.episode.id}`)).data;
  await api('POST', `/api/assets/${e.clips[1].current_asset}/frames`, { which: 'last', url: frame.url, media_key: frame.key });
  plan = (await api('GET', `/api/clips/${c3.id}/plan`)).data;
  assert.equal(plan.input.firstFrame, undefined);
  assert.match(plan.notes.join(' '), /new scene/);
  // An establishing image set on the clip is used instead.
  const est = await upload(PNG, 'image/png');
  await api('PATCH', `/api/clips/${c3.id}`, { first_frame: est.url });
  plan = (await api('GET', `/api/clips/${c3.id}/plan`)).data;
  assert.equal(plan.input.firstFrame, est.url);
  assert.equal(plan.firstFrameSource, 'set on this clip');
});

test('Character references are attached identity-first when the model accepts references, and dropped with a note when it does not', async (t) => {
  const { api, calls, ep } = await setup(t);
  const lina = (await api('POST', '/api/characters', { name: 'Lina', description: 'Woman, 27' })).data.character;
  await api('POST', `/api/characters/${lina.id}/refs`, { role: 'outfit', url: 'https://studio.test/media/up/outfit.png', approved: true });
  await api('POST', `/api/characters/${lina.id}/refs`, { role: 'face', url: 'https://studio.test/media/up/face.png', approved: true });
  const [c1] = ep.clips;
  await api('PATCH', `/api/clips/${c1.id}`, { prompt: 'Lina waits', characters: [lina.id] });
  const plan = (await api('GET', `/api/clips/${c1.id}/plan`)).data;
  assert.deepEqual(plan.input.references.map((r) => r.role), ['face', 'outfit']);
  await api('POST', `/api/clips/${c1.id}/generate`, { idemKey: 'x' });
  const refs = submitted(calls).at(-1).content.filter((x) => x.role === 'reference_image');
  assert.equal(refs.length, 2);
  await api('PATCH', `/api/clips/${c1.id}`, { model_id: T2V, settings: { aspect: '9:16', resolution: '720p', duration: 5 } });
  const plan2 = (await api('GET', `/api/clips/${c1.id}/plan`)).data;
  assert.equal(plan2.input.references, undefined);
  assert.match(plan2.notes.join(' '), /does not accept reference images/);
});

test('Approved clips are locked against regeneration; reorder keeps every clip; replacing one clip leaves the others untouched', async (t) => {
  const { api, ep } = await setup(t);
  const [c1, c2, c3] = ep.clips;
  for (const c of ep.clips) await api('PATCH', `/api/clips/${c.id}`, { prompt: `clip ${c.position}` });
  for (const c of ep.clips) { const g = await api('POST', `/api/clips/${c.id}/generate`, { idemKey: `g${c.id}` }); await api('POST', `/api/jobs/${g.data.job.id}/refresh`, {}); }
  let e = (await api('GET', `/api/episodes/${ep.episode.id}`)).data;
  const before = e.clips.map((c) => c.current_asset);
  await api('PATCH', `/api/clips/${c1.id}`, { approved: true });
  const blocked = await api('POST', `/api/clips/${c1.id}/generate`, { idemKey: 'again' });
  assert.equal(blocked.status, 409);
  const editBlocked = await api('PATCH', `/api/clips/${c1.id}`, { prompt: 'changed' });
  assert.equal(editBlocked.status, 409);
  const g = await api('POST', `/api/clips/${c2.id}/generate`, { idemKey: 'replace2' });
  await api('POST', `/api/jobs/${g.data.job.id}/refresh`, {});
  e = (await api('GET', `/api/episodes/${ep.episode.id}`)).data;
  assert.equal(e.clips[0].current_asset, before[0]);
  assert.notEqual(e.clips[1].current_asset, before[1]);
  assert.equal(e.clips[2].current_asset, before[2]);
  assert.equal(e.clips[1].takes.length, 2, 'the old take is kept');
  const bad = await api('PUT', `/api/episodes/${ep.episode.id}/order`, { ids: [c3.id, c1.id] });
  assert.equal(bad.status, 400);
  e = (await api('PUT', `/api/episodes/${ep.episode.id}/order`, { ids: [c3.id, c1.id, c2.id] })).data;
  assert.deepEqual(e.clips.map((c) => c.id), [c3.id, c1.id, c2.id]);
  const s = (await api('POST', `/api/episodes/${ep.episode.id}/scenes`, { title: 'Porch', location: 'Brick porch', time_of_day: 'night' })).data;
  assert.equal(s.scenes[0].title, 'Porch');
});

test('A stitched episode file is saved as an export of that episode', async (t) => {
  const { api, upload, ep } = await setup(t);
  const bad = await api('POST', `/api/episodes/${ep.episode.id}/exports`, { media_key: 'gen/x.mp4' });
  assert.equal(bad.status, 400);
  const up = await upload(MP4, 'video/mp4');
  const e = (await api('POST', `/api/episodes/${ep.episode.id}/exports`, { media_key: up.key, url: up.url, seconds: 15, method: 'remux', clips: ep.clips.map((c) => c.id) })).data;
  assert.equal(e.exports.length, 1);
  assert.equal(e.exports[0].meta.method, 'remux');
  const hist = (await api('GET', '/api/assets?kind=export')).data.assets;
  assert.equal(hist.length, 1);
});
