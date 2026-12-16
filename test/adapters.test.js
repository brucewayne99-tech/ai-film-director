import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getModel, allModels } from '../src/catalog/models.js';
import { buildPayload, controlsFor, FAMILIES, headersFor } from '../src/catalog/adapters.js';

const ref = 'https://studio.test/media/up/a.png';

test('every integrated model has a family, valid controls and a source', () => {
  for (const m of allModels()) {
    if (m.status === 'listed') { assert.equal(controlsFor(m), null, m.id); continue; }
    assert.ok(FAMILIES[m.family], m.id);
    assert.ok(m.source, `${m.id} must cite its source`);
    assert.notEqual(m.idSource, 'unknown', m.id);
    const c = controlsFor(m);
    for (const k of ['aspects', 'sizes', 'resolutions']) if (c[k]) assert.ok(Array.isArray(c[k]), `${m.id} ${k}`);
  }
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
  assert.equal(body.watermark, false);
});

test('Qwen Image: input.messages with separate image and text items, explicit size', () => {
  const q = buildPayload(getModel('aliyun/qwen-image-3-0'), { prompt: 'x', size: '720*1280', references: [{ url: ref }] });
  assert.deepEqual(q, { input: { messages: [{ role: 'user', content: [{ image: ref }, { text: 'x' }] }] }, parameters: { size: '720*1280', watermark: false } });
  assert.throws(() => buildPayload(getModel('aliyun/qwen-image-3-0-global'), { prompt: 'x', size: '1280*960' }), /Size/);
});

test('GPT Image 2: documented size list and quality', () => {
  const g = buildPayload(getModel('openai/gpt-image-2'), { prompt: 'x', size: '720x1280', quality: 'high', references: [{ url: ref }] });
  assert.deepEqual(g, { prompt: 'x', size: '720x1280', quality: 'high', image: [ref] });
  assert.throws(() => buildPayload(getModel('openai/gpt-image-2'), { prompt: 'x', size: '1024x1536' }), /Size/);
});

test('Seedream 5.0 Pro Edit sends images[] and requires one', () => {
  const b = buildPayload(getModel('seedream-5.0-pro/edit'), { prompt: 'x', size: '1728x2304', references: [{ url: ref }] });
  assert.deepEqual(b, { prompt: 'x', size: '1728x2304', images: [ref], watermark: false, output_format: 'png' });
  assert.throws(() => buildPayload(getModel('seedream-5.0-pro/edit'), { prompt: 'x', size: '1728x2304' }), /reference image/);
});

test('Seedance Economy: flat prompt with images[]', () => {
  const b = buildPayload(getModel('bytedance/seedance-2-5-economy'), { prompt: '@Image1 walks', aspect: '9:16', resolution: '1080p', duration: 10, references: [{ url: ref }] });
  assert.deepEqual(b, { prompt: '@Image1 walks', images: [ref], resolution: '1080p', ratio: '9:16', duration: 10, watermark: false });
});

test('Wan 3.0 reference images go in input.media with type reference_image', () => {
  const b = buildPayload(getModel('aliyun/wan3-0/image-to-video-global'), { prompt: 'x', aspect: '9:16', resolution: '480P', duration: 30, references: [{ url: ref }] });
  assert.deepEqual(b.input.media, [{ type: 'reference_image', url: ref }]);
  assert.equal(b.parameters.duration, 30);
});

test('HappyHorse I2V Spicy omits ratio (not documented)', () => {
  const b = buildPayload(getModel('ali/happyhorse-1-1/image-to-video-spicy'), { prompt: 'x', resolution: '720P', duration: 5, firstFrame: ref });
  assert.deepEqual(b.parameters, { resolution: '720P', duration: 5, watermark: false });
});

test('Kling v3.0, Wan 2.2 and Gemini Omni use their own layouts', () => {
  assert.deepEqual(buildPayload(getModel('kwaivgi/kling-v3-0/text-to-video'), { prompt: 'x', resolution: 'pro', duration: 8 }), { prompt: 'x', mode: 'pro', duration: 8 });
  assert.deepEqual(buildPayload(getModel('aliyun/wan2-2/image-to-video-global'), { prompt: 'x', resolution: '480P', firstFrame: ref }), { input: { img_url: ref, prompt: 'x' }, parameters: { resolution: '480P', watermark: false } });
  const omni = getModel('atlas/gemini-omni-flash/image-to-video');
  assert.deepEqual(buildPayload(omni, { prompt: 'x', aspect: '9:16', resolution: '720p', duration: 6, firstFrame: ref }).response_format, { type: 'video', aspect_ratio: '9:16', duration: 6, resolution: '720p' });
  assert.deepEqual(headersFor(omni), { 'X-ICREAT-AI-GROUP': 'atlas' });
});

test('Seedance 2.0 Fast Image-to-Video allows only first/last frame', () => {
  const c = controlsFor(getModel('bytedance/seedance-2-0-fast/image-to-video'));
  assert.equal(c.maxRefs, 0);
  assert.equal(c.firstFrame, true);
  assert.throws(() => buildPayload(getModel('bytedance/seedance-2-0-fast/image-to-video'), { prompt: 'x', aspect: '9:16', resolution: '720p', duration: 5 }), /first-frame/);
});

test('Prices: per-resolution tables come from model pages, list prices from the pricing table', () => {
  const sd = getModel('bytedance/seedance-2-0-fast');
  assert.equal(sd.priceTable.table['720p'], 0.132);
  assert.equal(sd.price.from, 0.039);
  assert.equal(sd.price.unit, 'second');
});

test('controls for listed models are null so the UI cannot offer generation', () => {
  assert.equal(controlsFor(getModel('kwaivgi/kling-v3-omni')), null);
  assert.equal(controlsFor(getModel('aliyun/wan2-7/image-to-video')).needsImage, true);
});

test('Owner-supplied docs: HappyWan R2V Spicy, Hy Image 3.5, Seedream 5.5 Spicy', () => {
  const hw = buildPayload(getModel('aliyun/happywan/reference-to-video-global'), { prompt: 'Image 1 walks', aspect: 'adaptive', resolution: '720P', duration: 40, references: [{ url: ref }], negative: 'ignored' });
  assert.deepEqual(hw, { input: { prompt: 'Image 1 walks', media: [{ type: 'reference_image', url: ref }] }, parameters: { resolution: '720P', ratio: 'adaptive', duration: 40, audio: true, watermark: false } });
  assert.throws(() => buildPayload(getModel('aliyun/happywan/reference-to-video-global'), { prompt: 'x', aspect: '1:1', resolution: '720P', duration: 5, firstFrame: ref, references: [{ url: ref }] }), /cannot be combined/);
  const hy = buildPayload(getModel('hy-image-3.5-preview-global'), { prompt: 'x', size: '2048x2048', references: [{ url: ref }] });
  assert.deepEqual(hy, { size: '2048x2048', messages: [{ role: 'user', content: [{ type: 'text', text: 'x' }, { type: 'image_url', image_url: { url: ref } }] }] });
  assert.deepEqual(buildPayload(getModel('seedream-5.5/text-to-image-global'), { prompt: 'x', size: '1530x2720' }), { prompt: 'x', size: '1530x2720', watermark: false, output_format: 'png' });
});

test('Custom size/ratio/resolution values pass through only when marked custom', () => {
  const m = getModel('hy-image-3.5-preview-global');
  assert.throws(() => buildPayload(m, { prompt: 'x', size: '1536x1024' }), /Size/);
  assert.equal(buildPayload(m, { prompt: 'x', size: '1536x1024', custom: true }).size, '1536x1024');
  assert.throws(() => buildPayload(m, { prompt: 'x', size: 'bad value;', custom: true }), /Size/);
  assert.throws(() => buildPayload(m, { prompt: 'x', size: '1536x1024' }), /Size/, 'custom flag does not leak to the next call');
});
