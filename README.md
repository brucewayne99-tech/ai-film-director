# AI Film Director Studio (studio-v2)

A private, mobile-first film production studio on Cloudflare Workers. You describe an idea, choose an AI Director model, approve its plan, and produce keyframes, videos and a finished cut with models from your iCreat.ai account.

## What's in it

| Area | What it does |
| --- | --- |
| **Multi-Director** | Every project picks its own Director model (any iCreat language model, built-in or added by ID). Switch at any time; the project lives in the database, not in the chat. "Test" measures tool calling and JSON mode with tiny requests; the Director then uses tools, JSON mode or validated text accordingly. |
| **Director brain** | One shared system prompt + full project context (concept, bible, script, characters with reference roles, locations, shots, continuity notes, model catalog with controls and playbooks). The Director returns **actions**, never API calls. |
| **Action layer** | `set_concept`, `set_bible`, `set_script`, `upsert_character`, `upsert_location`, `set_shots`, `update_shot` (revisions change only requested fields), `generate`, `continuity_note`. Invalid actions and unknown models are dropped with a reason. In *Assist* mode planning actions apply automatically; paid generations always need your approval. *Manual* mode asks for everything. |
| **Model catalog** | 99 image/video models from iCreat's docs, grouped by task, plus 17 Director candidates. Status: **ready** (documented schema, adapter built), **beta** (adapter, part of schema undocumented), **listed** (visible, cannot generate). |
| **Adapters** | Nano Banana 2 (+ text-to-image), Nano Banana Pro, Qwen Image 2.1 Turbo/Pro, GPT Image 2, Seedance 2.5 T2V/I2V, Seedance 2.0 / Fast / Mini, Wan 2.7 T2V/I2V (+ Spicy variants), MiniMax H3. Each builds its own payload; the UI only shows controls the model supports. Your prompt is never rewritten. |
| **Jobs** | Job row saved before submission, idempotency key per request, provider task ID stored immediately. A network failure marks the job `unknown` and is **never resent automatically**. Polling from the browser and a 5-minute cron (works after you close the app). Results are copied to R2 because provider URLs expire. Cost = `costUSD` returned by iCreat. |
| **Character Lab** | Library shared across projects: traits, identity lock, reference slots (face, front, ¾, both profiles, full body, back, outfit, style), approve preferred refs, versions, face comparison. Identity refs are always attached first. |
| **Storyboard** | Shot cards, reorder, per-shot editor, keyframe → video workflow, "save last frame" to continue the next shot, ask the Director to plan all missing keyframes or animations. |
| **Timeline & export** | Real tracks from project assets, trims, captions, fades, music/voice-over track with volume. Export renders in the browser (canvas + MediaRecorder) to WebM with audio, in real time, and can save it to the project. |
| **Audio Studio** | Upload or record voice-over/music. iCreat's docs list no TTS/music schema yet, so there is no AI voice generator; video models with native audio cover dialogue/ambience. |
| **Spicy Mode** | Per project (Director) and in Image/Video Studio (filters to Spicy model variants). No app-side NSFW classifier or keyword list; prompts are sent unchanged and the provider's real response or error is shown. The shared Director prompt keeps one fixed rule: all characters are adults. |

## Verification status

| Level | Scope |
| --- | --- |
| Implemented + automated tests | Auth and rate limit, projects, Director flow (strategies, repair retry, auto-apply vs approval, switching Directors, revisions), adapters, idempotency, ambiguous failures, R2 upload/serve, URL validation. `npm test` → 31 passing. |
| End-to-end in a browser | Mobile viewport against the real Worker with simulated iCreat (`npm run dev`): login → project → Director plan → approve keyframe → video → timeline → WebM export. |
| Verified against iCreat docs | Request schemas of all **ready** models; endpoints `/v1/chat/completions`, `/v1/task/submit/{model}`, `/v1/task/result`. |
| Verified with real iCreat requests | **None yet.** No credits were spent. Use the Director "Test" button and one cheap generation per model to verify. |
| Not supported yet | Listed-only models, AI audio, server-side rendering (export is browser-side WebM), multi-user accounts. |

## Cloudflare setup (from your phone)

1. **Secrets**: Workers & Pages → `ai-film-director` → Settings → Variables and Secrets → add as *Secret*: `ICREAT_API_KEY`, `APP_PASSWORD`.
2. **Database and media**: `wrangler.jsonc` declares a D1 database (`DB`) and an R2 bucket (`MEDIA`) without IDs, so the deploy creates them. If the build log says it cannot:
   - Storage & Databases → D1 → Create `ai-film-director`; R2 → Create bucket `ai-film-director-media`.
   - Send the D1 *database ID* (not a secret) to Claude to add to `wrangler.jsonc`.
3. Open the site → **Settings** shows Secrets / D1 / R2 as connected. Tables are created automatically.

## Adding a Director (for example a Spicy language model)

Settings → AI Directors → **+ Add model** → paste the exact model ID from your iCreat console → Save → **Test**. Then pick it in the project's AI Director screen.

## Rollback

`main` is untouched. To roll back the preview, redeploy the previous `studio-v2` commit from Cloudflare (Deployments → previous version → Rollback). Data in D1/R2 is additive and is not deleted by a rollback.

## Development

`npm test` runs everything with a mocked iCreat and an in-memory D1 (`node:sqlite`). `npm run dev` serves the full app locally with simulated generations (password `local`).

Code map: `src/worker.js` (routes), `src/director/` (registry, shared prompt, model adapter, action executor), `src/catalog/` (model registry, payload adapters), `src/routes/` (projects, jobs, directors, media), `public/js/` (app shell and views).
