// Visual Director UI: must-haves (the contract), the pre-generation check, targeted repair, critical feedback with
// scoped corrections, and the Visual Director tab (corrections, regional profiles, phrasebook, identity benchmark).
import { h, api, toast, guard, field, select, chip, ask, state } from '../core.js';

const SEV = { critical: ['Must-have', 'err'], important: ['Important', 'gold'], minor: ['Minor', ''] };
const SRC = { owner: 'you said it', director: "Director's choice", profile: 'picked from the regional range', rule: 'your earlier correction' };
const STATUS = { pass: ['Check passed', 'ok'], fixed: ['Fixed automatically', 'ok'], blocked: ['Needs your attention', 'err'] };
const sevChip = (s) => { const [l, k] = SEV[s] || [s, '']; return chip(l, k); };
const itemValue = (it) => { const e = it.expected || {}; return e.text || (e.words && e.words.join(' / ')) || (e.classes && e.classes.join(' / ')) || e.value || ''; };

// The research report's identity part. ctx: { request, pid, getModel, promptBox (textarea), spec }.
// Returns { el, isBlocked } so the caller can keep Generate disabled until the check passes or the owner overrides.
export function visualPanel(r, ctx) {
  let current = { ...r.visual, allow_terms: r.visual.validation?.allow_terms || [] };
  let override = false;
  const box = h('div', { class: 'card', style: { background: 'var(--bg2)', padding: '10px' } });
  const draw = (v, extra = null) => {
    current = v ? { ...current, ...v } : current;
    const val = current.validation;
    const [sl, sk] = STATUS[val.status] || ['', ''];
    const crit = val.checks.filter((c) => c.severity === 'critical');
    const warn = val.checks.filter((c) => c.severity === 'warning');
    const info = val.checks.filter((c) => c.severity === 'info');
    const notes = val.checks.filter((c) => c.severity === 'note');
    const ov = h('label', { class: 'row tiny', style: { gap: '6px', marginTop: '6px' } }, h('input', { type: 'checkbox', checked: override, onchange: (e) => { override = e.target.checked; } }), 'Generate anyway (I accept the risk)');
    box.replaceChildren(
      h('div', { class: 'row between' }, h('b', {}, 'Must-haves and pre-generation check'), chip(sl, sk)),
      h('div', { class: 'tiny muted' }, 'Free check of the final prompt. Must-haves are identity-level: a miss is a major mismatch. Minor differences (light, styling, composition) are allowed.'),
      h('div', { class: 'list', style: { marginTop: '6px' } }, current.contract.items.map((it) => h('div', { class: 'lrow' },
        h('div', { class: 'main' }, h('div', { class: 't small' }, `${it.label}: ${itemValue(it)}`), h('div', { class: 's' }, SRC[it.source] || it.source)), sevChip(it.severity)))),
      val.fixes?.length ? h('details', {}, h('summary', { class: 'tiny' }, `Fixed before you saw it (${val.fixes.length})`), h('div', { class: 'tiny muted' }, val.fixes.map((f) => h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
        h('span', {}, `Removed ${f.removed.map((x) => `"${x}"`).join(', ')}`), f.restorable && !(current.allow_terms || []).includes(f.term) ? putBack(f) : null))),
        val.before?.critical ? h('div', { class: 'tiny faint' }, `${val.before.critical} must-have problem(s) were found in the Director's first draft and fixed.`) : null) : null,
      crit.length ? h('div', { class: 'stack-sm', style: { marginTop: '6px' } }, crit.map((c) => h('div', { class: 'tiny', style: { color: 'var(--err)' } }, `✕ ${c.message}`))) : null,
      warn.length ? h('div', { class: 'stack-sm', style: { marginTop: '4px' } }, warn.map((c) => h('div', { class: 'tiny', style: { color: 'var(--warn)' } }, `! ${c.message}`))) : null,
      notes.length ? h('div', { class: 'tiny', style: { marginTop: '4px' } }, notes.map((c) => h('div', {}, `ⓘ ${c.message}`))) : null,
      val.fix_skipped ? h('div', { class: 'tiny', style: { marginTop: '4px', color: 'var(--warn)' } }, `! ${val.fix_skipped.message}`) : null,
      info.length ? h('div', { class: 'tiny faint', style: { marginTop: '4px' } }, info.map((c) => h('div', {}, c.message))) : null,
      current.rules_applied?.length ? h('div', { class: 'tiny', style: { marginTop: '6px' } }, h('b', {}, 'Your corrections used: '), current.rules_applied.map((x) => h('div', {}, `${x.label}: ${x.value || `avoid ${x.avoid.join(', ')}`} · ${x.why}`))) : null,
      current.rules_skipped?.length ? h('div', { class: 'tiny faint' }, current.rules_skipped.map((x) => h('div', {}, `Not used (${x.attribute}): ${x.why}`))) : null,
      current.phrasebook ? h('div', { class: 'tiny faint', style: { marginTop: '4px' } }, `${current.phrasebook.label} wording: ${current.phrasebook.how} (${current.phrasebook.status === 'untested' ? 'not yet measured on real images' : current.phrasebook.status})`) : null,
      extra,
      h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '8px' } }, checkBtn, repairBtn),
      val.status === 'blocked' ? ov : null);
  };
  const checkBtn = h('button', { class: 'btn sm' }, 'Check my edits');
  checkBtn.onclick = () => guard(checkBtn, async () => {
    const x = await api('POST', '/api/intelligence/validate', { request: ctx.request(), spec: ctx.spec(), model_id: ctx.getModel(), prompt: ctx.promptBox.value, project_id: ctx.pid, contract: current.contract, allow_terms: current.allow_terms || [] });
    draw({ validation: { ...x.validation, fixes: [] } });
    toast(x.validation.status === 'pass' ? 'Your edited prompt keeps every must-have' : 'Your edit broke a must-have: see the red lines', x.validation.status === 'pass' ? 'ok' : '');
  });
  // Targeted repair: the owner says which must-have came out wrong; only that wording changes.
  // One tap undoes an automatic removal: the phrase goes back into the prompt and is allowed from then on.
  const putBack = (f) => {
    const b = h('button', { type: 'button', class: 'btn sm' }, 'Put back');
    b.onclick = () => guard(b, async () => {
      const allow = [...new Set([...(current.allow_terms || []), f.term])];
      ctx.promptBox.value = `${ctx.promptBox.value.replace(/[\s.]*$/, '')}, ${f.removed.join(', ')}.`;
      const x = await api('POST', '/api/intelligence/validate', { request: ctx.request(), spec: ctx.spec(), model_id: ctx.getModel(), prompt: ctx.promptBox.value, project_id: ctx.pid, contract: current.contract, allow_terms: allow });
      current.allow_terms = allow;
      ctx.onAllowTerms?.(allow);
      draw({ validation: { ...x.validation, fixes: (current.validation.fixes || []).filter((y) => y !== f) } });
      toast(`Put back "${f.removed.join(', ')}". It won't be removed again for this prompt.`, 'ok');
    });
    return b;
  };
  const repairBtn = h('button', { class: 'btn sm' }, 'Fix a must-have that came out wrong');
  repairBtn.onclick = () => {
    const attrs = current.contract.items.filter((i) => i.severity === 'critical').map((i) => i.attribute);
    const picked = new Set();
    const chips = h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, attrs.map((a) => {
      const b = h('button', { type: 'button', class: 'chip' }, current.contract.items.find((i) => i.attribute === a).label);
      b.onclick = () => { if (picked.has(a)) picked.delete(a); else picked.add(a); b.classList.toggle('on'); };
      return b;
    }));
    const go = h('button', { class: 'btn sm primary' }, 'Reword only these');
    go.onclick = () => guard(go, async () => {
      if (!picked.size) throw new Error('Tap what came out wrong');
      const x = await api('POST', '/api/intelligence/repair', { request: ctx.request(), spec: ctx.spec(), model_id: ctx.getModel(), failed: [...picked], variants: current.variants || {}, project_id: ctx.pid });
      ctx.promptBox.value = x.compiled.prompt;
      ctx.onCompiled?.(x);
      draw({ validation: x.validation, contract: x.contract, variants: x.variants }, h('div', { class: 'tiny', style: { marginTop: '6px' } }, h('b', {}, 'Changed: '), x.diff.added.map((t) => h('div', {}, `+ ${t}`)), x.diff.removed.map((t) => h('div', { class: 'faint' }, `− ${t}`)), h('div', { class: 'faint' }, `${x.diff.unchanged} other sentence(s) unchanged. ${x.note}`)));
    });
    draw(null, h('div', { class: 'stack-sm', style: { marginTop: '8px' } }, h('div', { class: 'tiny' }, 'What came out wrong?'), chips, go));
  };
  draw();
  return { el: box, isBlocked: () => current.validation.status === 'blocked' && !override };
}

// Feedback on a result: must-have failures are separate from minor ones, and a correction can be saved for this
// kind of subject on this model (optionally only in this kind of scene, optionally only in this project).
export function visualFeedback(spec, job, asset, pid) {
  const row = h('div', { class: 'stack-sm', style: { marginTop: '4px' } });
  const CRIT = [['wrong_origin_look', 'Origin look'], ['wrong_age', 'Age'], ['wrong_body', 'Body type'], ['wrong_gender', 'Gender'], ['wrong_skin', 'Skin tone'], ['wrong_hair', 'Hair colour'], ['wrong_eyes', 'Eyes'], ['ignored_explicit', 'Ignored my words']];
  const MINOR = [['plastic_skin', 'Skin texture'], ['bad_hands', 'Hands'], ['wrong_outfit', 'Outfit'], ['wrong_lighting', 'Light'], ['too_cgi', 'CGI look'], ['wrong_framing', 'Framing']];
  const ATTR = { wrong_origin_look: 'origin', wrong_age: 'age', wrong_body: 'body', wrong_gender: 'gender', wrong_skin: 'skin', wrong_hair: 'hair', wrong_eyes: 'eyes' };
  const send = async (decision, reasons = [], correction = null) => {
    const r = await api('POST', '/api/feedback', { spec_id: spec.id, job_id: job.id, asset_id: asset.id, decision, reasons, project_id: pid, correction });
    row.replaceChildren(h('span', { class: 'tiny muted' }, decision === 'accepted' ? 'Thanks, noted.' : r.rule ? `Noted. Correction saved for ${r.rule.category_label} on this model.` : 'Noted.'));
  };
  const wrong = () => {
    const picked = new Set();
    const pick = (list, cls) => h('div', { class: 'row', style: { gap: '4px', flexWrap: 'wrap' } }, list.map(([k, l]) => { const b = h('button', { type: 'button', class: `chip ${cls}` }, l); b.onclick = () => { if (picked.has(k)) picked.delete(k); else picked.add(k); b.classList.toggle('on'); }; return b; }));
    const value = h('input', { placeholder: 'What should it be? e.g. darker bronze skin, clearly 23 not older' });
    const avoid = h('input', { placeholder: 'Words to avoid next time (optional), e.g. porcelain, fair' });
    const ctxBox = h('input', { type: 'checkbox' });
    const scope = select([['global', 'All my projects'], ['project', 'This project only']], 'global');
    const save = h('button', { class: 'btn sm primary' }, 'Send');
    save.onclick = () => guard(save, async () => {
      const reasons = [...picked];
      if (!reasons.length) throw new Error('Tap what was wrong');
      const crit = reasons.filter((k) => ATTR[k]);
      const correction = crit.length === 1 && (value.value.trim() || avoid.value.trim()) ? { attribute: ATTR[crit[0]], value: value.value.trim(), avoid: avoid.value, use_context: ctxBox.checked, scope: scope.value } : null;
      if ((value.value.trim() || avoid.value.trim()) && crit.length !== 1) throw new Error('A correction is saved for one must-have at a time: pick exactly one red item');
      await send('rejected', reasons, correction);
    });
    row.replaceChildren(
      h('div', { class: 'tiny' }, h('b', {}, 'Major (must-have) problems')), pick(CRIT, 'err'),
      h('div', { class: 'tiny' }, 'Minor differences'), pick(MINOR, ''),
      h('details', {}, h('summary', { class: 'tiny' }, 'Correct it so it does not happen again'),
        h('div', { class: 'stack-sm', style: { marginTop: '6px' } }, value, avoid,
          h('label', { class: 'row tiny', style: { gap: '6px' } }, ctxBox, 'Only in scenes like this one (same time of day, light, indoor/outdoor)'), field('Where', scope),
          h('div', { class: 'tiny faint' }, 'Saved for this kind of subject (e.g. young Gulf woman) on this model only. Your own words in a request always win.'))),
      save);
  };
  row.append(h('div', { class: 'row', style: { gap: '4px' } }, h('button', { class: 'btn sm', title: 'Right', onclick: () => send('accepted') }, '👍'), h('button', { class: 'btn sm', title: 'Not right', onclick: wrong }, '👎')));
  return row;
}

// ---- Director Intelligence → Visual Director tab --------------------------------------------------------------
export async function visualTab() {
  const root = h('div', { class: 'stack' });
  const reload = async () => root.replaceChildren(await benchmarkCard(reload), await correctionsCard(reload), await profilesCard(reload), await phrasebookCard());
  await reload();
  return root;
}

async function correctionsCard(reload) {
  const { rules } = await api('GET', `/api/corrections${state.projectId ? `?project=${state.projectId}` : ''}`);
  const st = { active: ['In use', 'ok'], paused: ['Paused', ''], needs_rewording: ['Not working: reword it', 'err'] };
  return h('div', { class: 'card' }, h('h2', {}, 'Your corrections'),
    h('p', { class: 'small muted' }, 'Each one applies only to its kind of subject, its model, and (if set) its kind of scene. Your words in a request always win. A correction that keeps failing is flagged here instead of asking you again.'),
    rules.length ? h('div', { class: 'list' }, rules.map((r) => {
      const [l, k] = st[r.status] || [r.status, ''];
      const reword = h('input', { value: r.value || '', placeholder: 'New wording' });
      return h('div', { class: 'lrow', style: { flexWrap: 'wrap' } },
        h('div', { class: 'main' }, h('div', { class: 't small' }, `${r.attribute_label}: ${r.value || '—'}${r.avoid.length ? ` · avoid ${r.avoid.join(', ')}` : ''}`),
          h('div', { class: 's' }, `${r.category_label} · ${r.model_id === '*' ? 'all models' : r.model_id}${r.context.length ? ` · ${r.context.join(', ')}` : ''}${r.project_id ? ' · this project' : ''} · used ${r.applied}× · failed after use ${r.failed_after}× · worked on ${r.ok_models.length} model(s)`)),
        chip(l, k),
        r.status === 'needs_rewording' ? h('div', { class: 'row', style: { gap: '4px' } }, reword, h('button', { class: 'btn sm', onclick: (e) => guard(e.currentTarget, async () => { await api('PATCH', `/api/corrections/${r.id}`, { value: reword.value }); reload(); }) }, 'Save')) : null,
        h('button', { class: 'btn sm', onclick: (e) => guard(e.currentTarget, async () => { await api('PATCH', `/api/corrections/${r.id}`, { status: r.status === 'paused' ? 'active' : 'paused' }); reload(); }) }, r.status === 'paused' ? 'Use' : 'Pause'),
        r.model_id !== '*' ? h('button', { class: 'btn sm', onclick: (e) => guard(e.currentTarget, async () => { await api('POST', `/api/corrections/${r.id}/promote`, {}); toast('Now used for all models', 'ok'); reload(); }) }, 'Use for all models') : null,
        h('button', { class: 'btn sm ghost', onclick: async () => { if (await ask('Delete this correction?', { danger: true, ok: 'Delete' })) { await api('DELETE', `/api/corrections/${r.id}`); reload(); } } }, '✕'));
    })) : h('p', { class: 'small faint' }, 'No corrections yet. Tap 👎 on a result and use "Correct it" to add one.'));
}

async function profilesCard(reload) {
  const { profiles } = await api('GET', '/api/visual/profiles');
  return h('div', { class: 'card' }, h('h2', {}, 'Regional range profiles'),
    h('p', { class: 'small muted' }, 'Broad ranges that guide, never classify: not one face, and never a rule about who someone is. Your words always win, and uncommon traits are only notes. Once you approve one, it fills traits nobody described and notices when the Director drifts outside the range. Until you approve it, it does nothing: the origin you name is still required, and the Director still varies faces with the diversity library (five equal skin groups, chosen for creative variety, not as a picture of the real population).'),
    profiles.map((p) => h('div', { class: 'card', style: { background: 'var(--bg2)', marginTop: '8px' } },
      h('div', { class: 'row between' }, h('b', {}, `${p.label} · ${p.ar}`), p.reviewed ? chip('Approved: in use', 'ok') : chip('Not approved: not used', 'warn')),
      h('div', { class: 'tiny' }, Object.entries(p.range).map(([k, v]) => h('div', {}, `${k}: ${v}`))),
      h('div', { class: 'tiny faint' }, `Uncommon but possible (shown as a note when the Director adds it, never removed, never flagged when you ask for it): ${[p.uncommon.hair.length ? `hair ${p.uncommon.hair.join(', ')}` : '', p.uncommon.eyes.length ? `eyes ${p.uncommon.eyes.join(', ')}` : '', p.uncommon.words.length ? p.uncommon.words.join(', ') : ''].filter(Boolean).join('; ') || 'none'}`),
      h('details', {}, h('summary', { class: 'tiny' }, `Looks the Director can pick (${p.samples.length})`), h('div', { class: 'tiny muted' }, p.samples.map((s) => h('div', {}, `${s.skin}, ${s.hair}, ${s.eyes}`)))),
      h('button', { class: 'btn sm', style: { marginTop: '6px' }, onclick: (e) => guard(e.currentTarget, async () => { await api('POST', `/api/visual/profiles/${p.key}/review`, { reviewed: !p.reviewed }); reload(); }) }, p.reviewed ? 'Withdraw approval' : 'Approve and use'))));
}

async function phrasebookCard() {
  const { styles, stats } = await api('GET', '/api/visual/phrasebook');
  const real = stats.filter((s) => !s.simulated);
  return h('div', { class: 'card' }, h('h2', {}, 'Model wording (phrasebook)'),
    h('p', { class: 'small muted' }, 'How each model gets the must-haves. Every model starts as "not yet measured": real hit rates appear only after real, rated images.'),
    h('div', { class: 'list' }, Object.entries(styles).filter(([k]) => k !== 'generic').map(([k, s]) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't small' }, s.label), h('div', { class: 's' }, s.how)), chip(real.some((x) => x.model_id && k.split('-')[0] && x.model_id.includes(k.split('-')[0])) ? 'measured' : 'not yet measured', '')))),
    real.length ? h('div', { class: 'tiny', style: { marginTop: '6px' } }, real.map((s) => h('div', {}, `${s.model_id} · ${s.attribute} · wording ${s.variant}: ${s.hits} right, ${s.misses} wrong`))) : null,
    stats.some((s) => s.simulated) ? h('div', { class: 'tiny faint' }, `${stats.filter((s) => s.simulated).length} simulated row(s) are stored separately and never shown as accuracy.`) : null);
}

let openRunId = null;
// $1.50 test: the Director writes each request's prompt (one short call each), then the 12 images are sent.
async function finishMini(id, btn) {
  const notes = [];
  for (const k of ['R1', 'R2', 'R3', 'R4']) {
    btn.textContent = `Director writing prompt ${k.slice(1)} of 4…`;
    const p = await api('POST', `/api/benchmark/${id}/prepare`, { request_key: k }).catch((e) => ({ director: `failed (${e.message})` }));
    if (p.director !== 'ok' && p.director !== 'already done') notes.push(`${k}: Director ${p.director}`);
  }
  btn.textContent = 'Sending 12 images…';
  await api('POST', `/api/benchmark/${id}/send`, {});
  if (notes.length) toast(notes.join(' · '));
}
async function benchmarkCard(reload) {
  const b = await api('GET', '/api/benchmark');
  const out = h('div');
  const open = async (id) => { openRunId = id; out.replaceChildren(await runView(id, () => open(id))); };
  const sim = h('button', { class: 'btn sm primary' }, 'Start a simulated run (free)');
  sim.onclick = () => guard(sim, async () => { const r = await api('POST', '/api/benchmark', { mode: 'simulated' }); openRunId = r.run.id; toast('Simulated run created: no model was called', 'ok'); await reload(); });
  // The owner's $1.50 paid test (approved 2026-12-18): one tap, typed confirmation, hard cap, only once.
  const miniRun = b.runs.find((r) => r.mode === 'mini');
  const typedBox = h('input', { placeholder: 'Type: I APPROVE PAID TEST', autocapitalize: 'characters' });
  const mini = h('button', { class: 'btn sm primary' }, miniRun ? 'Open the $1.50 test' : 'Run the $1.50 test (paid)');
  mini.onclick = () => guard(mini, async () => {
    if (miniRun) return open(miniRun.id);
    if (typedBox.value.trim() !== 'I APPROVE PAID TEST') throw new Error('Type I APPROVE PAID TEST in the box first');
    if (!(await ask('Send 12 real, paid images to iCreat now? It stops before $1.50.', { title: 'Paid test, $1.50 cap', ok: 'Send' }))) return;
    const r = await api('POST', '/api/benchmark', { mode: 'mini', confirm: typedBox.value.trim() });
    openRunId = r.run.id;
    await finishMini(r.run.id, mini);
    toast('Sent. Images appear here in a few minutes.', 'ok'); await reload();
  });
  if (openRunId) open(openRunId).catch(() => { openRunId = null; });
  return h('div', { class: 'card' }, h('h2', {}, 'Identity benchmark (stage 1)'),
    h('p', { class: 'small muted' }, `${b.requests.length} requests × ${b.models.length} models × 2 pipelines = ${b.requests.length * b.models.length * 2} images, rated blind. Cap $${b.cap_usd}.`),
    h('div', { class: 'tiny' }, b.requests.map((r) => h('div', {}, `${r.key}: ${r.request} · ${r.tests}`))),
    h('div', { class: 'card', style: { background: 'var(--bg2)', marginTop: '8px' } }, h('b', {}, 'Your $1.50 real test'),
      h('div', { class: 'tiny muted' }, '12 real images: the 4 requests below on Seedream 5.5, Qwen Image 3.0 and Hy Image 3.5, The Director writes one prompt per request (about $0.10 in total), then each model gets its Visual Director prompt (profiles off). Hard cap $1.50, checked before every image. Can be started only once.'),
      miniRun ? null : h('div', { style: { marginTop: '6px' } }, typedBox),
      h('div', { style: { marginTop: '6px' } }, mini)),
    h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '8px' } }, sim,
      h('span', { class: 'tiny', style: { color: b.real_enabled ? 'var(--warn)' : 'var(--faint)' } }, b.real_enabled ? 'Paid runs are switched on.' : 'Paid run: switched off until you approve it.')),
    b.runs.length ? h('div', { class: 'list', style: { marginTop: '8px' } }, b.runs.map((r) => h('a', { class: 'lrow', href: 'javascript:void 0', onclick: () => open(r.id) },
      h('div', { class: 'main' }, h('div', { class: 't small' }, `${r.mode === 'mini' ? '$1.50 REAL test' : r.mode === 'real' ? 'REAL' : 'SIMULATED'} run · ${r.created_at.slice(0, 16).replace('T', ' ')}`), h('div', { class: 's' }, `${r.status} · estimate $${Number(r.estimate_usd).toFixed(2)}`)), chip(r.mode === 'simulated' ? 'simulated' : 'real', r.mode === 'simulated' ? 'warn' : 'gold')))) : null,
    out);
}

async function runView(id, again) {
  const r = await api('GET', `/api/benchmark/${id}`);
  const simulated = r.run.simulated;
  const rated = r.items.filter((i) => i.verdict).length;
  const banner = simulated ? h('div', { class: 'card', style: { borderColor: 'var(--warn)', marginTop: '8px' } }, h('b', { style: { color: 'var(--warn)' } }, 'SIMULATED RUN'), h('div', { class: 'tiny' }, 'No image model and no Director was called. There are no images, and every number below is a test of the screens only. It says nothing about real model accuracy.')) : null;
  const res = r.results;
  const cells = res.cells.map((c) => h('div', {}, `${c.model_id.split('/').pop()} · ${r.revealed ? r.pipelines[c.pipeline] : 'pipeline hidden'}: ${c.critical} must-have failure(s) of ${c.rated} rated`));
  const pass = res.pass;
  const pending = r.items.filter((i) => i.job_id && !i.url && !['failed'].includes(i.job_status));
  const refresh = h('button', { class: 'btn sm' }, 'Check for new images');
  refresh.onclick = () => guard(refresh, async () => { for (const i of pending) await api('POST', `/api/jobs/${i.job_id}/refresh`, {}).catch(() => null); again(); });
  const miniHead = r.run.mode === 'mini' ? h('div', { class: 'card', style: { background: 'var(--bg2)', marginTop: '8px' } },
    h('b', {}, `$1.50 real test · ${r.run.status}`), h('div', { class: 'tiny' }, r.run.note || ''),
    h('div', { class: 'tiny' }, `${r.items.filter((i) => i.url).length} of ${r.items.length} images ready · ${r.items.filter((i) => i.job_id).length} sent · cost so far about $${Number(r.run.spent_jobs_usd || 0).toFixed(2)} (estimate $${Number(r.run.estimate_usd).toFixed(2)}, cap $${Number(r.run.cap_usd).toFixed(2)})`),
    pending.length ? h('div', { style: { marginTop: '6px' } }, refresh) : null,
    r.run.status === 'preparing' ? h('div', { style: { marginTop: '6px' } }, (() => { const c = h('button', { class: 'btn sm primary' }, 'Continue: write prompts and send'); c.onclick = () => guard(c, async () => { await finishMini(id, c); again(); }); return c; })()) : null) : null;
  if (r.run.mode === 'mini') return h('div', { class: 'stack-sm', style: { marginTop: '10px' } }, miniHead, h('div', { class: 'list' }, r.items.map((it) => itemRow(it, again))));
  return h('div', { class: 'stack-sm', style: { marginTop: '10px' } }, banner,
    h('div', { class: 'row between' }, h('b', {}, `${rated} of ${r.items.length} rated`), simulated ? h('button', { class: 'btn sm', onclick: (e) => guard(e.currentTarget, async () => { await api('POST', `/api/benchmark/${id}/simulate-checker`, {}); again(); }) }, 'Fill simulated checker') : null),
    r.revealed ? h('div', { class: 'card', style: { background: 'var(--bg2)' } }, h('b', {}, simulated ? 'Results (SIMULATED)' : 'Results'),
      h('div', { class: 'tiny' }, `Today's compiler: ${res.baseline.critical} must-have failures of ${res.baseline.rated}. Visual Director: ${res.visual.critical} of ${res.visual.rated}. Checker agreed with you on ${res.checker.agree} of ${res.checker.compared}.`),
      h('div', { class: 'tiny' }, cells),
      h('div', { class: 'tiny', style: { marginTop: '4px' } }, `Pass rule: fewer failures ${pass.fewer_critical ? '✓' : '✕'} · at most 4 of 16 ${pass.at_most_4_of_16 ? '✓' : '✕'} · no model worse ${pass.no_model_worse ? '✓' : '✕'} · checker 12 of 16 ${pass.checker_agreement_12_of_16 ? '✓' : '✕'} → ${pass.overall ? 'PASSED' : 'not passed'}${simulated ? ' (simulated, means nothing)' : ''}`))
      : h('div', { class: 'tiny muted' }, 'Pipelines and prompts stay hidden until every image is rated, so the test stays blind.'),
    h('div', { class: 'list' }, r.items.map((it) => itemRow(it, again))));
}

function itemRow(it, again) {
  const picked = new Set(it.verdict?.attributes || []);
  const ATTRS = [['origin', 'Origin look'], ['age', 'Age'], ['body', 'Body'], ['gender', 'Gender'], ['skin', 'Skin'], ['hair', 'Hair'], ['eyes', 'Eyes'], ['explicit', 'My words']];
  const img = it.url ? h('img', { src: it.url, style: { width: '100%', borderRadius: '8px' }, loading: 'lazy' })
    : h('div', { class: 'tiny', style: { padding: '18px', border: '1px dashed var(--warn)', borderRadius: '8px', textAlign: 'center', color: 'var(--warn)' } }, it.simulated ? 'SIMULATED: no image was generated' : it.job_status === 'failed' ? `Failed: ${it.job_error || 'no reason given'}` : !it.job_id ? 'Not sent (stopped before this one)' : 'Image not ready yet');
  const chips = h('div', { class: 'row', style: { gap: '4px', flexWrap: 'wrap' } }, ATTRS.map(([k, l]) => { const b = h('button', { type: 'button', class: `chip err ${picked.has(k) ? 'on' : ''}` }, l); b.onclick = () => { if (picked.has(k)) picked.delete(k); else picked.add(k); b.classList.toggle('on'); }; return b; }));
  const minor = h('input', { placeholder: 'Minor differences (optional)', value: it.verdict?.minor || '' });
  const ok = h('button', { class: 'btn sm' }, 'No must-have failure');
  ok.onclick = () => guard(ok, async () => { await api('POST', `/api/benchmark/items/${it.id}/verdict`, { critical: false, minor: minor.value }); again(); });
  const bad = h('button', { class: 'btn sm' }, 'Must-have failure');
  bad.onclick = () => guard(bad, async () => { if (!picked.size) throw new Error('Tap which must-have failed'); await api('POST', `/api/benchmark/items/${it.id}/verdict`, { critical: true, attributes: [...picked], minor: minor.value }); again(); });
  return h('div', { class: 'card', style: { background: 'var(--bg2)' } },
    h('div', { class: 'row between' }, h('b', { class: 'small' }, `#${it.position} · ${it.request_key} · ${it.model_name}`), it.verdict ? chip(it.verdict.critical ? 'must-have failed' : 'ok', it.verdict.critical ? 'err' : 'ok') : chip('not rated', '')),
    h('div', { class: 'tiny muted' }, it.request), img,
    it.checker ? h('div', { class: 'tiny', style: { color: 'var(--faint)' } }, `${it.checker.simulated ? 'SIMULATED checker' : 'Checker'}: ${it.checker.critical ? `must-have failure (${it.checker.attributes.join(', ')})` : 'no must-have failure'}`) : null,
    it.pipeline ? h('div', { class: 'tiny' }, `Pipeline: ${it.pipeline === 'visual' ? 'Visual Director' : "Today's compiler"}`) : null,
    it.prompt ? h('details', {}, h('summary', { class: 'tiny' }, 'Prompt'), h('div', { class: 'tiny muted' }, it.prompt)) : null,
    chips, minor, h('div', { class: 'row', style: { gap: '6px' } }, ok, bad));
}
