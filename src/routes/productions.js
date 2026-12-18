// HTTP routes for Story-to-Film productions. Paid steps (references, start, regenerate) require confirm=true
// and a budget in the request body; everything else is free.
import { str } from '../lib/http.js';
import * as O from '../production/orchestrator.js';

export function register(route, needDb) {
  route('GET', '/api/productions', async ({ env, url }) => ({ productions: await O.listProductions(needDb(env), url.searchParams.get('project')) }));
  route('POST', '/api/productions', async ({ env, body }) => O.createProduction(needDb(env), body), { bodyLimit: 40_000 });
  route('GET', '/api/productions/:id', async ({ env, p }) => O.view(needDb(env), p.id));
  route('POST', '/api/productions/:id/plan', async ({ env, p, body }) => O.planProduction(env, needDb(env), p.id, { director_model: body.director_model, notes: body.notes }));
  route('PUT', '/api/productions/:id/plan', async ({ env, p, body }) => O.updatePlan(needDb(env), p.id, body), { bodyLimit: 200_000 });
  route('POST', '/api/productions/:id/references', async ({ env, p, body, origin }) => O.generateRefs(env, needDb(env), p.id, body, origin));
  route('POST', '/api/productions/:id/references/:rid', async ({ env, p, body }) => O.refAction(env, needDb(env), p.id, p.rid, body));
  route('PUT', '/api/productions/:id/settings', async ({ env, p, body }) => O.updateSettings(needDb(env), p.id, body));
  route('POST', '/api/productions/:id/start', async ({ env, p, body, origin }) => O.startProduction(env, needDb(env), p.id, body, origin));
  route('POST', '/api/productions/:id/tick', async ({ env, p, origin }) => O.tick(env, needDb(env), p.id, origin));
  route('POST', '/api/productions/:id/shots/:sid', async ({ env, p, body, origin }) => O.shotAction(env, needDb(env), p.id, p.sid, body, origin));
  route('GET', '/api/productions/:id/assembly', async ({ env, p }) => ({ clips: await O.assemblyList(needDb(env), p.id) }));
  route('POST', '/api/productions/:id/complete', async ({ env, p, body }) => O.completeProduction(env, needDb(env), p.id, { asset_id: str(body.asset_id, 40) }));
}
