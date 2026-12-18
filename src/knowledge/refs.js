// Visual reference library. A reference guides style, setting, wardrobe or composition. It becomes an identity
// authority only when the owner explicitly sets identity_authority (and confirms it), never automatically.
import { all, first, run, parse } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { bad, str, oneOf } from '../lib/http.js';

export const REF_CATEGORIES = ['character', 'face', 'wardrobe', 'hair_makeup', 'location', 'interior', 'architecture', 'prop', 'lighting', 'composition', 'color', 'style', 'motion', 'other'];
export const REF_STATUSES = ['candidate', 'approved', 'rejected'];
const tags = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((t) => str(t, 60).toLowerCase()).filter(Boolean).slice(0, 30);
const out = (r) => r && ({ ...r, tags: parse(r.tags, []), identity_authority: Boolean(r.identity_authority) });

export async function listRefs(db, q = {}) {
  const where = [], args = [];
  if (q.status) { where.push('status = ?'); args.push(q.status); }
  if (q.category) { where.push('category = ?'); args.push(q.category); }
  if (q.project) { where.push('(project_id = ? OR project_id IS NULL)'); args.push(q.project); }
  if (q.q) { where.push('(title LIKE ? OR description LIKE ? OR tags LIKE ? OR region LIKE ? OR style LIKE ?)'); const s = `%${q.q}%`; args.push(s, s, s, s, s); }
  const rows = await all(db, `SELECT * FROM visual_refs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT ?`, ...args, Math.min(200, Number(q.limit) || 60));
  return rows.map(out);
}

// Owner uploads (media in this Studio) are the owner's own material. An outside link must state its license and
// source, and starts as a candidate until the owner approves it: the Studio never assumes an image is free to reuse.
export async function saveRef(db, body, id = null, origin = '') {
  const url = str(body.url, 2000);
  // Files stored in this Studio (uploads, generations) are the owner's own material.
  const own = Boolean(body.asset_id) || (/^\/media\/(up|gen|exp|frm)\//.test(url.replace(origin, '')) && (url.startsWith('/') || (origin && url.startsWith(`${origin}/`))));
  const f = {
    url: url || null, asset_id: str(body.asset_id, 40) || null, title: str(body.title, 160), description: str(body.description, 1000),
    tags: JSON.stringify(tags(body.tags)), category: oneOf(body.category, REF_CATEGORIES, 'other'), region: str(body.region, 80) || null,
    style: str(body.style, 120) || null, lighting: str(body.lighting, 120) || null, composition: str(body.composition, 120) || null,
    subject: oneOf(body.subject, ['character', 'environment', 'object', 'mixed'], 'mixed'),
    source: str(body.source, 300) || (own ? 'owner upload' : null), license: str(body.license, 160) || (own ? 'owner material' : null),
    attribution: str(body.attribution, 300) || null, project_id: str(body.project_id, 40) || null, character_id: str(body.character_id, 40) || null,
  };
  const t = now();
  if (!id) {
    if (!f.url && !f.asset_id) throw bad('Add an image (upload it or pick one from your library)');
    if (f.url && !own && !/^https:\/\//.test(f.url)) throw bad('Outside images must use an https:// link');
    if (!own && (!f.license || !f.source)) throw bad('For an outside image, say where it is from and its license (for example "CC BY 4.0" or "own photo"). Unknown licenses cannot be added.');
    const status = own ? oneOf(body.status, REF_STATUSES, 'approved') : 'candidate';
    const nid = uid('vr_');
    await run(db, `INSERT INTO visual_refs (id, url, media_key, asset_id, title, description, tags, category, region, style, lighting, composition,
      subject, source, license, attribution, status, identity_authority, project_id, character_id, created_at, updated_at)
      VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    nid, f.url, f.asset_id, f.title, f.description, f.tags, f.category, f.region, f.style, f.lighting, f.composition, f.subject,
    f.source, f.license, f.attribution, status, f.project_id, f.character_id, t, t);
    return out(await first(db, 'SELECT * FROM visual_refs WHERE id = ?', nid));
  }
  const row = await first(db, 'SELECT * FROM visual_refs WHERE id = ?', id);
  if (!row) throw bad('Reference not found', 404);
  const keep = (k, v) => (body[k] !== undefined ? v : row[k]);
  // Identity authority needs an explicit confirmation flag so it can never be switched on by accident.
  let authority = row.identity_authority;
  if (body.identity_authority !== undefined) {
    if (body.identity_authority && body.confirm_identity !== true) throw bad('Confirm that this image should define a person\'s identity');
    authority = body.identity_authority ? 1 : 0;
  }
  await run(db, `UPDATE visual_refs SET title = ?, description = ?, tags = ?, category = ?, region = ?, style = ?, lighting = ?, composition = ?,
    subject = ?, source = ?, license = ?, attribution = ?, status = ?, identity_authority = ?, project_id = ?, character_id = ?, updated_at = ? WHERE id = ?`,
  keep('title', f.title), keep('description', f.description), keep('tags', f.tags), keep('category', f.category), keep('region', f.region),
  keep('style', f.style), keep('lighting', f.lighting), keep('composition', f.composition), keep('subject', f.subject), keep('source', f.source),
  keep('license', f.license), keep('attribution', f.attribution), body.status !== undefined ? oneOf(body.status, REF_STATUSES, row.status) : row.status,
  authority, keep('project_id', f.project_id), keep('character_id', f.character_id), t, id);
  return out(await first(db, 'SELECT * FROM visual_refs WHERE id = ?', id));
}

// Removing a reference never deletes the underlying media file or asset.
export async function deleteRef(db, id) {
  await run(db, 'DELETE FROM visual_refs WHERE id = ?', id);
  return { ok: true };
}
