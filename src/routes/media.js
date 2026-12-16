import { bad } from '../lib/http.js';
import { uid } from '../lib/ids.js';

const TYPES = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/webm': 'webm', 'audio/ogg': 'ogg',
};
const MAX = 50 * 1024 * 1024;

export async function upload(request, env) {
  if (!env.MEDIA) throw bad('Media storage (R2 binding MEDIA) is not configured', 503);
  const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!TYPES[type]) throw bad(`Unsupported file type ${type || '(none)'}`, 415);
  const size = Number(request.headers.get('content-length') || 0);
  if (size > MAX) throw bad('File is larger than 50 MB', 413);
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX) throw bad('File is larger than 50 MB', 413);
  if (!body.byteLength) throw bad('Empty file');
  const key = `up/${uid()}.${TYPES[type]}`;
  await env.MEDIA.put(key, body, { httpMetadata: { contentType: type } });
  const origin = new URL(request.url).origin;
  return { key, url: `${origin}/media/${key}`, type, bytes: body.byteLength };
}

// Public read with unguessable keys: iCreat must be able to download reference images.
export async function serve(request, env, key) {
  if (!env.MEDIA || !/^(up|gen|exp)\/[a-z0-9_]+\.[a-z0-9]+$/.test(key)) return new Response('Not found', { status: 404 });
  const object = await env.MEDIA.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('access-control-allow-origin', '*');
  if (new URL(request.url).searchParams.has('download')) headers.set('content-disposition', `attachment; filename="${key.split('/').pop()}"`);
  if (!('body' in object)) return new Response(null, { status: 304, headers });
  if (object.range && request.headers.has('range')) {
    const { offset = 0, length = object.size - offset } = object.range;
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('content-length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('content-length', String(object.size));
  return new Response(object.body, { headers });
}
