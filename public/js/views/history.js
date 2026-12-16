import { h, api, toast, guard, pageHead, segmented, mediaCard, openViewer, chip, ago, fmtCost, watchJob, PENDING, isVideoAsset } from '../core.js';
import { diagnoseButton } from './common.js';

const STATE = {
  completed: { label: 'Done', kind: 'ok' }, store_failed: { label: 'Not saved', kind: 'err' }, failed: { label: 'Failed', kind: 'err' }, cancelled: { label: 'Cancelled', kind: 'err' },
  unknown: { label: 'Unknown', kind: 'warn' }, submitted: { label: 'Generating', kind: 'gold' }, processing: { label: 'Generating', kind: 'gold' }, storing: { label: 'Saving', kind: 'gold' }, queued: { label: 'Queued', kind: '' },
};

function reuse(item) {
  sessionStorage.setItem(`afd.reuse.${item.task_type}`, JSON.stringify({ prompt: item.input?.prompt || '', model: item.model_id }));
  location.hash = item.task_type === 'video' ? '#/movie' : '#/picture';
}

function details(item) {
  const input = { ...(item.input || {}) };
  const prompt = input.prompt; delete input.prompt;
  return h('div', { class: 'stack-sm' },
    h('div', { class: 'row' }, chip(STATE[item.status]?.label || item.status, STATE[item.status]?.kind), chip(item.model_name), item.mode === 'director' ? chip('Director mode', 'gold') : chip('Manual')),
    h('dl', { class: 'kv' },
      h('dt', {}, 'Created'), h('dd', {}, new Date(item.created_at).toLocaleString()),
      h('dt', {}, 'Cost'), h('dd', {}, item.cost_usd != null ? `${fmtCost(item.cost_usd)} (returned by iCreat)` : item.estimate_usd != null ? `≈ ${fmtCost(item.estimate_usd)} estimated` : 'not reported'),
      item.project_title ? [h('dt', {}, 'Project'), h('dd', {}, item.project_title)] : null,
      item.episode_title ? [h('dt', {}, 'Episode'), h('dd', {}, `${item.episode_number ? `${item.episode_number}. ` : ''}${item.episode_title}${item.clip_position != null ? ` · clip ${item.clip_position + 1}` : ''}`)] : null,
      h('dt', {}, 'Task'), h('dd', { class: 'mono' }, item.provider_task_id || 'not submitted'),
      item.error ? [h('dt', {}, 'Message'), h('dd', { class: 'small' }, item.error)] : null),
    prompt ? h('div', {}, h('label', { class: 'f' }, 'Prompt'), h('div', { class: 'small', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, prompt)) : null,
    Object.keys(input).length ? h('details', {}, h('summary', {}, 'All settings'), h('pre', { class: 'mono', style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(input, null, 2))) : null);
}

function openItem(item, asset, reload) {
  const extra = [
    h('button', { class: 'btn sm', onclick: () => reuse(item) }, '↺ Reuse prompt'),
    (close) => h('button', { class: 'btn sm', onclick: async () => { await api('PATCH', `/api/assets/${asset.id}`, { favorite: !asset.favorite }); asset.favorite = asset.favorite ? 0 : 1; toast(asset.favorite ? 'Added to favorites' : 'Removed from favorites', 'ok'); close(); reload(); } }, asset.favorite ? '★ Favorite' : '☆ Favorite'),
    (close) => h('button', { class: 'btn sm ghost', onclick: async () => { await api('PATCH', `/api/assets/${asset.id}`, { hidden: true }); close(); reload(); toast('Hidden from History. The file is kept and can be restored from "Hidden".'); } }, 'Hide'),
  ];
  openViewer(asset, { title: item.model_name, info: details(item), extra });
}

function failedSheet(item, reload) {
  const retry = h('button', { class: 'btn sm primary' }, 'Retry download (free)');
  retry.onclick = () => guard(retry, async () => {
    const r = await api('POST', `/api/jobs/${item.id}/store`, {});
    toast(r.job.status === 'completed' ? 'Saved to your Studio' : `Still not saved: ${r.job.error || r.job.status}`, r.job.status === 'completed' ? 'ok' : 'err');
    reload();
  });
  const refresh = h('button', { class: 'btn sm' }, 'Check status');
  refresh.onclick = () => guard(refresh, async () => { const r = await api('POST', `/api/jobs/${item.id}/refresh`, {}); toast(`Status: ${r.job.status}`); reload(); });
  const bg = h('div', { class: 'stack' }, details(item),
    item.status === 'store_failed' ? h('p', { class: 'small muted' }, 'iCreat finished this generation, but the file could not be copied into your Studio. Retrying the download and diagnosing are free: no new generation is submitted.') : null,
    item.status === 'unknown' ? h('p', { class: 'small muted' }, 'The request may or may not have reached iCreat. It was not resent, to avoid paying twice.') : null,
    h('div', { class: 'row' }, item.status === 'store_failed' ? retry : null, item.status === 'store_failed' ? diagnoseButton(item.id, reload) : null,
      PENDING.includes(item.status) || item.status === 'unknown' ? refresh : null,
      item.input?.prompt ? h('button', { class: 'btn sm ghost', onclick: () => reuse(item) }, '↺ Reuse prompt') : null));
  import('../core.js').then(({ sheet }) => sheet(item.model_name, bg));
}

// Reusable paged grid of generations. Returns { el, reload, setFilter }.
export function historyGrid(initial = {}) {
  const filter = { limit: 24, ...initial };
  const grid = h('div', { class: 'mgrid' });
  const more = h('button', { class: 'btn block', style: { marginTop: '12px' } }, 'Load more');
  const el = h('div', {}, grid, more);
  let next = null;
  const params = (before) => {
    const p = new URLSearchParams();
    for (const k of ['kind', 'status', 'project', 'model', 'q', 'limit']) if (filter[k]) p.set(k, filter[k]);
    if (before) p.set('before', before);
    return p;
  };
  const tiles = (items) => items.flatMap((it) => {
    const st = STATE[it.status] || { label: it.status };
    const sub = `${ago(it.created_at)}${it.cost_usd != null ? ` · ${fmtCost(it.cost_usd)}` : ''}${it.project_title ? ` · ${it.project_title}` : ''}`;
    if (it.status === 'completed' && it.assets.length) {
      return it.assets.filter((a) => !filter.favorite || a.favorite).map((a) => mediaCard(a, { label: it.input?.prompt || it.model_name, sub: `${it.model_name} · ${sub}`, state: a.favorite ? { label: '★', kind: 'gold' } : null, onClick: () => openItem(it, a, reload) }));
    }
    if (filter.favorite) return [];
    if (PENDING.includes(it.status)) watchJob(it, () => reload());
    return [mediaCard(null, { label: it.input?.prompt || it.model_name, sub: `${it.model_name} · ${sub}`, state: { ...st, text: PENDING.includes(it.status) ? 'Working…' : it.error?.slice(0, 80) || st.label }, onClick: () => failedSheet(it, reload) })];
  });
  async function reload() {
    const r = await api('GET', `/api/history?${params()}`);
    next = r.next;
    const t = tiles(r.items);
    grid.replaceChildren(...(t.length ? t : [h('div', { class: 'empty', style: { gridColumn: '1 / -1' } }, h('b', {}, 'Nothing here yet'), filter.status || filter.q ? 'No generation matches these filters.' : 'Every image and video you generate appears here, with its prompt, settings and cost.')]));
    more.classList.toggle('hide', !next);
  }
  more.onclick = () => guard(more, async () => {
    const r = await api('GET', `/api/history?${params(next)}`);
    next = r.next;
    grid.append(...tiles(r.items));
    more.classList.toggle('hide', !next);
  });
  return { el, reload, setFilter: (f) => { Object.assign(filter, f); return reload(); }, filter };
}

async function hiddenList() {
  const { assets } = await api('GET', '/api/assets?hidden=1&limit=60');
  const close = (await import('../core.js')).sheet('Hidden files', assets.length ? h('div', { class: 'mgrid' }, assets.map((a) => h('div', {},
    mediaCard(a, { label: a.prompt || a.model_id || a.kind, sub: ago(a.created_at) }),
    h('button', { class: 'btn sm block', style: { marginTop: '6px' }, onclick: async () => { await api('PATCH', `/api/assets/${a.id}`, { hidden: false }); toast('Restored', 'ok'); close(); window.dispatchEvent(new Event('afd:refresh')); } }, 'Restore'))))
    : h('p', { class: 'muted' }, 'No hidden files.'));
}

export async function historyView() {
  const qs = new URLSearchParams(location.hash.split('?')[1] || '');
  const [counts, catalog] = await Promise.all([api('GET', '/api/history/counts').catch(() => ({})), api('GET', '/api/catalog').catch(() => ({ models: [] }))]);
  const g = historyGrid({ kind: qs.get('kind') || '', status: qs.get('status') || '' });
  const q = h('input', { type: 'search', placeholder: 'Search prompts' });
  let t;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => g.setFilter({ q: q.value.trim() }), 350); });
  const models = h('select', { 'aria-label': 'Model' }, h('option', { value: '' }, 'All models'), catalog.models.filter((m) => m.verification !== 'unavailable').map((m) => h('option', { value: m.id }, m.name)));
  models.onchange = () => g.setFilter({ model: models.value });
  const n = (k) => (counts[k] ? ` ${counts[k]}` : '');
  await g.reload();
  return h('div', {},
    pageHead('History', `Every generation in this Studio${counts.total ? `: ${counts.total} in total` : ''}. Files are stored privately in your Cloudflare R2.`, [h('button', { class: 'btn sm ghost', onclick: hiddenList }, 'Hidden')]),
    h('div', { class: 'stack-sm', style: { marginBottom: '14px' } },
      segmented([['', 'All'], ['image', 'Images'], ['video', 'Videos']], g.filter.kind, (v) => g.setFilter({ kind: v })),
      segmented([['', 'Any status'], ['done', `Done${n('done')}`], ['pending', `Running${n('pending')}`], ['store_failed', `Not saved${n('store_failed')}`], ['failed', `Failed${n('failed')}`], ['fav', '★ Favorites']],
        g.filter.status, (v) => (v === 'fav' ? g.setFilter({ status: 'done', favorite: true }) : g.setFilter({ status: v, favorite: false }))),
      h('div', { class: 'grid g2 stack-sm' }, h('div', { class: 'search' }, q), models)),
    g.el);
}
export { isVideoAsset };
