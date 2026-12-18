// Adaptive photorealism engine. Reads the scene (what, who, doing what, where, framing, motion, time), then picks a
// photographic category, a camera and a lighting setup that are physically plausible for that scene, and writes
// skin and body detail that fits the framing and the light. It only fills fields that are empty and not locked by
// the owner, and every choice carries a short reason so the owner can spot a wrong assumption.
// Deterministic and free: no model calls. The Director (Grok) may fill fields first; this pass completes and
// sanity-checks them. Knowledge entries with the same names live in packs-photo.js.

import { BEAUTY_RE } from './looks.js';

const low = (s) => String(s || '').toLowerCase();
const has = (re, t) => re.test(t);
const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };

// ---- Categories --------------------------------------------------------------------------------------------

export const CATEGORIES = {
  front_selfie: { label: 'Smartphone front-camera selfie', medium: 'smartphone front-camera selfie', phone: true, re: /\bselfies?\b|front[\s-]?cam(era)?|mirror (selfie|pic|photo)/ },
  rear_phone: { label: 'Smartphone rear camera', medium: 'smartphone photo taken with the rear camera', phone: true, re: /shot on (an? )?(iphone|phone|pixel|samsung|galaxy)|(iphone|phone|smartphone|mobile) (photo|picture|pic|camera|shot)|taken (with|on) (a|my|her|his) phone|portrait mode/ },
  social: { label: 'Casual social-media photo', medium: 'casual social-media photo', phone: true, re: /instagram|insta\b|tiktok|snapchat|social[\s-]media|\bugc\b|story post|influencer/ },
  candid: { label: 'Candid lifestyle', medium: 'candid lifestyle photograph', re: /candid|lifestyle|unposed|natural moment|caught off guard|everyday moment/ },
  portrait: { label: 'Professional portrait', medium: 'professional portrait photograph', re: /\bheadshot|professional portrait|portrait (photo|shoot|session)|linkedin|studio portrait/ },
  editorial: { label: 'Fashion and beauty editorial', medium: 'fashion editorial photograph', re: /editorial|fashion (shoot|photo|campaign)|lookbook|magazine|vogue|beauty (shot|campaign|close)|campaign shoot|catalog/ },
  cinematic: { label: 'Cinematic film still', medium: 'cinematic film still', re: /cinematic|film still|movie (still|scene|frame)|like a (film|movie)|anamorphic|cinema camera/ },
  documentary: { label: 'Documentary and reportage', medium: 'documentary photograph', re: /documentary|reportage|photojournalis|street photo|news photo/ },
  product: { label: 'Product and commercial', medium: 'commercial product photograph', re: /product (shot|photo)|packshot|e-?commerce|advert|commercial (shot|photo)|\bperfume bottle\b|on a (white|seamless) background/ },
  architecture: { label: 'Environmental and architectural', medium: 'architectural photograph', re: /architectur|interior design|real estate|building exterior|facade|empty room|room tour/ },
  sports: { label: 'Sports and action', medium: 'sports action photograph', re: /\bsports?\b|athlete|match|stadium|sprint|football|soccer|basketball|tennis|boxing|race\b|racing/ },
  night: { label: 'Low light and night', medium: 'low-light night photograph', re: /low[\s-]light|night (shot|photo|mode)|neon|nightclub|candle ?lit/ },
};

// ---- Lighting setups ---------------------------------------------------------------------------------------
// Each: how the light is made, where it comes from, how soft, how strong, its color, and what it does to the scene.

export const LIGHTS = {
  window: { label: 'Window light', re: /window light|light (from|through) (the|a) window|by the window|natural light from/, setup: 'natural window light', source: 'a large window beside the subject', direction: 'from the side, falling off across the room', quality: 'soft, directional', intensity: 'bright near the window, darker deeper in the room', color_temperature: 'neutral daylight (~5500 K)', shadows: 'soft-edged shadows on the side away from the window', reflections: 'window shape as a catchlight in the eyes', interaction: 'light pools on the bedding and floor nearest the window', mood: 'calm, intimate', day: true },
  direct_sun: { label: 'Direct sun', re: /direct sun|harsh sun|midday sun|bright sun|hard sunlight|noon sun/, setup: 'direct sunlight', source: 'the sun high in a clear sky', direction: 'from above and slightly to one side', quality: 'hard', intensity: 'very bright, high contrast', color_temperature: 'neutral to slightly warm daylight', shadows: 'short, crisp shadows under brows, nose and chin', reflections: 'bright specular highlights on skin, hair and glossy surfaces', interaction: 'sharp shadows of nearby objects on the ground', mood: 'hot, energetic', day: true },
  diffused_sun: { label: 'Diffused sun / open shade', re: /open shade|diffused (sun|light)|in the shade|shade of/, setup: 'open shade with diffused sunlight', source: 'sky light and sun bouncing off nearby bright walls', direction: 'from the front and above', quality: 'soft', intensity: 'moderate, even', color_temperature: 'slightly cool daylight (~6000 K)', shadows: 'gentle, soft-edged shadows', reflections: 'broad soft catchlights', interaction: 'warm bounce from sunlit surfaces on one side', mood: 'fresh, flattering', day: true },
  overcast: { label: 'Overcast', re: /overcast|cloudy|grey sky|gray sky|rainy day/, setup: 'overcast daylight', source: 'the whole cloud-covered sky', direction: 'from above', quality: 'very soft, almost shadowless', intensity: 'low contrast', color_temperature: 'cool (~7000 K)', shadows: 'faint shadows under the chin and in eye sockets', reflections: 'wet or glossy surfaces reflect a flat bright sky', interaction: 'muted colors throughout', mood: 'quiet, muted', day: true },
  golden: { label: 'Golden hour', re: /golden hour|sunset|sunrise|magic hour|late afternoon sun/, setup: 'golden-hour sunlight', source: 'the low sun near the horizon', direction: 'low from the side or behind', quality: 'warm and directional, softer than midday', intensity: 'moderate', color_temperature: 'warm amber (~3000–3500 K)', shadows: 'long shadows', reflections: 'warm glints in the eyes and hair edges', interaction: 'long warm streaks across walls and ground, hair edges glowing', mood: 'warm, nostalgic', day: true },
  blue_hour: { label: 'Blue hour', re: /blue hour|twilight|dusk/, setup: 'blue-hour twilight with first artificial lights', source: 'the deep blue sky after sunset plus warm street and window lights', direction: 'soft ambient sky light, warm practicals as accents', quality: 'soft', intensity: 'low', color_temperature: 'cool blue ambience with warm practical accents', shadows: 'very soft', reflections: 'warm lights reflected in glass and cars', interaction: 'buildings lit from inside', mood: 'calm, cinematic', day: false },
  indoor_ambient: { label: 'Indoor ambient', re: /ambient light|room light|ceiling light|available light/, setup: 'indoor ambient light', source: 'ceiling fixtures and daylight bouncing off the walls', direction: 'mostly from above', quality: 'soft, low contrast', intensity: 'moderate', color_temperature: 'neutral, slightly tinted by the wall color', shadows: 'soft, shallow shadows', reflections: 'dull reflections on polished floors', interaction: 'background evenly visible', mood: 'everyday, real', day: null },
  warm_lamp: { label: 'Warm artificial (lamp)', re: /lamp ?light|bedside lamp|warm (lamp|light)|tungsten|fairy lights|cozy light/, setup: 'warm lamp light as the main source', source: 'a bedside or floor lamp in or just outside the frame', direction: 'from the side at head height', quality: 'soft but falling off quickly', intensity: 'dim, localized', color_temperature: 'warm (~2700 K)', shadows: 'deep shadows on the far side of the face and room', reflections: 'small warm catchlight; lamp glow on nearby surfaces', interaction: 'warm pool of light with the rest of the room in shadow', mood: 'cozy, intimate', day: false },
  cool_led: { label: 'Cool artificial', re: /fluorescent|office light|led panel|cool (white )?light|hospital light/, setup: 'cool overhead LED or fluorescent light', source: 'ceiling panels', direction: 'flat from above', quality: 'even, slightly hard', intensity: 'bright, uniform', color_temperature: 'cool white (~5000–6500 K), faint green tint', shadows: 'shadows under brows and chin', reflections: 'long panel reflections on desks and floors', interaction: 'flat, institutional look', mood: 'clinical, modern', day: null },
  practicals: { label: 'Practical lights', re: /practical lights?|neon sign|string lights|screen glow|monitor glow|dashboard (glow|light)|phone screen light/, setup: 'practical light sources visible in the scene', source: 'lamps, screens or signs inside the frame', direction: 'from the visible sources', quality: 'mixed, soft to hard', intensity: 'low overall with bright spots', color_temperature: 'mixed warm and cool', shadows: 'multiple soft shadows', reflections: 'colored reflections from each source', interaction: 'faces lit by the nearest source', mood: 'atmospheric', day: false },
  studio: { label: 'Studio softbox', re: /studio (light|lighting|backdrop)|softbox|seamless (backdrop|background)|strobe/, setup: 'studio lighting with a large softbox key and a reflector fill', source: 'a large softbox', direction: 'about 45° to the side and slightly above', quality: 'soft and controlled', intensity: 'even exposure', color_temperature: 'neutral daylight-balanced', shadows: 'soft, shallow shadows filled by a reflector', reflections: 'square softbox catchlights', interaction: 'separately lit clean backdrop', mood: 'clean, polished', day: null },
  rembrandt: { label: 'Rembrandt', re: /rembrandt/, setup: 'Rembrandt lighting', source: 'one soft key light', direction: 'high and 45° to one side', quality: 'soft-edged but directional', intensity: 'moderate with deep shadow side', color_temperature: 'neutral to warm', shadows: 'a small triangle of light on the shadow-side cheek', reflections: 'single catchlight in each eye', interaction: 'background falls into shadow', mood: 'dramatic, painterly', day: null },
  butterfly: { label: 'Butterfly', re: /butterfly light|paramount light|clamshell|beauty dish/, setup: 'butterfly (paramount) beauty lighting', source: 'a beauty dish or softbox in front of the face, with a reflector below', direction: 'high and straight on', quality: 'soft but crisp', intensity: 'bright, even across the face', color_temperature: 'neutral', shadows: 'small butterfly-shaped shadow under the nose, sculpted cheekbones', reflections: 'round catchlights high in the eyes', interaction: 'clean background', mood: 'glamorous, polished', day: null },
  rim: { label: 'Rim / backlight', re: /rim light|backlit|back ?light|halo light|contre-jour|silhouette/, setup: 'strong backlight with soft front fill', source: 'a light or the sun behind the subject', direction: 'from behind', quality: 'hard rim, soft fill', intensity: 'bright edges, moderate face', color_temperature: 'warm rim, neutral fill', shadows: 'face mostly in soft open shadow', reflections: 'glowing outline on hair and shoulders, possible lens flare', interaction: 'subject separated from a darker background', mood: 'dreamy, dramatic', day: null },
  mixed: { label: 'Mixed light', re: /mixed light|daylight and (lamp|tungsten)/, setup: 'mixed daylight and warm interior light', source: 'cool window light plus a warm lamp', direction: 'window from one side, lamp from the other', quality: 'soft', intensity: 'moderate', color_temperature: 'cool daylight on one side, warm on the other', shadows: 'soft, two-toned', reflections: 'two catchlights of different color', interaction: 'color contrast across the face and room', mood: 'lived-in, real', day: true },
  low_light: { label: 'Low light', re: /low[\s-]light|dim(ly)? lit|dark room|candle ?light|moonlight/, setup: 'low light from a single weak source', source: 'a dim lamp, candle or moonlight through a window', direction: 'from the side', quality: 'soft with fast falloff', intensity: 'very low', color_temperature: 'warm candle/lamp or cool moonlight', shadows: 'large areas of deep shadow', reflections: 'small catchlight from the one source', interaction: 'only nearby surfaces visible', mood: 'quiet, mysterious', day: false },
  night_street: { label: 'Night streetlights', re: /street ?lights?|city lights|night city|neon/, setup: 'night city light', source: 'streetlights, shop windows and car lights', direction: 'from several sides, mostly above', quality: 'mixed hard and soft', intensity: 'low with bright pools', color_temperature: 'sodium orange and cool LED white, colored signs', shadows: 'multiple overlapping shadows', reflections: 'light streaks on wet roads, cars and glass', interaction: 'bokeh from distant lights', mood: 'urban, nocturnal', day: false },
  car_day: { label: 'Daylight in a car', re: /\bcar_day\b/, setup: 'daylight through the windshield and side windows', source: 'the sky through the windshield, sun through a side window', direction: 'soft from the front, harder from the side window', quality: 'soft with one hard side accent', intensity: 'bright outside, darker cabin', color_temperature: 'neutral daylight', shadows: 'window-frame shadows moving across the face', reflections: 'faint dashboard reflection in the windshield', interaction: 'exterior brighter than the cabin, readable through the glass', mood: 'real, on the move', day: true },
  car_night: { label: 'Night in a car', re: /\bcar_night\b/, setup: 'dashboard glow and passing streetlights', source: 'instrument panel, screen and streetlights', direction: 'low from the dashboard, moving light from the windows', quality: 'soft and dim', intensity: 'low', color_temperature: 'cool screen light with sweeping orange streetlights', shadows: 'deep cabin shadows', reflections: 'streetlights sliding across the glass and the face', interaction: 'city bokeh through the windows', mood: 'intimate, nocturnal', day: false },
};

// Loose words in a setup someone already wrote (a plan, the Director) mapped to the nearest setup.
const FUZZY_LIGHT = [[/candle|moon/, 'low_light'], [/neon|screen|monitor|dashboard/, 'practicals'], [/fluoresc|led panel|overhead|office/, 'cool_led'], [/warm|tungsten|vanity|lamp|bulb/, 'warm_lamp'],
  [/sunset|sunrise|golden/, 'golden'], [/overcast|cloud/, 'overcast'], [/window/, 'window'], [/shade|diffus/, 'diffused_sun'], [/sun/, 'direct_sun'], [/backlight|rim/, 'rim'], [/softbox|studio/, 'studio'], [/street|city/, 'night_street']];

// ---- Scene analysis ----------------------------------------------------------------------------------------

const PERSON = /\b(woman|man|girl|guy|boy friend|person|people|she|he|her|him|lady|model|character|couple|friends?|student|driver|athlete|bride|groom|mother|father|wife|husband)\b/;
const PRODUCT = /\b(product|bottle|perfume|watch|sneaker product|packshot|cosmetic|serum|phone case|headphones|packaging)\b/;
const LOCATIONS = [
  ['bedroom', /bedroom|\bbed\b|pillow/, 'interior'], ['bathroom', /bathroom|mirror|sink|shower/, 'interior'], ['kitchen', /kitchen/, 'interior'],
  ['living room', /living room|sofa|couch|majlis/, 'interior'], ['office', /office|desk|workspace/, 'interior'], ['classroom', /classroom|lecture|university hall/, 'interior'],
  ['cafe', /cafe|café|coffee shop|restaurant/, 'interior'], ['gym', /\bgym\b|workout/, 'interior'], ['studio', /studio|backdrop|seamless/, 'studio'],
  ['car', /\bcar\b|driving|\bsuv\b|sedan|steering wheel|passenger seat|dashboard|vehicle/, 'vehicle'],
  ['street', /street|city|sidewalk|downtown|road/, 'exterior'], ['beach', /beach|seaside|shore/, 'exterior'], ['desert', /desert|dunes/, 'exterior'],
  ['park', /park|garden|forest|field/, 'exterior'], ['campus', /campus/, 'exterior'], ['rooftop', /rooftop|balcony/, 'exterior'],
];
const TIMES = [['night', /\bnight|midnight|late at night|\bdark\b/], ['blue hour', /blue hour|twilight|dusk/], ['golden hour', /golden hour|sunset|sunrise/],
  ['evening', /evening/], ['morning', /morning|breakfast|wakes? up|waking/], ['midday', /midday|noon|lunch/], ['afternoon', /afternoon/]];
const FAST = /\b(run|runs|running|sprint|jump|jumps|jumping|dance|dancing|spin|spinning|kick|punch|race|racing|skat|surf|ride|riding|cycling)\w*/;
const MOVE = /\b(walk|walks|walking|driving|drives|moving|turns?|turning|climb|hair flip|twirl|stroll)\w*/;
const ACTIONS = /\b(reading|writing|drinking|eating|cooking|driving|walking|running|dancing|laughing|sleeping|working|typing|studying|brushing|applying makeup|looking out|talking|singing|praying|shopping|sitting|lying|standing|posing|holding [a-z ]{2,20})\b/;

function framingOf(t, spec) {
  const shot = low(spec?.camera?.shot_size);
  const s = `${t} ${shot}`;
  if (/extreme close|macro|detail shot/.test(s)) return 'detail';
  if (/full[\s-]?(body|length)|head to (toe|shoes)|whole body/.test(s)) return 'full';
  if (/close[\s-]?up|headshot|\bportrait\b|\bface\b|beauty (shot|close)|head and shoulders|chest up|\bECU\b|\bCU\b/i.test(s)) return 'close';
  if (/full[\s-]?(body|length)|head to (toe|shoes)|whole body|outfit|shoes|footwear|standing pose|lookbook|\bwide\b|\bWS\b|\bMWS\b|knees up|\bFS\b/i.test(s)) return /\bwide\b|establishing|\bWS\b/i.test(s) && !/full/.test(s) ? 'wide' : 'full';
  if (/establishing|landscape|aerial|cityscape|room tour/.test(s)) return 'wide';
  if (/selfie/.test(s)) return 'medium-close';
  return '';
}

// Arabic words the owner uses, mapped to the English words the rules below understand.
const AR = [[/بنت|بنات|فتاة|امرأة|امراة|سيدة|صبية|عروس/, 'woman'], [/شب|رجل|ولد|شاب/, 'man'], [/سيلفي/, 'selfie'], [/مراي?ة|مرآة|مرايه/, 'mirror'],
  [/غرفة نوم|غرفتها|غرفته|غرفة|تخت|سرير/, 'bedroom'], [/حمام/, 'bathroom'], [/مطبخ/, 'kitchen'], [/صالون|كنب|مجلس/, 'living room'], [/مكتب/, 'office'],
  [/كافيه|كوفي|مقهى|مطعم/, 'cafe'], [/جيم|نادي/, 'gym'], [/سيارة|سياره|بالسيارة/, 'car'], [/بحر|شاطئ|شط/, 'beach'], [/صحراء|برية|بر\b/, 'desert'],
  [/شارع|سوق|مول/, 'street'], [/ليل|بالليل|الليل/, 'night'], [/مغرب|غروب/, 'golden hour'], [/الصبح|صباح/, 'morning'], [/المسا|مساء/, 'evening'],
  [/قريب|كلوز/, 'close-up'], [/كامل|من راسها لرجليها|فل بودي/, 'full body'], [/بتمشي|تمشي|ماشية/, 'walking'], [/بترقص|ترقص/, 'dancing']];
const arToEn = (t) => { const s = String(t || ''); return /[\u0600-\u06ff]/.test(s) ? `${s} ${AR.filter(([re]) => re.test(s)).map(([, w]) => w).join(' ')}` : s; };

export function analyzeScene(request, spec = null, { kind = 'image' } = {}) {
  const sub = spec?.subjects?.[0] || {};
  request = arToEn(request);
  const t = low([request, spec?.intent, sub.action, sub.pose, spec?.environment?.location, spec?.environment?.time_of_day, spec?.lighting?.setup, spec?.style?.medium, spec?.camera?.lens, spec?.camera?.movement, spec?.video?.camera_motion].join(' \n '));
  const own = low(request);
  const beauty = BEAUTY_RE.test(`${request} ${sub.identity?.face || ''} ${sub.styling?.makeup || ''}`) || /\bglam\b/.test(low(sub.identity?.face));
  const person = Boolean(spec?.subjects?.length) || PERSON.test(t);
  const product = !person && PRODUCT.test(t);
  const loc = LOCATIONS.find(([, re]) => re.test(t));
  const time = (TIMES.find(([, re]) => re.test(t)) || [''])[0];
  let framing = framingOf(t, spec);
  if (!framing) framing = product ? 'close' : person ? 'medium' : 'wide';
  const fast = FAST.test(t);
  const moving = fast || MOVE.test(t);
  const action = (t.match(ACTIONS) || [])[1] || (sub.action ? low(sub.action).slice(0, 60) : '');
  // What the owner said in their own words (locks): category, light, lens, aperture.
  const explicit = {};
  for (const [k, c] of Object.entries(CATEGORIES)) if (c.re.test(own)) { explicit.category = k; break; }
  for (const [k, l] of Object.entries(LIGHTS)) if (l.re.test(own)) { explicit.lighting = k; break; }
  const mm = own.match(/\b(\d{2,3})\s?mm\b/); if (mm) explicit.lens = `${mm[1]} mm`;
  const fno = own.match(/\bf\/?\s?(\d+(\.\d)?)\b/); if (fno) explicit.aperture = `f/${fno[1]}`;
  if (/handheld|tracking shot|dolly|drone|static camera|locked[\s-]off|pan(ning)? shot|orbit/.test(own)) explicit.movement = true;
  // Lighting implied by a spec the Director or a plan already wrote (keeps Story-to-Film shot light).
  let implied = '';
  if (!explicit.lighting && spec?.lighting?.setup) {
    const su = low(spec.lighting.setup);
    for (const [k, l] of Object.entries(LIGHTS)) if (l.re.test(su)) { implied = k; break; }
    if (!implied) implied = (FUZZY_LIGHT.find(([re]) => re.test(su)) || [])[1] || '';
  }
  const consistency = [];
  if (sub.name || spec?.references?.some((r) => ['identity', 'face'].includes(r.role))) consistency.push('identity (face, skin tone, marks, hair)');
  if (kind === 'video' || spec?.video?.continuity) consistency.push('wardrobe, props and light direction across shots');
  if (spec?.references?.some((r) => r.role === 'location')) consistency.push('location layout');
  return {
    kind, person, product, place: !person && !product,
    subject: person ? (sub.name || (t.match(/\b(woman|man|lady|girl|guy|couple|student|driver|athlete)\b/) || ['person'])[0]) : product ? 'product' : 'place',
    action, location: loc ? loc[0] : '', setting: loc ? loc[2] : '', time, framing,
    motion: { subject: fast ? 'fast' : moving ? 'slow' : 'still', camera: kind === 'video' ? (low(spec?.camera?.movement || spec?.video?.camera_motion) || 'to decide') : 'still' },
    selfie: /selfie/.test(t), mirror: /mirror/.test(t), beauty, explicit, impliedLight: implied, consistency,
  };
}

// ---- Decisions ---------------------------------------------------------------------------------------------

export function choosePhotography(a) {
  if (a.explicit.category) return { key: a.explicit.category, by: 'owner', why: 'You asked for this style.' };
  const pick = (key, why) => ({ key, by: 'director', why });
  if (a.selfie) return pick('front_selfie', 'The subject is taking the picture themselves.');
  if (a.product) return pick('product', 'The product is the hero of the image.');
  if (a.place) return pick('architecture', 'No person: the space itself is the subject.');
  if (a.motion.subject === 'fast' && a.setting !== 'vehicle') return pick('candid', 'A real moment of movement, caught as it happens.');
  if (a.kind === 'video') return pick('cinematic', 'Video clips are framed as film shots.');
  if (a.setting === 'studio') return pick(a.framing === 'full' ? 'editorial' : 'portrait', 'A studio setting implies a planned shoot.');
  if (a.framing === 'full') return pick('editorial', 'A full-length look is shot like fashion: true proportions, whole outfit sharp.');
  if (['night'].includes(a.time) && a.setting === 'exterior') return pick('night', 'Night outdoors is a low-light situation.');
  if (a.framing === 'close' || a.framing === 'detail') return pick('portrait', 'A close framing on a face is a portrait.');
  if (a.setting === 'vehicle') return pick('candid', 'A real moment in a car reads best as candid.');
  return pick('candid', 'An everyday scene reads most real as a candid photograph.');
}

// Camera per category and framing. Every value has a reason; values that do nothing for the picture are left out.
export function chooseCamera(cat, a) {
  const f = a.framing;
  const close = f === 'close' || f === 'detail' || f === 'medium-close';
  const full = f === 'full' || f === 'wide';
  const out = { device: '', lens: '', distance: '', angle: '', aperture: '', shutter: '', composition: '', movement: '', processing: '', why: {} };
  const set = (k, v, why) => { out[k] = v; if (why) out.why[k] = why; };
  switch (cat) {
    case 'front_selfie':
      if (full || a.mirror) {
        set('device', 'smartphone rear camera seen in a mirror', 'A full-length selfie is only possible in a mirror.');
        set('lens', 'main phone lens (~26 mm)'); set('distance', 'phone at chest height, mirror 1–2 m away', 'Phone height sets how legs look in a mirror selfie.');
        set('composition', 'phone and hand visible in the mirror, slight tilt');
      } else {
        set('device', 'smartphone front camera', 'Selfies are taken with the front camera.');
        set('lens', 'wide front lens (~24 mm equivalent)', 'Wide front lenses enlarge features nearest the lens slightly, which is what makes a selfie look real.');
        set('distance', 'arm\'s length, about 50 cm', 'Arm\'s length is the only distance a hand-held selfie allows.');
        set('angle', 'slightly above eye level');
        set('composition', 'face slightly off-center, one shoulder or arm entering the frame edge');
      }
      set('aperture', 'deep focus: background readable', 'Phone sensors keep most of the scene sharp; strong blur would look fake.');
      set('processing', 'smartphone HDR, light sharpening, no beauty filter', 'Phone processing is part of the look; beauty filters would erase skin texture.');
      break;
    case 'rear_phone': case 'social':
      set('device', 'smartphone main rear camera', 'Someone else (or a stand) takes the photo.');
      if (close) { set('lens', 'phone 2x lens (~48 mm)', 'Stepping back and using 2x avoids nose distortion on close framings.'); set('distance', 'about 1 m'); }
      else if (full) { set('lens', 'main phone lens (~26 mm)'); set('distance', '3–4 m, phone held at waist height', 'Waist height keeps legs in true proportion.'); }
      else { set('lens', 'main phone lens (~26 mm)'); set('distance', '1.5–2 m'); }
      set('aperture', 'deep focus', 'Phones keep the background recognizable.');
      set('composition', cat === 'social' ? 'casual framing, subject slightly off-center, real background clutter' : 'subject on a third line');
      set('processing', 'bright computational HDR, lifted shadows, crisp edges');
      break;
    case 'candid':
      set('device', 'mirrorless camera');
      if (a.motion.subject === 'fast') {
        set('lens', '85 mm', 'A longer lens from a distance lets the subject move through the frame without distortion.');
        set('distance', '6–8 m'); set('aperture', 'f/2.8', 'Subject sharp, background soft.');
        set('composition', 'room in front of the subject in the direction of movement');
        set('processing', 'natural color, fine grain, unretouched skin');
        break;
      }
      set('lens', close ? '50 mm' : a.setting === 'vehicle' ? '28 mm' : '35 mm', a.setting === 'vehicle' ? 'A cramped car cabin needs a wide-normal lens to fit the driver and the window.' : close ? '50 mm keeps a natural face shape at conversational distance.' : '35 mm shows the person in their surroundings without distortion.');
      set('distance', a.setting === 'vehicle' ? 'from the passenger seat, about 1 m' : close ? 'about 1.5 m' : '2–3 m');
      set('aperture', a.setting === 'vehicle' ? 'f/2.8' : 'f/2–f/2.8', 'Separates the subject while the room stays recognizable.');
      set('composition', 'observed, unposed framing with some foreground');
      set('processing', 'natural color, fine grain, unretouched skin');
      break;
    case 'portrait':
      set('device', 'full-frame mirrorless camera');
      set('lens', f === 'detail' ? '100 mm macro' : close ? '85 mm' : '85 mm', 'A short telephoto from a distance renders the face without distortion.');
      set('distance', close ? 'about 1.5 m' : 'about 3 m');
      set('angle', 'eye level');
      set('aperture', 'f/2', 'Eyes sharp, background softly blurred.');
      set('composition', 'eyes on the upper third, catchlights visible');
      set('processing', 'light retouch that keeps pores and fine hair');
      break;
    case 'editorial':
      set('device', 'full-frame mirrorless camera');
      if (full) { set('lens', '70 mm', 'A moderate telephoto from distance keeps body proportions true.'); set('distance', 'about 5 m'); set('angle', 'camera at waist height, lens level', 'A level camera at waist height avoids shortening or stretching the legs.'); set('aperture', 'f/4', 'The whole outfit stays sharp.'); }
      else if (close) { set('lens', '100 mm', 'Beauty close-ups need detail without distortion.'); set('distance', 'about 1 m'); set('aperture', 'f/5.6', 'Lashes to ears in focus.'); }
      else { set('lens', '85 mm'); set('distance', 'about 2.5 m'); set('aperture', 'f/2.8'); }
      set('composition', 'deliberate pose with clean negative space');
      set('processing', 'high-end retouch that still shows skin texture');
      break;
    case 'cinematic':
      set('device', 'digital cinema camera');
      set('lens', f === 'detail' ? '100 mm' : close ? '75 mm' : full ? '32 mm' : '50 mm', close ? 'A longer lens isolates the face for emotion.' : full ? 'A wider lens shows the character in the space.' : 'A normal lens matches how a viewer sees the scene.');
      set('aperture', 'T2–T2.8 shallow focus', 'Directs attention to the subject.');
      set('composition', 'motivated framing with negative space and a foreground layer');
      if (a.kind === 'video') set('shutter', '180-degree shutter (natural motion blur)', 'Matches the motion blur audiences expect at 24 fps.');
      set('processing', 'subtle film grain, soft highlight roll-off, restrained grade');
      break;
    case 'documentary':
      set('device', 'mirrorless camera');
      set('lens', '28–35 mm', 'Close to the action, environment included.');
      set('aperture', 'f/4');
      set('composition', 'imperfect, honest framing');
      set('processing', 'true-to-life color, visible grain, no retouching');
      break;
    case 'product':
      set('device', 'medium-format or full-frame camera on a tripod');
      set('lens', close ? '100 mm macro' : '70 mm', 'Product shape without wide-angle distortion.');
      set('aperture', 'f/11, focus-stacked', 'Every edge and label sharp.');
      set('composition', 'product centered or on a third, clean surface');
      set('processing', 'clean, color-accurate retouch');
      break;
    case 'architecture':
      set('device', 'full-frame camera on a tripod');
      set('lens', '16–24 mm', 'Shows the whole space.');
      set('angle', 'camera level, vertical lines straight', 'Tilting would make walls lean.');
      set('aperture', 'f/8', 'Deep focus from foreground to back wall.');
      set('processing', 'balanced exposure between room and windows');
      break;
    case 'sports':
      set('device', 'professional mirrorless camera');
      set('lens', '200 mm', 'A long lens from the sideline compresses the background and isolates the athlete.');
      set('distance', '10–20 m');
      set('aperture', 'f/2.8');
      set('shutter', '1/2000 s', 'Freezes limbs, hair and sweat at the peak moment.');
      set('composition', 'room in the direction of travel');
      set('processing', 'punchy contrast');
      break;
    case 'night':
      set('device', 'full-frame mirrorless camera');
      set('lens', '35 mm');
      set('aperture', 'f/1.4', 'Gathers the little light there is; lights become bokeh.');
      set('processing', 'fine visible noise, deep blacks, light bloom around bright sources');
      break;
  }
  // Motion overrides (unless the category already decided a shutter).
  if (a.motion.subject !== 'still' && !out.shutter && a.kind !== 'video') {
    if (a.motion.subject === 'fast') set('shutter', '1/1000 s', 'Freezes fast movement.');
    else if (a.setting === 'vehicle' && /driv/.test(a.action)) set('shutter', '1/30 s', 'Blurs the world outside the windows so the car reads as moving.');
    else set('shutter', '1/125 s', 'Slight natural blur in hands and hair keeps movement alive.');
  }
  if (a.kind === 'video') {
    const mv = a.motion.subject === 'fast' ? 'tracking alongside the subject' : a.motion.subject === 'slow' ? 'slow follow' : a.setting === 'vehicle' ? 'car-mounted, steady' : 'static or very slow push-in';
    set('movement', mv, a.motion.subject !== 'still' ? 'The camera moves with the subject so the action stays readable.' : 'A still subject is best served by a calm camera.');
    if (['front_selfie', 'social', 'documentary'].includes(cat)) set('movement', 'handheld with natural micro-shake', 'Phone and documentary footage is handheld.');
  }
  return out;
}

export function chooseLighting(a, cat) {
  if (a.explicit.lighting) return { key: a.explicit.lighting, by: 'owner', why: 'You asked for this light.' };
  if (a.impliedLight && !(LIGHTS[a.impliedLight].day && a.time === 'night')) return { key: a.impliedLight, by: 'plan', why: 'Matches the light already set for this scene.' };
  const t = a.time;
  const night = t === 'night', evening = t === 'evening' || t === 'blue hour';
  const pick = (key, why) => ({ key, by: 'director', why });
  if (a.setting === 'studio' || cat === 'product') return pick(cat === 'editorial' && a.framing === 'close' ? 'butterfly' : 'studio', 'A planned shoot uses controlled light.');
  if (a.setting === 'vehicle') return night || evening ? pick('car_night', 'At night the only light in a car is the dashboard and the street.') : pick('car_day', 'In daytime the cabin is lit through the windows.');
  if (a.setting === 'interior') {
    if (night) return pick(a.action === 'sleeping' ? 'low_light' : 'warm_lamp', 'There is no daylight at night; a lamp is the plausible source.');
    if (evening) return pick('mixed', 'In the evening fading window light mixes with warm lamps.');
    if (a.location === 'office' || a.location === 'classroom') return pick('cool_led', 'Offices and lecture halls are lit by overhead panels.');
    if (t === 'golden hour') return pick('golden', 'Low sun through the window at this time of day.');
    return pick('window', 'Daytime indoors: a window is the most natural, flattering source.');
  }
  if (a.setting === 'exterior' || cat === 'sports' || cat === 'night') {
    if (night) return pick('night_street', 'Outdoors at night the light comes from streetlights and signs.');
    if (t === 'blue hour') return pick('blue_hour', 'Just after sunset the sky is deep blue and lights come on.');
    if (t === 'golden hour' || t === 'evening') return pick('golden', 'Low warm sun at this time of day.');
    if (cat === 'portrait' || cat === 'editorial') return pick('diffused_sun', 'Open shade gives soft, flattering light outdoors.');
    if (t === 'midday') return pick('direct_sun', 'Midday sun is high and hard.');
    return pick('diffused_sun', 'Soft daylight unless the owner wants hard sun.');
  }
  if ((cat === 'portrait' || cat === 'editorial') && a.beauty && ['close', 'medium-close', 'detail'].includes(a.framing)) return pick('butterfly', 'Beauty light: flattering, sculpts the cheekbones.');
  if (cat === 'portrait' || cat === 'editorial') return pick('studio', 'A portrait without a location reads as a studio portrait.');
  if (night) return pick('low_light', 'Night with no named place: a single weak source.');
  return pick('indoor_ambient', 'No location given: soft everyday light.');
}

// ---- Skin and body ---------------------------------------------------------------------------------------

const SKIN_CLOSE = ['fine pores across the nose and inner cheeks', 'faint vellus hair along the jaw catching the light', 'slight natural redness around the nostrils and cheeks', 'finer, thinner texture on the eyelids', 'tiny creases at the lower lids when the face moves', 'subtle tone unevenness around the mouth and chin', 'faint visible capillaries at the sides of the nose'];
const SKIN_MED = ['skin texture readable on the cheeks and forehead', 'natural tone variation between forehead, cheeks and neck', 'neck and face in the same tone', 'soft natural sheen on the forehead and nose', 'slightly warmer color on the ears and cheeks'];
const SKIN_FULL = ['face, neck, arms and hands in one consistent tone', 'natural creases at the knuckles and elbows', 'fine hair on the forearms visible in the light', 'slightly different tone on sun-exposed arms', 'real skin folds where the body bends'];
// Beauty requests: flattering and polished, still real skin (never plastic or airbrushed).
const SKIN_BEAUTY = ['smooth even complexion with fine natural texture still visible up close', 'healthy luminous glow on the cheekbones and nose bridge', 'soft dewy highlights', 'flawless-looking but real skin with tiny pores visible at the nose', 'warm radiant undertone', 'soft natural flush on the cheeks'];
const SKIN_WIDE = ['face, neck, arms and hands in one consistent tone', 'real skin with natural texture and no airbrushed sheen'];
const SKIN_LIGHT = {
  direct_sun: 'small bright specular highlights on the forehead and nose bridge, texture emphasized by the hard sun',
  golden: 'warm highlights on the cheekbones and a glowing edge where light passes through the ears',
  rim: 'the edges of the ears and cheek glowing warm where light passes through the skin',
  window: 'gentle highlight roll-off across the cheek toward the window',
  diffused_sun: 'even soft highlights that still show texture',
  overcast: 'low-contrast, slightly cool skin with soft texture',
  warm_lamp: 'warm amber skin on the lit side, shadow side falling into deep warm tones',
  low_light: 'fine noise in the shadow side of the face, highlights only where the source reaches',
  cool_led: 'cool light revealing slight under-eye shadows and redness',
  studio: 'clean, controlled highlights with visible pore detail',
  butterfly: 'polished highlights on cheekbones and nose bridge with texture kept',
  rembrandt: 'textured highlight side, smooth transition into shadow',
  car_day: 'bright window-side cheek and a softer, cooler shadow side',
  car_night: 'cool dashboard light under the chin and passing warm streaks',
  night_street: 'mixed orange and white light picking out texture on the cheeks',
  mixed: 'cool daylight on one cheek and warm lamp tones on the other',
};

function ageNum(age) { const n = Number((String(age || '').match(/\d+/) || [])[0]); return n || null; }

export function skinDescription(subject = {}, { framing = 'medium', light = '', category = '', seed = '', beauty = false } = {}) {
  const h = hash(`${seed}|${subject.name || ''}|${framing}|${light}`);
  if (beauty) {
    const n = framing === 'wide' ? 1 : framing === 'full' ? 2 : 3;
    const picks = [...new Set(Array.from({ length: n }, (_, i) => SKIN_BEAUTY[(h + i * 2) % SKIN_BEAUTY.length]))];
    return [...picks, CATEGORIES[category]?.phone ? 'phone processing without a beauty filter' : 'polished beauty retouch that keeps fine skin texture'].join(', ');
  }
  const pool = framing === 'close' || framing === 'detail' || framing === 'medium-close' ? SKIN_CLOSE : framing === 'medium' ? SKIN_MED : framing === 'wide' ? SKIN_WIDE : SKIN_FULL;
  const n = pool === SKIN_CLOSE ? 3 : pool === SKIN_WIDE ? 1 : 2;
  const picks = [];
  for (let i = 0; picks.length < n && i < pool.length; i++) picks.push(pool[(h + i * 3) % pool.length]);
  const uniq = [...new Set(picks)];
  const parts = [...uniq];
  if (SKIN_LIGHT[light]) parts.push(SKIN_LIGHT[light]);
  const age = ageNum(subject.age);
  if (age && age >= 30 && pool !== SKIN_FULL && pool !== SKIN_WIDE) parts.push(age >= 45 ? 'natural expression lines around the eyes and mouth' : 'soft fine lines at the outer eye corners');
  const cat = CATEGORIES[category];
  parts.push(cat?.phone ? 'phone processing without any beauty filter' : category === 'editorial' || category === 'portrait' || category === 'product' ? 'retouched lightly so pores stay visible' : 'unretouched');
  return parts.join(', ');
}

export const BODY_FIELDS = ['height', 'build', 'proportions', 'shoulders', 'chest', 'waist', 'hips', 'arms', 'hands', 'legs', 'thighs', 'knees', 'calves', 'ankles', 'feet', 'footwear', 'fit', 'posture'];
const VISIBLE = {
  detail: [], close: ['shoulders'], 'medium-close': ['shoulders', 'hands'],
  medium: ['build', 'shoulders', 'chest', 'waist', 'arms', 'hands', 'fit', 'posture'],
  full: BODY_FIELDS, wide: ['height', 'build', 'proportions', 'fit', 'posture', 'footwear'],
};
// Body text for the controls the owner set that the framing actually shows. Nothing is invented.
export function bodyDescription(physique = {}, framing = 'medium') {
  const show = VISIBLE[framing] || VISIBLE.medium;
  return show.filter((k) => physique[k]).map((k) => (k === 'footwear' ? `wearing ${physique[k]}` : k === 'fit' ? `clothes ${physique[k]}` : ['height', 'build', 'proportions', 'posture'].includes(k) ? physique[k] : `${k}: ${physique[k]}`)).join(', ');
}

// ---- Applying decisions to a spec -------------------------------------------------------------------------

const get = (o, path) => path.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
const setPath = (o, path, v) => { const ks = path.split('.'); let x = o; for (const k of ks.slice(0, -1)) { if (!x[k] || typeof x[k] !== 'object') x[k] = {}; x = x[k]; } x[ks.at(-1)] = v; };
export const isLocked = (locks, path) => (locks || []).some((l) => path === l || path.startsWith(`${l}.`) || l.startsWith(`${path}.`));
const PHONE = /iphone|smartphone|phone|front camera|selfie/i;

// Fills empty, unlocked fields with the engine's decisions and fixes contradictions in fields the owner did not
// choose. Returns the updated spec plus a decision list ({path, label, value, why, by}).
export function directPhotography(spec0, analysis, { locks = [], seed = '' } = {}) {
  const spec = JSON.parse(JSON.stringify(spec0));
  spec.camera ||= {}; spec.lighting ||= {}; spec.style ||= {}; spec.photography ||= {};
  const decisions = [];
  const locked = (p) => isLocked(locks, p);
  const fill = (path, value, label, why, force = false) => {
    if (!value || locked(path)) return;
    const cur = get(spec, path);
    if (cur && !force) return;
    setPath(spec, path, value);
    decisions.push({ path, label, value, why: why || '', by: 'director' });
  };
  const a = analysis;
  const given = CATEGORIES[spec.photography.category] ? spec.photography.category : '';
  let pc;
  if (given && locked('photography.category')) pc = { key: given, by: 'owner', why: 'You chose this style.' };
  else if (a.explicit.category) pc = choosePhotography(a);
  // The Director's own category is kept unless it is a phone look nobody asked for.
  else if (given && !(CATEGORIES[given].phone && !a.selfie)) pc = { key: given, by: 'director', why: 'The Director\'s choice for this scene.' };
  else pc = choosePhotography(a);
  const cat = CATEGORIES[pc.key];
  // Phone wording the owner never asked for is replaced: a phone look is never the default for every image.
  const ownerPhone = cat.phone || PHONE.test(String(a.explicit.category || '')) || locked('camera.lens') || locked('style.medium');
  if (!ownerPhone && !cat.phone) {
    for (const p of ['camera.lens', 'style.medium', 'camera.shot_size', 'photography.device']) {
      const v = get(spec, p);
      if (v && PHONE.test(v) && !locked(p)) { setPath(spec, p, ''); decisions.push({ path: p, label: 'Removed phone look', value: '', why: `"${v}" did not fit a ${cat.label.toLowerCase()}.`, by: 'director' }); }
    }
  }
  if (!locked('photography.category')) { spec.photography.category = pc.key; spec.photography.label = cat.label; }
  decisions.push({ path: 'photography.category', label: 'Photo style', value: cat.label, why: pc.why, by: pc.by === 'owner' || locked('photography.category') ? 'owner' : 'director' });
  fill('style.medium', cat.medium, 'Medium', '');

  const cam = chooseCamera(pc.key, a);
  if (a.explicit.lens) cam.lens = a.explicit.lens;
  if (a.explicit.aperture) cam.aperture = a.explicit.aperture;
  // Phone front camera never gets a shallow f-number from elsewhere.
  if (pc.key === 'front_selfie' && /f\/1\.|f\/2\b|shallow|bokeh/i.test(spec.camera.aperture || '') && !locked('camera.aperture')) { spec.camera.aperture = ''; }
  fill('photography.device', cam.device, 'Camera', cam.why.device);
  fill('camera.lens', cam.lens, 'Lens', cam.why.lens);
  fill('photography.distance', cam.distance, 'Distance', cam.why.distance);
  fill('camera.angle', cam.angle, 'Camera height', cam.why.angle);
  fill('camera.aperture', cam.aperture, 'Focus', cam.why.aperture);
  fill('photography.shutter', cam.shutter, 'Motion', cam.why.shutter);
  fill('camera.composition', cam.composition, 'Composition', cam.why.composition);
  if (a.kind === 'video' && !a.explicit.movement) fill('camera.movement', cam.movement, 'Camera movement', cam.why.movement);
  if (a.beauty && !cat.phone) cam.processing = 'polished high-end beauty retouch that keeps fine skin texture';
  fill('photography.processing', cam.processing, 'Processing', a.beauty ? 'You asked for a beautiful look.' : cam.why.processing);
  if (!spec.camera.shot_size && !locked('camera.shot_size')) {
    const size = { detail: 'extreme close-up', close: 'close-up', 'medium-close': 'medium close-up', medium: 'medium shot', full: 'full-length shot', wide: 'wide shot' }[a.framing];
    fill('camera.shot_size', size, 'Framing', 'From what the scene needs to show.');
  }

  // Lighting: plausible source for the place and time; daylight at night is corrected unless the owner chose it.
  const lc = locked('photography.light_key') && LIGHTS[spec.photography.light_key]
    ? { key: spec.photography.light_key, by: 'owner', why: 'You chose this light.' } : chooseLighting(a, pc.key);
  const L = LIGHTS[lc.key];
  const setup = low(spec.lighting.setup);
  if (setup && /window|sun|daylight|golden/.test(setup) && (a.time === 'night') && !locked('lighting.setup') && lc.by !== 'owner') {
    decisions.push({ path: 'lighting.setup', label: 'Fixed light', value: L.setup, why: `"${spec.lighting.setup}" is not possible at night.`, by: 'director' });
    spec.lighting.setup = '';
  }
  if (lc.by === 'owner' && setup && !locked('lighting.setup') && !L.re.test(setup) && low(L.setup) !== setup) {
    for (const k of ['setup', 'direction', 'quality', 'color_temperature', 'mood']) if (!locked(`lighting.${k}`)) spec.lighting[k] = '';
  }
  spec.photography.light_key = lc.key;
  fill('lighting.setup', L.setup, 'Light', lc.why);
  fill('lighting.direction', L.direction, 'Light direction');
  fill('lighting.quality', L.quality, 'Light quality');
  fill('lighting.color_temperature', L.color_temperature, 'Color temperature');
  fill('lighting.mood', L.mood, 'Mood');
  spec.photography.light = { source: L.source, intensity: L.intensity, shadows: L.shadows, reflections: L.reflections, interaction: L.interaction };
  if (lc.by === 'owner') decisions.push({ path: 'lighting.setup', label: 'Light', value: L.label, why: lc.why, by: 'owner' });

  // Skin and body per subject: framing and light decide what is visible; wording rotates by seed.
  const framing = a.framing;
  (spec.subjects || []).forEach((s, i) => {
    const p = `subjects.${i}.skin_detail`;
    if (!s.skin_detail && !locked(p)) {
      s.skin_detail = skinDescription(s, { framing, light: lc.key, category: pc.key, seed: `${seed}:${i}`, beauty: a.beauty });
      decisions.push({ path: p, label: 'Skin', value: s.skin_detail, why: 'Chosen for this framing and light.', by: 'director' });
    }
  });
  // Generic skin phrases in style.realism are replaced by the specific skin detail (no repetition).
  if (spec.subjects?.length && !locked('style.realism')) spec.style.realism = (spec.style.realism || []).filter((r) => !/skin|pores/i.test(r));
  if (spec.subjects?.length && !(spec.style.realism || []).some((r) => /hands/i.test(r)) && !['close', 'detail'].includes(framing)) (spec.style.realism ||= []).push('natural hands');
  spec.photography.framing = framing;
  spec.photography.decisions = decisions.filter((d) => d.by === 'director').map((d) => ({ path: d.path, label: d.label, value: d.value, why: d.why }));
  return { spec, decisions, category: pc, lighting: lc, camera: cam };
}
