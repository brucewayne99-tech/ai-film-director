// Private media. Files in R2 are served only to:
//  - the signed-in owner (an HttpOnly cookie set at sign-in, so <img> and <video> tags work), or
//  - a request carrying a short-lived signature, which is how iCreat fetches reference images.
import { verifyToken } from './auth.js';

const enc = new TextEncoder();
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const COOKIE = 'afd_session';

async function hmac(env, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(`media:${env.APP_PASSWORD}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

export async function signKey(env, key, ttlSeconds = 48 * 3600) {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  return { exp, sig: await hmac(env, `${key}|${exp}`) };
}

// Adds a signature to a Studio media URL (any origin's /media/ path). Other URLs are returned unchanged.
export async function signMediaUrl(env, value, ttlSeconds) {
  if (typeof value !== 'string') return value;
  let url;
  try { url = new URL(value); } catch { return value; }
  if (!url.pathname.startsWith('/media/')) return value;
  const key = url.pathname.slice(7);
  const { exp, sig } = await signKey(env, key, ttlSeconds);
  url.searchParams.set('exp', String(exp));
  url.searchParams.set('sig', sig);
  return url.toString();
}

// Signs every Studio media link in a generation input (references, first and last frames, images).
export async function signInput(env, input) {
  const out = { ...input };
  for (const k of ['firstFrame', 'lastFrame', 'image', 'video', 'audio_url']) if (typeof out[k] === 'string') out[k] = await signMediaUrl(env, out[k]);
  if (Array.isArray(out.references)) out.references = await Promise.all(out.references.map(async (r) => (typeof r === 'string' ? signMediaUrl(env, r)
    : r && typeof r === 'object' && typeof r.url === 'string' ? { ...r, url: await signMediaUrl(env, r.url) } : r)));
  return out;
}

const readCookie = (request, name) => {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(/;\s*/)) { const i = part.indexOf('='); if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1)); }
  return null;
};

const same = (a, b) => a.length === b.length && [...a].reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;

export async function mediaAllowed(request, env, key) {
  const url = new URL(request.url);
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig');
  if (sig && exp > Date.now() / 1000 && same(sig, await hmac(env, `${key}|${exp}`))) return true;
  const header = request.headers.get('authorization') || '';
  if (header.startsWith('Bearer ') && await verifyToken(env, header.slice(7))) return true;
  const cookie = readCookie(request, COOKIE);
  return Boolean(cookie && await verifyToken(env, cookie));
}

export function sessionCookie(token, request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure}`;
}
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
