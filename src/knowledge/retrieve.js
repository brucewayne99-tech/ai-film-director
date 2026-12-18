// Retrieval engine: picks the domains a request touches, then ranks approved knowledge with BM25 over title, tags,
// topic and text (with a small synonym table). Runs inside the Worker with no paid embedding service; the index is
// cached per isolate and rebuilt when the library changes. retrieve() is the single entry point, so a vector index
// (for example Cloudflare Vectorize) can replace rank() later without touching callers.
import { all, parse } from '../lib/db.js';
import { seedKnowledge, knowledgeStamp, KIND_LABEL } from './store.js';
import { DOMAINS } from './packs.js';

const STOP = new Set('a an the and or of to in on at for with from by is are be as it its this that into over under her his their she he they them who while then than very some any my our your up down out about after before during'.split(' '));

// Request words → words the library uses. Kept small and explicit so results stay explainable.
const SYNONYMS = {
  ksa: ['saudi', 'gulf'], saudi: ['gulf', 'ksa'], riyadh: ['saudi', 'najdi'], jeddah: ['saudi', 'roshan', 'mashrabiya'], emirati: ['gulf', 'kandora'],
  uae: ['gulf', 'emirati'], dubai: ['gulf'], arab: ['arabic', 'gulf', 'levant'], jordanian: ['jordan', 'levant'], lebanese: ['lebanon', 'levant'],
  egyptian: ['egypt'], moroccan: ['morocco', 'maghreb'], korean: ['korea', 'east asia'], japanese: ['japan', 'east asia'], indian: ['india', 'south asia'],
  pakistani: ['pakistan', 'south asia'], ghanaian: ['ghana', 'africa'], french: ['paris', 'europe'],
  woman: ['women', 'female'], women: ['woman'], man: ['men', 'male'], men: ['man'], girl: ['woman', 'young adult'], guy: ['man'],
  selfie: ['front camera', 'phone', 'smartphone', 'ugc'], iphone: ['smartphone', 'phone'], phone: ['smartphone'], tiktok: ['ugc', 'vlog', 'smartphone'],
  ugc: ['smartphone', 'casual'], vlog: ['handheld', 'ugc'],
  closeup: ['close-up', 'portrait lens', '85mm'], 'close-up': ['close-up', 'portrait', '85mm', 'face'], cu: ['close-up'], ecu: ['extreme close-up'],
  wide: ['wide shot', 'establishing'], establishing: ['establishing shot', 'location'], cinematic: ['film look', 'color grading', 'lens', 'composition', 'shallow focus'],
  portrait: ['portrait lens', '85mm', 'face'], headshot: ['portrait', 'close-up', 'face'],
  university: ['campus', 'lecture hall', 'student'], college: ['university', 'campus'], uni: ['university'], lecture: ['lecture hall', 'classroom'],
  class: ['classroom', 'lecture hall'], student: ['university', 'campus'], school: ['classroom'],
  bedroom: ['bedroom', 'morning', 'bed'], bathroom: ['bathroom', 'sink', 'mirror'], teeth: ['toothbrush', 'bathroom'], brushing: ['toothbrush'],
  wakes: ['morning', 'bedroom', 'sleepwear'], wake: ['morning', 'bedroom'], morning: ['window light', 'golden hour'], dressed: ['outfit', 'wardrobe'],
  drives: ['driving', 'car'], drive: ['driving', 'car'], car: ['car', 'dashboard', 'vehicle'],
  realistic: ['realism', 'natural skin', 'photorealistic'], photorealistic: ['realism', 'photograph'], real: ['realism'],
  skin: ['skin texture', 'skin tone'], makeup: ['makeup', 'beauty'], glam: ['soft glam', 'makeup'], beauty: ['beauty', 'makeup'],
  outfit: ['outfit', 'wardrobe', 'styling'], dress: ['outfit', 'fabric'], fashion: ['styling', 'outfit', 'fabric'], hijab: ['head covering'],
  sunset: ['golden hour'], night: ['blue hour', 'practical lights'], neon: ['practical lights'], studio: ['studio lighting', 'softbox'],
  multi: ['continuity'], continuity: ['continuity', 'screen direction', 'match on action'], consistent: ['continuity', 'identity'], shots: ['shot size', 'coverage'],
  sequence: ['continuity', 'coverage', 'pacing'], scene: ['coverage', 'continuity'],
};

// Words that point to a domain even when no entry matches them literally.
const DOMAIN_CUES = {
  character: ['face', 'eyes', 'hair', 'skin', 'woman', 'man', 'girl', 'character', 'age', 'smile', 'expression', 'body', 'beautiful', 'person', 'adult'],
  culture: ['saudi', 'gulf', 'arab', 'jordan', 'levant', 'egypt', 'morocco', 'emirati', 'korean', 'japanese', 'indian', 'african', 'european', 'paris', 'traditional', 'abaya', 'thobe', 'hijab', 'majlis', 'riyadh', 'jeddah', 'amman', 'cairo'],
  photography: ['photo', 'camera', 'lens', 'shot', 'close-up', 'closeup', 'selfie', 'portrait', 'cinematic', 'angle', 'framing', 'composition', 'iphone', 'smartphone', 'editorial', 'film'],
  lighting: ['light', 'lighting', 'sunset', 'golden', 'night', 'shadow', 'lamp', 'window', 'neon', 'bright', 'dark', 'moody'],
  fashion: ['outfit', 'dress', 'wearing', 'clothes', 'fashion', 'abaya', 'makeup', 'jewelry', 'shoes', 'fabric', 'style', 'dressed', 'wardrobe'],
  locations: ['bedroom', 'bathroom', 'kitchen', 'university', 'campus', 'lecture', 'office', 'cafe', 'street', 'car', 'room', 'house', 'home', 'city', 'location'],
  realism: ['realistic', 'real', 'photorealistic', 'natural', 'skin', 'hands', 'detail', 'authentic'],
  motion: ['video', 'clip', 'camera move', 'walks', 'drives', 'moves', 'tracking', 'pan', 'dolly', 'motion', 'action', 'sequence', 'film', 'scene', 'shots'],
  continuity: ['continuity', 'consistent', 'same', 'multi', 'sequence', 'shots', 'scenes', 'episode'],
  prompting: ['prompt', 'model', 'reference', 'negative'],
};

export const tokenize = (text) => String(text || '').toLowerCase().replace(/close[\s-]?ups?/g, 'close-up').replace(/[^a-z0-9\u0600-\u06ff\s-]/g, ' ')
  .split(/\s+/).map((w) => w.replace(/^-+|-+$/g, '')).filter((w) => w && !STOP.has(w)).map(stem);
function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('es') && /(ches|shes|sses|xes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function expandQuery(text) {
  const raw = String(text || '').toLowerCase();
  const base = tokenize(raw);
  const extra = [];
  for (const [k, list] of Object.entries(SYNONYMS)) {
    if (base.includes(stem(k)) || (k.includes('-') && raw.includes(k))) for (const s of list) extra.push(...tokenize(s));
  }
  return { base, terms: [...new Set([...base, ...extra])], extra: new Set(extra.filter((t) => !base.includes(t))) };
}

export function classifyDomains(text, { kind } = {}) {
  const raw = String(text || '').toLowerCase();
  const toks = new Set(tokenize(raw));
  const scores = {};
  for (const [d, cues] of Object.entries(DOMAIN_CUES)) {
    scores[d] = cues.reduce((n, c) => n + (c.includes(' ') || c.includes('-') ? (raw.includes(c) ? 1 : 0) : toks.has(stem(c)) ? 1 : 0), 0);
  }
  if (kind === 'video') { scores.motion += 2; scores.continuity += 1; }
  // Any person or photographic request benefits from realism and prompt-structure knowledge.
  if (scores.character || scores.photography) scores.realism += 1;
  scores.prompting += 1;
  return Object.entries(scores).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([d, s]) => ({ domain: d, score: s, label: DOMAINS[d].label, expert: DOMAINS[d].expert }));
}

let cache = null;
async function loadIndex(db) {
  await seedKnowledge(db);
  if (cache && cache.stamp === knowledgeStamp() && cache.db === db && Date.now() - cache.at < 300_000) return cache;
  const rows = await all(db, `SELECT e.id, e.domain, e.topic, e.title, e.body, e.kind, e.tags, e.confidence, e.origin, e.version,
    s.key source_key, s.title source_title, s.url source_url, s.license source_license, s.reliability source_reliability
    FROM knowledge_entries e LEFT JOIN knowledge_sources s ON s.id = e.source_id WHERE e.status = 'approved'`);
  const docs = rows.map((r) => {
    const tags = parse(r.tags, []);
    // Field weighting: tags and title count more than body text.
    const terms = [...tokenize(tags.join(' ')), ...tokenize(tags.join(' ')), ...tokenize(r.title), ...tokenize(r.title), ...tokenize(r.topic), ...tokenize(r.body)];
    const tf = new Map();
    for (const t of terms) tf.set(t, (tf.get(t) || 0) + 1);
    return { row: { ...r, tags }, tf, len: terms.length };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avg = docs.reduce((n, d) => n + d.len, 0) / Math.max(1, docs.length);
  cache = { db, stamp: knowledgeStamp(), at: Date.now(), docs, df, avg, n: docs.length };
  return cache;
}
export const clearRetrievalCache = () => { cache = null; };

function bm25(idx, doc, terms, extra) {
  const k1 = 1.2, b = 0.75;
  let s = 0;
  const hits = [];
  for (const t of terms) {
    const f = doc.tf.get(t);
    if (!f) continue;
    const idf = Math.log(1 + (idx.n - idx.df.get(t) + 0.5) / (idx.df.get(t) + 0.5));
    const part = idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.len) / idx.avg)));
    s += extra.has(t) ? part * 0.6 : part; // expansions count, but less than the owner's own words
    hits.push(t);
  }
  return { score: s, hits };
}

// Returns the most relevant approved entries for the request, grouped by domain, plus the domains detected.
export async function retrieve(db, text, opts = {}) {
  const { limit = 12, kind = 'image', domains: forced } = opts;
  const idx = await loadIndex(db);
  const domains = forced?.length ? forced.map((d) => ({ domain: d, score: 1, label: DOMAINS[d]?.label, expert: DOMAINS[d]?.expert })) : classifyDomains(text, { kind });
  const weight = Object.fromEntries(domains.map((d, i) => [d.domain, 1 + Math.max(0, 0.5 - i * 0.08)]));
  const { base, terms, extra } = expandQuery(text);
  // Gender words narrow wardrobe entries: a request about a woman should not pull men's dress, and the reverse.
  const wantsW = base.some((t) => ['woman', 'women', 'female', 'girl', 'she', 'her'].includes(t)) || /\b(she|her)\b/i.test(text);
  const wantsM = base.some((t) => ['man', 'men', 'male', 'guy'].includes(t)) || /\b(he|his)\b/i.test(text);
  const scored = [];
  for (const doc of idx.docs) {
    const w = weight[doc.row.domain];
    if (!w) continue;
    const { score, hits } = bm25(idx, doc, terms, extra);
    if (score <= 0) continue;
    const tg = doc.row.tags;
    let g = 1;
    if (wantsW && !wantsM && tg.includes('men') && !tg.includes('women')) g = 0.3;
    if (wantsM && !wantsW && tg.includes('women') && !tg.includes('men')) g = 0.3;
    scored.push({ ...doc.row, score: +(score * w * g * (0.7 + 0.3 * (doc.row.confidence ?? 0.7))).toFixed(3), matched: hits });
  }
  scored.sort((a, b) => b.score - a.score);
  const floor = (scored[0]?.score || 0) * 0.12; // drop weak tail matches
  // Diversity: at most 4 entries per domain so one domain cannot crowd out the others.
  const per = {}, out = [];
  for (const e of scored) {
    if (e.score < floor) break;
    if ((per[e.domain] = (per[e.domain] || 0) + 1) > 4) continue;
    out.push(e);
    if (out.length >= limit) break;
  }
  return { query: text, domains, terms, entries: out, scanned: idx.n };
}

// Visual references that match the request (approved only). Never marks one as an identity authority on its own.
export async function retrieveRefs(db, text, { projectId = null, limit = 6 } = {}) {
  const rows = await all(db, `SELECT * FROM visual_refs WHERE status = 'approved' AND (project_id IS NULL OR project_id = ?) ORDER BY updated_at DESC LIMIT 400`, projectId);
  if (!rows.length) return [];
  const { terms } = expandQuery(text);
  const set = new Set(terms);
  return rows.map((r) => {
    const words = tokenize([r.title, r.description, r.category, r.region, r.style, r.lighting, r.composition, r.subject, parse(r.tags, []).join(' ')].join(' '));
    const hits = [...new Set(words.filter((w) => set.has(w)))];
    return { ...r, tags: parse(r.tags, []), identity_authority: Boolean(r.identity_authority), score: hits.length, matched: hits };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}

// Active preferences: project ones first, then global. Kept separate so the Director can say which applies.
export async function activePreferences(db, projectId) {
  const rows = await all(db, `SELECT * FROM preferences WHERE active = 1 AND (scope = 'global' OR (scope = 'project' AND project_id = ?))
    ORDER BY CASE scope WHEN 'project' THEN 0 ELSE 1 END, updated_at DESC LIMIT 40`, projectId || '');
  return rows;
}

// Structured context for the Director. Each line says what kind of knowledge it is and cites its source number.
export function contextBlock({ entries = [], refs = [], preferences = [] }) {
  if (!entries.length && !refs.length && !preferences.length) return '';
  const sources = [];
  const cite = (e) => {
    if (!e.source_title) return '';
    let i = sources.findIndex((s) => s.title === e.source_title);
    if (i < 0) { sources.push({ title: e.source_title, url: e.source_url, license: e.source_license }); i = sources.length - 1; }
    return ` [S${i + 1}]`;
  };
  const lines = ['STUDIO KNOWLEDGE (retrieved for this request; use what helps, ignore what does not apply):'];
  for (const e of entries) lines.push(`- (${KIND_LABEL[e.kind] || e.kind}; ${e.domain}) ${e.title}: ${e.body}${cite(e)}`);
  if (preferences.length) {
    lines.push('', 'OWNER PREFERENCES (learned from feedback; project preferences override global ones):');
    for (const p of preferences) lines.push(`- [${p.scope}${p.category ? `/${p.category}` : ''}] ${p.text}`);
  }
  if (refs.length) {
    lines.push('', 'APPROVED VISUAL REFERENCES that may fit (style or setting guidance; not identity unless marked):');
    for (const r of refs) lines.push(`- ${r.title || r.category || 'reference'}${r.identity_authority ? ' [IDENTITY AUTHORITY]' : ''}: ${r.description || ''} (${r.url || r.media_key || 'stored'})`);
  }
  if (sources.length) {
    lines.push('', 'SOURCES:');
    sources.forEach((s, i) => lines.push(`[S${i + 1}] ${s.title}${s.url ? ` ${s.url}` : ''}`));
  }
  lines.push('', 'Rules: facts are checkable; conventions are common professional practice; aesthetics are subjective taste; suggestions are Studio advice. Never infer a person\'s facial features from nationality or ethnicity.');
  return lines.join('\n');
}
