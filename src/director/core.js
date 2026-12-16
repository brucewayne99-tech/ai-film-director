// Shared Director brain: one system prompt, one context format and one action contract for every model.

export const CONTRACT = `## Output format
Respond with one JSON object:
{"reply": "short message to the owner", "questions": ["..."], "actions": [ ... ]}

Action types (use only what is needed):
- {"type":"set_concept","title":"","logline":"","treatment":"","genre":"","audience":"","tone":""}
- {"type":"set_bible","bible":{"genre":"","tone":"","emotionalArc":"","visualLanguage":"","palette":"","lighting":"","camera":"","lenses":"","productionDesign":"","environment":"","wardrobe":"","props":"","sound":"","editingRhythm":"","continuityRules":""}}
- {"type":"set_script","scenes":[{"id":"S1","heading":"","summary":"","dialogue":[{"character":"","line":""}]}],"voiceover":""}
- {"type":"upsert_character","name":"","description":"","hair":"","skin":"","body":"","wardrobe":"","accessories":"","distinguishing":"","voice":""}
- {"type":"upsert_location","name":"","description":"","timeOfDay":"","weather":"","lighting":""}
- {"type":"set_shots","shots":[{"id":"SH1","scene":"S1","purpose":"","seconds":5,"subject":"","action":"","characters":[""],"location":"","framing":"","angle":"","lens":"","movement":"","composition":"","lighting":"","wardrobe":"","props":"","sound":"","dialogue":"","needsKeyframe":true,"keyframeModel":"","videoModel":"","imagePrompt":"","videoPrompt":"","references":[""],"continuity":""}]}
- {"type":"update_shot","shotId":"SH1","changes":{"field":"new value"}}
- {"type":"generate","shotId":"SH1","stage":"keyframe|video","modelId":"","prompt":"","params":{"aspect":"","size":"","resolution":"","duration":5,"audio":true,"negative":""},"useCharacterRefs":["name"],"useKeyframe":true,"usePreviousLastFrame":false}
- {"type":"continuity_note","shotId":"SH1","issue":"","fix":""}
- {"type":"plan_episode","title":"","clipSeconds":5,"modelId":"","params":{"aspect":"","resolution":""},"scenes":[{"title":"","location":"","timeOfDay":"","summary":""}],"clips":[{"scene":1,"title":"","continuity":"continuous|new_scene|new_location|new_time","characters":["name"],"prompt":"","modelId":"","seconds":5,"notes":""}]}
- {"type":"update_clip","episode":1,"clip":1,"changes":{"prompt":"","modelId":"","continuity":"","characters":["name"],"seconds":5,"notes":""}}
- {"type":"generate_clip","episode":1,"clip":1}
- {"type":"review","target":"clip|shot","episode":1,"clip":1,"shotId":"","verdict":"approve|regenerate|fix_prompt","issues":[""],"suggestion":""}

Rules for clips: one clip = one independently generated piece (usually 4 to 10 seconds). "continuous" means the same action
and place continue, so the previous clip's last frame is reused as the first frame when the model supports it. Use
"new_scene", "new_location" or "new_time" whenever the place or time changes; never force a previous frame into a
different scene. Only use modelId values from the model list, and only the controls listed for that model.`;

// Production stages. Each stage gives the Director a focused job and limits which actions it may propose,
// so planning, prompt writing, execution and review stay separate.
export const STAGES = {
  auto: { label: 'Free conversation', actions: null, focus: 'Do whatever the owner asks, one production step at a time.' },
  develop: { label: 'Develop the idea', actions: ['set_concept', 'set_bible', 'upsert_character', 'upsert_location', 'continuity_note'],
    focus: 'Develop the concept, logline, treatment and the director\'s bible (look, light, camera, sound, rhythm). Ask the owner about anything essential that is unclear. Do not plan shots or generate anything.' },
  screenplay: { label: 'Screenplay', actions: ['set_script', 'upsert_character', 'upsert_location'],
    focus: 'Write or revise the screenplay: scenes with headings, action and dialogue. Keep every line of dialogue the owner wrote, word for word.' },
  breakdown: { label: 'Episodes, scenes and clips', actions: ['plan_episode', 'update_clip', 'set_shots', 'update_shot', 'upsert_location', 'continuity_note'],
    focus: 'Break the screenplay into episodes, scenes and clips. Mark each clip\'s continuity correctly. Choose a video model per clip from the list, respecting its documented durations, aspect ratios and frame support. Keep the total cost in mind.' },
  cast: { label: 'Characters and looks', actions: ['upsert_character', 'upsert_location', 'continuity_note'],
    focus: 'Define each character\'s fixed identity (face, hair, body, skin), wardrobe per scene, and each location\'s look. Identity-locked characters may only change wardrobe, accessories and voice.' },
  prompts: { label: 'Model prompts', actions: ['update_clip', 'update_shot'],
    focus: 'Write the final generation prompt for each clip or shot, following the selected model\'s playbook. Repeat the fixed identity and wardrobe details in every prompt. Say what each reference image controls. Do not generate.' },
  produce: { label: 'Generate', actions: ['generate_clip', 'generate'],
    focus: 'Propose the generations needed next, one clip or shot per action, cheapest useful order first. Every generation waits for the owner\'s approval.' },
  review: { label: 'Review results', actions: ['review', 'continuity_note', 'update_clip'],
    focus: 'Review the generated clips and shots against the screenplay, the bible, character identity, wardrobe and continuity between neighbouring clips. For each problem say what is wrong and whether to approve, fix the prompt, or regenerate. If you cannot see images, say that your review is based on prompts, settings and metadata only.' },
};

import { DEFAULT_SECTIONS, LOCKED_CORE, DEFAULT_SPICY, systemPrompt } from './config.js';
export const SYSTEM = systemPrompt({ sections: DEFAULT_SECTIONS, locked: LOCKED_CORE }, CONTRACT);

export const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    questions: { type: 'array', items: { type: 'string' } },
    actions: { type: 'array', items: { type: 'object' } },
  },
  required: ['reply', 'actions'],
};

const ACTION_TYPES = ['set_concept', 'set_bible', 'set_script', 'upsert_character', 'upsert_location', 'set_shots', 'update_shot', 'generate', 'continuity_note', 'plan_episode', 'update_clip', 'generate_clip', 'review'];
export const BILLABLE = new Set(['generate', 'generate_clip']);

const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

export function buildContext({ project, characters, locations, shots, continuity, assets, models, history, spicyText = DEFAULT_SPICY, episodes = [], spend = null, stage = 'auto' }) {
  const ctx = {
    project: {
      title: project.title, description: project.description, genre: project.genre, aspect: project.aspect,
      language: project.language || 'English', spicyMode: Boolean(project.spicy), automation: project.automation,
      concept: project.concept, bible: project.bible, script: project.script,
    },
    characters: characters.map((c) => ({ name: c.name, description: c.description, ...c.traits, identityLocked: Boolean(c.locked), references: c.refs.map((r) => r.role) })),
    locations: locations.map((l) => ({ name: l.name, ...l.data })),
    shots: shots.map((s) => ({ ...s.data, id: s.data.id || s.id, status: s.status, hasKeyframe: Boolean(s.keyframe_asset), hasVideo: Boolean(s.video_asset) })),
    openContinuityNotes: continuity.filter((n) => n.status === 'open').map((n) => ({ shotId: n.shot_id, issue: n.issue, fix: n.fix })),
    recentAssets: assets.slice(0, 20).map((a) => ({ shotId: a.shot_id, kind: a.kind, model: a.model_id, approved: Boolean(a.approved) })),
    episodes: episodes.map((e) => ({
      number: e.number, title: e.title, clipSeconds: e.clip_seconds,
      scenes: (e.scenes || []).map((s, i) => ({ number: i + 1, title: s.title, location: s.location, timeOfDay: s.time_of_day, summary: s.summary })),
      clips: (e.clips || []).map((c, i) => ({ clip: i + 1, title: c.title, scene: c.scene_number || null, continuity: c.continuity, characters: c.character_names || [],
        model: c.model_id, seconds: c.settings?.duration, prompt: clip(c.prompt, 1200), takes: c.takes, approved: c.approved, locked: c.locked,
        lastJob: c.last_job ? { status: c.last_job.status, error: clip(c.last_job.error, 200), cost: c.last_job.cost_usd } : null })),
    })),
    spending: spend,
  };
  const modelList = models.map((x) => `- ${x.id} | ${x.kind} | ${x.verification || x.status} | tasks: ${x.tasks.join(', ')} | ${JSON.stringify(x.controls)}${x.price ? ` | price: ${x.price}` : ''} | playbook: ${x.playbook}`).join('\n');
  const st = STAGES[stage] || STAGES.auto;
  const spicy = project.spicy ? `SPICY MODE (owner's instructions):\n${spicyText}` : 'Spicy Mode is OFF.';
  return [
    `CURRENT STAGE: ${st.label}. ${st.focus}${st.actions ? ` Allowed actions in this stage: ${st.actions.join(', ')}.` : ''}`,
    `PROJECT DATA (JSON):\n${clip(JSON.stringify(ctx), 60_000)}`,
    `Available generation models ("verified" = a result was stored in this Studio; "documented" = request format from iCreat docs, not yet run here; "experimental" = partly documented):\n${modelList}`,
    spicy,
    history.length ? `Recent conversation:\n${history.map((h) => `${h.role}: ${clip(h.content, 1500)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

// Extracts the first top-level JSON object from free text.
export function extractJson(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  if (start < 0) throw new Error('No JSON object in the response');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return JSON.parse(s.slice(start, i + 1));
  }
  throw new Error('The JSON object in the response is incomplete');
}

// Validates the Director output. Invalid actions are dropped with a reason instead of failing the whole reply.
export function validateResponse(obj, { isUsableModel, allowed = null }) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Response must be a JSON object');
  if (typeof obj.reply !== 'string') throw new Error('"reply" must be a string');
  if (!Array.isArray(obj.actions)) throw new Error('"actions" must be an array');
  const accepted = [], rejected = [];
  for (const a of obj.actions.slice(0, 60)) {
    const why = allowed && a && !allowed.includes(a.type) ? `"${a.type}" is not part of this stage` : checkAction(a, isUsableModel);
    if (why) rejected.push({ action: a, reason: why }); else accepted.push(a);
  }
  const questions = Array.isArray(obj.questions) ? obj.questions.filter((q) => typeof q === 'string').slice(0, 5) : [];
  return { reply: obj.reply.slice(0, 8000), questions, actions: accepted, rejected };
}

function checkAction(a, isUsableModel) {
  if (!a || typeof a !== 'object') return 'not an object';
  if (!ACTION_TYPES.includes(a.type)) return `unknown action type "${a.type}"`;
  switch (a.type) {
    case 'set_bible': return a.bible && typeof a.bible === 'object' ? null : 'missing bible';
    case 'set_script': return Array.isArray(a.scenes) ? null : 'missing scenes';
    case 'upsert_character':
    case 'upsert_location': return typeof a.name === 'string' && a.name.trim() ? null : 'missing name';
    case 'set_shots': return Array.isArray(a.shots) && a.shots.length && a.shots.length <= 200 ? null : 'shots must be a non-empty list';
    case 'update_shot': return a.shotId && a.changes && typeof a.changes === 'object' ? null : 'missing shotId or changes';
    case 'continuity_note': return typeof a.issue === 'string' ? null : 'missing issue';
    case 'generate': {
      if (!a.shotId) return 'missing shotId';
      if (!['keyframe', 'video'].includes(a.stage)) return 'stage must be keyframe or video';
      if (typeof a.prompt !== 'string' || !a.prompt.trim()) return 'missing prompt';
      const why = isUsableModel(a.modelId, a.stage === 'keyframe' ? 'image' : 'video');
      return why || null;
    }
    case 'plan_episode': {
      if (!Array.isArray(a.clips) || !a.clips.length || a.clips.length > 120) return 'clips must be a list of 1 to 120 clips';
      for (const [i, c] of a.clips.entries()) {
        if (!c || typeof c.prompt !== 'string') return `clip ${i + 1} has no prompt`;
        if (c.continuity && !['continuous', 'new_scene', 'new_location', 'new_time'].includes(c.continuity)) return `clip ${i + 1} has an unknown continuity "${c.continuity}"`;
        const mid = c.modelId || a.modelId;
        if (mid) { const why = isUsableModel(mid, 'video'); if (why) return `clip ${i + 1}: ${why}`; }
      }
      return null;
    }
    case 'update_clip': {
      if (!(Number(a.episode) >= 1) || !(Number(a.clip) >= 1)) return 'episode and clip numbers are required';
      if (!a.changes || typeof a.changes !== 'object') return 'missing changes';
      if (a.changes.modelId) return isUsableModel(a.changes.modelId, 'video');
      return null;
    }
    case 'generate_clip': return Number(a.episode) >= 1 && Number(a.clip) >= 1 ? null : 'episode and clip numbers are required';
    case 'review': return ['approve', 'regenerate', 'fix_prompt'].includes(a.verdict) ? null : 'verdict must be approve, regenerate or fix_prompt';
    default: return null;
  }
}
