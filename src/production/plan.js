// Story-to-Film planning: plan validation, the automatic shot director, the duration director, required references
// and the dependency graph. Pure functions (no I/O), so every rule is unit-testable.
import { fitDuration } from '../knowledge/compiler.js';

const S = (v, max = 400) => (v === undefined || v === null ? '' : String(v).trim().slice(0, max));
const key = (v, prefix, i) => (S(v, 40).toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_|_$/g, '') || `${prefix}${i + 1}`);
const MINOR = /\b(child|kid|minor|teen|teenager|underage|schoolgirl|schoolboy|baby|toddler)\b/i;

export const SHOT_SIZES = ['ECU', 'CU', 'MCU', 'MS', 'MWS', 'WS', 'EWS', 'EST', 'OTS', 'POV', 'INSERT'];
export const MOVES = ['static', 'pan', 'tilt', 'dolly in', 'dolly out', 'tracking', 'handheld', 'crane', 'orbit'];
export const TRANSITIONS = ['cut', 'match cut', 'dissolve', 'fade', 'jump cut'];
const SIZE_LABEL = { ECU: 'extreme close-up', CU: 'close-up', MCU: 'medium close-up', MS: 'medium shot', MWS: 'medium wide shot', WS: 'wide shot', EWS: 'extreme wide shot', EST: 'establishing shot', OTS: 'over-the-shoulder shot', POV: 'point-of-view shot', INSERT: 'insert close-up' };
const LENS = { ECU: '100 mm macro', CU: '85 mm', MCU: '65 mm', MS: '50 mm', MWS: '35 mm', WS: '28 mm', EWS: '24 mm', EST: '24 mm', OTS: '50 mm', POV: '28 mm', INSERT: '85 mm' };
export const sizeLabel = (s) => SIZE_LABEL[s] || s;

// Director contract for the plan.
export const PLAN_SCHEMA = `{
  "title": "", "logline": "",
  "characters": [{ "key": "noura", "name": "", "age": "adult age range, 21+", "identity": "face, eyes, skin depth and undertone, hair, distinctive marks: owner-given or neutral, never derived from nationality", "body": "", "wardrobe": [{ "key": "noura_home", "description": "garments with color, fabric, cut", "scenes": ["s1"] }] }],
  "locations": [{ "key": "bedroom", "name": "", "description": "layout, set dressing, local details", "time_of_day": "", "light": "motivated light source and direction" }],
  "props": [{ "key": "car", "name": "", "description": "", "needs_reference": true }],
  "scenes": [{ "key": "s1", "title": "", "location": "bedroom", "time_of_day": "", "summary": "", "wardrobe": { "noura": "noura_home" } }],
  "shots": [{ "key": "sh1", "scene": "s1", "purpose": "what this shot does for the story", "subject": "", "action": "one main action", "characters": ["noura"], "props": [],
    "shot_size": "${SHOT_SIZES.join('|')}", "angle": "", "movement": "${MOVES.join('|')}", "lens": "", "lighting": "", "composition": "",
    "importance": 1, "transition": "${TRANSITIONS.join('|')}", "start_state": "", "end_state": "", "continuity": "continuous|new_scene|time_jump" }]
}`;

export function normalizePlan(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const notes = [];
  const characters = (Array.isArray(r.characters) ? r.characters : []).slice(0, 8).map((c, i) => {
    let age = S(c.age, 60) || 'adult';
    const n = Number((age.match(/\d+/) || [])[0]);
    if ((n && n < 21) || MINOR.test(age)) { notes.push(`${c.name || 'A character'}: age set to adult (21+).`); age = '21+ adult'; }
    const k = key(c.key || c.name, 'char', i);
    return {
      key: k, name: S(c.name, 80) || `Character ${i + 1}`, age, identity: S(c.identity || c.description, 800), body: S(c.body, 300),
      wardrobe: (Array.isArray(c.wardrobe) ? c.wardrobe : []).slice(0, 8).map((w, j) => ({ key: key(w.key, `${k}_outfit`, j), description: S(w.description, 500), scenes: (Array.isArray(w.scenes) ? w.scenes : []).map((x) => key(x, 's', 0)) })),
    };
  });
  const locations = (Array.isArray(r.locations) ? r.locations : []).slice(0, 12).map((l, i) => ({ key: key(l.key || l.name, 'loc', i), name: S(l.name, 80) || `Location ${i + 1}`, description: S(l.description, 800), time_of_day: S(l.time_of_day, 60), light: S(l.light, 200) }));
  const props = (Array.isArray(r.props) ? r.props : []).slice(0, 12).map((p, i) => ({ key: key(p.key || p.name, 'prop', i), name: S(p.name, 80), description: S(p.description, 400), needs_reference: p.needs_reference !== false }));
  const scenes = (Array.isArray(r.scenes) ? r.scenes : []).slice(0, 30).map((s, i) => ({
    key: key(s.key, 's', i), title: S(s.title, 120) || `Scene ${i + 1}`, location: key(s.location, 'loc', 0), time_of_day: S(s.time_of_day, 60), summary: S(s.summary, 600),
    wardrobe: Object.fromEntries(Object.entries(s.wardrobe && typeof s.wardrobe === 'object' ? s.wardrobe : {}).map(([a, b]) => [key(a, 'c', 0), key(b, 'w', 0)])),
  }));
  const sceneKeys = new Set(scenes.map((s) => s.key));
  const shots = (Array.isArray(r.shots) ? r.shots : []).slice(0, 60).map((s, i) => ({
    key: key(s.key, 'sh', i), scene: sceneKeys.has(key(s.scene, 's', 0)) ? key(s.scene, 's', 0) : scenes[0]?.key || 's1',
    purpose: S(s.purpose, 300), subject: S(s.subject, 200), action: S(s.action, 500),
    characters: (Array.isArray(s.characters) ? s.characters : []).map((x) => key(x, 'c', 0)).filter((x) => characters.some((c) => c.key === x)),
    props: (Array.isArray(s.props) ? s.props : []).map((x) => key(x, 'p', 0)).filter((x) => props.some((p) => p.key === x)),
    shot_size: SHOT_SIZES.includes(String(s.shot_size).toUpperCase()) ? String(s.shot_size).toUpperCase() : '',
    angle: S(s.angle, 80), movement: MOVES.includes(String(s.movement).toLowerCase()) ? String(s.movement).toLowerCase() : S(s.movement, 60).toLowerCase(),
    lens: S(s.lens, 60), lighting: S(s.lighting, 200), composition: S(s.composition, 200),
    importance: Math.max(1, Math.min(3, Math.round(Number(s.importance) || 2))),
    transition: TRANSITIONS.includes(String(s.transition).toLowerCase()) ? String(s.transition).toLowerCase() : 'cut',
    start_state: S(s.start_state, 300), end_state: S(s.end_state, 300),
    continuity: ['continuous', 'new_scene', 'time_jump'].includes(s.continuity) ? s.continuity : null,
    seconds: Number(s.seconds) > 0 ? Math.round(Number(s.seconds)) : null, locked_seconds: Boolean(s.locked_seconds),
  }));
  // Every scene must point at a known location; unknown ones get a placeholder location the owner can edit.
  for (const s of scenes) if (!locations.some((l) => l.key === s.location)) { locations.push({ key: s.location, name: s.location.replace(/_/g, ' '), description: '', time_of_day: s.time_of_day, light: '' }); notes.push(`Location "${s.location}" was missing a description.`); }
  return { plan: { title: S(r.title, 120), logline: S(r.logline, 400), characters, locations, props, scenes, shots }, notes };
}

// Automatic shot director: fills shot size, movement, lens, angle and purpose where the plan left them empty,
// and sets continuity from scene changes. Choices are rule-based and explained, so the owner can override them.
export function directShots(plan) {
  const reasons = [];
  let prevScene = null, prevLoc = null;
  const locOf = (sceneKey) => plan.scenes.find((s) => s.key === sceneKey)?.location;
  plan.shots.forEach((s, i) => {
    const text = `${s.action} ${s.subject} ${s.purpose}`.toLowerCase();
    const firstInScene = s.scene !== prevScene;
    const newLocation = locOf(s.scene) !== prevLoc;
    if (!s.shot_size) {
      let size, why;
      if (firstInScene && newLocation && i > 0 && /arriv|enter|drive|walk|campus|building|outside|street/.test(text)) { size = 'EST'; why = 'opens a new location'; }
      else if (firstInScene && i === 0) { size = 'WS'; why = 'first shot sets the space'; }
      else if (/brush|teeth|toothbrush|keys|phone|hands?|button|cup|pour|lipstick|watch|pen|notebook|alarm/.test(text)) { size = 'INSERT'; why = 'shows a detail or object'; }
      else if (/feel|smile|tear|look|react|think|eyes|face|emotion|notice|listen/.test(text)) { size = 'CU'; why = 'an emotional beat reads on the face'; }
      else if (/talk|conversation|ask|answer|says/.test(text)) { size = 'OTS'; why = 'conversation coverage'; }
      else if (/drive|driving|walk|run|follow/.test(text)) { size = 'MS'; why = 'follows movement'; }
      else if (/dress|wear|outfit|mirror/.test(text)) { size = 'MWS'; why = 'shows the full outfit'; }
      else { size = 'MS'; why = 'neutral coverage'; }
      s.shot_size = size; reasons.push({ shot: s.key, field: 'shot_size', value: size, why });
    }
    if (!s.movement) {
      const m = /drive|driving|walk|follow|run/.test(text) ? 'tracking' : s.shot_size === 'EST' || s.shot_size === 'EWS' ? 'pan' : /reveal|realize|notice/.test(text) ? 'dolly in' : 'static';
      s.movement = m; reasons.push({ shot: s.key, field: 'movement', value: m, why: m === 'static' ? 'calm, reliable for video models' : 'matches the action' });
    }
    if (!s.lens) s.lens = LENS[s.shot_size] || '50 mm';
    if (!s.angle) s.angle = s.shot_size === 'INSERT' ? 'high angle, looking down at the action' : s.shot_size === 'POV' ? 'character eye line' : 'eye level';
    if (!s.purpose) s.purpose = s.shot_size === 'EST' ? 'establish the new place' : s.shot_size === 'INSERT' ? 'show the detail that moves the routine forward' : `show ${s.subject || 'the action'}`;
    if (!s.continuity) s.continuity = i === 0 ? 'new_scene' : firstInScene ? (newLocation ? 'new_scene' : 'time_jump') : 'continuous';
    if (s.continuity === 'continuous' && s.transition === 'dissolve') s.transition = 'cut';
    prevScene = s.scene; prevLoc = locOf(s.scene);
  });
  return { plan, reasons };
}

// Duration director. Weights shots by importance and type (inserts and establishing shots are short, emotional
// beats longer), then fits each to the video model's documented durations. Locked shots keep their length.
export function allocateDurations(plan, total, durationSpec) {
  const warnings = [];
  const d = durationSpec || { min: 4, max: 15 };
  const fixed = d.fixed || null;
  const min = fixed || d.min || 4, max = fixed || d.max || 15;
  const typeW = { EST: 0.8, EWS: 0.8, WS: 0.9, INSERT: 0.6, ECU: 0.7, CU: 1.1, MCU: 1, MS: 1, MWS: 1, OTS: 1, POV: 0.9 };
  let shots = plan.shots.filter((s) => !s.skipped);
  if (min * shots.length > total) {
    // Too many shots for the target length: drop the least important ones and say so.
    const keep = Math.max(1, Math.floor(total / min));
    const ranked = [...shots].sort((a, b) => a.importance - b.importance || (typeW[a.shot_size] || 1) - (typeW[b.shot_size] || 1));
    const drop = new Set(ranked.slice(0, shots.length - keep).map((s) => s.key));
    for (const s of plan.shots) if (drop.has(s.key)) s.skipped = true;
    warnings.push(`${drop.size} lower-priority shot(s) were set aside: ${shots.length} shots × ${min}s minimum is longer than ${total}s. You can bring them back and raise the length.`);
    shots = plan.shots.filter((s) => !s.skipped);
  }
  const locked = shots.filter((s) => s.locked_seconds && s.seconds);
  let remaining = total - locked.reduce((n, s) => n + s.seconds, 0);
  const free = shots.filter((s) => !(s.locked_seconds && s.seconds));
  const w = free.map((s) => s.importance * (typeW[s.shot_size] || 1));
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  free.forEach((s, i) => { s.seconds = fitDuration(Math.round((remaining * w[i]) / sum), fixed ? { fixed } : { min, max, values: d.values }).seconds; });
  // Rebalance rounding error one second at a time toward the target, within limits.
  let diff = total - shots.reduce((n, s) => n + s.seconds, 0);
  for (let guard = 0; diff !== 0 && guard < 200 && !fixed && !d.values; guard++) {
    const order = [...free].sort((a, b) => (diff > 0 ? b.importance - a.importance : a.importance - b.importance));
    const s = order.find((x) => (diff > 0 ? x.seconds < max : x.seconds > min));
    if (!s) break;
    s.seconds += diff > 0 ? 1 : -1; diff += diff > 0 ? -1 : 1;
  }
  const actual = shots.reduce((n, s) => n + s.seconds, 0);
  if (actual !== total) warnings.push(`The plan runs ${actual}s instead of ${total}s because of this model's clip lengths (${fixed ? `always ${fixed}s` : `${min}–${max}s`}).`);
  let t = 0;
  const timeline = shots.map((s) => { const row = { shot: s.key, start: t, end: t + s.seconds, seconds: s.seconds, size: s.shot_size, scene: s.scene }; t += s.seconds; return row; });
  return { timeline, total: actual, target: total, warnings };
}

// References the production needs before video. Each lists what it depends on, so a change can be traced.
export function requiredRefs(plan, { firstFrames = false } = {}) {
  const refs = [];
  for (const c of plan.characters) {
    refs.push({ ref_key: `char:${c.key}:face`, kind: 'face', subject: c.key, label: `${c.name}: face`, depends_on: [] });
    refs.push({ ref_key: `char:${c.key}:body`, kind: 'full_body', subject: c.key, label: `${c.name}: full body`, depends_on: [`char:${c.key}:face`] });
    for (const w of c.wardrobe) refs.push({ ref_key: `outfit:${w.key}`, kind: 'outfit', subject: c.key, label: `${c.name}: outfit ${w.key.replace(`${c.key}_`, '').replace(/_/g, ' ')}`, depends_on: [`char:${c.key}:face`] });
  }
  for (const l of plan.locations) refs.push({ ref_key: `loc:${l.key}`, kind: 'location', subject: l.key, label: `Location: ${l.name}`, depends_on: [] });
  for (const p of plan.props.filter((x) => x.needs_reference)) refs.push({ ref_key: `prop:${p.key}`, kind: 'prop', subject: p.key, label: `Prop: ${p.name}`, depends_on: [] });
  if (firstFrames) {
    for (const sc of plan.scenes) {
      const shot = plan.shots.find((s) => s.scene === sc.key && !s.skipped);
      if (!shot) continue;
      const deps = [`loc:${sc.location}`, ...shot.characters.flatMap((ck) => [`char:${ck}:face`, ...(sc.wardrobe[ck] ? [`outfit:${sc.wardrobe[ck]}`] : [])])];
      refs.push({ ref_key: `frame:${shot.key}`, kind: 'first_frame', subject: shot.key, label: `First frame: ${sc.title}`, depends_on: deps.filter((k) => refs.some((r) => r.ref_key === k)) });
    }
  }
  return refs;
}

// Which references a shot uses: identity, then the scene's outfit, location and props, then its first frame.
export function shotRefKeys(plan, shot, refKeys) {
  const sc = plan.scenes.find((s) => s.key === shot.scene) || {};
  const keys = [];
  for (const ck of shot.characters) {
    keys.push(`char:${ck}:face`);
    if (sc.wardrobe?.[ck]) keys.push(`outfit:${sc.wardrobe[ck]}`); else keys.push(`char:${ck}:body`);
  }
  if (sc.location) keys.push(`loc:${sc.location}`);
  for (const p of shot.props) keys.push(`prop:${p}`);
  keys.push(`frame:${shot.key}`);
  return keys.filter((k) => refKeys.has(k));
}

// Dependency graph: characters → refs → scenes → shots. affected(key) lists everything downstream of a change.
export function dependencyGraph(plan, refs) {
  const keys = new Set(refs.map((r) => r.ref_key));
  const edges = [];
  for (const r of refs) for (const d of r.depends_on || []) edges.push([d, r.ref_key]);
  for (const s of plan.shots) for (const k of shotRefKeys(plan, s, keys)) edges.push([k, `shot:${s.key}`]);
  const affected = (start) => {
    const out = new Set(), stack = [start];
    while (stack.length) { const n = stack.pop(); for (const [a, b] of edges) if (a === n && !out.has(b)) { out.add(b); stack.push(b); } }
    return [...out];
  };
  return { nodes: [...keys, ...plan.shots.map((s) => `shot:${s.key}`)], edges, affected };
}

// The creative spec for one shot (consumed by the compiler), built from the plan and approved references.
export function shotSpec(plan, shot, refRows) {
  const sc = plan.scenes.find((s) => s.key === shot.scene) || {};
  const loc = plan.locations.find((l) => l.key === sc.location) || {};
  const subjects = shot.characters.map((ck) => {
    const c = plan.characters.find((x) => x.key === ck) || {};
    const outfit = c.wardrobe?.find((w) => w.key === sc.wardrobe?.[ck]);
    return { name: c.name, role: 'main', age: c.age, identity: { face: c.identity, body: c.body }, styling: { wardrobe: outfit?.description || '' }, action: shot.action };
  });
  const roleOf = { face: 'identity', full_body: 'full_body', outfit: 'outfit', location: 'location', prop: 'prop', first_frame: 'first_frame' };
  return {
    kind: 'video', intent: shot.purpose, subjects,
    environment: { location: [loc.name, loc.description].filter(Boolean).join(': '), time_of_day: sc.time_of_day || loc.time_of_day, set_dressing: '', props: shot.props.map((p) => plan.props.find((x) => x.key === p)?.name).filter(Boolean) },
    camera: { shot_size: sizeLabel(shot.shot_size), angle: shot.angle, lens: shot.lens, composition: shot.composition, movement: shot.movement },
    lighting: { setup: shot.lighting || loc.light },
    color: {}, style: { medium: 'cinematic film footage', realism: ['natural skin texture', 'natural hands', 'realistic motion'] },
    negatives: ['face morphing', 'flicker', 'extra fingers', 'warped text'],
    references: refRows.map((r) => ({ role: roleOf[r.kind] || 'style', url: r.url, note: r.label })),
    aspect: '',
    video: { duration: shot.seconds, start_state: shot.start_state, end_state: shot.end_state, beats: [{ t: `0-${shot.seconds}s`, action: shot.action }], camera_motion: shot.movement, continuity: shot.continuity === 'continuous' ? 'continues directly from the previous shot: same outfit, light and positions' : '' },
    assumptions: [],
  };
}

// Prompt for one reference image (character sheet, outfit, location, prop, first frame), in plain language.
export function refSpec(plan, ref, approved = []) {
  const urlOf = (k) => approved.find((r) => r.ref_key === k)?.url;
  const realism = ['natural skin texture with visible pores', 'natural hands'];
  if (ref.kind === 'face' || ref.kind === 'full_body') {
    const c = plan.characters.find((x) => x.key === ref.subject) || {};
    const face = ref.kind === 'full_body' && urlOf(`char:${c.key}:face`);
    return {
      kind: 'image', intent: `${ref.kind === 'face' ? 'Character face reference' : 'Full-body character reference'} for ${c.name}`,
      subjects: [{ name: c.name, age: c.age, identity: { face: c.identity, body: c.body }, styling: { wardrobe: ref.kind === 'full_body' ? (c.wardrobe?.[0]?.description || 'simple neutral clothing') : '' }, pose: ref.kind === 'face' ? 'facing camera, neutral relaxed expression' : 'standing, full body visible head to shoes' }],
      environment: { location: 'plain light grey studio backdrop' },
      camera: { shot_size: ref.kind === 'face' ? 'head and shoulders portrait' : 'full-body shot', angle: 'eye level', lens: ref.kind === 'face' ? '85 mm' : '50 mm' },
      lighting: { setup: 'soft even studio light' }, style: { medium: 'photograph', realism }, negatives: ['extra fingers', 'plastic skin', 'text'],
      references: face ? [{ role: 'identity', url: face }] : [], aspect: ref.kind === 'face' ? '3:4' : '9:16',
    };
  }
  if (ref.kind === 'outfit') {
    const c = plan.characters.find((x) => x.key === ref.subject) || {};
    const w = c.wardrobe?.find((x) => `outfit:${x.key}` === ref.ref_key) || {};
    const face = urlOf(`char:${c.key}:face`);
    return { kind: 'image', intent: `Outfit reference for ${c.name}`, subjects: [{ name: c.name, age: c.age, identity: { face: c.identity }, styling: { wardrobe: w.description }, pose: 'standing, full outfit visible' }],
      environment: { location: 'plain studio backdrop' }, camera: { shot_size: 'full-body shot', lens: '50 mm' }, lighting: { setup: 'soft even light' }, style: { medium: 'photograph', realism },
      negatives: ['extra fingers', 'text'], references: face ? [{ role: 'identity', url: face }] : [], aspect: '9:16' };
  }
  if (ref.kind === 'location') {
    const l = plan.locations.find((x) => x.key === ref.subject) || {};
    return { kind: 'image', intent: `Location reference: ${l.name}`, subjects: [], environment: { location: `${l.name}: ${l.description}`, time_of_day: l.time_of_day },
      camera: { shot_size: 'wide shot showing the layout', lens: '24 mm', angle: 'eye level' }, lighting: { setup: l.light }, style: { medium: 'photograph', realism: ['real materials with wear'] }, negatives: ['people', 'text', 'warped geometry'], references: [], aspect: '16:9' };
  }
  if (ref.kind === 'prop') {
    const p = plan.props.find((x) => x.key === ref.subject) || {};
    return { kind: 'image', intent: `Prop reference: ${p.name}`, subjects: [], environment: { location: 'neutral surface', props: [p.name] }, camera: { shot_size: 'product shot', lens: '50 mm' },
      lighting: { setup: 'soft even light' }, style: { medium: 'photograph', realism: ['real materials'] }, negatives: ['text', 'people'], references: [], aspect: '1:1', assumptions: [p.description] };
  }
  // First frame: composed from the approved face/outfit/location references.
  const shot = plan.shots.find((s) => s.key === ref.subject) || {};
  const spec = shotSpec(plan, shot, approved.filter((r) => (ref.depends_on || []).includes(r.ref_key)));
  return { ...spec, kind: 'image', intent: `First frame for shot ${shot.key}: ${shot.start_state || shot.action}`, video: undefined, aspect: '16:9' };
}
