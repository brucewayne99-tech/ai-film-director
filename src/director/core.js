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
- {"type":"continuity_note","shotId":"SH1","issue":"","fix":""}`;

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

const ACTION_TYPES = ['set_concept', 'set_bible', 'set_script', 'upsert_character', 'upsert_location', 'set_shots', 'update_shot', 'generate', 'continuity_note'];
export const BILLABLE = new Set(['generate']);

const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n)}…` : s);

export function buildContext({ project, characters, locations, shots, continuity, assets, models, history, spicyText = DEFAULT_SPICY }) {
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
  };
  const modelList = models.map((x) => `- ${x.id} | ${x.kind} | tasks: ${x.tasks.join(', ')} | ${JSON.stringify(x.controls)} | playbook: ${x.playbook}`).join('\n');
  const spicy = project.spicy ? `SPICY MODE (owner's instructions):\n${spicyText}` : 'Spicy Mode is OFF.';
  return [
    `PROJECT DATA (JSON):\n${clip(JSON.stringify(ctx), 60_000)}`,
    `Available generation models (status ready or beta):\n${modelList}`,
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
export function validateResponse(obj, { isUsableModel }) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Response must be a JSON object');
  if (typeof obj.reply !== 'string') throw new Error('"reply" must be a string');
  if (!Array.isArray(obj.actions)) throw new Error('"actions" must be an array');
  const accepted = [], rejected = [];
  for (const a of obj.actions.slice(0, 60)) {
    const why = checkAction(a, isUsableModel);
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
    default: return null;
  }
}
