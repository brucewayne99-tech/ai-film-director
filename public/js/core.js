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

export class ApiError extends Error { constructor(status, msg, data = {}) { super(msg); this.status = status; this.data = data; this.code = data.code; } }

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
  if (!res.ok) throw new ApiError(res.status, data.error || res.statusText, data);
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

export function sheet(title, content, { onClose, wide } = {}) {
  const close = () => { if (!bg.isConnected) return; bg.remove(); window.removeEventListener('hashchange', close); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  window.addEventListener('hashchange', close);
  document.addEventListener('keydown', esc);
  const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) close(); } },
    h('div', { class: `sheet${wide ? ' wide' : ''}`, role: 'dialog', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('h2', {}, title), h('button', { class: 'btn sm ghost icon', onclick: close, 'aria-label': 'Close' }, '✕')),
      content));
  document.body.append(bg);
  return close;
}

// Promise-based dialog that replaces window.confirm (which some Android webviews block or style badly).
export function ask(message, { title = 'Please confirm', ok = 'Continue', cancel = 'Cancel', danger = false } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const finish = (v) => { if (answered) return; answered = true; close(); resolve(v); };
    const okBtn = h('button', { class: `btn ${danger ? 'danger' : 'primary'}`, onclick: () => finish(true) }, ok);
    const close = sheet(title, h('div', { class: 'dialog' }, h('div', { class: 'msgtext' }, message),
      h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, h('button', { class: 'btn ghost', onclick: () => finish(false) }, cancel), okBtn)),
    { onClose: () => { if (!answered) { answered = true; resolve(false); } } });
    setTimeout(() => okBtn.focus(), 30);
  });
}
export const confirmBox = (message, opts) => ask(message, opts);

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

export async function uploadFile(file, purpose) {
  if (file.size > 95 * 1024 * 1024) throw new Error('File is larger than 95 MB');
  return api('POST', `/api/media${purpose ? `?purpose=${purpose}` : ''}`, undefined, { raw: file });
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
  Object.defineProperty(wrap, 'value', {
    get: () => (sel.value === '__custom' ? txt.value.trim() : sel.value),
    // Setting a value (e.g. from a compiled prompt) picks the option, or Custom… with the text filled in.
    set: (v) => { const k = known.includes(String(v)); sel.value = k ? String(v) : '__custom'; txt.value = k ? '' : String(v ?? ''); txt.style.display = k ? 'none' : 'block'; },
  });
  Object.defineProperty(wrap, 'isCustom', { get: () => sel.value === '__custom' });
  wrap.addEventListener('input', () => wrap.dispatchEvent(new Event('change', { bubbles: true })));
  return wrap;
}

// ----- shared production UI -----
export const VERIFY = {
  verified: ['Verified', 'ok', 'A real generation with this model succeeded in this Studio.'],
  documented: ['Documented', 'info', 'The request format is documented by iCreat but not yet tested here.'],
  experimental: ['Experimental', 'warn', 'Part of the request format is not documented. It may fail.'],
  unavailable: ['Unavailable', 'err', 'Listed by iCreat but not integrated, so it cannot generate.'],
};
export const verifyChip = (v) => { const [l, k, t] = VERIFY[v] || VERIFY.documented; return h('span', { class: `chip ${k}`, title: t }, l); };
export const isVideoModel = (m) => m.tasks.some((t) => t.includes('video'));
export const priceShort = (m) => {
  const p = priceOf(m);
  if (!p) return 'price unknown';
  if (p.amount != null) return `$${Number(p.amount).toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}/${p.unit === 'second' ? 's' : p.unit}`;
  const vals = p.all ? Object.values(m.priceTable.table) : [];
  return vals.length ? `from $${Math.min(...vals)}/${p.unit === 'second' ? 's' : p.unit}` : 'price unknown';
};

// Searchable model picker. Behaves like a <select>: has .value and fires "change".
export function modelPicker(models, value, { title = 'Choose a model' } = {}) {
  const btn = h('button', { type: 'button', class: 'btn block', style: { justifyContent: 'space-between', height: 'auto', padding: '10px 12px', textAlign: 'left' } });
  let current = models.find((m) => m.id === value && m.verification !== 'unavailable') || models.find((m) => m.verification !== 'unavailable') || null;
  const draw = () => btn.replaceChildren(
    h('span', { style: { minWidth: 0, overflow: 'hidden' } }, h('div', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, current ? current.name : 'Choose a model'),
      current ? h('div', { class: 'tiny faint', style: { fontWeight: 400 } }, `${current.provider} · ${priceShort(current)}`) : null),
    h('span', { class: 'row nowrap', style: { gap: '6px' } }, current ? verifyChip(current.verification) : null, h('span', { class: 'faint' }, '▾')));
  draw();
  Object.defineProperty(btn, 'value', { get: () => current?.id || '', set: (v) => { current = models.find((m) => m.id === v) || current; draw(); } });
  btn.addEventListener('click', () => {
    const q = h('input', { placeholder: 'Search name, provider or ID', type: 'search' });
    const filt = { v: '' };
    const seg = h('div', { class: 'seg' });
    const list = h('div', { class: 'list' });
    const more = h('button', { class: 'btn sm block', style: { marginTop: '8px' } }, 'Show more');
    let shown = 20;
    const draw2 = () => {
      const term = q.value.toLowerCase().trim();
      const rows = models.filter((m) => (!filt.v || (filt.v === 'spicy' ? m.spicy : m.verification === filt.v)) && `${m.name} ${m.provider} ${m.id}`.toLowerCase().includes(term))
        .sort((a, b) => (a.verification === 'unavailable') - (b.verification === 'unavailable'));
      list.replaceChildren(...rows.slice(0, shown).map((m) => h('button', { type: 'button', class: 'lrow', disabled: m.verification === 'unavailable', style: { width: '100%', background: 'none', border: 0, textAlign: 'left', cursor: m.verification === 'unavailable' ? 'default' : 'pointer', opacity: m.verification === 'unavailable' ? 0.5 : 1, padding: '10px 2px', minHeight: '52px' },
        onclick: () => { current = m; draw(); close(); btn.dispatchEvent(new Event('change', { bubbles: true })); } },
      h('div', { class: 'main' }, h('div', { class: 't' }, m.name, m.id === current?.id ? ' ✓' : ''), h('div', { class: 's' }, `${m.provider} · ${m.tasks.join(', ')} · ${priceShort(m)}`)),
      m.spicy ? chip('Spicy', 'spicy') : null, verifyChip(m.verification))));
      if (!rows.length) list.replaceChildren(h('p', { class: 'muted small' }, 'No model matches.'));
      more.classList.toggle('hide', rows.length <= shown);
      more.textContent = `Show more (${rows.length - shown} left)`;
    };
    seg.replaceChildren(...[['', 'All'], ['verified', 'Verified'], ['documented', 'Documented'], ['experimental', 'Experimental'], ['spicy', 'Spicy']].map(([v, l]) => h('button', { type: 'button', class: v === filt.v ? 'on' : '', onclick: (e) => { filt.v = v; shown = 20; seg.querySelectorAll('button').forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); draw2(); } }, l)));
    q.addEventListener('input', () => { shown = 20; draw2(); });
    more.onclick = () => { shown += 20; draw2(); };
    const close = sheet(title, h('div', { class: 'stack-sm' }, h('div', { class: 'search' }, q), seg, list, more));
    draw2();
    setTimeout(() => q.focus(), 50);
  });
  return btn;
}

export const isVideoAsset = (a) => a && (a.kind === 'video' || a.kind === 'export' || a.kind === 'episode' || /\.(mp4|webm|mov)(\?|$)/i.test(a.url || ''));

// Full-screen preview with production actions. extra: array of buttons added after the defaults.
export function openViewer(asset, { title, info, extra = [] } = {}) {
  const video = isVideoAsset(asset);
  const media = video ? h('video', { src: asset.url, controls: true, playsinline: true, autoplay: true, preload: 'metadata' }) : h('img', { src: asset.url, alt: (asset.prompt || 'Generated media').slice(0, 80) });
  const close = sheet(title || (video ? 'Video' : 'Image'), h('div', { class: 'viewer' },
    h('div', { class: 'stage' }, media),
    h('div', { class: 'row' }, h('a', { class: 'btn sm primary', href: dl(asset.url), download: '' }, '⬇ Download'),
      !video ? h('button', { class: 'btn sm', onclick: () => { sessionStorage.setItem('afd.firstFrame', asset.url); location.hash = '#/movie'; } }, 'Animate in Movie Maker') : null,
      !video ? h('button', { class: 'btn sm', onclick: () => { sessionStorage.setItem('afd.reference', asset.url); location.hash = '#/picture'; } }, 'Use as reference') : null,
      ...extra.map((x) => (typeof x === 'function' ? x(() => close()) : x))),
    info || null), { wide: true });
  return close;
}

export function mediaCard(asset, { label, sub, state: st, onClick } = {}) {
  const video = isVideoAsset(asset);
  const thumb = !asset?.url ? h('div', { class: 'placeholder', style: { borderRadius: 0, height: '100%' } }, st?.text || 'No file')
    : video ? (asset.last_frame || asset.poster ? h('img', { src: asset.last_frame || asset.poster, loading: 'lazy', alt: '' }) : h('video', { src: `${asset.url}#t=0.1`, muted: true, playsinline: true, preload: 'metadata' }))
      : h('img', { src: asset.url, loading: 'lazy', alt: '' });
  return h('button', { type: 'button', class: 'mcard', onclick: onClick },
    h('div', { class: 'thumb' }, thumb, st ? h('span', { class: `chip state ${st.kind || ''}`, style: { background: 'rgba(0,0,0,.7)' } }, st.label) : null, video && asset?.url ? h('span', { class: 'play' }, '▶ video') : null),
    h('div', { class: 'meta' }, h('div', { class: 't clamp2' }, label || ''), sub ? h('div', { class: 's' }, sub) : null));
}

export function pageHead(title, sub, actions = []) {
  return h('div', { class: 'page-head' }, h('div', { class: 't' }, h('h1', {}, title), sub ? h('div', { class: 'sub' }, sub) : null),
    actions.length ? h('div', { class: 'acts' }, actions) : null);
}
export const segmented = (options, value, onPick) => {
  const el = h('div', { class: 'seg', role: 'tablist' });
  const draw = (v) => el.replaceChildren(...options.map(([k, l]) => h('button', { type: 'button', class: k === v ? 'on' : '', role: 'tab', onclick: () => { draw(k); onPick(k); } }, l)));
  draw(value);
  return el;
};
