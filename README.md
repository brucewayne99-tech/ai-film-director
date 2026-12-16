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
| **Episodes** | Clip slots with prompt, model and settings each; generate, regenerate with the same settings, keep every take, switch takes, approve, reorder, stitch approved clips into a WebM episode saved in R2. |
| **Studio** | Storyboard, Character Lab, Timeline with export, Asset Library with search/filters/"use as", Audio uploads and voice-over recording. |

## Verification status

| Level | Scope |
| --- | --- |
| Automated tests | `npm test` → 50 passing (auth, projects, Director flows incl. Anthropic format, config layering, modes, storage verification, retry, concurrency, episodes and takes, pricing overrides, all adapter families). |
| Browser end-to-end | Phone viewport, simulated iCreat (`npm run dev`): manual image, Director prompt help, episode with 2 clips, regenerate one, approve, stitch, instructions edit, asset search. |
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

## Development

`npm test` runs everything with a mocked iCreat and an in-memory D1 (`node:sqlite`). `npm run dev` serves the full app locally with simulated generations (password `local`).

Code map: `src/worker.js` (routes), `src/director/` (registry, shared prompt, model adapter, action executor), `src/catalog/` (model registry, payload adapters), `src/routes/` (projects, jobs, directors, media), `public/js/` (app shell and views).
