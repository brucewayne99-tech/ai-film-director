// iCreat model registry.
// Source: iCreat documentation (icreat.ai/hub/docs/integration/overview, per-model pages and icreat.ai/hub/models).
// Last synchronized: 2026-12-16. iCreat does not document an endpoint that lists the models of an account.
//
// status:  ready  = adapter built from a documented request schema
//          beta   = adapter exists but part of the schema is undocumented; test before relying on it
//          listed = visible in the catalog; no adapter yet
// idSource: confirmed = model ID shown in iCreat docs; docs-url = taken from the docs page path, unconfirmed
// liveVerified is false everywhere until a real request is made from the studio (see job history).

export const SYNCED = '2026-12-16';
const DOCS = 'https://icreat.ai/hub/docs/';

const PLAYBOOKS = {
  'nano-banana': 'Natural-language brief. Order: subject and identity, wardrobe, action, setting, composition and camera, light, mood. Up to 11 references (about 6 objects and 5 portraits): say what each reference controls ("face from image 1, outfit from image 2"). For edits, state what must stay unchanged, then the change.',
  qwen: 'Put identity and framing constraints first, then scene, viewpoint, light, palette and texture. Supports 1–10 reference images; describe the role of each.',
  'gpt-image': 'Clear scene hierarchy: main subject, secondary elements, composition, materials, light, typography. Be explicit about text in image.',
  seedance: 'Temporal brief in chronological order: subject, one main action, environment, framing, camera movement, light, sound. Up to 2,000 words. With reference images, name which image controls the face and which the outfit or place. Avoid contradictory camera moves.',
  wan: 'For image-to-video, describe only what changes from the first frame: subject motion, camera motion, atmosphere. Use the negative prompt for artifacts to avoid (extra fingers, flicker, warped faces). 4–15 s.',
  minimax: 'Describe subject, action and camera with timing ("0–3 s slow push-in"). Reference images (role reference_image) anchor identity and style. 768P for drafts, 2K for finals.',
  generic: 'No dedicated playbook yet. Write subject, action, setting, camera, light and sound in plain sentences.',
};

const m = (id, name, provider, tasks, opts = {}) => ({
  id, name, provider, tasks,
  status: opts.status || 'listed',
  idSource: opts.idSource || 'docs-url',
  adapter: opts.adapter || null,
  controls: opts.controls || null,
  spicy: /spicy/i.test(name),
  docs: opts.docs || DOCS + (opts.docPath || id),
  pricing: opts.pricing || null,
  playbook: PLAYBOOKS[opts.playbook || 'generic'],
  notes: opts.notes || '',
  liveVerified: false,
});

const T2I = ['text-to-image'], EDIT = ['image-to-image', 'image-edit'], BOTH = [...T2I, ...EDIT];
const T2V = ['text-to-video'], I2V = ['image-to-video'], R2V = ['reference-to-video'];
const img = (path) => `${DOCS}image/${path}`, vid = (path) => `${DOCS}video/${path}`;

export const IMAGE_MODELS = [
  m('google/gemini-3-1-flash-image/text-to-image', 'Nano Banana 2 Text-to-Image', 'Google', T2I, { status: 'ready', idSource: 'confirmed', adapter: 'nano-banana-t2i', playbook: 'nano-banana', docs: img('google/gemini-3-1-flash-image/text-to-image') }),
  m('google/gemini-3-1-flash-image', 'Nano Banana 2', 'Google', BOTH, { status: 'ready', idSource: 'confirmed', adapter: 'nano-banana-edit', playbook: 'nano-banana', docs: img('google/gemini-3-1-flash-image') }),
  m('google/gemini-3-pro-image', 'Nano Banana Pro', 'Google', BOTH, { status: 'beta', idSource: 'confirmed', adapter: 'nano-banana-pro', playbook: 'nano-banana', docs: img('google/gemini-3-pro-image'), notes: 'Only prompt and reference images are documented; size and ratio controls are hidden.' }),
  m('google/gemini-3-pro-image/text-to-image', 'Nano Banana Pro Text-to-Image', 'Google', T2I, { docs: img('google/gemini-3-pro-image/text-to-image'), playbook: 'nano-banana' }),
  m('google/gemini-nano-banana-3', 'Nano Banana 3', 'Google', BOTH, { docs: img('google/gemini-nano-banana-3'), playbook: 'nano-banana' }),
  m('google/gemini-nano-banana-3/text-to-image', 'Nano Banana 3 Text-to-Image', 'Google', T2I, { docs: img('google/gemini-nano-banana-3/text-to-image'), playbook: 'nano-banana' }),
  m('google/gemini-nano-banana-2-1', 'Nano Banana 2.1', 'Google', BOTH, { docs: img('google/gemini-nano-banana-2-1'), playbook: 'nano-banana' }),
  m('aliyun/qwen-image-2-1-turbo', 'Qwen Image 2.1 Turbo', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', adapter: 'qwen', playbook: 'qwen', docs: img('aliyun/qwen-image-2-1-turbo'), pricing: '$0.016 per image (iCreat example)', notes: 'Message layout for images is not fully documented.' }),
  m('aliyun/qwen-image-2-1-pro', 'Qwen Image 2.1 Pro', 'Alibaba', BOTH, { status: 'beta', idSource: 'confirmed', adapter: 'qwen', playbook: 'qwen', docs: img('aliyun/qwen-image-2-1-pro'), notes: 'Message layout for images is not fully documented.' }),
  m('aliyun/qwen-image-3-0', 'Qwen Image 3.0', 'Alibaba', BOTH, { docs: img('aliyun/qwen-image-3-0'), playbook: 'qwen' }),
  m('aliyun/qwen-image-3-0-pro', 'Qwen Image 3.0 Pro', 'Alibaba', BOTH, { docs: img('aliyun/qwen-image-3-0-pro'), playbook: 'qwen' }),
  m('aliyun/qwen-image-3-0-global', 'Qwen Image 3.0 Spicy', 'Alibaba', BOTH, { docs: img('aliyun/qwen-image-3-0-global'), playbook: 'qwen' }),
  m('aliyun/qwen-image-3-0-pro-global', 'Qwen Image 3.0 Pro Spicy', 'Alibaba', BOTH, { docs: img('aliyun/qwen-image-3-0-pro-global'), playbook: 'qwen' }),
  m('openai/gpt-image-2', 'GPT Image 2', 'OpenAI', T2I, { status: 'beta', idSource: 'confirmed', adapter: 'gpt-image', playbook: 'gpt-image', docs: img('openai/gpt-image-2'), notes: 'Allowed size and quality values are not listed by iCreat.' }),
  m('openai/gpt-image-2/text-to-image', 'GPT Image 2 Text-to-Image', 'OpenAI', T2I, { docs: img('openai/gpt-image-2/text-to-image'), playbook: 'gpt-image' }),
  m('openai/gpt-image-2-economy', 'GPT Image 2 Economy', 'OpenAI', T2I, { docs: img('openai/gpt-image-2-economy'), playbook: 'gpt-image' }),
  m('openai/gpt-image-2-5-flare-economy', 'GPT Image 2.5 Flare Economy', 'OpenAI', T2I, { docs: img('openai/gpt-image-2-5-flare-economy'), playbook: 'gpt-image' }),
  m('openai/gpt-image-2-5-sunburst-economy', 'GPT Image 2.5 Sunburst Economy', 'OpenAI', T2I, { docs: img('openai/gpt-image-2-5-sunburst-economy'), playbook: 'gpt-image' }),
  m('openai/gpt-image-2-6-flare', 'GPT Image 2.6 Flare', 'OpenAI', T2I, { docs: img('openai/gpt-image-2-6-flare'), playbook: 'gpt-image' }),
  m('openai/gpt-image-2-6-sunburst', 'GPT Image 2.6 Sunburst', 'OpenAI', T2I, { docs: img('openai/gpt-image-2-6-sunburst'), playbook: 'gpt-image' }),
  m('bytedance/seedream-5.0', 'Seedream 5.0 Lite', 'ByteDance', BOTH, { idSource: 'confirmed', docs: img('bytedance/seedream-5-0'), notes: 'Size and format parameter names are not documented.' }),
  m('seedream-5.5/text-to-image', 'Seedream 5.5 Text-to-Image', 'ByteDance', T2I, { docs: img('seedream-5.5/text-to-image') }),
  m('seedream-5.5/edit', 'Seedream 5.5 Edit', 'ByteDance', EDIT, { docs: img('seedream-5.5/edit') }),
  m('seedream-5.5/text-to-image-global', 'Seedream 5.5 Text-to-Image Spicy', 'ByteDance', T2I, { docs: img('seedream-5.5/text-to-image-global') }),
  m('seedream-5.5/edit-global', 'Seedream 5.5 Edit Spicy', 'ByteDance', EDIT, { docs: img('seedream-5.5/edit-global') }),
  m('seedream-5-0-pro', 'Seedream 5.0 Pro', 'ByteDance', BOTH, { docs: img('seedream-5-0-pro') }),
  m('seedream-5.0-pro/text-to-image', 'Seedream 5.0 Pro Text-to-Image Spicy', 'ByteDance', T2I, { docs: img('seedream-5.0-pro/text-to-image') }),
  m('seedream-5.0-pro/edit', 'Seedream 5.0 Pro Edit Spicy', 'ByteDance', EDIT, { docs: img('seedream-5.0-pro/edit') }),
  m('seedream-5-0-flash-global', 'Seedream 5.0 Flash Spicy', 'ByteDance', BOTH, { docs: img('seedream-5-0-flash-global') }),
  m('hy-image-3.5-preview-global', 'Hunyuan Hy Image 3.5 Preview Spicy', 'Tencent', BOTH, { docs: img('hy-image-3.5-preview-global') }),
];

const seed25 = { adapter: 'seedance25', playbook: 'seedance' };
export const VIDEO_MODELS = [
  m('bytedance/seedance-2-5/text-to-video', 'Seedance 2.5 Text-to-Video', 'ByteDance', [...T2V, ...R2V], { status: 'ready', idSource: 'confirmed', ...seed25, docs: vid('bytedance/seedance-2-5/text-to-video') }),
  m('bytedance/seedance-2-5/image-to-video', 'Seedance 2.5 Image-to-Video', 'ByteDance', [...I2V, ...R2V], { status: 'ready', idSource: 'confirmed', ...seed25, controls: { needsImage: true }, docs: vid('bytedance/seedance-2-5/image-to-video'), notes: 'Takes 1–30 reference images (role reference_image).' }),
  m('bytedance/seedance-2-5', 'Seedance 2.5', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-5'), playbook: 'seedance' }),
  m('bytedance/seedance-2-5-economy', 'Seedance 2.5 Economy', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-5-economy'), playbook: 'seedance' }),
  m('bytedance/seedance-2-5-economy-30s', 'Seedance 2.5 Economy 30s fixed', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-5-economy-30s'), playbook: 'seedance' }),
  m('bytedance/seedance-2-5-flash', 'Seedance 2.5 Flash', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-5-flash'), playbook: 'seedance' }),
  m('bytedance/seedance-2-5-global', 'Seedance 2.5 Spicy', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-5-global'), playbook: 'seedance' }),
  m('bytedance/seedance-2-5-flash-global', 'Seedance 2.5 Flash Spicy', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-5-flash-global'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0', 'Seedance 2.0', 'ByteDance', [...T2V, ...I2V, ...R2V], { status: 'beta', adapter: 'seedance20', playbook: 'seedance', docs: vid('bytedance/seedance-2-0'), notes: 'Ratio and resolution values assumed from Seedance 2.5.' }),
  m('bytedance/seedance-2-0/text-to-video', 'Seedance 2.0 Text-to-Video', 'ByteDance', T2V, { docs: vid('bytedance/seedance-2-0/text-to-video'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0/image-to-video', 'Seedance 2.0 Image-to-Video', 'ByteDance', I2V, { docs: vid('bytedance/seedance-2-0/image-to-video'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0-fast', 'Seedance 2.0 Fast', 'ByteDance', [...T2V, ...I2V, ...R2V], { status: 'beta', idSource: 'confirmed', adapter: 'seedance20', playbook: 'seedance', docs: vid('bytedance/seedance-2-0-fast'), notes: 'Ratio and resolution values assumed from Seedance 2.5.' }),
  m('bytedance/seedance-2-0-fast/text-to-video', 'Seedance 2.0 Fast Text-to-Video', 'ByteDance', T2V, { docs: vid('bytedance/seedance-2-0-fast/text-to-video'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0-fast/image-to-video', 'Seedance 2.0 Fast Image-to-Video', 'ByteDance', I2V, { idSource: 'confirmed', docs: vid('bytedance/seedance-2-0-fast/image-to-video'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0-economy', 'Seedance 2.0 Economy', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-0-economy'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0-global', 'Seedance 2.0 Spicy', 'ByteDance', [...T2V, ...I2V], { docs: vid('bytedance/seedance-2-0-global'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0-mini', 'Seedance 2.0 Mini', 'ByteDance', [...T2V, ...I2V], { status: 'beta', idSource: 'confirmed', adapter: 'seedance20', playbook: 'seedance', docs: vid('bytedance/seedance-2-0-mini'), notes: 'Ratio and resolution values assumed from Seedance 2.5. Reference images 300–6,000 px.' }),
  m('bytedance/seedance-2-0-mini/text-to-video', 'Seedance 2.0 Mini Text-to-Video', 'ByteDance', T2V, { docs: vid('bytedance/seedance-2-0-mini/text-to-video'), playbook: 'seedance' }),
  m('bytedance/seedance-2-0-mini/image-to-video', 'Seedance 2.0 Mini Image-to-Video', 'ByteDance', I2V, { idSource: 'confirmed', docs: vid('bytedance/seedance-2-0-mini/image-to-video'), playbook: 'seedance' }),
  m('aliyun/wan2-7/text-to-video', 'Wan 2.7 Text-to-Video', 'Alibaba', T2V, { status: 'ready', idSource: 'confirmed', adapter: 'wan27', playbook: 'wan', docs: vid('aliyun/wan2-7/text-to-video') }),
  m('aliyun/wan2-7/image-to-video', 'Wan 2.7 Image-to-Video', 'Alibaba', I2V, { status: 'ready', idSource: 'confirmed', adapter: 'wan27', controls: { needsImage: true }, playbook: 'wan', docs: vid('aliyun/wan2-7/image-to-video') }),
  m('aliyun/wan2-7/text-to-video-sp', 'Wan 2.7 Text-to-Video Spicy', 'Alibaba', T2V, { status: 'ready', idSource: 'confirmed', adapter: 'wan27', playbook: 'wan', docs: vid('aliyun/wan2-7/text-to-video-sp') }),
  m('aliyun/wan2-7/image-to-video-sp', 'Wan 2.7 Image-to-Video Spicy', 'Alibaba', I2V, { status: 'ready', adapter: 'wan27', controls: { needsImage: true }, playbook: 'wan', docs: vid('aliyun/wan2-7/image-to-video-sp') }),
  m('aliyun/wan3-0/text-to-video', 'Wan 3.0 Text-to-Video', 'Alibaba', T2V, { docs: vid('aliyun/wan3-0/text-to-video'), playbook: 'wan' }),
  m('aliyun/wan3-0/image-to-video', 'Wan 3.0 Image-to-Video', 'Alibaba', I2V, { docs: vid('aliyun/wan3-0/image-to-video'), playbook: 'wan' }),
  m('aliyun/wan3-0/reference-to-video', 'Wan 3.0 Reference-to-Video', 'Alibaba', R2V, { docs: vid('aliyun/wan3-0/reference-to-video'), playbook: 'wan' }),
  m('aliyun/wan3-0/text-to-video-global', 'Wan 3.0 Text-to-Video Spicy', 'Alibaba', T2V, { docs: vid('aliyun/wan3-0/text-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan3-0/image-to-video-global', 'Wan 3.0 Image-to-Video Spicy', 'Alibaba', I2V, { docs: vid('aliyun/wan3-0/image-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan3-0/reference-to-video-global', 'Wan 3.0 Reference-to-Video Spicy', 'Alibaba', R2V, { docs: vid('aliyun/wan3-0/reference-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan3-0-prime/text-to-video', 'Wan 3.0 Prime Text-to-Video', 'Alibaba', T2V, { docs: vid('aliyun/wan3-0-prime/text-to-video'), playbook: 'wan' }),
  m('aliyun/wan3-0-prime/image-to-video', 'Wan 3.0 Prime Image-to-Video', 'Alibaba', I2V, { docs: vid('aliyun/wan3-0-prime/image-to-video'), playbook: 'wan' }),
  m('aliyun/wan3-0-prime/reference-to-video', 'Wan 3.0 Prime Reference-to-Video', 'Alibaba', R2V, { docs: vid('aliyun/wan3-0-prime/reference-to-video'), playbook: 'wan' }),
  m('aliyun/wan3-0-prime/text-to-video-global', 'Wan 3.0 Prime Text-to-Video Spicy', 'Alibaba', T2V, { docs: vid('aliyun/wan3-0-prime/text-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan3-0-prime/image-to-video-global', 'Wan 3.0 Prime Image-to-Video Spicy', 'Alibaba', I2V, { docs: vid('aliyun/wan3-0-prime/image-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan3-0-prime/reference-to-video-global', 'Wan 3.0 Prime Reference-to-Video Spicy', 'Alibaba', R2V, { docs: vid('aliyun/wan3-0-prime/reference-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan2-6/text-to-video-global', 'Wan 2.6 Text-to-Video Spicy', 'Alibaba', T2V, { docs: vid('aliyun/wan2-6/text-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan2-6/image-to-video-global', 'Wan 2.6 Image-to-Video Spicy', 'Alibaba', I2V, { docs: vid('aliyun/wan2-6/image-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan2-6/reference-to-video-global', 'Wan 2.6 Reference-to-Video Spicy', 'Alibaba', R2V, { docs: vid('aliyun/wan2-6/reference-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan2-2/text-to-video-global', 'Wan 2.2 Text-to-Video Spicy', 'Alibaba', T2V, { docs: vid('aliyun/wan2-2/text-to-video-global'), playbook: 'wan' }),
  m('aliyun/wan2-2/image-to-video-global', 'Wan 2.2 Image-to-Video Spicy', 'Alibaba', I2V, { docs: vid('aliyun/wan2-2/image-to-video-global'), playbook: 'wan' }),
  m('aliyun/happywan/text-to-video', 'HappyWan Text-to-Video', 'Alibaba', T2V, { docs: vid('aliyun/happywan/text-to-video'), notes: 'Multi-shot up to 45 s with synced audio (iCreat homepage).' }),
  m('aliyun/happywan/image-to-video', 'HappyWan Image-to-Video', 'Alibaba', I2V, { docs: vid('aliyun/happywan/image-to-video') }),
  m('aliyun/happywan/reference-to-video', 'HappyWan Reference-to-Video', 'Alibaba', R2V, { docs: vid('aliyun/happywan/reference-to-video'), notes: 'Up to 50 images, 10 videos and 10 audio clips per request (iCreat homepage).' }),
  m('aliyun/happywan/text-to-video-global', 'HappyWan Text-to-Video Spicy', 'Alibaba', T2V, { docs: vid('aliyun/happywan/text-to-video-global') }),
  m('aliyun/happywan/image-to-video-global', 'HappyWan Image-to-Video Spicy', 'Alibaba', I2V, { docs: vid('aliyun/happywan/image-to-video-global') }),
  m('aliyun/happywan/reference-to-video-global', 'HappyWan Reference-to-Video Spicy', 'Alibaba', R2V, { docs: vid('aliyun/happywan/reference-to-video-global') }),
  m('minimax/h3-video', 'MiniMax H3', 'MiniMax', [...T2V, ...I2V, ...R2V], { status: 'ready', idSource: 'confirmed', adapter: 'minimaxH3', playbook: 'minimax', docs: vid('minimax/h3-video') }),
  m('minimax/h3-video/text-to-video', 'MiniMax H3 Text-to-Video', 'MiniMax', T2V, { docs: vid('minimax/h3-video/text-to-video'), playbook: 'minimax' }),
  m('minimax/h3-video/image-to-video', 'MiniMax H3 Image-to-Video', 'MiniMax', I2V, { docs: vid('minimax/h3-video/image-to-video'), playbook: 'minimax' }),
  m('minimax/h3-video-global', 'MiniMax H3 Spicy', 'MiniMax', [...T2V, ...I2V], { docs: vid('minimax/h3-video-global'), playbook: 'minimax' }),
  m('minimax/h3-max', 'MiniMax H3 Max', 'MiniMax', [...T2V, ...I2V], { docs: vid('minimax/h3-max'), playbook: 'minimax', notes: '1080p, native audio, up to 15 s (iCreat models page).' }),
  m('minimax/h3-max-global', 'MiniMax H3 Max Spicy', 'MiniMax', [...T2V, ...I2V], { docs: vid('minimax/h3-max-global'), playbook: 'minimax', pricing: 'from $0.08 per second (iCreat pricing)' }),
  m('sand-ai/magi-2/text-to-video', 'MAGI 2 Text-to-Video', 'SandAI', T2V, { docs: vid('sand-ai/magi-2/text-to-video') }),
  m('sand-ai/magi-2/image-to-video', 'MAGI 2 Image-to-Video', 'SandAI', I2V, { docs: vid('sand-ai/magi-2/image-to-video') }),
  m('sand-ai/magi-2/reference-to-video', 'MAGI 2 Reference-to-Video', 'SandAI', R2V, { docs: vid('sand-ai/magi-2/reference-to-video') }),
  m('vidu/q4-preview', 'Vidu Q4 Preview Reference-to-Video', 'Vidu', R2V, { docs: vid('vidu/q4-preview') }),
  m('vidu/q4-preview-global', 'Vidu Q4 Preview Reference-to-Video Spicy', 'Vidu', R2V, { docs: vid('vidu/q4-preview-global') }),
  m('atlas/gemini-omni-flash/text-to-video', 'Gemini Omni Flash Text-to-Video', 'Google', T2V, { docs: vid('atlas/gemini-omni-flash/text-to-video') }),
  m('atlas/gemini-omni-flash/image-to-video', 'Gemini Omni Flash Image-to-Video', 'Google', I2V, { docs: vid('atlas/gemini-omni-flash/image-to-video') }),
  m('ali/happyhorse-1-1/text-to-video', 'HappyHorse 1.1 Text-to-Video', 'Alibaba', T2V, { docs: vid('ali/happyhorse-1-1/text-to-video') }),
  m('ali/happyhorse-1-1/image-to-video', 'HappyHorse 1.1 Image-to-Video', 'Alibaba', I2V, { docs: vid('ali/happyhorse-1-1/image-to-video') }),
  m('ali/happyhorse-1-1/reference-to-video', 'HappyHorse 1.1 Reference-to-Video', 'Alibaba', R2V, { docs: vid('ali/happyhorse-1-1/reference-to-video') }),
  m('ali/happyhorse-1-1/text-to-video-spicy', 'HappyHorse 1.1 Text-to-Video Spicy', 'Alibaba', T2V, { docs: vid('ali/happyhorse-1-1/text-to-video-spicy') }),
  m('ali/happyhorse-1-1/image-to-video-spicy', 'HappyHorse 1.1 Image-to-Video Spicy', 'Alibaba', I2V, { docs: vid('ali/happyhorse-1-1/image-to-video-spicy') }),
  m('ali/happyhorse-1-1/reference-to-video-spicy', 'HappyHorse 1.1 Reference-to-Video Spicy', 'Alibaba', R2V, { docs: vid('ali/happyhorse-1-1/reference-to-video-spicy') }),
  m('kwaivgi/kling-v3-omni', 'Kling 3.0 Omni', 'Kuaishou', [...T2V, ...I2V, ...R2V], { docs: vid('kwaivgi/kling-v3-omni') }),
  m('kwaivgi/kling-video-o1', 'Kling Video O1', 'Kuaishou', [...T2V, ...I2V], { docs: vid('kwaivgi/kling-video-o1') }),
  m('kwaivgi/kling-v3-0/text-to-video', 'Kling v3.0 Text-to-Video', 'Kuaishou', T2V, { docs: vid('kwaivgi/kling-v3-0/text-to-video') }),
  m('kwaivgi/kling-v3-0/image-to-video', 'Kling v3.0 Image-to-Video', 'Kuaishou', I2V, { docs: vid('kwaivgi/kling-v3-0/image-to-video') }),
];

const ALL = [...IMAGE_MODELS, ...VIDEO_MODELS];
const BY_ID = new Map(ALL.map((x) => [x.id, x]));
export const getModel = (id) => BY_ID.get(id) || null;
export const allModels = () => ALL;
export const usable = (task) => ALL.filter((x) => x.status !== 'listed' && (!task || x.tasks.includes(task)));
