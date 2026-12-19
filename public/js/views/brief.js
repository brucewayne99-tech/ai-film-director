// Interactive creative direction for the Picture/Movie maker (AI Director mode only).
// Flow: choose a mode → (Guided) answer a few scene-specific questions → creative summary that shows who decided
// what → approve, edit, request a change, improve wording or generate. Asking questions is free (no model call);
// composing calls the Director once; generating still goes through the normal paid-generation confirmation.
import { h, api, guard, toast, field, segmented } from '../core.js';

const MODE_KEY = 'afd.composeMode';
const MODES = [['guided', 'Ask first'], ['complete', 'Full brief'], ['director', 'You decide']];
const MODE_HELP = {
  guided: 'The Director asks a few questions that change the picture, then writes the prompt.',
  complete: 'No questions: your description is complete, the prompt is written right away.',
  director: 'The Director makes the open choices and briefly explains the important ones.',
};
const BY = { you: ['You', 'ok'], director: ['Director', 'gold'], default: ['Default', ''] };

export function briefPanel({ pid, kind, request, getDraft = () => '', getDirector, getModel, getRefs, getSeconds, getAspect, onResult, renderResult }) {
  let mode = localStorage.getItem(MODE_KEY) || 'guided';
  const help = h('div', { class: 'tiny muted', style: { margin: '4px 0 8px' } }, MODE_HELP[mode]);
  const modeSeg = segmented(MODES, mode, (v) => { mode = v; localStorage.setItem(MODE_KEY, v); help.textContent = MODE_HELP[v]; });
  const out = h('div');
  let answers = {};
  let remember = {};

  // Owner override for the no-repeat rule: keep the same natural features as the last person (styling may change).
  const similarBox = h('input', { type: 'checkbox' });
  const similar = kind === 'image' ? h('label', { class: 'tiny', style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '6px' } }, similarBox, 'Keep the same face as the last person (similar-looking people)') : null;
  const payload = () => ({ project_id: pid, kind, request: request.value, mode, allow_similar: similarBox.checked });
  const compose = async () => {
    const r = await api('POST', '/api/intelligence/compose', {
      ...payload(), director_model: getDirector(), model_id: getModel(), answers: withRemember(),
      references: getRefs(), seconds: getSeconds(), aspect: getAspect(),
    });
    onResult(r);
    out.replaceChildren(summaryView(r), renderResult(r, { refine }));
  };
  const withRemember = () => Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, remember[k] && typeof v === 'string' ? { value: v, remember: true } : v]));

  // Targeted change or wording improvement through the Director; owner choices stay locked.
  const refine = async (r, { instruction, improve }) => {
    const x = await api('POST', '/api/intelligence/revise', { project_id: pid, kind, director_model: getDirector(), model_id: getModel(), spec: r.spec, instruction, improve, request: request.value });
    const next = { ...r, spec: x.spec, compiled: x.compiled || r.compiled, explanation: x.explanation || r.explanation, summary: x.summary || r.summary, visual: x.visual || r.visual };
    if (x.changed?.length) toast(`Changed: ${x.changed.slice(0, 4).join(', ')}${x.kept?.length ? ` · kept your choices: ${x.kept.length}` : ''}`, 'ok');
    else toast('Nothing needed to change', 'ok');
    onResult(next);
    out.replaceChildren(summaryView(next, x.changed), renderResult(next, { refine }));
  };

  const ask = async () => {
    const b = await api('POST', '/api/intelligence/brief', { ...payload(), answers });
    if (!b.questions.length) return compose();
    out.replaceChildren(questionsView(b));
  };

  const questionsView = (b) => {
    const cards = b.questions.map((q, i) => {
      const free = h('input', { placeholder: q.freeOnly ? 'Optional' : 'Or type your own', value: typeof answers[q.id] === 'string' && !q.options.includes(answers[q.id]) ? answers[q.id] : '' });
      const chips = h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', margin: '6px 0' } });
      const draw = () => chips.replaceChildren(
        ...q.options.map((o) => h('button', { type: 'button', class: `chip ${answers[q.id] === o ? 'on' : ''}`, onclick: () => { answers[q.id] = o; free.value = ''; draw(); } }, o)),
        q.choose ? h('button', { type: 'button', class: `chip ${answers[q.id]?.choose ? 'on' : ''}`, onclick: () => { answers[q.id] = { choose: true }; free.value = ''; draw(); } }, '✦ Choose for me') : null,
        h('button', { type: 'button', class: `chip ${answers[q.id]?.skip ? 'on' : ''}`, onclick: () => { answers[q.id] = { skip: true }; free.value = ''; draw(); } }, 'Skip'));
      free.oninput = () => { if (free.value.trim()) answers[q.id] = free.value.trim(); else delete answers[q.id]; draw(); };
      draw();
      const rem = q.rememberable ? h('label', { class: 'tiny muted row', style: { gap: '6px' } }, h('input', { type: 'checkbox', checked: Boolean(remember[q.id]), onchange: (e) => { remember[q.id] = e.target.checked; } }), 'Remember this style for this project') : null;
      return h('div', { class: 'card', style: { padding: '10px 12px' } },
        h('div', { class: 'tiny faint' }, `${i + 1} · ${q.group}`), h('div', { class: 'small', style: { fontWeight: 600 } }, q.question), h('div', { class: 'tiny muted' }, q.why), chips, free, rem);
    });
    const multi = h('textarea', { placeholder: 'Or answer several at once, e.g.\n1 jeans and a white tee\n2 lying on the bed\n3 you choose', style: { minHeight: '70px' } });
    const next = h('button', { class: 'btn sm primary' }, b.more ? 'Next questions' : 'Write the prompt');
    next.onclick = () => guard(next, async () => {
      if (multi.value.trim()) {
        const r = await api('POST', '/api/intelligence/brief', { ...payload(), answers, reply: multi.value, questions: b.questions });
        answers = r.answers;
      }
      for (const q of b.questions) if (!(q.id in answers)) answers[q.id] = { skip: true };
      await ask();
    });
    const now = h('button', { class: 'btn sm' }, 'Skip the rest, write it now');
    now.onclick = () => guard(now, compose);
    return h('div', { class: 'stack-sm', style: { marginTop: '10px' } },
      h('div', { class: 'small' }, `A few questions that change this ${b.scene.replace('_', ' ')} picture${b.more ? ` (${b.more} more after these)` : ''}. Answer any, skip any.`),
      ...cards, field('Several answers in one message', multi), h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, next, now));
  };

  const start = h('button', { class: 'btn sm primary' }, '✧ Compose with Director Intelligence');
  start.onclick = () => guard(start, async () => {
    if (!request.value.trim() && getDraft().trim()) request.value = getDraft().trim(); // improve the draft below
    if (!request.value.trim()) throw new Error('Tell the Director what you want first');
    answers = {}; remember = {};
    if (mode === 'guided') await ask(); else await compose();
  });
  return { el: h('div', {}, h('div', { class: 'tiny faint', style: { marginTop: '6px' } }, 'How should the Director work?'), modeSeg, help, similar), start, out };
}

// Creative summary: what will be made, and who decided each part, so a wrong assumption is easy to spot.
export function summaryView(r, changed = []) {
  const items = r.summary || [];
  if (!items.length) return h('div');
  const groups = [...new Set(items.map((i) => i.group))];
  return h('div', { class: 'card', style: { marginTop: '10px', padding: '10px 12px' } },
    h('div', { class: 'row between' }, h('div', { class: 'small', style: { fontWeight: 600 } }, 'Creative summary'),
      h('span', { class: 'tiny muted' }, `${r.mode === 'director' ? 'Director\'s choice' : r.mode === 'complete' ? 'Complete brief' : 'Guided'}`)),
    h('div', { class: 'tiny muted', style: { marginBottom: '6px' } }, 'Check this first. Anything marked Director or Default was not said by you; change it below if it is wrong.'),
    groups.map((g) => h('div', { style: { marginTop: '6px' } }, h('div', { class: 'tiny faint' }, g),
      items.filter((i) => i.group === g).map((i) => h('div', { class: 'row', style: { gap: '6px', alignItems: 'flex-start', padding: '3px 0' } },
        h('span', { class: `chip ${BY[i.by]?.[1] || ''}`, style: { flex: 'none', fontSize: '.7rem' } }, BY[i.by]?.[0] || i.by),
        h('div', { class: 'small', style: { minWidth: 0, overflowWrap: 'anywhere' } }, h('b', {}, `${i.label}: `), i.value,
          i.why ? h('div', { class: 'tiny muted' }, i.why) : null))))),
    changed.length ? h('div', { class: 'tiny', style: { color: 'var(--ok)', marginTop: '6px' } }, `Updated: ${changed.join(', ')}`) : null);
}
