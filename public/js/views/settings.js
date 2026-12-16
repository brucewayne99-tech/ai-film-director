import { h, state, api, toast, guard, field, pageHead, fmtCost, chip, loadCatalog, loadOverrides } from '../core.js';
import { modelsView, settingsView } from './library.js';
import { instructionsView } from './instructions.js';

async function limitsView() {
  const lim = await api('GET', '/api/limits');
  const ov = await loadOverrides(true).catch(() => ({}));
  const cat = await loadCatalog();
  const input = h('input', { type: 'number', min: 0, step: '0.5', inputmode: 'decimal', value: lim.daily_limit_usd ?? '', placeholder: 'No limit' });
  const save = h('button', { class: 'btn primary' }, 'Save limit');
  const used = lim.daily_limit_usd ? Math.min(100, Math.round((lim.spent_today_usd / lim.daily_limit_usd) * 100)) : 0;
  save.onclick = () => guard(save, async () => { await api('PUT', '/api/limits', { daily_limit_usd: input.value === '' ? null : Number(input.value) }); toast('Daily limit saved', 'ok'); window.dispatchEvent(new Event('afd:refresh')); });
  const overrides = Object.values(ov);
  return h('div', { class: 'stack' },
    h('div', { class: 'card' }, h('h2', {}, 'Daily spending limit'),
      h('p', { class: 'small muted' }, 'Before a paid generation is sent, the Studio adds what iCreat charged today (UTC) plus pending estimates. If the new request would pass the limit, it stops and asks you first. iCreat itself does not enforce this limit.'),
      h('div', { class: 'grid g2 stack-sm' },
        h('div', { class: 'stat' }, h('div', { class: 'v' }, fmtCost(lim.spent_today_usd)), h('div', { class: 'l' }, 'Spent today, as returned by iCreat'),
          lim.daily_limit_usd ? h('div', { class: 'progress', style: { marginTop: '8px' } }, h('i', { style: { width: `${used}%` } })) : null),
        h('div', {}, field('Limit per day (USD)', input, 'Leave empty for no limit.'), save))),
    h('div', { class: 'card' }, h('h2', {}, 'Your prices'),
      h('p', { class: 'small muted' }, 'Prices you entered for models override the iCreat list price in estimates. Edit them from Models.'),
      overrides.length ? h('div', { class: 'list' }, overrides.map((o) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't' }, cat.models.find((m) => m.id === o.model_id)?.name || o.model_id), h('div', { class: 's' }, o.note || o.model_id)), h('b', {}, `$${o.price}/${o.unit}`))))
        : h('p', { class: 'small faint' }, 'No custom prices.')));
}

const TABS = [
  ['models', 'Models', (ctx) => modelsView(ctx)],
  ['directors', 'Directors & system', (ctx) => settingsView(ctx)],
  ['instructions', 'Director instructions', (ctx) => instructionsView(ctx)],
  ['limits', 'Limits & pricing', limitsView],
];

export async function settingsHub(ctx) {
  const tab = TABS.find((t) => t[0] === ctx.route?.sub) || TABS[0];
  state.inWorkspace = true;
  let body;
  try { body = await tab[2](ctx); } finally { state.inWorkspace = false; }
  return h('div', {},
    pageHead('Settings', 'Models, Directors, instructions, spending and system'),
    h('nav', { class: 'tabs', 'aria-label': 'Settings sections' }, TABS.map(([id, label]) => h('a', { href: `#/settings/${id}`, class: id === tab[0] ? 'on' : '' }, label))),
    body);
}
export { chip };
