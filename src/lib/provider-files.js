// Fetching generated files from the provider's file links, with a record of every attempt.
//
// iCreat documents result[] items as { type, url, download_url } ("url" = preview/access URL, "download_url" =
// download URL with attachment disposition). It documents nothing about link lifetime or required headers, so every
// request made here is recorded (status, host, content type, the start of the body) for diagnosis.

import { now, uid } from './ids.js';

// Request variants. "plain" is what a bare Worker fetch sends. The others add headers that file hosts commonly
// require. The API key is only ever sent to iCreat's own hosts, never to a third-party CDN.
const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
export const VARIANTS = {
  plain: () => ({}),
  browser: () => ({ 'user-agent': BROWSER_UA, accept: '*/*' }),
  referer: () => ({ 'user-agent': BROWSER_UA, accept: '*/*', referer: 'https://icreat.ai/' }),
  apikey: (env) => ({ 'user-agent': BROWSER_UA, accept: '*/*', authorization: `Bearer ${env.ICREAT_API_KEY}` }),
};
export const isICreatHost = (host) => host === 'icreat.ai' || host.endsWith('.icreat.ai');

// Order used when storing: the plain request first, then a browser-like one, then (iCreat hosts only) the API key.
export function storeVariants(url) {
  const host = safeUrl(url)?.hostname || '';
  return ['plain', 'browser', ...(isICreatHost(host) ? ['apikey'] : [])];
}
// Everything, for the Diagnose action. "manual" = plain request without following redirects.
export function diagnoseVariants(url) {
  const host = safeUrl(url)?.hostname || '';
  return ['plain', 'manual', 'browser', 'referer', ...(isICreatHost(host) ? ['apikey'] : [])];
}

const safeUrl = (u) => { try { return new URL(u); } catch { return null; } };

// Reads link expiry from common signed-URL formats. Only the expiry time is kept, never the signature.
export function linkExpiry(url) {
  const u = safeUrl(url);
  if (!u) return null;
  const q = u.searchParams;
  const amzDate = q.get('X-Amz-Date') || q.get('x-amz-date') || q.get('X-Tos-Date') || q.get('x-tos-date');
  const amzExp = q.get('X-Amz-Expires') || q.get('x-amz-expires') || q.get('X-Tos-Expires') || q.get('x-tos-expires');
  if (amzDate && amzExp) {
    const m = amzDate.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + Number(amzExp) * 1000).toISOString();
  }
  const epoch = q.get('Expires') || q.get('expires') || q.get('x-oss-expires') || q.get('e');
  if (epoch && /^\d{9,11}$/.test(epoch)) return new Date(Number(epoch) * 1000).toISOString();
  const authKey = q.get('auth_key');
  if (authKey && /^\d{9,11}-/.test(authKey)) return new Date(Number(authKey.split('-')[0]) * 1000).toISOString();
  return null;
}

// One line of readable text from a response body: line breaks become spaces, the API key is removed.
export function cleanSnippet(text, env, max = 400) {
  const key = env?.ICREAT_API_KEY;
  let s = String(text || '');
  if (key) s = s.split(key).join('[redacted]');
  return s.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}

// Makes one request and returns { res, record }. The response body is left unread when the request succeeded.
export async function attempt(env, url, variant, { timeoutMs = 60_000 } = {}) {
  const started = Date.now();
  const u = safeUrl(url);
  const record = {
    variant, host: u?.host || 'invalid', path: u ? u.pathname.slice(0, 200) : '', query_keys: u ? [...new Set(u.searchParams.keys())].join(',').slice(0, 300) : '',
    link_expires_at: linkExpiry(url), status: null, final_host: null, location: null, content_type: null, content_length: null, body_snippet: null, error: null, ms: 0,
  };
  let res = null;
  try {
    const headers = (VARIANTS[variant === 'manual' ? 'plain' : variant] || VARIANTS.plain)(env);
    res = await fetch(url, { headers, redirect: variant === 'manual' ? 'manual' : 'follow', signal: AbortSignal.timeout(timeoutMs) });
    record.status = res.status;
    record.final_host = safeUrl(res.url || url)?.host || record.host;
    record.location = res.headers.get('location') ? (safeUrl(new URL(res.headers.get('location'), url).toString())?.host || 'unparsable') : null;
    record.content_type = res.headers.get('content-type');
    // Who answered: a Cloudflare-fronted host that blocks requests coming from Workers answers with its own markers.
    const marks = [['server', res.headers.get('server')], ['cf-ray', res.headers.get('cf-ray') ? 'yes' : null], ['cf-mitigated', res.headers.get('cf-mitigated')]]
      .filter(([, v]) => v).map(([k, v]) => `${k}=${String(v).slice(0, 40)}`).join(' ');
    const len = Number(res.headers.get('content-length'));
    record.content_length = Number.isFinite(len) && res.headers.has('content-length') ? len : null;
    if (!res.ok) {
      record.body_snippet = cleanSnippet(`${marks ? `[${marks}] ` : ''}${await res.text().catch(() => '')}`, env);
      res = null;
    }
  } catch (e) {
    record.error = cleanSnippet(e.message, env, 300);
    res = null;
  }
  record.ms = Date.now() - started;
  return { res, record };
}

export async function saveAttempt(db, jobId, runId, purpose, outputIndex, urlKind, record) {
  await db.prepare(`INSERT INTO download_attempts (id, job_id, run_id, purpose, output_index, url_kind, host, path, query_keys, link_expires_at,
    variant, status, final_host, location, content_type, content_length, body_snippet, error, ms, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(uid('da_'), jobId, runId, purpose, outputIndex, urlKind,
    record.host, record.path, record.query_keys, record.link_expires_at, record.variant, record.status, record.final_host, record.location,
    record.content_type, record.content_length, record.body_snippet, record.error, record.ms, now()).run();
}

// Detects the file type from its first bytes so a provider error page is never stored as media.
export function sniff(head) {
  const b = head instanceof Uint8Array ? head : new Uint8Array(head);
  const ascii = String.fromCharCode(...b.slice(0, 16));
  if (b[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return { type: 'image/png', ext: 'png', kind: 'image' };
  if (b[0] === 0xff && b[1] === 0xd8) return { type: 'image/jpeg', ext: 'jpg', kind: 'image' };
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return { type: 'image/webp', ext: 'webp', kind: 'image' };
  if (ascii.slice(4, 8) === 'ftyp') return { type: 'video/mp4', ext: 'mp4', kind: 'video' };
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { type: 'video/webm', ext: 'webm', kind: 'video' };
  if (ascii.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { type: 'audio/mpeg', ext: 'mp3', kind: 'audio' };
  return null;
}

const MAX_BYTES = 500 * 1024 * 1024;

// Streams a successful response into R2 without holding the whole file in memory when the size is known.
// Returns { key, bytes, type } after the stored object's size has been checked, or throws.
export async function streamToR2(env, res, keyBase) {
  const reader = res.body.getReader();
  // Read at least 16 bytes to identify the file type.
  const headChunks = [];
  let headLen = 0;
  while (headLen < 16) {
    const { done, value } = await reader.read();
    if (done) break;
    headChunks.push(value); headLen += value.byteLength;
  }
  const head = concat(headChunks, headLen);
  const kind = sniff(head);
  if (!kind) { reader.cancel().catch(() => {}); throw new StoreError('not_media', 'The downloaded file is not a valid image or video.'); }
  const key = `${keyBase}.${kind.ext}`;
  const declared = Number(res.headers.get('content-length'));
  let bytes = 0;
  const counting = new ReadableStream({
    start(controller) { controller.enqueue(head); bytes += head.byteLength; },
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) { controller.close(); return; }
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) { controller.error(new StoreError('too_large', 'The file is larger than 500 MB.')); reader.cancel().catch(() => {}); return; }
      controller.enqueue(value);
    },
    cancel() { reader.cancel().catch(() => {}); },
  });
  let body = counting;
  if (declared > 0 && typeof FixedLengthStream !== 'undefined') {
    // Workers runtime: R2 accepts a stream of known length, so the file is never fully in memory.
    const fixed = new FixedLengthStream(declared);
    counting.pipeTo(fixed.writable).catch(() => {});
    body = fixed.readable;
  } else {
    body = await new Response(counting).arrayBuffer();
  }
  await env.MEDIA.put(key, body, { httpMetadata: { contentType: kind.type } });
  const size = typeof body?.byteLength === 'number' ? body.byteLength : declared;
  const stored = env.MEDIA.head ? await env.MEDIA.head(key) : { size };
  if (!stored || !stored.size || stored.size !== size) {
    await env.MEDIA.delete?.(key).catch?.(() => {});
    throw new StoreError('verify_failed', 'The file could not be verified in storage.');
  }
  return { key, bytes: stored.size, type: kind.type, kind: kind.kind };
}

export class StoreError extends Error { constructor(code, message) { super(message); this.code = code; } }

function concat(chunks, len) {
  const out = new Uint8Array(len);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}

// Plain-language reading of failed download attempts (free; nothing is fetched). Matches the causes listed in the
// audit: the file host blocks Cloudflare Workers, the link needs the API key, the signed link was altered, or it
// really expired. Returns { cause, text } or null when the attempts do not point to one cause.
export function explainFailure(records = []) {
  const failed = records.filter((r) => !(r.status >= 200 && r.status < 300));
  if (!failed.length || failed.length < records.length) return null;
  const body = failed.map((r) => `${r.body_snippet || ''} ${r.error || ''}`).join(' ');
  const statuses = new Set(failed.map((r) => r.status));
  const expiredByTime = failed.some((r) => r.link_expires_at && new Date(r.link_expires_at) < new Date(r.created_at || Date.now()));
  if (/SignatureDoesNotMatch|signature (?:does not|doesn't) match|InvalidSignature/i.test(body)) return { cause: 'signature', text: 'The file host says the link signature does not match: the link was changed on the way (often an encoding difference). Fix in the Studio: send the link byte-for-byte as iCreat gave it.' };
  if (/expired|Request has expired|AccessDenied.*Expire/i.test(body) || expiredByTime) return { cause: 'expired', text: 'The file host says the link has expired. Fix: download sooner after the result is ready, or ask iCreat how long links stay valid.' };
  if (/error code: 10(?:10|20|12|06|07|08)|cf-mitigated|Attention Required|Just a moment|Access denied \| .* used Cloudflare/i.test(body) || (statuses.size === 1 && statuses.has(403) && failed.every((r) => /server=cloudflare/i.test(r.body_snippet || '')) && !/AccessDenied|<Error>/i.test(body)))
    return { cause: 'worker_blocked', text: 'The file host is behind Cloudflare and refuses requests that come from a Cloudflare Worker, whatever headers are sent. Fix: ask iCreat to allow it, or download the file another way (for example through your phone).' };
  if (/unauthori[sz]ed|invalid api key|missing api key|authentication/i.test(body) && failed.some((r) => r.variant !== 'apikey')) return { cause: 'needs_key', text: 'The link asks for the iCreat API key. The Studio already sends it to iCreat hosts only; if this host is not an iCreat host, ask iCreat which header it needs.' };
  if (/AccessDenied|<Error>/i.test(body)) return { cause: 'storage_denied', text: 'The storage service behind the link refused access without saying why (private file, IP or referrer rule). iCreat support would need to check this task.' };
  return null;
}
