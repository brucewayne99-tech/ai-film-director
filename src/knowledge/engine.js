// THE prompt engine. Every prompt the Studio writes for a generation model comes from here, whichever screen asks
// (Picture maker, Movie maker, Story to Film references and shots, the Director chat, the benchmark):
//
//   owner's words → Director writes a structured spec (compose) → photography + looks → finishPrompt:
//     images: Visual Director (must-have contract, scoped corrections, identity anchor, pre-send validation)
//     video:  model compiler (playbook for that video model)
//
// No screen may ask a Director for a free-written prompt or call the compiler on its own: a fix made here then
// reaches every tool at once. test/prompt-engine.test.js fails if any file goes around this module.
// Manual Mode is the one exception by design: the owner's prompt is sent unchanged and nothing here runs.
import { getModel } from '../catalog/models.js';
import { bad } from '../lib/http.js';
import { compileSpec } from './compiler.js';
import { compose, visualFor, revise, recompile } from './compose.js';

export { compose, revise, recompile };

// Turn a finished spec into the prompt for one model. Images with the owner's words go through the Visual Director;
// everything else through the model compiler. Free: no model call.
export async function finishPrompt(db, { kind, request = '', spec, model, projectId = null, compileOpts = {} }) {
  const m = typeof model === 'string' ? getModel(model) : model;
  if (!m) throw bad('Choose a model');
  const k = kind || spec?.kind || 'image';
  if (k === 'image' && String(request || '').trim()) {
    const v = await visualFor(db, { request, spec, model: m, projectId, compileOpts });
    return { spec: v.spec, compiled: v.compiled, visual: v.visual };
  }
  return { spec, compiled: compileSpec(spec, m, compileOpts), visual: null };
}

// Words in, finished prompt out, through the full pipeline (one Director call). Used by the old "write prompt"
// button and by the Director chat when it wants an image. The Director decides what the owner left open.
export async function promptFromWords(env, db, body) {
  const request = String(body.request || body.draft || '').trim();
  if (!request) throw bad('Describe what you want first');
  return compose(env, db, { ...body, request, mode: body.mode || 'director' }, { force: Boolean(body.force) });
}

// The text a reference spec stands for, so the Visual Director knows its must-haves (age, origin, looks, wardrobe).
export function specWords(spec) {
  const s = spec?.subjects?.[0] || {};
  return [spec?.intent, s.age, s.identity?.face, s.identity?.body, s.identity?.skin, s.identity?.hair, s.styling?.wardrobe]
    .filter((x) => typeof x === 'string' && x.trim()).join('. ');
}

// "Write prompt with the Director" (older screens and API callers). Same pipeline as Compose; Manual Mode refuses it.
export async function assist(env, db, body) {
  const r = await promptFromWords(env, db, { ...body, force: false });
  return { prompt: r.compiled.prompt, negative: r.compiled.negative || '', notes: r.explanation, settings: r.compiled.settings || {}, director: r.director,
    spec_id: r.id, spec: r.spec, compiled: r.compiled, visual: r.visual };
}
