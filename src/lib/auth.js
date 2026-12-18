import { bad } from './http.js';

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

async function equal(a, b) {
  const h = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}

const TTL_DAYS = 30;

export async function issueToken(env) {
  const exp = Date.now() + TTL_DAYS * 864e5;
  const payload = `v1.${exp}`;
  return `${payload}.${await hmac(env.APP_PASSWORD, payload)}`;
}

export async function verifyToken(env, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  if (!(Number(parts[1]) > Date.now())) return false;
  return equal(parts[2], await hmac(env.APP_PASSWORD, `${parts[0]}.${parts[1]}`));
}

export async function requireAuth(request, env) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!(await verifyToken(env, token))) throw bad('Sign in required', 401);
}

// Limits password guessing: 8 failed attempts per IP per 15 minutes.
export async function login(request, env, db, password) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const since = Date.now() - 15 * 60_000;
  if (db) {
    const row = await db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND ts > ?').bind(ip, since).first();
    if (row && row.n >= 8) throw bad('Too many attempts. Wait 15 minutes.', 429);
  }
  if (!(await equal(String(password || ''), env.APP_PASSWORD))) {
    if (db) await db.prepare('INSERT INTO login_attempts (ip, ts) VALUES (?, ?)').bind(ip, Date.now()).run();
    throw bad('Wrong password', 401);
  }
  if (db) await db.prepare('DELETE FROM login_attempts WHERE ts < ?').bind(since).run();
  return issueToken(env);
}
