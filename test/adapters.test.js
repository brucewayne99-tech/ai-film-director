import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getModel, allModels } from '../src/catalog/models.js';
import { buildPayload, controlsFor, ADAPTERS } from '../src/catalog/adapters.js';

const ref = 'https://studio.test/media/up/a.png';

test('every adapter referenced by the catalog exists', () => {
  for (const m of allModels()) if (m.adapter) assert.ok(ADAPTERS[m.adapter], m.id);
  for (const m of allModels()) if (m.status !== 'listed') assert.ok(m.adapter, m.id);
});

test('Seedance 2.5 image-to-video: content array with reference_image roles', () => {
  const body = buildPayload(getModel('bytedance/seedance-2-5/image-to-video'), { prompt: 'walk', aspect: '9:16', resolution: '720p', duration: 8, references: [{ url: ref }] });
  assert.deepEqual(body, { content: [{ type: 'text', text: 'walk' }, { type: 'image_url', image_url: { url: ref }, role: 'reference_image' }], ratio: '9:16', resolution: '720p', duration: 8, generate_audio: true, watermark: false });
  assert.throws(() => buildPayload(getModel('bytedance/seedance-2-5/image-to-video'), { prompt: 'walk', aspect: '9:16', resolution: '720p', duration: 8 }), /reference image/);
  assert.equal(buildPayload(getModel('bytedance/seedance-2-5/text-to-video'), { prompt: 'x', aspect: '16:9', resolution: '480p', duration: -1 }).duration, -1);
});

test('Wan 2.7: input/parameters layout with first frame and negative prompt', () => {
  const body = buildPayload(getModel('aliyun/wan2-7/image-to-video'), { prompt: 'turn head', negative: 'flicker', aspect: '9:16', resolution: '1080P', duration: 5, firstFrame: ref });
  assert.deepEqual(body, { input: { prompt: 'turn head', negative_prompt: 'flicker', media: [{ type: 'first_frame', url: ref }] }, parameters: { resolution: '1080P', ratio: '9:16', duration: 5, watermark: false } });
  assert.throws(() => buildPayload(getModel('aliyun/wan2-7/image-to-video'), { prompt: 'x', aspect: '9:16', resolution: '720P', duration: 5 }), /first-frame/);
  assert.throws(() => buildPayload(getModel('aliyun/wan2-7/text-to-video'), { prompt: 'x', aspect: '21:9', resolution: '720P', duration: 5 }), /Aspect ratio/);
});

test('MiniMax H3: 768P/2K and 4–15 s', () => {
  const body = buildPayload(getModel('minimax/h3-video'), { prompt: 'x', aspect: 'adaptive', resolution: '2K', duration: 15, references: [{ url: ref }] });
  assert.equal(body.resolution, '2K');
  assert.equal(body.content[1].role, 'reference_image');
  assert.throws(() => buildPayload(getModel('minimax/h3-video'), { prompt: 'x', aspect: '1:1', resolution: '720p', duration: 5 }), /Resolution/);
});

test('Nano Banana 2 text-to-image sends exactly prompt, aspect_ratio, image_size', () => {
  const body = buildPayload(getModel('google/gemini-3-1-flash-image/text-to-image'), { prompt: '  keep  my words ', aspect: '4:5', size: '4K', references: [{ url: ref }] });
  assert.deepEqual(body, { prompt: 'keep  my words', aspect_ratio: '4:5', image_size: '4K' });
});

test('Seedance 2.0 family supports first and last frame roles', () => {
  const body = buildPayload(getModel('bytedance/seedance-2-0-fast'), { prompt: 'x', aspect: '9:16', resolution: '720p', duration: 6, firstFrame: ref, lastFrame: ref });
  assert.deepEqual(body.content.slice(1).map((c) => c.role), ['first_frame', 'last_frame']);
});

test('Qwen and GPT Image adapters produce documented top-level fields', () => {
  const q = buildPayload(getModel('aliyun/qwen-image-2-1-turbo'), { prompt: 'x', aspect: '9:16', references: [{ url: ref }] });
  assert.ok(q.input && q.parameters && !q.input.parameters);
  const g = buildPayload(getModel('openai/gpt-image-2'), { prompt: 'x', aspect: '2:3' });
  assert.deepEqual(g, { prompt: 'x', size: '1024x1536', quality: 'high' });
});

test('controls for listed models are null so the UI cannot offer generation', () => {
  assert.equal(controlsFor(getModel('kwaivgi/kling-v3-omni')), null);
  assert.equal(controlsFor(getModel('aliyun/wan2-7/image-to-video')).needsImage, true);
});
