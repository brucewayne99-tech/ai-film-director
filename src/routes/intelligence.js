// HTTP routes for Director Intelligence: knowledge, sources, ingestion, visual references, retrieval preview,
// compose/revise/recompile, critic, feedback and preferences. Registered from worker.js.
import { str } from '../lib/http.js';
import { first, parse } from '../lib/db.js';
import { icreat } from '../lib/icreat.js';
import * as K from '../knowledge/store.js';
import * as R from '../knowledge/refs.js';
import * as F from '../knowledge/feedback.js';
import { retrieve, retrieveRefs, activePreferences, contextBlock } from '../knowledge/retrieve.js';
import { compose, brief, revise, recompile } from '../knowledge/compose.js';
import { LOOKS, BODIES } from '../knowledge/looks.js';
import { critique, visionPrompt } from '../knowledge/critic.js';
import { ingest } from '../knowledge/ingest.js';
import { modelProfile } from '../knowledge/compiler.js';
import { selectExperts, EXPERTS } from '../knowledge/experts.js';
import { DOMAINS } from '../knowledge/packs.js';
import { usable } from '../catalog/models.js';
import { getDirector } from './directors.js';
import { directorCall } from '../director/adapter.js';
import { recordUsage } from './projects.js';

export function register(route, needDb) {
  route('GET', '/api/intelligence/status', async ({ env }) => ({ ...(await K.knowledgeStatus(needDb(env))), experts: Object.entries(EXPERTS).map(([key, e]) => ({ key, label: e.label, domains: e.domains })) }));
  route('GET', '/api/knowledge', async ({ env, url }) => K.listEntries(needDb(env), Object.fromEntries(url.searchParams)));
  route('POST', '/api/knowledge', async ({ env, body }) => ({ entry: await K.saveEntry(needDb(env), body) }));
  route('GET', '/api/knowledge/:id', async ({ env, p }) => K.getEntry(needDb(env), p.id));
  route('PATCH', '/api/knowledge/:id', async ({ env, p, body }) => ({ entry: await K.saveEntry(needDb(env), body, p.id) }));
  route('DELETE', '/api/knowledge/:id', async ({ env, p }) => K.removeEntry(needDb(env), p.id));
  route('POST', '/api/knowledge/:id/restore/:vid', async ({ env, p }) => ({ entry: await K.restoreEntryVersion(needDb(env), p.id, p.vid) }));
  route('GET', '/api/knowledge-sources', async ({ env }) => ({ sources: await K.listSources(needDb(env)) }));
  route('POST', '/api/knowledge-sources', async ({ env, body }) => ({ source: await K.saveSource(needDb(env), body) }));
  route('PATCH', '/api/knowledge-sources/:id', async ({ env, p, body }) => ({ source: await K.saveSource(needDb(env), body, p.id) }));
  route('POST', '/api/knowledge-sources/:id/check', async ({ env, p }) => ({ source: await K.checkSource(needDb(env), p.id) }));
  route('POST', '/api/knowledge/ingest', async ({ env, body }) => ingest(env, needDb(env), body), { bodyLimit: 80_000 });

  // Retrieval preview: what the Director would receive for a request. No model is called.
  route('POST', '/api/intelligence/retrieve', async ({ env, body }) => {
    const db = needDb(env);
    const kind = body.kind === 'video' ? 'video' : 'image';
    const r = await retrieve(db, str(body.request, 4000), { kind });
    const refs = await retrieveRefs(db, str(body.request, 4000), { projectId: str(body.project_id, 40) || null });
    const preferences = await activePreferences(db, str(body.project_id, 40) || null);
    return { domains: r.domains, entries: r.entries, refs, preferences, experts: selectExperts(r.domains, kind), context: contextBlock({ entries: r.entries, refs, preferences }) };
  });
  route('GET', '/api/intelligence/models', async () => ({
    models: usable().map((m) => modelProfile(m)).filter(Boolean),
    note: 'Built only from the catalog: documented controls and the model\'s playbook. Nothing here is guessed.',
  }));
  route('GET', '/api/intelligence/domains', async () => ({ domains: Object.entries(DOMAINS).map(([key, d]) => ({ key, ...d })) }));

  route('GET', '/api/looks', async () => ({ looks: LOOKS, bodies: BODIES }));
  route('POST', '/api/intelligence/brief', async ({ env, body }) => brief(env, needDb(env), body), { bodyLimit: 60_000 });
  route('POST', '/api/intelligence/compose', async ({ env, body }) => compose(env, needDb(env), body), { bodyLimit: 60_000 });
  route('POST', '/api/intelligence/revise', async ({ env, body }) => revise(env, needDb(env), body), { bodyLimit: 60_000 });
  route('POST', '/api/intelligence/compile', async ({ body }) => recompile(body.spec || {}, str(body.model_id, 200), { seconds: Number(body.seconds) || undefined, aspect: str(body.aspect, 12) }), { bodyLimit: 60_000 });
  route('GET', '/api/intelligence/specs/:id', async ({ env, p }) => {
    const r = await first(needDb(env), 'SELECT * FROM creative_specs WHERE id = ?', p.id);
    return r ? { ...r, spec: parse(r.spec), compiled: parse(r.compiled), retrieval: parse(r.retrieval), experts: parse(r.experts) } : { spec: null };
  });

  // Critic: metadata checks always; a vision review only when the owner asks (one Director call).
  route('POST', '/api/intelligence/critic', async ({ env, body }) => {
    const db = needDb(env);
    const spec = body.spec || parse((await first(db, 'SELECT spec FROM creative_specs WHERE id = ?', str(body.spec_id, 40)))?.spec);
    if (!spec) return { error: 'No specification to check against' };
    let vision = null, visionError = null;
    if (body.vision === true && body.image_url) {
      try {
        const d = await getDirector(db, str(body.director_model, 200) || null);
        const content = [{ type: 'text', text: visionPrompt(spec) }, { type: 'image_url', image_url: { url: str(body.image_url, 2000) } }];
        if (body.reference_url) content.push({ type: 'text', text: 'Approved identity reference:' }, { type: 'image_url', image_url: { url: str(body.reference_url, 2000) } });
        const res = await directorCall(icreat(env), d, 'You are a careful visual quality reviewer for an AI film studio.', [{ role: 'user', content }], { strategy: 'text' });
        await recordUsage(db, str(body.project_id, 40) || null, d, 'critic', res.usage).catch(() => {});
        vision = res.read();
      } catch (e) { visionError = `The Director could not review the image: ${String(e.message).slice(0, 200)}`; }
    }
    return { ...critique(spec, str(body.model_id, 200) || spec.model_id, body.result || {}, vision), visionError };
  }, { bodyLimit: 60_000 });

  route('GET', '/api/visual-refs', async ({ env, url }) => ({ refs: await R.listRefs(needDb(env), Object.fromEntries(url.searchParams)), categories: R.REF_CATEGORIES }));
  route('POST', '/api/visual-refs', async ({ env, body, origin }) => ({ ref: await R.saveRef(needDb(env), body, null, origin) }));
  route('PATCH', '/api/visual-refs/:id', async ({ env, p, body }) => ({ ref: await R.saveRef(needDb(env), body, p.id) }));
  route('DELETE', '/api/visual-refs/:id', async ({ env, p }) => R.deleteRef(needDb(env), p.id));

  route('GET', '/api/feedback', async ({ env, url }) => ({ feedback: await F.listFeedback(needDb(env), { project: url.searchParams.get('project') }), reasons: F.REASONS }));
  route('POST', '/api/feedback', async ({ env, body }) => F.recordFeedback(needDb(env), body));
  route('DELETE', '/api/feedback/:id', async ({ env, p }) => F.deleteFeedback(needDb(env), p.id));
  route('GET', '/api/preferences', async ({ env, url }) => ({ preferences: await F.listPreferences(needDb(env), { project: url.searchParams.get('project') }), suggestions: await F.suggestPreferences(needDb(env), url.searchParams.get('project')) }));
  route('POST', '/api/preferences', async ({ env, body }) => ({ preference: await F.savePreference(needDb(env), body) }));
  route('PATCH', '/api/preferences/:id', async ({ env, p, body }) => ({ preference: await F.savePreference(needDb(env), body, p.id) }));
  route('DELETE', '/api/preferences/:id', async ({ env, p }) => F.deletePreference(needDb(env), p.id));
}
