// Prompt compiler: turns a structured creative spec into the prompt and settings one specific model accepts.
// Model knowledge comes only from the catalog (controlsFor + the model's playbook family), so the compiler never
// uses a capability the catalog does not document: no negative field unless the model has one, no first/last
// frame unless the model takes them, durations clamped to the documented range, references capped at maxRefs.
// Manual Mode never reaches this module.
import { getModel } from '../catalog/models.js';
import { controlsFor } from '../catalog/adapters.js';
import { bodyDescription } from './photo.js';
import { anchor as identityAnchor, styleKey, MODEL_STYLES } from './phrasebook.js';

const join = (parts, sep = ', ') => parts.map((p) => String(p || '').trim()).filter(Boolean).join(sep);
const sentence = (s) => { const t = String(s || '').trim(); return t ? (/[.!?]$/.test(t) ? t : `${t}.`) : ''; };

// Which reference roles the prompt should name first (identity before outfit before setting).
const ROLE_ORDER = ['identity', 'face', 'hair', 'full_body', 'outfit', 'pose', 'prop', 'location', 'style'];
const ROLE_TEXT = { identity: 'face and identity', face: 'face', hair: 'hair', full_body: 'body proportions and full look', outfit: 'outfit', pose: 'pose', prop: 'the prop', location: 'the location and set', style: 'overall style and color' };

// Model profile: what the compiler may use for this model.
export function modelProfile(modelOrId) {
  const model = typeof modelOrId === 'string' ? getModel(modelOrId) : modelOrId;
  if (!model) return null;
  const c = controlsFor(model) || {};
  const video = model.tasks.some((t) => t.includes('video'));
  const key = model.playbookKey || 'generic';
  return {
    id: model.id, name: model.name, family: model.family, playbook: key, playbookText: model.playbook, video,
    status: model.status,
    aspects: c.aspects || [], sizes: c.sizes || [], resolutions: c.resolutions || [],
    duration: c.duration || null, maxRefs: c.maxRefs || 0, needsRefs: Boolean(c.needsRefs || c.needsImage),
    negative: Boolean(c.negative), firstFrame: Boolean(c.firstFrame), lastFrame: Boolean(c.lastFrame), audio: Boolean(c.audio),
    refSyntax: key === 'seedance-economy' ? 'at-image' : 'image-n',
    promptMax: model.cfg?.promptMax || (key === 'gpt-image' ? 6000 : video ? 2500 : 3000),
  };
}

// Picks the closest documented duration. Never returns a value outside the documented range.
export function fitDuration(want, d) {
  if (!d) return { seconds: want || null, note: '' };
  if (d.fixed) return { seconds: d.fixed, note: want && want !== d.fixed ? `This model always makes ${d.fixed}s clips.` : '' };
  if (Array.isArray(d.values) && d.values.length) {
    const s = d.values.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a), d.values[0]);
    return { seconds: s, note: s !== want ? `Adjusted to ${s}s (supported: ${d.values.join(', ')}s).` : '' };
  }
  const w = want || d.min || 5;
  const s = Math.max(d.min || 1, Math.min(d.max || w, w));
  return { seconds: s, note: s !== w ? `Adjusted to ${s}s (this model allows ${d.min}–${d.max}s).` : '' };
}

const ratio = (s) => { const m = String(s).match(/^(\d+)\s*[:x*]\s*(\d+)$/); return m ? Number(m[1]) / Number(m[2]) : null; };
export function fitAspect(aspect, p) {
  if (p.aspects.length) {
    if (p.aspects.includes(aspect)) return { aspect, note: '' };
    const want = ratio(aspect);
    const cands = p.aspects.filter((a) => ratio(a));
    if (!want || !cands.length) return { aspect: p.aspects[0], note: aspect ? `Aspect ${aspect} is not offered; using ${p.aspects[0]}.` : '' };
    const best = cands.reduce((a, b) => (Math.abs(ratio(b) - want) < Math.abs(ratio(a) - want) ? b : a));
    return { aspect: best, note: `Aspect ${aspect} is not offered; closest is ${best}.` };
  }
  const sizes = p.sizes.filter((s) => ratio(s));
  if (sizes.length && aspect) {
    const want = ratio(aspect);
    if (want) {
      const best = sizes.reduce((a, b) => (Math.abs(ratio(b) - want) < Math.abs(ratio(a) - want) ? b : a));
      return { size: best, note: Math.abs(ratio(best) - want) > 0.02 ? `No ${aspect} size; closest is ${best}.` : '' };
    }
  }
  return { note: '' };
}

function subjectText(s, i, refRoles, framing, { skipAge = false } = {}) {
  const id = s.identity || {};
  const hasIdentityRef = refRoles.has('identity') || refRoles.has('face');
  const identity = hasIdentityRef
    ? 'keep the exact face and identity from the reference'
    : join([id.face, id.eyes && `${id.eyes} eyes`.replace(/eyes eyes$/, 'eyes'), id.brows, id.nose, id.lips, id.skin, id.marks]);
  return join([
    // Age goes first so the image model does not age the person up; skipped when the look text already states it.
    join([s.name, !skipAge && s.age && !/year-old|in her (early|mid|late) twenties/i.test(identity) && `${s.age}`], ', '),
    identity,
    id.hair && `hair: ${id.hair}`,
    id.body,
    bodyDescription(s.physique || {}, framing || 'medium'),
    s.styling?.wardrobe && `wearing ${s.styling.wardrobe}`,
    s.styling?.makeup && `makeup: ${s.styling.makeup}`,
    s.styling?.accessories,
    s.expression && `expression: ${s.expression}`,
    s.pose,
    s.action,
    s.skin_detail && `skin: ${s.skin_detail}`,
  ], '; ') || (i === 0 ? 'the main subject' : '');
}

const POSITIVE = { 'extra fingers': 'natural hands with five well-formed fingers', 'plastic or airbrushed skin': 'real skin texture', 'plastic skin': 'real skin texture', 'distorted face': 'a natural, well-proportioned face', 'text or watermark': 'no text anywhere in the image', text: 'no text anywhere in the image', 'warped geometry': 'straight, true architectural lines', people: 'no people in the scene' };
function proseForHy({ spec, subj, environment, camera, light, color, refLine, ph, anchored = false }) {
  const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : '');
  const medium = spec.style?.medium || 'photograph';
  const lead = anchored
    ? `A ${medium}${environment ? ` in ${environment}` : ''}.${subj.length ? ` ${subj.map((x) => sentence(x.replace(/; /g, ', '))).join(' ')}` : ''}`
    : subj.length
    ? `A ${medium} of ${subj.map((x) => x.replace(/; /g, ', ').replace(/^adult\b/, 'an adult').replace(/^(young adult)/, 'a $1').replace(/^(strikingly|beautiful|young|\d+-year-old)\b/, 'a $1')).join(', and ')}${environment ? `, in ${environment}` : ''}.`
    : `A ${medium} of ${environment || spec.intent || 'the scene'}.`;
  const style = [spec.style?.aesthetic, ...(spec.style?.realism || []), ph.processing].filter(Boolean).join(', ');
  const good = [...new Set((spec.negatives || []).map((n) => POSITIVE[n]).filter(Boolean))];
  return [
    lead,
    style ? `${cap(style)}, highly detailed and photorealistic.` : 'Highly detailed and photorealistic.',
    camera ? `Composition and perspective: ${camera}.` : '',
    light ? `Lighting and atmosphere: ${light}.` : '',
    color ? `Color: ${color}.` : '',
    good.length ? `${cap(good.join(', '))}.` : '',
    refLine,
    spec.subjects?.length ? 'All people shown are adults.' : '',
  ].filter(Boolean).join(' ').replace(/\.\./g, '.');
}

// Compile a spec for one model. Returns the prompt, settings and a list of what was adapted and why.
export function compileSpec(spec, modelOrId, opts = {}) {
  const p = modelProfile(modelOrId);
  if (!p) throw new Error('Unknown model');
  const warnings = [];
  const refs = [...(spec.references || [])];
  // Frames: only when the model documents them; otherwise the frame becomes an ordinary reference if allowed.
  let firstFrame = null, lastFrame = null;
  for (const r of refs.filter((x) => x.role === 'first_frame' || x.role === 'last_frame')) {
    const which = r.role === 'first_frame' ? 'firstFrame' : 'lastFrame';
    if (p[which]) { if (which === 'firstFrame') firstFrame = r.url; else lastFrame = r.url; }
    else if (p.maxRefs) { refs.push({ ...r, role: 'style', note: `${r.role.replace('_', ' ')} (sent as a reference: this model has no ${r.role.replace('_', ' ')} input)` }); warnings.push(`${p.name} has no ${r.role.replace('_', ' ')} input; the frame is sent as a reference image instead.`); }
    else warnings.push(`${p.name} cannot take a ${r.role.replace('_', ' ')}; it was left out.`);
  }
  // Single-image start models (image-to-video with one starting image) take the identity image as first frame.
  if (p.video && p.needsRefs && !p.maxRefs && p.firstFrame && !firstFrame) {
    const lead = refs.find((r) => ['identity', 'face', 'full_body', 'location'].includes(r.role));
    if (lead) { firstFrame = lead.url; warnings.push('This model needs a starting image; the main reference is used as the first frame.'); }
  }
  let ordered = refs.filter((r) => r.role !== 'first_frame' && r.role !== 'last_frame')
    .sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
  const seen = new Set();
  ordered = ordered.filter((r) => (seen.has(r.url) ? false : seen.add(r.url)));
  if (ordered.length > p.maxRefs) {
    if (p.maxRefs === 0 && ordered.length) warnings.push(`${p.name} takes no reference images; ${ordered.length} reference(s) were not sent and identity relies on the text only.`);
    else warnings.push(`${p.name} accepts up to ${p.maxRefs} reference images; ${ordered.length - p.maxRefs} lower-priority reference(s) were dropped.`);
    ordered = ordered.slice(0, p.maxRefs);
  }
  if (p.needsRefs && !ordered.length && !firstFrame) warnings.push(`${p.name} needs at least one reference or starting image.`);
  const roles = new Set(ordered.map((r) => r.role));
  const cite = (i) => (p.refSyntax === 'at-image' ? `@Image${i + 1}` : `image ${i + 1}`);
  const refLine = ordered.length
    ? `References: ${ordered.map((r, i) => `${cite(i)} controls ${ROLE_TEXT[r.role] || r.role}${r.note ? ` (${r.note})` : ''}`).join('; ')}.`
    : '';

  const ph = spec.photography || {};
  // With an identity anchor the main subject's age is already stated first, so it is not repeated.
  const anchored = Boolean(opts.contract?.items?.some((it) => it.attribute === 'age'));
  const pron = opts.contract?.gender === 'man' ? 'He' : opts.contract?.gender === 'woman' ? 'She' : 'They';
  const subj = (spec.subjects || []).map((s, i) => {
    const t = subjectText(s, i, roles, ph.framing, { skipAge: anchored && i === 0 });
    if (!(anchored && i === 0)) return t;
    if (!t || t === 'the main subject') return '';
    return /^wearing\b/.test(t) ? `${pron} ${pron === 'They' ? 'are' : 'is'} ${t}` : `${t[0].toUpperCase()}${t.slice(1)}`;
  }).filter(Boolean);
  const env = spec.environment || {};
  const cam = spec.camera || {};
  const li = spec.lighting || {};
  const environment = join([env.location, env.region && `(${env.region})`, env.time_of_day, env.set_dressing, env.props?.length && `props: ${env.props.join(', ')}`], ', ');
  const camera = join([cam.shot_size, ph.device, cam.lens, ph.distance, cam.angle, cam.aperture, ph.shutter, cam.composition]);
  const pl = ph.light || {};
  const light = join([li.setup, li.quality, li.direction, li.color_temperature, pl.shadows, pl.reflections, pl.interaction, li.mood]);
  const color = join([spec.color?.palette, spec.color?.grade]);
  const style = join([spec.style?.medium, spec.style?.aesthetic, ...(spec.style?.realism || [])]);

  const parts = [];
  if (p.refSyntax === 'at-image' && refLine) parts.push(refLine);
  if (spec.style?.medium) parts.push(sentence(`${spec.style.medium[0].toUpperCase()}${spec.style.medium.slice(1)}`));
  for (const s of subj) parts.push(sentence(s));
  if (environment) parts.push(sentence(`Setting: ${environment}`));
  if (!p.video || !spec.video) {
    if (camera) parts.push(sentence(`Camera: ${camera}`));
  }
  if (spec.video && p.video) {
    const v = spec.video;
    if (v.start_state && !firstFrame) parts.push(sentence(`Opens on ${v.start_state}`));
    if (firstFrame) parts.push(sentence('Starts exactly on the first frame; describe only what changes'));
    const beats = v.beats?.length ? v.beats.map((b) => `${b.t ? `${b.t}: ` : ''}${b.action}`).join('; ') : '';
    if (beats) parts.push(sentence(`Action: ${beats}`));
    if (camera) parts.push(sentence(`Framing: ${camera}`));
    if (v.camera_motion || cam.movement) parts.push(sentence(`Camera movement: ${v.camera_motion || cam.movement}`));
    if (v.end_state) parts.push(sentence(`Ends on ${v.end_state}`));
    if (v.continuity) parts.push(sentence(`Continuity: ${v.continuity}`));
  }
  if (light) parts.push(sentence(`Lighting: ${light}`));
  if (color) parts.push(sentence(`Color: ${color}`));
  if (ph.processing) parts.push(sentence(`Processing: ${ph.processing}`));
  const realism = (spec.style?.realism || []).join(', ');
  if (realism && !style.includes(realism)) parts.push(sentence(realism));
  else if (spec.style?.aesthetic) parts.push(sentence(`Style: ${spec.style.aesthetic}`));
  if (spec.video?.audio && p.video && p.audio) parts.push(sentence(`Sound: ${spec.video.audio}`));
  if (refLine && p.refSyntax !== 'at-image') parts.push(refLine);

  const negatives = [...new Set(spec.negatives || [])];
  let negative = '';
  if (negatives.length) {
    if (p.negative) negative = negatives.join(', ');
    else parts.push(sentence(`Avoid: ${negatives.slice(0, 8).join(', ')}`));
  }
  if (spec.subjects?.length) parts.push('All people shown are adults.');

  // Identity anchor (Visual Director): when a contract is given, every Critical trait of the main subject opens the
  // prompt in plain visible words, in this model's phrasebook wording. Without a contract nothing changes.
  const model = typeof modelOrId === 'string' ? null : modelOrId;
  const anc = opts.contract ? identityAnchor(opts.contract, model || { id: p.id, playbook: p.playbook }, opts.variants || {}) : null;
  if (anc?.lead) parts.splice(p.refSyntax === 'at-image' && refLine ? 1 : 0, 0, anc.lead);
  let prompt = parts.filter(Boolean).join(' ');
  // HunyuanImage: one flowing paragraph (subject and scene, style, composition, light, camera), no field labels and
  // no "Avoid" list, because it reads prompts as natural language and has no negative field.
  if (p.playbook === 'hy-image') {
    const prose = proseForHy({ spec, subj, environment, camera, light, color, refLine, ph, anchored: Boolean(anc?.lead) });
    if (prose) prompt = anc?.lead ? [anc.lead, prose.replace(/ All people shown are adults\.$/, ''), anc.restate, spec.subjects?.length ? 'All people shown are adults.' : ''].filter(Boolean).join(' ') : prose;
  }
  if (prompt.length > p.promptMax) { prompt = prompt.slice(0, p.promptMax); warnings.push(`Prompt shortened to ${p.promptMax} characters for ${p.name}.`); }

  const settings = {};
  const a = fitAspect(spec.aspect || opts.aspect || '', p);
  if (a.aspect) settings.aspect = a.aspect;
  if (a.size) settings.size = a.size;
  if (a.note) warnings.push(a.note);
  // Tier sizes (1K/2K/4K) are a separate documented control from the aspect: pick one so the price is known.
  const tiers = p.sizes.filter((x) => !ratio(x));
  if (!settings.size && tiers.length) settings.size = opts.size && tiers.includes(opts.size) ? opts.size : tiers.includes('2K') ? '2K' : tiers[0];
  if (p.video) {
    const want = opts.seconds || spec.video?.duration || 5;
    const d = fitDuration(want, p.duration);
    if (d.seconds) settings.duration = d.seconds;
    if (d.note) warnings.push(d.note);
    if (p.duration?.undocumented) warnings.push(`${p.name}'s duration range is not documented; ${d.seconds}s is a guess.`);
    if (p.resolutions.length) settings.resolution = opts.resolution && p.resolutions.includes(opts.resolution) ? opts.resolution : p.resolutions.includes('720p') ? '720p' : p.resolutions.includes('720P') ? '720P' : p.resolutions[0];
    if (p.audio) settings.audio = opts.audio ?? Boolean(spec.video?.audio);
  }
  if (p.status === 'beta') warnings.push(`${p.name} is marked beta in the catalog: its request format is partly documented.`);

  // Qwen Image: prompt_extend and negative_prompt exist in Alibaba's API but iCreat does not document them, so they
  // are only included when explicitly asked for (benchmark / owner switch), never by default.
  let providerOptions = null;
  if (opts.qwenOptions && styleKey({ id: p.id, playbook: p.playbook }) === 'qwen') {
    providerOptions = {};
    if (typeof opts.qwenOptions.prompt_extend === 'boolean') providerOptions.prompt_extend = opts.qwenOptions.prompt_extend;
    if (opts.qwenOptions.negative_prompt) providerOptions.negative_prompt = String(opts.qwenOptions.negative_prompt).slice(0, 500);
    warnings.push('Experimental Qwen options are on (not documented by iCreat): results must be checked.');
  }
  const sk = styleKey({ id: p.id, playbook: p.playbook });
  return {
    model_id: p.id, model_name: p.name, playbook: p.playbook, prompt, negative,
    phrasebook: { key: sk, ...MODEL_STYLES[sk] }, anchor: anc, subject_texts: subj,
    ...(providerOptions && { provider_options: providerOptions }),
    references: ordered.map((r) => r.url), reference_roles: ordered.map((r, i) => ({ index: i + 1, cite: cite(i), role: r.role, url: r.url })),
    firstFrame, lastFrame, settings, warnings,
    profile: { maxRefs: p.maxRefs, negative: p.negative, firstFrame: p.firstFrame, lastFrame: p.lastFrame, duration: p.duration, aspects: p.aspects, sizes: p.sizes, refSyntax: p.refSyntax },
  };
}

// Input for createJob built from a compiled result (same field names the Studio's generate panel sends).
export function jobInput(compiled) {
  const s = compiled.settings || {};
  return {
    prompt: compiled.prompt,
    ...(compiled.negative && { negative: compiled.negative }),
    ...(compiled.references.length && { references: compiled.reference_roles.map((r) => ({ url: r.url, role: r.role })) }),
    ...(compiled.firstFrame && { firstFrame: compiled.firstFrame }),
    ...(compiled.lastFrame && { lastFrame: compiled.lastFrame }),
    ...(s.aspect && { aspect: s.aspect }), ...(s.size && { size: s.size }),
    ...(s.duration && { duration: s.duration }), ...(s.resolution && { resolution: s.resolution }),
    ...(s.audio !== undefined && { audio: s.audio }),
    ...(compiled.provider_options && { qwen_options: compiled.provider_options }),
  };
}
