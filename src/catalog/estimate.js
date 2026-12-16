import { controlsFor } from './adapters.js';

// Server-side cost estimate, mirroring the Studio's estimate: your price override first, then the model page's
// per-resolution or per-size table, then the iCreat pricing page. Returns null when no reliable price exists.
const tier = (size) => {
  const dims = String(size || '').split(/[x*×]/).map(Number);
  const max = Math.max(...dims.filter(Boolean), 0);
  return /^[124]K$/.test(size) ? size : max >= 3000 ? '4K' : max >= 1800 ? '2K' : '1K';
};

export function unitPrice(model, input = {}, override = null) {
  if (override) return { amount: override.price, unit: override.unit, source: 'override' };
  const t = model.priceTable;
  if (t) {
    if (t.amount != null) return { amount: t.amount, unit: t.unit, source: 'model page' };
    const key = t.by === 'resolution' ? input.resolution : t.by === 'size' ? input.size : t.by === 'sizeTier' ? tier(input.size)
      : t.by === 'gpt' ? `${tier(input.size)}|${input.quality || 'medium'}` : null;
    if (key && t.table?.[key] != null) return { amount: t.table[key], unit: t.unit, source: 'model page' };
    return null;
  }
  const p = model.price;
  if (p && (p.listed != null || p.from != null)) return { amount: p.listed ?? p.from, unit: p.unit, source: 'pricing page' };
  return null;
}

export function estimateUSD(model, input = {}, override = null, count = 1) {
  const p = unitPrice(model, input, override);
  if (!p || p.amount == null) return null;
  if (p.unit === 'image' || p.unit === 'video') return p.amount * count;
  if (p.unit === 'second') {
    const fixed = controlsFor(model)?.duration?.fixed;
    const dur = fixed || Number(input.duration);
    return dur > 0 ? p.amount * dur * count : null;
  }
  return null;
}
