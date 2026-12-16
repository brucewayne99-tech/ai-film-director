import { h, state, api, loadProject, loadDirectors, chip } from '../core.js';

export async function header(title, subtitle, actions = []) {
  const b = await loadProject().catch(() => null);
  return h('div', { class: 'top' },
    h('div', { class: 'proj' }, h('div', {}, h('h1', {}, title), subtitle && h('div', { class: 'small muted' }, subtitle))),
    h('div', { class: 'row' },
      b ? h('a', { class: 'chip gold', href: '#/projects', title: 'Change project' }, '🎬 ', b.project.title) : h('a', { class: 'chip warn', href: '#/projects' }, 'No project selected'),
      b?.project.spicy ? chip('Spicy', 'spicy') : null,
      ...actions));
}

export function needProject() {
  return h('div', { class: 'empty' }, h('b', {}, 'Open or create a project first'), 'Projects keep the script, characters, shots and media together across your devices.', h('div', { style: { marginTop: '12px' } }, h('a', { class: 'btn primary', href: '#/projects' }, 'Go to Projects')));
}

export function setupWarnings() {
  const hl = state.health;
  if (!hl) return null;
  const items = [];
  if (!hl.secrets) items.push('Secrets ICREAT_API_KEY and APP_PASSWORD are missing in Cloudflare.');
  if (!hl.database) items.push('The D1 database (binding DB) is not connected, so projects cannot be saved.');
  if (!hl.media) items.push('The R2 bucket (binding MEDIA) is not connected, so uploads and media copies are off.');
  if (!items.length) return null;
  return h('div', { class: 'card', style: { borderColor: '#5a4613' } }, h('h3', {}, 'Setup needed'), h('ul', { class: 'small muted' }, items.map((i) => h('li', {}, i))), h('div', { class: 'tiny faint' }, 'See README → Cloudflare setup.'));
}

export async function directorLabel(modelId) {
  const { directors, default: def } = await loadDirectors();
  const d = directors.find((x) => x.model_id === (modelId || def));
  return d ? `${d.label}` : modelId || def;
}

export const shotTitle = (s, i) => `${s.data.id || `Shot ${i + 1}`}${s.data.seconds ? ` · ${s.data.seconds}s` : ''}`;
export const assetById = (b, id) => b?.assets.find((a) => a.id === id) || null;
export { api };
