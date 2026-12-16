import { DatabaseSync } from 'node:sqlite';
import worker from '../src/worker.js';
import { resetSchemaCache } from '../src/lib/db.js';

// Minimal D1 stand-in over node:sqlite, matching the subset of the D1 API the app uses.
export function fakeD1() {
  const sql = new DatabaseSync(':memory:');
  const stmt = (q, args = []) => ({
    bind: (...a) => stmt(q, a),
    all: async () => ({ results: sql.prepare(q).all(...args) }),
    first: async () => sql.prepare(q).get(...args) ?? null,
    run: async () => { const r = sql.prepare(q).run(...args); return { meta: { changes: r.changes } }; },
  });
  return { prepare: (q) => stmt(q), batch: async (list) => Promise.all(list.map((s) => s.run())), _sql: sql };
}

export function fakeR2() {
  const store = new Map();
  return {
    store,
    put: async (key, body, opts) => { store.set(key, { body: Buffer.from(body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer()), type: opts?.httpMetadata?.contentType }); },
    head: async (key) => { const o = store.get(key); return o ? { size: o.body.length } : null; },
    delete: async (key) => { store.delete(key); },
    get: async (key) => {
      const o = store.get(key);
      if (!o) return null;
      return { body: o.body, size: o.body.length, httpEtag: '"e"', writeHttpMetadata: (h) => h.set('content-type', o.type) };
    },
  };
}

export function makeEnv(extra = {}) {
  resetSchemaCache();
  return { ICREAT_API_KEY: 'sk-test-key', APP_PASSWORD: 'secret-pass', DB: fakeD1(), MEDIA: fakeR2(), ...extra };
}

export const ctx = () => { const waits = []; return { waits, waitUntil: (p) => waits.push(p) }; };

export async function signIn(env) {
  const res = await worker.fetch(new Request('https://studio.test/api/login', { method: 'POST', body: JSON.stringify({ password: env.APP_PASSWORD }) }), env, ctx());
  return (await res.json()).token;
}

export function client(env, token) {
  return async (method, path, body, c = ctx()) => {
    const res = await worker.fetch(new Request(`https://studio.test${path}`, {
      method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env, c);
    const data = await res.json();
    return { status: res.status, data, ctx: c };
  };
}

// Records iCreat calls and answers with the next queued response for that path.
export function mockICreat(t, handlers) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: u, body, headers: init.headers });
    for (const [prefix, fn] of Object.entries(handlers)) {
      if (u.startsWith(prefix)) {
        const out = await fn(body, calls);
        if (out instanceof Response) return out;
        return Response.json(out);
      }
    }
    return new Response('unexpected ' + u, { status: 599 });
  });
  return calls;
}
