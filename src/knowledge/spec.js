// Structured creative specification: the intermediate form between the owner's request and a model prompt.
// The Director (Grok by default) fills it from the request plus retrieved knowledge; the compiler turns it into a
// model-specific prompt. Keeping it structured lets the critic check results field by field and lets a revision
// change only the fields the owner asked about.

import { BODY_FIELDS, CATEGORIES, analyzeScene, directPhotography } from './photo.js';

const S = (v, max = 600) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const L = (v, max = 12, each = 200) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => S(x, each)).filter(Boolean).slice(0, max);
const O = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export const REF_ROLES = ['identity', 'face', 'full_body', 'outfit', 'hair', 'location', 'prop', 'style', 'pose', 'first_frame', 'last_frame'];
const MINOR = /\b(child|children|kid|kids|minor|teen|teenager|underage|schoolgirl|schoolboy|little girl|little boy|baby|toddler|preteen|loli)\b/i;

// JSON shape the Director is asked to return (also used in the system prompt).
export const SPEC_SCHEMA = `{
  "intent": "one sentence: what the image/clip must achieve",
  "subjects": [{ "name": "", "role": "main|secondary|background", "age": "the exact age the owner gave (e.g. 23-year-old), else a specific adult age 21+",
    "identity": { "face": "", "eyes": "", "brows": "", "nose": "", "lips": "", "skin": "depth + undertone + texture", "hair": "", "marks": "", "body": "" },
    "styling": { "wardrobe": "", "makeup": "", "accessories": "" },
    "physique": { "height": "", "build": "", "shoulders": "", "waist": "", "hips": "", "legs": "", "hands": "", "feet": "", "footwear": "", "fit": "how the clothes fit", "posture": "" },
    "expression": "", "pose": "", "action": "" }],
  "environment": { "location": "", "region": "", "time_of_day": "", "set_dressing": "", "props": [""] },
  "camera": { "shot_size": "", "angle": "", "lens": "", "aperture": "", "composition": "", "movement": "" },
  "lighting": { "setup": "", "quality": "", "direction": "", "color_temperature": "", "mood": "" },
  "color": { "palette": "", "grade": "" },
  "style": { "medium": "photograph|film still|smartphone photo|...", "realism": [""], "aesthetic": "" },
  "photography": { "category": "front_selfie|rear_phone|social|candid|portrait|editorial|cinematic|documentary|product|architecture|sports|night", "device": "", "distance": "", "shutter": "", "processing": "" },
  "negatives": ["things to avoid"],
  "references": [{ "role": "identity|face|full_body|outfit|hair|location|prop|style|pose|first_frame|last_frame", "url": "", "note": "" }],
  "aspect": "9:16|16:9|1:1|4:5|...",
  "video": { "duration": 5, "start_state": "", "beats": [{ "t": "0-2s", "action": "" }], "camera_motion": "", "end_state": "", "audio": "", "continuity": "what must match the previous/next clip" },
  "assumptions": ["anything you decided that the owner did not say"]
}`;

const PHOTO_KEYS = ['category', 'label', 'device', 'distance', 'shutter', 'processing', 'light_key', 'framing'];
function normalizePhotography(raw) {
  const p = O(raw);
  const out = Object.fromEntries(PHOTO_KEYS.map((k) => [k, S(p[k], 200)]).filter(([, v]) => v));
  if (out.category && !CATEGORIES[out.category]) delete out.category;
  const li = O(p.light);
  if (Object.keys(li).length) out.light = Object.fromEntries(['source', 'intensity', 'shadows', 'reflections', 'interaction'].map((k) => [k, S(li[k], 200)]).filter(([, v]) => v));
  if (Array.isArray(p.decisions)) out.decisions = p.decisions.slice(0, 30).map((d) => ({ path: S(O(d).path, 80), label: S(O(d).label, 60), value: S(O(d).value, 400), why: S(O(d).why, 300) }));
  return out;
}

export function normalizeSpec(raw, { kind = 'image', request = '' } = {}) {
  const r = O(raw);
  const notes = [];
  const subjects = (Array.isArray(r.subjects) ? r.subjects : r.subject ? [r.subject] : []).slice(0, 6).map((s0) => {
    const s = O(s0);
    let age = S(s.age, 60);
    const n = Number((age.match(/\d+/) || [])[0]);
    if ((n && n < 21) || MINOR.test(age)) { notes.push(`Age "${age}" changed to adult (21+): all characters are adults.`); age = '21+ adult'; }
    if (!age) age = 'adult';
    const id = O(s.identity), st = O(s.styling);
    return {
      name: S(s.name, 80), role: ['main', 'secondary', 'background'].includes(s.role) ? s.role : 'main', age,
      identity: Object.fromEntries(['face', 'eyes', 'brows', 'nose', 'lips', 'skin', 'hair', 'marks', 'body'].map((k) => [k, S(id[k], 300)])),
      styling: { wardrobe: S(st.wardrobe, 500), makeup: S(st.makeup, 300), accessories: S(st.accessories, 300) },
      expression: S(s.expression, 200), pose: S(s.pose, 300), action: S(s.action, 400),
      physique: Object.fromEntries(BODY_FIELDS.map((k) => [k, S(O(s.physique)[k], 160)]).filter(([, v]) => v)),
      skin_detail: S(s.skin_detail, 500),
    };
  });
  const env = O(r.environment), cam = O(r.camera), li = O(r.lighting), col = O(r.color), sty = O(r.style), vid = O(r.video);
  const spec = {
    kind,
    intent: S(r.intent, 300) || S(request, 300),
    subjects,
    environment: { location: S(env.location, 300), region: S(env.region, 120), time_of_day: S(env.time_of_day, 80), set_dressing: S(env.set_dressing, 500), props: L(env.props, 12, 120) },
    camera: Object.fromEntries(['shot_size', 'angle', 'lens', 'aperture', 'composition', 'movement'].map((k) => [k, S(cam[k], 200)])),
    lighting: Object.fromEntries(['setup', 'quality', 'direction', 'color_temperature', 'mood'].map((k) => [k, S(li[k], 200)])),
    color: { palette: S(col.palette, 200), grade: S(col.grade, 200) },
    style: { medium: S(sty.medium, 120), realism: L(sty.realism, 8, 160), aesthetic: S(sty.aesthetic, 200) },
    negatives: L(r.negatives, 16, 120),
    references: (Array.isArray(r.references) ? r.references : []).slice(0, 16).map((x) => O(x))
      .map((x) => ({ role: REF_ROLES.includes(x.role) ? x.role : 'style', url: S(x.url, 2000), note: S(x.note, 200), authority: Boolean(x.authority) }))
      .filter((x) => /^https?:\/\//.test(x.url) || x.url.startsWith('/media/')),
    aspect: S(r.aspect, 12),
    assumptions: L(r.assumptions, 10, 240),
    photography: normalizePhotography(r.photography),
    locks: L(r.locks, 60, 80),
  };
  if (kind === 'video') {
    spec.video = {
      duration: Number(vid.duration) > 0 ? Math.round(Number(vid.duration)) : null,
      start_state: S(vid.start_state, 400), end_state: S(vid.end_state, 400), camera_motion: S(vid.camera_motion, 300),
      beats: (Array.isArray(vid.beats) ? vid.beats : []).slice(0, 8).map((b) => ({ t: S(O(b).t, 20), action: S(O(b).action, 300) })).filter((b) => b.action),
      audio: S(vid.audio, 300), continuity: S(vid.continuity, 400),
    };
  }
  if (MINOR.test(request) || subjects.some((s) => MINOR.test(`${s.action} ${s.pose}`))) notes.push('The request mentions a minor. All characters must be adults (21+); the spec describes adults only.');
  return { spec, notes };
}

// Targeted revision: apply only the fields in `patch`, keep everything else. Returns which paths changed.
export function patchSpec(spec, patch, path = '') {
  const changed = [];
  const out = Array.isArray(spec) ? [...spec] : { ...spec };
  for (const [k, v] of Object.entries(O(patch))) {
    const p = path ? `${path}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      const r = patchSpec(out[k], v, p);
      out[k] = r.spec; changed.push(...r.changed);
    } else if (JSON.stringify(out[k]) !== JSON.stringify(v)) {
      out[k] = v; changed.push(p);
    }
  }
  return { spec: out, changed };
}

// Deterministic first draft of a spec, used when no Director is available (tests, fallback). It only restates the
// request; camera, light, skin and style come from the adaptive photography engine (photo.js), never from one fixed
// look. `direct: false` returns the bare draft so owner answers can be applied before the engine runs.
export function draftSpec(request, { kind = 'image', aspect = '', direct = true } = {}) {
  const t = String(request || '');
  const low = t.toLowerCase();
  const a = analyzeScene(t, null, { kind });
  const person = a.person;
  const raw = {
    // Arabic requests: the intent keeps the owner's words, but the prompt is built from the English fields below.
    intent: /[\u0600-\u06ff]/.test(t) ? (a.person ? `${a.subject} ${a.selfie ? 'selfie ' : ''}${a.location ? `in a ${a.location}` : ''}`.trim() : (a.location || 'the scene')) : t.slice(0, 300),
    subjects: person ? [{ name: '', role: 'main', age: /young adult|young/.test(low) ? 'young adult, about 22–28' : 'adult', identity: {}, styling: {}, action: a.action || '' }] : [],
    environment: { location: a.location || '', time_of_day: a.time || '' },
    camera: {}, lighting: {}, color: {}, style: { medium: '', realism: [] },
    negatives: person ? ['extra fingers', 'plastic or airbrushed skin', 'distorted face', 'text or watermark'] : ['text or watermark', 'warped geometry'],
    aspect: aspect || (a.selfie ? '9:16' : a.framing === 'wide' ? '16:9' : a.framing === 'full' ? '4:5' : kind === 'video' ? '16:9' : '4:5'),
    video: kind === 'video' ? { duration: 5, beats: [{ t: '0-5s', action: t.slice(0, 200) }] } : undefined,
    assumptions: ['Drafted without the Director from your words; camera, light and skin chosen by the photography engine.'],
  };
  const spec = normalizeSpec(raw, { kind, request }).spec;
  return direct ? directPhotography(spec, analyzeScene(t, spec, { kind }), { seed: t }).spec : spec;
}
