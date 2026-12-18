# AI Film Director Studio (studio-v2)

A private, mobile-first film production studio on Cloudflare Workers. You describe an idea, choose an AI Director model, approve its plan, and produce keyframes, videos and a finished cut with models from your iCreat.ai account.

## What's in it

| Area | What it does |
| --- | --- |
| **Catalog** | 102 image/video models from iCreat's docs, model pages and pricing table (synced 2026-12-16). **65 can generate**: 28 *ready* (format from the docs page) and 37 *beta* (format from the model page or partly documented). 37 are *listed* only because iCreat publishes no usable request format. Every entry cites its source. |
| **Adapters** | One builder per documented request family (flat image, Qwen messages, Seedance/MiniMax `content[]`, Wan/HappyHorse `input`+`parameters`, Seedance Economy, Kling v3.0, Gemini Omni, Wan 2.2/2.6). The UI shows only the controls each model documents. Prompts are never rewritten. |
| **Pricing** | Per-resolution/size prices from model pages, list and "from" prices from the pricing table, manual overrides in Model Library. Estimate before every paid request; actual `costUSD` tracked per image, clip, episode and project. iCreat has no pricing API. |
| **Directors** | 59 iCreat language models (incl. Grok 4.6, Claude via `/v1/messages`), any model addable by ID. Per-project choice, live capability test, tools → JSON → validated text. |
| **Director Instructions** | Layered, editable sections: shared → per Director → per project → project + Director, plus Spicy Mode text per layer. Default vs custom badges, reset, preview, JSON import/export. Stored in D1; app updates never overwrite them. Locked: adult characters, prompt-injection protection, approval flow, catalog-only model IDs. |
| **Manual / AI Director mode** | Per studio (image, video) and per project. Manual calls only the generation model; the server refuses Director prompt help in Manual mode. AI Director mode adds "Write prompt with Director", editable before generating. |
| **Jobs and storage** | Idempotent submit, task ID saved first, ambiguous failures never resent. A job is *completed* only after every file is downloaded, verified (file signature + size) and stored in R2; otherwise *store_failed* with "Retry download", which asks iCreat for a fresh link. Cron polling every 5 minutes. |
| **Episodes** | Scenes and clips with continuity (continuous, new scene, new location, time jump), characters, references, first/last frame. Drag-and-drop clip strip, every take kept, approve-and-lock, "What will be sent?" preview. Last frames are captured automatically so the next continuous clip starts from them. Clips are joined into a real MP4 in the browser (no re-encoding when the clips share a format). |
| **History** | Every generation with preview, video playback, download, reuse prompt, favorites, hide/restore, filters, free retry and diagnosis for files that were not saved. |
| **Makers** | Movie Maker, Picture Maker and Character Maker: searchable model picker with verification and price, preset chips, daily spending limit. |
| **Studio** | Project workspace (Plan & Director, Episodes, Cast, Shots, Timeline, Audio, Assets). |

## Director Intelligence and Story to Film
- **Director Intelligence** (menu): the Studio's knowledge library with sources, your visual references, model knowledge, your preferences and feedback. In AI Director mode, "Compose with Director Intelligence" turns your request into a structured spec and a prompt written for the exact model. Manual mode still sends your prompt unchanged.
- **Story to Film** (project tab): write a story idea, the Director plans scenes and shots, you approve each reference image, approve a budget, and the Studio produces, checks and joins the clips into one MP4. Every paid step asks first.

## Verification status

| Level | Scope |
| --- | --- |
| Automated tests | `npm test` → 76 passing (mocked iCreat, in-memory D1/R2): auth, private media, downloads and diagnosis, retries, History, limits, episodes and continuity, Director stages, MP4 joining. |
| Local Cloudflare runtime | `wrangler dev --local` (real workerd, local D1 and R2) + `node scripts/smoke-local.mjs` → 30/30. |
| Browser | Headless Chrome at 360, 412 and 1280 px, simulated iCreat: no horizontal overflow on 19 screens; drag-and-drop, frame capture, MP4 joining (remux and re-encode) under the production CSP. |
| Verified with real iCreat requests | **None yet.** No credits were spent. |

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

## Using it (short guide)

1. **Projects** → create a project. **AI Director** → pick a stage (start with "1 Idea"), describe the film, apply the proposals you like.
2. Stage "3 Episodes & clips" plans an episode. Or **Episodes** → New episode.
3. In the episode, tap a clip: set continuity, characters, prompt and model, press **What will be sent?**, then **Generate** (asks before spending).
4. Approve the takes you like, then **Join into one MP4**. The file is saved in your storage and can be downloaded.
5. **History** shows everything you generated. If a file was not saved, open it and use **Retry download** or **Diagnose** (both free).
6. **Settings → Limits** sets a daily spending limit.

## Asking before writing (AI Director mode)
In the Picture or Movie maker, choose how the Director works: **Ask first** (a few questions that matter for this scene, each skippable or "choose for me"), **Full brief** (no questions) or **You decide** (the Director chooses and explains). Before the prompt is final you see a short creative summary showing what you chose and what the Director chose. Manual mode is unchanged: your prompt is sent as written.

## Development

`npm test` runs everything with a mocked iCreat and an in-memory D1 (`node:sqlite`). `npm run dev` serves the full app locally with simulated generations (password `local`). See `ROADMAP.md` for status. Third-party code: `public/vendor/mediabunny.min.mjs` (MPL-2.0, unmodified).

Code map: `src/worker.js` (routes), `src/director/` (registry, shared prompt, model adapter, action executor), `src/catalog/` (model registry, payload adapters), `src/routes/` (projects, jobs, directors, media), `public/js/` (app shell and views).
