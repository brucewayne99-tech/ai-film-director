import { h, state, api, toast, guard, field, select, loadProject, loadDirectors, chip, sheet, filePicker, confirmBox } from '../core.js';
import { header } from './common.js';

// Editor for Director instructions. Each scope stores only what you changed; everything else is inherited.
const SCOPE_LABEL = { shared: 'All Directors (shared)', director: 'One Director', project: 'This project', 'project-director': 'This project + one Director' };

const sourceChip = (src, scope) => src === 'default' ? chip('Default', '') : src === scope ? chip('Custom here', 'gold') : chip(`Inherited: ${src.replace('project:', 'project ').replace('|', ' + ')}`, 'ok');

export async function instructionsView({ rerender }) {
  const b = await loadProject().catch(() => null);
  const { directors, default: def } = await loadDirectors();
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const kind = params.get('k') || 'shared';
  const modelId = params.get('m') || b?.project.director_model || def;
  const scope = kind === 'shared' ? 'shared' : kind === 'director' ? `director:${modelId}` : kind === 'project' ? `project:${b?.project.id}` : `project:${b?.project.id}|director:${modelId}`;
  const needsProject = kind.startsWith('project') && !b;
  const go = (k, m) => { location.hash = `#/settings/instructions?k=${k}${m ? `&m=${encodeURIComponent(m)}` : ''}`; };

  const scopeBar = h('div', { class: 'card' },
    h('div', { class: 'seg', style: { marginBottom: '10px' } }, Object.entries(SCOPE_LABEL).map(([k, l]) => h('button', { class: k === kind ? 'on' : '', disabled: k.startsWith('project') && !b, onclick: () => go(k, modelId) }, l))),
    kind.includes('director') ? field('Director', select(directors.map((d) => [d.model_id, d.label]), modelId, { onchange: (e) => go(kind, e.target.value) })) : null,
    h('div', { class: 'tiny muted' }, 'Layers apply in order: Defaults → All Directors → One Director → This project → This project + Director. A layer only stores what you change in it.'));
  if (needsProject) return h('div', {}, await header('Director Instructions', 'Control how each Director thinks and writes'), scopeBar, h('div', { class: 'empty' }, 'Open a project to edit project instructions.'));

  // What this scope inherits (everything above it) and what it stores itself.
  const ctxProject = kind.startsWith('project') ? b.project.id : '';
  const ctxModel = kind.includes('director') ? modelId : '';
  const data = await api('GET', `/api/director-config?scope=${encodeURIComponent(scope)}&project=${ctxProject}&model=${encodeURIComponent(ctxModel)}`);
  const own = data.custom;
  const ownIds = new Set((own?.sections || []).map((s) => s.id));
  const sections = data.effective.sections.map((s) => ({ ...s, dirty: false, own: ownIds.has(s.id) }));
  let spicy = { text: data.effective.spicy, source: data.effective.spicySource, dirty: false, own: own?.spicy != null };
  const list = h('div', { class: 'stack' });

  const drawSections = () => list.replaceChildren(...sections.map((s, i) => {
    const title = h('input', { value: s.title, oninput: () => { s.title = title.value; s.dirty = true; } });
    const text = h('textarea', { style: { minHeight: '110px' }, oninput: () => { s.text = text.value; s.dirty = true; } }, s.text);
    const enabled = h('input', { type: 'checkbox', checked: s.enabled !== false, onchange: () => { s.enabled = enabled.checked; s.dirty = true; } });
    return h('details', { class: 'card', open: s.dirty || !s.title, style: { borderColor: s.own || s.dirty ? '#5c4720' : '' } },
      h('summary', { class: 'row between nowrap', style: { color: 'var(--text)' } }, h('b', { style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, s.title || 'Untitled'), h('span', { class: 'row nowrap', style: { gap: '6px' } }, s.enabled === false ? chip('off', 'err') : null, sourceChip(s.dirty ? scope : s.source, scope))),
      h('div', { class: 'row between', style: { margin: '8px 0' } }, h('span', { class: 'tiny faint' }, 'Edit, switch off or reset this section.'),
        h('div', { class: 'row' }, h('label', { class: 'row small' }, enabled, 'On'),
          s.own ? h('button', { class: 'btn sm ghost', onclick: () => { sections[i] = { ...s, removeHere: true }; save(); } }, 'Reset to inherited') : null,
          !DEFAULT_IDS.has(s.id) && s.source === scope ? h('button', { class: 'btn sm ghost danger', onclick: () => { sections.splice(i, 1); save(true); } }, 'Delete') : null)),
      field('Section title', title), field('Instructions', text));
  }));
  const DEFAULT_IDS = new Set(data.defaults.sections.map((s) => s.id));

  const spicyText = h('textarea', { style: { minHeight: '100px' }, oninput: () => { spicy.text = spicyText.value; spicy.dirty = true; } }, spicy.text);
  const spicyCard = () => h('div', { class: 'card', style: { borderColor: '#5b2347' } },
    h('div', { class: 'row between' }, h('h2', { style: { margin: 0, color: 'var(--spicy)' } }, 'Spicy Mode instructions'), sourceChip(spicy.own ? scope : spicy.source, scope)),
    h('p', { class: 'tiny muted' }, 'Sent to the Director only when Spicy Mode is on for the project. Each Director (or project + Director) can have its own text. The selected iCreat model still applies its own content policy.'),
    spicyText, spicy.own ? h('button', { class: 'btn sm ghost', style: { marginTop: '6px' }, onclick: () => { spicy = { ...spicy, removeHere: true }; save(); } }, 'Reset to inherited') : null);

  async function save(force) {
    const keep = sections.filter((s) => !s.removeHere && (s.own || s.dirty || (force && s.source === scope)))
      .map(({ id, title, text, enabled }) => ({ id, title, text, enabled: enabled !== false }));
    const spicyValue = spicy.removeHere ? null : (spicy.dirty || spicy.own) ? spicy.text : null;
    if (!keep.length && spicyValue == null) await api('DELETE', `/api/director-config?scope=${encodeURIComponent(scope)}`);
    else await api('PUT', '/api/director-config', { scope, sections: keep, spicy: spicyValue });
    toast('Instructions saved', 'ok'); rerender();
  }

  const addBtn = h('button', { class: 'btn sm', onclick: () => { sections.push({ id: `custom-${Date.now().toString(36)}`, title: 'New section', text: '', enabled: true, source: scope, own: false, dirty: true }); drawSections(); } }, '+ Add section');
  const saveBtn = h('button', { class: 'btn primary' }, 'Save changes');
  saveBtn.onclick = () => guard(saveBtn, () => save());
  const resetAll = h('button', { class: 'btn sm danger', disabled: !own, onclick: async () => { if (!(await confirmBox(`Remove every custom instruction in "${SCOPE_LABEL[kind]}"?`))) return; await api('DELETE', `/api/director-config?scope=${encodeURIComponent(scope)}`); toast('Reset'); rerender(); } }, 'Reset this layer');
  const exportBtn = h('button', { class: 'btn sm', onclick: async () => {
    const data2 = await api('GET', '/api/director-config/export');
    const url = URL.createObjectURL(new Blob([JSON.stringify(data2, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'director-instructions.json' }).click();
  } }, '⬇ Export all');
  const importBtn = filePicker('application/json,.json', async (f) => {
    try { const r = await api('POST', '/api/director-config/import', JSON.parse(await f.text())); toast(`Imported ${r.imported} configuration(s)`, 'ok'); rerender(); }
    catch (e) { toast(e.message, 'err'); }
  }, '⬆ Import');
  const preview = h('button', { class: 'btn sm', onclick: () => {
    const text = [...sections.filter((s) => s.enabled !== false && s.text.trim()).map((s) => `## ${s.title}\n${s.text}`), `## Fixed rule\n${data.locked.map((r) => `- ${r}`).join('\n')}`, '## Output format\n(the action contract)'].join('\n\n');
    sheet('Final instructions sent to the Director', h('pre', { class: 'mono', style: { whiteSpace: 'pre-wrap' } }, text));
  } }, 'Preview final text');

  drawSections();
  return h('div', {}, await header('Director Instructions', 'Full control over how each Director thinks and writes'),
    h('div', { class: 'split' },
      h('div', { class: 'stack' }, scopeBar,
        h('div', { class: 'card' }, h('h2', {}, 'Fixed rule'), h('p', { class: 'tiny muted' }, 'Always included. Every other instruction is editable below.'),
          h('ul', { class: 'small' }, data.locked.map((r) => h('li', {}, r)))),
        h('div', { class: 'card' }, h('div', { class: 'row' }, exportBtn, importBtn, preview, resetAll),
          data.effective.updateAvailable ? h('p', { class: 'tiny', style: { color: 'var(--warn)' } }, 'The app has newer default instructions. Your custom text is unchanged; reset a section to adopt the new default.') : null)),
      h('div', { class: 'stack' }, spicyCard(), list, h('div', { class: 'row' }, addBtn, saveBtn))));
}
