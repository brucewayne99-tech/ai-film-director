import { choosePerson } from './diversity.js';

// Look and body choices offered to the owner when a character's appearance is not described.
// These are owner-selectable options covering a wide range (skin depth, hair, features, makeup style), never a rule
// that a nationality has one face: the owner picks, and the picked text becomes the character's locked identity.
// Labels are bilingual because the owner works in Arabic and English. All characters are adults (21+).

export const LOOKS = [
  { key: 'gulf_glam', label: 'Gulf glam', ar: 'خليجي فخم', text: 'oval face with high cheekbones, large dark-brown almond eyes lined with black kohl and long lashes, thick bold groomed black brows, straight refined nose, full lips in a nude-brown lipstick, warm olive-tan skin with a satin finish, long thick glossy black hair, soft contour and Gulf-style glam makeup' },
  { key: 'soft_natural', label: 'Soft natural', ar: 'ناعم طبيعي', text: 'soft heart-shaped face, warm light wheat-toned skin with visible natural texture, gently arched dark-brown brows, honey-brown eyes, small rounded nose, medium natural lips, long soft dark-brown waves, minimal fresh makeup' },
  { key: 'bronze', label: 'Bronze beauty', ar: 'سمراء برونزية', text: 'defined cheekbones and a slim jaw, deep bronze-brown skin with a warm golden glow, almond dark eyes with subtle winged liner, full natural brows, full lips with a soft gloss, long black curly hair, warm glowing makeup' },
  { key: 'fair_elegant', label: 'Fair and elegant', ar: 'بيضاء أنيقة', text: 'long oval face with a refined jaw, fair skin with a warm undertone and a few faint beauty marks, hazel-green eyes, straight dark brows, slim straight nose, defined medium lips in rose, sleek straight dark hair to the shoulders, polished elegant makeup' },
  { key: 'hijabi_modern', label: 'Modern hijabi', ar: 'محجبة عصرية', text: 'round soft face, medium tan skin with a fresh glow, large dark eyes with winged liner and lashes, feathered dark brows, soft rounded nose, full lips in a matte nude, hair fully covered by a softly draped beige chiffon shayla' },
  { key: 'striking', label: 'Striking features', ar: 'ملامح حادة', text: 'angular face with sharp cheekbones and a strong jaw, medium-deep olive skin, deep-set dark eyes with smoky makeup, high-arched black brows, slightly curved prominent nose, full defined lips, sleek black hair pulled into a low bun' },
  { key: 'girl_next_door', label: 'Girl next door', ar: 'بنت عادية حلوة', text: 'round friendly face with dimples, light-medium warm skin with a few freckles on the nose, bright dark-brown eyes, natural brows, small nose, soft pink lips, shoulder-length wavy dark hair, almost no makeup' },
];

export const BODIES = [
  { key: 'petite', label: 'Petite and slim', ar: 'قصيرة ونحيفة', text: 'petite, about 155 cm, slim frame, narrow shoulders, small waist' },
  { key: 'slim_tall', label: 'Tall and slim', ar: 'طويلة ونحيفة', text: 'tall, about 172 cm, slim model-like frame, long legs, narrow waist' },
  { key: 'athletic', label: 'Athletic', ar: 'رياضية', text: 'average height, toned athletic build, defined shoulders and arms, firm legs' },
  { key: 'average', label: 'Average', ar: 'متوسطة', text: 'average height, about 163 cm, average natural build' },
  { key: 'curvy', label: 'Curvy (hourglass)', ar: 'ممتلئة القوام', text: 'average height, curvy hourglass figure, full bust and hips, defined waist' },
  { key: 'full', label: 'Full-figured', ar: 'مليانة', text: 'full-figured, soft rounded body, full arms and thighs' },
];

export const lookByKey = (k) => LOOKS.find((l) => l.key === k) || null;
export const bodyByKey = (k) => BODIES.find((b) => b.key === k) || null;
// Option label shown in pickers and accepted back as an answer.
export const optionLabel = (o) => `${o.label} · ${o.ar}`;

// ---- Regional beauty aesthetic (owner's standing direction, 2026-12-17) ------------------------------------
// The owner asked that "a beautiful Saudi girl" or "Gulf beauty" be understood without describing it. When the
// request names a Gulf/Saudi woman and gives no look, the Director picks one of several Gulf-aesthetic looks
// (rotated so every film is not the same face) and says so; the owner can change it with "Change look".
export const REGION_RE = /\b(saudi|gulf|khaleeji|khaleegi|emirati|kuwaiti|qatari|bahraini|omani|riyadh|jeddah|dubai)\b|سعودي|سعودية|سعوديه|خليجي|خليجية|خليجيه|اماراتي|إماراتي|كويتي|قطري|بحريني|عماني|نجدية|حجازية/i;
export const FEMALE_RE = /\b(woman|women|girl|girls|lady|she|her|female|bride|wife)\b|بنت|بنات|فتاة|فتيات|امرأة|امراة|مرأة|سيدة|صبية|عروس|زوجة/i;
export const BEAUTY_RE = /\b(beautiful|pretty|gorgeous|attractive|stunning|hot|sexy|cute|glamorous|elegant)\b|جميلة|جميله|حلوة|حلوه|حلوى|فاتنة|مثيرة|جذابة|كيوت|أنيقة|انيقة|فخمة/i;
export const HIJAB_RE = /hijab|shayla|niqab|veil|headscarf|محجبة|حجاب|شيلة|نقاب/i;
// Gulf signature glam (built from the style reference the owner sent on 2026-12-17) is listed first in the look
// picker. Since 2026-12-18 it is no longer an automatic default: without a picked look the Director varies the look
// with the diversity library (diversity.js).

LOOKS.push({ key: 'gulf_soft', label: 'Gulf soft glam', ar: 'خليجي ناعم', text: 'soft oval face with full cheeks, warm honey-tan skin with a luminous glow, large dark doe eyes with soft brown kohl and fluffy lashes, thick softly arched dark brows, small refined nose, full lips in a rosy-nude gloss, very long silky black hair with soft waves, Gulf-style soft glam makeup with gentle contour and highlight' });

LOOKS.unshift({ key: 'gulf_signature', label: 'Gulf signature glam', ar: 'جمال خليجي', text: 'soft oval face with full youthful cheeks and defined cheekbones, warm golden-tan glowing skin, striking light hazel-green eyes with sharp black winged eyeliner and long full lashes, thick dark sculpted brows with a soft straight arch, small refined nose, full plump glossy rosy-nude lips, a tiny beauty mark on the cheek, jet-black hair in a loose low updo with soft face-framing strands, glowing Gulf-style glam makeup with warm bronze eyeshadow, soft contour and luminous highlight, delicate thin gold necklace' });

// Age the owner wrote ("23", "٢٣", "بعمر ال ٢٣", "23-year-old"). Under 21 becomes 21: everyone is an adult.
export function ageFrom(text) {
  const t = String(text || '').replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));
  const m = t.match(/(?:\bage[d]?\s*|بعمر\s*(?:ال)?\s*|عمرها\s*|عمره\s*|عمر\s*(?:ال)?\s*)(\d{2})\b/i) || t.match(/\b(\d{2})\s*(?:-?\s*years?(?:-old)?|yo\b|y\/o|سنة|سنه|عام|سنين)/i)
    || t.match(/(?:\b(?:woman|girl|lady|man|guy)\b|بنت|فتاة|امرأة|شب|شاب)[^.\d]{0,30}?,\s*(\d{2})\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n < 21 ? 21 : n > 90 ? null : n;
}

// Who the owner named, in the words an image model understands (models default to a European face otherwise).
export function regionPhrase(text) {
  const t = String(text || '');
  if (/saudi|riyadh|jeddah|سعودي|سعودية|سعوديه|نجدية|حجازية/i.test(t)) return 'Saudi Arabian woman with Khaleeji Arab features';
  if (/emirati|dubai|اماراتي|إماراتي/i.test(t)) return 'Emirati woman with Khaleeji Arab features';
  if (/kuwaiti|كويتي/i.test(t)) return 'Kuwaiti woman with Khaleeji Arab features';
  if (/qatari|قطري/i.test(t)) return 'Qatari woman with Khaleeji Arab features';
  if (/bahraini|بحريني/i.test(t)) return 'Bahraini woman with Khaleeji Arab features';
  if (/omani|عماني/i.test(t)) return 'Omani woman with Khaleeji Arab features';
  return 'Gulf Arab (Khaleeji) woman';
}

// Adds the region and a young age to a chosen look when the owner asked for a Gulf woman and the look text
// does not say so already (picked looks describe features, not origin).
export function regionalize(face, request) {
  const f = String(face || '');
  if (!f || !FEMALE_RE.test(request) || !REGION_RE.test(request) || /saudi|khaleeji|gulf|emirati|kuwaiti|qatari|bahraini|omani|\barab/i.test(f)) return f;
  return `${BEAUTY_RE.test(request) ? 'strikingly beautiful ' : ''}${ageWords(request)} ${regionPhrase(request)}, ${f}`;
}

const ageWords = (t) => { const a = ageFrom(t); return a ? `${a}-year-old` : 'young'; };

const hash = (t) => { let x = 2166136261; for (const c of String(t)) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };

// What the request implies about the main woman's look. Returns null when nothing applies.
export function impliedLook(text, seed = '', opts = {}) {
  const t = String(text || '');
  if (!FEMALE_RE.test(t)) return null;
  const region = REGION_RE.test(t), beauty = BEAUTY_RE.test(t);
  if (!region && !beauty) return null;
  const n = ageFrom(t);
  const age = n ? `${n}-year-old` : 'young adult in her early twenties';
  if (region) {
    if (opts.describeOnly) return { look: null, age, region: true };
    const p = choosePerson({ gender: 'woman', age: n, covered: HIJAB_RE.test(t) });
    return { look: null, age, region: true, person: p, text: `${beauty ? 'strikingly beautiful ' : ''}${n ? `${n}-year-old` : 'young'} ${regionPhrase(t)}, ${p.text}${p.makeup ? `, ${p.makeup}` : ''}`,
      why: `You asked for a ${beauty ? 'beautiful ' : ''}${/saudi|سعودي/i.test(t) ? 'Saudi' : 'Gulf'} woman${n ? ` aged ${n}` : ''} without describing her: the Director chose a varied look${p.seed ? ` (starting idea: ${p.seed})` : ''}. Change it any time with Change look.` };
  }
  return { look: null, age, prefix: `strikingly beautiful ${n ? `${n}-year-old` : 'young'} woman, youthful fresh face, `, why: 'You asked for a beautiful woman: flattering beauty styling and light.' };
}
