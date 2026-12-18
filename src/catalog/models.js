// iCreat model registry. Every entry cites where its request format came from.
// Sources: iCreat docs pages (icreat.ai/hub/docs/...), model pages (icreat.ai/hub/models/...) and the
// pricing table (icreat.ai/hub/pricing). Synchronized 2026-12-16. iCreat publishes no model-list or pricing API.
//
// status:  ready  = request format taken from the model's iCreat docs page
//          beta   = request format from the model page or partly documented; check the first result
//          listed = visible, but iCreat documents no usable request format yet, so it cannot generate
// idSource: confirmed = model ID shown by iCreat; docs-url = taken from the docs page path; unknown = not published
// liveVerified is false everywhere until a real request has been made from this Studio.

import { PRICE_TABLE, PRICES_DATE } from './prices.js';

export const SYNCED = '2026-12-16';
const DOCS = 'https://icreat.ai/hub/docs/';
const MODELS = 'https://icreat.ai/hub/models/';

const PLAYBOOKS = {
  'nano-banana': 'Natural-language brief. Order: subject and identity, wardrobe, action, setting, composition and camera, light, mood. Up to 11 references (about 6 objects and 5 portraits): say what each reference controls ("face from image 1, outfit from image 2"). For edits, state what must stay unchanged, then the change.',
  qwen: 'Put identity and framing constraints first, then scene, viewpoint, light, palette and texture. Describe the role of each reference image.',
  'gpt-image': 'Clear scene hierarchy: main subject, secondary elements, composition, materials, light, typography. Be explicit about any text in the image. Long prompts are supported.',
  seedream: 'Describe subject, scene, style and lighting. For edits, list what changes and what stays. Reference images are cited by order.',
  seedance: 'Temporal brief in chronological order: subject, one main action, environment, framing, camera movement, light, sound. With images, say which one is the first frame and which controls identity or outfit. Avoid contradictory camera moves.',
  'seedance-economy': 'Cite reference images in the prompt as @Image1, @Image2 in upload order. Then describe motion, camera and sound chronologically.',
  wan: 'Describe subject motion, camera motion and atmosphere; with a first frame, describe only what changes. Use the negative prompt for artifacts to avoid (extra fingers, flicker, warped faces).',
  happyhorse: 'Describe one continuous action with clear camera direction. Use the negative prompt for artifacts. With a first frame, describe only the motion.',
  minimax: 'Describe subject, action and camera with timing ("0–3 s slow push-in"). Reference images anchor identity and style.',
  kling: 'Describe the shot in one paragraph: subject, action, camera, light. "std" is 720p, "pro" 1080p.',
  omni: 'Describe the motion from the starting image, camera and mood. 3–10 seconds.',
  'hy-image': 'HunyuanImage is a language-model based image model: it follows long, flowing natural-language descriptions well (English or Chinese). Write one descriptive paragraph in this order: main subject and scene, style and image quality, composition and perspective, lighting and atmosphere, then technical camera details. No negative-prompt field: describe what you want instead of listing what to avoid. Reference images: say what each one controls.',
  generic: 'No dedicated playbook yet. Write subject, action, setting, camera, light and sound in plain sentences.',
};

const T2I = ['text-to-image'], EDIT = ['image-to-image', 'image-edit'], BOTH = [...T2I, ...EDIT];
const T2V = ['text-to-video'], I2V = ['image-to-video'], R2V = ['reference-to-video'];

const AR_NB = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'];
const AR_SD = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'];
const AR_MM = ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];
const AR_WAN = ['1:1', '9:16', '16:9', '3:4', '4:3'];
const GPT_SIZES = ['1024x1024', '1280x720', '720x1280', '1152x864', '864x1152', '1248x832', '832x1248', '1120x896', '896x1120', '1456x624',
  '2048x2048', '2560x1440', '1440x2560', '2304x1728', '1728x2304', '2496x1664', '1664x2496', '2240x1792', '1792x2240', '3024x1296',
  '2880x2880', '3840x2160', '2160x3840', '3264x2448', '2448x3264', '3504x2336', '2336x3504', '3200x2560', '2560x3200', '3696x1584'];
const QWEN3_SIZES = ['1024*1024', '1280*720', '720*1280', '1024*768', '768*1024', '1280*960', '960*1280', '2048*2048', '2560*1440', '1440*2560', '2048*1536', '1536*2048'];
const QWEN_SIZES = ['1024*1024', '1280*720', '720*1280', '1024*768', '768*1024', '2048*2048', '2560*1440', '1440*2560', '2048*1536', '1536*2048'];
const SEEDREAM_PRO_SIZES = ['2048x2048', '2304x1728', '1728x2304', '2496x1664', '1664x2496', '2720x1530', '1530x2720'];
const NB_SIZES = ['1K', '2K', '4K'];

const d = (min, max, allowAuto = false) => ({ min, max, allowAuto });
const UNDOC = { min: 1, max: 60, undocumented: true };

const m = (id, name, provider, tasks, o = {}) => ({
  id, name, provider, tasks,
  status: o.status || 'listed',
  idSource: o.idSource || 'docs-url',
  family: o.family || null,
  cfg: o.cfg || null,
  spicy: /spicy/i.test(name),
  docs: o.docs || `${DOCS}${tasks.some((t) => t.includes('video')) ? 'video' : 'image'}/${id}`,
  source: o.source || null,
  priceTable: o.priceTable || null,
  price: null,
  playbook: PLAYBOOKS[o.playbook || 'generic'],
  playbookKey: o.playbook || 'generic',
  notes: o.notes || '',
  liveVerified: false,
});

const nbImg = (sizesTable) => ({ by: 'size', unit: 'image', table: sizesTable, source: 'model page' });
const perSec = (table, note) => ({ by: 'resolution', unit: 'second', table, source: 'model page', note });
const flat = (amount, unit, note) => ({ by: null, unit, amount, source: 'model page', note });

export const IMAGE_MODELS = [
  m('google/gemini-3-1-flash-image/text-to-image', 'Nano Banana 2 Text-to-Image', 'Google', T2I, { status: 'ready', idSource: 'confirmed', family: 'flatImage', playbook: 'nano-banana', source: 'model page', cfg: { aspects: AR_NB, sizes: NB_SIZES, sizeField: 'image_size' } }),
  m('google/gemini-3-1-flash-image', 'Nano Banana 2', 'Google', BOTH, { status: 'ready', idSource: 'confirmed', family: 'flatImage', playbook: 'nano-banana', source: 'model page', cfg: { aspects: AR_NB, sizes: NB_SIZES, sizeField: 'image_size', maxRefs: 11 } }),
  m('google/gemini-3-pro-image', 'Nano Banana Pro', 'Google', BOTH, { status: 'ready', idSource: 'confirmed', family: 'flatImage', playbook: 'nano-banana', source: 'docs page', cfg: { aspects: AR_NB, sizes: NB_SIZES, sizeField: 'image_size', maxRefs: 11 }, priceTable: nbImg({ '1K': 0.14, '2K': 0.14, '4K': 0.24 }) }),
  m('google/gemini-3-pro-image/text-to-image', 'Nano Banana Pro Text-to-Image', 'Google', T2I, { status: 'beta', idSource: 'confirmed', family: 'flatImage', playbook: 'nano-banana', source: 'model page', cfg: { aspects: AR_NB, sizes: NB_SIZES, sizeField: 'image_size' }, priceTable: nbImg({ '1K': 0.07, '2K': 0.105, '4K': 0.14 }) }),
  m('google/gemini-nano-banana-3', 'Nano Banana 3', 'Google', BOTH, { playbook: 'nano-banana' }),
  m('google/gemini-nano-banana-3/text-to-image', 'Nano Banana 3 Text-to-Image', 'Google', T2I, { playbook: 'nano-banana' }),
  m('google/gemini-nano-banana-2-1', 'Nano Banana 2.1', 'Google', BOTH, { idSource: 'confirmed', playbook: 'nano-banana' }),
  m('aliyun/qwen-image-2-1-turbo', 'Qwen Image 2.1 Turbo', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', family: 'qwenImage', playbook: 'qwen', source: 'model page', cfg: { sizes: QWEN_SIZES, maxRefs: 10 }, notes: 'Message layout follows the documented Qwen Image 3.0 format.' }),
  m('aliyun/qwen-image-2-1-pro', 'Qwen Image 2.1 Pro', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', family: 'qwenImage', playbook: 'qwen', source: 'model page', cfg: { sizes: QWEN_SIZES, maxRefs: 10 }, notes: 'Size list taken from Qwen Image 2.1 Turbo.' }),
  m('aliyun/qwen-image-3-0', 'Qwen Image 3.0', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', family: 'qwenImage', playbook: 'qwen', source: 'model page', cfg: { sizes: QWEN3_SIZES, maxRefs: 3 }, priceTable: flat(0.03, 'image') }),
  m('aliyun/qwen-image-3-0-pro', 'Qwen Image 3.0 Pro', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', family: 'qwenImage', playbook: 'qwen', source: 'model page', cfg: { sizes: QWEN3_SIZES, maxRefs: 3 }, priceTable: { by: 'sizeTier', unit: 'image', table: { '1K': 0.04, '2K': 0.075 }, source: 'model page' } }),
  m('aliyun/qwen-image-3-0-global', 'Qwen Image 3.0 Spicy', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', family: 'qwenImage', playbook: 'qwen', source: 'model page', cfg: { sizes: QWEN_SIZES, maxRefs: 3 }, priceTable: flat(0.03, 'image'), notes: 'Reference-image maximum not stated; 3 taken from Qwen Image 3.0.' }),
  m('aliyun/qwen-image-3-0-pro-global', 'Qwen Image 3.0 Pro Spicy', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', family: 'qwenImage', playbook: 'qwen', source: 'model page', cfg: { sizes: QWEN_SIZES, maxRefs: 3 }, priceTable: { by: 'sizeTier', unit: 'image', table: { '1K': 0.04, '2K': 0.075 }, source: 'model page' }, notes: 'Reference-image maximum not stated; 3 taken from Qwen Image 3.0.' }),
  m('openai/gpt-image-2', 'GPT Image 2', 'OpenAI', BOTH, { status: 'ready', idSource: 'confirmed', family: 'flatImage', playbook: 'gpt-image', source: 'docs page', cfg: { sizes: GPT_SIZES, qualities: ['medium', 'low', 'high'], maxRefs: 16, promptMax: 32000 },
    priceTable: { by: 'gpt', unit: 'image', table: { '1K|low': 0.03, '1K|medium': 0.06, '1K|high': 0.22, '2K|low': 0.06, '2K|medium': 0.12, '2K|high': 0.44, '4K|low': 0.09, '4K|medium': 0.18, '4K|high': 0.66 }, source: 'model page' } }),
  m('openai/gpt-image-2/text-to-image', 'GPT Image 2 Text-to-Image', 'OpenAI', BOTH, { status: 'ready', idSource: 'confirmed', family: 'flatImage', playbook: 'gpt-image', source: 'docs page', cfg: { sizes: GPT_SIZES, qualities: ['medium', 'low', 'high'], maxRefs: 10, promptMax: 32000 },
    priceTable: { by: 'gpt', unit: 'image', table: { '1K|low': 0.03, '1K|medium': 0.06, '1K|high': 0.22, '2K|low': 0.06, '2K|medium': 0.12, '2K|high': 0.44, '4K|low': 0.09, '4K|medium': 0.18, '4K|high': 0.66 }, source: 'model page' } }),
  m('openai/gpt-image-2-economy', 'GPT Image 2 Economy', 'OpenAI', T2I, { playbook: 'gpt-image' }),
  m('openai/gpt-image-2-5-flare-economy', 'GPT Image 2.5 Flare Economy', 'OpenAI', BOTH, { status: 'ready', idSource: 'confirmed', family: 'flatImage', playbook: 'gpt-image', source: 'docs page', cfg: { sizes: ['1024x1024', '2048x2048', '1280x720', '2560x1440'], qualities: ['medium', 'low', 'high'], maxRefs: 10, promptMax: 32000 }, notes: 'iCreat names these 4 sizes and says other presets exist without listing them. Model page says $0.06/image; pricing table says $0.03.' }),
  m('openai/gpt-image-2-5-sunburst-economy', 'GPT Image 2.5 Sunburst Economy', 'OpenAI', BOTH, { status: 'beta', idSource: 'confirmed', family: 'flatImage', playbook: 'gpt-image', source: 'model page', cfg: { sizes: ['1024x1024', '2048x2048', '1280x720', '2560x1440'], qualities: ['medium', 'low', 'high'], maxRefs: 10, promptMax: 32000 }, notes: 'Same schema as Flare Economy.' }),
  m('openai/gpt-image-2-6-flare', 'GPT Image 2.6 Flare', 'OpenAI', T2I, { playbook: 'gpt-image' }),
  m('openai/gpt-image-2-6-sunburst', 'GPT Image 2.6 Sunburst', 'OpenAI', T2I, { playbook: 'gpt-image' }),
  m('unknown/gpt-image-2-5-flare', 'GPT Image 2.5 Flare', 'OpenAI', T2I, { idSource: 'unknown', docs: 'https://icreat.ai/hub/pricing', notes: 'Listed on the pricing page; no model ID or docs found.' }),
  m('unknown/gpt-image-2-5-sunburst', 'GPT Image 2.5 Sunburst', 'OpenAI', T2I, { idSource: 'unknown', docs: 'https://icreat.ai/hub/pricing', notes: 'Listed on the pricing page; no model ID or docs found.' }),
  m('unknown/minimax-h3-image-highspeed-edit', 'MiniMax H3 Image Highspeed Edit', 'MiniMax', EDIT, { idSource: 'unknown', docs: 'https://icreat.ai/hub/pricing', notes: 'Listed on the pricing page; no model ID or docs found.' }),
  m('bytedance/seedream-5.0', 'Seedream 5.0 Lite', 'ByteDance', BOTH, { idSource: 'confirmed', playbook: 'seedream', docs: `${DOCS}image/bytedance/seedream-5-0`, notes: 'iCreat returned errors for this docs page.' }),
  m('seedream-5.5/text-to-image', 'Seedream 5.5 Text-to-Image', 'ByteDance', T2I, { playbook: 'seedream', docs: `${DOCS}image/seedream-5.5/text-to-image` }),
  m('seedream-5.5/edit', 'Seedream 5.5 Edit', 'ByteDance', EDIT, { idSource: 'confirmed', playbook: 'seedream', docs: `${DOCS}image/seedream-5.5/edit` }),
  m('seedream-5.5/text-to-image-global', 'Seedream 5.5 Text-to-Image Spicy', 'ByteDance', T2I, { status: 'ready', idSource: 'confirmed', family: 'flatImage', playbook: 'seedream', source: 'docs page (sent by owner)', docs: `${DOCS}image/seedream-5.5/text-to-image-global`, cfg: { sizes: SEEDREAM_PRO_SIZES, promptMax: 10000, extra: { watermark: false, output_format: 'png' } } }),
  m('seedream-5.5/edit-global', 'Seedream 5.5 Edit Spicy', 'ByteDance', EDIT, { idSource: 'confirmed', playbook: 'seedream', docs: `${DOCS}image/seedream-5.5/edit-global` }),
  m('seedream-5-0-pro', 'Seedream 5.0 Pro', 'ByteDance', BOTH, { playbook: 'seedream', docs: `${DOCS}image/seedream-5-0-pro` }),
  m('seedream-5.0-pro/text-to-image', 'Seedream 5.0 Pro Text-to-Image Spicy', 'ByteDance', T2I, { status: 'beta', idSource: 'confirmed', family: 'flatImage', playbook: 'seedream', source: 'model page', docs: `${DOCS}image/seedream-5.0-pro/text-to-image`, cfg: { sizes: SEEDREAM_PRO_SIZES, promptMax: 10000, extra: { watermark: false } }, priceTable: flat(0.09, 'image'), notes: 'Reference images are mentioned but the field is not named, so they are not sent.' }),
  m('seedream-5.0-pro/edit', 'Seedream 5.0 Pro Edit Spicy', 'ByteDance', EDIT, { status: 'beta', idSource: 'confirmed', family: 'flatImage', playbook: 'seedream', source: 'model page', docs: `${DOCS}image/seedream-5.0-pro/edit`, cfg: { sizes: SEEDREAM_PRO_SIZES, promptMax: 10000, imageField: 'images', maxRefs: 10, needsRefs: true, extra: { watermark: false, output_format: 'png' } }, priceTable: flat(0.09, 'image', 'first reference free, each extra about $0.003') }),
  m('seedream-5-0-flash-global', 'Seedream 5.0 Flash Spicy', 'ByteDance', BOTH, { idSource: 'confirmed', playbook: 'seedream', docs: `${DOCS}image/seedream-5-0-flash-global`, notes: 'Page has no request schema.' }),
  m('hy-image-3.5-preview-global', 'Hunyuan Hy Image 3.5 Preview Spicy', 'Tencent', BOTH, { status: 'beta', idSource: 'confirmed', family: 'hyImage', playbook: 'hy-image', source: 'docs page (sent by owner)', docs: `${DOCS}image/hy-image-3.5-preview-global`, cfg: { sizes: ['1080x1080', '1080x1620', '1620x1080', '1080x1440', '1440x1080', '1080x1920', '2048x2048'], maxRefs: 3 }, notes: 'Size presets from the owner (2026-12-17): 1:1 1080x1080, 2:3 1080x1620, 3:2 1620x1080, 3:4 1080x1440, 4:3 1440x1080, 9:16 1080x1920, plus 2048x2048 from the docs example. iCreat rejected 1024x1024 as "not a supported preset". No 16:9 preset is known, so 16:9 uses the closest (3:2). Reference-image maximum is not stated; 3 used.' }),
];

const sd = (roles, resolutions, dur, extra = {}) => ({ family: 'contentVideo', playbook: 'seedance', cfg: { roles, resolutions, duration: dur, aspects: AR_SD, audioField: 'generate_audio', watermarkField: 'watermark', ...extra } });
const FFL = ['first_frame', 'last_frame', 'reference_image'];
const SD20 = perSec({ '480p': 0.077, '720p': 0.164, '1080p': 0.409, '4k': 0.83 }, 'with a reference video the rate differs');
const mm = (roles, extra = {}) => ({ family: 'contentVideo', playbook: 'minimax', cfg: { roles, maxImages: 9, resolutions: ['768P', '2K'], duration: d(4, 15), aspects: AR_MM, watermarkField: 'aigc_watermark', ...extra } });
const wan = (media, resolutions, dur, extra = {}) => ({ family: 'inputParamsVideo', playbook: 'wan', cfg: { media, resolutions, duration: dur, aspects: AR_WAN, ...extra } });
const W30 = perSec({ '480P': 0.05, '720P': 0.1, '1080P': 0.2 });
const W30P = perSec({ '480P': 0.068, '720P': 0.14, '1080P': 0.28 });
const HH = perSec({ '720P': 0.14, '1080P': 0.18 }, '480P price not listed');
const vid = (p) => `${DOCS}video/${p}`;

export const VIDEO_MODELS = [
  m('bytedance/seedance-2-5/text-to-video', 'Seedance 2.5 Text-to-Video', 'ByteDance', [...T2V, ...R2V], { status: 'ready', idSource: 'confirmed', source: 'docs page', ...sd(['reference_image'], ['480p', '720p'], d(4, 30, true), { maxImages: 30 }), priceTable: perSec({ '480p': 0.14, '720p': 0.303 }, 'without reference video') }),
  m('bytedance/seedance-2-5/image-to-video', 'Seedance 2.5 Image-to-Video', 'ByteDance', [...I2V, ...R2V], { status: 'ready', idSource: 'confirmed', source: 'docs page', ...sd(['reference_image'], ['480p', '720p'], d(4, 30, true), { maxImages: 30, needsImage: true }), priceTable: perSec({ '480p': 0.14, '720p': 0.303 }, 'without reference video') }),
  m('bytedance/seedance-2-5', 'Seedance 2.5', 'ByteDance', [...T2V, ...I2V, ...R2V], { status: 'beta', idSource: 'confirmed', source: 'model page', ...sd(['reference_image'], ['480p', '720p'], d(4, 30, true), { maxImages: 30 }), priceTable: perSec({ '480p': 0.14, '720p': 0.303 }, 'without reference video') }),
  m('bytedance/seedance-2-5-global', 'Seedance 2.5 Spicy', 'ByteDance', [...T2V, ...I2V, ...R2V], { status: 'beta', idSource: 'confirmed', source: 'model page', ...sd(FFL, ['480p', '720p'], d(4, 30, true), { maxImages: 9 }), priceTable: perSec({ '480p': 0.14, '720p': 0.303 }), notes: 'Image limit not stated; 9 used. Pricing mentions 1080p but the spec lists 480p/720p.' }),
  m('bytedance/seedance-2-5-flash', 'Seedance 2.5 Flash', 'ByteDance', [...T2V, ...I2V], { status: 'beta', idSource: 'confirmed', source: 'model page', ...sd(FFL, ['480p', '720p'], UNDOC, { maxImages: 9 }), priceTable: perSec({ '480p': 0.077, '720p': 0.164 }), notes: 'Duration range is not documented; iCreat will reject unsupported values.' }),
  m('bytedance/seedance-2-5-flash-global', 'Seedance 2.5 Flash Spicy', 'ByteDance', [...T2V, ...I2V], { status: 'beta', idSource: 'confirmed', source: 'model page', ...sd(FFL, ['480p', '720p'], UNDOC, { maxImages: 9 }), priceTable: perSec({ '480p': 0.077, '720p': 0.164 }), notes: 'Duration range is not documented; iCreat will reject unsupported values.' }),
  m('bytedance/seedance-2-5-economy', 'Seedance 2.5 Economy', 'ByteDance', [...T2V, ...I2V], { status: 'beta', idSource: 'confirmed', source: 'model page', family: 'economyVideo', playbook: 'seedance-economy', cfg: { aspects: AR_SD, resolutions: ['480p', '720p', '1080p'], duration: d(4, 30, true) }, priceTable: perSec({ '480p': 0.14, '720p': 0.303, '1080p': 0.606 }), notes: 'No audio switch. Cite images in the prompt as @Image1, @Image2.' }),
  m('bytedance/seedance-2-5-economy-30s', 'Seedance 2.5 Economy 30s fixed', 'ByteDance', [...T2V, ...I2V], { playbook: 'seedance' }),
  m('bytedance/seedance-2-0', 'Seedance 2.0', 'ByteDance', [...T2V, ...I2V, ...R2V], { status: 'beta', idSource: 'confirmed', source: 'model page', ...sd(FFL, ['480p', '720p', '1080p', '4k'], d(4, 15, true), { maxImages: 9 }), priceTable: SD20 }),
  m('bytedance/seedance-2-0/text-to-video', 'Seedance 2.0 Text-to-Video', 'ByteDance', T2V, { status: 'ready', idSource: 'confirmed', source: 'docs page', ...sd([], ['480p', '720p', '1080p', '4k'], d(4, 15, true)), priceTable: SD20 }),
  m('bytedance/seedance-2-0/image-to-video', 'Seedance 2.0 Image-to-Video', 'ByteDance', I2V, { status: 'beta', idSource: 'confirmed', source: 'docs page', ...sd(FFL, ['480p', '720p', '1080p', '4k'], d(4, 15, true), { maxImages: 9, needsImage: true }), priceTable: SD20, notes: 'Image roles taken from Seedance 2.0; this page does not list them.' }),
  m('bytedance/seedance-2-0-fast', 'Seedance 2.0 Fast', 'ByteDance', [...T2V, ...I2V, ...R2V], { status: 'ready', idSource: 'confirmed', source: 'docs page', ...sd(FFL, ['480p', '720p'], d(4, 15, true), { maxImages: 9 }), priceTable: perSec({ '480p': 0.062, '720p': 0.132 }) }),
  m('bytedance/seedance-2-0-fast/text-to-video', 'Seedance 2.0 Fast Text-to-Video', 'ByteDance', T2V, { status: 'ready', idSource: 'confirmed', source: 'model page', ...sd([], ['480p', '720p'], d(4, 15, true)), priceTable: perSec({ '480p': 0.062, '720p': 0.132 }) }),
  m('bytedance/seedance-2-0-fast/image-to-video', 'Seedance 2.0 Fast Image-to-Video', 'ByteDance', I2V, { status: 'ready', idSource: 'confirmed', source: 'model page', ...sd(['first_frame', 'last_frame'], ['480p', '720p'], d(4, 15, true), { maxImages: 2, needsImage: true }), priceTable: perSec({ '480p': 0.062, '720p': 0.132 }) }),
  m('bytedance/seedance-2-0-economy', 'Seedance 2.0 Economy', 'ByteDance', [...T2V, ...I2V], { status: 'beta', idSource: 'confirmed', source: 'model page', family: 'economyVideo', playbook: 'seedance-economy', cfg: { aspects: AR_SD, resolutions: ['480p', '720p'], duration: d(4, 15, true) }, priceTable: perSec({ '480p': 0.077, '720p': 0.164 }), notes: 'No audio switch. Cite images in the prompt as @Image1, @Image2.' }),
  m('bytedance/seedance-2-0-global', 'Seedance 2.0 Spicy', 'ByteDance', [...T2V, ...I2V], { status: 'beta', idSource: 'confirmed', source: 'model page', ...sd([], ['480p', '720p', '1080p', '4k'], d(4, 15, true)), priceTable: SD20, notes: 'Image inputs are not documented on this page, so only text is sent.' }),
  m('bytedance/seedance-2-0-mini', 'Seedance 2.0 Mini', 'ByteDance', [...T2V, ...R2V], { status: 'ready', idSource: 'confirmed', source: 'docs page', ...sd(['reference_image'], ['480p', '720p'], d(4, 15, true), { maxImages: 9 }), priceTable: perSec({ '480p': 0.0385, '720p': 0.082 }) }),
  m('bytedance/seedance-2-0-mini/text-to-video', 'Seedance 2.0 Mini Text-to-Video', 'ByteDance', T2V, { status: 'ready', idSource: 'confirmed', source: 'model page', ...sd([], ['480p', '720p'], d(4, 15, true)), priceTable: perSec({ '480p': 0.0385, '720p': 0.082 }) }),
  m('bytedance/seedance-2-0-mini/image-to-video', 'Seedance 2.0 Mini Image-to-Video', 'ByteDance', I2V, { status: 'ready', idSource: 'confirmed', source: 'docs page', ...sd(FFL, ['480p', '720p'], d(4, 15, true), { maxImages: 9, needsImage: true }), priceTable: perSec({ '480p': 0.0385, '720p': 0.082 }) }),
  m('minimax/h3-video', 'MiniMax H3', 'MiniMax', [...T2V, ...I2V, ...R2V], { status: 'ready', idSource: 'confirmed', source: 'docs page', ...mm(['reference_image']) }),
  m('minimax/h3-video/text-to-video', 'MiniMax H3 Text-to-Video', 'MiniMax', T2V, { status: 'beta', idSource: 'confirmed', source: 'docs page', ...mm([]), notes: 'Resolution and duration taken from the MiniMax H3 docs page.' }),
  m('minimax/h3-video/image-to-video', 'MiniMax H3 Image-to-Video', 'MiniMax', I2V, { status: 'beta', idSource: 'confirmed', source: 'docs page', ...mm(['reference_image'], { needsImage: true }), notes: 'Resolution and duration taken from the MiniMax H3 docs page.' }),
  m('minimax/h3-video-global', 'MiniMax H3 Spicy', 'MiniMax', [...T2V, ...I2V], { status: 'beta', idSource: 'confirmed', source: 'model page', ...mm(['reference_image']), priceTable: perSec({ '768P': 0.1, '2K': 0.14 }) }),
  m('minimax/h3-max', 'MiniMax H3 Max', 'MiniMax', [...T2V, ...I2V], { idSource: 'confirmed', playbook: 'minimax', priceTable: perSec({ '480P': 0.05, '768P': 0.08 }), notes: 'Requires a model-name field that iCreat does not name, and a different status endpoint.' }),
  m('minimax/h3-max-global', 'MiniMax H3 Max Spicy', 'MiniMax', [...T2V, ...I2V], { idSource: 'confirmed', playbook: 'minimax', priceTable: perSec({ '768P': 0.08 }), notes: 'Requires a top-level model field whose value is not documented.' }),
  m('sand-ai/magi-2/text-to-video', 'MAGI 2 Text-to-Video', 'SandAI', T2V),
  m('sand-ai/magi-2/image-to-video', 'MAGI 2 Image-to-Video', 'SandAI', I2V),
  m('sand-ai/magi-2/reference-to-video', 'MAGI 2 Reference-to-Video', 'SandAI', R2V),
  m('vidu/q4-preview', 'Vidu Q4 Preview Reference-to-Video', 'Vidu', R2V, { idSource: 'confirmed', priceTable: perSec({ '540p': 0.045, '720p': 0.095, '1080p': 0.12, '2K': 0.19, '4K': 0.39 }), notes: 'Field names for images, resolution and duration are not published.' }),
  m('vidu/q4-preview-global', 'Vidu Q4 Preview Reference-to-Video Spicy', 'Vidu', R2V, { idSource: 'confirmed', priceTable: perSec({ '540p': 0.045, '720p': 0.095, '1080p': 0.12, '2K': 0.19, '4K': 0.39 }), notes: 'Field names for images, resolution and duration are not published.' }),
  m('atlas/gemini-omni-flash/text-to-video', 'Gemini Omni Flash Text-to-Video', 'Google', T2V),
  m('atlas/gemini-omni-flash/image-to-video', 'Gemini Omni Flash Image-to-Video', 'Google', I2V, { status: 'beta', idSource: 'confirmed', source: 'docs page (Chinese)', family: 'omniI2V', playbook: 'omni', cfg: { aspects: ['16:9', '9:16'], resolutions: ['720p'], duration: d(3, 10) } }),
  m('aliyun/wan2-7/text-to-video', 'Wan 2.7 Text-to-Video', 'Alibaba', T2V, { status: 'ready', idSource: 'confirmed', source: 'docs page', ...wan(['first_frame'], ['720P', '1080P'], d(4, 15)) }),
  m('aliyun/wan2-7/image-to-video', 'Wan 2.7 Image-to-Video', 'Alibaba', I2V, { status: 'ready', idSource: 'confirmed', source: 'docs page', ...wan(['first_frame'], ['720P', '1080P'], d(4, 15), { needsMedia: true, maxMedia: 1 }) }),
  m('aliyun/wan2-7/text-to-video-sp', 'Wan 2.7 Text-to-Video Spicy', 'Alibaba', T2V, { status: 'ready', idSource: 'confirmed', source: 'docs page', ...wan(['first_frame'], ['720P', '1080P'], d(4, 15)) }),
  m('aliyun/wan2-7/image-to-video-sp', 'Wan 2.7 Image-to-Video Spicy', 'Alibaba', I2V, { status: 'ready', idSource: 'confirmed', source: 'model page', ...wan(['first_frame'], ['720P', '1080P'], d(4, 15), { needsMedia: true, maxMedia: 1 }), priceTable: perSec({ '720P': 0.1, '1080P': 0.15 }) }),
  ...[['', ''], ['-global', ' Spicy']].flatMap(([suf, label]) => [
    m(`aliyun/wan3-0/text-to-video${suf}`, `Wan 3.0 Text-to-Video${label}`, 'Alibaba', T2V, { status: suf ? 'ready' : 'beta', source: suf ? 'docs page' : 'model page', ...wan([], ['480P', '720P', '1080P'], d(4, 30)), priceTable: W30 }),
    m(`aliyun/wan3-0/image-to-video${suf}`, `Wan 3.0 Image-to-Video${label}`, 'Alibaba', I2V, { status: suf ? 'ready' : 'beta', source: suf ? 'docs page' : 'model page', ...wan(['reference_image'], ['480P', '720P', '1080P'], d(4, 30), { needsMedia: true, maxMedia: 10 }), priceTable: W30 }),
    m(`aliyun/wan3-0/reference-to-video${suf}`, `Wan 3.0 Reference-to-Video${label}`, 'Alibaba', R2V, { status: 'beta', source: 'model page', ...wan(['reference_image'], ['480P', '720P', '1080P'], d(4, 30), { needsMedia: true, maxMedia: 10 }), priceTable: W30, notes: 'Video and audio references are not supported in this Studio yet; image references only.' }),
    m(`aliyun/wan3-0-prime/text-to-video${suf}`, `Wan 3.0 Prime Text-to-Video${label}`, 'Alibaba', T2V, { status: suf ? 'beta' : 'ready', source: suf ? 'model page' : 'docs page', ...wan([], ['480P', '720P', '1080P'], d(4, 30)), priceTable: W30P }),
    m(`aliyun/wan3-0-prime/image-to-video${suf}`, `Wan 3.0 Prime Image-to-Video${label}`, 'Alibaba', I2V, { status: suf ? 'ready' : 'beta', source: suf ? 'docs page' : 'model page', ...wan(['reference_image'], ['480P', '720P', '1080P'], d(4, 30), { needsMedia: true, maxMedia: 10 }), priceTable: W30P }),
    m(`aliyun/wan3-0-prime/reference-to-video${suf}`, `Wan 3.0 Prime Reference-to-Video${label}`, 'Alibaba', R2V, { status: suf ? 'beta' : 'ready', source: suf ? 'model page' : 'docs page', ...wan(['reference_image'], ['480P', '720P', '1080P'], d(4, 30), { needsMedia: true, maxMedia: 10 }), priceTable: W30P }),
  ]),
  m('aliyun/wan2-6/text-to-video-global', 'Wan 2.6 Text-to-Video Spicy', 'Alibaba', T2V, { playbook: 'wan', priceTable: perSec({ '720P': 0.1, '1080P': 0.15 }), notes: 'Uses a size field whose values are not listed.' }),
  m('aliyun/wan2-6/image-to-video-global', 'Wan 2.6 Image-to-Video Spicy', 'Alibaba', I2V, { idSource: 'confirmed', playbook: 'wan' }),
  m('aliyun/wan2-6/reference-to-video-global', 'Wan 2.6 Reference-to-Video Spicy', 'Alibaba', R2V, { status: 'beta', source: 'model page', family: 'wan26R2V', playbook: 'wan', cfg: { sizes: ['1280*720', '720*1280', '1920*1080', '1080*1920'], duration: d(4, 15) }, priceTable: { by: 'sizeTier', unit: 'second', table: { '1K': 0.1, '2K': 0.15 }, source: 'model page' }, notes: 'Maximum number of references not stated; 5 used.' }),
  m('aliyun/wan2-2/text-to-video-global', 'Wan 2.2 Text-to-Video Spicy', 'Alibaba', T2V, { status: 'beta', source: 'model page', family: 'wan22T2V', playbook: 'wan', cfg: { sizes: ['1920*1080', '1080*1920', '1440*1440', '1632*1224', '1224*1632', '832*480', '480*832', '624*624'] }, priceTable: { by: 'sizeTier', unit: 'second', table: { '1K': 0.02, '2K': 0.1 }, source: 'model page' }, notes: 'Always 5 seconds.' }),
  m('aliyun/wan2-2/image-to-video-global', 'Wan 2.2 Image-to-Video Spicy', 'Alibaba', I2V, { status: 'beta', source: 'model page', family: 'wan22I2V', playbook: 'wan', cfg: { resolutions: ['480P', '1080P'] }, priceTable: perSec({ '480P': 0.02, '1080P': 0.1 }), notes: 'Always 5 seconds.' }),
  ...[['', ''], ['-spicy', ' Spicy']].flatMap(([suf, label]) => [
    m(`ali/happyhorse-1-1/text-to-video${suf}`, `HappyHorse 1.1 Text-to-Video${label}`, 'Alibaba', T2V, { status: suf ? 'beta' : 'ready', source: suf ? 'model page' : 'docs page (Chinese)', ...wan([], ['720P', '1080P'], d(4, 15)), playbook: 'happyhorse', priceTable: HH }),
    m(`ali/happyhorse-1-1/image-to-video${suf}`, `HappyHorse 1.1 Image-to-Video${label}`, 'Alibaba', I2V, { status: suf ? 'beta' : 'ready', source: suf ? 'model page' : 'docs page', ...wan(['first_frame'], ['720P', '1080P'], d(4, 15), { needsMedia: true, maxMedia: 1, ...(suf ? { aspects: [] } : {}) }), playbook: 'happyhorse', priceTable: HH }),
    m(`ali/happyhorse-1-1/reference-to-video${suf}`, `HappyHorse 1.1 Reference-to-Video${label}`, 'Alibaba', R2V, { status: 'beta', source: 'model page', ...wan(['reference_image'], ['480P', '720P', '1080P'], d(4, 15), { needsMedia: true, maxMedia: 9 }), playbook: 'happyhorse', priceTable: HH }),
  ]),
  m('aliyun/happywan/text-to-video', 'HappyWan Text to Video', 'Alibaba', T2V, { notes: 'Docs for this version were not found; the Spicy version is integrated.' }),
  m('aliyun/happywan/image-to-video', 'HappyWan Image to Video', 'Alibaba', I2V),
  m('aliyun/happywan/reference-to-video', 'HappyWan Reference to Video', 'Alibaba', R2V, { notes: 'Send its docs page to integrate it like the Spicy version.' }),
  m('aliyun/happywan/text-to-video-global', 'HappyWan Text to Video Spicy', 'Alibaba', T2V, { status: 'beta', idSource: 'confirmed', source: 'docs page (sent by owner)', ...wan([], ['480P', '720P', '1080P'], d(4, 45), { aspects: [...AR_WAN, '21:9', 'adaptive'] }), notes: 'Resolution, ratio and duration values are not listed on this page; values from HappyWan Reference to Video Spicy are used.' }),
  m('aliyun/happywan/image-to-video-global', 'HappyWan Image to Video Spicy', 'Alibaba', I2V, { notes: 'Send its docs page to integrate it.' }),
  m('aliyun/happywan/reference-to-video-global', 'HappyWan Reference to Video Spicy', 'Alibaba', [...R2V, ...I2V, ...T2V], { status: 'ready', idSource: 'confirmed', source: 'docs page (sent by owner)', ...wan(['first_frame', 'last_frame', 'reference_image'], ['480P', '720P', '1080P'], d(4, 45), { aspects: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], maxMedia: 50, audioParam: 'audio', negative: false, framesExclusive: true }), notes: 'Up to 45 s. First/last frames and reference images cannot be mixed. Cite references in the prompt as "Image 1", "Image 2".' }),
  m('kwaivgi/kling-v3-0/text-to-video', 'Kling v3.0 Text-to-Video', 'Kuaishou', T2V, { status: 'ready', idSource: 'confirmed', source: 'docs page (Chinese)', family: 'klingT2V', playbook: 'kling', cfg: { resolutions: ['std', 'pro', '4k'], duration: d(4, 15) }, priceTable: perSec({ std: 0.084, pro: 0.112, '4k': 0.42 }), notes: 'No audio. std = 720p, pro = 1080p.' }),
  m('kwaivgi/kling-v3-0/image-to-video', 'Kling v3.0 Image-to-Video', 'Kuaishou', I2V, { playbook: 'kling' }),
  m('kwaivgi/kling-v3-omni', 'Kling 3.0 Omni', 'Kuaishou', [...T2V, ...I2V, ...R2V], { idSource: 'confirmed', playbook: 'kling', priceTable: perSec({ std: 0.084, pro: 0.112 }), notes: 'Duration is a string with no documented range, so it is not integrated yet.' }),
  m('kwaivgi/kling-video-o1', 'Kling Video O1', 'Kuaishou', [...T2V, ...I2V], { idSource: 'confirmed', playbook: 'kling', priceTable: perSec({ std: 0.084, pro: 0.112 }), notes: 'Duration is a string with no documented range, so it is not integrated yet.' }),
];

// Attach the pricing-table entry (list and "from" price) by model name.
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const PRICE_BY_NAME = new Map(Object.entries(PRICE_TABLE).map(([k, v]) => [norm(k), v]));
const ALL = [...IMAGE_MODELS, ...VIDEO_MODELS].map((x) => {
  const p = PRICE_BY_NAME.get(norm(x.name));
  return { ...x, price: p ? { ...p, source: 'https://icreat.ai/hub/pricing', date: PRICES_DATE } : null };
});
const BY_ID = new Map(ALL.map((x) => [x.id, x]));
export const getModel = (id) => BY_ID.get(id) || null;
export const allModels = () => ALL;
export const usable = (task) => ALL.filter((x) => x.status !== 'listed' && (!task || x.tasks.includes(task)));
