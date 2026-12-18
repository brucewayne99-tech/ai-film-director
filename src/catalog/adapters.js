import { bad, oneOf, str } from '../lib/http.js';
import { checkMediaUrl } from '../lib/urls.js';

// Payload builders, one per request-schema family documented by iCreat. Each model in models.js
// picks a family and supplies its documented values (cfg). The UI only shows controls that cfg declares.
// Nothing here rewrites or extends the prompt.

const urls = (list, max) => (Array.isArray(list) ? list : []).filter((r) => r && r.url).map((r) => checkMediaUrl(r.url)).slice(0, max ?? 100);

function prompt(input, max = 8000) {
  const p = String(input.prompt ?? '').trim();
  if (!p) throw bad('Write a prompt');
  if (p.length > max) throw bad(`Prompt is too long for this model (max ${max} characters)`);
  return p;
}
// Qwen Image experimental options (Alibaba API names). Not documented by iCreat: only sent when the input asks for
// them explicitly (benchmark probe), so ordinary requests are unchanged.
function qwenOptions(input) {
  const o = input.qwen_options;
  if (!o || typeof o !== 'object') return {};
  return { ...(typeof o.prompt_extend === 'boolean' && { prompt_extend: o.prompt_extend }), ...(o.negative_prompt && { negative_prompt: str(o.negative_prompt, 500) }) };
}
// The owner can type a custom value for any size, ratio or resolution; iCreat then decides if it is valid.
let customAllowed = false;
function pick(v, list, label) {
  if (list.includes(v)) return v;
  if (customAllowed && /^[\w.*:x×-]{1,24}$/.test(String(v ?? ''))) return String(v).replace('×', 'x');
  throw bad(`${label} must be one of: ${list.join(', ')}`);
}
function duration(input, d) {
  if (d.fixed) return d.fixed;
  const n = Number(input.duration);
  if (d.allowAuto && n === -1) return -1;
  if (d.values) { if (!d.values.includes(n)) throw bad(`Duration must be one of: ${d.values.join(', ')} seconds`); return n; }
  if (!Number.isInteger(n) || n < d.min || n > d.max) throw bad(`Duration must be ${d.min}–${d.max} seconds${d.allowAuto ? ' (or auto)' : ''}`);
  return n;
}

export const FAMILIES = {
  // Flat image body: prompt + optional aspect/size/quality + optional reference URL list.
  flatImage: {
    kind: 'image',
    controls: (c) => ({ aspects: c.aspects || [], sizes: c.sizes || [], qualities: c.qualities || [], maxRefs: c.maxRefs || 0, needsRefs: Boolean(c.needsRefs) }),
    build(input, c) {
      const body = { prompt: prompt(input, c.promptMax || 8192) };
      if (c.aspects?.length) body[c.aspectField || 'aspect_ratio'] = pick(input.aspect, c.aspects, 'Aspect ratio');
      if (c.sizes?.length) body[c.sizeField || 'size'] = pick(input.size, c.sizes, 'Size');
      if (c.qualities?.length) body[c.qualityField || 'quality'] = oneOf(input.quality, c.qualities, c.qualities[0]);
      const refs = urls(input.references, c.maxRefs || 0);
      if (c.needsRefs && !refs.length) throw bad('This model needs at least one reference image');
      if (refs.length) body[c.imageField || 'image'] = refs;
      return { ...body, ...(c.extra || {}) };
    },
  },
  // Qwen Image: input.messages[{role:user, content:[{image}..., {text}]}] + parameters{size, watermark}.
  qwenImage: {
    kind: 'image',
    controls: (c) => ({ sizes: c.sizes, maxRefs: c.maxRefs || 0 }),
    build(input, c) {
      const images = urls(input.references, c.maxRefs || 0);
      return {
        input: { messages: [{ role: 'user', content: [...images.map((image) => ({ image })), { text: prompt(input, 6000) }] }] },
        parameters: { size: pick(input.size, c.sizes, 'Size'), watermark: false, ...qwenOptions(input) },
      };
    },
  },
  // content[] video (Seedance, MiniMax H3): text item + image_url items with roles.
  contentVideo: {
    kind: 'video',
    controls: (c) => ({
      aspects: c.aspects, resolutions: c.resolutions, duration: c.duration, audio: Boolean(c.audioField),
      firstFrame: c.roles.includes('first_frame'), lastFrame: c.roles.includes('last_frame'),
      maxRefs: c.roles.includes('reference_image') ? c.maxImages : 0, needsImage: Boolean(c.needsImage),
    }),
    build(input, c) {
      const items = [];
      const img = (url, role) => ({ type: 'image_url', image_url: { url: checkMediaUrl(url) }, role });
      if (input.firstFrame && c.roles.includes('first_frame')) items.push(img(input.firstFrame, 'first_frame'));
      if (input.lastFrame && c.roles.includes('last_frame')) items.push(img(input.lastFrame, 'last_frame'));
      if (c.roles.includes('reference_image')) for (const url of urls(input.references)) items.push(img(url, 'reference_image'));
      if (c.maxImages != null && items.length > c.maxImages) throw bad(`At most ${c.maxImages} images for this model`);
      if (c.needsImage && !items.length) throw bad(c.roles.includes('reference_image') ? 'Add at least one reference image' : 'Choose a first-frame image');
      const body = {
        content: [{ type: 'text', text: prompt(input, 12000) }, ...items],
        [c.ratioField || 'ratio']: pick(input.aspect, c.aspects, 'Aspect ratio'),
        resolution: pick(input.resolution, c.resolutions, 'Resolution'),
        duration: duration(input, c.duration),
      };
      if (c.audioField) body[c.audioField] = input.audio !== false;
      if (c.watermarkField) body[c.watermarkField] = false;
      return body;
    },
  },
  // input{prompt, negative_prompt, media[{type,url}]} + parameters{resolution, ratio, duration, watermark} (Wan 2.7/3.0, HappyHorse).
  inputParamsVideo: {
    kind: 'video',
    controls: (c) => ({
      aspects: c.aspects || [], resolutions: c.resolutions, duration: c.duration, negative: true,
      firstFrame: c.media.includes('first_frame'), lastFrame: c.media.includes('last_frame'), audio: Boolean(c.audioParam),
      maxRefs: c.media.includes('reference_image') ? (c.maxMedia ?? 10) : 0, needsImage: Boolean(c.needsMedia), negative: c.negative !== false,
    }),
    build(input, c) {
      const media = [];
      if (input.firstFrame && c.media.includes('first_frame')) media.push({ type: 'first_frame', url: checkMediaUrl(input.firstFrame) });
      if (input.lastFrame && c.media.includes('last_frame')) media.push({ type: 'last_frame', url: checkMediaUrl(input.lastFrame) });
      const frames = media.length;
      if (c.media.includes('reference_image')) for (const url of urls(input.references)) media.push({ type: 'reference_image', url });
      if (c.framesExclusive && frames && media.length > frames) throw bad('First/last frames cannot be combined with reference images for this model');
      if (c.maxMedia != null && media.length > c.maxMedia) throw bad(`At most ${c.maxMedia} images for this model`);
      if (c.needsMedia && !media.length) throw bad(c.media.includes('first_frame') ? 'Choose a first-frame image' : 'Add at least one reference image');
      const negative = c.negative === false ? '' : str(input.negative, 2000);
      const parameters = { resolution: pick(input.resolution, c.resolutions, 'Resolution') };
      if (c.aspects?.length) parameters.ratio = pick(input.aspect, c.aspects, 'Aspect ratio');
      parameters.duration = duration(input, c.duration);
      if (c.audioParam) parameters[c.audioParam] = input.audio !== false;
      parameters.watermark = false;
      return { input: { prompt: prompt(input, 5000), ...(negative && { negative_prompt: negative }), ...(media.length && { media }) }, parameters };
    },
  },
  // Seedance Economy: flat prompt + images[] (cited as @Image1 in the prompt) + resolution/ratio/duration.
  economyVideo: {
    kind: 'video',
    controls: (c) => ({ aspects: c.aspects, resolutions: c.resolutions, duration: c.duration, maxRefs: 9 }),
    build(input, c) {
      const images = urls(input.references, 9);
      return { prompt: prompt(input, 12000), ...(images.length && { images }), resolution: pick(input.resolution, c.resolutions, 'Resolution'), ratio: pick(input.aspect, c.aspects, 'Aspect ratio'), duration: duration(input, c.duration), watermark: false };
    },
  },
  // Hunyuan Hy Image: flat {size, messages:[{role:user, content:[{type:text,text},{type:image_url,image_url:{url}}]}]}.
  hyImage: {
    kind: 'image',
    controls: (c) => ({ sizes: c.sizes, maxRefs: c.maxRefs || 0 }),
    build(input, c) {
      const images = urls(input.references, c.maxRefs || 0);
      return { size: pick(input.size, c.sizes, 'Size'), messages: [{ role: 'user', content: [{ type: 'text', text: prompt(input, 8000) }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] }] };
    },
  },
  // Kling v3.0 text-to-video: prompt, mode (std 720p / pro 1080p / 4k), integer duration.
  klingT2V: {
    kind: 'video',
    controls: (c) => ({ resolutions: c.resolutions, duration: c.duration }),
    build: (input, c) => ({ prompt: prompt(input, 2500), mode: pick(input.resolution, c.resolutions, 'Mode'), duration: duration(input, c.duration) }),
  },
  // Gemini Omni Flash image-to-video: input[] items + response_format; needs the X-ICREAT-AI-GROUP header.
  omniI2V: {
    kind: 'video',
    headers: { 'X-ICREAT-AI-GROUP': 'atlas' },
    controls: (c) => ({ aspects: c.aspects, resolutions: c.resolutions, duration: c.duration, firstFrame: true, needsImage: true }),
    build(input, c) {
      if (!input.firstFrame) throw bad('Choose a starting image');
      return {
        input: [{ type: 'text', text: prompt(input, 5000) }, { type: 'image', url: checkMediaUrl(input.firstFrame) }],
        response_format: { type: 'video', aspect_ratio: pick(input.aspect, c.aspects, 'Aspect ratio'), duration: duration(input, c.duration), resolution: pick(input.resolution, c.resolutions, 'Resolution') },
      };
    },
  },
  // Wan 2.2 Spicy text-to-video: input{prompt, negative_prompt} + parameters{size}; always 5 s.
  wan22T2V: {
    kind: 'video',
    controls: (c) => ({ sizes: c.sizes, duration: { fixed: 5 }, negative: true }),
    build(input, c) {
      const negative = str(input.negative, 2000);
      return { input: { prompt: prompt(input, 5000), ...(negative && { negative_prompt: negative }) }, parameters: { size: pick(input.size, c.sizes, 'Size'), watermark: false } };
    },
  },
  // Wan 2.2 Spicy image-to-video: input{img_url, prompt, negative_prompt} + parameters{resolution}; always 5 s.
  wan22I2V: {
    kind: 'video',
    controls: (c) => ({ resolutions: c.resolutions, duration: { fixed: 5 }, negative: true, firstFrame: true, needsImage: true }),
    build(input, c) {
      if (!input.firstFrame) throw bad('Choose a starting image');
      const negative = str(input.negative, 2000);
      return { input: { img_url: checkMediaUrl(input.firstFrame), prompt: prompt(input, 5000), ...(negative && { negative_prompt: negative }) }, parameters: { resolution: pick(input.resolution, c.resolutions, 'Resolution'), watermark: false } };
    },
  },
  // Wan 2.6 Spicy reference-to-video: input{prompt, reference_urls[]} + parameters{size, duration}.
  wan26R2V: {
    kind: 'video',
    controls: (c) => ({ sizes: c.sizes, duration: c.duration, maxRefs: 5, needsRefs: true }),
    build(input, c) {
      const refs = urls(input.references, 5);
      if (!refs.length) throw bad('Add at least one reference image');
      return { input: { prompt: prompt(input, 5000), reference_urls: refs }, parameters: { size: pick(input.size, c.sizes, 'Size'), duration: duration(input, c.duration) } };
    },
  },
};

export function controlsFor(model) {
  const f = model?.family && FAMILIES[model.family];
  return f ? { ...f.controls(model.cfg || {}), ...(model.cfg?.ui || {}) } : null;
}
export const headersFor = (model) => FAMILIES[model?.family]?.headers || null;

export function buildPayload(model, input) {
  const f = model?.family && FAMILIES[model.family];
  if (!f || model.status === 'listed') throw bad(`${model?.name || 'This model'} is in the catalog but its request format is not documented, so it cannot generate yet`);
  customAllowed = input.custom === true;
  try { return f.build(input, model.cfg || {}); } finally { customAllowed = false; }
}

// Kept for older imports.
export const ADAPTERS = FAMILIES;
