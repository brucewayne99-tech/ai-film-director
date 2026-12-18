export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const bad = (message, status = 400, extra) => new HttpError(status, message, extra);

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export async function readJson(request, maxBytes = 200_000) {
  const text = await request.text();
  if (text.length > maxBytes) throw bad('Request body is too large', 413);
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw bad('Invalid JSON body'); }
}

export const str = (v, max = 2000) => String(v ?? '').trim().slice(0, max);
export const int = (v, min, max, def) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
export const oneOf = (v, list, def) => (list.includes(v) ? v : def);
