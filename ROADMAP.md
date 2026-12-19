# Studio V2 roadmap (living document)

Last updated 2026-12-17. Branch `studio-v2` only; `main` is never touched.
Legend: ✅ done and tested here · 🧪 done, tested only with the simulator or locally · ⏳ waiting for the owner · ⬜ not started.

## Phase 0: stabilize downloads (403 "store_failed")
- ✅ Every download attempt is recorded (variant, host, status, content type, link expiry, cleaned body, time).
- ✅ Free "Diagnose" tries plain, browser, referer, manual-redirect and (iCreat hosts only) API-key variants. Never submits a generation.
- ✅ Files stream to R2 when the size is known; per-output ledger so retries never duplicate; orphan cleanup in the cron.
- ✅ Automatic retry with backoff (5 min → 12 h) for files that were not saved.
- ⏳ Root cause of the real 403: needs one "Diagnose" result from a real failed job (owner taps Diagnose and shares it).

## Phase 1–2: media, privacy, registry
- ✅ Private media: session cookie or signed link (48 h, for iCreat to read references). No public R2 URLs.
- ✅ History API with filters, favorites, hide/restore; model verification states (verified / documented / experimental / unavailable).
- ✅ Daily spending limit, checked before any paid request.
- ⏳ Phase 1 gate: one cheap image and one short video with real iCreat credits, to move models from "documented" to "verified". Needs owner approval.

## Phase 3: frontend
- 🧪 Navigation: Dashboard, Projects, AI Director, Movie Maker, Picture Maker, Character Maker, History, Settings.
- 🧪 Project workspace: Plan & Director, Episodes, Cast, Shots, Timeline, Audio, Assets.
- 🧪 Searchable model picker, preset chips, sticky Generate, in-app dialogs, History grid and viewer.
- ✅ No page overflow at 360, 412 and 1280 px on all 19 screens (headless Chrome check).

## Phase 4: episodes
- ✅ Continuity per clip (continuous / new scene / new location / time jump), scenes, characters, references, first/last frame.
- 🧪 Drag-and-drop clip strip (touch and mouse), clip editor, "What will be sent?" preview.
- 🧪 Automatic last-frame capture for continuity.
- ✅ Real MP4 joining in the browser (mediabunny, MPL-2.0): remux without re-encoding, re-encode with WebCodecs when clips differ; both outputs decode in ffmpeg.
- ⬜ Optional server-side rendering with Cloudflare Containers (paid plan; needs owner approval). Not needed for the current clip lengths.

## Phase 5: AI Director
- ✅ Stages: idea, screenplay, episodes & clips, characters, prompts, generate, review. Each stage may only propose its own actions.
- ✅ Episode planning, clip updates, clip generation (always approval-gated), review verdicts, token usage per Director.
- ⏳ Live test of each Director model with real iCreat calls (a few tokens each; the owner can press Test in Settings).

## Phase 6–7: models, security, tests
- ✅ Model library in Settings: search, verification filter, 12 per page (was one 66,000 px page).
- ✅ Security headers (CSP, no framing, nosniff), login rate limit, keys server-side only, redacted diagnostics.
- ✅ `npm test`: 76 tests (mocked iCreat, in-memory D1/R2).
- ✅ `scripts/smoke-local.mjs` against `wrangler dev --local` (real workerd, local D1 and R2): 30/30.
- ⏳ Real-device check on the owner's Android phone after deploy.

## Not verified against real iCreat (needs credits or the owner)
Generation for every model, the 403 root cause, Director capability tests, the price estimates versus real charges.

## Director Intelligence (2026-12-17)
- ✅ Knowledge library in D1 (migration v4): 112 built-in entries in 10 domains, 64 cited sources, kinds fact / convention / aesthetic / suggestion, confidence, review states, full version history; updates never overwrite owner edits.
- ✅ Retrieval in the Worker (BM25 + synonyms + domain classifier), no paid embeddings. Benchmark A–E: all expected domains and 15/15 expected entries retrieved (`node scripts/benchmark.mjs`).
- ✅ Structured creative spec, targeted revision, per-model compiler using only catalog-documented capabilities. Manual Mode never calls it.
- ✅ Expertise modules (11 checklists in one Director call), Visual Critic (verified file checks vs unverified visual requirements; optional owner-triggered vision review), feedback with preference suggestions, visual reference library with license and explicit identity role, research ingest (robots.txt, drafts only).
- 🧪 Screens: Director Intelligence section; "Compose with Director Intelligence" and 👍/👎 in the makers. Checked in headless Chromium at 360/412/1280.
- ⏳ Not yet run against the real Grok Director or real generations (needs a short paid test you approve).

## Story to Film autopilot (2026-12-17)
- ✅ Plan from a story (Director), shot director, duration director within model limits, required references, dependency graph.
- ✅ Reference gallery workflow, budgets and approvals, idempotent orchestrator with retries, recovery and budget holds, clip review/replace/takes, QC, completion only after the stored MP4 is read back.
- ✅ Mocked end-to-end test of the Saudi morning story, including a failed clip, crash recovery and MP4 assembly.
- 🧪 Full flow driven in headless Chromium against the local simulator, including in-browser MP4 assembly and verified completion.
- ⏳ Real run with real credits: needs your approval and budget.

## Adaptive photorealism and interactive direction (2026-12-17)
- Done: knowledge pack v2 (photo categories, skin, lighting, camera/lens, anatomy; seeds into existing databases without touching edited entries).
- Done: `src/knowledge/photo.js` picks category, camera, lens, distance, shutter and a physically plausible light for each scene, with a reason per choice; skin and body text follow framing and light and rotate wording per shot. A phone/selfie look is used only when asked.
- Done: `src/knowledge/questions.js` and `POST /api/intelligence/brief` (free, no model call): Guided / Complete brief / Director's choice, scene-specific questions (bedroom, car, full body, close-up, motion), skip, "choose for me", several answers in one message, style-only "remember".
- Done: owner answers are locked; compose sends them to the Director and re-applies them after. Creative summary marks each choice You / Director / Default. Improve wording keeps locked choices.
- Done: Story to Film shots and references use the same engine.
- Tests: `test/photoreal.test.js` (8 scenarios + Manual Mode + no paid calls), 102 total.
- Not verified: real Grok answers and real images. Questions are rule-based, not written by Grok.
- 2026-12-17 owner direction: "a (beautiful) Saudi/Gulf woman" without a described look gets one of the Studio's Gulf-aesthetic looks (`src/knowledge/looks.js`, rotated per film, owner can change it), with beauty styling and polished skin. Arabic requests are understood. Revise falls back to the owner's words when the Director does not answer.
- 2026-12-17 fix for "looks European and 30+": the prompt now names her origin ("Saudi Arabian woman with Khaleeji Arab features"), puts the owner's age first ("23-year-old", Arabic digits understood), adds "youthful", and defaults to the Gulf signature glam look built from the owner's style reference. Picked looks get the origin and age added in front. Arabic requests are understood without the Director (person, selfie, room, night...) and no Arabic text reaches the image model.

## Visual Director: preventing major mismatches (2026-12-18)
Goal: stop identity-level mistakes (wrong origin look, age, body type, gender, anything the owner stated) before a prompt is sent, and learn from the owner's corrections without distorting unrelated images. Assessment and approved plan: https://claude.ai/artifact/X7DXMqWtYey3Y13hJwVfji
- ✅ Attribute contract (`src/knowledge/contract.js`): Critical / Important / Minor items; owner words locked; origin always backed by visible traits (skin, hair, eyes); regional range profiles (Gulf, Levantine) describe ranges, not one face, and need the owner's review.
- ✅ Pre-generation validator (`src/knowledge/validator.js`): coverage and position, nationality-label-only, contradictions (vs. requirement, inside the prompt, required trait listed under "avoid"), age and gender cues, other-origin and out-of-range drift, corrected-before terms, model rewriter risks. Autofix removes the Director's drifting clauses (never owner-locked fields); the owner contradicting themselves becomes a question.
- ✅ Identity anchor per model (`src/knowledge/phrasebook.js`): Critical traits open the prompt; Hy Image restates them at the end; Seedream 5.5 and 5.0 have separate phrasebooks; every model marked "not yet measured".
- ✅ Qwen `prompt_extend` / `negative_prompt`: off by default, only sent when explicitly asked (not documented by iCreat).
- ✅ Checker v2: visible-feature questions, never nationality labels; Critical vs. Minor; major mismatch flag; targeted repair rewords only the failed must-have.
- ✅ Scoped corrections (`src/knowledge/corrections.js`): subject category + attribute + model (+ context, project); owner words win; flagged after 2 failures; widened to all models only after working on 2.
- 🧪 Image Studio: must-haves panel, "Check my edits", "Fix a must-have", Generate blocked until passed or overridden; critical feedback with corrections; Director Intelligence → Visual Director tab (headless Chrome at 412 px, local simulator).
- 🧪 Identity benchmark (`src/knowledge/benchmark.js`): 4 requests × 4 models × 2 pipelines = 32, blind rating, pass rule, estimate ~$3.16, cap $5. Simulated mode only so far, labelled everywhere.
- ✅ Regional profiles are off until the owner approves each one (Visual Director tab); unapproved = origin still required, no traits filled, no range checks.
- ✅ Manual Mode: prompt sent exactly as typed, no Director and no check (tested on Hy, Qwen, Seedream 5.5 and 5.0). AI Director mode: the plain Generate button checks a Director prompt (edited or not) before the paid confirmation; never changes it; "Generate anyway" stays possible.
- ✅ Diagnose names the likely 403 cause (Cloudflare blocking Worker requests, signature changed, expired, needs key, storage denied) and records server/cf-ray markers. Director 502s are logged with time-to-failure.
- ⏳ Real benchmark run: needs the owner's approval, then the Worker variable `BENCHMARK_REAL=on` and the typed confirmation.
- ✅ Diversity library (`src/knowledge/diversity.js`, approved rules https://claude.ai/artifact/CBLhFA8Auzu6J7kWgSQsMz): five equal skin groups (a creative variety mechanism, not a claim about real populations), least-used first per project; 8 core features chosen separately; 12 starting ideas set at most 2 features and never skin; a new person may not share 4+ core features with the last 8 in the project (styling doesn't count). "Similar-looking"/twins (English or Arabic) or the "Keep the same face" box reuse the last face. Saved characters and picked looks are never replaced. No fixed grey-hair age. Gulf signature glam is no longer a default; all 9 looks stay in the picker.
- ✅ Rule changes: origin-drift only on Director-written appearance wording (owner words like "European-looking features" kept; "European architecture" untouched; one-tap "Put back"); uncommon traits are notes, never removed; dyed/toned/lenses wording exempt; "origin without features" is a warning only when the final prompt still lacks features (short requests are filled in by the Director); an automatic fix that would drop an owner trait is skipped.
- Tests: `test/visual-director.test.js` (22) + `test/diversity.test.js` (15), 151 total; Wrangler local smoke 39/39. Nothing here proves real image accuracy or real visual diversity.

## One prompt engine (2026-12-19)
Every generation prompt is written by `src/knowledge/engine.js` (Director spec → photography/looks → Visual Director for
images, model compiler for video). Picture/Movie maker has one "Write prompt" button on this engine (the old free-written
`/api/studio/assist` path now runs the engine), Story to Film references get the Visual Director, and Director chat images
are rewritten by the engine before submit. `test/prompt-engine.test.js` fails if a file compiles a prompt or calls a
Director outside the engine. Manual Mode still sends the owner's prompt unchanged.
