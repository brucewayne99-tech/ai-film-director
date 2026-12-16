import { bad, int, oneOf, str } from '../lib/http.js';
import { checkMediaUrl } from '../lib/urls.js';

// One adapter per verified request schema. Each adapter declares the controls the UI may show
// and turns a model-neutral request into the exact iCreat payload. Nothing here rewrites the prompt.

const urlsOf = (refs, roles) =>
  (Array.isArray(refs) ? refs : [])
    .filter((r) => r && r.url && (!roles || roles.includes(r.role || 'reference')))
    .map((r) => checkMediaUrl(r.url));

const prompt = (input, max) => {
  const p = String(input.prompt ?? '').trim();
  if (!p) throw bad('Write a prompt');
  if (p.length > max) throw bad(`Prompt is too long for this model (max ${max} characters)`);
  return p;
};

const duration = (input, c) => {
  const d = Number(input.duration);
  if (c.allowAuto && d === -1) return -1;
  if (!Number.isInteger(d) || d < c.min || d > c.max) throw bad(`Duration must be ${c.min}–${c.max} seconds${c.allowAuto ? ' (or auto)' : ''}`);
  return d;
};

const pick = (v, list, label) => {
  if (!list.includes(v)) throw bad(`${label} must be one of: ${list.join(', ')}`);
  return v;
};

export const ADAPTERS = {
  // Google Nano Banana 2 text-to-image: prompt, aspect_ratio, image_size (all required).
  'nano-banana-t2i': {
    kind: 'image',
    controls: { aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], sizes: ['1K', '2K', '4K'], maxRefs: 0 },
    build(input, c) {
      return { prompt: prompt(input, 8192), aspect_ratio: pick(input.aspect, c.aspects, 'Aspect ratio'), image_size: pick(input.size, c.sizes, 'Size') };
    },
  },
  // Google Nano Banana 2 (generation and editing): adds `image`, up to 11 reference URLs.
  'nano-banana-edit': {
    kind: 'image',
    controls: { aspects: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], sizes: ['1K', '2K', '4K'], maxRefs: 11 },
    build(input, c) {
      const image = urlsOf(input.references).slice(0, c.maxRefs);
      return { prompt: prompt(input, 8192), ...(image.length && { image }), aspect_ratio: pick(input.aspect, c.aspects, 'Aspect ratio'), image_size: pick(input.size, c.sizes, 'Size') };
    },
  },
  // Nano Banana Pro: prompt and optional `image` (up to 11). Other options are not documented.
  'nano-banana-pro': {
    kind: 'image',
    controls: { aspects: [], sizes: [], maxRefs: 11 },
    build(input, c) {
      const image = urlsOf(input.references).slice(0, c.maxRefs);
      return { prompt: prompt(input, 8192), ...(image.length && { image }) };
    },
  },
  // Qwen Image 2.1: `input` and `parameters` are siblings; images travel in input.messages.
  // The message content layout below follows the documented structure but is not live-verified.
  qwen: {
    kind: 'image',
    controls: { aspects: ['1:1', '9:16', '16:9', '3:4', '4:3'], sizes: [], maxRefs: 10 },
    build(input, c) {
      const sizes = { '1:1': '1024*1024', '9:16': '768*1360', '16:9': '1360*768', '3:4': '960*1280', '4:3': '1280*960' };
      const images = urlsOf(input.references).slice(0, c.maxRefs);
      return {
        input: { messages: [{ role: 'user', content: [...images.map((image) => ({ image })), { text: prompt(input, 6000) }] }] },
        parameters: { size: sizes[pick(input.aspect, c.aspects, 'Aspect ratio')], watermark: false },
      };
    },
  },
  // OpenAI GPT Image 2: prompt, size ("WxH"), quality. Only "high" and WxH sizes appear in iCreat's example.
  'gpt-image': {
    kind: 'image',
    controls: { aspects: ['1:1', '2:3', '3:2'], sizes: [], qualities: ['high', 'medium', 'low'], maxRefs: 0 },
    build(input, c) {
      const sizes = { '1:1': '1024x1024', '2:3': '1024x1536', '3:2': '1536x1024' };
      return { prompt: prompt(input, 8000), size: sizes[pick(input.aspect, c.aspects, 'Aspect ratio')], quality: oneOf(input.quality, c.qualities, 'high') };
    },
  },
  // Seedance 2.5: content[] with text + image_url items (role reference_image); ratio, resolution, duration, audio.
  seedance25: {
    kind: 'video',
    controls: { aspects: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'], resolutions: ['480p', '720p'], duration: { min: 4, max: 30, allowAuto: true }, audio: true, maxRefs: 30, needsImage: false },
    build(input, c) {
      const refs = urlsOf(input.references).slice(0, c.maxRefs);
      if (c.needsImage && !refs.length) throw bad('This model needs at least one reference image');
      return {
        content: [{ type: 'text', text: prompt(input, 12000) }, ...refs.map((url) => ({ type: 'image_url', image_url: { url }, role: 'reference_image' }))],
        ratio: pick(input.aspect, c.aspects, 'Aspect ratio'),
        resolution: pick(input.resolution, c.resolutions, 'Resolution'),
        duration: duration(input, c.duration),
        generate_audio: input.audio !== false,
        watermark: false,
      };
    },
  },
  // Seedance 2.0 family: same content[] layout with roles first_frame, last_frame, reference_image (max 9 images).
  // Duration 4–15 or auto is documented; ratio and resolution lists are assumed from Seedance 2.5 (beta).
  seedance20: {
    kind: 'video',
    controls: { aspects: ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'], resolutions: ['480p', '720p'], duration: { min: 4, max: 15, allowAuto: true }, audio: true, maxRefs: 9, firstFrame: true, lastFrame: true },
    build(input, c) {
      const items = [];
      if (input.firstFrame) items.push({ type: 'image_url', image_url: { url: checkMediaUrl(input.firstFrame) }, role: 'first_frame' });
      if (input.lastFrame) items.push({ type: 'image_url', image_url: { url: checkMediaUrl(input.lastFrame) }, role: 'last_frame' });
      for (const url of urlsOf(input.references)) items.push({ type: 'image_url', image_url: { url }, role: 'reference_image' });
      if (items.length > c.maxRefs) throw bad(`At most ${c.maxRefs} images`);
      return {
        content: [{ type: 'text', text: prompt(input, 12000) }, ...items],
        ratio: pick(input.aspect, c.aspects, 'Aspect ratio'),
        resolution: pick(input.resolution, c.resolutions, 'Resolution'),
        duration: duration(input, c.duration),
        generate_audio: input.audio !== false,
      };
    },
  },
  // Wan 2.7 (and its Spicy variants): input{prompt, negative_prompt, media[first_frame]} + parameters.
  wan27: {
    kind: 'video',
    controls: { aspects: ['1:1', '9:16', '16:9', '3:4', '4:3'], resolutions: ['720P', '1080P'], duration: { min: 4, max: 15 }, negative: true, firstFrame: true, maxRefs: 0 },
    build(input, c) {
      const media = input.firstFrame ? [{ type: 'first_frame', url: checkMediaUrl(input.firstFrame) }] : [];
      if (c.needsImage && !media.length) throw bad('Image-to-video needs a first-frame image');
      const negative = str(input.negative, 2000);
      return {
        input: { prompt: prompt(input, 5000), ...(negative && { negative_prompt: negative }), ...(media.length && { media }) },
        parameters: { resolution: pick(input.resolution, c.resolutions, 'Resolution'), ratio: pick(input.aspect, c.aspects, 'Aspect ratio'), duration: duration(input, c.duration), watermark: false },
      };
    },
  },
  // MiniMax H3: content[] (text, image_url with role reference_image), resolution 768P/2K, duration 4–15, ratio.
  minimaxH3: {
    kind: 'video',
    controls: { aspects: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], resolutions: ['768P', '2K'], duration: { min: 4, max: 15 }, maxRefs: 9 },
    build(input, c) {
      const refs = urlsOf(input.references).slice(0, c.maxRefs);
      return {
        content: [{ type: 'text', text: prompt(input, 8000) }, ...refs.map((url) => ({ type: 'image_url', image_url: { url }, role: 'reference_image' }))],
        resolution: pick(input.resolution, c.resolutions, 'Resolution'),
        duration: duration(input, c.duration),
        ratio: pick(input.aspect, c.aspects, 'Aspect ratio'),
      };
    },
  },
};

export function controlsFor(model) {
  const a = model?.adapter && ADAPTERS[model.adapter];
  return a ? { ...a.controls, ...(model.controls || {}) } : null;
}

export function buildPayload(model, input) {
  const adapter = model?.adapter && ADAPTERS[model.adapter];
  if (!adapter || model.status === 'listed') throw bad(`${model?.name || 'This model'} is in the catalog but not integrated yet`);
  return adapter.build(input, controlsFor(model));
}
