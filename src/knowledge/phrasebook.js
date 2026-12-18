// Per-model phrasebook: how each Critical attribute is written for one image model, and where it goes in the
// prompt. Every entry starts as "untested": the wording comes from each model's documentation and our earlier
// fixes, and only becomes "measured" once real benchmark results have been recorded (phrase_stats).
// Variant 0 is the plain wording; higher variants state the attribute more strongly. Targeted repair moves a
// failed attribute to its next variant and changes nothing else.
import { critical, itemText } from './contract.js';

export const MODEL_STYLES = {
  'hy-image': {
    label: 'Hy Image 3.5', status: 'untested',
    how: 'One natural paragraph. Critical traits open the paragraph and are restated in the closing sentence, because the model rewrites prompts internally and there is no switch for that on iCreat.',
    restate: true, rewriter: 'always',
  },
  qwen: {
    label: 'Qwen Image', status: 'untested',
    how: 'Layered description with Critical traits in the first sentence. negative_prompt and prompt_extend exist in Alibaba\'s API but are not documented by iCreat, so they are only sent when the benchmark asks for them.',
    restate: false, rewriter: 'default-on-unverified',
  },
  'seedream-5.5': {
    label: 'Seedream 5.5', status: 'untested',
    how: 'Natural sentences, not keyword lists. Critical traits form the first sentence, separate from the scene.',
    restate: false, rewriter: 'none-documented',
  },
  'seedream-5.0': {
    label: 'Seedream 5.0', status: 'untested',
    how: 'Same family guidance as 5.5 but kept as a separate phrasebook: results on one version are not assumed for the other.',
    restate: false, rewriter: 'none-documented',
  },
  generic: { label: 'Other models', status: 'untested', how: 'Critical traits first, plain visible words.', restate: false, rewriter: 'unknown' },
};

export function styleKey(model) {
  const pb = model?.playbookKey || model?.playbook || '';
  const id = String(model?.id || model?.model_id || '');
  if (pb === 'hy-image' || /hy-image/.test(id)) return 'hy-image';
  if (pb === 'qwen' || /qwen-image/.test(id)) return 'qwen';
  if (pb === 'seedream' || /seedream/.test(id)) return /5[.-]5/.test(id) ? 'seedream-5.5' : 'seedream-5.0';
  return 'generic';
}

const CLASS_WORD = { fair: 'fair', medium: 'medium tan', deep: 'deep', black: 'black', brown: 'brown', blonde: 'blonde', red: 'red', grey: 'grey', dark: 'dark brown', hazel: 'hazel', green: 'green', blue: 'blue' };

// Wording of one item at a given strength.
export function phrase(it, variant = 0) {
  const base = itemText(it);
  if (!variant) return base;
  const e = it.expected || {};
  const cls = CLASS_WORD[e.classes?.[0]] || '';
  switch (it.attribute) {
    case 'origin': return `${base}, with clearly Arab Middle Eastern facial features`;
    case 'age': return e.value < 30 ? `${base}, with a youthful ${e.value}-year-old face` : `${base}, visibly ${e.value} years old`;
    case 'skin': return `${base}, a clearly ${cls} skin tone`;
    case 'hair': return `${base}, naturally ${cls}`;
    case 'eyes': return `${base}, clearly ${cls} irises`;
    case 'body': return `${base}, clearly ${itemText(it)} as the overall body type`;
    case 'gender': return `${base}, clearly a ${base}`;
    default: return base;
  }
}

const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : '');

// The identity anchor: one sentence that carries every Critical item of the main subject, placed first.
export function anchor(contract, model, variants = {}) {
  const items = critical(contract).filter((i) => i.subject === 0);
  if (!items.length) return { lead: '', restate: '', items: [] };
  const by = Object.fromEntries(items.map((i) => [i.attribute, phrase(i, variants[i.attribute] || 0)]));
  const who = by.origin
    ? `${by.age ? `${by.age} ` : ''}${by.origin}`
    : `${by.age ? `${by.age} ` : ''}${by.gender || 'person'}`;
  // "black curly hair" already carries the texture: do not repeat it.
  if (by.texture && by.hair && by.texture.split(' ').some((w) => w !== 'hair' && by.hair.includes(w))) delete by.texture;
  const traits = ['explicit', 'skin', 'hair', 'texture', 'eyes', 'body'].map((a) => by[a]).filter(Boolean);
  const count = by.count ? `${cap(by.count)}. ` : '';
  const lead = `${count}Main subject: a ${who}${traits.length ? `, with ${traits.join(', ')}` : ''}.`.replace(/^((?:\S+ ){0,4}?Main subject: )a ([aeiou])/i, '$1an $2');
  const style = MODEL_STYLES[styleKey(model)];
  const pron = contract.gender === 'man' ? 'He' : contract.gender === 'woman' ? 'She' : 'They';
  const restate = style.restate ? `${pron} ${pron === 'They' ? 'are' : 'is'} clearly a ${who}${traits.length ? ` with ${traits.slice(0, 3).join(', ')}` : ''}.` : '';
  return { lead, restate, items: items.map((i) => ({ attribute: i.attribute, text: by[i.attribute], variant: variants[i.attribute] || 0 })) };
}
