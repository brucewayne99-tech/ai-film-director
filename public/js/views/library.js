import { h, state, api, toast, guard, verifyChip, priceShort, field, select, loadProject, loadCatalog, loadDirectors, loadOverrides, priceOf, dl, fmtCost, setBundle, chip, mediaEl, sheet, uploadFile, filePicker, ago, confirmBox } from '../core.js';
import { header } from './common.js';
import { pickMedia, genPanel, viewFull } from './studio.js';

// ---------- Model Library ----------
const TASKS = ['text-to-image', 'image-to-image', 'image-edit', 'text-to-video', 'image-to-video', 'reference-to-video'];

function editPrice(m) {
  const cur = priceOf(m);
  const price = h('input', { type: 'number', step: '0.001', min: 0, value: cur?.source === 'override' ? cur.amount : '' , placeholder: m.price?.from ?? '' });
  const unit = select(['second', 'image', 'video', 'M tokens'], cur?.unit || (m.tasks.some((t) => t.includes('video')) ? 'second' : 'image'));
  const note = h('input', { placeholder: 'e.g. 1080p price from my console' });
  let close;
  close = sheet(`Price: ${m.name}`, h('div', {},
    h('p', { class: 'small muted' }, `iCreat listed: ${m.price ? `$${m.price.listed ?? '?'} list, from $${m.price.from ?? '?'} per ${m.price.unit}` : 'no price found on the pricing page'}. Your override is used for estimates instead.`),
    h('div', { class: 'grid g2' }, field('Price (USD)', price), field('Unit', unit)), field('Note', note),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: async (e) => guard(e.target, async () => { await api('PUT', `/api/pricing/${encodeURIComponent(m.id)}`, { price: Number(price.value), unit: unit.value, note: note.value }); await loadOverrides(true); toast('Price saved', 'ok'); close(); window.dispatchEvent(new Event('afd:refresh')); }) }, 'Save'),
      cur?.source === 'override' ? h('button', { class: 'btn danger', onclick: async () => { await api('DELETE', `/api/pricing/${encodeURIComponent(m.id)}`); await loadOverrides(true); close(); window.dispatchEvent(new Event('afd:refresh')); } }, 'Remove override') : null)));
}

export async function modelsView() {
  await loadOverrides().catch(() => ({}));
  const cat = await loadCatalog();
  const { directors } = await loadDirectors();
  const q = h('input', { placeholder: 'Search models, providers, IDs' });
  const task = select([['', 'All image and video tasks'], ['language', 'Director (language) models'], ...TASKS.map((t) => [t, t])], '');
  const status = select([['', 'Any status'], ['verified', 'Verified'], ['documented', 'Documented, not tested'], ['experimental', 'Experimental'], ['unavailable', 'Unavailable']], '');
  const more = h('button', { class: 'btn block', style: { marginTop: '12px' } }, 'Show more');
  let shown = 12;
  more.onclick = () => { shown += 12; cards(true); };
  const spicy = h('input', { type: 'checkbox' });
  const grid = h('div', { class: 'grid auto' });
  const cards = (keep) => {
    if (keep !== true) shown = 12;
    const term = q.value.toLowerCase();
    const langCards = task.value === 'language' && !status.value ? directors.filter((d) => (!spicy.checked || /spicy/i.test(d.label + d.model_id)) && `${d.label} ${d.model_id} ${d.provider}`.toLowerCase().includes(term)).map((d) =>
      h('div', { class: 'card' }, h('h3', {}, d.label), h('div', { class: 'mono faint' }, d.model_id),
        h('div', { class: 'row', style: { margin: '6px 0' } }, chip('language'), chip(d.status || 'untested'), d.provider ? chip(d.provider) : null),
        h('dl', { class: 'kv' }, h('dt', {}, 'API'), h('dd', {}, d.protocol === 'anthropic' ? '/v1/messages (Anthropic format)' : '/v1/chat/completions'),
          h('dt', {}, 'Tool calling'), h('dd', {}, d.caps?.tools === true ? 'yes' : d.caps?.tools === false ? 'no' : 'not documented'),
          h('dt', {}, 'Structured output'), h('dd', {}, d.caps?.json === true ? 'yes' : d.caps?.json === false ? 'no' : 'not documented'),
          h('dt', {}, 'Context'), h('dd', {}, d.caps?.context ? `${Math.round(d.caps.context / 1000)}K tokens` : 'not stated'),
          h('dt', {}, 'Price'), h('dd', {}, d.price || 'unavailable')),
        d.docs ? h('a', { class: 'tiny', href: d.docs, target: '_blank', rel: 'noopener' }, 'Docs ↗') : null)) : [];
    const media = cat.models.filter((m) => (!task.value || m.tasks.includes(task.value)) && (!status.value || m.verification === status.value) && (!spicy.checked || m.spicy)
      && `${m.name} ${m.id} ${m.provider}`.toLowerCase().includes(term));
    count.textContent = `${media.length} model${media.length === 1 ? '' : 's'} match`;
    more.classList.toggle('hide', media.length <= shown);
    if (task.value === 'language') { count.textContent = `${langCards.length} Director models`; more.classList.add('hide'); grid.replaceChildren(...langCards); return; }
    grid.replaceChildren(...media.slice(0, shown).map((m) => h('div', { class: 'card' },
      h('div', { class: 'row between nowrap' }, h('h3', { style: { margin: 0, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } }, m.name), verifyChip(m.verification)),
      h('div', { class: 'small muted', style: { margin: '4px 0 6px' } }, `${m.provider} · ${m.tasks.join(', ')}`),
      h('div', { class: 'row', style: { marginBottom: '6px' } }, chip(priceShort(m), 'gold'), m.spicy ? chip('Spicy', 'spicy') : null,
        m.check?.successes ? chip(`${m.check.successes} ok · ${m.check.failures || 0} failed`, 'ok') : null),
      h('details', {}, h('summary', {}, 'Capabilities, price and ID'), h('div', { class: 'mono faint', style: { margin: '6px 0' } }, m.id), h('dl', { class: 'kv' },
        h('dt', {}, 'Tasks'), h('dd', {}, m.tasks.join(', ')),
        m.controls?.aspects?.length ? [h('dt', {}, 'Aspect ratios'), h('dd', {}, m.controls.aspects.join(' '))] : null,
        m.controls?.sizes?.length ? [h('dt', {}, 'Sizes'), h('dd', {}, m.controls.sizes.join(' '))] : null,
        m.controls?.qualities?.length ? [h('dt', {}, 'Quality'), h('dd', {}, m.controls.qualities.join(' '))] : null,
        h('dt', {}, 'Format source'), h('dd', {}, m.source || 'not documented'),
        m.controls?.resolutions ? [h('dt', {}, 'Resolution'), h('dd', {}, m.controls.resolutions.join(' '))] : null,
        m.controls?.duration ? [h('dt', {}, 'Duration'), h('dd', {}, m.controls.duration.fixed ? `${m.controls.duration.fixed} s fixed` : m.controls.duration.undocumented ? 'range not documented' : `${m.controls.duration.min}–${m.controls.duration.max} s${m.controls.duration.allowAuto ? ' or auto' : ''}`)] : null,
        m.controls ? [h('dt', {}, 'First / last frame'), h('dd', {}, `${m.controls.firstFrame ? 'yes' : 'no'} / ${m.controls.lastFrame ? 'yes' : 'no'}`)] : null,
        m.controls ? [h('dt', {}, 'References'), h('dd', {}, `${m.controls.maxRefs || 0}${m.controls.firstFrame ? ' + first frame' : ''}${m.controls.lastFrame ? ' + last frame' : ''}`)] : null,
        m.controls?.audio ? [h('dt', {}, 'Audio'), h('dd', {}, 'native audio option')] : null,
        h('dt', {}, 'Price'), h('dd', {}, m.priceTable?.table ? Object.entries(m.priceTable.table).map(([k, v]) => `${k}: $${v}`).join(' · ') + ` per ${m.priceTable.unit}` : m.priceTable?.amount != null ? `$${m.priceTable.amount}/${m.priceTable.unit}` : '',
          m.price ? h('div', { class: 'tiny faint' }, `Pricing page: $${m.price.listed ?? '?'} list, from $${m.price.from ?? '?'} per ${m.price.unit} (${m.price.date})`) : null,
          !m.priceTable && !m.price ? 'unavailable' : null),
        h('dt', {}, 'Live test'), h('dd', {}, m.check?.successes ? `succeeded ${m.check.successes}× (last ${ago(m.check.last_success_at)})` : m.check?.failures ? `failed ${m.check.failures}×: ${m.check.last_error || ''}` : 'not yet verified with a real request'))),
      m.notes ? h('div', { class: 'tiny', style: { color: 'var(--warn)', marginTop: '6px' } }, m.notes) : null,
      h('details', { style: { marginTop: '6px' } }, h('summary', {}, 'Prompt guide'), h('div', { class: 'small muted' }, m.playbook)),
      h('div', { class: 'row', style: { marginTop: '8px' } }, h('a', { class: 'btn sm', href: m.docs, target: '_blank', rel: 'noopener' }, 'Docs ↗'),
        h('button', { class: 'btn sm ghost', onclick: () => editPrice(m) }, 'Edit price'),
        m.verification !== 'unavailable' ? h('a', { class: 'btn sm primary', href: m.tasks.some((t) => t.includes('video')) ? '#/movie' : '#/picture', onclick: () => sessionStorage.setItem(`afd.model.${m.tasks.some((t) => t.includes('video')) ? 'video' : 'image'}`, m.id) }, 'Use') : null))));
  };
  const count = h('div', { class: 'tiny muted', style: { marginTop: '8px' } });
  for (const el of [q, task, status, spicy]) el.addEventListener('input', cards);
  for (const el of [task, status, spicy]) el.addEventListener('change', cards);
  cards();
  const counts = ['verified', 'documented', 'experimental', 'unavailable'].map((s) => `${cat.models.filter((m) => m.verification === s).length} ${s}`).join(' · ');
  return h('div', {}, await header('Model Library', `${cat.models.length} image and video models (${counts}) + ${directors.length} Director models`),
    h('div', { class: 'card', style: { marginBottom: '12px' } }, h('div', { class: 'small muted' }, `Source: ${cat.source} Last synced ${cat.synced}. Verified: a real generation succeeded in this Studio. Documented: the request format is documented by iCreat, not yet tested here. Experimental: part of the format is undocumented. Unavailable: listed by iCreat but not integrated.`),
      h('div', { class: 'search', style: { marginTop: '10px' } }, q), h('div', { class: 'grid g2', style: { marginTop: '8px' } }, task, status), h('label', { class: 'toggle spicy', style: { marginTop: '10px' } }, spicy, 'Spicy models only'), count),
    grid, more);
}

// ---------- Asset Library ----------
function useAs(asset) {
  const chars = state.characters || [];
  const charSel = select(chars.map((c) => [c.id, c.name]), chars[0]?.id);
  const role = select(['face', 'front', 'three_quarter', 'profile_left', 'profile_right', 'full_body', 'back', 'outfit', 'style'], 'face');
  sheet('Use this image', h('div', { class: 'stack' },
    h('img', { src: asset.url, style: { width: '100%', borderRadius: '10px', maxHeight: '40vh', objectFit: 'contain' } }),
    chars.length ? h('div', { class: 'card' }, h('h3', {}, 'As a character reference'), h('div', { class: 'grid g2' }, field('Character', charSel), field('Role', role)),
      h('button', { class: 'btn sm primary', onclick: async (e) => guard(e.target, async () => { await api('POST', `/api/characters/${charSel.value}/refs`, { role: role.value, url: asset.url, media_key: asset.media_key }); toast('Added to the character', 'ok'); }) }, 'Add reference')) : h('p', { class: 'small muted' }, 'Create a character in Character Lab to use images as references.'),
    h('button', { class: 'btn', onclick: () => { sessionStorage.setItem('afd.firstFrame', asset.url); location.hash = '#/movie'; } }, 'As first frame in Video Studio'),
    h('button', { class: 'btn', onclick: () => { sessionStorage.setItem('afd.firstFrame', asset.url); location.hash = '#/project/episodes'; toast('Open a clip and choose this image as its first frame'); } }, 'For an episode clip')));
}

export async function assetsView() {
  const b = await loadProject().catch(() => null);
  state.characters = (await api('GET', '/api/characters')).characters;
  const q = h('input', { placeholder: 'Search prompts, models, projects, characters' });
  const kind = select([['', 'All types'], ['image', 'Images'], ['video', 'Videos'], ['episode', 'Final episodes'], ['frame', 'Frames'], ['audio', 'Audio'], ['export', 'Timeline exports']], '');
  const source = select([['', 'All sources'], ['generated', 'Generated'], ['uploaded', 'Uploaded'], ['reference', 'Character references']], '');
  const scope = select([['', 'All projects'], ...(b ? [[b.project.id, `This project: ${b.project.title}`]] : [])], '');
  const grid = h('div', { class: 'grid thumbs' });
  const count = h('div', { class: 'tiny muted' });
  const load = async () => {
    const p = new URLSearchParams({ q: q.value, kind: kind.value, source: source.value, project: scope.value });
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    const { assets, references } = await api('GET', `/api/assets?${p}`);
    count.textContent = `${assets.length} media · ${references.length} character references`;
    grid.replaceChildren(
      ...assets.map((a) => h('div', {},
        a.kind === 'audio' ? h('audio', { src: a.url, controls: true, style: { width: '100%' } }) : h('div', { onclick: () => viewFull({ ...a, meta: JSON.parse(a.meta || '{}') }), style: { cursor: 'pointer' } }, mediaEl(a)),
        h('div', { class: 'tiny muted', style: { marginTop: '4px' } }, `${a.kind} · ${a.project_title || 'No project'}`),
        h('div', { class: 'tiny faint' }, `${a.model_id || 'upload'} · ${ago(a.created_at)}${a.cost_usd != null ? ` · ${fmtCost(a.cost_usd)}` : ''}`),
        h('div', { class: 'row', style: { marginTop: '4px' } }, h('a', { class: 'btn sm', href: dl(a.url), download: '' }, '⬇'),
          ['image', 'frame'].includes(a.kind) ? h('button', { class: 'btn sm', onclick: () => useAs(a) }, 'Use as…') : null))),
      ...references.map((r) => h('div', {}, h('img', { src: r.url, style: { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: '10px' } }),
        h('div', { class: 'tiny muted' }, `${r.character} · ${r.role}`), h('a', { class: 'btn sm', href: dl(r.url), download: '' }, '⬇'))));
  };
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(load, 300); });
  for (const el of [kind, source, scope]) el.addEventListener('change', load);
  await load();
  return h('div', {}, await header('Asset Library', 'Everything generated or uploaded, stored in your Studio'),
    h('div', { class: 'card', style: { marginBottom: '12px' } }, q, h('div', { class: 'grid g3', style: { marginTop: '8px' } }, kind, source, scope), count), grid);
}

// ---------- Character Lab ----------
const SLOTS = [['face', 'Face close-up'], ['front', 'Front view'], ['three_quarter', 'Three-quarter'], ['profile_left', 'Left profile'], ['profile_right', 'Right profile'], ['full_body', 'Full body'], ['back', 'Back view'], ['outfit', 'Outfit'], ['style', 'Style']];
const TRAITS = ['hair', 'skin', 'body', 'wardrobe', 'accessories', 'distinguishing', 'voice'];

// Guided checklist: what a character needs before it gives consistent results.
function readiness(ch) {
  const has = (roles) => ch.refs.some((r) => roles.includes(r.role));
  const approved = ch.refs.some((r) => r.approved && ['face', 'front'].includes(r.role));
  const steps = [
    ['Identity described', Boolean(ch.description)],
    ['Face close-up', has(['face'])],
    ['Front view', has(['front'])],
    ['Full body', has(['full_body'])],
    ['A face or front image approved', approved],
    ['Identity locked', ch.locked],
  ];
  const done = steps.filter((x) => x[1]).length;
  const face = ch.refs.find((r) => r.approved && ['face', 'front'].includes(r.role)) || ch.refs.find((r) => ['face', 'front'].includes(r.role));
  return h('div', { class: 'card flat' },
    h('div', { class: 'row between' }, h('b', {}, `Ready for production: ${done}/${steps.length}`), h('div', { class: 'progress', style: { flex: '1', maxWidth: '160px' } }, h('i', { style: { width: `${Math.round((done / steps.length) * 100)}%` } }))),
    h('div', { class: 'chips wrap', style: { marginTop: '8px' } }, steps.map(([l, ok]) => h('span', { class: `chip ${ok ? 'ok' : ''}` }, `${ok ? '✓' : '○'} ${l}`))),
    face ? h('div', { class: 'row', style: { marginTop: '10px' } },
      h('button', { class: 'btn sm', onclick: () => { sessionStorage.setItem('afd.reference', face.url); location.hash = '#/picture'; } }, 'Use in Picture Maker'),
      h('button', { class: 'btn sm', onclick: () => { sessionStorage.setItem('afd.firstFrame', face.url); location.hash = '#/movie'; } }, 'Use in Movie Maker')) : null);
}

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
      ch ? readiness(ch) : null,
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

export async function charactersView({ rerender, projectOnly }) {
  const { characters: all } = await api('GET', '/api/characters');
  state.characters = all;
  const b = await loadProject().catch(() => null);
  const characters = projectOnly && b ? all.filter((c) => c.projects.includes(b.project.id)) : all;
  const q = h('input', { type: 'search', placeholder: 'Search characters' });
  const card = (c) => {
    const face = c.refs.find((r) => r.role === 'face' && r.approved) || c.refs.find((r) => r.role === 'face') || c.refs[0];
    const approved = c.refs.filter((r) => r.approved).length;
    return h('button', { type: 'button', class: 'mcard', 'data-name': c.name.toLowerCase(), onclick: () => editCharacter(c, rerender) },
      h('div', { class: 'thumb' }, face ? h('img', { src: face.url, loading: 'lazy', alt: '' }) : h('div', { class: 'placeholder', style: { height: '100%', borderRadius: 0 } }, 'No reference yet'),
        c.locked ? h('span', { class: 'chip state gold', style: { background: 'rgba(0,0,0,.7)' } }, '🔒 identity') : null),
      h('div', { class: 'meta' }, h('div', { class: 't' }, h('b', {}, c.name)),
        h('div', { class: 's' }, `${c.refs.length} refs · ${approved} approved · v${c.version}`),
        h('div', { class: 's' }, b && c.projects.includes(b.project.id) ? 'In this project' : `${c.projects.length} project(s)`)));
  };
  const grid = h('div', { class: 'mgrid' }, characters.map(card));
  q.addEventListener('input', () => { const t = q.value.toLowerCase(); grid.querySelectorAll('.mcard').forEach((el) => el.classList.toggle('hide', !el.dataset.name.includes(t))); });
  const add = h('button', { class: 'btn sm primary', onclick: () => editCharacter(null, rerender) }, '+ New character');
  const head = projectOnly
    ? h('div', { class: 'row between', style: { marginBottom: '12px' } }, h('div', { class: 'small muted' }, 'Characters linked to this project. The Director and every generation use their approved references.'), h('div', { class: 'row' }, h('a', { class: 'btn sm', href: '#/characters' }, 'All characters'), add))
    : await header('Character Maker', 'Build consistent characters: identity, references, outfits and versions', [add]);
  return h('div', {}, head,
    characters.length > 8 ? h('div', { class: 'search', style: { marginBottom: '12px' } }, q) : null,
    characters.length ? grid : h('div', { class: 'empty' }, h('b', {}, projectOnly ? 'No characters in this project yet' : 'No characters yet'),
      projectOnly ? 'Open a character in Character Maker and add it to this project, or let the Director cast the film.' : 'Create one step by step: describe the identity, add a face photo, then fill the other views.', h('div', {}, h('button', { class: 'btn primary', onclick: () => editCharacter(null, rerender) }, '+ New character'))));
}
export const characterMakerView = (ctx) => charactersView(ctx);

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
      h('button', { class: 'btn sm ghost danger', onclick: async () => { if (!(await confirmBox(`Hide ${d.label}?`))) return; await api('POST', '/api/directors/hide', { model_id: d.model_id }); rerender(); } }, 'Hide'))));
  const discoverOut = h('div', { class: 'small muted' });
  const dirSearch = h('input', { type: 'search', placeholder: 'Search Directors' });
  const dirList = h('div', { class: 'list' });
  const dirMore = h('button', { class: 'btn sm block', style: { marginTop: '8px' } }, 'Show more');
  let dirShown = 10;
  const drawDirs = () => {
    const t = dirSearch.value.toLowerCase();
    const match = rows.filter((r, i) => `${directors[i].label} ${directors[i].model_id} ${directors[i].provider}`.toLowerCase().includes(t));
    dirList.replaceChildren(...match.slice(0, dirShown));
    dirMore.classList.toggle('hide', match.length <= dirShown);
    dirMore.textContent = `Show more (${match.length - dirShown} left)`;
  };
  dirSearch.addEventListener('input', () => { dirShown = 10; drawDirs(); });
  dirMore.onclick = () => { dirShown += 10; drawDirs(); };
  drawDirs();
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
        h('a', { class: 'btn sm', href: '#/settings/instructions', style: { marginBottom: '8px' } }, '✎ Edit Director instructions'),
        h('p', { class: 'small muted' }, 'Each project chooses its own Director. Capabilities start unknown; "Test" measures tool calling and JSON output with tiny requests. Directors with tool calling get structured actions through tools, JSON-mode models through response_format, and others through validated text.'),
        directors.length > 10 ? h('div', { class: 'search', style: { margin: '8px 0' } }, dirSearch) : null,
        dirList, dirMore)));
}
