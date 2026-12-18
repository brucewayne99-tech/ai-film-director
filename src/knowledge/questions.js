// Interactive creative direction: decides whether to ask, which scene-specific questions matter, applies the
// owner's answers as locked choices, and builds the short creative summary shown before the final prompt.
// Deterministic and free (no model call), so asking questions never costs anything.
//
// Modes: guided (ask first), complete (no questions, write now), director (Director decides and explains).
// Answers: { [questionId]: "option label or free text" | { choose: true } | { skip: true } }.
// Owner answers are locks: the Director and the photography engine fill only what the owner left open.
// A new character never inherits an earlier character's appearance: appearance answers are never remembered.
import { analyzeScene, isLocked, LIGHTS, CATEGORIES } from './photo.js';
import { LOOKS, BODIES, optionLabel } from './looks.js';

export const MODES = ['guided', 'complete', 'director'];
export const MODE_LABEL = { guided: 'Guided: ask me first', complete: 'Complete brief: write it now', director: 'Director\'s choice: you decide' };
const DELEGATE = /\b(you decide|you choose|choose for me|your (call|choice)|surprise me|director'?s choice|up to you|whatever you think)\b/i;

export function detectMode(request, chosen) {
  if (DELEGATE.test(String(request || ''))) return 'director';
  return MODES.includes(chosen) ? chosen : 'guided';
}

export function sceneType(a) {
  if (a.selfie) return 'selfie';
  if (a.setting === 'vehicle') return 'car';
  if (a.framing === 'full') return 'full_body';
  if (['close', 'detail', 'medium-close'].includes(a.framing)) return 'close_up';
  if (a.motion.subject !== 'still') return 'motion';
  if (a.setting === 'interior') return 'interior';
  if (a.product) return 'product';
  if (a.place) return 'place';
  return 'general';
}

const re = (r) => (t) => r.test(t);
const APPEARANCE = /\b(hair|eyes?|skin|freckle|beard|moustache|mustache|blonde|brunette|redhead|bald|\d{2}[- ]?(years?|yo)|aged? \d|in (her|his|their) (20s|30s|40s|50s|60s|twenties|thirties|forties|fifties)|mid-?\d0s|late \d0s|early \d0s|face|complexion|tan|olive|dark-skinned|fair-skinned)\b/;
const set = (o) => o; // readability: option patches are plain {path: value} maps

// Each question: who it applies to, how to tell it is already answered, its options and where answers go.
export const QUESTIONS = [
  { id: 'who', group: 'Character', priority: 1, question: 'Who is in the picture? Pick a project character or describe a new person (adult 21+: age, face, skin tone).', why: 'A new person needs their own look; nothing is copied from earlier characters.',
    applies: (a) => a.person, given: (t, a, ctx) => APPEARANCE.test(t) || (ctx.characters || []).some((c) => c && t.includes(c.toLowerCase())),
    options: (a, ctx) => [...(ctx.characters || []).slice(0, 4).map((c) => [c, set({ 'subjects.0.name': c })]),
      ...LOOKS.map((l) => [optionLabel(l), set({ 'subjects.0.identity.face': l.text })])], field: 'subjects.0.identity.face' },
  { id: 'body', group: 'Wardrobe & body', priority: 4.6, question: 'Body type?', why: 'Pick one or describe it; it stays the same in every image.',
    applies: (a) => a.person && ['medium', 'full', 'wide'].includes(a.framing) && a.framing !== 'full',
    given: re(/\b(tall|petite|slim|slender|curvy|athletic|build|muscular|height|\d{3}\s?cm|plus[- ]size|stocky|lean|full-figured|hourglass)\b/),
    options: () => BODIES.map((b) => [optionLabel(b), set({ 'subjects.0.physique.build': b.text })]) },
  { id: 'clothing', group: 'Wardrobe & body', priority: 2, question: 'What are they wearing?', why: 'Clothing shows in this framing and changes the whole picture.',
    applies: (a) => a.person && !['close', 'detail'].includes(a.framing),
    given: re(/\b(wear|wears|wearing|dressed|dress|shirt|jeans|abaya|hoodie|pajamas?|pyjamas?|outfit|suit|t-shirt|tee|thobe|thawb|skirt|jacket|sweater|robe|uniform|trousers|pants|kandora|blouse|coat|gown|leggings)\b/),
    options: (a) => ({
      interior: ['Oversized T-shirt and shorts', 'Soft cotton pajamas', 'Hoodie and leggings', 'Casual home dress'],
      car: ['Denim jacket and jeans', 'Black abaya', 'Crisp business shirt', 'Hoodie'],
      full_body: ['Tailored suit', 'Flowing midi dress', 'Streetwear: cargo pants and cropped jacket', 'Open modern abaya over a dress'],
      selfie: ['Casual top', 'Gym wear', 'Going-out outfit', 'Oversized sweater'],
    }[sceneType(a)] || ['Casual jeans and T-shirt', 'Smart casual', 'Sportswear', 'Traditional dress']).map((l) => [l]), field: 'subjects.0.styling.wardrobe' },
  { id: 'vehicle', group: 'Scene', priority: 2, question: 'Which car?', why: 'The cabin shape, windows and dashboard depend on the car.',
    applies: (a) => a.setting === 'vehicle', given: re(/\b(suv|sedan|truck|pickup|coupe|hatchback|tesla|bmw|mercedes|toyota|lexus|land cruiser|porsche|jeep|range rover|hyundai|kia|nissan|convertible|taxi|van)\b/),
    options: () => ['White SUV', 'Compact sedan', 'Sports coupe', 'Pickup truck'].map((l) => [l, set({ 'environment.set_dressing': `inside a ${l.toLowerCase()}` })]), field: 'environment.set_dressing' },
  { id: 'car_action', group: 'Pose & action', priority: 3, question: 'What is happening in the car?', why: 'Driving, parked and talking need different camera and motion choices.',
    applies: (a) => a.setting === 'vehicle' && a.person, given: re(/\b(driving|drives|parked|stopped|waiting|talking|laughing|singing|eating|texting)\b/),
    options: () => ['Driving, eyes on the road', 'Parked, scrolling the phone', 'Laughing with a passenger', 'Stopped at a red light'].map((l) => [l]), field: 'subjects.0.action' },
  { id: 'pose', group: 'Pose & action', priority: 3, question: 'Pose: how are they positioned?', why: 'Pose decides what the camera sees of the body and the set.',
    applies: (a) => a.person && a.setting !== 'vehicle' && !a.selfie,
    given: re(/\b(sit|sits|sitting|seated|lying|lies|lay|laying|standing|stands|leaning|leans|walking|walks|kneeling|crouch\w*|curled|pose|posing|running|dancing)\b/),
    options: (a) => ({
      interior: ['Sitting up against the pillows', 'Lying on the stomach, propped on elbows', 'Curled up in an armchair by the window', 'Sitting cross-legged on the bed'],
      full_body: ['Standing, weight on one leg', 'Walking toward the camera', 'Leaning against a wall', 'Seated on a stool'],
      close_up: ['Facing the camera', 'Three-quarter turn, looking past the lens', 'Profile', 'Chin resting on a hand'],
    }[sceneType(a)] || ['Looking at the camera', 'Laughing naturally', 'Lost in thought', 'Walking']).map((l) => [l]), field: 'subjects.0.pose' },
  { id: 'camera', group: 'Camera', priority: 3, question: 'Who is taking the picture?', why: 'Decides phone or camera, lens, distance and how real it feels.',
    applies: (a) => a.person && !['car', 'full_body', 'close_up', 'selfie'].includes(sceneType(a)),
    given: (t, a) => Boolean(a.explicit.category) || /\b(pov|over the shoulder|low angle|high angle|from above|\d{2,3}\s?mm|tripod)\b/.test(t),
    options: () => [['Someone else, candid', set({ 'photography.category': 'candid' })], ['Their own phone: selfie', set({ 'photography.category': 'front_selfie' })],
      ['Phone on a stand or timer', set({ 'photography.category': 'rear_phone' })], ['An unseen film camera (cinematic)', set({ 'photography.category': 'cinematic' })]] },
  { id: 'car_camera', group: 'Camera', priority: 3, question: 'Where is the camera?', why: 'Inside a car the camera position decides the whole composition.',
    applies: (a) => a.setting === 'vehicle', given: re(/\b(passenger seat|dashboard|back ?seat|from outside|over the shoulder|pov|through the windshield)\b/),
    options: () => [
      ['Passenger seat, looking at the driver', set({ 'camera.angle': 'from the passenger seat at shoulder height', 'camera.composition': 'driver in three-quarter profile, side window and road beyond' })],
      ['Dashboard, facing the driver', set({ 'camera.angle': 'mounted on the dashboard facing the driver', 'camera.composition': 'driver centered, seats and rear window behind' })],
      ['Back seat, over the shoulder', set({ 'camera.angle': 'from the back seat over the driver\'s shoulder', 'camera.composition': 'steering wheel, hands and road ahead through the windshield' })],
      ['Outside, beside the car', set({ 'camera.angle': 'from outside, level with the driver\'s window', 'camera.composition': 'driver seen through the side window with reflections on the glass' })]] },
  { id: 'camera_height', group: 'Camera', priority: 4, question: 'Camera height?', why: 'Camera height changes how long the legs and how tall the person look.',
    applies: (a) => a.framing === 'full' && a.person, given: re(/\b(low angle|high angle|eye level|waist height|from above|from below|worm'?s eye)\b/),
    options: () => [['Waist height: true proportions', set({ 'camera.angle': 'camera at waist height, lens level' })], ['Low angle: longer legs', set({ 'camera.angle': 'low angle from knee height, slight upward tilt' })],
      ['Eye level', set({ 'camera.angle': 'eye level' })], ['Slightly above: casual', set({ 'camera.angle': 'slightly above eye level, angled down' })]] },
  { id: 'look', group: 'Camera', priority: 3, question: 'Which close-up look?', why: 'Lens and distance change face shape and how much skin detail shows.', rememberable: true,
    applies: (a) => ['close_up'].includes(sceneType(a)) && a.person, given: (t, a) => Boolean(a.explicit.category || a.explicit.lens),
    options: () => [['85 mm portrait: flattering, soft background', set({ 'photography.category': 'portrait', 'camera.lens': '85 mm' })], ['100 mm beauty detail', set({ 'photography.category': 'editorial', 'camera.lens': '100 mm' })],
      ['Phone front camera: casual', set({ 'photography.category': 'front_selfie' })], ['Cinematic close-up', set({ 'photography.category': 'cinematic' })]] },
  { id: 'hair', group: 'Character', priority: 4.5, question: 'Hair?', why: 'Hair is part of identity and visible in this framing.',
    applies: (a) => a.person && a.framing !== 'wide', given: re(/\b(hair|bun|ponytail|braids?|hijab|bald|curls?|curly|locs|fade|shayla|headscarf|buzz ?cut|bob|bangs|veil)\b/),
    options: () => ['Long loose waves', 'Messy bun', 'Sleek and straight, shoulder-length', 'Short natural curls', 'Covered with a soft hijab'].map((l) => [l]), field: 'subjects.0.identity.hair' },
  { id: 'build', group: 'Wardrobe & body', priority: 4, question: 'Height and build?', why: 'The whole body is visible, so proportions matter.',
    applies: (a) => a.person && a.framing === 'full', given: re(/\b(tall|petite|slim|slender|curvy|athletic|build|muscular|height|\d{3}\s?cm|plus[- ]size|stocky|lean|broad|short)\b/),
    options: () => BODIES.map((b) => [optionLabel(b), set({ 'subjects.0.physique.build': b.text })]), field: 'subjects.0.physique.build' },
  { id: 'light', group: 'Light & style', priority: 4, question: 'Time of day and light?', why: 'Light must come from a source that makes sense for the place and time.',
    applies: (a) => !a.product, given: (t, a) => Boolean(a.explicit.lighting || a.time),
    options: (a) => {
      const L = (label, key, time) => [label, set({ 'photography.light_key': key, ...(time && { 'environment.time_of_day': time }) })];
      if (a.setting === 'vehicle') return [L('Daytime', 'car_day', 'day'), L('Sunset', 'golden', 'golden hour'), L('Night city lights', 'car_night', 'night')];
      if (['close', 'detail', 'medium-close'].includes(a.framing) && a.setting !== 'interior' && a.setting !== 'exterior') return [L('Soft window light', 'window', 'day'), L('Butterfly beauty light', 'butterfly'), L('Rembrandt: dramatic', 'rembrandt'), L('Golden backlight', 'rim', 'golden hour')];
      if (a.setting === 'exterior') return [L('Golden hour', 'golden', 'golden hour'), L('Midday sun', 'direct_sun', 'midday'), L('Overcast', 'overcast', 'day'), L('Night city lights', 'night_street', 'night')];
      return [L('Morning window light', 'window', 'morning'), L('Afternoon sun through the window', 'window', 'afternoon'), L('Evening lamp light', 'warm_lamp', 'evening'), L('Night, only a screen glow', 'low_light', 'night')];
    } },
  { id: 'motion', group: 'Camera', priority: 4, question: 'How should the movement look?', why: 'Shutter and camera movement decide whether motion is frozen or felt.',
    applies: (a) => a.motion.subject !== 'still', given: re(/\b(blur|blurred|frozen|freeze|panning|tracking|tack sharp)\b/),
    options: (a) => [['Frozen, tack sharp', set({ 'photography.shutter': '1/1000 s, motion frozen' })], ['Slight natural blur', set({ 'photography.shutter': '1/125 s, slight blur in hands and hair' })],
      ['Panning: subject sharp, background streaked', set({ 'photography.shutter': '1/30 s panning with the subject, background streaked' })],
      ...(a.kind === 'video' ? [['Camera follows alongside', set({ 'camera.movement': 'tracking alongside the subject' })]] : [])] },
  { id: 'fit', group: 'Wardrobe & body', priority: 5, question: 'How should the clothes fit?', why: 'Fit changes the silhouette in a full-length shot.',
    applies: (a) => a.person && a.framing === 'full', given: re(/\b(fitted|oversized|loose|tight|tailored|baggy|relaxed fit|slim fit)\b/),
    options: () => ['Fitted', 'Relaxed', 'Oversized', 'Tailored'].map((l) => [l]), field: 'subjects.0.physique.fit' },
  { id: 'footwear', group: 'Wardrobe & body', priority: 5, question: 'Footwear?', why: 'Feet are in frame.',
    applies: (a) => a.person && a.framing === 'full', given: re(/\b(shoes?|sneakers?|heels?|boots?|barefoot|sandals?|loafers?|footwear|trainers|slippers)\b/),
    options: () => ['White sneakers', 'Heels', 'Ankle boots', 'Barefoot', 'Loafers'].map((l) => [l]), field: 'subjects.0.physique.footwear' },
  { id: 'expression', group: 'Character', priority: 5, question: 'Expression?', why: 'The face fills the frame.',
    applies: (a) => a.person && ['close', 'detail', 'medium-close'].includes(a.framing), given: re(/\b(smil\w*|laugh\w*|expression|serious|frown\w*|calm|neutral|crying|pout\w*|grin\w*)\b/),
    options: () => ['Soft smile', 'Calm, neutral', 'Laughing', 'Serious, intense'].map((l) => [l]), field: 'subjects.0.expression' },
  { id: 'makeup', group: 'Character', priority: 6, question: 'Makeup?', why: 'Facial styling is clearly visible up close.',
    applies: (a) => a.person && ['close', 'detail', 'medium-close'].includes(a.framing), given: re(/\b(makeup|make-up|lipstick|bare[- ]faced|mascara|eyeliner|glam)\b/),
    options: () => ['Bare skin, no makeup', 'Natural minimal', 'Soft glam', 'Bold editorial'].map((l) => [l]), field: 'subjects.0.styling.makeup' },
  { id: 'skin', group: 'Character', priority: 6, question: 'Any skin details to show?', why: 'Marks you choose are repeated exactly in every shot.',
    applies: (a) => a.person && ['close', 'detail', 'medium-close'].includes(a.framing), given: re(/\b(freckles?|moles?|scars?|acne|pores|birthmark)\b/),
    options: () => ['Freckles across the nose', 'A small mole on the cheek', 'Light acne marks', 'Nothing extra'].map((l) => [l]), field: 'subjects.0.identity.marks' },
  { id: 'finish', group: 'Light & style', priority: 7, question: 'Look and finish?', why: 'Sets color and processing.', rememberable: true,
    applies: (a) => !a.explicit.category, given: re(/\b(warm tones?|cozy|moody|film look|grain|grade|pastel|muted|vibrant|true[- ]to[- ]life|natural colou?rs?)\b/),
    options: () => ['Natural, true-to-life', 'Warm and cozy', 'Cinematic grade', 'Soft film look'].map((l) => [l]), field: 'color.grade' },
  { id: 'extra', group: 'Light & style', priority: 9, question: 'Anything else? Mood, colors, things to avoid.', why: 'Optional.', freeOnly: true,
    applies: () => true, given: () => false, options: () => [], field: 'style.aesthetic' },
];

const byId = Object.fromEntries(QUESTIONS.map((q) => [q.id, q]));
const ansKind = (v) => (v && typeof v === 'object' ? (v.choose ? 'choose' : v.skip ? 'skip' : 'value') : v === undefined || v === null || v === '' ? 'none' : 'value');
const ansValue = (v) => (v && typeof v === 'object' ? String(v.value ?? '') : String(v ?? '')).trim().slice(0, 400);

// Which questions to ask now. Guided mode asks the most important first (max per round); the other modes ask nothing.
export function planQuestions(request, { mode, kind = 'image', answers = {}, characters = [], max = 5, spec = null } = {}) {
  const m = detectMode(request, mode);
  const a = analyzeScene([request, ...Object.values(answers).map(ansValue)].join('\n'), spec, { kind });
  const scene = sceneType(a);
  const base = { mode: m, scene, analysis: publicAnalysis(a) };
  if (m !== 'guided') return { ...base, questions: [], more: 0, ready: true };
  const t = [request, ...Object.values(answers).map(ansValue)].join('\n').toLowerCase();
  const ctx = { characters };
  const open = QUESTIONS.filter((q) => q.applies(a, ctx) && !q.given(t, a, ctx) && !(q.id in answers)).sort((x, y) => x.priority - y.priority);
  // The optional catch-all only shows when something else is being asked.
  const real = open.filter((q) => q.id !== 'extra');
  const pick = (real.length ? open : []).slice(0, max);
  const groupOrder = ['Character', 'Scene', 'Wardrobe & body', 'Pose & action', 'Camera', 'Light & style'];
  pick.sort((x, y) => groupOrder.indexOf(x.group) - groupOrder.indexOf(y.group) || x.priority - y.priority);
  return { ...base, questions: pick.map((q) => publicQuestion(q, a, ctx)), more: Math.max(0, real.length - pick.filter((q) => q.id !== 'extra').length), ready: real.length === 0 };
}

function publicQuestion(q, a, ctx) {
  return { id: q.id, group: q.group, question: q.question, why: q.why, options: q.options(a, ctx).map(([l]) => l), free: true, freeOnly: Boolean(q.freeOnly), skip: true, choose: !q.freeOnly, rememberable: Boolean(q.rememberable) };
}

export function publicAnalysis(a) {
  return { subject: a.subject, action: a.action, location: a.location, setting: a.setting, time: a.time, framing: a.framing, motion: a.motion, consistency: a.consistency, explicit: a.explicit, selfie: a.selfie };
}

// One free-text reply that answers several questions: "1 jeans; 2 lying on the bed; 3 you choose" or "hair: bun".
export function parseReply(text, questions) {
  const out = {};
  const parts = String(text || '').split(/\n|;/).map((s) => s.trim()).filter(Boolean);
  for (const p of parts) {
    const m = p.match(/^(\d+)[).:\-\s]\s*(.+)$/);
    let q = null, v = p;
    if (m && questions[Number(m[1]) - 1]) { q = questions[Number(m[1]) - 1]; v = m[2]; }
    else {
      const k = p.match(/^([a-z _]+):\s*(.+)$/i);
      if (k) { q = questions.find((x) => x.id === k[1].trim().toLowerCase() || x.question.toLowerCase().startsWith(k[1].trim().toLowerCase())); v = k[2]; }
    }
    if (!q) continue;
    out[q.id] = /^(skip|pass|-)$/i.test(v.trim()) ? { skip: true } : DELEGATE.test(v) || /^(any|either|whatever)$/i.test(v.trim()) ? { choose: true } : v.trim();
  }
  return out;
}

const setPath = (o, path, v) => { const ks = path.split('.'); let x = o; for (const k of ks.slice(0, -1)) { if (x[k] === undefined || x[k] === null || typeof x[k] !== 'object') x[k] = /^\d+$/.test(ks[ks.indexOf(k) + 1]) ? [] : {}; x = x[k]; } x[ks.at(-1)] = v; };

// Owner choices from the request text itself (style, light, lens, aperture) are locks too.
export function requestLocks(a) {
  const patch = {};
  if (a.explicit.category) patch['photography.category'] = a.explicit.category;
  if (a.explicit.lighting) patch['photography.light_key'] = a.explicit.lighting;
  if (a.explicit.lens) patch['camera.lens'] = a.explicit.lens;
  if (a.explicit.aperture) patch['camera.aperture'] = a.explicit.aperture;
  return patch;
}

// Applies answers (and request locks) to a spec. Owner values always win; "choose for me" and "skip" leave the
// field open for the Director. Returns the locked paths and a list of owner choices for the summary.
export function applyAnswers(spec0, answers = {}, { request = '', kind = 'image', characters = [] } = {}) {
  const spec = JSON.parse(JSON.stringify(spec0));
  if (!Array.isArray(spec.subjects)) spec.subjects = [];
  const locks = new Set(spec.locks || []);
  const owner = [], delegated = [], skipped = [];
  const a = analyzeScene([request, ...Object.values(answers).map(ansValue)].join('\n'), null, { kind });
  const put = (path, v) => {
    if (path.startsWith('subjects.0') && !spec.subjects.length) spec.subjects.push({ name: '', role: 'main', age: 'adult', identity: {}, styling: {}, physique: {} });
    setPath(spec, path, v); locks.add(path);
  };
  for (const [path, v] of Object.entries(requestLocks(a))) { put(path, v); owner.push({ id: path, question: 'From your request', value: path === 'photography.category' ? CATEGORIES[v].label : path === 'photography.light_key' ? LIGHTS[v].label : v }); }
  for (const [id, raw] of Object.entries(answers || {})) {
    const q = byId[id];
    if (!q) continue;
    const k = ansKind(raw);
    if (k === 'choose') { delegated.push(id); continue; }
    if (k !== 'value') { skipped.push(id); continue; }
    const value = ansValue(raw);
    const opt = q.options(a, { characters }).find(([l]) => l.toLowerCase() === value.toLowerCase());
    if (opt && opt[1]) for (const [p, v] of Object.entries(opt[1])) put(p, v);
    else if (q.field) {
      // "Nothing extra" style answers lock the field empty so nothing is invented there.
      put(q.field, /^nothing( extra)?$|^none$/i.test(value) ? '' : value);
    } else continue;
    owner.push({ id, question: q.question, value });
  }
  spec.locks = [...locks];
  return { spec, locks: spec.locks, owner, delegated, skipped };
}

// Text block for the Director: owner choices are fixed requirements.
export function ownerBlock(owner) {
  if (!owner.length) return '';
  return `OWNER CHOICES (fixed requirements, keep each exactly; do not replace with defaults):\n${owner.map((o) => `- ${o.question.replace(/\?.*$/, '?')} → ${o.value}`).join('\n')}`;
}

// Preferences worth remembering are style only (look, finish). Character appearance is never remembered, so a new
// character never inherits an earlier one's looks.
export function rememberable(answers = {}) {
  return Object.entries(answers).filter(([id, v]) => byId[id]?.rememberable && ansKind(v) === 'value' && v?.remember).map(([id, v]) => ({ id, text: `${byId[id].question.replace(/\?$/, '')}: ${ansValue(v)}` }));
}

// Creative summary shown before the final prompt: each line says who decided it (you, Director, default).
export function creativeSummary(spec, { decisions = spec.photography?.decisions || [], source = 'director' } = {}) {
  const locks = spec.locks || [];
  const why = Object.fromEntries(decisions.map((d) => [d.path, d.why]));
  const items = [];
  const add = (group, label, value, paths) => {
    if (!value) return;
    const ps = [].concat(paths);
    const by = ps.some((p) => isLocked(locks, p)) ? 'you' : source === 'draft' && !ps.some((p) => why[p] !== undefined) ? 'default' : 'director';
    items.push({ group, label, value: String(value).slice(0, 300), by, why: ps.map((p) => why[p]).find(Boolean) || '' });
  };
  (spec.subjects || []).slice(0, 3).forEach((s, i) => {
    const p = `subjects.${i}`;
    const id = s.identity || {};
    add('Subject', s.name || `Person ${i + 1}`, [s.age, id.face, id.skin, id.eyes].filter(Boolean).join(', '), [`${p}.identity.face`, `${p}.name`, `${p}.age`]);
    add('Subject', 'Hair', id.hair, `${p}.identity.hair`);
    add('Subject', 'Marks', id.marks, `${p}.identity.marks`);
    add('Wardrobe & body', 'Wearing', s.styling?.wardrobe, `${p}.styling.wardrobe`);
    add('Wardrobe & body', 'Makeup', s.styling?.makeup, `${p}.styling.makeup`);
    const ph = s.physique || {};
    for (const k of Object.keys(ph)) add('Wardrobe & body', k[0].toUpperCase() + k.slice(1), ph[k], `${p}.physique.${k}`);
    add('Pose & action', 'Pose', s.pose, `${p}.pose`);
    add('Pose & action', 'Action', s.action, `${p}.action`);
    add('Pose & action', 'Expression', s.expression, `${p}.expression`);
    add('Skin', 'Skin detail', s.skin_detail, `${p}.skin_detail`);
  });
  const env = spec.environment || {};
  add('Setting', 'Place', [env.location, env.set_dressing].filter(Boolean).join(', '), ['environment.location', 'environment.set_dressing']);
  add('Setting', 'Time', env.time_of_day, 'environment.time_of_day');
  const ph = spec.photography || {};
  add('Photo style', 'Style', ph.label || CATEGORIES[ph.category]?.label, 'photography.category');
  add('Camera', 'Camera', ph.device, 'photography.device');
  add('Camera', 'Lens', spec.camera?.lens, 'camera.lens');
  add('Camera', 'Distance', ph.distance, 'photography.distance');
  add('Camera', 'Framing', spec.camera?.shot_size, 'camera.shot_size');
  add('Camera', 'Height / angle', spec.camera?.angle, 'camera.angle');
  add('Camera', 'Focus', spec.camera?.aperture, 'camera.aperture');
  add('Camera', 'Motion', ph.shutter, 'photography.shutter');
  add('Camera', 'Movement', spec.camera?.movement, 'camera.movement');
  add('Lighting', 'Light', [spec.lighting?.setup, spec.lighting?.direction].filter(Boolean).join(', '), ['lighting.setup', 'photography.light_key']);
  add('Lighting', 'Color', [spec.lighting?.color_temperature, spec.color?.grade].filter(Boolean).join(', '), ['lighting.color_temperature', 'color.grade']);
  return items;
}
