import { h, state, api, toast, guard, field, select, loadProject, loadCatalog, loadDirectors, setBundle, chip, mediaEl, sheet, uploadFile, filePicker, ago, confirmBox } from '../core.js';
import { header } from './common.js';
import { pickMedia, genPanel } from './studio.js';

// ---------- Model Library ----------
const TASKS = ['text-to-image', 'image-to-image', 'image-edit', 'text-to-video', 'image-to-video', 'reference-to-video'];

export async function modelsView() {
  const cat = await loadCatalog();
  const { directors } = await loadDirectors();
  const q = h('input', { placeholder: 'Search models, providers, IDs' });
  const task = select([['', 'All tasks'], ['language', 'Language / Director'], ...TASKS.map((t) => [t, t])], '');
  const status = select([['', 'Any status'], ['ready', 'Ready'], ['beta', 'Beta'], ['listed', 'Listed only']], '');
  const spicy = h('input', { type: 'checkbox' });
  const grid = h('div', { class: 'grid auto' });
  const cards = () => {
    const term = q.value.toLowerCase();
    const langCards = (!task.value || task.value === 'language') && !status.value ? directors.filter((d) => (!spicy.checked || /spicy/i.test(d.label + d.model_id)) && `${d.label} ${d.model_id} ${d.provider}`.toLowerCase().includes(term)).map((d) =>
      h('div', { class: 'card' }, h('h3', {}, d.label), h('div', { class: 'mono faint' }, d.model_id),
        h('div', { class: 'row', style: { margin: '6px 0' } }, chip('language'), chip(d.status || 'untested'), d.provider ? chip(d.provider) : null),
        h('div', { class: 'tiny muted' }, 'Director candidate. Tasks: concept, script, shot planning, revisions.'), d.docs ? h('a', { class: 'tiny', href: d.docs, target: '_blank', rel: 'noopener' }, 'Docs ↗') : null)) : [];
    const media = cat.models.filter((m) => (!task.value || m.tasks.includes(task.value)) && (!status.value || m.status === status.value) && (!spicy.checked || m.spicy)
      && `${m.name} ${m.id} ${m.provider}`.toLowerCase().includes(term));
    grid.replaceChildren(...langCards, ...media.map((m) => h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', { style: { margin: 0 } }, m.name), chip(m.status)),
      h('div', { class: 'mono faint', style: { margin: '4px 0' } }, m.id),
      h('div', { class: 'row', style: { marginBottom: '6px' } }, chip(m.provider), m.spicy ? chip('Spicy', 'spicy') : null, chip(m.idSource === 'confirmed' ? 'ID confirmed' : 'ID from docs URL', m.idSource === 'confirmed' ? 'ok' : 'warn')),
      h('dl', { class: 'kv' },
        h('dt', {}, 'Tasks'), h('dd', {}, m.tasks.join(', ')),
        m.controls?.aspects?.length ? [h('dt', {}, 'Aspect ratios'), h('dd', {}, m.controls.aspects.join(' '))] : null,
        m.controls?.sizes?.length ? [h('dt', {}, 'Sizes'), h('dd', {}, m.controls.sizes.join(' '))] : null,
        m.controls?.resolutions ? [h('dt', {}, 'Resolution'), h('dd', {}, m.controls.resolutions.join(' '))] : null,
        m.controls?.duration ? [h('dt', {}, 'Duration'), h('dd', {}, `${m.controls.duration.min}–${m.controls.duration.max} s${m.controls.duration.allowAuto ? ' or auto' : ''}`)] : null,
        m.controls ? [h('dt', {}, 'References'), h('dd', {}, `${m.controls.maxRefs || 0}${m.controls.firstFrame ? ' + first frame' : ''}${m.controls.lastFrame ? ' + last frame' : ''}`)] : null,
        m.controls?.audio ? [h('dt', {}, 'Audio'), h('dd', {}, 'native audio option')] : null,
        h('dt', {}, 'Price'), h('dd', {}, m.pricing || 'unavailable'),
        h('dt', {}, 'Live test'), h('dd', {}, 'not yet verified with a real request')),
      m.notes ? h('div', { class: 'tiny', style: { color: 'var(--warn)', marginTop: '6px' } }, m.notes) : null,
      h('details', { style: { marginTop: '6px' } }, h('summary', {}, 'Prompt guide'), h('div', { class: 'small muted' }, m.playbook)),
      h('div', { class: 'row', style: { marginTop: '8px' } }, h('a', { class: 'btn sm', href: m.docs, target: '_blank', rel: 'noopener' }, 'Docs ↗'),
        m.status !== 'listed' ? h('a', { class: 'btn sm primary', href: m.tasks.some((t) => t.includes('video')) ? '#/video' : '#/image' }, 'Use') : null))));
  };
  for (const el of [q, task, status, spicy]) el.addEventListener('input', cards);
  cards();
  const counts = ['ready', 'beta', 'listed'].map((s) => `${cat.models.filter((m) => m.status === s).length} ${s}`).join(' · ');
  return h('div', {}, await header('Model Library', `${cat.models.length} image and video models (${counts}) + ${directors.length} Director models`),
    h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'small muted' }, `Source: ${cat.source} Last synced ${cat.synced}. "Ready" means the request format is documented and built; "Beta" means part of it is undocumented; "Listed" models are visible but cannot generate yet.`),
      h('div', { class: 'grid g3', style: { marginTop: '10px' } }, q, task, status), h('label', { class: 'toggle spicy', style: { marginTop: '10px' } }, spicy, 'Spicy models only')),
    grid);
}

// ---------- Asset Library ----------
export async function assetsView() {
  const { assets } = await api('GET', '/api/assets');
  const kind = select([['', 'All media'], ['image', 'Images'], ['video', 'Videos'], ['frame', 'Frames'], ['audio', 'Audio'], ['export', 'Exports']], '');
  const grid = h('div', { class: 'grid thumbs' });
  const draw = () => grid.replaceChildren(...assets.filter((a) => !kind.value || a.kind === kind.value).map((a) => h('div', {},
    a.kind === 'audio' ? h('audio', { src: a.url, controls: true, style: { width: '100%' } }) : mediaEl(a),
    h('div', { class: 'tiny muted', style: { marginTop: '4px' } }, `${a.project_title || 'No project'} · ${a.kind}`), h('div', { class: 'tiny faint' }, `${a.model_id || 'upload'} · ${ago(a.created_at)}`),
    h('a', { class: 'btn sm', href: a.url, download: '', target: '_blank', rel: 'noopener', style: { marginTop: '4px' } }, '⬇ Download'))));
  kind.onchange = draw; draw();
  return h('div', {}, await header('Asset Library', `${assets.length} items across all projects`), h('div', { class: 'card', style: { marginBottom: '12px' } }, kind),
    assets.length ? grid : h('div', { class: 'empty' }, h('b', {}, 'No media yet'), 'Generated and uploaded media appears here.'));
}

// ---------- Character Lab ----------
const SLOTS = [['face', 'Face close-up'], ['front', 'Front view'], ['three_quarter', 'Three-quarter'], ['profile_left', 'Left profile'], ['profile_right', 'Right profile'], ['full_body', 'Full body'], ['back', 'Back view'], ['outfit', 'Outfit'], ['style', 'Style']];
const TRAITS = ['hair', 'skin', 'body', 'wardrobe', 'accessories', 'distinguishing', 'voice'];

async function editCharacter(c, rerender) {
  const b = await loadProject().catch(() => null);
  const name = h('input', { value: c?.name || '' });
  const desc = h('textarea', {}, c?.description || '');
  const traits = Object.fromEntries(TRAITS.map((k) => [k, h('input', { value: c?.traits?.[k] || '' })]));
  const locked = h('input', { type: 'checkbox', checked: c?.locked });
  const save = h('button', { class: 'btn primary' }, c ? 'Save character' : 'Create character');
  const body = h('div', { class: 'stack' });
  let close;
  const draw = (ch) => {
    body.replaceChildren(
      field('Name', name), field('Description', desc, 'Adult character. Describe the stable identity: age range, face, build.'),
      h('div', { class: 'grid g2' }, TRAITS.map((k) => field(k, traits[k]))),
      h('label', { class: 'toggle' }, locked, h('span', {}, h('b', {}, 'Lock identity'), h('div', { class: 'tiny muted' }, 'The Director may then change only wardrobe, accessories and voice.'))),
      save,
      ch ? h('div', { class: 'stack' }, h('div', { class: 'sep' }), h('h2', {}, 'Reference images'), h('div', { class: 'tiny muted' }, 'Identity references (face, front, profiles) are sent first and act as the identity authority. Outfit and style references only control clothing and look.'),
        h('div', { class: 'grid thumbs' }, SLOTS.map(([role, label]) => {
          const refs = ch.refs.filter((r) => r.role === role);
          return h('div', { class: 'card', style: { padding: '8px' } }, h('div', { class: 'tiny muted' }, label),
            refs.map((r) => h('div', { style: { marginTop: '6px' } }, h('img', { src: r.url, style: { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: '8px', outline: r.approved ? '2px solid var(--ok)' : '' } }),
              h('div', { class: 'row' }, h('button', { class: 'btn sm ghost', onclick: async () => { await api('PATCH', `/api/refs/${r.id}`, { approved: !r.approved }); reload(); } }, r.approved ? '★' : '☆'),
                h('button', { class: 'btn sm ghost danger', onclick: async () => { await api('PATCH', `/api/refs/${r.id}`, { delete: true }); reload(); } }, '✕')))),
            h('button', { class: 'btn sm block', style: { marginTop: '6px' }, onclick: async () => { const m = await pickMedia({ title: `${label} reference` }); if (m) { await api('POST', `/api/characters/${ch.id}/refs`, { role, url: m.url, media_key: m.media_key }); reload(); } } }, '+ Add'));
        })),
        h('div', { class: 'row' },
          b ? h('button', { class: 'btn sm', onclick: async () => { const linked = ch.projects.includes(b.project.id); setBundle(await api('POST', `/api/projects/${b.project.id}/characters/${ch.id}`, { link: !linked })); toast(linked ? 'Removed from project' : 'Added to project', 'ok'); reload(); } }, ch.projects.includes(b.project.id) ? `Remove from "${b.project.title}"` : `Add to "${b.project.title}"`) : null,
          h('button', { class: 'btn sm', onclick: async () => {
            const face = ch.refs.find((r) => r.role === 'face' && r.approved) || ch.refs.find((r) => ['face', 'front'].includes(r.role));
            const other = await pickMedia({ title: 'Choose a generated image to compare' });
            if (!face || !other) return toast('Add a face reference first');
            sheet('Identity check', h('div', { class: 'grid g2' }, h('div', {}, h('div', { class: 'tiny muted' }, 'Reference'), h('img', { src: face.url, style: { width: '100%', borderRadius: '10px' } })), h('div', {}, h('div', { class: 'tiny muted' }, 'Generated'), h('img', { src: other.url, style: { width: '100%', borderRadius: '10px' } }))));
          } }, 'Compare faces'),
          h('button', { class: 'btn sm', onclick: async () => {
            const { versions } = await api('GET', `/api/characters/${ch.id}/versions`);
            sheet('Versions', versions.length ? h('div', { class: 'list' }, versions.map((v) => h('div', { class: 'small' }, `v${v.version} · ${ago(v.created_at)}`))) : h('p', { class: 'muted' }, 'No earlier versions.'));
          } }, 'Versions')),
        h('details', {}, h('summary', {}, 'Generate a missing view from the face reference'), h('div', { id: 'charGen' }))) : null);
    const gen = body.querySelector('#charGen');
    if (gen && ch) {
      const face = ch.refs.filter((r) => ['face', 'front'].includes(r.role)).sort((x, y) => y.approved - x.approved);
      gen.parentElement.addEventListener('toggle', async () => {
        if (gen.childElementCount) return;
        gen.append(await genPanel({ kind: 'image', modelId: 'google/gemini-3-1-flash-image', initialRefs: face.slice(0, 2).map((r) => ({ url: r.url, role: r.role })),
          prompt: `The same person as in the reference image, ${ch.name}. Full body, front view, standing, neutral studio background, soft even light. Keep the face, hair and skin exactly as in the reference.`, onChange: () => {} }));
      }, { once: true });
    }
  };
  const reload = async () => { state.characters = (await api('GET', '/api/characters')).characters; draw(state.characters.find((x) => x.id === c.id)); };
  save.onclick = () => guard(save, async () => {
    const payload = { name: name.value, description: desc.value, traits: Object.fromEntries(TRAITS.map((k) => [k, traits[k].value]).filter(([, v]) => v)), locked: locked.checked, project_id: !c && b ? b.project.id : undefined };
    const r = c ? await api('PATCH', `/api/characters/${c.id}`, payload) : await api('POST', '/api/characters', payload);
    toast('Saved', 'ok');
    if (!c) { close(); state.characters = null; editCharacter(r.character, rerender); } else { c = r.character; draw(c); }
  });
  close = sheet(c ? c.name : 'New character', body, { onClose: rerender });
  draw(c);
}

export async function charactersView({ rerender }) {
  const { characters } = await api('GET', '/api/characters');
  state.characters = characters;
  const b = await loadProject().catch(() => null);
  const card = (c) => {
    const face = c.refs.find((r) => r.role === 'face' && r.approved) || c.refs.find((r) => r.role === 'face') || c.refs[0];
    return h('div', { class: 'card', style: { cursor: 'pointer' }, onclick: () => editCharacter(c, rerender) },
      face ? h('img', { src: face.url, style: { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: '10px' } }) : h('div', { class: 'placeholder', style: { '--ar': '1/1' } }, 'No reference yet'),
      h('div', { class: 'row between', style: { marginTop: '8px' } }, h('b', {}, c.name), c.locked ? chip('🔒 identity', 'gold') : null),
      h('div', { class: 'tiny muted' }, `${c.refs.length} references · v${c.version} · ${c.projects.length} project(s)`),
      b && c.projects.includes(b.project.id) ? chip('in this project', 'ok') : null);
  };
  return h('div', {}, await header('Character Lab', 'Identity references, outfits and continuity across projects', [h('button', { class: 'btn sm primary', onclick: () => editCharacter(null, rerender) }, '+ New character')]),
    characters.length ? h('div', { class: 'board' }, characters.map(card)) : h('div', { class: 'empty' }, h('b', {}, 'No characters yet'), 'Create one and upload face photos, or let the Director create characters from your story.'));
}

// ---------- Settings ----------
export async function settingsView({ rerender }) {
  const { directors, default: def } = await loadDirectors(true);
  const health = await api('GET', '/api/health').catch(() => null);
  const capTxt = (v) => (v === true ? 'yes' : v === false ? 'no' : '?');
  const editDirector = (d) => {
    const label = h('input', { value: d?.label || '' });
    const id = h('input', { value: d?.model_id || '', placeholder: 'Exact model ID from your iCreat console', disabled: Boolean(d) });
    const provider = h('input', { value: d?.provider || '' });
    const temp = h('input', { type: 'number', step: '0.1', min: 0, max: 2, value: d?.params?.temperature ?? 0.7 });
    const maxTok = h('input', { type: 'number', value: d?.params?.max_tokens ?? 12000 });
    const effort = select([['', 'Default'], ['low', 'low'], ['medium', 'medium'], ['high', 'high']], d?.params?.reasoning_effort || '');
    const extra = h('textarea', { class: 'mono', placeholder: '{"thinking": {"type": "enabled"}}' }, d?.params?.extra ? JSON.stringify(d.params.extra, null, 2) : '');
    const streaming = select([['', 'Unknown'], ['true', 'Yes'], ['false', 'No']], d?.caps?.streaming == null ? '' : String(d.caps.streaming));
    const notes = h('input', { value: d?.notes || '' });
    const save = h('button', { class: 'btn primary block' }, 'Save Director');
    let close;
    save.onclick = () => guard(save, async () => {
      await api('POST', '/api/directors', { model_id: id.value.trim(), label: label.value, provider: provider.value, notes: notes.value,
        params: { temperature: Number(temp.value), max_tokens: Number(maxTok.value), reasoning_effort: effort.value || undefined, extra: extra.value.trim() || undefined },
        caps: streaming.value ? { streaming: streaming.value === 'true' } : {} });
      toast('Saved. Press Test to measure its capabilities.', 'ok'); close(); rerender();
    });
    close = sheet(d ? `Edit ${d.label}` : 'Add a Director model', h('div', {},
      field('Model ID', id, 'Copy it exactly from the model page in your iCreat console or Playground (for example a Spicy language model).'),
      h('div', { class: 'grid g2' }, field('Display name', label), field('Provider', provider), field('Temperature', temp), field('Max output tokens', maxTok), field('Reasoning effort', effort), field('Streaming (documented)', streaming)),
      field('Extra request parameters (JSON, advanced)', extra, 'Merged into every request to this model.'), field('Notes', notes), save));
  };
  const rows = directors.map((d) => h('div', {},
    h('div', { class: 'row between' }, h('div', {}, h('b', {}, d.label), ' ', h('span', { class: 'tiny faint' }, d.provider || 'custom'), d.model_id === def ? ' ' : null, d.model_id === def ? chip('default', 'gold') : null,
      h('div', { class: 'mono faint' }, d.model_id)), chip(d.status || 'untested')),
    h('div', { class: 'tiny muted', style: { margin: '4px 0' } }, `Tools: ${capTxt(d.caps?.tools)} · JSON mode: ${capTxt(d.caps?.json)} · Streaming: ${capTxt(d.caps?.streaming)} · ID: ${d.idSource}${d.tested_at ? ` · tested ${ago(d.tested_at)}` : ''}`),
    d.test_report?.errors && Object.keys(d.test_report.errors).length ? h('details', {}, h('summary', {}, 'Test details'), h('pre', { class: 'mono' }, JSON.stringify(d.test_report, null, 2))) : null,
    h('div', { class: 'row' },
      h('button', { class: 'btn sm', onclick: (e) => guard(e.target, async () => { const r = await api('POST', '/api/directors/test', { model_id: d.model_id }); toast(r.report.reachable ? `Reachable · tools ${capTxt(r.report.tools)} · JSON ${capTxt(r.report.json)}` : `Not reachable: ${r.report.errors.basic}`, r.report.reachable ? 'ok' : 'err'); rerender(); }) }, 'Test (a few tokens)'),
      h('button', { class: 'btn sm ghost', onclick: () => editDirector(d) }, 'Edit'),
      h('button', { class: 'btn sm ghost danger', onclick: async () => { if (!confirmBox(`Hide ${d.label}?`)) return; await api('POST', '/api/directors/hide', { model_id: d.model_id }); rerender(); } }, 'Hide'))));
  const discoverOut = h('div', { class: 'small muted' });
  return h('div', {}, await header('Settings', 'AI Directors, storage and session'),
    h('div', { class: 'split' },
      h('div', { class: 'stack' },
        h('div', { class: 'card' }, h('h2', {}, 'System'), h('dl', { class: 'kv' },
          h('dt', {}, 'Secrets'), h('dd', {}, health?.secrets ? chip('configured', 'ok') : chip('missing', 'err')),
          h('dt', {}, 'Database (D1)'), h('dd', {}, health?.database ? chip('connected', 'ok') : chip('missing', 'err')),
          h('dt', {}, 'Media (R2)'), h('dd', {}, health?.media ? chip('connected', 'ok') : chip('missing', 'err')),
          h('dt', {}, 'Version'), h('dd', {}, health?.version || '?')),
          h('button', { class: 'btn sm', style: { marginTop: '10px' }, onclick: () => { state.setToken(null); location.hash = '#/login'; } }, 'Sign out')),
        h('div', { class: 'card' }, h('h2', {}, 'Find models in your account'), h('p', { class: 'small muted' }, 'iCreat does not document a model-list endpoint. This tries one anyway; if it fails, add models by ID.'),
          h('button', { class: 'btn sm', onclick: (e) => guard(e.target, async () => {
            const r = await api('GET', '/api/directors/discover');
            discoverOut.replaceChildren(r.note, r.ids.length ? h('div', { class: 'mono', style: { marginTop: '6px' } }, r.ids.join('\n')) : '');
          }) }, 'Try discovery'), discoverOut)),
      h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', { style: { margin: 0 } }, 'AI Directors'), h('button', { class: 'btn sm primary', onclick: () => editDirector(null) }, '+ Add model')),
        h('p', { class: 'small muted' }, 'Each project chooses its own Director. Capabilities start unknown; "Test" measures tool calling and JSON output with tiny requests. Directors with tool calling get structured actions through tools, JSON-mode models through response_format, and others through validated text.'),
        h('div', { class: 'list' }, rows))));
}
