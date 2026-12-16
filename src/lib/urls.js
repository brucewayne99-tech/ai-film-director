import { bad } from './http.js';

// Local preview only (scripts/dev-server.mjs): lets the simulated studio use its own http origin.
let devOrigin = null;
export const setDevOrigin = (o) => { devOrigin = o; };

// Media URLs are sent to iCreat, which downloads them. Only public HTTPS hosts are accepted.
export function checkMediaUrl(value) {
  let url;
  try { url = new URL(String(value)); } catch { throw bad('Invalid media URL'); }
  if (devOrigin && url.origin === devOrigin) return url.toString();
  if (url.protocol !== 'https:') throw bad('Media URLs must use HTTPS');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || !host.includes('.')
    || /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[')) {
    throw bad('Media URL host is not allowed');
  }
  return url.toString();
}
