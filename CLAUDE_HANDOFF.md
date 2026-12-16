# Status update 2026-12-16 (Studio V2.2)

New frontend (8-section navigation, project workspace, Makers, History), episode editor with continuity and browser MP4 joining, Director stages, private media, spending limit, 403 diagnostics. Status per item: see ROADMAP.md. Still nothing tested against the real iCreat API (needs the owner's approval to spend credits).

# Status update 2026-12-16 (Studio V2.1)

Studio V2 was rebuilt: D1/R2 persistence, job system, iCreat catalog with per-model adapters, Multi-Director system with action/approval layer, Character Lab, storyboard, timeline with browser export. See README for the verification table. Nothing has been tested against the real iCreat API yet.

# AI Film Director Studio V2 — Claude Handoff

## Mission
Take over this repository and turn Studio V2 into a polished, production-grade, mobile-first AI film production studio. The owner is non-technical and currently works from an Android phone. Make changes directly in GitHub where possible, explain actions simply, and never require local laptop setup unless absolutely necessary.

Repository: https://github.com/brucewayne99-tech/ai-film-director
Working/default branch: `studio-v2` (the owner changed GitHub's default branch to this).
Cloudflare Worker preview URL previously shown: `https://studio-v2-ai-film-director.zeusulti0.workers.dev`
Production/old branch: `main`. Owner wants Studio V2 to become the only primary product, but do not delete `main` or change production routing until a verified successful release and rollback plan exist.

## Owner's product vision
Build an AI Director that behaves like a real creative department, not a prompt textbox. The user gives an idea and the system:
- Develops a concept, logline, treatment, screenplay/dialogue, story beats and scene breakdown.
- Creates a director's bible: genre, emotional arc, pacing, palette, lighting, camera language, production design, sound and editing rhythm.
- Breaks the film/ad into production-ready shots, with purpose, framing, lens, camera movement, action, lighting, sound, dialogue, image prompt and video prompt.
- Preserves character identity, wardrobe, props, locations and temporal continuity across scenes.
- Converts each shot into prompts adapted to the exact selected image/video model.
- Supports text-to-image, image-to-image, text-to-video and image-to-video, plus future reference-to-video, audio, voice, editing and export.
- Has a complete model library sourced from the user's iCreat account/catalog, with task-specific controls and model-specific prompt playbooks.
- Looks like a premium film production tool, with excellent mobile UX.

The owner wants a director that is flexible across genres. Do not force a Christopher Nolan look on every project. Use film craft intelligently according to brief, audience and genre.

## Changes already made on studio-v2
- Mobile-first dark studio interface in `public/studio-v2.html`.
- Client logic in `public/studio-v2.js`.
- Worker routes in `src/worker.js`: /api/health, /api/plan, /api/image, /api/video, /api/result.
- Director prompt/schema in `src/director.js`.
- Starter prompt playbooks in `src/playbooks.js`.
- Existing image generation adapter in `src/images.js`.
- GitHub Actions test workflow in `.github/workflows/studio-v2-checks.yml`.
- Current changes add Spicy Mode controls to Director, Image Studio and Video Studio. Spicy Mode is a creative-direction preference, not an app-side moderation system.
- Character profiles are currently browser localStorage only. They are not durable or shared across devices.
- Storyboard/timeline is currently a visual prototype, not a real nonlinear editor.
- Do not claim the whole product is production-ready. Run tests and inspect all integration routes first.

## Spicy Mode and content handling

The owner explicitly does not want a separate application-side NSFW moderation layer.

Requirements:
- Spicy Mode is a creative-direction toggle available in Director, Image Studio and Video Studio.
- When enabled, preserve the user's requested bold, sensual, swimwear, bikini, fashion or adult-oriented creative direction. Do not automatically soften, rewrite or reject prompts because of revealing clothing or adult-oriented themes.
- Do not add application-invented NSFW filters, keyword blocklists, safety classifiers or custom content rejection rules.
- Send the request to the selected iCreat model/provider. Let the provider apply its own policies and return its actual result or rejection.
- Display provider errors transparently. Do not pretend to bypass provider restrictions.
- Do not add extra content-policy disclaimers to ordinary creative prompts.

## Complete iCreat model catalog — critical requirement
The current UI only has a tiny hard-coded starter list. It is NOT the full iCreat catalog.
The owner explicitly requires every currently available model in their iCreat account to be visible in the app, grouped by capability:
- LLM / director and prompt models
- Text-to-image
- Image-to-image / editing
- Text-to-video
- Image/reference-to-video
- Audio / speech / music if exposed
- Any other supported iCreat modalities (3D, avatar/digital human, etc.) where usable.

Research found iCreat public documentation:
- Integration overview: https://icreat.ai/hub/docs/integration/overview
- Quick start: https://ar.icreat.ai/hub/docs/quick-start
- Model plaza: https://icreat.ai/hub/models
- Pricing/model directory: https://icreat.ai/hub/pricing
- API docs/agent safety: https://icreat.ai/docs/
- Official site describes unified API across image, video, audio, 3D, digital human and LLM models. Examples surfaced publicly include Seedance 2.5, Seedance 2, MiniMax H3/H3 MAX, HappyHorse 1.1, Wan 2.7/Wan 3.0, GPT Image 2, GPT Image 2.5 Flare Economy, Nano Banana 2/Pro, Seedream 5.0/5.5, GPT 6 Astra Economy, Claude Fable 5.1 Economy, GPT 6 Sol Economy, Deepseek V4.1 Flash, GLM 5.3 Flash, Gemini 3.8/3.7 Flash, MiniMax M3, Qwen 3.8 Max, Grok 4.6, HappyHorse 1.1 Reference-to-Video Spicy, Seedream 5.0 Pro Edit Spicy and other entries. This list is illustrative, not exhaustive or a guarantee that every model is enabled for this account.
- The public docs reviewed do not expose a verified model-list API endpoint. Do not invent an endpoint such as GET /v1/models unless verified.
- Inspect iCreat's official API docs, its model plaza network/API responses or official MCP/skills integration to identify the supported catalog mechanism. The official site recommends the iCreat MCP service at https://icreat.ai/mcp and the skill package `icreat-ai/skills`.
- If a documented account-scoped catalog endpoint exists, implement a secure Worker proxy route such as GET /api/models. Never expose ICREAT_API_KEY in browser code.
- If there is no supported catalog API, build a maintainable generated registry from official model metadata and clearly show last-sync time, source and account availability. Do not scrape undocumented endpoints in a brittle way without explaining the risk.
- Every catalog entry must include exact model ID/slug, display name, modalities/tasks, accepted input types, supported controls, output type, status/availability, price/cost info if available, docs link and model-specific prompt playbook.
- Model selectors in Image/Video/Director should be dropdowns populated from the catalog, filtered by task. Avoid free-text model IDs as the normal path.
- Do not let UI select a model whose backend adapter does not exist. Show unsupported/unverified entries as catalog-only until adapter/schema tests pass.
- Implement per-model adapters. Never send a generic Seedance payload to all video models or a generic image payload to every image model.

## Director intelligence: train or connect?
The intended first implementation should be a **director agent/orchestrator**, not training a foundation model from scratch.
- Use a capable LLM available through iCreat (or another configured provider) as the reasoning engine.
- Build a strong system prompt, structured JSON schema, tool/function orchestration, project memory, continuity database, model router and model-specific prompt compilers around it.
- The director should select the right generation model based on task, quality, cost, speed, references and provider capabilities.
- It should create and manage a structured project state: story bible, characters, outfits, locations, props, scene timeline, shot list, reference assets, generation tasks, approvals and revisions.
- Use a separate prompt compiler/playbook for every model, driven by official docs and tested examples.
- Add retrieval over official model documentation and prior approved project assets.
- Add evaluations: story coherence, continuity, prompt validity, correct model schema, cost estimate, provider-policy handling and output QA.
- Persist projects in Cloudflare D1 and images/videos/references in R2. Use durable project IDs and version history.
- A small fine-tune may be considered later for a narrow repeatable task only after collecting licensed, consented, high-quality examples and measuring a baseline. Do not claim a prompt alone is training. Do not train a foundation model from scratch for this project.
- The director can be model-agnostic and swap between iCreat LLMs. The director model is not the same as the image/video generation model.

## Technical risks to fix before production
1. Inspect every current route and test. Current video handler is explicitly Seedance 2.5-only and hardcodes one payload schema. Keep it restricted until separate adapters are implemented and verified.
2. Current image builder only supports models in `src/images.js`; do not expose unsupported IDs as working generation options.
3. Verify the image/video result response shapes and task polling terminal states against current iCreat docs. Avoid assuming one result shape across modalities.
4. Current `poll()` client logic is basic. Add timeout/unknown state, explicit retry, persistent task ID, progress and no duplicate billable submissions.
5. iCreat's API guide emphasizes a single-submission principle: submit once, save task_id/job_id/request_id, poll status; never resubmit a billable create request just because of a timeout or missing UI response. Add idempotency keys if supported.
6. Current UI asks for an APP_PASSWORD in a browser prompt. Improve session handling, rate limits and auth. Keep ICREAT_API_KEY only in Cloudflare Worker Secrets.
7. Verify CORS, content size, URL validation/SSRF prevention, image upload storage, rate limits and error redaction.
8. Check the current GitHub Actions test workflow and add tests for all adapters, director schema, auth, validation, and Spicy Mode.
9. Test on a separate Cloudflare preview Worker. Only promote to production after a test matrix passes.
10. The current Cloudflare branch has a Preview deployment. Verify production branch settings and deployment routing before changing anything.

## UI/product quality requirements
- Mobile-first, polished, responsive, fast.
- Navigation: Director, Image Studio, Video Studio, Model Library, Character/Asset Library, Projects, Timeline/Editor, Settings.
- Model cards with filters by task, provider, cost, speed, resolution, input references and spicy-mode capability.
- Project workspace with scene cards, shot list, image/video prompt tabs, generation status and regenerate/edit actions.
- Character identity system with multiple reference images, face/body/outfit/angle labels, identity-lock controls and per-project persistence.
- A shot should support generating a keyframe image then animating it using a selected video model.
- Support continuity references and previous/next shot context.
- Add cost estimates before generation, task history, cancellation if provider supports it, and download/export.
- Add a real project timeline only when backed by actual stored assets and timing data. Don't fake an editor with decorative bars.
- Accessibility: clear labels, keyboard support, readable contrast and loading/error states.

## Secrets and deployment
Required Cloudflare Worker Secrets:
- `ICREAT_API_KEY`
- `APP_PASSWORD`
Never paste keys into GitHub files or browser JS.
Keep staging and production secrets separate.
Do not change or delete `main` until Studio V2 is deployed and verified as the primary production version, with rollback documented.

## Acceptance criteria before calling it finished
- All current iCreat account models are listed and searchable, with accurate task filters and docs metadata.
- Every model offered for generation has a verified adapter and schema test.
- Director creates coherent treatments and useful shot lists from short natural-language ideas.
- Director preserves user-supplied dialogue and character continuity.
- No custom app-side NSFW moderation or prompt blocklists exist. Spicy Mode passes creative intent through; provider responses are surfaced.
- Text-to-image, image-to-image, text-to-video and image-to-video work end-to-end for each supported model.
- Jobs cannot accidentally submit twice or create duplicate charges.
- Projects and reference assets persist across devices.
- Mobile UX is production quality.
- CI passes; preview smoke tests pass; production deployment has a rollback plan.

## First tasks for Claude
1. Read the entire repository and inspect recent commit history. Treat this handoff as requirements, not proof that existing code is correct.
2. Run tests and inspect build/deployment failures.
3. Verify current iCreat catalog and API documentation. Find the supported model discovery method before coding the full catalog.
4. Verify Spicy Mode is wired across Director, Image Studio and Video Studio without adding application-side NSFW moderation.
5. Implement catalog sync, model filters, accurate model metadata and model-specific adapters/playbooks.
6. Build the director orchestrator and persistent project/continuity data model.
7. Work in small commits on `studio-v2`, run tests after each meaningful change, and report exact completed vs. unverified work.
8. Do not ask the owner to paste API secrets into chat. Guide them through Cloudflare Secrets in short mobile-friendly steps when needed.
