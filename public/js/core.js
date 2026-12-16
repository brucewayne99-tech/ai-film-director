// Small DOM + API toolkit shared by every view. No user text is ever inserted as HTML.

// replaceChildren/append would print "null" for skipped optional children; drop them instead.
for (const name of ['replaceChildren', 'append', 'prepend']) {
  const original = Element.prototype[name];
  Element.prototype[name] = function (...kids) { return original.apply(this, kids.flat(Infinity).filter((k) => k != null && k !== false)); };
}

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = Boolean(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

export const state = {
  token: store.get('afd.token'),
  projectId: store.get('afd.project'),
  bundle: null, catalog: null, directors: null, health: null, characters: null,
  setProject(id) { this.projectId = id; this.bundle = null; store.set('afd.project', id); },
  setToken(t) { this.token = t; store.set('afd.token', t); },
};

export class ApiError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

export async function api(method, path, body, { raw } = {}) {
  const headers = {};
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  let payload;
  if (raw) { payload = raw; headers['content-type'] = raw.type || 'application/octet-stream'; }
  else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
  let res;
  try { res = await fetch(path, { method, headers, body: payload }); }
  catch { throw new ApiError(0, 'Network error. Check your connection and try again.'); }
  let data = {};
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && path !== '/api/login') { state.setToken(null); location.hash = '#/login'; }
  if (!res.ok) throw new ApiError(res.status, data.error || res.statusText);
  return data;
}

export function toast(msg, kind = '') {
  const el = h('div', { class: `toast ${kind}` }, msg);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'err' ? 7000 : 3500);
}

export async function guard(btn, fn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.replaceChildren(h('span', { class: 'spin' }), ' Working…'); }
  try { return await fn(); }
  catch (e) { toast(e.message, 'err'); return undefined; }
  finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
}

export function sheet(title, content, { onClose } = {}) {
  const close = () => { if (!bg.isConnected) return; bg.remove(); window.removeEventListener('hashchange', close); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  window.addEventListener('hashchange', close);
  document.addEventListener('keydown', esc);
  const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } },
    h('div', { class: 'sheet', role: 'dialog', 'aria-label': title },
      h('div', { class: 'row between', style: { marginBottom: '12px' } }, h('h2', { style: { margin: 0 } }, title), h('button', { class: 'btn sm ghost', onclick: close, 'aria-label': 'Close' }, '✕')),
      content));
  document.body.append(bg);
  return close;
}

export function confirmBox(message) { return window.confirm(message); }

export const field = (label, input, hint) => h('div', { class: 'field' }, h('label', { class: 'f' }, label), input, hint && h('div', { class: 'tiny faint', style: { marginTop: '4px' } }, hint));

export function select(options, value, attrs = {}) {
  return h('select', attrs, options.map((o) => {
    const [v, label] = Array.isArray(o) ? o : [o, o];
    return h('option', { value: v, selected: String(v) === String(value) }, label);
  }));
}

export const fmtCost = (n) => (n == null ? 'unavailable' : `$${Number(n).toFixed(3)}`);
export const ago = (iso) => {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
export const arVar = (aspect) => (aspect && aspect.includes(':') ? aspect.replace(':', '/') : '9/16');

export async function loadCatalog() {
  state.catalog ??= await api('GET', '/api/catalog');
  return state.catalog;
}
export async function loadDirectors(force) {
  if (force || !state.directors) state.directors = await api('GET', '/api/directors');
  return state.directors;
}
export async function loadProject(force) {
  if (!state.projectId) return null;
  if (force || !state.bundle || state.bundle.project.id !== state.projectId) {
    try { state.bundle = await api('GET', `/api/projects/${state.projectId}`); }
    catch (e) { if (e.status === 404) { state.setProject(null); return null; } throw e; }
  }
  return state.bundle;
}
export const setBundle = (b) => { if (b?.project) state.bundle = b; return b; };

export async function uploadFile(file) {
  if (file.size > 50 * 1024 * 1024) throw new Error('File is larger than 50 MB');
  return api('POST', '/api/media', undefined, { raw: file });
}

export function filePicker(accept, onFile, label = 'Upload') {
  const input = h('input', { type: 'file', accept, style: { display: 'none' }, onchange: async () => { const f = input.files[0]; input.value = ''; if (f) await onFile(f); } });
  const btn = h('button', { class: 'btn sm', type: 'button', onclick: () => input.click() }, label);
  return h('span', {}, btn, input);
}

export function mediaEl(asset, aspect) {
  const style = { '--ar': arVar(aspect) };
  if (!asset) return h('div', { class: 'placeholder', style }, 'No media yet');
  const isVideo = asset.kind === 'video' || asset.kind === 'export' || /\.(mp4|webm)(\?|$)/.test(asset.url);
  return h('div', { class: 'media', style },
    isVideo ? h('video', { src: asset.url, controls: true, playsinline: true, preload: 'metadata', crossorigin: 'anonymous' }) : h('img', { src: asset.url, loading: 'lazy', alt: asset.prompt?.slice(0, 80) || 'Generated image', crossorigin: 'anonymous' }),
    asset.approved ? h('span', { class: 'chip ok badge' }, '✓ approved') : null);
}

// Polls unfinished jobs while the app is open. The server cron also polls every 5 minutes.
const watched = new Map();
export const PENDING = ['submitted', 'processing', 'storing'];
export function watchJob(job, onDone) {
  if (!job || !PENDING.includes(job.status)) { onDone?.(job); return; }
  watched.set(job.id, onDone);
}
setInterval(async () => {
  for (const [id, cb] of [...watched]) {
    try {
      const { job } = await api('POST', `/api/jobs/${id}/refresh`, {});
      if (!PENDING.includes(job.status)) {
        watched.delete(id);
        toast(job.status === 'completed' ? 'Generation finished and saved to your Studio' : `Generation ${job.status.replace('_', ' ')}: ${job.error || ''}`, job.status === 'completed' ? 'ok' : 'err');
        cb?.(job);
      }
    } catch { /* retried on next tick */ }
  }
}, 5000);
export const watching = () => watched.size;

export const STATUS_CHIP = { storing: 'gold', store_failed: 'err', ready: 'ok', beta: 'warn', listed: '', tested: 'ok', untested: '', unreachable: 'err', completed: 'ok', failed: 'err', unknown: 'warn', submitted: 'gold', processing: 'gold', queued: '' };
export const chip = (text, kind = STATUS_CHIP[text] ?? '') => h('span', { class: `chip ${kind}` }, text);

// ----- pricing -----
let overrides = null;
export async function loadOverrides(force) {
  if (force || !overrides) overrides = Object.fromEntries((await api('GET', '/api/pricing')).overrides.map((o) => [o.model_id, o]));
  return overrides;
}
// Price used for estimates: your manual override first, then the per-resolution/size table from the model page,
// then the pricing table. Values are list prices; iCreat's "from" price may be lower.
const tier = (size) => {
  const dims = String(size || '').split(/[x*×]/).map(Number);
  const max = Math.max(...dims.filter(Boolean), 0);
  return /^[124]K$/.test(size) ? size : max >= 3000 ? '4K' : max >= 1800 ? '2K' : '1K';
};
export function priceOf(model, input = {}, ov = overrides || {}) {
  const o = ov[model.id];
  if (o) return { amount: o.price, unit: o.unit, label: `$${o.price}/${o.unit} (your price${o.note ? `: ${o.note}` : ''})`, source: 'override' };
  const t = model.priceTable;
  if (t) {
    if (t.amount != null) return { amount: t.amount, unit: t.unit, label: `$${t.amount}/${t.unit} (iCreat model page${t.note ? `; ${t.note}` : ''})`, source: 'model page' };
    const key = t.by === 'resolution' ? input.resolution : t.by === 'size' ? input.size : t.by === 'sizeTier' ? tier(input.size) : t.by === 'gpt' ? `${tier(input.size)}|${input.quality || 'medium'}` : null;
    const all = Object.entries(t.table).map(([k, v]) => `${k} $${v}`).join(', ');
    if (key && t.table[key] != null) return { amount: t.table[key], unit: t.unit, label: `$${t.table[key]}/${t.unit} at ${key} (iCreat model page${t.note ? `; ${t.note}` : ''})`, source: 'model page', all };
    return { amount: null, unit: t.unit, label: `${all} per ${t.unit} (iCreat model page)`, source: 'model page', all };
  }
  const p = model.price;
  if (p && (p.listed != null || p.from != null)) return { amount: p.listed ?? p.from, unit: p.unit, label: `$${p.listed}/${p.unit} list${p.from != null ? `, from $${p.from}` : ''} (iCreat pricing page)`, source: 'icreat' };
  return null;
}
export function estimate(model, input, count = 1) {
  const p = priceOf(model, input);
  if (!p) return { text: 'Estimate unavailable: iCreat lists no price for this model.', amount: null };
  const dur = model.controls?.duration?.fixed || Number(input.duration);
  let amount = null;
  if (p.amount != null && p.unit === 'second' && dur > 0) amount = p.amount * dur * count;
  else if (p.amount != null && (p.unit === 'image' || p.unit === 'video')) amount = p.amount * count;
  if (amount == null) return { text: `Price: ${p.label}.${input.duration === -1 ? ' Auto duration: the cost is known after generation.' : ''}`, amount: null };
  const from = model.price?.from != null && p.source === 'model page' ? ` iCreat lists prices from $${model.price.from}/${model.price.unit}.` : '';
  return { text: `Estimated cost ≈ $${amount.toFixed(3)} (${p.label}).${from} The real charge is shown after generation.`, amount };
}
export const dl = (url) => (url.includes('/media/') ? `${url}${url.includes('?') ? '&' : '?'}download=1` : url);

// A select with a "Custom…" entry that reveals a text box. .value returns the custom text when used.
export function selectCustom(options, value, placeholder = 'Type a value') {
  const known = options.map(String);
  const isCustom = value != null && value !== '' && !known.includes(String(value));
  const sel = select([...options, ['__custom', 'Custom…']], isCustom ? '__custom' : value);
  const txt = h('input', { placeholder, value: isCustom ? value : '', style: { marginTop: '6px', display: isCustom ? 'block' : 'none' } });
  const wrap = h('div', {}, sel, txt);
  sel.addEventListener('change', () => { txt.style.display = sel.value === '__custom' ? 'block' : 'none'; if (sel.value === '__custom') txt.focus(); });
  Object.defineProperty(wrap, 'value', { get: () => (sel.value === '__custom' ? txt.value.trim() : sel.value) });
  Object.defineProperty(wrap, 'isCustom', { get: () => sel.value === '__custom' });
  wrap.addEventListener('input', () => wrap.dispatchEvent(new Event('change', { bubbles: true })));
  return wrap;
}
