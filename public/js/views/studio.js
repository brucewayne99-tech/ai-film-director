import { briefPanel } from './brief.js';
import { h, state, api, toast, guard, modelPicker, isVideoModel, verifyChip, priceShort, ApiError, field, select, selectCustom, loadProject, loadCatalog, loadDirectors, loadOverrides, estimate, dl, setBundle, chip, uid, watchJob, uploadFile, filePicker, mediaEl, sheet, fmtCost, ago, PENDING, confirmBox, openViewer, mediaCard, pageHead } from '../core.js';
import { header, diagnoseButton } from './common.js';
import { visualPanel, visualFeedback } from './visual.js';

// Preset chips add visible words to the prompt. Nothing is added behind the user's back.
const PRESETS = {
  image: [['Cinematic', 'cinematic film still, shallow depth of field, natural film grain'], ['Portrait', 'close-up portrait, 85mm lens, soft key light'], ['Golden hour', 'golden hour backlight, warm tones'], ['Night neon', 'night, neon reflections on wet street'], ['Studio', 'clean studio background, even soft light'], ['Full body', 'full body shot, head to toe in frame']],
  video: [['Slow push-in', 'slow camera push-in'], ['Handheld', 'subtle handheld camera'], ['Orbit', 'camera slowly orbits the subject'], ['Static', 'locked-off static camera'], ['Tracking', 'smooth tracking shot following the subject'], ['Rain', 'light rain, wet reflections'], ['Dialogue', 'the character speaks the line with natural lip movement']],
};
function presetChips(kind, box) {
  return h('div', { class: 'chips', style: { marginTop: '-4px' } }, PRESETS[kind].map(([label, text]) => h('button', { type: 'button', class: 'chip', title: text, onclick: () => {
    const v = box.value.trim();
    if (v.includes(text)) return;
    box.value = v ? `${v}${/[.,]$/.test(v) ? '' : ','} ${text}` : text;
    box.dispatchEvent(new Event('input', { bubbles: true }));
  } }, `+ ${label}`)));
}

export const REF_ROLES = ['face', 'front', 'three_quarter', 'profile_left', 'profile_right', 'full_body', 'back', 'outfit', 'style', 'composition', 'background', 'keyframe'];

// Lets the user choose media from the project, the character library, or a new upload.
export async function pickMedia({ kinds = ['image', 'frame'], title = 'Choose media' } = {}) {
  const b = await loadProject().catch(() => null);
  const chars = state.characters || (state.characters = (await api('GET', '/api/characters')).characters);
  return new Promise((resolve) => {
    let close;
    const done = (v) => { close(); resolve(v); };
    const assets = (b?.assets || []).filter((a) => kinds.includes(a.kind));
    const refs = chars.flatMap((c) => c.refs.map((r) => ({ url: r.url, role: r.role, label: `${c.name} · ${r.role}` })));
    const tile = (url, label, value) => h('button', { class: 'card', style: { padding: '6px', textAlign: 'left' }, onclick: () => done(value) },
      /\.(mp4|webm)/.test(url) ? h('video', { src: url, muted: true, playsinline: true, style: { width: '100%', borderRadius: '8px' } }) : h('img', { src: url, style: { width: '100%', borderRadius: '8px', aspectRatio: '1', objectFit: 'cover' } }),
      h('div', { class: 'tiny muted' }, label));
    close = sheet(title, h('div', { class: 'stack' },
      filePicker(kinds.includes('video') ? 'image/*,video/mp4,video/webm' : 'image/*', async (f) => {
        try { const up = await uploadFile(f); done({ url: up.url, media_key: up.key, uploaded: true }); } catch (e) { toast(e.message, 'err'); }
      }, '⬆ Upload from phone'),
      refs.length ? h('div', {}, h('h3', {}, 'Character references'), h('div', { class: 'grid thumbs' }, refs.map((r) => tile(r.url, r.label, { url: r.url, role: r.role })))) : null,
      assets.length ? h('div', {}, h('h3', {}, 'Project media'), h('div', { class: 'grid thumbs' }, assets.map((a) => tile(a.url, `${a.kind} · ${a.model_id || 'upload'}`, { url: a.url, assetId: a.id })))) : null,
      !refs.length && !assets.length ? h('p', { class: 'muted small' }, 'Nothing saved yet. Upload an image.') : null), { onClose: () => resolve(null) });
  });
}

function compare(assets) {
  sheet('Compare', h('div', { class: 'grid g2' }, assets.map((a) => h('div', {}, mediaEl(a), h('div', { class: 'tiny muted', style: { marginTop: '6px' } }, a.model_id || ''), h('div', { class: 'tiny faint', style: { whiteSpace: 'pre-wrap' } }, (a.prompt || '').slice(0, 300))))));
}

export function viewFull(asset) {
  const isVideo = asset.kind !== 'image' && asset.kind !== 'frame' && !/\.(png|jpe?g|webp)(\?|$)/.test(asset.url);
  sheet(asset.model_id || 'Preview', h('div', { class: 'stack' },
    isVideo ? h('video', { src: asset.url, controls: true, playsinline: true, autoplay: true, style: { width: '100%', maxHeight: '75vh', background: '#000', borderRadius: '10px' } })
      : h('img', { src: asset.url, style: { width: '100%', borderRadius: '10px' } }),
    h('div', { class: 'row' }, h('a', { class: 'btn sm primary', href: dl(asset.url), download: '' }, '⬇ Download original'),
      asset.kind === 'image' ? h('button', { class: 'btn sm', onclick: () => { sessionStorage.setItem('afd.firstFrame', asset.url); location.hash = '#/movie'; } }, 'Use as video first frame') : null),
    asset.prompt ? h('details', {}, h('summary', {}, 'Prompt and settings'), h('div', { class: 'small', style: { whiteSpace: 'pre-wrap', marginTop: '6px' } }, asset.prompt),
      asset.meta?.settings ? h('pre', { class: 'mono' }, JSON.stringify({ ...asset.meta.settings, prompt: undefined }, null, 2)) : null) : null));
}

export function resultTile(asset, { bundle, shot, aspect, onChange, selectable } = {}) {
  const proj = bundle?.project;
  const actions = h('div', { class: 'row', style: { marginTop: '6px' } },
    h('a', { class: 'btn sm', href: dl(asset.url), download: '' }, '⬇'),
    h('button', { class: 'btn sm', onclick: () => viewFull(asset) }, '⤢'),
    proj && asset.project_id ? h('button', { class: 'btn sm', onclick: async () => { onChange?.(setBundle(await api('PATCH', `/api/projects/${proj.id}/assets/${asset.id}`, { approved: !asset.approved }))); } }, asset.approved ? 'Unapprove' : '✓ Approve') : null,
    shot ? h('button', { class: 'btn sm', onclick: async () => {
      const col = asset.kind === 'video' ? 'video_asset' : 'keyframe_asset';
      onChange?.(setBundle(await api('PATCH', `/api/projects/${proj.id}/shots/${shot.id}`, { [col]: asset.id })));
      toast(`Set as ${asset.kind === 'video' ? 'shot video' : 'keyframe'}`, 'ok');
    } }, asset.kind === 'video' ? 'Use for shot' : 'Use as keyframe') : null,
    selectable ? h('label', { class: 'row tiny' }, h('input', { type: 'checkbox', 'data-cmp': asset.id }), 'compare') : null);
  return h('div', {}, mediaEl(asset, aspect), h('div', { class: 'tiny faint', style: { marginTop: '4px' } }, `${asset.model_id || 'upload'} · ${ago(asset.created_at)}`), actions);
}

// Shared generation panel for Image Studio, Video Studio and the shot editor.
export async function genPanel({ compact = false, kind, shot = null, prompt = '', modelId = null, onChange, firstFrameUrl = null, initialRefs = [] }) {
  const cat = await loadCatalog();
  const b = await loadProject().catch(() => null);
  const models = cat.models.filter((m) => isVideoModel(m) === (kind === 'video'));
  const reuseRaw = !shot && sessionStorage.getItem(`afd.reuse.${kind}`);
  if (reuseRaw) {
    sessionStorage.removeItem(`afd.reuse.${kind}`);
    try { const r = JSON.parse(reuseRaw); prompt = r.prompt || prompt; modelId = r.model || modelId; } catch { /* ignore */ }
  }
  await loadOverrides().catch(() => ({}));
  const modelSel = modelPicker(models, modelId || sessionStorage.getItem(`afd.model.${kind}`), { title: kind === 'video' ? 'Choose a video model' : 'Choose an image model' });
  modelSel.addEventListener('change', () => sessionStorage.setItem(`afd.model.${kind}`, modelSel.value));
  await loadOverrides().catch(() => ({}));
  const pid = b?.project.id || null;
  let modes = b?.modes || (await api('GET', `/api/modes${pid ? `?project=${pid}` : ''}`).catch(() => ({ image: 'manual', video: 'manual' })));
  const modeBox = h('div');
  const directorBox = h('div');
  const callInfo = h('div', { class: 'tiny', style: { margin: '4px 0 8px' } });
  const refFromViewer = sessionStorage.getItem('afd.reference');
  if (refFromViewer) { initialRefs = [...initialRefs, { url: refFromViewer, role: 'style' }]; sessionStorage.removeItem('afd.reference'); }
  const pending = sessionStorage.getItem('afd.firstFrame');
  if (pending && kind === 'video' && !firstFrameUrl) { firstFrameUrl = pending; initialRefs = [{ url: pending, role: 'keyframe' }, ...initialRefs]; sessionStorage.removeItem('afd.firstFrame'); }
  const promptBox = h('textarea', { style: { minHeight: '140px' }, placeholder: kind === 'video' ? 'Describe motion, camera and sound. Sent exactly as written.' : 'Describe the image. Sent exactly as written.' }, prompt);
  const controlsBox = h('div');
  const info = h('div');
  const refs = [...initialRefs];
  let firstFrame = firstFrameUrl, lastFrame = null;
  const refsBox = h('div');
  const results = h('div', { class: 'grid thumbs', style: { marginTop: '12px' } });
  const status = h('div', { class: 'small muted' });
  let ctl = {};
  let lastSpec = null; // the last Director Intelligence composition, for feedback on its results

  const drawRefs = (c) => {
    if (!c.maxRefs && !c.firstFrame) { refsBox.replaceChildren(); return; }
    const frameRow = (label, get, set) => h('div', { class: 'row', style: { marginBottom: '8px' } }, h('span', { class: 'small', style: { minWidth: '90px' } }, label),
      get() ? h('img', { src: get(), style: { width: '54px', height: '54px', objectFit: 'cover', borderRadius: '8px' } }) : h('span', { class: 'tiny faint' }, 'none'),
      h('button', { class: 'btn sm', onclick: async () => { const m = await pickMedia({ title: label }); if (m) { set(m.url); drawRefs(c); } } }, 'Choose'),
      get() ? h('button', { class: 'btn sm ghost', onclick: () => { set(null); drawRefs(c); } }, '✕') : null);
    refsBox.replaceChildren(h('div', { class: 'card', style: { background: 'var(--bg2)' } },
      c.firstFrame ? frameRow('First frame', () => firstFrame, (v) => { firstFrame = v; }) : null,
      c.lastFrame ? frameRow('Last frame', () => lastFrame, (v) => { lastFrame = v; }) : null,
      c.maxRefs ? h('div', {},
        h('div', { class: 'row between' }, h('span', { class: 'small' }, `Reference images (${refs.length}/${c.maxRefs})`),
          h('button', { class: 'btn sm', disabled: refs.length >= c.maxRefs, onclick: async () => { const m = await pickMedia({ title: 'Add reference' }); if (m) { refs.push({ url: m.url, role: m.role || 'face' }); drawRefs(c); } } }, '+ Add')),
        h('div', { class: 'tiny faint', style: { margin: '4px 0 8px' } }, c.needsRefs || c.needsImage ? 'Required for this model. Identity references (face, front, profiles) go first.' : 'Identity references (face, front, profiles) go first. Say in your prompt what each image controls.'),
        h('div', { class: 'grid thumbs' }, refs.map((r, i) => h('div', {}, h('img', { src: r.url, style: { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: '8px' } }),
          select(REF_ROLES, r.role, { onchange: (e) => { r.role = e.target.value; } }),
          h('button', { class: 'btn sm ghost block', onclick: () => { refs.splice(i, 1); drawRefs(c); } }, 'Remove'))))) : null));
  };

  const renderControls = () => {
    const m = cat.models.find((x) => x.id === modelSel.value);
    if (!m) { controlsBox.replaceChildren(h('p', { class: 'muted small' }, 'No integrated model matches.')); info.replaceChildren(); return; }
    const c = m.controls || {};
    const asp = b?.project.aspect;
    ctl = {
      aspect: c.aspects?.length ? selectCustom(c.aspects, c.aspects.includes(asp) ? asp : c.aspects[0], 'e.g. 2:1') : null,
      size: c.sizes?.length ? selectCustom(c.sizes, c.sizes[0], 'e.g. 1536x1024') : null,
      quality: c.qualities?.length ? select(c.qualities, c.qualities[0]) : null,
      resolution: c.resolutions?.length ? selectCustom(c.resolutions, c.resolutions.at(-1), 'e.g. 1080p') : null,
      duration: c.duration && !c.duration.fixed ? h('input', { type: 'number', min: c.duration.min, max: c.duration.max, value: Math.min(c.duration.max, Math.max(c.duration.min, shot?.data.seconds || 5)) }) : null,
      auto: c.duration?.allowAuto ? h('input', { type: 'checkbox' }) : null,
      audio: c.audio ? h('input', { type: 'checkbox', checked: true }) : null,
      negative: c.negative ? h('input', { placeholder: 'e.g. extra fingers, flicker, warped face' }) : null,
      count: kind === 'image' ? select(['1', '2', '3', '4'], '1') : null,
    };
    controlsBox.replaceChildren(h('div', { class: 'grid g2' },
      ctl.aspect && field('Aspect ratio', ctl.aspect), ctl.size && field('Size', ctl.size, 'Choose Custom… to type any size; iCreat decides if it is valid.'), ctl.quality && field('Quality', ctl.quality),
      ctl.resolution && field('Resolution', ctl.resolution),
      ctl.duration && field(c.duration.undocumented ? 'Duration (seconds; range not documented by iCreat)' : `Duration (${c.duration.min}–${c.duration.max} s)`, ctl.duration),
      c.duration?.fixed ? h('div', { class: 'small muted', style: { alignSelf: 'center' } }, `Duration: always ${c.duration.fixed} s`) : null,
      ctl.count && field('Number of images', ctl.count, 'Each image is a separate paid request.')),
    ctl.auto ? h('label', { class: 'toggle', style: { marginBottom: '10px' } }, ctl.auto, 'Let the model choose the duration') : null,
    ctl.audio ? h('label', { class: 'toggle', style: { marginBottom: '10px' } }, ctl.audio, 'Generate native audio') : null,
    ctl.negative && field('Negative prompt', ctl.negative));
    info.replaceChildren(h('div', { class: 'row', style: { margin: '8px 0' } }, m.spicy ? chip('Spicy', 'spicy') : null, chip(m.idSource === 'confirmed' ? 'ID confirmed' : 'ID from docs URL', m.idSource === 'confirmed' ? 'ok' : 'warn'),
      h('span', { class: 'chip' }, m.priceTable?.table ? `Price: ${Object.entries(m.priceTable.table).map(([k, v]) => `${k} $${v}`).join(' · ')}/${m.priceTable.unit}` : m.priceTable?.amount != null ? `Price: $${m.priceTable.amount}/${m.priceTable.unit}` : m.price ? `Price: from $${m.price.from}/${m.price.unit}` : 'Price: not listed'), h('a', { class: 'chip', href: m.docs, target: '_blank', rel: 'noopener' }, 'Docs ↗')),
    m.notes ? h('div', { class: 'tiny', style: { color: 'var(--warn)' } }, m.notes) : null,
    h('details', {}, h('summary', {}, 'Prompt guide for this model (not added to your prompt)'), h('div', { class: 'small muted', style: { marginTop: '6px' } }, m.playbook)));
    drawRefs(c);
  };
  const estBox = h('div', { class: 'tiny muted', style: { margin: '6px 0' } });
  const readInput = () => ({
    prompt: promptBox.value, aspect: ctl.aspect?.value, size: ctl.size?.value, quality: ctl.quality?.value, resolution: ctl.resolution?.value,
    duration: ctl.auto?.checked ? -1 : ctl.duration ? Number(ctl.duration.value) : undefined, audio: ctl.audio ? ctl.audio.checked : undefined, negative: ctl.negative?.value,
    references: refs.map((r) => ({ url: r.url, role: r.role })), firstFrame, lastFrame,
    custom: Boolean(ctl.aspect?.isCustom || ctl.size?.isCustom || ctl.resolution?.isCustom),
  });
  const updateEstimate = () => {
    const m = cat.models.find((x) => x.id === modelSel.value);
    if (m) estBox.textContent = estimate(m, readInput(), Number(ctl.count?.value || 1)).text;
  };
  controlsBox.addEventListener('input', updateEstimate);
  controlsBox.addEventListener('change', updateEstimate);

  const drawMode = async () => {
    const mode = modes[kind];
    const m = cat.models.find((x) => x.id === modelSel.value);
    modeBox.replaceChildren(h('div', { class: 'tabs', style: { marginBottom: '4px' } },
      [['manual', '✎ Manual'], ['director', '✦ AI Director']].map(([v, l]) => h('button', { class: `btn sm ${mode === v ? 'on' : ''}`, onclick: async () => {
        modes = await api('PUT', '/api/modes', { project_id: pid, kind, mode: v }); if (b) b.modes = modes; drawMode();
      } }, l))));
    if (mode === 'manual') {
      directorBox.replaceChildren();
      callInfo.replaceChildren(h('span', { class: 'chip ok' }, `Calls: ${m?.name || 'the generation model'} only`), ' Your prompt is sent exactly as written. No Director call.');
      return;
    }
    const { directors, default: def } = await loadDirectors();
    const chosen = modes.directors?.[kind] || b?.project.director_model || def;
    const d = directors.find((x) => x.model_id === chosen) || directors[0];
    const dirSel = select(directors.map((x) => [x.model_id, `${x.label} · ${x.provider}${x.status === 'tested' ? ' ✓' : ''}`]), d?.model_id);
    dirSel.onchange = async () => { modes = await api('PUT', '/api/modes', { project_id: pid, kind, director: dirSel.value }); if (b) b.modes = modes; toast('Director changed for this studio', 'ok'); drawMode(); };
    const request = h('textarea', { placeholder: 'Tell the Director what you want (or leave empty to improve your draft below)', style: { minHeight: '70px' } });
    const ask = h('button', { class: 'btn sm' }, `✦ Write prompt with ${d?.label || 'Director'}`);
    const notes = h('div', { class: 'tiny muted' });
    ask.onclick = () => guard(ask, async () => {
      const r = await api('POST', '/api/studio/assist', { project_id: pid, kind, director_model: dirSel.value, model_id: modelSel.value, request: request.value, draft: promptBox.value, shot_id: shot?.id });
      promptBox.value = r.prompt; notes.textContent = r.notes ? `Director: ${r.notes}` : '';
      toast('Prompt written. Edit it freely before generating.', 'ok'); updateEstimate();
    });
    // Director Intelligence: (questions) → knowledge → structured spec → prompt compiled for this exact model.
    // Nothing is generated here; "Generate now" goes through the normal paid-generation confirmation.
    const renderResult = (r, { refine }) => {
      const specBox = h('textarea', { style: { minHeight: '160px', fontFamily: 'monospace', fontSize: '12px' } }, JSON.stringify(r.spec, null, 2));
      const promptOut = h('textarea', { style: { minHeight: '110px' } }, r.compiled.prompt);
      const use = () => {
        promptBox.value = promptOut.value;
        if (ctl.negative && r.compiled.negative) ctl.negative.value = r.compiled.negative;
        const s2 = r.compiled.settings;
        if (s2.aspect && ctl.aspect) ctl.aspect.value = s2.aspect;
        if (s2.size && ctl.size) ctl.size.value = s2.size;
        if (s2.duration && ctl.duration) ctl.duration.value = s2.duration;
        updateEstimate();
      };
      // Visual Director: must-haves and the pre-generation check. Generate stays blocked while a must-have problem is
      // left, unless the owner overrides it.
      const vp = r.visual ? visualPanel(r, { request: () => request.value, spec: () => lastSpec?.spec || r.spec, getModel: () => modelSel.value, promptBox: promptOut, pid,
        onCompiled: (x) => { lastSpec = { ...lastSpec, spec: x.spec, compiled: x.compiled }; },
        onAllowTerms: (allow) => { if (lastSpec?.visual) lastSpec = { ...lastSpec, visual: { ...lastSpec.visual, allow_terms: allow } }; } }) : null;
      const blocked = () => { if (vp?.isBlocked()) { toast('A must-have problem is left. Fix it, or tick "Generate anyway".'); return true; } return false; };
      const approve = h('button', { class: 'btn sm primary' }, 'Approve and use prompt');
      approve.onclick = () => { if (blocked()) return; use(); toast('Prompt and settings filled in. Edit freely before generating.', 'ok'); };
      const genNow = h('button', { class: 'btn sm' }, 'Generate now');
      genNow.onclick = () => { if (blocked()) return; use(); go.click(); };
      const recompile = h('button', { class: 'btn sm' }, 'Recompile edited choices');
      recompile.onclick = () => guard(recompile, async () => { const x = await api('POST', '/api/intelligence/compile', { spec: JSON.parse(specBox.value), model_id: modelSel.value, request: kind === 'image' ? request.value : '', project_id: pid }); promptOut.value = x.compiled.prompt; lastSpec = { ...lastSpec, spec: x.spec, compiled: x.compiled, visual: x.visual || lastSpec?.visual }; if (x.visual) toast(`Recompiled · check: ${x.visual.validation.status}`, x.visual.validation.status === 'blocked' ? '' : 'ok'); });
      const change = h('input', { placeholder: 'e.g. make it evening lamp light, keep everything else' });
      const changeBtn = h('button', { class: 'btn sm' }, 'Request change');
      changeBtn.onclick = () => guard(changeBtn, async () => { if (!change.value.trim()) throw new Error('Say what to change'); await refine(r, { instruction: change.value }); });
      const improve = h('button', { class: 'btn sm' }, 'Improve wording');
      improve.onclick = () => guard(improve, () => refine(r, { improve: true }));
      return h('div', { class: 'stack-sm', style: { marginTop: '10px' } },
        r.explanation ? h('div', { class: 'small' }, `Director: ${r.explanation}`) : null,
        (r.notes || []).map((n) => h('div', { class: 'tiny', style: { color: 'var(--warn)' } }, n)),
        h('div', { class: 'chips', style: { flexWrap: 'wrap' } }, (r.retrieval?.domains || []).slice(0, 5).map((d) => chip(d.label))),
        r.retrieval ? h('details', {}, h('summary', { class: 'tiny' }, `Knowledge used (${r.retrieval.entries.length}) · experts: ${r.experts.map((e) => e.label).join(', ')}`),
          h('div', { class: 'tiny muted' }, r.retrieval.entries.map((e) => h('div', {}, `${e.title} (${e.kind}${e.source_title ? `, ${e.source_title}` : ''})`)))) : null,
        r.lint?.length ? h('div', { class: 'tiny', style: { color: 'var(--warn)' } }, r.lint.map((l) => h('div', {}, `${l.expert}: ${l.message}`))) : null,
        r.compiled.warnings.length ? h('div', { class: 'tiny muted' }, r.compiled.warnings.map((w) => h('div', {}, `Model: ${w}`))) : null,
        vp ? vp.el : null,
        field(`Prompt compiled for ${r.compiled.model_name}`, promptOut), r.compiled.negative ? h('div', { class: 'tiny muted' }, `Negative: ${r.compiled.negative}`) : null,
        h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, approve, genNow, improve),
        h('div', { class: 'row', style: { gap: '6px' } }, change, changeBtn),
        h('details', {}, h('summary', { class: 'tiny' }, 'Edit choices (structured spec)'), specBox, h('div', { style: { marginTop: '6px' } }, recompile)));
    };
    const bp = briefPanel({
      pid, kind, request, getDirector: () => dirSel.value, getModel: () => modelSel.value,
      getRefs: () => refs.map((x) => ({ url: x.url, role: x.role === 'face' ? 'identity' : x.role })),
      getSeconds: () => (ctl.duration ? Number(ctl.duration.value) : undefined), getAspect: () => ctl.aspect?.value,
      onResult: (r) => { lastSpec = { ...r, request: request.value }; }, renderResult,
    });
    const compose = bp.start, composed = bp.out;
    directorBox.replaceChildren(h('div', { class: 'card', style: { background: 'var(--bg2)', marginBottom: '10px' } }, field(`AI Director for ${kind === 'video' ? 'Video' : 'Image'} Studio`, dirSel), field('Ask the Director', request), bp.el,
      h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', marginTop: '8px' } }, compose, ask), notes, composed));
    callInfo.replaceChildren(h('span', { class: 'chip gold' }, `"Write prompt" calls ${d?.label || 'the Director'}`), ' "Generate" calls only the generation model.');
  };
  modelSel.onchange = () => { renderControls(); updateEstimate(); drawMode(); };
  renderControls();
  updateEstimate();
  drawMode();

  const showJob = (job, specForJob = lastSpec && promptBox.value === lastSpec.compiled?.prompt ? lastSpec : null) => {
    const tile = h('div', { class: 'card', style: { padding: '8px' } }, h('div', { class: 'row' }, h('span', { class: 'spin' }), h('span', { class: 'tiny' }, `${job.status} · ${job.id.slice(-6)}`)));
    results.prepend(tile);
    watchJob(job, async (done) => {
      if (done?.status === 'store_failed') { storeFailed(tile, done, (j) => { tile.remove(); showJob(j); }); return; }
      if (done?.status !== 'completed') { tile.replaceChildren(h('div', { class: 'tiny', style: { color: 'var(--err)' } }, `${done?.status}: ${done?.error || 'no details'}`)); return; }
      const nb = await loadProject(true).catch(() => null);
      const ids = JSON.parse(done.result || '{}').assetIds || [];
      const assets = nb ? nb.assets.filter((a) => ids.includes(a.id)) : [];
      if (!assets.length) {
        const urls = JSON.parse(done.result || '{}').urls || [];
        tile.replaceChildren(...urls.map((url) => resultTile({ url, kind, model_id: done.model_id })));
      } else tile.replaceChildren(...assets.map((a) => resultTile(a, { bundle: nb, shot, aspect: nb.project.aspect, onChange })));
      if (specForJob && assets[0]) tile.append(specForJob.visual ? visualFeedback(specForJob, done, assets[0], pid) : feedbackRow(specForJob, done, assets[0], pid));
      onChange?.(nb);
    });
    if (job.status === 'failed' || job.status === 'unknown') tile.replaceChildren(h('div', { class: 'tiny', style: { color: job.status === 'failed' ? 'var(--err)' : 'var(--warn)' } },
      job.status === 'unknown' ? 'The request may or may not have reached iCreat. It was not resent, to avoid paying twice. Check your iCreat console before retrying.' : `Failed: ${job.error}`));
    if (job.status === 'store_failed') storeFailed(tile, job, showJob);
  };

  const go = h('button', { class: 'btn primary block' }, kind === 'video' ? 'Generate video' : 'Generate image');
  go.onclick = () => guard(go, async () => {
    if (go.dataset.busy) return;
    const m = cat.models.find((x) => x.id === modelSel.value);
    if (!m) throw new Error('Choose a model');
    const input = readInput();
    const n = Number(ctl.count?.value || 1);
    const est = estimate(m, input, n);
    go.dataset.busy = '1';
    setTimeout(() => { delete go.dataset.busy; }, 4000);
    // Manual Mode: the prompt is sent exactly as typed. No Director, no must-have check, no rewriting.
    // AI Director mode: a prompt that came from the Director (and may have been edited since) is checked against the
    // must-haves of that request before the paid confirmation. The check never changes the prompt; the owner can
    // still generate anyway.
    if (modes[kind] === 'director' && kind === 'image' && lastSpec?.visual && lastSpec.request && input.prompt?.trim()) {
      const v = await api('POST', '/api/intelligence/validate', { request: lastSpec.request, spec: lastSpec.spec, model_id: m.id, prompt: input.prompt, negative: input.negative || '', contract: lastSpec.visual.contract, project_id: pid, allow_terms: lastSpec.visual.allow_terms || lastSpec.visual.validation?.allow_terms || [] });
      const crit = v.validation.checks.filter((c) => c.severity === 'critical');
      if (v.validation.status === 'blocked' && !(await confirmBox(`The must-have check found ${crit.length} problem${crit.length === 1 ? '' : 's'} in this prompt (checked against your last request to the Director):\n${crit.slice(0, 5).map((c) => `• ${c.message}`).join('\n')}\n\nYour prompt was not changed. Generate anyway?`, { title: 'Must-have check', ok: 'Generate anyway' }))) return;
    }
    if (!(await confirmBox(`Send ${n > 1 ? `${n} paid requests` : 'a paid request'} to ${m.name}?\n${est.text}`, { title: 'Paid generation', ok: 'Generate' }))) return;
    status.textContent = '';
    let allowOverLimit = false;
    for (let i = 0; i < n; i++) {
      const body = { idemKey: uid(), model_id: m.id, input, project_id: b?.project.id, shot_id: shot?.id, mode: modes[kind], purpose: shot ? 'shot' : kind };
      let r;
      try { r = await api('POST', '/api/jobs', { ...body, allowOverLimit }); }
      catch (e) {
        if (!(e instanceof ApiError) || e.code !== 'daily_limit') throw e;
        if (!(await confirmBox(`${e.message}\n\nGenerate anyway, just this time?`, { title: 'Daily spending limit', ok: 'Generate anyway' }))) return;
        allowOverLimit = true;
        r = await api('POST', '/api/jobs', { ...body, allowOverLimit });
      }
      showJob(r.job);
    }
    status.textContent = 'Submitted. The result is downloaded into your Studio automatically. You can leave this page.';
  });

  return h('div', { class: 'stack' },
    modeBox, callInfo, field('Model', modelSel), info, directorBox, field('Prompt', promptBox), presetChips(kind, promptBox),
    h('details', { open: !compact }, h('summary', {}, 'Settings, references and frames'), h('div', { style: { marginTop: '8px' } }, controlsBox, refsBox)),
    h('div', { class: 'actionbar' }, estBox, go), status, results);
}

// 👍/👎 on a result made from a Director Intelligence spec. Stored with the request, prompt and model.
function feedbackRow(spec, job, asset, projectId) {
  const row = h('div', { class: 'row', style: { gap: '4px', marginTop: '4px', flexWrap: 'wrap' } });
  const send = async (decision, reasons = []) => {
    const r = await api('POST', '/api/feedback', { spec_id: spec.id, job_id: job.id, asset_id: asset.id, decision, reasons, project_id: projectId });
    row.replaceChildren(h('span', { class: 'tiny muted' }, decision === 'accepted' ? 'Thanks, noted.' : 'Noted.'), r.suggestions?.length ? h('a', { class: 'tiny', href: '#/intelligence/preferences' }, ` ${r.suggestions.length} preference suggestion(s)`) : null);
  };
  const reasons = [['wrong_identity', 'Face'], ['plastic_skin', 'Skin'], ['bad_hands', 'Hands'], ['wrong_outfit', 'Outfit'], ['wrong_lighting', 'Light'], ['too_cgi', 'CGI'], ['ignored_instructions', 'Ignored me']];
  row.append(h('button', { class: 'btn sm', title: 'Right', onclick: () => send('accepted') }, '👍'),
    h('button', { class: 'btn sm', title: 'Not right', onclick: () => row.replaceChildren(h('span', { class: 'tiny' }, 'What is wrong?'), reasons.map(([k, l]) => h('button', { class: 'chip', onclick: () => send('rejected', [k]) }, l))) }, '👎'));
  return row;
}

function storeFailed(tile, job, again) {
  const retry = h('button', { class: 'btn sm' }, 'Retry download');
  retry.onclick = () => guard(retry, async () => { const r = await api('POST', `/api/jobs/${job.id}/store`, {}); again(r.job); });
  tile.replaceChildren(h('div', { class: 'tiny', style: { color: 'var(--warn)' } }, `Generated, but not saved yet: ${job.error}`), h('div', { class: 'row' }, retry, diagnoseButton(job.id)));
}

async function studioView(kind) {
  const b = await loadProject().catch(() => null);
  const panel = await genPanel({ kind, onChange: () => {} });
  const history = (b?.assets || []).filter((a) => a.kind === kind);
  const cmpBtn = h('button', { class: 'btn sm', onclick: () => {
    const ids = [...document.querySelectorAll('[data-cmp]:checked')].map((x) => x.dataset.cmp);
    if (ids.length < 2) return toast('Tick two or more results to compare');
    compare(history.filter((a) => ids.includes(a.id)));
  } }, 'Compare selected');
  return h('div', {}, await header(kind === 'video' ? 'Video Studio' : 'Image Studio', kind === 'video' ? 'Text, image and reference to video with model-specific controls' : 'Text-to-image, editing and multi-reference generation'),
    h('div', { class: 'split' }, h('div', { class: 'card' }, panel),
      h('div', { class: 'card' }, h('div', { class: 'row between' }, h('h2', { style: { margin: 0 } }, b ? `History · ${b.project.title}` : 'History'), history.length > 1 ? cmpBtn : null),
        history.length ? h('div', { class: 'grid thumbs', style: { marginTop: '10px' } }, history.map((a) => resultTile(a, { bundle: b, aspect: b.project.aspect, selectable: true, onChange: () => window.dispatchEvent(new Event('afd:refresh')) })))
          : h('p', { class: 'muted small' }, b ? 'No results in this project yet.' : 'Open a project to keep a history of results.'))));
}

export const imageStudioView = () => studioView('image');
export const videoStudioView = () => studioView('video');
export { fmtCost };
