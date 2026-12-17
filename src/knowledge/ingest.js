// Research ingestion. The owner gives a link (or pastes their own notes); the Studio extracts the text, the Director
// restates it as short structured records in its own words, and every record lands as a DRAFT for the owner to
// approve. Nothing is copied wholesale, robots.txt is respected, images are never taken from pages, and the
// source with its license note is stored for provenance. Records that overlap an approved entry are flagged as
// possible conflicts instead of replacing it.
import { all, first, run } from '../lib/db.js';
import { uid, now } from '../lib/ids.js';
import { bad, str, oneOf } from '../lib/http.js';
import { icreat } from '../lib/icreat.js';
import { strategyFor, directorCall } from '../director/adapter.js';
import { getDirector } from '../routes/directors.js';
import { DOMAINS } from './packs.js';
import { saveEntry, saveSource, seedKnowledge, KINDS } from './store.js';
import { tokenize } from './retrieve.js';

const UA = 'AI-Film-Director-Studio/1 (knowledge ingest; owner-initiated)';

export function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h\d|tr|section|article|br)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n\n').trim();
}

// Minimal robots.txt check for our user agent group and "*".
export function robotsAllows(robots, path) {
  let applies = false, rules = [];
  const groups = [];
  for (const line of String(robots || '').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)) {
    const [k, ...rest] = line.split(':');
    const v = rest.join(':').trim();
    if (/^user-agent$/i.test(k)) { if (!applies || rules.length) { rules = []; groups.push({ ua: v, rules }); } else groups.at(-1).ua += `,${v}`; applies = true; }
    else if (/^(dis)?allow$/i.test(k) && groups.length) { rules.push({ allow: /^allow$/i.test(k), path: v }); }
  }
  const g = groups.find((x) => /ai-film-director/i.test(x.ua)) || groups.find((x) => x.ua.split(',').some((u) => u.trim() === '*'));
  if (!g) return true;
  let best = null;
  for (const r of g.rules) if (r.path && path.startsWith(r.path) && (!best || r.path.length > best.path.length)) best = r;
  return !best || best.allow;
}

export function chunk(text, size = 6000) {
  const paras = text.split(/\n\n+/);
  const out = [];
  let cur = '';
  for (const p of paras) {
    if ((cur + p).length > size && cur) { out.push(cur); cur = ''; }
    cur += `${p}\n\n`;
  }
  if (cur.trim()) out.push(cur);
  return out.slice(0, 5);
}

const CONTRACT = (existing) => `## Your job now
Extract reusable visual-production knowledge from the SOURCE TEXT for an AI film studio's knowledge library.
Write every record in your own words (short summaries, at most 80 words each); never copy sentences. Skip anything not useful for images or video.
Classify each record: "fact" (checkable), "convention" (common professional practice), "aesthetic" (subjective taste), "suggestion" (advice).
Domains: ${Object.keys(DOMAINS).join(', ')}.
Never describe faces as typical of a nationality or ethnicity.
If a record contradicts one of these existing entries, put that entry's title in "conflicts_with": ${JSON.stringify(existing).slice(0, 4000)}
## Output format
{"records": [{"domain": "", "topic": "", "title": "", "body": "", "kind": "fact|convention|aesthetic|suggestion", "tags": [""], "confidence": 0.0, "conflicts_with": ""}]}`;

// Ingest a link or pasted text. `opts.fetcher` and `opts.structurer` let tests run without network or Director.
export async function ingest(env, db, body, opts = {}) {
  const url = str(body.url, 1000);
  const pasted = str(body.text, 60_000);
  const license = str(body.license, 160);
  if (!url && !pasted) throw bad('Give a link or paste text');
  if (url && !/^https:\/\//.test(url)) throw bad('Links must start with https://');
  const id = uid('ing_');
  const t = now();
  await run(db, 'INSERT INTO knowledge_ingests (id, url, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, url || null, str(body.title, 200) || url || 'Pasted notes', 'fetching', t, t);
  const fail = async (msg) => { await run(db, 'UPDATE knowledge_ingests SET status = ?, error = ?, updated_at = ? WHERE id = ?', 'failed', msg, now(), id); throw bad(msg, 422, { ingest_id: id }); };
  let text = pasted, title = str(body.title, 200);
  const fetcher = opts.fetcher || fetch;
  if (url) {
    const u = new URL(url);
    try {
      const rb = await fetcher(`${u.origin}/robots.txt`, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(6000) });
      if (rb.ok && !robotsAllows(await rb.text(), u.pathname)) await fail('This site\'s robots.txt does not allow automated reading of that page.');
    } catch (e) { if (e?.status === 422) throw e; }
    let res;
    try { res = await fetcher(url, { headers: { 'user-agent': UA, accept: 'text/html,text/plain' }, redirect: 'follow', signal: AbortSignal.timeout(10000) }); }
    catch { await fail('The page could not be reached.'); }
    if (!res.ok) await fail(`The page answered HTTP ${res.status}.`);
    const type = res.headers.get('content-type') || '';
    if (!/text\/(html|plain)|application\/xhtml/.test(type)) await fail(`Only web pages and plain text can be read (this is ${type || 'unknown'}). Images and PDFs are not ingested.`);
    const raw = (await res.text()).slice(0, 400_000);
    title ||= (raw.match(/<title[^>]*>([^<]{1,200})/i) || [])[1]?.trim() || url;
    text = type.includes('html') ? htmlToText(raw) : raw;
  }
  text = text.slice(0, 30_000);
  if (text.length < 200) await fail('Too little text to learn from.');
  const source = await saveSource(db, { title: title || 'Owner notes', url: url || null, kind: url ? 'research' : 'user', license: license || (url ? 'unknown, summarized only' : 'owner notes'), reliability: oneOf(body.reliability, ['high', 'medium', 'low'], url ? 'low' : 'medium') });
  await run(db, 'UPDATE knowledge_ingests SET source_id = ?, chars = ?, status = ?, updated_at = ? WHERE id = ?', source.id, text.length, 'structuring', now(), id);

  await seedKnowledge(db);
  const existing = await all(db, "SELECT id, title, domain FROM knowledge_entries WHERE status = 'approved'");
  let records = [];
  for (const part of chunk(text)) {
    let out;
    if (opts.structurer) out = await opts.structurer(part, existing);
    else {
      const d = await getDirector(db, str(body.director_model, 200) || null);
      const strategy = strategyFor(d.caps) === 'json' && d.protocol !== 'anthropic' ? 'json' : 'text';
      out = (await directorCall(icreat(env), d, CONTRACT(existing.map((e) => e.title)), [{ role: 'user', content: `SOURCE: ${title}\n\nSOURCE TEXT:\n${part}` }], { strategy })).read();
    }
    records.push(...(Array.isArray(out?.records) ? out.records : []));
  }
  records = records.slice(0, 40);
  const created = [];
  for (const r of records) {
    const domain = oneOf(r.domain, Object.keys(DOMAINS), null);
    if (!domain || !r.title || !r.body) continue;
    const titleToks = new Set(tokenize(r.title));
    const dupe = existing.find((e) => e.domain === domain && e.title.toLowerCase() === String(r.title).toLowerCase());
    if (dupe) continue;
    const conflict = r.conflicts_with ? existing.find((e) => e.title.toLowerCase() === String(r.conflicts_with).toLowerCase())
      : existing.find((e) => e.domain === domain && tokenize(e.title).filter((x) => titleToks.has(x)).length >= Math.max(2, titleToks.size - 1));
    const entry = await saveEntry(db, {
      domain, topic: r.topic, title: r.title, body: r.body, kind: oneOf(r.kind, KINDS, 'suggestion'), tags: r.tags,
      confidence: Math.min(0.7, Number(r.confidence) || 0.5), source_id: source.id, status: 'draft', origin: 'ingest', ingest_id: id,
    }, null, 'ingest');
    if (conflict) {
      await run(db, "UPDATE knowledge_entries SET status = 'conflict', conflict_with = ? WHERE id = ?", JSON.stringify([conflict.id]), entry.id);
      entry.status = 'conflict'; entry.conflict_with = [conflict.id];
    }
    created.push(entry);
  }
  await run(db, 'UPDATE knowledge_ingests SET status = ?, entries = ?, updated_at = ? WHERE id = ?', 'review', created.length, now(), id);
  return { ingest: await first(db, 'SELECT * FROM knowledge_ingests WHERE id = ?', id), entries: created, source };
}
