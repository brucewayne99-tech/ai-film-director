import { h, state, api, toast, guard, field, select, loadProject, loadDirectors, setBundle, chip, ago, confirmBox, watchJob } from '../core.js';
import { header, needProject } from './common.js';

const SUMMARY = {
  set_concept: (a) => `Concept: ${a.title || ''} — ${a.logline || ''}`,
  set_bible: () => "Update the Director's bible",
  set_script: (a) => `Script with ${a.scenes?.length || 0} scenes`,
  upsert_character: (a) => `Character: ${a.name}`,
  upsert_location: (a) => `Location: ${a.name}`,
  set_shots: (a) => `Shot list: ${a.shots?.length || 0} shots`,
  update_shot: (a) => `Revise ${a.shotId}: ${Object.keys(a.changes || {}).join(', ')}`,
  generate: (a) => `Generate ${a.stage} for ${a.shotId} with ${a.modelId}`,
  continuity_note: (a) => `Continuity${a.shotId ? ` (${a.shotId})` : ''}: ${a.issue}`,
};

function proposalCard(p, onDecide) {
  const a = p.action;
  const billable = a.type === 'generate';
  const editor = h('textarea', { class: 'mono', style: { display: 'none', minHeight: '160px' } }, JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k]) => !k.startsWith('_'))), null, 2));
  const approve = h('button', { class: `btn sm ${billable ? '' : 'primary'}` }, billable ? 'Approve & generate' : 'Apply');
  approve.onclick = () => guard(approve, async () => {
    let edited;
    if (editor.style.display !== 'none') { try { edited = JSON.parse(editor.value); } catch { throw new Error('Edited action is not valid JSON'); } }
    if (billable && !confirmBox(`This sends a paid generation request to iCreat (${a.modelId}). Continue?`)) return;
    await onDecide(p.id, 'approve', edited);
  });
  return h('div', { class: `proposal ${billable ? 'billable' : ''}` },
    h('div', { class: 'row between' }, h('b', { class: 'small' }, (SUMMARY[a.type] || ((x) => x.type))(a)), billable ? chip('costs credits', 'gold') : chip(a.type)),
    billable && a.prompt ? h('div', { class: 'tiny muted', style: { marginTop: '6px', whiteSpace: 'pre-wrap' } }, a.prompt.slice(0, 400)) : null,
    p.note ? h('div', { class: 'tiny', style: { color: 'var(--err)', marginTop: '6px' } }, p.note) : null,
    editor,
    h('div', { class: 'row', style: { marginTop: '8px' } }, approve,
      h('button', { class: 'btn sm ghost', onclick: () => { editor.style.display = editor.style.display === 'none' ? 'block' : 'none'; } }, 'Edit'),
      h('button', { class: 'btn sm ghost danger', onclick: () => onDecide(p.id, 'reject') }, 'Reject')));
}

function docBlock(title, value) {
  if (!value) return null;
  const body = typeof value === 'string' ? value : value.scenes
    ? [value.voiceover && `Voice-over: ${value.voiceover}`, ...value.scenes.map((s) => `${s.id} ${s.heading || ''}\n${s.summary || ''}${(s.dialogue || []).map((d) => `\n  ${d.character}: ${d.line}`).join('')}`)].filter(Boolean).join('\n\n')
    : Object.entries(value).filter(([, v]) => v).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n');
  return h('details', { class: 'card' }, h('summary', {}, title), h('div', { class: 'small', style: { whiteSpace: 'pre-wrap', marginTop: '8px' } }, body));
}

export async function directorView({ rerender }) {
  const b = await loadProject();
  if (!b) return h('div', {}, await header('AI Director', 'Concept, script, bible and shot planning'), needProject());
  const { project } = b;
  const { directors, default: def } = await loadDirectors();
  const current = directors.find((d) => d.model_id === (project.director_model || def)) || directors[0];

  const pick = select(directors.map((d) => [d.model_id, `${d.label} · ${d.provider || 'custom'}${d.status === 'tested' ? ' ✓' : d.status === 'unreachable' ? ' ✕' : ''}`]), current?.model_id);
  pick.onchange = async () => { setBundle(await api('PATCH', `/api/projects/${project.id}`, { director_model: pick.value })); toast('Director switched. The project is unchanged.', 'ok'); rerender(); };
  const spicy = h('input', { type: 'checkbox', checked: project.spicy, onchange: async () => { setBundle(await api('PATCH', `/api/projects/${project.id}`, { spicy: spicy.checked })); toast(`Spicy Mode ${spicy.checked ? 'on' : 'off'}`); } });
  const auto = select([['assist', 'Assist: apply planning, ask before paid generation'], ['manual', 'Manual: ask before every change']], project.automation);
  auto.onchange = async () => setBundle(await api('PATCH', `/api/projects/${project.id}`, { automation: auto.value }));
  const caps = current?.caps || {};
  const capChip = (name, v) => chip(`${name}: ${v === true ? 'yes' : v === false ? 'no' : '?'}`, v === true ? 'ok' : v === false ? 'err' : '');

  const settings = h('div', { class: 'card' }, h('h2', {}, 'Director'),
    field('AI Director model', pick, current?.status === 'tested' ? `Tested ${ago(current.tested_at)}` : 'Not tested yet. Test it in Settings to measure tool calling and JSON support.'),
    h('div', { class: 'row', style: { marginBottom: '12px' } }, capChip('tools', caps.tools), capChip('JSON', caps.json), capChip('streaming', caps.streaming), h('a', { class: 'chip', href: '#/settings' }, 'Manage Directors →')),
    field('Automation', auto),
    h('label', { class: 'toggle spicy' }, spicy, h('span', {}, h('b', {}, 'Spicy Mode'), h('div', { class: 'tiny muted' }, 'Bolder fashion, swimwear and glamour direction. Your wording is kept; the iCreat model applies its own policy.'))));

  const chatBox = h('div', { class: 'chat' }, b.messages.length ? b.messages.map((m) => h('div', { class: `msg ${m.role}` },
    h('div', { class: 'who' }, m.role === 'user' ? 'You' : `Director · ${m.director_model}`), m.content,
    m.data?.questions?.length ? h('div', { class: 'row', style: { marginTop: '8px' } }, m.data.questions.map((q) => h('button', { class: 'chip', onclick: () => { input.value = `${q}\n→ `; input.focus(); } }, `❓ ${q}`))) : null,
    m.data?.rejected?.length ? h('details', { style: { marginTop: '6px' } }, h('summary', {}, `${m.data.rejected.length} action(s) dropped by validation`), m.data.rejected.map((r) => h('div', { class: 'tiny faint' }, `${r.action?.type}: ${r.reason}`))) : null))
    : h('div', { class: 'empty' }, h('b', {}, 'Tell the Director your idea'), 'Example: "A 45-second vertical drama. A woman arrives soaked at her ex-boyfriend\'s house during a storm. Emotional, quiet, realistic."'));

  const input = h('textarea', { placeholder: project.concept ? 'Ask for changes: "Make shot 3 slower", "Change only her outfit", "Plan keyframes"…' : 'Describe your film idea, audience, length and any dialogue you want kept word for word…' });
  const send = h('button', { class: 'btn primary', type: 'submit' }, 'Send to Director');
  const form = h('form', { onsubmit: (e) => {
    e.preventDefault();
    if (!input.value.trim()) return;
    guard(send, async () => {
      toast('The Director is thinking. Long plans can take a minute.');
      const r = await api('POST', `/api/projects/${project.id}/director`, { message: input.value });
      setBundle(r.project);
      if (r.applied?.length) toast(`${r.applied.filter((x) => x.status === 'applied').length} change(s) applied`, 'ok');
      rerender();
    });
  } }, input, h('div', { class: 'row between', style: { marginTop: '8px' } }, h('span', { class: 'tiny faint' }, `Context: ${b.characters.length} characters, ${b.shots.length} shots, ${b.locations.length} locations`), send));

  const pending = b.proposals.filter((p) => p.status === 'pending');
  const decide = async (id, decision, edited) => {
    const r = await api('POST', `/api/projects/${project.id}/proposals/${id}`, { decision, edited });
    setBundle(r.project);
    const res = r.result;
    if (res.note?.startsWith('Failed')) toast(res.note, 'err'); else toast(res.note || res.status, 'ok');
    const job = r.project.jobs[0];
    if (job) watchJob(job, () => window.dispatchEvent(new Event('afd:refresh')));
    rerender();
  };
  const safe = pending.filter((p) => p.action.type !== 'generate');
  const proposals = h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', { style: { margin: 0 } }, `Proposals (${pending.length})`),
    safe.length > 1 ? h('button', { class: 'btn sm', onclick: async (e) => guard(e.target, async () => { for (const p of safe) await api('POST', `/api/projects/${project.id}/proposals/${p.id}`, { decision: 'approve' }); setBundle(await loadProject(true)); rerender(); }) }, `Apply ${safe.length} planning changes`) : null),
  pending.length ? h('div', { class: 'stack', style: { marginTop: '10px' } }, pending.map((p) => proposalCard(p, decide))) : h('p', { class: 'muted small' }, 'Nothing waiting for approval.'));

  return h('div', {}, await header('AI Director', 'Concept, screenplay, bible, characters, shots and generation plans'),
    h('div', { class: 'split' },
      h('div', { class: 'stack' }, settings, docBlock('Concept & treatment', project.concept), docBlock("Director's bible", project.bible), docBlock('Script', project.script),
        b.continuity.filter((c) => c.status === 'open').length ? h('div', { class: 'card' }, h('h3', {}, 'Open continuity notes'), b.continuity.filter((c) => c.status === 'open').map((c) => h('div', { class: 'small', style: { margin: '6px 0' } }, `• ${c.issue}${c.fix ? ` → ${c.fix}` : ''}`, ' ',
          h('button', { class: 'btn sm ghost', onclick: async () => { setBundle(await api('PATCH', `/api/projects/${project.id}/continuity/${c.id}`, { status: 'fixed' })); rerender(); } }, 'Mark fixed')))) : null),
      h('div', { class: 'stack' }, h('div', { class: 'card' }, chatBox, h('div', { class: 'sep' }), form), proposals)));
}
