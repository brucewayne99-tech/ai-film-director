// Knowledge library storage: seeding, editing with version history, review states, sources.
// Every change to an entry snapshots the previous text in knowledge_versions, so a validated version is never lost.
import { all, first, run, parse } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { bad, str, oneOf } from '../lib/http.js';
import { SEED_SOURCES } from './sources.js';
import { SEED_ENTRIES, PACK_VERSION, DOMAINS } from './packs.js';

export const KINDS = ['fact', 'convention', 'aesthetic', 'suggestion', 'model_rule'];
export const STATUSES = ['approved', 'draft', 'conflict', 'deprecated', 'rejected'];
export const KIND_LABEL = { fact: 'Verified fact', convention: 'Professional convention', aesthetic: 'Subjective aesthetic', suggestion: 'Studio suggestion', model_rule: 'Model rule' };

const seeded = new WeakMap(); // db binding -> pack version seeded in this isolate
let stamp = 0; // bumps on every write so the retrieval cache knows to reload
export const knowledgeStamp = () => stamp;
const touch = () => { stamp += 1; };

export const rowToEntry = (r) => r && ({ ...r, tags: parse(r.tags, []), user_edited: Boolean(r.user_edited), conflict_with: parse(r.conflict_with, []) });

// Seeds sources and built-in entries. New seed entries are inserted; changed seed entries update rows nobody edited
// (the old text is kept as a version). Rows the owner edited, rejected or deprecated are left alone.
export async function seedKnowledge(db) {
  if (!db || (seeded.get(db) || 0) >= PACK_VERSION) return { skipped: true };
  const marker = await first(db, "SELECT MIN(seed_version) v, COUNT(*) n FROM knowledge_entries WHERE origin = 'seed'");
  if (marker?.n >= SEED_ENTRIES.length && marker.v >= PACK_VERSION) { seeded.set(db, PACK_VERSION); return { skipped: true }; }
  const t = now();
  const srcIds = {};
  await db.batch(SEED_SOURCES.map((s) => db.prepare(`INSERT OR IGNORE INTO knowledge_sources (id, key, title, url, publisher, kind, license,
    reliability, check_status, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', ?, ?)`)
    .bind(uid('src_'), s.key, s.title, s.url || null, s.publisher || null, s.kind, s.license || null, s.reliability || 'medium', s.notes || null, t)));
  for (const r of await all(db, 'SELECT id, key FROM knowledge_sources')) srcIds[r.key] = r.id;
  const existing = Object.fromEntries((await all(db, 'SELECT * FROM knowledge_entries WHERE seed_key IS NOT NULL')).map((r) => [r.seed_key, r]));
  const stmts = [];
  let inserted = 0, updated = 0;
  for (const e of SEED_ENTRIES) {
    const row = existing[e.key];
    const tags = JSON.stringify(e.tags);
    if (!row) {
      inserted += 1;
      stmts.push(db.prepare(`INSERT INTO knowledge_entries (id, domain, topic, title, body, kind, tags, source_id, confidence, status, version,
        origin, seed_key, seed_version, user_edited, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', 1, 'seed', ?, ?, 0, ?, ?)`)
        .bind(uid('kn_'), e.domain, e.topic, e.title, e.body, e.kind, tags, srcIds[e.source] || null, e.confidence, e.key, PACK_VERSION, t, t));
    } else if (!row.user_edited && row.status === 'approved' && (row.seed_version || 0) < PACK_VERSION && (row.body !== e.body || row.title !== e.title || row.tags !== tags)) {
      updated += 1;
      stmts.push(versionStmt(db, row, 'seed update'));
      stmts.push(db.prepare(`UPDATE knowledge_entries SET topic = ?, title = ?, body = ?, kind = ?, tags = ?, source_id = ?, confidence = ?,
        version = version + 1, seed_version = ?, updated_at = ? WHERE id = ?`)
        .bind(e.topic, e.title, e.body, e.kind, tags, srcIds[e.source] || null, e.confidence, PACK_VERSION, t, row.id));
    } else if ((row.seed_version || 0) < PACK_VERSION) {
      stmts.push(db.prepare('UPDATE knowledge_entries SET seed_version = ? WHERE id = ?').bind(PACK_VERSION, row.id));
    }
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  seeded.set(db, PACK_VERSION);
  touch();
  return { inserted, updated };
}
export const resetSeedCache = (db) => { if (db) seeded.delete(db); touch(); };

const versionStmt = (db, row, by) => db.prepare(`INSERT INTO knowledge_versions (id, entry_id, version, title, body, tags, status, changed_by, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(uid('kv_'), row.id, row.version || 1, row.title, row.body, row.tags, row.status, by, now());

export async function listEntries(db, q = {}) {
  await seedKnowledge(db);
  const where = [], args = [];
  if (q.domain) { where.push('e.domain = ?'); args.push(q.domain); }
  if (q.status) { where.push('e.status = ?'); args.push(q.status); } else { where.push("e.status != 'deprecated'"); }
  if (q.kind) { where.push('e.kind = ?'); args.push(q.kind); }
  if (q.q) { where.push('(e.title LIKE ? OR e.body LIKE ? OR e.tags LIKE ?)'); const s = `%${q.q}%`; args.push(s, s, s); }
  const limit = Math.min(200, Number(q.limit) || 50), offset = Math.max(0, Number(q.offset) || 0);
  const sql = `SELECT e.*, s.title source_title, s.url source_url, s.license source_license, s.reliability source_reliability
    FROM knowledge_entries e LEFT JOIN knowledge_sources s ON s.id = e.source_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY e.domain, e.topic, e.title LIMIT ? OFFSET ?`;
  const rows = await all(db, sql, ...args, limit, offset);
  const total = (await first(db, `SELECT COUNT(*) n FROM knowledge_entries e ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`, ...args)).n;
  return { entries: rows.map(rowToEntry), total };
}

export async function getEntry(db, id) {
  const row = await first(db, `SELECT e.*, s.title source_title, s.url source_url, s.license source_license, s.reliability source_reliability
    FROM knowledge_entries e LEFT JOIN knowledge_sources s ON s.id = e.source_id WHERE e.id = ?`, id);
  if (!row) throw bad('Knowledge entry not found', 404);
  const versions = await all(db, 'SELECT * FROM knowledge_versions WHERE entry_id = ? ORDER BY version DESC, created_at DESC', id);
  return { entry: rowToEntry(row), versions: versions.map((v) => ({ ...v, tags: parse(v.tags, []) })) };
}

const cleanTags = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((t) => str(t, 60).toLowerCase()).filter(Boolean).slice(0, 30);

// Create (no id) or edit an entry. Edits keep the previous text as a version and mark the row as owner-edited.
export async function saveEntry(db, body, id = null, by = 'owner') {
  await seedKnowledge(db);
  const fields = {
    domain: oneOf(body.domain, Object.keys(DOMAINS), null),
    topic: str(body.topic, 80) || 'general',
    title: str(body.title, 160),
    body: str(body.body, 4000),
    kind: oneOf(body.kind, KINDS, 'suggestion'),
    tags: JSON.stringify(cleanTags(body.tags)),
    confidence: Math.max(0, Math.min(1, Number(body.confidence ?? 0.6))),
    source_id: str(body.source_id, 40) || null,
  };
  const t = now();
  if (!id) {
    if (!fields.domain) throw bad('Choose a domain');
    if (!fields.title || !fields.body) throw bad('Title and text are required');
    const nid = uid('kn_');
    const status = oneOf(body.status, ['approved', 'draft'], 'draft');
    await run(db, `INSERT INTO knowledge_entries (id, domain, topic, title, body, kind, tags, source_id, confidence, status, version, origin,
      user_edited, ingest_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?, ?)`,
    nid, fields.domain, fields.topic, fields.title, fields.body, fields.kind, fields.tags, fields.source_id, fields.confidence, status,
    oneOf(body.origin, ['user', 'ingest', 'feedback'], 'user'), str(body.ingest_id, 40) || null, t, t);
    touch();
    return (await getEntry(db, nid)).entry;
  }
  const row = await first(db, 'SELECT * FROM knowledge_entries WHERE id = ?', id);
  if (!row) throw bad('Knowledge entry not found', 404);
  const next = {
    domain: fields.domain || row.domain, topic: body.topic !== undefined ? fields.topic : row.topic,
    title: body.title !== undefined ? fields.title || row.title : row.title, body: body.body !== undefined ? fields.body || row.body : row.body,
    kind: body.kind !== undefined ? fields.kind : row.kind, tags: body.tags !== undefined ? fields.tags : row.tags,
    confidence: body.confidence !== undefined ? fields.confidence : row.confidence, source_id: body.source_id !== undefined ? fields.source_id : row.source_id,
    status: body.status !== undefined ? oneOf(body.status, STATUSES, row.status) : row.status,
  };
  const textChanged = next.title !== row.title || next.body !== row.body || next.tags !== row.tags;
  await db.batch([
    versionStmt(db, row, by),
    db.prepare(`UPDATE knowledge_entries SET domain = ?, topic = ?, title = ?, body = ?, kind = ?, tags = ?, confidence = ?, source_id = ?,
      status = ?, version = version + 1, user_edited = CASE WHEN ? THEN 1 ELSE user_edited END, updated_at = ? WHERE id = ?`)
      .bind(next.domain, next.topic, next.title, next.body, next.kind, next.tags, next.confidence, next.source_id, next.status, textChanged ? 1 : 0, t, id),
  ]);
  touch();
  return (await getEntry(db, id)).entry;
}

export async function restoreEntryVersion(db, id, versionId) {
  const v = await first(db, 'SELECT * FROM knowledge_versions WHERE id = ? AND entry_id = ?', versionId, id);
  if (!v) throw bad('Version not found', 404);
  return saveEntry(db, { title: v.title, body: v.body, tags: parse(v.tags, []), status: v.status === 'deprecated' ? 'approved' : v.status }, id, 'restore');
}

// Removing: owner drafts and rejected ingests are deleted; anything else is deprecated so its history survives.
export async function removeEntry(db, id) {
  const row = await first(db, 'SELECT * FROM knowledge_entries WHERE id = ?', id);
  if (!row) throw bad('Knowledge entry not found', 404);
  if (row.origin !== 'seed' && ['draft', 'rejected'].includes(row.status)) {
    await db.batch([db.prepare('DELETE FROM knowledge_versions WHERE entry_id = ?').bind(id), db.prepare('DELETE FROM knowledge_entries WHERE id = ?').bind(id)]);
    touch();
    return { deleted: true };
  }
  await saveEntry(db, { status: 'deprecated' }, id, 'owner');
  return { deprecated: true };
}

export async function listSources(db) {
  await seedKnowledge(db);
  return all(db, `SELECT s.*, (SELECT COUNT(*) FROM knowledge_entries e WHERE e.source_id = s.id AND e.status != 'deprecated') entries
    FROM knowledge_sources s ORDER BY s.kind, s.title`);
}

export async function saveSource(db, body, id = null) {
  const url = str(body.url, 600);
  if (url && !/^https:\/\//i.test(url)) throw bad('Source links must start with https://');
  const f = {
    title: str(body.title, 200), url: url || null, publisher: str(body.publisher, 120) || null,
    kind: oneOf(body.kind, ['education', 'reference', 'culture', 'documentation', 'user', 'research'], 'reference'),
    license: str(body.license, 160) || null, reliability: oneOf(body.reliability, ['high', 'medium', 'low'], 'medium'), notes: str(body.notes, 1000) || null,
  };
  if (!id) {
    if (!f.title) throw bad('A source needs a title');
    const nid = uid('src_');
    await run(db, `INSERT INTO knowledge_sources (id, key, title, url, publisher, kind, license, reliability, check_status, notes, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'unchecked', ?, ?)`, nid, `user_${nid}`, f.title, f.url, f.publisher, f.kind, f.license, f.reliability, f.notes, now());
    return first(db, 'SELECT * FROM knowledge_sources WHERE id = ?', nid);
  }
  const row = await first(db, 'SELECT * FROM knowledge_sources WHERE id = ?', id);
  if (!row) throw bad('Source not found', 404);
  await run(db, 'UPDATE knowledge_sources SET title = ?, url = ?, publisher = ?, kind = ?, license = ?, reliability = ?, notes = ? WHERE id = ?',
    f.title || row.title, body.url !== undefined ? f.url : row.url, f.publisher ?? row.publisher, f.kind, f.license ?? row.license, f.reliability, f.notes ?? row.notes, id);
  touch();
  return first(db, 'SELECT * FROM knowledge_sources WHERE id = ?', id);
}

// Checks a source link with a HEAD/GET request (no content is stored). Network failures are recorded, never thrown.
export async function checkSource(db, id, fetcher = fetch) {
  const row = await first(db, 'SELECT * FROM knowledge_sources WHERE id = ?', id);
  if (!row) throw bad('Source not found', 404);
  if (!row.url) return row;
  let status = 'unreachable';
  try {
    const res = await fetcher(row.url, { method: 'GET', redirect: 'follow', headers: { 'user-agent': 'AI-Film-Director-Studio/1 (link check)' }, signal: AbortSignal.timeout(8000) });
    status = res.ok ? 'ok' : `http_${res.status}`;
    try { await res.body?.cancel(); } catch { /* ignore */ }
  } catch { status = 'unreachable'; }
  await run(db, 'UPDATE knowledge_sources SET check_status = ?, checked_at = ?, accessed_at = CASE WHEN ? = \'ok\' THEN ? ELSE accessed_at END WHERE id = ?',
    status, now(), status, now(), id);
  return first(db, 'SELECT * FROM knowledge_sources WHERE id = ?', id);
}

export async function knowledgeStatus(db) {
  await seedKnowledge(db);
  const byDomain = await all(db, `SELECT domain, status, COUNT(*) n FROM knowledge_entries GROUP BY domain, status`);
  const byKind = await all(db, `SELECT kind, COUNT(*) n FROM knowledge_entries WHERE status = 'approved' GROUP BY kind`);
  const sources = await first(db, `SELECT COUNT(*) n, SUM(CASE WHEN check_status = 'ok' THEN 1 ELSE 0 END) ok,
    SUM(CASE WHEN check_status = 'unchecked' THEN 1 ELSE 0 END) unchecked FROM knowledge_sources`);
  const ingests = await all(db, 'SELECT * FROM knowledge_ingests ORDER BY created_at DESC LIMIT 10');
  const domains = Object.entries(DOMAINS).map(([key, d]) => {
    const rows = byDomain.filter((r) => r.domain === key);
    const count = (s) => rows.find((r) => r.status === s)?.n || 0;
    return { key, label: d.label, expert: d.expert, approved: count('approved'), draft: count('draft'), conflict: count('conflict'), deprecated: count('deprecated') };
  });
  return { packVersion: PACK_VERSION, domains, kinds: byKind, sources, ingests };
}
