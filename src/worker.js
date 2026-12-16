import { buildRequest } from './director.js';
import { buildImage } from './images.js';

const API = 'https://api.icreat.ai/v1';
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
    if (!['/api/plan', '/api/image', '/api/result'].includes(pathname)) return fail('not found', 404);
    if (request.method !== 'POST') return fail('method not allowed', 405);
    if (!env.ICREAT_API_KEY || !env.APP_PASSWORD) return fail('المفاتيح مش مضافة بـ Cloudflare', 500);
    if (!(await samePassword(request.headers.get('x-app-password') ?? '', env.APP_PASSWORD)))
      return fail('كلمة السر غلط', 401);

    let path, body;
    try {
      const input = await request.json();
      if (pathname === '/api/plan') [path, body] = ['chat/completions', buildRequest(input)];
      else if (pathname === '/api/image') {
        const image = buildImage(input);
        [path, body] = [`task/submit/${image.path}`, image.body];
      } else {
        if (!input.task_id) throw new Error('task_id ناقص');
        [path, body] = ['task/result', { task_id: String(input.task_id) }];
      }
    } catch (e) {
      return fail(e.message, 400);
    }
    const upstream = await fetch(`${API}/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.ICREAT_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!upstream.ok) return fail(`iCreat ${upstream.status}: ${(await upstream.text()).slice(0, 300)}`, 502);
    return new Response(upstream.body, {
      headers: { 'content-type': upstream.headers.get('content-type') ?? 'application/json' },
    });
  },
};
