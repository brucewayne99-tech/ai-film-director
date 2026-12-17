// Structured creative specification: the intermediate form between the owner's request and a model prompt.
// The Director (Grok by default) fills it from the request plus retrieved knowledge; the compiler turns it into a
// model-specific prompt. Keeping it structured lets the critic check results field by field and lets a revision
// change only the fields the owner asked about.

const S = (v, max = 600) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const L = (v, max = 12, each = 200) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => S(x, each)).filter(Boolean).slice(0, max);
const O = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export const REF_ROLES = ['identity', 'face', 'full_body', 'outfit', 'hair', 'location', 'prop', 'style', 'pose', 'first_frame', 'last_frame'];
const MINOR = /\b(child|children|kid|kids|minor|teen|teenager|underage|schoolgirl|schoolboy|little girl|little boy|baby|toddler|preteen|loli)\b/i;

// JSON shape the Director is asked to return (also used in the system prompt).
export const SPEC_SCHEMA = `{
  "intent": "one sentence: what the image/clip must achieve",
  "subjects": [{ "name": "", "role": "main|secondary|background", "age": "adult age range, 21+",
    "identity": { "face": "", "eyes": "", "brows": "", "nose": "", "lips": "", "skin": "depth + undertone + texture", "hair": "", "marks": "", "body": "" },
    "styling": { "wardrobe": "", "makeup": "", "accessories": "" },
    "expression": "", "pose": "", "action": "" }],
  "environment": { "location": "", "region": "", "time_of_day": "", "set_dressing": "", "props": [""] },
  "camera": { "shot_size": "", "angle": "", "lens": "", "aperture": "", "composition": "", "movement": "" },
  "lighting": { "setup": "", "quality": "", "direction": "", "color_temperature": "", "mood": "" },
  "color": { "palette": "", "grade": "" },
  "style": { "medium": "photograph|film still|smartphone photo|...", "realism": [""], "aesthetic": "" },
  "negatives": ["things to avoid"],
  "references": [{ "role": "identity|face|full_body|outfit|hair|location|prop|style|pose|first_frame|last_frame", "url": "", "note": "" }],
  "aspect": "9:16|16:9|1:1|4:5|...",
  "video": { "duration": 5, "start_state": "", "beats": [{ "t": "0-2s", "action": "" }], "camera_motion": "", "end_state": "", "audio": "", "continuity": "what must match the previous/next clip" },
  "assumptions": ["anything you decided that the owner did not say"]
}`;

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

// Deterministic first draft of a spec, used when no Director is available (tests, fallback) and as the base the
// Director refines. It only restates what the request says plus generic professional defaults; it never invents
// facial features.
export function draftSpec(request, { kind = 'image', aspect = '' } = {}) {
  const t = String(request || '');
  const low = t.toLowerCase();
  const person = /\b(woman|man|girl|guy|person|she|he|her|him|lady|model|character)\b/i.test(t);
  const selfie = /selfie/.test(low), close = /close[\s-]?up|portrait|headshot/.test(low), wide = /\b(wide|establishing|campus|landscape|city)\b/.test(low);
  const raw = {
    intent: t.slice(0, 300),
    subjects: person ? [{ name: '', role: 'main', age: /young adult|young/.test(low) ? 'young adult, about 22–28' : 'adult', identity: {}, styling: {}, action: '' }] : [],
    environment: { location: '' },
    camera: {
      shot_size: selfie ? 'arm\'s-length selfie, chest up' : close ? 'close-up' : wide ? 'wide shot' : 'medium shot',
      angle: selfie ? 'slightly above eye level' : 'eye level',
      lens: selfie ? 'smartphone front camera, wide' : close ? '85 mm portrait lens' : wide ? '24–35 mm' : '50 mm',
      aperture: selfie ? 'deep focus' : close ? 'f/1.8, shallow depth of field' : '',
    },
    lighting: {}, color: {},
    style: { medium: selfie || /iphone|smartphone|phone/.test(low) ? 'smartphone photo' : /cinematic|film/.test(low) ? 'cinematic film still' : 'photograph', realism: /realistic|real|natural/.test(low) || person ? ['natural skin texture with visible pores', 'natural hands'] : [] },
    negatives: person ? ['extra fingers', 'plastic or airbrushed skin', 'distorted face', 'text or watermark'] : ['text or watermark', 'warped geometry'],
    aspect: aspect || (selfie ? '9:16' : wide ? '16:9' : kind === 'video' ? '16:9' : '4:5'),
    video: kind === 'video' ? { duration: 5, beats: [{ t: '0-5s', action: t.slice(0, 200) }], camera_motion: 'static or slow push-in' } : undefined,
    assumptions: ['Drafted without the Director; refine with Grok for specific identity, wardrobe and lighting.'],
  };
  return normalizeSpec(raw, { kind, request }).spec;
}
