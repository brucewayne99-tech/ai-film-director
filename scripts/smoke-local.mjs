// Usage: npx wrangler dev --local --port 8799 --var APP_PASSWORD:local --var ICREAT_API_KEY:sk-local
//        node scripts/smoke-local.mjs   (BASE=http://localhost:8799 by default)
// Smoke test against `wrangler dev --local` (real workerd runtime, local D1 SQLite and local R2). No paid calls.
import { readFileSync } from 'node:fs';
const B = process.env.BASE || 'http://localhost:8799';
let ok = 0, bad = 0;
const check = (name, cond, extra = '') => { if (cond) ok++; else bad++; console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ` — ${extra}` : ''}`); };
const login = await fetch(`${B}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'local' }) });
const { token } = await login.json();
const cookie = (login.headers.get('set-cookie') || '').split(';')[0];
check('login returns a token and an HttpOnly cookie', token && /HttpOnly/i.test(login.headers.get('set-cookie') || ''));
const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const j = async (m, p, body) => { const r = await fetch(`${B}${p}`, { method: m, headers: H, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => ({})) }; };

const idx = await fetch(`${B}/`);
check('index has CSP header', /script-src 'self'/.test(idx.headers.get('content-security-policy') || ''), idx.headers.get('content-security-policy')?.slice(0, 40));
const mjs = await fetch(`${B}/vendor/mediabunny.min.mjs`);
check('vendored mediabunny served as JavaScript', /javascript/.test(mjs.headers.get('content-type') || ''), mjs.headers.get('content-type'));
check('wrong password rejected', (await fetch(`${B}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"nope"}' })).status === 401);

const cat = await j('GET', '/api/catalog');
check('catalog has verification states', cat.data.models?.every((m) => ['verified', 'documented', 'experimental', 'unavailable'].includes(m.verification)), `${cat.data.models?.length} models`);

// Upload an image to R2 and read it back: private.
const png = readFileSync(new URL('./sample.png', import.meta.url));
const up = await (await fetch(`${B}/api/media`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png' }, body: png })).json();
check('upload to local R2', /^up\/\w+\.png$/.test(up.key), up.key);
const path = new URL(up.url).pathname;
check('media without sign-in is refused', (await fetch(`${B}${path}`)).status === 401);
const withCookie = await fetch(`${B}${path}`, { headers: { cookie } });
check('media with session cookie is served', withCookie.status === 200 && Buffer.from(await withCookie.arrayBuffer()).equals(png));
check('media range request works', (await fetch(`${B}${path}`, { headers: { cookie, range: 'bytes=0-9' } })).status === 206);

// Frame upload and saving a frame on an asset.
const fr = await (await fetch(`${B}/api/media?purpose=frame`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png' }, body: png })).json();
check('frame upload uses the frm/ prefix', /^frm\//.test(fr.key), fr.key);

// Projects, episodes, clips, scenes, order.
const proj = await j('POST', '/api/projects', { title: 'Wrangler smoke', aspect: '9:16' });
const pid = (proj.data.project || proj.data).id;
check('create project in D1', proj.status === 200 && pid);
const ep = await j('POST', `/api/projects/${pid}/episodes`, { title: 'Ep 1', clips: 3, clip_seconds: 5, model_id: 'bytedance/seedance-2-0-fast', settings: { aspect: '9:16', resolution: '720p', duration: 5 } });
const eid = ep.data.episode?.id;
check('create episode with 3 clips', ep.status === 200 && eid);
let e = await j('GET', `/api/episodes/${eid}`);
const ids = e.data.clips.map((c) => c.id);
check('episode returns clips, scenes, exports', ids.length === 3 && Array.isArray(e.data.scenes) && Array.isArray(e.data.exports));
const sc = await j('POST', `/api/episodes/${eid}/scenes`, { title: 'Porch', location: 'Porch', time_of_day: 'night' });
check('add scene', sc.status === 200, JSON.stringify(sc.data).slice(0, 80));
const sceneId = (await j('GET', `/api/episodes/${eid}`)).data.scenes[0]?.id;
const upd = await j('PATCH', `/api/clips/${ids[1]}`, { prompt: 'She knocks', continuity: 'new_location', scene_id: sceneId, characters: [], refs: [{ url: up.url, role: 'style' }] });
check('update clip continuity, scene and refs', upd.status === 200);
const ord = await j('PUT', `/api/episodes/${eid}/order`, { ids: [ids[2], ids[0], ids[1]] });
e = await j('GET', `/api/episodes/${eid}`);
check('reorder clips', ord.status === 200 && e.data.clips.map((c) => c.id).join() === [ids[2], ids[0], ids[1]].join());
const moved = e.data.clips.find((c) => c.id === ids[1]);
check('clip keeps its fields after reorder', moved.continuity === 'new_location' && moved.scene_id === sceneId && moved.refs.length === 1);
const plan = await j('GET', `/api/clips/${ids[1]}/plan`);
check('plan preview builds the request without sending it', plan.status === 200 && plan.data.input?.prompt === 'She knocks' && plan.data.continuity === 'new_location', JSON.stringify(plan.data.notes));
check('approving a clip without a take is refused', (await j('PATCH', `/api/clips/${ids[0]}`, { approved: true })).status === 400);

// Export: upload an MP4 and register it.
const mp4 = readFileSync(new URL('../test/fixtures/a.mp4', import.meta.url));
const upv = await (await fetch(`${B}/api/media`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'video/mp4' }, body: mp4 })).json();
const ex = await j('POST', `/api/episodes/${eid}/exports`, { url: upv.url, media_key: upv.key, clips: [], seconds: 2, method: 'remux', bytes: mp4.length });
e = await j('GET', `/api/episodes/${eid}`);
check('save stitched export', ex.status === 200 && e.data.exports.length === 1 && e.data.exports[0].meta.method === 'remux');

// Spend limit blocks before anything is sent to iCreat.
check('set daily limit', (await j('PUT', '/api/limits', { daily_limit_usd: 0 })).status === 200);
const job = await j('POST', '/api/jobs', { idemKey: `smoke-${Date.now()}`, model_id: 'bytedance/seedance-2-0-fast', input: { prompt: 'x', aspect: '9:16', resolution: '720p', duration: 5 } });
check('over-limit generation stopped with 402 daily_limit (nothing sent)', job.status === 402 && job.data.code === 'daily_limit', job.data.error?.slice(0, 80));
check('clear daily limit', (await j('PUT', '/api/limits', { daily_limit_usd: null })).data.daily_limit_usd === null);

const hist = await j('GET', '/api/history?limit=5');
check('history endpoint on D1', hist.status === 200 && Array.isArray(hist.data.items));
check('history counts on D1', (await j('GET', '/api/history/counts')).status === 200);
const assets = await j('GET', `/api/assets?limit=5`);
const aid = assets.data.assets?.[0]?.id;
check('hide asset', aid && (await j('PATCH', `/api/assets/${aid}`, { hidden: true })).status === 200);
check('hidden asset listed under hidden=1', (await j('GET', '/api/assets?hidden=1')).data.assets.some((a) => a.id === aid));
check('restore asset', (await j('PATCH', `/api/assets/${aid}`, { hidden: false })).status === 200);
check('frame saved on asset', (await j('POST', `/api/assets/${aid}/frames`, { which: 'last', url: fr.url, media_key: fr.key })).status === 200);

// Visual Director on real D1 (migration 5): free paths only; nothing reaches iCreat.
const vreq = 'Saudi woman, 35, curvy, deep bronze skin, black curly hair, at a Riyadh café';
const vspec = { kind: 'image', subjects: [{ age: '35', identity: { face: 'porcelain skin, ice-blue eyes' } }], environment: { location: 'Riyadh cafe' } };
const vc0 = await j('POST', '/api/intelligence/compile', { spec: vspec, model_id: 'aliyun/qwen-image-3-0', request: vreq });
check('visual compile: unapproved profile adds nothing (owner skin kept, porcelain removed)', vc0.status === 200 && vc0.data.visual?.contract?.profile_on === false && /deep bronze skin/.test(vc0.data.compiled.prompt) && !/porcelain/.test(vc0.data.compiled.prompt), vc0.data.visual?.contract?.profile_on);
await j('POST', '/api/visual/profiles/gulf/review', { reviewed: true });
const vc = await j('POST', '/api/intelligence/compile', { spec: vspec, model_id: 'aliyun/qwen-image-3-0', request: vreq });
await j('POST', '/api/visual/profiles/gulf/review', { reviewed: false });
check('visual compile (Gulf approved): anchor first, owner skin wins, uncommon ice-blue eyes kept as a note', vc.status === 200 && /^Main subject: a 35-year-old Saudi Arabian woman/.test(vc.data.compiled?.prompt || '') && !/porcelain/.test(vc.data.compiled.prompt) && /ice-blue/.test(vc.data.compiled.prompt) && vc.data.visual.validation.checks.some((c) => c.severity === 'note'), vc.data.visual?.validation?.status);
// Diversity library on real D1: two short requests in one project get different faces and are not blocked.
await j('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'director' });
const dv = [];
for (let i = 0; i < 2; i++) dv.push(await j('POST', '/api/intelligence/compose', { project_id: pid, kind: 'image', model_id: 'aliyun/qwen-image-3-0', request: 'a beautiful Saudi woman', mode: 'complete', offline: true }));
check('diversity: short request filled in, not blocked, no repeat face', dv.every((x) => x.status === 200 && x.data.visual.validation.status !== 'blocked' && x.data.spec.subjects[0].identity.skin) && dv[0].data.spec.subjects[0].identity.skin !== dv[1].data.spec.subjects[0].identity.skin, dv.map((x) => x.status));
await j('PUT', '/api/modes', { project_id: pid, kind: 'image', mode: 'manual' });
const vv = await j('POST', '/api/intelligence/validate', { request: vreq, spec: vspec, model_id: 'aliyun/qwen-image-3-0', prompt: 'A pale blonde woman.' });
check('visual validate blocks a prompt that drops the must-haves', vv.data.validation?.status === 'blocked');
const rule = await j('POST', '/api/corrections', { gender: 'woman', region: 'gulf', age_band: 'adult', attribute: 'eyes', model_id: 'aliyun/qwen-image-3-0', value: 'dark brown eyes' });
check('correction rule saved on D1', rule.status === 200 && rule.data.rule?.model_id === 'aliyun/qwen-image-3-0');
check('correction rule deleted', (await j('DELETE', `/api/corrections/${rule.data.rule.id}`)).status === 200);
const bsim = await j('POST', '/api/benchmark', { mode: 'simulated' });
check('simulated benchmark: 32 blind items, labelled simulated', bsim.status === 200 && bsim.data.items?.length === 32 && bsim.data.run.mode === 'simulated' && bsim.data.items.every((i) => !i.pipeline && !i.url), bsim.data.run?.estimate_usd);
check('paid benchmark refused without the owner setting', (await j('POST', '/api/benchmark', { mode: 'real' })).status === 403);
check('regional profiles listed', (await j('GET', '/api/visual/profiles')).data.profiles?.length === 2);

check('delete project', (await j('DELETE', `/api/projects/${pid}`)).status === 200);
console.log(`\n${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
