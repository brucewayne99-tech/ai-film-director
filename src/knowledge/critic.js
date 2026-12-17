// Visual Critic. Two layers:
// 1. Deterministic checks the Studio can prove from file metadata (type, aspect, duration, references sent).
// 2. A checklist of every visual requirement in the spec. Without a vision review these stay "uncertain": the
//    Studio does not claim to have seen the image. The owner can ask the Director to look (one Director call,
//    owner-triggered) and its answers are labelled as the Director's opinion.
// The critic never starts a regeneration: it recommends, and the owner decides within the approved policy.
// It never judges nationality, ethnicity or identity from appearance; identity checks compare against the
// approved reference only.
import { compileSpec } from './compiler.js';

const ratio = (a) => { const m = String(a || '').match(/^(\d+)\s*[:x*]\s*(\d+)$/); return m ? Number(m[1]) / Number(m[2]) : null; };

export function requirementList(spec) {
  const req = [];
  const add = (area, text) => { if (text) req.push({ area, text }); };
  for (const [i, s] of (spec.subjects || []).entries()) {
    const who = s.name || `Subject ${i + 1}`;
    add('identity', (spec.references || []).some((r) => ['identity', 'face'].includes(r.role)) ? `${who}: matches the approved identity reference` : '');
    add('identity', s.identity?.hair && `${who} hair: ${s.identity.hair}`);
    add('wardrobe', s.styling?.wardrobe && `${who} wardrobe: ${s.styling.wardrobe}`);
    add('styling', s.styling?.accessories && `${who} accessories: ${s.styling.accessories}`);
    add('performance', s.expression && `${who} expression: ${s.expression}`);
    add('performance', s.action && `${who} action: ${s.action}`);
    add('age', `${who} reads as an adult (21+)`);
  }
  add('location', spec.environment?.location && `Location: ${spec.environment.location}`);
  for (const p of spec.environment?.props || []) add('props', `Prop present: ${p}`);
  add('camera', spec.camera?.shot_size && `Framing: ${spec.camera.shot_size}${spec.camera.angle ? `, ${spec.camera.angle}` : ''}`);
  add('lighting', (spec.lighting?.setup || spec.lighting?.direction) && `Lighting: ${[spec.lighting.setup, spec.lighting.direction, spec.lighting.color_temperature].filter(Boolean).join(', ')}`);
  add('realism', 'Hands and fingers look natural');
  add('realism', 'Eyes, teeth and skin texture look natural (no plastic skin)');
  add('artifacts', 'No warped text, melted objects or duplicated people');
  if (spec.kind === 'video') {
    add('motion', 'Motion is natural (no sliding feet, morphing or flicker)');
    add('continuity', spec.video?.continuity && `Continuity: ${spec.video.continuity}`);
    add('continuity', spec.video?.end_state && `Ends on: ${spec.video.end_state}`);
  }
  return req;
}

// result: { content_type, width, height, duration, bytes, references_sent }
export function critique(spec, modelId, result = {}, vision = null) {
  const passed = [], failed = [], uncertain = [], artifacts = [], corrections = [];
  let compiled = null;
  try { compiled = compileSpec(spec, modelId); } catch { /* unknown model: skip model checks */ }
  const isVideo = spec.kind === 'video';
  if (result.content_type) {
    const ok = isVideo ? /^video\//.test(result.content_type) : /^image\//.test(result.content_type);
    (ok ? passed : failed).push({ area: 'file', text: `File type ${result.content_type}`, verified: true });
  }
  if (!result.bytes && result.bytes !== undefined) failed.push({ area: 'file', text: 'The stored file is empty', verified: true });
  const want = ratio(compiled?.settings.aspect || spec.aspect);
  if (want && result.width && result.height) {
    const got = result.width / result.height;
    (Math.abs(got - want) / want < 0.04 ? passed : failed).push({ area: 'format', text: `Aspect ${result.width}×${result.height} vs requested ${compiled?.settings.aspect || spec.aspect}`, verified: true });
  }
  if (isVideo && result.duration && compiled?.settings.duration) {
    const ok = Math.abs(result.duration - compiled.settings.duration) <= 1;
    (ok ? passed : failed).push({ area: 'format', text: `Duration ${result.duration.toFixed(1)}s vs ${compiled.settings.duration}s`, verified: true });
  }
  if (compiled && result.references_sent !== undefined && compiled.references.length && result.references_sent < compiled.references.length) {
    failed.push({ area: 'references', text: `Only ${result.references_sent} of ${compiled.references.length} references were sent`, verified: true });
  }
  const reqs = requirementList(spec);
  const seen = new Map((vision?.checks || []).map((c) => [String(c.requirement || '').toLowerCase(), c]));
  for (const r of reqs) {
    const v = seen.get(r.text.toLowerCase());
    if (!v) { uncertain.push({ ...r, verified: false, note: 'Not checked visually yet' }); continue; }
    const item = { ...r, verified: false, by: 'director-vision', note: String(v.note || '').slice(0, 300) };
    if (v.status === 'pass') passed.push(item);
    else if (v.status === 'fail') { failed.push(item); if (v.fix) corrections.push({ area: r.area, text: String(v.fix).slice(0, 300) }); }
    else uncertain.push(item);
  }
  for (const a of vision?.artifacts || []) artifacts.push({ text: String(a).slice(0, 200), by: 'director-vision' });
  const verifiedFail = failed.some((f) => f.verified);
  const recommendation = verifiedFail ? 'regenerate' : failed.length || artifacts.length ? 'revise' : uncertain.length ? 'review' : 'accept';
  return {
    passed, failed, uncertain, artifacts, corrections, recommendation,
    regenerate: { recommended: recommendation === 'regenerate', automatic: false, note: 'The Studio never regenerates on its own: you decide, within your approved budget and retry policy.' },
    vision_reviewed: Boolean(vision),
  };
}

// Prompt for an owner-triggered vision review. The Director answers per requirement; it must not guess identity,
// nationality or ethnicity.
export function visionPrompt(spec) {
  const reqs = requirementList(spec).map((r) => r.text);
  return `Look at the attached ${spec.kind === 'video' ? 'frame from a generated video' : 'generated image'} and check it against each requirement.
Do not guess anyone's nationality, ethnicity or identity from appearance. For identity, only compare with the attached reference if one is given.
Requirements:
${reqs.map((r) => `- ${r}`).join('\n')}
Reply with one JSON object: {"checks": [{"requirement": "<exact requirement text>", "status": "pass|fail|uncertain", "note": "", "fix": "how to change the prompt if it failed"}], "artifacts": ["visible AI artifacts"]}`;
}
