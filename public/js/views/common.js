import { h, state, api, loadProject, loadDirectors, chip, guard, sheet, pageHead } from '../core.js';

export async function header(title, subtitle, actions = []) {
  if (state.inWorkspace) return actions.length || subtitle ? h('div', { class: 'row between', style: { marginBottom: '12px' } }, subtitle ? h('div', { class: 'small muted', style: { minWidth: 0 } }, subtitle) : h('span'), h('div', { class: 'row' }, ...actions)) : null;
  const b = await loadProject().catch(() => null);
  return pageHead(title, subtitle, [
    b ? h('a', { class: 'chip gold', href: '#/project/plan', title: 'Open project' }, '🎬 ', b.project.title) : h('a', { class: 'chip warn', href: '#/projects' }, 'No project'),
    b?.project.spicy ? chip('Spicy', 'spicy') : null, ...actions].filter(Boolean));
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

// Free storage diagnosis for a job whose file could not be saved. Never submits a generation.
export function diagnoseButton(jobId, after) {
  const btn = h('button', { class: 'btn sm' }, 'Diagnose');
  btn.onclick = () => guard(btn, async () => {
    const { report, job } = await api('POST', `/api/jobs/${jobId}/diagnose`, {});
    const rows = report.attempts.map((a) => h('div', { class: 'card', style: { padding: '8px', marginBottom: '6px' } },
      h('div', { class: 'row between' }, h('b', { class: 'small' }, `Output ${a.output} · ${a.link} · ${a.variant}`), chip(a.status ? `HTTP ${a.status}` : 'no answer', a.status >= 200 && a.status < 300 ? 'ok' : 'err')),
      h('div', { class: 'tiny muted' }, `Host ${a.final_host || a.host}${a.location ? ` → redirects to ${a.location}` : ''} · ${a.content_type || 'no content type'} · ${a.ms} ms`),
      a.link_expires_at ? h('div', { class: 'tiny muted' }, `Link expiry inside the URL: ${new Date(a.link_expires_at).toLocaleString()}`) : null,
      a.body_snippet || a.error ? h('div', { class: 'tiny mono', style: { wordBreak: 'break-word' } }, a.body_snippet || a.error) : null));
    sheet('Download diagnosis', h('div', {},
      h('p', { class: 'small' }, report.summary),
      h('p', { class: 'tiny muted' }, `Task ${report.taskId} · iCreat status ${report.providerStatus ?? 'unknown'} · No generation was submitted and nothing was charged.`),
      rows,
      h('details', {}, h('summary', { class: 'small' }, 'Raw iCreat result'), h('pre', { class: 'tiny mono', style: { whiteSpace: 'pre-wrap', wordBreak: 'break-all' } }, JSON.stringify(report.rawResult, null, 2)))));
    after?.(job);
  });
  return btn;
}
