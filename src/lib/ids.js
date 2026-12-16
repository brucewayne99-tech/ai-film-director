export function uid(prefix = '') {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return prefix + [...bytes].map((b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
}
export const now = () => new Date().toISOString();
