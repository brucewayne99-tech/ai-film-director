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
const HIJAB_RE = /hijab|shayla|niqab|veil|headscarf|محجبة|حجاب|شيلة|نقاب/i;
const GULF_KEYS = ['gulf_glam', 'bronze', 'fair_elegant', 'striking', 'gulf_soft'];

LOOKS.push({ key: 'gulf_soft', label: 'Gulf soft glam', ar: 'خليجي ناعم', text: 'soft oval face with full cheeks, warm honey-tan skin with a luminous glow, large dark doe eyes with soft brown kohl and fluffy lashes, thick softly arched dark brows, small refined nose, full lips in a rosy-nude gloss, very long silky black hair with soft waves, Gulf-style soft glam makeup with gentle contour and highlight' });

const hash = (t) => { let x = 2166136261; for (const c of String(t)) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };

// What the request implies about the main woman's look. Returns null when nothing applies.
export function impliedLook(text, seed = '') {
  const t = String(text || '');
  if (!FEMALE_RE.test(t)) return null;
  const region = REGION_RE.test(t), beauty = BEAUTY_RE.test(t);
  if (!region && !beauty) return null;
  if (region) {
    const keys = HIJAB_RE.test(t) ? ['hijabi_modern'] : GULF_KEYS;
    const look = lookByKey(keys[hash(`${seed}|${t}`) % keys.length]);
    const glam = /kohl/.test(look.text) ? '' : ', finished with Gulf-style glam: kohl-lined eyes, long lashes, sculpted brows and delicate gold jewelry';
    return { look, text: `strikingly beautiful young woman, ${look.text}${glam}`, why: `You asked for a ${beauty ? 'beautiful ' : ''}Saudi/Gulf woman: the Director chose the "${look.label} · ${look.ar}" look. Change it any time with Change look.` };
  }
  return { look: null, prefix: 'strikingly beautiful, ', why: 'You asked for a beautiful woman: flattering beauty styling and light.' };
}
