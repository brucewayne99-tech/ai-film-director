// Visual diversity library: how the Director describes a person the owner did not describe.
//
// Three layers, chosen separately:
//   A. natural features (8): face shape, eye shape, natural eye colour, brows, nose, lips, natural hair, skin band
//   B. styling: makeup mood, hair styling (and optional dyed colour / tinted lenses, always worded as styling)
//   C. photo look: left to the photography engine, so lighting never changes the face
//
// Rules (owner-approved 2026-12-18):
// - Skin is picked from five bands with equal weight, balanced per project. This is a creative diversity mechanism,
//   NOT a claim about how skin tones are distributed among real people.
// - Skin is chosen independently of every other feature: no skin tone is tied to a face.
// - The 12 starting profiles are seeds: each sets at most 2 of the 8 features plus a styling mood.
// - A new person is redrawn when she shares 4 or more of the 8 features with any of the last 8 people in the project
//   (styling is ignored, so a new hairstyle cannot hide the same face). The owner can switch this off by asking for
//   similar-looking people; approved characters are never redrawn.
// - Grey hair has no fixed starting age: a small chance at any adult age that grows gently with age, never when the
//   owner named a hair colour.
// - Anything the owner described is never chosen here: it is used exactly as written.

export const SKIN_BANDS = [
  { key: 'A', label: 'fair and light', options: ['fair skin', 'light skin'] },
  { key: 'B', label: 'light-medium and olive', options: ['light-medium skin', 'olive skin'] },
  { key: 'C', label: 'wheat and medium-tan', options: ['warm wheat-toned skin', 'medium-tan skin'] },
  { key: 'D', label: 'golden and bronze', options: ['golden-tan skin', 'warm bronze skin'] },
  { key: 'E', label: 'medium-deep and deep brown', options: ['medium-deep brown skin', 'deep brown skin'] },
];
const UNDERTONES = ['warm', 'neutral', 'cool', 'olive'];

// [value, weight]. Within each feature no option is chosen more than about 60% of the time.
const W = {
  face: [['round face with full cheeks', 1], ['soft oval face', 1], ['long oval face with high cheekbones', 1], ['long narrow face with high cheekbones', 1],
    ['heart-shaped face with a softly pointed chin', 1], ['oval-square face with a strong defined jaw', 1], ['soft V-shaped face with a delicate jaw', 1]],
  eyeShape: [['large round eyes', 1], ['almond-shaped eyes', 1.3], ['deep-set eyes', 0.8], ['slightly hooded eyes', 0.8], ['upturned almond eyes', 0.8]],
  eyeColor: [['dark brown', 4], ['warm brown', 3], ['honey-brown', 2], ['hazel', 1.2], ['green', 0.3], ['grey', 0.15], ['blue', 0.15]],
  brows: [['thick straight dark brows', 1], ['thick softly arched dark brows', 1], ['bushy natural dark brows', 1], ['medium natural brows', 0.8], ['high-arched thick brows', 0.8]],
  nose: [['small button nose', 1], ['small straight nose', 1], ['straight nose with a defined tip', 1], ['long straight nose with a narrow bridge', 1], ['prominent straight nose', 1], ['softly curved nose', 0.8]],
  lips: [['medium lips with a soft cupid\'s bow', 1], ['full lips', 1.2], ['very full lips', 0.8], ['medium-full lips with a defined cupid\'s bow', 1], ['wide full lips', 0.7]],
  hairColor: [['black', 4], ['blue-black', 2], ['dark brown', 3]],
  texture: [['straight', 3], ['wavy', 3], ['curly', 2], ['coily', 0.6]],
  facialHair: [['clean-shaven', 1], ['short neat stubble', 1], ['trimmed full beard', 1.2], ['short boxed beard and moustache', 1], ['thick full beard', 0.8]],
};
const MOODS = {
  bare: 'bare fresh skin with almost no makeup', natural: 'soft natural makeup', soft_glam: 'soft glam makeup with gentle contour and a pink gloss',
  full_glam: 'full glam makeup with winged liner and long lashes', red_lip: 'classic bold red lip with clean liner',
  editorial: 'editorial graphic eyeliner with matte nude lips', bronze: 'warm bronze glow makeup with warm-peach eyeshadow',
};
const HAIR_STYLES = ['worn in a sleek blow-out', 'worn loose and natural', 'pulled into a low ponytail', 'in a loose low updo with face-framing strands', 'with a curtain fringe', 'cut in a blunt chin-length bob with a fringe', 'with a side-swept fringe'];

// The 12 starting profiles, as seeds (never templates). No seed carries a skin tone.
export const SEEDS = [
  { key: 'soft_round_glow', label: 'Soft round glow', set: { face: 'round face with full cheeks', eyeColor: 'honey-brown' }, mood: 'soft_glam' },
  { key: 'long_editorial', label: 'Long striking editorial', set: { face: 'long narrow face with high cheekbones', nose: 'long straight nose with a narrow bridge' }, mood: 'editorial', hairStyle: 'cut in a blunt chin-length bob with a fringe' },
  { key: 'natural_bold_brows', label: 'Natural bold brows', set: { brows: 'bushy natural dark brows', nose: 'prominent straight nose' }, mood: 'bare', hairStyle: 'worn loose and natural' },
  { key: 'sculpted_glam', label: 'Sculpted full glam', set: { face: 'soft V-shaped face with a delicate jaw', eyeShape: 'almond-shaped eyes' }, mood: 'full_glam', hairStyle: 'worn in a sleek blow-out' },
  { key: 'red_lip', label: 'Classic red-lip elegance', set: { face: 'long oval face with high cheekbones' }, mood: 'red_lip', hairStyle: 'with a side-swept fringe' },
  { key: 'strong_jaw', label: 'Strong jaw, high brows', set: { face: 'oval-square face with a strong defined jaw', brows: 'high-arched thick brows' }, mood: 'bronze' },
  { key: 'fresh_bare', label: 'Fresh and bare', set: { face: 'soft oval face' }, mood: 'bare' },
  { key: 'soft_grunge', label: 'Soft grunge fringe', set: { face: 'heart-shaped face with a softly pointed chin', brows: 'bushy natural dark brows' }, mood: 'natural', hairStyle: 'with a curtain fringe' },
  { key: 'evening_volume', label: 'Evening volume', set: { texture: 'wavy' }, mood: 'full_glam', hairStyle: 'pulled into a low ponytail' },
  { key: 'signature_glam', label: 'Signature glam', set: { lips: 'very full lips', brows: 'thick straight dark brows' }, mood: 'full_glam', hairStyle: 'in a loose low updo with face-framing strands', lenses: 'light hazel-green' },
  { key: 'warm_bronze_glam', label: 'Warm bronze glam', set: { texture: 'curly' }, mood: 'bronze' },
  { key: 'soft_natural_waves', label: 'Soft natural waves', set: { texture: 'wavy', eyeShape: 'almond-shaped eyes' }, mood: 'natural' },
];

export const CORE = ['face', 'eyeShape', 'eyeColor', 'brows', 'nose', 'lips', 'hair', 'skin'];
const SIMILAR_RE = /\b(look ?alike|look the same|same (?:look|face|features)|similar[- ]looking|look similar|identical twins?|twins?)\b|نفس الشكل|نفس الملامح|متشابهين|متشابهات|يشبهون|يشبهوا|تشبه بعض|توأم|توام/i;
export const wantsSimilar = (request, body = {}) => body.allow_similar === true || SIMILAR_RE.test(String(request || ''));

// What the owner already described (those features are never chosen here).
const OWNER_FACE = /\b(round|oval|heart[- ]shaped|square|long|narrow|v[- ]shaped|diamond)\b[^.,;]{0,12}\bface\b|وجه (?:دائري|مدور|بيضاوي|طويل)/i;
const OWNER_NOSE = /\bnose\b|انف|أنف/i;
const OWNER_LIPS = /\blips?\b|شفايف|شفاه/i;
const OWNER_BROWS = /\b(?:eye)?brows?\b|حواجب/i;
const OWNER_FACIAL_HAIR = /\b(beard(?:ed)?|moustache|mustache|goatee|stubble|clean[- ]shaven|shaved)\b|لحية|لحيه|شنب|ذقن/i;
const OWNER_EYESHAPE = /\b(almond|round|hooded|deep-set|upturned|doe)\b[^.,;]{0,10}\beyes\b/i;
export function ownerDescribed(request, describeFn) {
  const t = String(request || '');
  const d = describeFn(t);
  return {
    face: OWNER_FACE.test(t), eyeShape: OWNER_EYESHAPE.test(t), eyeColor: d.eyes.length > 0, brows: OWNER_BROWS.test(t), facialHair: OWNER_FACIAL_HAIR.test(t), nose: OWNER_NOSE.test(t), lips: OWNER_LIPS.test(t),
    hair: d.hair.length > 0 || d.texture.length > 0, hairColor: d.hair.length > 0, texture: d.texture.length > 0, skin: d.skin.length > 0,
  };
}

const rngFrom = (rng) => (typeof rng === 'function' ? rng : () => {
  const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] / 4294967296;
});
const pickW = (list, r) => { const total = list.reduce((s, [, w]) => s + w, 0); let x = r() * total; for (const [v, w] of list) { x -= w; if (x < 0) return v; } return list.at(-1)[0]; };
const pick = (list, r) => list[Math.floor(r() * list.length) % list.length];

// Balanced skin band: least used so far in this project, ties broken at random (every band appears once per 5 people).
export function pickBand(counts = {}, r) {
  const min = Math.min(...SKIN_BANDS.map((b) => counts[b.key] || 0));
  return pick(SKIN_BANDS.filter((b) => (counts[b.key] || 0) === min), r);
}

// Grey: no age threshold. A small chance that grows gently with age; the form varies.
export function greyFor(age, r) {
  const a = Number(age) || 30;
  const chance = Math.min(0.5, 0.02 + Math.max(0, a - 21) * 0.008);
  if (r() >= chance) return null;
  return pickW([['with a few grey strands', 3], ['with a soft grey streak', 2], ['with salt-and-pepper grey', Math.max(0.3, (a - 30) / 15)], ['that has turned fully grey', Math.max(0.1, (a - 45) / 15)]], r);
}

const shared = (a, b) => CORE.filter((k) => a[k] && b[k] && a[k] === b[k]).length;

// Chooses the missing features for one person. Returns { features, text, fields, band, seed, redraws }.
// opts: gender ('woman'|'man'), age, owner (from ownerDescribed), recent (last features, newest first),
// bandCounts, similar (owner asked for similar-looking people), rng, region ('gulf'|'levant'|null).
export function choosePerson(opts = {}) {
  const r = rngFrom(opts.rng);
  const owner = opts.owner || {};
  const recent = (opts.recent || []).slice(0, 8);
  const man = opts.gender === 'man';
  // Owner asked for similar-looking people: reuse the newest person's natural features (styling may change).
  if (opts.similar && recent[0]) return render({ ...recent[0], seed: recent[0].seed || null, mood: recent[0].mood }, { man, owner, reused: true, covered: opts.covered });
  const band = owner.skin ? null : pickBand(opts.bandCounts, r);
  let best = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const seed = man ? null : pick(SEEDS, r);
    const f = { seed: seed?.key || null, mood: seed?.mood || pick(Object.keys(MOODS), r), hairStyle: seed?.hairStyle || pick(HAIR_STYLES, r), lenses: seed?.lenses || null };
    const from = (k) => seed?.set?.[k] || pickW(W[k], r);
    if (!owner.face) f.face = from('face');
    if (!owner.eyeShape) f.eyeShape = from('eyeShape');
    if (!owner.eyeColor) f.eyeColor = from('eyeColor');
    if (!owner.brows) f.brows = from('brows');
    if (!owner.nose) f.nose = from('nose');
    if (!owner.lips) f.lips = from('lips');
    if (!owner.hairColor) f.hairColor = pickW(W.hairColor, r);
    if (!owner.texture) f.texture = from('texture');
    f.hair = owner.hair ? null : `${f.hairColor || ''}|${f.texture || ''}`;
    if (band) { f.band = band.key; f.skin = `${band.key}`; f.skinText = pick(band.options, r); f.undertone = f.skinText.startsWith('olive') ? 'olive' : pick(UNDERTONES, r); }
    if (man) { f.facialHair = owner.facialHair ? null : pickW(W.facialHair, r); f.mood = null; f.hairStyle = null; f.lenses = null; }
    if (!owner.hairColor) f.grey = greyFor(opts.age, r);
    const worst = recent.reduce((m, x) => Math.max(m, shared(f, x)), 0);
    if (!best || worst < best.worst) best = { f, worst, attempt };
    if (worst < 4) break;
  }
  return render(best.f, { man, owner, redraws: best.attempt, covered: opts.covered });
}

function render(f, { man, owner, reused = false, redraws = 0, covered = false }) {
  const fields = {};
  const eyes = [f.eyeColor, f.eyeShape].filter(Boolean);
  if (f.face) fields.face = f.face;
  if (eyes.length) fields.eyes = f.eyeColor && f.eyeShape ? `${f.eyeColor} ${f.eyeShape}` : f.eyeShape || `${f.eyeColor} eyes`;
  if (f.brows) fields.brows = f.brows;
  if (f.nose) fields.nose = f.nose;
  if (f.lips) fields.lips = f.lips;
  if (f.skinText) fields.skin = `${f.skinText} with ${f.undertone === 'olive' ? 'an' : 'a'} ${f.undertone} undertone`;
  if (f.hairColor || f.texture) {
    const natural = `${[f.hairColor, f.texture].filter(Boolean).join(' ')} hair`;
    fields.hair = `${natural}${f.grey ? ` ${f.grey}` : ''}${covered && !man ? ', mostly hidden under a softly draped shayla' : !man && f.hairStyle ? ` ${f.hairStyle}` : ''}`;
  }
  if (man && f.facialHair) fields.marks = f.facialHair;
  const makeup = !man && f.mood ? `${MOODS[f.mood]}${f.lenses ? `, ${f.lenses} tinted lenses` : ''}` : '';
  const text = [fields.face, fields.skin, fields.eyes, fields.brows, fields.nose, fields.lips, fields.hair, fields.marks].filter(Boolean).join(', ');
  const seed = SEEDS.find((s) => s.key === f.seed);
  return { features: f, fields, makeup, text, band: f.band || null, seed: seed ? seed.label : null, reused, redraws, owner_kept: Object.keys(owner).filter((k) => owner[k]) };
}

// Per-project memory of the last 8 people (words only) and how often each skin band was used. Stored in prefs.
export async function loadMemory(db, getPref, projectId) {
  if (!db) return { recent: [], bandCounts: {} };
  const m = await getPref(db, 'diversity', projectId || 'global').catch(() => null);
  return { recent: Array.isArray(m?.recent) ? m.recent : [], bandCounts: m?.bandCounts && typeof m.bandCounts === 'object' ? m.bandCounts : {} };
}
export async function saveMemory(db, setPref, projectId, mem, features) {
  if (!db) return;
  const keep = Object.fromEntries([...CORE, 'seed', 'mood', 'hairColor', 'texture', 'band', 'skinText', 'undertone'].map((k) => [k, features[k] ?? null]));
  const recent = [keep, ...(mem.recent || [])].slice(0, 8);
  const bandCounts = { ...(mem.bandCounts || {}) };
  if (features.band) bandCounts[features.band] = (bandCounts[features.band] || 0) + 1;
  await setPref(db, 'diversity', projectId || 'global', JSON.stringify({ recent, bandCounts })).catch(() => {});
}
