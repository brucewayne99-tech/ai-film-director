// Local preview: runs the Worker with an in-memory D1/R2 and a simulated iCreat API.
// Usage: node scripts/dev-server.mjs  (no credits are spent; nothing leaves this machine)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import worker from '../src/worker.js';
import { fakeD1, fakeR2 } from '../test/helpers.js';
import { setDevOrigin } from '../src/lib/urls.js';
import { getModel } from '../src/catalog/models.js';
import { PLAN as FILM_PLAN } from '../test/fixtures/saudi-plan.js';

const PORT = Number(process.env.PORT || 8788);
setDevOrigin(`http://localhost:${PORT}`);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.txt': 'text/plain', '.css': 'text/css', '.png': 'image/png' };
const realFetch = globalThis.fetch;
const png = await readFile(new URL('./sample.png', import.meta.url)).catch(() => Buffer.alloc(0));
const mp4 = await readFile(new URL('./sample.mp4', import.meta.url)).catch(() => Buffer.alloc(0));
let polls = 0;
const kinds = new Map();

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith('https://api.icreat.ai/v1/chat/completions')) {
    const body = JSON.parse(init.body);
    if (String(body.messages?.[0]?.content || '').includes('"prompt": "the prompt for the generation model')) {
      return Response.json({ choices: [{ message: { content: JSON.stringify({ prompt: 'Rain streaks down the window; Lina, 27, long dark wavy hair, red-white striped sweater, turns slowly toward camera, warm lamp light, slow push-in.', notes: 'Kept your idea, added camera and light.' }) } }] });
    }
    const sys = String(body.messages?.[0]?.content || '');
    const reply = (obj) => Response.json({ choices: [{ message: { content: JSON.stringify(obj) } }], usage: { prompt_tokens: 800, completion_tokens: 400 } });
    if (sys.includes('directing a short film')) return reply({ plan: FILM_PLAN, explanation: 'Five scenes and six shots: quiet routine, then independence on the road and in class.' });
    if (sys.includes('structured creative specification')) return reply({ explanation: 'Warm, natural portrait with campus details; identity from your words only.', spec: {
      intent: 'Natural campus portrait', subjects: [{ name: 'Noura', age: '24', identity: { face: 'oval face, soft jawline', eyes: 'almond, dark brown', skin: 'medium, warm undertone, visible pores', hair: 'covered by a beige chiffon shayla' },
        styling: { wardrobe: 'open beige linen abaya over cream blouse', makeup: 'soft natural makeup, defined brows', accessories: 'small gold watch' }, expression: 'calm half smile', pose: 'walking, books in arm' }],
      environment: { location: 'university courtyard with palms and shaded colonnade', region: 'Riyadh', time_of_day: 'late afternoon', set_dressing: 'students far in background, stone benches', props: ['books'] },
      camera: { shot_size: 'medium close-up', angle: 'eye level', lens: '85 mm', aperture: 'f/2' }, lighting: { setup: 'low sun', direction: 'from camera left', color_temperature: 'warm 4000K', quality: 'soft' },
      color: { palette: 'sand, cream, soft green', grade: 'warm natural' }, style: { medium: 'photograph', realism: ['natural skin texture', 'natural hands'] },
      negatives: ['extra fingers', 'plastic skin', 'text'], aspect: '4:5', assumptions: ['Chose late afternoon light'] } });
    if (sys.includes('Return only the')) return reply({ patch: sys.includes('shot fields') ? { movement: 'dolly in' } : { lighting: { setup: 'warm bedside lamp, pre-dawn' } } });
    if (body.max_tokens === 40 || body.max_tokens === 80) {
      if (body.tools) return Response.json({ choices: [{ message: { tool_calls: [{ function: { name: 'ping', arguments: '{"value":1}' } }] } }] });
      return Response.json({ choices: [{ message: { content: '{"ok": true}' } }] });
    }
    const plan = {
      reply: 'I see a quiet, rain-soaked drama. Here is a concept, a bible, two characters and a 6-shot plan. I also propose the first keyframe.',
      questions: ['Should the ending stay ambiguous?'],
      actions: [
        { type: 'set_concept', title: 'Storm Door', logline: 'Soaked and out of options, Lina knocks on the one door she swore never to open again.', treatment: 'A single night. Rain outside, warm lamps inside.', genre: 'Drama', tone: 'quiet, intimate' },
        { type: 'set_bible', bible: { palette: 'cold teal exterior, amber interior', lighting: 'motivated practicals, wet reflections', camera: 'handheld close-ups, static wides', editingRhythm: 'slow, holds on faces' } },
        { type: 'upsert_character', name: 'Lina', description: 'Woman, 27, tired eyes', hair: 'long dark wavy, wet', wardrobe: 'red-white striped sweater' },
        { type: 'upsert_character', name: 'Adam', description: 'Man, 45, grey stubble', wardrobe: 'grey t-shirt' },
        { type: 'upsert_location', name: 'Porch', description: 'Brick house porch at night, heavy rain', timeOfDay: 'night', weather: 'rain' },
        { type: 'set_shots', shots: [1, 2, 3, 4, 5, 6].map((n) => ({ id: `SH${n}`, scene: 'S1', seconds: 5, purpose: 'build tension', action: ['Wide: house in rain', 'Lina knocks', 'Door opens', 'Adam stares', 'She steps in', 'Towel on shoulders'][n - 1], framing: n % 2 ? 'wide' : 'close-up', characters: n > 1 ? ['Lina'] : [], imagePrompt: `Shot ${n}, rain, night`, videoPrompt: `Shot ${n} motion` })) },
        { type: 'generate', shotId: 'SH2', stage: 'keyframe', modelId: 'google/gemini-3-1-flash-image', prompt: 'Close-up of Lina knocking, rain on her face, porch light', useCharacterRefs: ['Lina'] },
      ],
    };
    return Response.json({ choices: [{ message: { content: JSON.stringify(plan) } }] });
  }
  if (u.startsWith('https://api.icreat.ai/v1/task/submit/')) { const id = `tk_${Date.now()}_${Math.round(Math.random() * 1e6)}`; const model = getModel(decodeURIComponent(u.split('/task/submit/')[1] || ''));
    kinds.set(id, model?.tasks.some((t) => t.includes('video')) || u.includes('video') ? 'mp4' : 'png'); return Response.json({ task_id: id }); }
  if (u.startsWith('https://api.icreat.ai/v1/task/result')) {
    const id = JSON.parse(init.body).task_id;
    if (++polls % 2) return Response.json({ status: 'RUNNING', result: [] });
    return Response.json({ status: 'SUCCEEDED', result: [{ url: `https://cdn.mock/${id}.${kinds.get(id) || 'png'}` }], costUSD: 0.04 });
  }
  if (u.startsWith('https://cdn.mock/')) return new Response(u.endsWith('.mp4') ? mp4 : png, { headers: { 'content-type': u.endsWith('.mp4') ? 'video/mp4' : 'image/png' } });
  if (u.startsWith('https://api.icreat.ai/v1/models')) return new Response('not found', { status: 404 });
  return realFetch(url, init);
};

const env = {
  ICREAT_API_KEY: 'sk-local', APP_PASSWORD: 'local', DB: fakeD1(), MEDIA: fakeR2(),
  ASSETS: { fetch: async (req) => {
    let path = new URL(req.url).pathname;
    if (path === '/') path = '/index.html';
    // Same security headers as production (public/_headers applies to every static file).
    const extra = Object.fromEntries((await readFile('public/_headers', 'utf8').catch(() => '')).split('\n').filter((l) => /^\s+[\w-]+:/.test(l)).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
    try { return new Response(await readFile(join('public', path)), { headers: { ...extra, 'content-type': types[extname(path)] || 'application/octet-stream' } }); }
    catch { return new Response('Not found', { status: 404 }); }
  } },
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
  const waits = [];
  const out = await worker.fetch(request, env, { waitUntil: (p) => waits.push(p) });
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
  await Promise.all(waits);
}).listen(PORT, () => console.log(`Studio preview on http://localhost:${PORT} (password: local)`));
