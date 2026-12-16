import { buildRequest } from './director.js';

const API = 'https://api.icreat.ai/v1/chat/completions';
const fail = (error, status) => Response.json({ error }, { status });

async function samePassword(a, b) {
  const hash = async (s) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== '/api/plan') return fail('not found', 404);
    if (request.method !== 'POST') return fail('method not allowed', 405);
    if (!env.ICREAT_API_KEY || !env.APP_PASSWORD) return fail('المفاتيح مش مضافة بـ Cloudflare', 500);
    if (!(await samePassword(request.headers.get('x-app-password') ?? '', env.APP_PASSWORD)))
      return fail('كلمة السر غلط', 401);

    let body;
    try {
      body = buildRequest(await request.json());
    } catch (e) {
      return fail(e.message, 400);
    }
    const upstream = await fetch(API, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.ICREAT_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!upstream.ok) return fail(`iCreat ${upstream.status}: ${(await upstream.text()).slice(0, 300)}`, 502);
    return new Response(upstream.body, {
      headers: { 'content-type': upstream.headers.get('content-type') ?? 'text/event-stream' },
    });
  },
};
