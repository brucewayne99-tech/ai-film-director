// Pre-generation validator. Runs on the final compiled prompt (free, no model call) and looks for the things that
// cause major visual mismatches, not just missing keywords:
//   coverage       every Critical attribute is in the prompt, in concrete visible words, early enough for the model
//   concreteness   an origin is backed by visible traits (skin, hair, eyes), never a nationality label alone
//   contradictions the prompt describes the person differently from the contract (other skin depth, hair or eye
//                  colour, body type, age, gender), or contradicts itself, or lists a required trait under "avoid"
//   drift          words that pull a model away from the requested look: another origin, traits outside the
//                  regional range that nobody asked for, pale-default beauty wording, terms the owner corrected before
//   model risks    the model's own rewriter may change Critical words
// Status "blocked" means at least one Critical problem is left; Generate stays disabled until it is fixed or the
// owner overrides it. autofix() repairs what the Studio can repair on its own and says what it changed.
import { PROFILES, BUILD_CONFLICTS, ORIGIN_DRIFT, STYLE_DRIFT, traitsIn, buildsIn, describe, critical, attrLabel } from './contract.js';
import { styleKey } from './phrasebook.js';

const LATE = { 'hy-image': 350, qwen: 600, 'seedream-5.5': 500, 'seedream-5.0': 500, generic: 600 };
const SKIN_ORDER = ['fair', 'medium', 'deep'];
// Neighbouring classes are a warning (a shade apart), distant ones a Critical contradiction.
const NEAR = { hair: [['black', 'brown']], eyes: [['dark', 'hazel'], ['hazel', 'green']], texture: [['straight', 'wavy'], ['wavy', 'curly']] };
const near = (attr, a, b) => attr === 'skin' ? Math.abs(SKIN_ORDER.indexOf(a) - SKIN_ORDER.indexOf(b)) === 1 : (NEAR[attr] || []).some(([x, y]) => (x === a && y === b) || (x === b && y === a));
const ORIGIN_WORD = /\b(saudi|khaleeji|gulf|emirati|kuwaiti|qatari|bahraini|omani|jordanian|levantine|lebanese|syrian|palestinian|arab)\b/i;
const OLD = /\b(mature|middle-aged|elderly|older woman|older man|wrinkles|wrinkled|crow'?s feet|ageing|aging|senior|weathered)\b/i;
const CHILDISH = /\b(teen|teenage|teenager|girlish|childlike|baby[- ]faced|schoolgirl|schoolboy)\b/i;
const MALE_MARKS = /\b(beard|bearded|mustache|moustache|stubble|goatee)\b/i;
const FEMALE_WORDS = /\b(woman|lady|girl|she|her)\b/i;

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Is an origin word describing the PERSON's appearance, or something else (architecture, clothing, places, film)?
// Looks at the words right after it ("European features" vs "European architecture"), and at hyphen suffixes
// ("European-looking" vs "European-style"). Returns 'appearance', 'context' or 'unclear'.
const APPEARANCE_NOUNS = new Set(['face', 'faces', 'facial', 'features', 'feature', 'look', 'looks', 'complexion', 'skin', 'eyes', 'hair', 'beauty', 'beauties', 'woman', 'women', 'man', 'men', 'girl', 'girls', 'lady', 'ladies', 'guy', 'model', 'appearance', 'descent', 'heritage', 'ancestry', 'ethnicity', 'bone', 'cheekbones', 'nose', 'lips', 'blood', 'person', 'people', 'type']);
const CONTEXT_NOUNS = new Set(['architecture', 'architectural', 'building', 'buildings', 'street', 'streets', 'city', 'cities', 'town', 'village', 'cafe', 'café', 'restaurant', 'hotel', 'interior', 'interiors', 'decor', 'furniture', 'coat', 'jacket', 'dress', 'gown', 'suit', 'tailoring', 'fashion', 'clothing', 'clothes', 'outfit', 'wardrobe', 'couture', 'film', 'films', 'cinema', 'photography', 'photo', 'photograph', 'lighting', 'light', 'art', 'painting', 'landscape', 'countryside', 'garden', 'castle', 'palace', 'minimalism', 'minimalist', 'design', 'skincare', 'technique', 'cuisine', 'food', 'car', 'style', 'styling', 'summer', 'winter', 'holiday', 'vacation', 'trip', 'tour', 'market', 'cafes', 'boutique', 'magazine', 'editorial', 'brand', 'luxury', 'aesthetic', 'mood', 'film-look', 'grade', 'tones']);
export function originUse(text, index, term) {
  const after = String(text).slice(index + term.length, index + term.length + 60).toLowerCase();
  if (/^-(looking|featured|faced|skinned|eyed|haired|blooded)/.test(after)) return 'appearance';
  if (/^-(style|styled|inspired|influenced|era|made|built|designed|themed)/.test(after)) return 'context';
  const words = after.split(/[,.;:!?()]/)[0].replace(/^[-\s]+/, '').split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w.replace(/[^a-zé-]/g, ''));
  for (const w of words) {
    if (APPEARANCE_NOUNS.has(w)) return 'appearance';
    if (CONTEXT_NOUNS.has(w)) return 'context';
  }
  const before = String(text).slice(Math.max(0, index - 30), index).toLowerCase();
  if (/\b(of|with)\s*$/.test(before) && /^\s*(descent|heritage|origin|ancestry|blood)\b/.test(after)) return 'appearance';
  return 'unclear';
}
const originUses = (text, re) => [...String(text).matchAll(new RegExp(re.source, 'gi'))].map((m) => ({ term: m[0].toLowerCase(), use: originUse(text, m.index, m[0]) }));
// Dyed, toned or lens wording turns a colour into styling, not a natural trait.
const STYLED = /(?<![-\w])(dyed|toned|highlights?|balayage|ombr[eé]|bleached|tinted|colou?red (?:contact )?lens(?:es)?|contacts?|lenses|wig)\b/i;
const firstIndex = (text, re) => { const m = re.exec(text); return m ? m.index : -1; };

function evidence(prompt, it, contract) {
  const e = it.expected || {};
  const low = prompt.toLowerCase();
  switch (it.attribute) {
    case 'gender': return e.value === 'woman' ? firstIndex(low, /\b(woman|lady|girl|female)\b/) : e.value === 'man' ? firstIndex(low, /\b(man|guy|gentleman|male)\b/) : 0;
    case 'age': return firstIndex(low, new RegExp(`\\b(${e.value}-year-old|aged ${e.value}|${e.value} years old)\\b`));
    case 'origin': return firstIndex(prompt, ORIGIN_WORD);
    case 'skin': case 'hair': case 'texture': case 'eyes': {
      const hit = traitsIn(prompt, it.attribute).find((x) => e.classes.includes(x.cls));
      return hit ? low.indexOf(hit.word) : -1;
    }
    case 'body': return buildsIn(prompt).some((b) => e.classes.includes(b)) ? Math.max(0, firstIndex(prompt, /curvy|hourglass|petite|tall|slim|slender|athletic|toned|full-figured|plus-size|build|frame|figure/i)) : -1;
    case 'explicit': { const at = (e.phrases || [e.text]).map((x) => low.indexOf(String(x).toLowerCase())); return at.every((x) => x >= 0) ? Math.max(...at) : -1; }
    case 'count': return firstIndex(low, new RegExp(`\\b(${e.value}|${['', '', 'two', 'three', 'four', 'five'][e.value]})\\b`));
    default: return 0;
  }
  void contract;
}

// contract: from buildContract. compiled: from compileSpec (prompt, negative, anchor, subject_texts, model_id).
// rules: matched correction rules (their avoid terms are checked). request: the owner's words (owner may ask for
// anything, including traits outside a regional range: owner words are never flagged).
export function validate({ contract, compiled, spec = {}, rules = [], request = contract?.request || '', allowTerms = [] }) {
  const allowed = new Set((allowTerms || []).map((t) => String(t).toLowerCase()));
  const checks = [];
  const add = (severity, code, attribute, message, extra = {}) => checks.push({ severity, code, attribute, label: attribute ? attrLabel(attribute) : '', message, ...extra });
  const prompt = String(compiled?.prompt || '');
  const sk = styleKey({ id: compiled?.model_id, playbook: compiled?.playbook });
  const crit = critical(contract);
  const owner = describe(request);
  const ownerSaid = (attr, cls) => (attr === 'body' ? owner.builds.includes(cls) : (owner[attr] || []).some((x) => x.cls === cls));

  // 1. Coverage and position.
  for (const it of crit) {
    const at = evidence(prompt, it, contract);
    if (at < 0) add('critical', 'missing', it.attribute, `${attrLabel(it.attribute)} is required (${it.source === 'owner' ? 'you asked for it' : 'part of the chosen look'}) but the prompt does not state it.`, { fixable: true });
    else if (at > (LATE[sk] || 600)) add('warning', 'late', it.attribute, `${attrLabel(it.attribute)} is stated late in the prompt (character ${at}); ${sk === 'hy-image' ? 'Hy Image rewrites prompts and may drop it' : 'models weigh early words more'}.`, { fixable: true });
  }
  // 2. Concreteness: origin needs visible traits.
  if (contract?.region) {
    const visible = ['skin', 'hair', 'eyes'].filter((a) => traitsIn(prompt, a).length).length;
    // A short owner request is fine ("a beautiful Saudi woman"): the Director adds the description. This only flags a
    // FINAL prompt where the Director failed to add visible details, and it never blocks.
    if (visible < 2) add('warning', 'label_only', 'origin', `The final prompt names the origin but describes only ${visible} of skin, hair and eyes, so the model may fall back to its default face. The Director should have added them: tap "Fix a must-have" or add them yourself.`);
  }
  // 3. Contradictions: what the prompt says vs. the contract, and against itself.
  const subjectText = [compiled?.anchor?.lead, ...(compiled?.subject_texts || []).slice(0, 1)].filter(Boolean).join('. ');
  const single = (spec.subjects || []).length <= 1;
  const scope = single ? prompt : subjectText || prompt;
  for (const attr of ['skin', 'hair', 'texture', 'eyes']) {
    const it = crit.find((i) => i.attribute === attr);
    const found = traitsIn(scope, attr);
    if (it) {
      for (const f of found) {
        if (it.expected.classes.includes(f.cls)) continue;
        // Grey can appear at any adult age; only against a hair colour the owner named is it worth a warning.
        if (attr === 'hair' && f.cls === 'grey') { if (it.source === 'owner') add('warning', 'shade', attr, `Hair: the prompt adds grey to the ${it.expected.words?.join(' / ')} hair you asked for.`, { fixable: true, term: f.word }); continue; }
        // A shade away from what the OWNER said is still their explicit attribute being changed: Critical.
        if (it.expected.classes.some((c) => near(attr, c, f.cls)) && it.source !== 'owner') add('warning', 'shade', attr, `${attrLabel(attr)}: the prompt also says "${f.word}", a shade away from the required ${it.expected.words?.join(' / ') || it.expected.classes.join(' / ')}.`, { fixable: true, term: f.word });
        else add('critical', 'contradiction', attr, `${attrLabel(attr)} contradicts the requirement: the prompt says "${f.word}" but ${it.source === 'owner' ? 'you asked for' : 'the chosen look is'} ${it.expected.words?.join(' / ') || it.expected.classes.join(' / ')}.`, { fixable: true, term: f.word });
      }
    } else if (attr !== 'texture') {
      const distinct = [...new Set(found.map((f) => f.cls))];
      if (distinct.length > 1 && !distinct.every((a, _, all) => all.every((b) => a === b || near(attr, a, b)))) add('critical', 'self_contradiction', attr, `The prompt describes ${attrLabel(attr).toLowerCase()} two ways: ${found.map((f) => `"${f.word}"`).join(' and ')}.`, { fixable: false });
    }
  }
  const bodyIt = crit.find((i) => i.attribute === 'body');
  const builds = buildsIn(scope);
  for (const [a, b] of BUILD_CONFLICTS) {
    if (builds.includes(a) && builds.includes(b)) {
      const ownerBoth = owner.builds.includes(a) && owner.builds.includes(b);
      add('critical', ownerBoth ? 'owner_conflict' : 'contradiction', 'body', ownerBoth ? `Your request says both "${a}" and "${b}" for the body type. Which one do you want?` : `Body type contradicts itself: "${a}" and "${b}".`, { fixable: !ownerBoth });
    }
  }
  if (bodyIt) for (const b of builds) if (!bodyIt.expected.classes.includes(b) && BUILD_CONFLICTS.some(([x, y]) => bodyIt.expected.classes.some((c) => (c === x && b === y) || (c === y && b === x)))) add('critical', 'contradiction', 'body', `Body type contradicts the requirement: the prompt says "${b}" but the requirement is ${bodyIt.expected.classes.join(' / ')}.`, { fixable: true, term: b });
  const ageIt = crit.find((i) => i.attribute === 'age');
  if (ageIt) {
    const n = ageIt.expected.value;
    const others = describe(scope).ages.filter((x) => x !== n);
    if (others.length) add('critical', 'contradiction', 'age', `Age contradicts itself: ${n} is required but the prompt also says ${others.join(', ')}.`, { fixable: true });
    if (n < 35 && OLD.test(scope)) add('critical', 'contradiction', 'age', `Age ${n} is required but the prompt has ageing words ("${scope.match(OLD)[0]}"): models will draw someone older.`, { fixable: true, term: scope.match(OLD)[0] });
    if (n >= 40 && CHILDISH.test(scope)) add('critical', 'contradiction', 'age', `Age ${n} is required but the prompt has words that make people look much younger ("${scope.match(CHILDISH)[0]}").`, { fixable: true, term: scope.match(CHILDISH)[0] });
  }
  const g = crit.find((i) => i.attribute === 'gender')?.expected.value;
  if (g === 'woman' && MALE_MARKS.test(scope)) add('critical', 'contradiction', 'gender', `The main person is a woman but the prompt mentions "${scope.match(MALE_MARKS)[0]}".`, { fixable: true, term: scope.match(MALE_MARKS)[0] });
  if (g === 'man' && single && FEMALE_WORDS.test(subjectText || scope)) add('critical', 'contradiction', 'gender', 'The main person is a man but his description uses female words.', { fixable: false });
  // A required trait listed under "avoid" (negative field or Avoid sentence).
  const avoidText = [compiled?.negative, (prompt.match(/Avoid:[^.]*/) || [''])[0], ...(spec.negatives || [])].join(', ');
  for (const it of crit.filter((i) => ['skin', 'hair', 'eyes'].includes(i.attribute))) {
    const hit = traitsIn(avoidText, it.attribute).find((x) => it.expected.classes.includes(x.cls));
    if (hit) add('critical', 'avoided', it.attribute, `"${hit.word}" ${it.attribute} is required but is also listed as something to avoid.`, { fixable: true, negTerm: hit.word });
  }
  // 4. Drift.
  if (contract?.region) {
    const p = PROFILES[contract.region];
    // Other origins: only when the DIRECTOR used them for the person's appearance. The owner's own appearance words
    // ("a Saudi woman with European-looking features") are never touched, and context (architecture, clothing,
    // places, film or photo style) is never touched. Unclear cases are a note only.
    const ownerTerms = new Set(originUses(request, ORIGIN_DRIFT).filter((u) => u.use !== 'context').map((u) => u.term));
    const seen = new Set();
    for (const u of originUses(prompt, ORIGIN_DRIFT)) {
      if (ownerTerms.has(u.term) || allowed.has(u.term) || u.use === 'context' || seen.has(`${u.term}|${u.use}`)) continue;
      seen.add(`${u.term}|${u.use}`);
      if (u.use === 'appearance') add('critical', 'origin_drift', 'origin', `The Director added "${u.term}" to describe the person, but you asked for a ${p.label} person and did not ask for this: models will mix in that default face.`, { fixable: true, term: u.term, appearanceOnly: true });
      else add('note', 'origin_unclear', 'origin', `"${u.term}" is in the prompt; it seems to describe the scene, not the person, so it was left as it is.`);
    }
    // Uncommon but possible traits: a note when the Director chose them, nothing when the owner did. Only for an
    // approved profile, and never for dyed hair or tinted lenses (styling, not a natural trait).
    for (const attr of (contract.profile_on === false ? [] : ['hair', 'eyes'])) {
      for (const f of traitsIn(scope, attr)) {
        if (!p.uncommon[attr].includes(f.cls) || ownerSaid(attr, f.cls) || crit.some((i) => i.attribute === attr && i.source === 'owner' && i.expected.classes.includes(f.cls))) continue;
        const clause = scope.split(/[,.;]/).find((c) => c.toLowerCase().includes(f.word)) || '';
        if (STYLED.test(clause)) continue;
        if (!checks.some((c) => c.attribute === attr && c.term === f.word)) add('note', 'uncommon', attr, `"${f.word}" ${attr} is uncommon (but possible) for a ${p.label} look and you didn't ask for it. Keep it, or change it.`, { term: f.word });
      }
    }
  }
  for (const m of new Set((prompt.match(STYLE_DRIFT) || []).map((x) => x.toLowerCase()))) if (!String(request).toLowerCase().includes(m) && !checks.some((c) => c.term === m)) add('note', 'style_drift', 'origin', `"${m}" tends to pull image models toward one pale default face. Kept; change it if that is not what you want.`, { term: m });
  for (const r of rules) for (const t of r.avoid || []) if (t && new RegExp(`\\b${esc(t)}\\b`, 'i').test(prompt)) add('critical', 'corrected_before', r.attribute, `"${t}" is in the prompt, but you corrected this before for ${r.category_label || 'this kind of subject'} on this model.`, { fixable: true, term: t, rule_id: r.id });
  // 5. Model risks.
  if (sk === 'hy-image') add('info', 'rewriter', null, 'Hy Image 3.5 rewrites prompts internally (no switch on iCreat): Critical traits are stated first and again at the end to survive it.');
  if (sk === 'qwen' && compiled?.provider_options?.prompt_extend !== false) add('info', 'rewriter', null, 'Qwen Image may expand the prompt with its own rewriter (Alibaba default; not confirmed for iCreat). The benchmark tests it on and off.');

  const crits = checks.filter((c) => c.severity === 'critical');
  return {
    status: crits.length ? 'blocked' : 'pass',
    critical: crits.length, warnings: checks.filter((c) => c.severity === 'warning').length, notes: checks.filter((c) => c.severity === 'note').length,
    checks, model_style: sk,
  };
}

// Removes clauses that carry a flagged term from the Director-written fields, so the anchor's correct wording is the
// only description left. Owner-locked fields are never touched. Returns the patched spec and what changed.
export function autofix(spec0, report, { locks = spec0.locks || [] } = {}) {
  const spec = JSON.parse(JSON.stringify(spec0));
  const fixes = [];
  const terms = [...new Set(report.checks.filter((c) => c.fixable && c.term && !c.appearanceOnly).map((c) => c.term.toLowerCase()))];
  // Origin words are removed only where they describe the person ("European features"), never in context phrases.
  const appearanceTerms = [...new Set(report.checks.filter((c) => c.fixable && c.term && c.appearanceOnly).map((c) => c.term.toLowerCase()))];
  const negTerms = [...new Set(report.checks.filter((c) => c.negTerm).map((c) => c.negTerm.toLowerCase()))];
  if (!terms.length && !negTerms.length && !appearanceTerms.length) return { spec, fixes };
  const locked = (path) => locks.some((l) => path === l || path.startsWith(`${l}.`));
  const clean = (text, path) => {
    if (!text || locked(path)) return text;
    const clauses = String(text).split(/(?<=[,;])\s*/);
    const hitTerm = (c) => terms.find((t) => new RegExp(`(^|[^a-z-])${esc(t)}([^a-z-]|$)`, 'i').test(c))
      || appearanceTerms.find((t) => originUses(c, new RegExp(`\\b${esc(t)}\\b`)).some((u) => u.use === 'appearance'));
    const kept = clauses.filter((c) => !hitTerm(c));
    if (kept.length === clauses.length) return text;
    for (const c of clauses.filter((x) => !kept.includes(x))) fixes.push({ path, removed: [c.replace(/[,;]\s*$/, '').trim()], term: hitTerm(c), restorable: appearanceTerms.includes(hitTerm(c)) });
    return kept.join(' ').replace(/[,;]\s*$/, '').trim();
  };
  (spec.subjects || []).forEach((s, i) => {
    for (const k of Object.keys(s.identity || {})) s.identity[k] = clean(s.identity[k], `subjects.${i}.identity.${k}`);
    for (const k of Object.keys(s.physique || {})) s.physique[k] = clean(s.physique[k], `subjects.${i}.physique.${k}`);
    if (s.styling) s.styling.makeup = clean(s.styling.makeup, `subjects.${i}.styling.makeup`);
    s.skin_detail = clean(s.skin_detail, `subjects.${i}.skin_detail`);
    s.expression = clean(s.expression, `subjects.${i}.expression`);
  });
  if (spec.style) {
    spec.style.aesthetic = clean(spec.style.aesthetic, 'style.aesthetic');
    spec.style.realism = (spec.style.realism || []).map((r, i) => clean(r, `style.realism.${i}`)).filter(Boolean);
  }
  // A required trait listed under "avoid" is dropped from the avoid list.
  const before = spec.negatives || [];
  spec.negatives = before.filter((n) => ![...terms, ...negTerms].some((t) => n.toLowerCase().includes(t)));
  if (spec.negatives.length !== before.length) fixes.push({ path: 'negatives', removed: before.filter((n) => !spec.negatives.includes(n)) });
  return { spec, fixes };
}
