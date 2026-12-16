import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';

const env = { ICREAT_API_KEY: 'test-key', APP_PASSWORD: 'secret' };
const call = (password, body) =>
  worker.fetch(new Request('https://x/api/plan', {
    method: 'POST', headers: { 'x-app-password': password }, body: JSON.stringify(body),
  }), env);

test('rejects wrong password', async () => {
  assert.equal((await call('nope', {})).status, 401);
});

test('requires an idea', async () => {
  assert.equal((await call('secret', { model: 'm' })).status, 400);
});

test('forwards the plan request with the server-side key', async (t) => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return Response.json({ ok: true });
  });
  const res = await call('secret', { idea: 'قصة', model: 'm', totalSeconds: 30, clipSeconds: 5 });
  assert.equal(res.status, 200);
  assert.equal(sent.init.headers.authorization, 'Bearer test-key');
  assert.match(sent.body.messages[1].content, /so 6 shots/);
});
