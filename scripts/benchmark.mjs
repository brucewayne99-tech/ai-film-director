// Director Intelligence benchmark (requests A–E). Free and offline: measures domain detection, retrieval
// relevance and per-model compilation. It does NOT measure visual quality (no images are generated) and uses the
// deterministic draft spec, not a live Director. Usage: node --no-warnings scripts/benchmark.mjs
import { fakeD1 } from '../test/helpers.js';
import { ensureSchema } from '../src/lib/db.js';
import { retrieve } from '../src/knowledge/retrieve.js';
import { draftSpec } from '../src/knowledge/spec.js';
import { compileSpec } from '../src/knowledge/compiler.js';
import { selectExperts, lintSpec } from '../src/knowledge/experts.js';

const CASES = [
  { id: 'A', kind: 'image', q: 'A realistic young adult Saudi woman with a Gulf aesthetic', expect: ['Nationality alone does not fix one face', 'Abaya styles', 'Natural skin texture'], domains: ['character', 'culture'] },
  { id: 'B', kind: 'image', q: 'A smartphone selfie of a woman in her bedroom', expect: ['Authentic selfie', 'Smartphone and UGC look', 'Bedroom dressing'], domains: ['photography', 'locations'] },
  { id: 'C', kind: 'image', q: 'A Saudi university campus environment', expect: ['Saudi university environments', 'Campus exteriors', 'Lecture hall dressing'], domains: ['locations', 'culture'] },
  { id: 'D', kind: 'image', q: 'A cinematic close-up portrait at golden hour', expect: ['Portrait lenses (85–135 mm)', 'Golden hour and blue hour', 'Film aesthetics'], domains: ['photography', 'lighting'] },
  { id: 'E', kind: 'video', q: 'Multi-shot continuity: she drives to university, walks to class and attends a lecture', expect: ['180-degree rule', 'Car interior shots', 'Lecture hall dressing'], domains: ['continuity', 'motion'] },
];
const MODELS = { image: ['google/gemini-3-pro-image', 'aliyun/qwen-image-3-0', 'openai/gpt-image-2'], video: ['bytedance/seedance-2-0-fast', 'aliyun/wan2-7/text-to-video', 'bytedance/seedance-2-0-economy'] };

const db = fakeD1();
await ensureSchema(db);
const rows = [];
for (const c of CASES) {
  const r = await retrieve(db, c.q, { kind: c.kind });
  const titles = r.entries.map((e) => e.title);
  const hit = c.expect.filter((t) => titles.includes(t)).length;
  const dom = c.domains.filter((d) => r.domains.slice(0, 4).some((x) => x.domain === d)).length;
  const spec = draftSpec(c.q, { kind: c.kind });
  const lint = lintSpec(spec, selectExperts(r.domains, c.kind));
  const compiled = MODELS[c.kind].map((m) => { const x = compileSpec(spec, m); return { model: m, chars: x.prompt.length, negative: Boolean(x.negative), settings: x.settings, warnings: x.warnings.length }; });
  rows.push({ id: c.id, query: c.q, domains: r.domains.slice(0, 4).map((d) => d.domain), domainRecall: `${dom}/${c.domains.length}`, expectedHits: `${hit}/${c.expect.length}`, top5: titles.slice(0, 5), lintGaps: lint.length, compiled });
}
for (const r of rows) {
  console.log(`\n${r.id}. ${r.query}\n  domains: ${r.domains.join(', ')} (expected found ${r.domainRecall})\n  expected knowledge retrieved: ${r.expectedHits}\n  top: ${r.top5.join(' | ')}\n  spec gaps flagged by experts (draft spec, no Director): ${r.lintGaps}`);
  for (const c of r.compiled) console.log(`  → ${c.model}: ${c.chars} chars, negative field ${c.negative ? 'used' : 'not supported'}, settings ${JSON.stringify(c.settings)}, ${c.warnings} model note(s)`);
}
if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 2));
