# AI Film Director — Studio V2 Preview

A mobile-first creative production workspace built on Cloudflare Workers and iCreat.

## Preview
After deploying this branch to a preview Worker, open `/studio-v2.html`. The existing production homepage remains unchanged.

## Included
- New dark, responsive VeoStudio-inspired workspace.
- Director treatment and scene breakdown using a richer cinematic continuity schema.
- Text-to-image workspace using the existing protected image endpoint.
- Text-to-video and image-to-video submission route using the asynchronous iCreat task pattern.
- Model Library with starter prompt playbooks for image, video and planning models.
- Character Lab with browser-local character descriptions.
- Basic storyboard/timeline visualization.

## Important limitations
This is a foundation, not a completed production editor.
- Model IDs and parameters in the UI are starter examples. Verify exact availability and schemas against your iCreat account and model documentation.
- Prompt playbooks are initial guidance. They need model-by-model documentation review and empirical testing.
- The video route currently uses a Seedance-style request shape. Other model providers may require different fields or endpoints. It is not safe to assume a universal payload works across every model.
- Character data is local to the current browser. Uploaded reference image handling and durable identity storage are not implemented.
- No Cloudflare D1/R2 persistence, true multitrack editing, FFmpeg export, project collaboration, billing or generation-cost accounting yet.
- The existing image builder supports only the model IDs defined in `src/images.js`. The UI's free-text model IDs do not automatically become supported API models.

## Secrets
Set `ICREAT_API_KEY` and `APP_PASSWORD` as Cloudflare Worker Secrets. Never place API keys in browser JavaScript or HTML.

## Routes
- `GET /api/health`
- `POST /api/plan`
- `POST /api/image`
- `POST /api/video`
- `POST /api/result`

## Deploy safely
Use a separate Cloudflare preview Worker connected to branch `studio-v2`. Test health, authentication, planning, image generation and video generation with a low-cost test before promoting. Do not replace the production deployment until those checks pass.
