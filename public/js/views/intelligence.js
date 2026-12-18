// Director Intelligence: what the Director knows and has learned, with sources, review states and history.
import { visualTab } from './visual.js';
import { h, state, api, toast, guard, field, select, sheet, ask, pageHead, chip, ago, uploadFile, filePicker } from '../core.js';

const KIND = { fact: ['Fact', 'ok'], convention: ['Convention', ''], aesthetic: ['Aesthetic', 'gold'], suggestion: ['Suggestion', 'warn'], model_rule: ['Model rule', ''] };
const STATUS = { approved: 'ok', draft: 'warn', conflict: 'err', deprecated: '', rejected: 'err', candidate: 'warn' };
const kindChip = (k) => { const [l, c] = KIND[k] || [k, '']; return chip(l, c); };

async function overview() {
  const s = await api('GET', '/api/intelligence/status');
  const total = s.domains.reduce((n, d) => n + d.approved, 0);
  const req = h('textarea', { placeholder: 'Try a request, e.g. "cinematic close-up of a young adult Saudi woman at golden hour"', style: { minHeight: '64px' } });
  const kind = select([['image', 'Image'], ['video', 'Video']], 'image');
  const out = h('div', { class: 'stack-sm' });
  const go = h('button', { class: 'btn primary' }, 'Show what the Director would use');
  go.onclick = () => guard(go, async () => {
    const r = await api('POST', '/api/intelligence/retrieve', { request: req.value, kind: kind.value, project_id: state.projectId });
    out.replaceChildren(
      h('div', { class: 'chips' }, r.domains.map((d) => chip(`${d.label} · ${d.score}`))),
      h('div', { class: 'tiny muted' }, `Experts consulted: ${r.experts.map((e) => e.label).join(', ')}`),
      r.entries.length ? h('div', { class: 'list' }, r.entries.map((e) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't small' }, e.title), h('div', { class: 's' }, `${e.domain} · score ${e.score}${e.source_title ? ` · ${e.source_title}` : ''}`)), kindChip(e.kind))))
        : h('p', { class: 'small faint' }, 'Nothing relevant found.'),
      h('details', {}, h('summary', {}, 'Exact text sent to the Director'), h('pre', { class: 'tiny', style: { whiteSpace: 'pre-wrap' } }, r.context || '(nothing)')));
  });
  return h('div', { class: 'stack' },
    h('div', { class: 'grid g2 mobile-1' },
      h('div', { class: 'stat' }, h('div', { class: 'v' }, String(total)), h('div', { class: 'l' }, `approved knowledge entries · pack v${s.packVersion}`)),
      h('div', { class: 'stat' }, h('div', { class: 'v' }, String(s.sources?.n || 0)), h('div', { class: 'l' }, `sources · ${s.sources?.ok || 0} links checked OK · ${s.sources?.unchecked || 0} not checked yet`))),
    h('div', { class: 'card' }, h('h2', {}, 'Try the retrieval'), h('p', { class: 'small muted' }, 'Free: no model is called. Shows the domains detected, the knowledge picked, and the exact context the Director receives.'),
      h('div', { class: 'grid g2 mobile-1' }, field('Request', req), field('Kind', kind)), go, out),
    h('div', { class: 'card' }, h('h2', {}, 'Domains'), h('div', { class: 'list' }, s.domains.map((d) => h('a', { class: 'lrow', href: `#/intelligence/knowledge?domain=${d.key}` },
      h('div', { class: 'main' }, h('div', { class: 't small' }, d.label), h('div', { class: 's' }, `${d.approved} approved${d.draft ? ` · ${d.draft} to review` : ''}${d.conflict ? ` · ${d.conflict} conflicts` : ''}`)), h('span', { class: 'faint' }, '›'))))),
    h('div', { class: 'card' }, h('h2', {}, 'Expertise modules'), h('p', { class: 'small muted' }, 'Checklists applied inside one Director call (no extra paid calls), plus automatic checks of the result.'),
      h('div', { class: 'chips', style: { flexWrap: 'wrap' } }, s.experts.map((e) => chip(e.label)))),
    h('div', { class: 'card' }, h('h2', {}, 'Knowledge update status'),
      s.ingests.length ? h('div', { class: 'list' }, s.ingests.map((g) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't small' }, g.title || g.url), h('div', { class: 's' }, `${ago(g.created_at)} · ${g.entries || 0} records${g.error ? ` · ${g.error}` : ''}`)), chip(g.status, g.status === 'failed' ? 'err' : g.status === 'review' ? 'warn' : ''))))
        : h('p', { class: 'small faint' }, 'No research imported yet. Use "Add research" to learn from a page or your notes.')));
}

function entrySheet(id, reload) {
  const body = h('div', { class: 'stack-sm' }, h('span', { class: 'spin' }));
  const close = sheet('Knowledge entry', body, { wide: true });
  (async () => {
    const { entry: e, versions } = await api('GET', `/api/knowledge/${id}`);
    const title = h('input', { value: e.title });
    const text = h('textarea', { style: { minHeight: '140px' } }, e.body);
    const tags = h('input', { value: e.tags.join(', ') });
    const kind = select(Object.entries(KIND).map(([k, [l]]) => [k, l]), e.kind);
    const save = h('button', { class: 'btn primary' }, 'Save (keeps the old version)');
    save.onclick = () => guard(save, async () => { await api('PATCH', `/api/knowledge/${id}`, { title: title.value, body: text.value, tags: tags.value, kind: kind.value }); toast('Saved', 'ok'); close(); reload(); });
    const setStatus = (s, label, cls = '') => h('button', { class: `btn sm ${cls}`, onclick: async (ev) => guard(ev.currentTarget, async () => { await api('PATCH', `/api/knowledge/${id}`, { status: s }); toast(label, 'ok'); close(); reload(); }) }, label);
    body.replaceChildren(
      h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, kindChip(e.kind), chip(e.status, STATUS[e.status]), chip(e.domain), e.origin === 'seed' ? chip(e.user_edited ? 'built-in, edited by you' : 'built-in') : chip(e.origin), chip(`v${e.version}`), chip(`confidence ${Math.round((e.confidence || 0) * 100)}%`)),
      e.source_title ? h('div', { class: 'small' }, 'Source: ', e.source_url ? h('a', { href: e.source_url, target: '_blank', rel: 'noopener' }, e.source_title) : e.source_title, e.source_license ? h('span', { class: 'faint' }, ` · ${e.source_license}`) : null) : h('div', { class: 'small faint' }, 'No source (Studio or owner knowledge).'),
      e.status === 'conflict' ? h('div', { class: 'small', style: { color: 'var(--warn)' } }, 'May contradict an approved entry. Compare before approving.') : null,
      field('Title', title), field('Text', text), h('div', { class: 'grid g2 mobile-1' }, field('Tags', tags, 'Comma separated'), field('Kind', kind)),
      h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '6px' } }, save,
        e.status !== 'approved' ? setStatus('approved', 'Approve', 'primary') : null,
        e.status !== 'rejected' && e.status !== 'approved' ? setStatus('rejected', 'Reject') : null,
        e.status === 'approved' ? h('button', { class: 'btn sm ghost', onclick: async () => { if (await ask('Stop using this entry? Its history is kept and you can restore it.')) { await api('DELETE', `/api/knowledge/${id}`); close(); reload(); } } }, 'Stop using') : null),
      versions.length ? h('div', {}, h('h3', {}, 'Earlier versions'), h('div', { class: 'list' }, versions.map((v) => h('div', { class: 'lrow' },
        h('div', { class: 'main' }, h('div', { class: 't small' }, `v${v.version} · ${v.changed_by} · ${ago(v.created_at)}`), h('div', { class: 's clamp2' }, v.body)),
        h('button', { class: 'btn sm', onclick: async (ev) => guard(ev.currentTarget, async () => { await api('POST', `/api/knowledge/${id}/restore/${v.id}`); toast('Restored', 'ok'); close(); reload(); }) }, 'Restore'))))) : null);
  })().catch((err) => body.replaceChildren(h('p', { class: 'muted' }, err.message)));
}

async function knowledge(ctx) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const status = await api('GET', '/api/intelligence/status');
  const q = h('input', { type: 'search', placeholder: 'Search knowledge', value: params.get('q') || '' });
  const dom = select([['', 'All domains'], ...status.domains.map((d) => [d.key, d.label])], params.get('domain') || '');
  const st = select([['', 'In use + drafts'], ['approved', 'Approved'], ['draft', 'Drafts to review'], ['conflict', 'Conflicts'], ['deprecated', 'Not used']], params.get('status') || '');
  const list = h('div', { class: 'list' });
  let offset = 0;
  const more = h('button', { class: 'btn sm block' }, 'Show more');
  const load = async (reset) => {
    if (reset) { offset = 0; list.replaceChildren(); }
    const r = await api('GET', `/api/knowledge?${new URLSearchParams({ q: q.value, domain: dom.value, status: st.value, limit: 30, offset })}`);
    list.append(r.entries.map((e) => h('button', { type: 'button', class: 'lrow', onclick: () => entrySheet(e.id, () => load(true)) },
      h('div', { class: 'main' }, h('div', { class: 't small' }, e.title), h('div', { class: 's clamp2' }, e.body)),
      h('div', { class: 'stack-sm', style: { alignItems: 'flex-end' } }, kindChip(e.kind), e.status !== 'approved' ? chip(e.status, STATUS[e.status]) : null))));
    offset += r.entries.length;
    more.style.display = offset < r.total ? '' : 'none';
    if (!r.total) list.replaceChildren(h('p', { class: 'small faint' }, 'Nothing matches.'));
  };
  more.onclick = () => guard(more, () => load(false));
  let timer;
  q.oninput = () => { clearTimeout(timer); timer = setTimeout(() => load(true), 250); };
  dom.onchange = st.onchange = () => load(true);
  const add = h('button', { class: 'btn sm' }, '+ Add your own');
  add.onclick = () => {
    const t = h('input'), b = h('textarea', { style: { minHeight: '120px' } }), d = select(status.domains.map((x) => [x.key, x.label])), k = select(Object.entries(KIND).map(([x, [l]]) => [x, l]), 'suggestion'), tg = h('input', { placeholder: 'e.g. lighting, night, neon' });
    const s = h('button', { class: 'btn primary' }, 'Save and use');
    const close = sheet('Add knowledge', h('div', { class: 'stack-sm' }, field('Title', t), field('Text', b), h('div', { class: 'grid g2 mobile-1' }, field('Domain', d), field('Kind', k)), field('Tags', tg), s));
    s.onclick = () => guard(s, async () => { await api('POST', '/api/knowledge', { title: t.value, body: b.value, domain: d.value, kind: k.value, tags: tg.value, status: 'approved' }); toast('Added', 'ok'); close(); load(true); });
  };
  await load(true);
  return h('div', { class: 'stack' }, h('div', { class: 'card' },
    h('div', { class: 'card-head' }, h('h2', {}, 'Knowledge library'), add),
    h('p', { class: 'small muted' }, 'Facts are checkable, conventions are professional practice, aesthetics are taste, suggestions are Studio advice. Built-in entries are summaries in the Studio\'s own words with their source; your edits are never overwritten by updates.'),
    h('div', { class: 'grid g3 mobile-1' }, q, dom, st), h('div', { style: { marginTop: '10px' } }, list), more));
}

async function references() {
  const { refs, categories } = await api('GET', '/api/visual-refs');
  const grid = h('div', { class: 'mgrid' });
  const reload = () => { location.reload(); };
  const draw = () => grid.replaceChildren(refs.length ? refs.map((r) => h('button', { type: 'button', class: 'mcard', onclick: () => refSheet(r, categories, reload) },
    h('div', { class: 'thumb' }, h('img', { src: r.url, loading: 'lazy', alt: '' }), h('span', { class: `chip state ${STATUS[r.status] || ''}`, style: { background: 'rgba(0,0,0,.7)' } }, r.identity_authority ? 'identity' : r.status)),
    h('div', { class: 'meta' }, h('div', { class: 't clamp2' }, r.title || r.category), h('div', { class: 's' }, [r.category, r.region, r.style].filter(Boolean).join(' · ')))))
    : h('p', { class: 'small faint' }, 'No visual references yet.'));
  draw();
  const add = filePicker('image/*', async (f) => {
    const up = await uploadFile(f, 'reference');
    refSheet({ url: up.url, title: f.name.replace(/\.\w+$/, ''), category: 'style', tags: [], status: 'approved', isNew: true }, categories, reload);
  }, '+ Upload image');
  const link = h('button', { class: 'btn sm' }, '+ From a link');
  link.onclick = () => refSheet({ url: '', title: '', category: 'style', tags: [], isNew: true, outside: true }, categories, reload);
  return h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'Visual references'), h('div', { class: 'row' }, add, link)),
    h('p', { class: 'small muted' }, 'Approved references guide style, places, wardrobe and composition. A reference defines a person\'s identity only if you mark it so. Outside images need their source and license; the Studio never assumes an image is free to use.'), grid);
}
function refSheet(r, categories, reload) {
  const url = h('input', { value: r.url, placeholder: 'https://…', disabled: !r.outside });
  const t = h('input', { value: r.title || '' }), d = h('textarea', {}, r.description || ''), tags = h('input', { value: (r.tags || []).join(', ') });
  const cat = select(categories, r.category), region = h('input', { value: r.region || '' }), style = h('input', { value: r.style || '' }), light = h('input', { value: r.lighting || '' });
  const src = h('input', { value: r.source || '', placeholder: 'Where it is from' }), lic = h('input', { value: r.license || '', placeholder: 'e.g. CC BY 4.0, own photo' });
  const save = h('button', { class: 'btn primary' }, r.isNew ? 'Add' : 'Save');
  const body = { title: t, description: d, tags, category: cat, region, style, lighting: light, source: src, license: lic };
  const close = sheet(r.isNew ? 'New reference' : 'Reference', h('div', { class: 'stack-sm' },
    r.url ? h('img', { src: r.url, style: { maxHeight: '240px', objectFit: 'contain', borderRadius: '8px' } }) : null,
    r.outside ? field('Image link', url) : null, field('Title', t), field('Description', d),
    h('div', { class: 'grid g2 mobile-1' }, field('Category', cat), field('Tags', tags), field('Region', region), field('Style', style), field('Lighting', light)),
    r.outside || !r.url?.startsWith('/media/') ? h('div', { class: 'grid g2 mobile-1' }, field('Source', src), field('License', lic)) : null,
    h('div', { class: 'row', style: { flexWrap: 'wrap', gap: '6px' } }, save,
      !r.isNew && r.status !== 'approved' ? h('button', { class: 'btn sm', onclick: () => patch({ status: 'approved' }) }, 'Approve') : null,
      !r.isNew && r.status !== 'rejected' ? h('button', { class: 'btn sm', onclick: () => patch({ status: 'rejected' }) }, 'Reject') : null,
      !r.isNew ? h('button', { class: 'btn sm', onclick: async () => {
        if (r.identity_authority) return patch({ identity_authority: false });
        if (await ask('Use this image as the authority for a person\'s face and identity? The Director will match identity to it.', { ok: 'Yes, identity reference' })) patch({ identity_authority: true, confirm_identity: true });
      } }, r.identity_authority ? 'Remove identity role' : 'Make identity reference') : null,
      !r.isNew ? h('button', { class: 'btn sm ghost', onclick: async () => { if (await ask('Remove this reference? The image file itself is kept.')) { await api('DELETE', `/api/visual-refs/${r.id}`); close(); reload(); } } }, 'Remove') : null)));
  const values = () => Object.fromEntries(Object.entries(body).map(([k, el]) => [k, el.value]));
  async function patch(extra) { await api('PATCH', `/api/visual-refs/${r.id}`, extra); toast('Saved', 'ok'); close(); reload(); }
  save.onclick = () => guard(save, async () => {
    if (r.isNew) await api('POST', '/api/visual-refs', { ...values(), url: r.outside ? url.value : r.url, project_id: null });
    else await api('PATCH', `/api/visual-refs/${r.id}`, values());
    toast('Saved', 'ok'); close(); reload();
  });
}

async function models() {
  const { models: list, note } = await api('GET', '/api/intelligence/models');
  const q = h('input', { type: 'search', placeholder: 'Filter models' });
  const box = h('div', { class: 'list' });
  const draw = () => box.replaceChildren(list.filter((m) => !q.value || m.name.toLowerCase().includes(q.value.toLowerCase())).map((m) => h('details', { class: 'lrow', style: { display: 'block' } },
    h('summary', {}, h('b', { class: 'small' }, m.name), ' ', chip(m.video ? 'video' : 'image'), ' ', m.status === 'beta' ? chip('beta', 'warn') : null),
    h('div', { class: 'tiny muted', style: { marginTop: '6px' } },
      `References: ${m.maxRefs ? `up to ${m.maxRefs} (${m.refSyntax === 'at-image' ? 'cited as @Image1…' : 'cited as image 1…'})` : 'none'} · Negative prompt: ${m.negative ? 'yes' : 'no (constraints written into the prompt)'}`,
      m.video ? ` · Duration: ${m.duration?.fixed ? `${m.duration.fixed}s fixed` : m.duration ? `${m.duration.min}–${m.duration.max}s${m.duration.undocumented ? ' (not documented)' : ''}` : 'n/a'} · First frame: ${m.firstFrame ? 'yes' : 'no'} · Last frame: ${m.lastFrame ? 'yes' : 'no'} · Audio: ${m.audio ? 'yes' : 'no'}` : '',
      m.aspects.length ? ` · Aspects: ${m.aspects.join(', ')}` : m.sizes.length ? ` · Sizes: ${m.sizes.slice(0, 8).join(', ')}${m.sizes.length > 8 ? '…' : ''}` : ''),
    h('div', { class: 'tiny', style: { marginTop: '4px' } }, m.playbookText))));
  q.oninput = draw; draw();
  return h('div', { class: 'card' }, h('h2', {}, 'Model knowledge'), h('p', { class: 'small muted' }, note), q, h('div', { style: { marginTop: '10px' } }, box));
}

async function preferences() {
  const { preferences: prefs, suggestions } = await api('GET', `/api/preferences${state.projectId ? `?project=${state.projectId}` : ''}`);
  const reload = () => location.reload();
  const text = h('textarea', { placeholder: 'e.g. Always natural skin texture; prefer warm late-afternoon light', style: { minHeight: '64px' } });
  const scope = select([['global', 'All projects'], ...(state.projectId ? [['project', 'This project only']] : [])], 'global');
  const add = h('button', { class: 'btn primary' }, 'Add preference');
  add.onclick = () => guard(add, async () => { await api('POST', '/api/preferences', { text: text.value, scope: scope.value, project_id: state.projectId }); toast('Saved', 'ok'); reload(); });
  return h('div', { class: 'stack' },
    suggestions.length ? h('div', { class: 'card' }, h('h2', {}, 'Suggested from your feedback'), h('div', { class: 'list' }, suggestions.map((s) => h('div', { class: 'lrow' },
      h('div', { class: 'main' }, h('div', { class: 't small' }, s.text), h('div', { class: 's' }, `"${s.label}" ${s.count} times · ${s.scope === 'project' ? 'this project' : 'all projects'}`)),
      h('button', { class: 'btn sm', onclick: async () => { await api('POST', '/api/preferences', { text: s.text, category: s.category, scope: s.scope, project_id: state.projectId }); reload(); } }, 'Use'))))) : null,
    h('div', { class: 'card' }, h('h2', {}, 'Your preferences'), h('p', { class: 'small muted' }, 'Sent to the Director with every request in Director mode. This shapes the prompts the Studio writes; it does not retrain any model. Project preferences win over global ones.'),
      prefs.length ? h('div', { class: 'list' }, prefs.map((p) => h('div', { class: 'lrow' },
        h('div', { class: 'main' }, h('div', { class: 't small', style: { opacity: p.active ? 1 : 0.5 } }, p.text), h('div', { class: 's' }, `${p.scope === 'project' ? 'This project' : 'All projects'}${p.category ? ` · ${p.category}` : ''}${p.source_feedback_id ? ' · from feedback' : ''}`)),
        h('button', { class: 'btn sm', onclick: async () => { await api('PATCH', `/api/preferences/${p.id}`, { active: !p.active }); reload(); } }, p.active ? 'Pause' : 'Use'),
        h('button', { class: 'btn sm ghost', onclick: async () => { if (await ask('Delete this preference?', { danger: true, ok: 'Delete' })) { await api('DELETE', `/api/preferences/${p.id}`); reload(); } } }, '✕'))))
        : h('p', { class: 'small faint' }, 'No preferences yet.'),
      h('div', { class: 'grid g2 mobile-1', style: { marginTop: '10px' } }, field('New preference', text), field('Applies to', scope)), add));
}

async function feedbackView() {
  const { feedback, reasons } = await api('GET', '/api/feedback');
  return h('div', { class: 'card' }, h('h2', {}, 'Feedback history'), h('p', { class: 'small muted' }, 'Each decision is kept with the request, the prompt that was sent and the model, so patterns can become preferences.'),
    feedback.length ? h('div', { class: 'list' }, feedback.map((f) => h('details', { class: 'lrow', style: { display: 'block' } },
      h('summary', {}, chip(f.decision, f.decision === 'accepted' || f.decision === 'final' ? 'ok' : f.decision === 'rejected' ? 'err' : 'warn'), ' ', h('span', { class: 'small' }, (f.request || f.compiled_prompt || '').slice(0, 80)), h('span', { class: 'tiny faint' }, ` · ${ago(f.created_at)}`)),
      h('div', { class: 'tiny muted', style: { marginTop: '6px' } }, f.reasons.map((r) => reasons[r]?.label || r).join(', ') || 'No reasons', f.note ? ` · "${f.note}"` : '', f.model_id ? ` · ${f.model_id}` : ''),
      f.compiled_prompt ? h('div', { class: 'tiny', style: { marginTop: '4px', whiteSpace: 'pre-wrap' } }, f.compiled_prompt) : null,
      h('button', { class: 'btn sm ghost', style: { marginTop: '6px' }, onclick: async () => { await api('DELETE', `/api/feedback/${f.id}`); location.reload(); } }, 'Delete'))))
      : h('p', { class: 'small faint' }, 'No feedback yet. Use 👍 / 👎 on results made in Director mode.'));
}

async function sources() {
  const { sources: list } = await api('GET', '/api/knowledge-sources');
  const url = h('input', { type: 'url', placeholder: 'https://…' }), text = h('textarea', { placeholder: '…or paste your own notes', style: { minHeight: '90px' } });
  const lic = h('input', { placeholder: 'License or terms (e.g. CC BY-SA 4.0, all rights reserved)' });
  const go = h('button', { class: 'btn primary' }, 'Learn from it');
  const out = h('div', {});
  go.onclick = () => guard(go, async () => {
    const r = await api('POST', '/api/knowledge/ingest', { url: url.value || undefined, text: text.value || undefined, license: lic.value });
    out.replaceChildren(h('p', { class: 'small' }, `${r.entries.length} draft record(s) created from "${r.source.title}". Review them in Knowledge → Drafts.`), h('a', { class: 'btn sm', href: '#/intelligence/knowledge?status=draft' }, 'Review drafts'));
  });
  return h('div', { class: 'stack' },
    h('div', { class: 'card' }, h('h2', {}, 'Add research'), h('p', { class: 'small muted' }, 'The Director reads the page (if its robots.txt allows), writes short records in its own words, and saves them as drafts for you to approve. Images are never taken from pages. This uses one Director call per section of text.'),
      field('Page link', url), field('Or your notes', text), field('License / terms', lic), go, out),
    h('div', { class: 'card' }, h('h2', {}, 'Sources'), h('div', { class: 'list' }, list.map((s) => h('div', { class: 'lrow' },
      h('div', { class: 'main' }, h('div', { class: 't small' }, s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener' }, s.title) : s.title), h('div', { class: 's' }, `${s.publisher || s.kind} · ${s.license || 'license not stated'} · ${s.reliability} reliability · ${s.entries} entries`)),
      s.url ? h('button', { class: 'btn sm', onclick: async (ev) => guard(ev.currentTarget, async () => { const r = await api('POST', `/api/knowledge-sources/${s.id}/check`); toast(`Link: ${r.source.check_status}`, r.source.check_status === 'ok' ? 'ok' : 'err'); }) }, s.check_status === 'unchecked' ? 'Check link' : s.check_status) : null)))));
}

const TABS = [
  ['overview', 'Overview', overview], ['knowledge', 'Knowledge', knowledge], ['references', 'Visual references', references], ['models', 'Model knowledge', models],
  ['visual', 'Visual Director', visualTab], ['preferences', 'Preferences', preferences], ['feedback', 'Feedback', feedbackView], ['sources', 'Sources & research', sources],
];

export async function intelligenceView(ctx) {
  const tab = TABS.find((t) => t[0] === ctx.route?.sub) || TABS[0];
  state.inWorkspace = true;
  let body;
  try { body = await tab[2](ctx); } finally { state.inWorkspace = false; }
  return h('div', {}, pageHead('Director Intelligence', 'What the Director knows, where it comes from, and what it learned from you'),
    h('nav', { class: 'tabs', 'aria-label': 'Director Intelligence sections' }, TABS.map(([id, label]) => h('a', { href: `#/intelligence/${id}`, class: id === tab[0] ? 'on' : '' }, label))),
    body);
}
