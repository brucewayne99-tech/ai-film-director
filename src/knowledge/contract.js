// Attribute contract: the short list of things that must be right in an image, built before any prompt is sent.
// Critical = identity-level (gender, age band, origin look, skin, hair, eyes, body type, people count, anything the
// owner stated). Important = what makes the scene the scene (setting, outfit, framing). Minor = lighting details,
// styling, composition: recorded, never a failure.
//
// Identity is described with VISIBLE characteristics (skin depth, hair colour and texture, eye colour, build), never
// with a nationality label alone. Regional range profiles describe the real spread of a region, not one face: they
// are used to notice when a prompt drifts outside that spread without the owner asking for it.
import { ageFrom } from './looks.js';

// ---- Trait vocabulary (English + Arabic) ------------------------------------------------------------------------
// Each attribute has classes; each class has words. A word only counts when it sits next to its noun (skin, hair,
// eyes, body...), so "dark eyes" never reads as dark skin.
export const TRAITS = {
  skin: {
    nouns: ['skin', 'complexion', 'skin tone', 'skinned', 'بشرة', 'بشرتها', 'بشرته', 'لون'],
    classes: {
      fair: ['fair', 'light', 'pale', 'porcelain', 'alabaster', 'ivory', 'milky', 'rosy-pale', 'بيضاء', 'بيضا', 'فاتحة', 'فاتح', 'ابيض', 'أبيض'],
      medium: ['wheat', 'wheatish', 'wheat-toned', 'olive', 'honey', 'honey-tan', 'medium', 'light-medium', 'beige', 'caramel', 'golden-tan', 'tan', 'tanned', 'sun-kissed', 'حنطية', 'حنطي', 'قمحية', 'قمحي', 'حنطاوية'],
      deep: ['bronze', 'bronzed', 'deep', 'dark', 'deep-brown', 'brown', 'ebony', 'mocha', 'chocolate', 'umber', 'سمراء', 'سمرا', 'اسمر', 'أسمر', 'سمراوية', 'داكنة', 'غامقة'],
    },
  },
  hair: {
    nouns: ['hair', 'hairstyle', 'curls', 'waves', 'locks', 'braid', 'braids', 'bun', 'updo', 'ponytail', 'شعر', 'شعرها', 'شعره'],
    classes: {
      black: ['black', 'jet-black', 'raven', 'ink-black', 'اسود', 'أسود', 'سوداء', 'سودا'],
      brown: ['brown', 'dark-brown', 'chestnut', 'brunette', 'light-brown', 'mocha', 'بني', 'بنية', 'كستنائي'],
      blonde: ['blonde', 'blond', 'platinum', 'golden-blonde', 'honey-blonde', 'ash-blonde', 'flaxen', 'اشقر', 'أشقر', 'شقراء', 'شقرا'],
      red: ['red', 'auburn', 'ginger', 'copper', 'strawberry', 'احمر', 'أحمر', 'حمراء'],
      grey: ['grey', 'gray', 'silver', 'white', 'salt-and-pepper', 'grey-streaked', 'gray-streaked', 'رمادي', 'شايب', 'أشيب', 'شيب'],
    },
  },
  texture: {
    nouns: ['hair', 'curls', 'waves', 'شعر', 'شعرها'],
    classes: {
      straight: ['straight', 'sleek', 'poker-straight', 'silky', 'ناعم', 'سايح', 'مسدول'],
      wavy: ['wavy', 'waves', 'loose-wave', 'soft-wave', 'مموج', 'متموج', 'ويفي'],
      curly: ['curly', 'curls', 'coily', 'kinky', 'ringlet', 'ringlets', 'كيرلي', 'مجعد', 'كيرلى'],
    },
  },
  eyes: {
    nouns: ['eyes', 'eye', 'irises', 'gaze', 'عيون', 'عيونها', 'عينين', 'عينيها', 'عيناها'],
    classes: {
      dark: ['brown', 'dark', 'dark-brown', 'black', 'espresso', 'deep-brown', 'chocolate', 'doe', 'بني', 'بنية', 'سوداء', 'سود', 'غامقة'],
      hazel: ['hazel', 'hazel-green', 'honey', 'amber', 'light-brown', 'golden-brown', 'عسلي', 'عسلية'],
      green: ['green', 'emerald', 'olive-green', 'خضراء', 'خضر', 'أخضر', 'اخضر'],
      blue: ['blue', 'ice-blue', 'sky-blue', 'azure', 'زرقاء', 'زرق', 'أزرق', 'ازرق'],
      grey: ['grey', 'gray', 'steel-grey', 'رمادية'],
    },
  },
};

// Build: matched as phrases because "slim waist" or "full lips" must not count as a body type.
export const BUILDS = {
  petite: /\bpetite\b|\bshort (?:and|woman|girl|frame)|قصيرة|قصيره/i,
  tall: /\btall\b|طويلة|طويله/i,
  slim: /\b(?:slim|slender|thin|skinny|lean)(?: model-like)? (?:frame|build|body|figure|physique)\b|\bskinny\b|\bmodel-like frame\b|نحيفة|نحيفه|رشيقة|رشيقه|ضعيفة/i,
  curvy: /\bcurvy\b|\bhourglass\b|\bvoluptuous\b|ممتلئة القوام|منحنيات|كيرفي/i,
  full: /\bfull-figured\b|\bplus-size\b|\bchubby\b|\boverweight\b|\bheavy-set\b|\bheavyset\b|مليانة|مليانه|سمينة|سمينه|بدينة/i,
  athletic: /\bathletic\b|\btoned\b|\bmuscular\b|\bfit (?:build|body|frame)\b|رياضية|رياضيه/i,
};
// Pairs that cannot describe the same overall body.
export const BUILD_CONFLICTS = [['slim', 'full'], ['petite', 'tall'], ['slim', 'curvy'], ['athletic', 'full']];

const FEMALE = /\b(woman|women|girl|lady|female|she|her|bride|wife|mother|actress)\b|بنت|فتاة|امرأة|امراة|سيدة|صبية|عروس|زوجة|ست\b/i;
const MALE = /\b(man|men|guy|male|he|his|groom|husband|father|gentleman|boy)\b|رجل|شاب|شب\b|ولد|زوج|عريس/i;
const MALE_MARKS = /\b(beard|bearded|mustache|moustache|stubble|goatee)\b/i;
const OLD_WORDS = /\b(mature|middle-aged|elderly|older woman|older man|aged face|wrinkles|wrinkled|crow'?s feet|ageing|aging|senior|grandmother|grandfather|weathered face)\b/i;
const YOUNG_WORDS = /\b(teen|teenage|girlish|childlike|baby[- ]faced|very young|youthful|young girl|young boy)\b/i;
const NUM_WORDS = { two: 2, three: 3, four: 4, five: 5, couple: 2, pair: 2, 'اثنين': 2, 'اثنتين': 2, 'ثلاث': 3, 'ثلاثة': 3, 'اربع': 4, 'أربع': 4 };

// ---- Regional range profiles ------------------------------------------------------------------------------------
// Written in our own words as broad ranges, for the owner to review before use (reviewed state lives in prefs).
// `uncommon` lists traits that sit outside the usual spread: a prompt that adds them without the owner asking is a
// likely drift toward a model's default face. The owner can always ask for them; owner words win.
export const PROFILES = {
  gulf: {
    key: 'gulf', label: 'Saudi / Gulf (Khaleeji)', ar: 'سعودي / خليجي',
    match: /\b(saudi|ksa|gulf|khaleeji|khaleegi|emirati|kuwaiti|qatari|bahraini|omani|riyadh|jeddah|dammam|dubai|abu dhabi|najdi|hijazi)\b|سعودي|سعودية|سعوديه|خليجي|خليجية|خليجيه|اماراتي|إماراتي|اماراتية|كويتي|كويتية|قطري|قطرية|بحريني|بحرينية|عماني|عمانية|نجدية|حجازية/i,
    range: {
      skin: 'from light wheat through olive and golden tan to deep bronze; warm or neutral undertones',
      hair: 'black or dark brown, from straight to curly; grey with age',
      eyes: 'mostly dark brown; hazel, honey or green less common',
      faces: 'wide variety of face shapes and features; no single "Saudi face"',
    },
    skin: ['fair', 'medium', 'deep'], hair: ['black', 'brown', 'grey'], eyes: ['dark', 'hazel', 'green'],
    uncommon: { hair: ['blonde', 'red'], eyes: ['blue', 'grey'], words: ['porcelain', 'alabaster', 'rosy-pale', 'freckled pale', 'pinkish pale'] },
    phrase: (g, c) => `${c ? `${c} ` : 'Saudi Arabian '}${g} with Khaleeji Arab features`,
    // Coherent combinations the Director can pick from when nobody described the person (rotated by request).
    samples: [
      { skin: 'warm olive-tan skin', hair: 'black hair', eyes: 'dark brown eyes' },
      { skin: 'light wheat-toned skin with a warm undertone', hair: 'dark brown hair', eyes: 'dark brown eyes' },
      { skin: 'deep bronze-brown skin', hair: 'black hair', eyes: 'dark brown eyes' },
      { skin: 'warm golden-tan skin', hair: 'black hair', eyes: 'honey-hazel eyes' },
      { skin: 'medium olive skin', hair: 'black hair', eyes: 'dark brown eyes' },
    ],
  },
  levant: {
    key: 'levant', label: 'Levantine (Jordan, Palestine, Lebanon, Syria)', ar: 'شامي / أردني',
    match: /\b(jordan|jordanian|amman|lebanese|lebanon|beirut|syrian|syria|damascus|palestinian|palestine|levant|levantine)\b|أردني|اردني|أردنية|اردنية|لبناني|لبنانية|سوري|سورية|فلسطيني|فلسطينية|شامي|شامية/i,
    range: {
      skin: 'from fair through olive to light tan',
      hair: 'black, dark brown or light brown, sometimes dark blonde; straight to curly',
      eyes: 'dark brown most often; hazel, green and some blue',
      faces: 'wide variety of features; no single "Levantine face"',
    },
    skin: ['fair', 'medium'], hair: ['black', 'brown', 'blonde', 'grey'], eyes: ['dark', 'hazel', 'green', 'blue'],
    uncommon: { hair: ['red'], eyes: [], words: ['porcelain', 'alabaster'] },
    phrase: (g, c) => `${c ? `${c} ` : 'Levantine Arab '}${g} with Levantine Arab features`,
    samples: [
      { skin: 'fair skin with a warm undertone', hair: 'dark brown hair', eyes: 'hazel eyes' },
      { skin: 'light olive skin', hair: 'black hair', eyes: 'dark brown eyes' },
      { skin: 'fair skin', hair: 'light brown hair', eyes: 'green eyes' },
      { skin: 'warm olive skin', hair: 'dark brown hair', eyes: 'dark brown eyes' },
    ],
  },
};
const COUNTRY = [
  [/\b(saudi|ksa|riyadh|jeddah|dammam|najdi|hijazi)\b|سعودي|سعودية|سعوديه|نجدية|حجازية/i, 'Saudi Arabian'],
  [/\b(emirati|dubai|abu dhabi)\b|اماراتي|إماراتي|اماراتية/i, 'Emirati'], [/\bkuwaiti\b|كويتي|كويتية/i, 'Kuwaiti'], [/\bqatari\b|قطري|قطرية/i, 'Qatari'],
  [/\bbahraini\b|بحريني|بحرينية/i, 'Bahraini'], [/\bomani\b|عماني|عمانية/i, 'Omani'],
  [/\b(jordan|jordanian|amman)\b|أردني|اردني|أردنية|اردنية/i, 'Jordanian'], [/\b(lebanese|lebanon|beirut)\b|لبناني|لبنانية/i, 'Lebanese'],
  [/\b(syrian|syria|damascus)\b|سوري|سورية/i, 'Syrian'], [/\b(palestinian|palestine)\b|فلسطيني|فلسطينية/i, 'Palestinian'],
];

// Names of other origins: in a prompt for a Gulf or Levantine person they pull the model to another default face.
export const ORIGIN_DRIFT = /\b(nordic|scandinavian|slavic|russian|ukrainian|eastern european|european|caucasian|anglo|celtic|irish|swedish|german|k-beauty|korean|japanese|chinese|east asian|latina|latino|brazilian)\b/gi;
// Wording that pulls many models toward one pale "default beauty" face. A warning, not a failure, unless it also
// contradicts a Critical trait.
export const STYLE_DRIFT = /\b(porcelain(?: doll)?|doll-like|ethereal elf(?:in)?|elven|fairy-like|snow white|alabaster skin|nordic beauty|scandinavian beauty|supermodel from (?:europe|russia))\b/gi;

// ---- Parsing ------------------------------------------------------------------------------------------------------
const norm = (t) => String(t || '').toLowerCase().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
const words = (t) => norm(t).replace(/:/g, ' : ').replace(/[^a-z0-9\u0600-\u06ff\s':-]/g, (c) => (/[,.;!?()]/.test(c) ? ' | ' : ' ')).split(/\s+/).filter(Boolean)
  // Arabic: drop a leading "و" (and) or "ال" (the) so "وشعر" and "الشعر" read as "شعر".
  .map((x) => (/^(و|ال)[\u0600-\u06ff]{3,}$/.test(x) ? x.replace(/^(وال|و|ال)/, '') : x));
const STOP_AFTER = new Set(['|', 'and', 'with', 'in', 'of', 'that', 'which', 'is', 'are']);

// Classes of one attribute found in a text, each with the word it came from.
export function traitsIn(text, attr) {
  const v = TRAITS[attr];
  const w = words(text);
  const found = new Map();
  const lookup = new Map();
  for (const [cls, list] of Object.entries(v.classes)) for (const x of list) lookup.set(x, cls);
  const nounAt = (i) => v.nouns.some((n) => (n.includes(' ') ? `${w[i]} ${w[i + 1]}` === n : w[i] === n || w[i] === `${n}s` || (n === 'skinned' && w[i].endsWith('-skinned'))));
  for (let i = 0; i < w.length; i++) {
    if (!nounAt(i)) continue;
    const window = [];
    // English adjectives come before the noun; Arabic adjectives and "hair: black" come after it.
    for (let j = i - 1; j >= Math.max(0, i - 4) && w[j] !== '|' && w[j] !== ':'; j--) window.push(w[j]);
    if (w[i].endsWith('-skinned')) window.push(w[i].replace(/-skinned$/, ''));
    const arabic = /[\u0600-\u06ff]/.test(w[i]);
    if (w[i + 1] === ':') for (let j = i + 2; j <= Math.min(w.length - 1, i + 5) && w[j] !== '|'; j++) window.push(w[j]);
    else if (arabic) for (let j = i + 1; j <= Math.min(w.length - 1, i + 2) && !STOP_AFTER.has(w[j]); j++) window.push(w[j]);
    for (const token of window) {
      for (const p of [token, ...token.split('-')]) {
        const cls = lookup.get(token) || lookup.get(p);
        if (!cls) continue;
        // "hazel-green" eyes are hazel; "dark-brown" hair is brown; "golden-brown" skin is medium.
        if (attr === 'eyes' && cls === 'green' && token.includes('hazel')) continue;
        if (attr === 'hair' && cls === 'black' && token.includes('brown')) continue;
        if (attr === 'skin' && cls === 'deep' && /golden|honey|light/.test(token)) continue;
        if (!found.has(cls)) found.set(cls, token);
        break;
      }
    }
  }
  return [...found.entries()].map(([cls, word]) => ({ cls, word }));
}

export function buildsIn(text) {
  return Object.entries(BUILDS).filter(([, re]) => re.test(String(text || ''))).map(([k]) => k);
}

export const regionOf = (text) => Object.values(PROFILES).find((p) => p.match.test(String(text || ''))) || null;
export const countryOf = (text) => (COUNTRY.find(([re]) => re.test(String(text || ''))) || [])[1] || '';
export function genderOf(text) {
  const t = String(text || '');
  const f = FEMALE.test(t), m = MALE.test(t) || MALE_MARKS.test(t);
  return f && !m ? 'woman' : m && !f ? 'man' : f && m ? 'mixed' : '';
}
export function countOf(text) {
  const t = norm(text);
  const m = t.match(/\b(two|three|four|five|couple|pair)\b|اثنين|اثنتين|ثلاث|ثلاثة|اربع|أربع/);
  if (m) return NUM_WORDS[m[0]] || null;
  const d = t.match(/\b([2-5])\s+(women|men|girls|people|friends|persons)\b/);
  return d ? Number(d[1]) : null;
}
export const ageBand = (n) => (!n ? '' : n < 30 ? 'young' : n < 45 ? 'adult' : 'mature');

// Every visible trait a text states (used for the owner's request, a spec subject, and a compiled prompt).
export function describe(text) {
  const t = String(text || '');
  const ages = [...norm(t).matchAll(/\b(\d{2})(?:\s*-?\s*(?:year|yo\b|y\/o)|\s*سنة|\s*سنه)/g)].map((m) => Number(m[1]));
  return {
    skin: traitsIn(t, 'skin'), hair: traitsIn(t, 'hair'), texture: traitsIn(t, 'texture'), eyes: traitsIn(t, 'eyes'),
    builds: buildsIn(t), gender: genderOf(t), ages: [...new Set(ages)], old: OLD_WORDS.test(t), young: YOUNG_WORDS.test(t),
    maleMarks: MALE_MARKS.test(t),
  };
}

// The owner's own English wording for a trait ("deep bronze skin"), or plain English for Arabic requests.
const NOUN_EN = { skin: 'skin', hair: 'hair', texture: 'hair', eyes: 'eyes' };
const CLASS_EN = {
  skin: { fair: 'fair skin', medium: 'warm wheat-toned skin', deep: 'deep bronze-brown skin' },
  hair: { black: 'black hair', brown: 'brown hair', blonde: 'blonde hair', red: 'red hair', grey: 'grey hair' },
  texture: { straight: 'straight hair', wavy: 'wavy hair', curly: 'curly hair' },
  eyes: { dark: 'dark brown eyes', hazel: 'hazel eyes', green: 'green eyes', blue: 'blue eyes', grey: 'grey eyes' },
};
function ownerPhrase(request, attr, list) {
  const t = String(request || '');
  const word = list[0].word;
  if (attr === 'texture') return list.map((x) => CLASS_EN.texture[x.cls]).filter(Boolean).join(', ');
  if (/[a-z]/i.test(word)) {
    const noun = attr === 'texture' ? 'hair' : NOUN_EN[attr];
    const m = t.match(new RegExp(`((?:[A-Za-z-]+\\s+){0,3}?)${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}((?:\\s+[A-Za-z-]+){0,2}?)\\s+${noun}s?\\b`, 'i'));
    if (m) {
      const lead = m[1].split(/\s+/).filter((x) => x && !/^(a|an|the|with|and|has|her|his|very|wearing|woman|man|girl|guy|lady)$/i.test(x) && !/^\d/.test(x)).slice(-2).join(' ');
      return `${lead ? `${lead} ` : ''}${word}${m[2] || ''} ${noun}`.replace(/\s+/g, ' ').trim();
    }
    return `${list.map((x) => x.word).join(' ')} ${NOUN_EN[attr]}`;
  }
  return list.map((x) => CLASS_EN[attr][x.cls]).filter(Boolean).join(', ');
}

// ---- Contract ---------------------------------------------------------------------------------------------------
const ATTR_LABEL = { gender: 'Gender', age: 'Age', origin: 'Origin look', skin: 'Skin tone', hair: 'Hair colour', texture: 'Hair texture', eyes: 'Eye colour', body: 'Body type', count: 'Number of people', setting: 'Setting', outfit: 'Main outfit', framing: 'Framing', explicit: 'Your exact words' };
export const attrLabel = (a) => ATTR_LABEL[a] || a;

const subjectText = (s = {}) => [s.age, ...Object.values(s.identity || {}), ...Object.values(s.physique || {}), s.styling?.wardrobe].filter(Boolean).join(', ');
const hash = (t) => { let x = 2166136261; for (const c of String(t)) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };
const first = (list) => (list && list.length ? list[0] : null);

// Builds the contract for one request and its spec. Owner words are locked and win over everything else.
// rules: matched correction rules (see corrections.js) that set an attribute's expected value for this context.
export function buildContract(request, spec = {}, opts = {}) {
  const rules = opts.rules || [];
  const req = describe(request);
  const region = regionOf(request);
  const country = countryOf(request);
  // A regional profile only shapes the contract after the owner approved it. Unapproved: the origin the owner named
  // is still required, but no traits are filled from the profile and nothing is dropped as "outside the range".
  // approvedProfiles undefined = all (pure callers and tests); the Worker always passes the owner's approved list.
  const approved = opts.approvedProfiles;
  const profileOn = Boolean(region) && (approved == null || [...approved].includes(region.key));
  const items = [];
  const subjects = spec.subjects || [];
  const add = (it) => items.push({ subject: 0, locked: false, ...it, label: attrLabel(it.attribute) });
  const s0 = subjects[0] || {};
  const specDesc = describe(subjectText(s0));
  const gender = req.gender && req.gender !== 'mixed' ? req.gender : specDesc.gender && specDesc.gender !== 'mixed' ? specDesc.gender : '';
  const reqAge = ageFrom(request);
  const specAge = Number((String(s0.age || '').match(/\d{2}/) || [])[0]) || null;
  const age = reqAge || specAge;
  if (subjects.length || gender) {
    if (gender) add({ attribute: 'gender', severity: 'critical', expected: { value: gender }, source: req.gender ? 'owner' : 'director', locked: Boolean(req.gender) });
    if (age) add({ attribute: 'age', severity: 'critical', expected: { value: age, band: ageBand(age), text: `${age}-year-old` }, source: reqAge ? 'owner' : 'director', locked: Boolean(reqAge) });
    if (region) add({ attribute: 'origin', severity: 'critical', expected: { region: region.key, country, text: region.phrase(gender || 'person', country), profile: profileOn }, source: 'owner', locked: true });
    // Visible traits: owner words first, then a matching rule, then the chosen look / Director's spec.
    for (const attr of ['skin', 'hair', 'texture', 'eyes']) {
      const own = req[attr];
      const rule = rules.find((r) => r.attribute === attr);
      // A Director/look trait outside the regional range is not accepted silently: it is dropped here (and flagged by
      // the validator) so the range fill below picks a coherent one instead. Owner words are always kept.
      const fromSpec = specDesc[attr].filter((x) => !(profileOn && region.uncommon[attr]?.includes(x.cls)) && !(profileOn && attr === 'skin' && region.uncommon.words.includes(x.word)));
      const ruleList = rule && rule.value ? traitsIn(`${rule.value} ${attr === 'eyes' ? 'eyes' : attr === 'skin' ? 'skin' : 'hair'}`, attr) : [];
      const pick = own.length ? { list: own, source: 'owner' } : rule && rule.value ? { list: ruleList.length ? ruleList : fromSpec, source: 'rule', rule } : fromSpec.length ? { list: fromSpec, source: 'director' } : null;
      if (!pick || !pick.list.length) continue;
      if (attr === 'texture' && pick.source === 'director') continue; // texture is Minor unless the owner said it
      add({
        attribute: attr, severity: 'critical',
        expected: { classes: pick.list.map((x) => x.cls), words: pick.list.map((x) => x.word), text: pick.source === 'rule' ? pick.rule.value : pick.source === 'owner' ? ownerPhrase(request, attr, pick.list) : null },
        source: pick.source, locked: pick.source === 'owner', rule_id: pick.rule?.id || null,
      });
    }
    // Nobody described skin, hair or eyes for a person with a named origin: pick one coherent combination from the
    // regional range (never the same face every time) and show it as the Director's choice.
    if (profileOn && !opts.noProfileFill) {
      const missing = ['skin', 'hair', 'eyes'].filter((a) => !items.some((i) => i.attribute === a));
      if (missing.length) {
        const sample = region.samples[hash(`${request}|${opts.seed || ''}`) % region.samples.length];
        const greyed = (age || 0) >= 45 ? { ...sample, hair: sample.hair.replace(/^(\w[\w -]*) hair$/, '$1 hair with grey streaks') } : sample;
        for (const attr of missing) {
          const list = traitsIn(greyed[attr], attr);
          if (list.length) add({ attribute: attr, severity: 'critical', expected: { classes: list.map((x) => x.cls), words: list.map((x) => x.word), text: greyed[attr] }, source: 'profile', locked: false });
        }
      }
    }
    const ownBuild = req.builds;
    const rb = rules.find((r) => r.attribute === 'body');
    const build = ownBuild.length ? { list: ownBuild, source: 'owner' } : rb ? { list: buildsIn(rb.value), source: 'rule', rule: rb } : specDesc.builds.length ? { list: specDesc.builds, source: 'director' } : null;
    if (build && build.list.length) add({ attribute: 'body', severity: 'critical', expected: { classes: build.list, text: build.source === 'rule' ? build.rule.value : null }, source: build.source, locked: build.source === 'owner', rule_id: build.rule?.id || null });
  }
  // Corrections about age, origin or gender add the owner's corrected wording to that item (never replace it).
  for (const r of rules.filter((x) => ['age', 'origin', 'gender'].includes(x.attribute) && x.value)) {
    const it = items.find((i) => i.attribute === r.attribute);
    if (it) { it.expected.extra = r.value; it.rule_id = r.id; }
  }
  const count = countOf(request);
  if (count) add({ attribute: 'count', severity: 'critical', expected: { value: count }, source: 'owner', locked: true });
  // Important: the scene itself.
  if (spec.environment?.location) add({ attribute: 'setting', severity: 'important', expected: { text: spec.environment.location }, source: 'director' });
  if (s0.styling?.wardrobe) add({ attribute: 'outfit', severity: 'important', expected: { text: s0.styling.wardrobe }, source: 'director' });
  if (spec.camera?.shot_size) add({ attribute: 'framing', severity: 'important', expected: { text: spec.camera.shot_size }, source: 'director' });
  const category = [gender || 'person', region?.key || 'any', ageBand(age) || 'any'].join('|');
  return { request: String(request || '').slice(0, 2000), category, region: region?.key || null, profile_on: profileOn, country, gender, age, items, rules: rules.map((r) => r.id) };
}

export const critical = (contract) => (contract?.items || []).filter((i) => i.severity === 'critical');
export const itemFor = (contract, attr) => (contract?.items || []).find((i) => i.attribute === attr);

// Plain visible-feature wording for one Critical item, used in the prompt anchor and in the checker's questions.
export function itemText(it) {
  const base = itemTextBase(it);
  return it.expected?.extra ? `${base}, ${it.expected.extra}` : base;
}
function itemTextBase(it) {
  const e = it.expected || {};
  switch (it.attribute) {
    case 'gender': return e.value;
    case 'age': return e.text;
    case 'origin': return e.text;
    case 'skin': return e.text || `${e.words.join(' and ')} skin`;
    case 'hair': return e.text || `${e.words.join(' ')} hair`;
    case 'texture': return e.text || `${e.words.join(' ')} hair texture`;
    case 'eyes': return e.text || `${e.words.join(' ')} eyes`;
    case 'body': return e.text || { petite: 'petite small frame', tall: 'tall frame', slim: 'slim build', curvy: 'curvy hourglass figure', full: 'full-figured body', athletic: 'athletic toned build' }[e.classes[0]] || e.classes.join(', ');
    case 'count': return `exactly ${e.value} people`;
    default: return e.text || '';
  }
}

// One question per item for the visual checker: visible features only, never "does this person look <nationality>".
export function checkQuestion(it) {
  const e = it.expected || {};
  switch (it.attribute) {
    case 'gender': return `The main person is a ${e.value}`;
    case 'age': return `The main person looks about ${e.value} (between ${Math.max(21, e.value - 5)} and ${e.value + 6})`;
    case 'origin': {
      const p = PROFILES[e.region];
      if (e.profile === false || !p) return `The main person matches the described skin tone, hair and eyes (no regional range applied: profile not approved yet)`;
      return `The main person's visible features fall within this range: skin ${p.range.skin}; hair ${p.range.hair}; eyes ${p.range.eyes}`;
    }
    case 'skin': return `Skin tone is ${e.text || e.words.join(' / ')} (not noticeably lighter or darker)`;
    case 'hair': return `Hair colour is ${e.text || e.words.join(' / ')}`;
    case 'texture': return `Hair texture is ${e.words.join(' / ')}`;
    case 'eyes': return `Eye colour is ${e.text || e.words.join(' / ')} (where the eyes are visible)`;
    case 'body': return `Body type is ${itemText(it)}`;
    case 'count': return `Exactly ${e.value} people are in the image`;
    case 'setting': return `Setting: ${e.text}`;
    case 'outfit': return `Main outfit: ${e.text}`;
    case 'framing': return `Framing: ${e.text}`;
    default: return itemText(it);
  }
}

export { first as firstOf };
