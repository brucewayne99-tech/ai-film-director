// Expertise modules. These are structured checklists inside one Director call (no extra paid calls): each module
// adds its instructions to the Director's system prompt when its domain is relevant, and lints the resulting spec
// with deterministic checks so gaps are shown to the owner before anything is generated.

export const EXPERTS = {
  character_designer: {
    label: 'Character Designer', domains: ['character'],
    instruction: 'Define a specific, non-generic adult face using neutral geometry (face shape, eyes, brows, nose, lips, skin depth and undertone, hair texture, one or two distinctive marks). Take features only from the owner or approved references, never from nationality.',
    lint: (s, ctx) => (s.subjects || []).flatMap((p, i) => {
      const id = p.identity || {};
      const filled = ['face', 'eyes', 'skin', 'hair'].filter((k) => id[k]).length;
      return !ctx.identityRef && filled < 2 ? [`Subject ${i + 1}: identity is thin (only ${filled} of face/eyes/skin/hair described) and no identity reference is attached.`] : [];
    }),
  },
  beauty_stylist: {
    label: 'Beauty & Styling Specialist', domains: ['character', 'fashion'],
    instruction: 'Translate beauty words into concrete makeup and hair details (base finish, eyes, brows, lips, hairstyle) suitable for the scene and time of day.',
    lint: (s) => (s.subjects || []).filter((p) => p.role === 'main' && !p.styling?.makeup && !p.identity?.hair).map(() => 'Main subject: no hair or makeup direction.'),
  },
  cultural_researcher: {
    label: 'Cultural Visual Researcher', domains: ['culture'],
    instruction: 'Use culture for clothing, architecture, interiors, objects, signage and customs, with diversity inside the region. Avoid stereotypes and costume clichés; prefer small correct everyday details.',
    lint: (s) => (s.environment?.region && !s.environment?.set_dressing && !s.environment?.props?.length ? ['Region named but no local set dressing or props: add specific, correct everyday details.'] : []),
  },
  fashion_director: {
    label: 'Fashion Director', domains: ['fashion'],
    instruction: 'Describe each garment with color, fabric and cut, plus accessories and shoes; keep wardrobe identical within a scene.',
    lint: (s) => (s.subjects || []).filter((p) => p.role === 'main' && !p.styling?.wardrobe).map(() => 'Main subject: wardrobe not described.'),
  },
  cinematographer: {
    label: 'Cinematographer', domains: ['photography'],
    instruction: 'Choose shot size, angle, lens (mm) and aperture that serve the purpose of the image; name the capture medium (photograph, smartphone, film still).',
    lint: (s) => [!s.camera?.shot_size && 'No shot size chosen.', !s.camera?.lens && 'No lens or camera chosen.'].filter(Boolean),
  },
  lighting_director: {
    label: 'Lighting Director', domains: ['lighting'],
    instruction: 'Motivate the light by a real source (window, sun, lamp, screen), state direction, softness and color temperature, and keep it consistent within a scene.',
    lint: (s) => (!s.lighting?.setup && !s.lighting?.direction && !s.lighting?.quality ? ['Lighting not specified.'] : []),
  },
  production_designer: {
    label: 'Production Designer', domains: ['locations'],
    instruction: 'Dress the set with evidence of life, layered depth and props that fit the character\'s routine; fix the room layout for continuity.',
    lint: (s) => (s.environment?.location && !s.environment?.set_dressing && !(s.environment?.props || []).length ? ['Location has no set dressing or props.'] : []),
  },
  prompt_engineer: {
    label: 'Prompt Engineer', domains: ['prompting'],
    instruction: 'Keep the spec concrete and measurable; state each reference image\'s role; put things to avoid in negatives.',
    lint: (s) => [!(s.negatives || []).length && 'No negatives listed.', (s.references || []).some((r) => !r.role) && 'A reference has no role.'].filter(Boolean),
  },
  motion_director: {
    label: 'Video Motion Director', domains: ['motion'],
    instruction: 'One main action and at most one camera move per clip, described in time order with start and end states.',
    lint: (s) => (s.kind !== 'video' ? [] : [
      !(s.video?.beats || []).length && 'No action beats for the clip.',
      (s.video?.beats || []).length > 3 && 'More than three beats in one clip: consider splitting it.',
      /\band\b.*\band\b/i.test(s.video?.camera_motion || '') && 'Several camera moves in one clip: video models often fail at that.',
    ].filter(Boolean)),
  },
  continuity_supervisor: {
    label: 'Continuity Supervisor', domains: ['continuity'],
    instruction: 'Repeat identity, wardrobe, props, location layout, light direction and screen direction from approved references; state what must match the neighboring clips.',
    lint: (s, ctx) => (s.kind === 'video' && ctx.sequence && !s.video?.continuity ? ['Part of a sequence but no continuity note.'] : []),
  },
  quality_analyst: {
    label: 'Visual Quality Analyst', domains: ['realism'],
    instruction: 'Ask for natural skin texture, correct hands and eyes, real materials, and avoid CGI words; list likely artifacts as negatives.',
    lint: (s) => ((s.subjects || []).length && !(s.style?.realism || []).length ? ['People in frame but no realism notes (skin, hands, eyes).'] : []),
  },
};

export function selectExperts(domains = [], kind = 'image') {
  const want = new Set(domains.map((d) => d.domain || d));
  const out = Object.entries(EXPERTS).filter(([, e]) => e.domains.some((d) => want.has(d))).map(([key, e]) => ({ key, label: e.label }));
  if (kind === 'video' && !out.some((e) => e.key === 'motion_director')) out.push({ key: 'motion_director', label: EXPERTS.motion_director.label });
  if (!out.some((e) => e.key === 'prompt_engineer')) out.push({ key: 'prompt_engineer', label: EXPERTS.prompt_engineer.label });
  return out;
}

export const expertsPrompt = (list) => list.map((e) => `- ${EXPERTS[e.key].label}: ${EXPERTS[e.key].instruction}`).join('\n');

export function lintSpec(spec, experts, ctx = {}) {
  const identityRef = (spec.references || []).some((r) => ['identity', 'face'].includes(r.role));
  const c = { identityRef, ...ctx };
  return experts.flatMap((e) => (EXPERTS[e.key].lint(spec, c) || []).map((msg) => ({ expert: EXPERTS[e.key].label, message: msg })));
}
