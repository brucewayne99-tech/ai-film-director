import { h, state, api, toast, guard, ApiError, modelPicker, openViewer, field, select, selectCustom, loadProject, loadCatalog, loadOverrides, estimate, dl, chip, uid, watchJob, uploadFile, sheet, ago, fmtCost, PENDING, confirmBox } from '../core.js';
import { header, needProject, diagnoseButton } from './common.js';
import { pickMedia, viewFull } from './studio.js';
import { render } from './timeline.js';
import { loadMediabunny, stitchMp4 } from '../stitch.js';

const videoModels = (cat) => cat.models.filter((m) => m.verification !== 'unavailable' && m.tasks.some((t) => t.includes('video')));

// Settings editor generated from the selected model's documented controls only.
function settingsEditor(model, settings, onChange) {
  const c = model?.controls || {};
  const set = (k, v) => { settings[k] = v; onChange(); };
  const box = h('div', { class: 'grid g2' });
  if (!model) return h('p', { class: 'tiny muted' }, 'Choose a model to see its settings.');
  if (c.aspects?.length) { if (!settings.aspect) settings.aspect = c.aspects[0]; const el = selectCustom(c.aspects, settings.aspect, 'e.g. 2:1'); el.addEventListener('change', () => { settings.aspect = el.value; settings.custom = !c.aspects.includes(el.value); onChange(); }); box.append(field('Aspect ratio', el)); }
  if (c.resolutions?.length) { if (!settings.resolution) settings.resolution = c.resolutions.at(-1); const el = selectCustom(c.resolutions, settings.resolution, 'e.g. 1080p'); el.addEventListener('change', () => { settings.resolution = el.value; settings.custom = !c.resolutions.includes(el.value); onChange(); }); box.append(field('Resolution', el)); }
  if (c.sizes?.length) { if (!settings.size) settings.size = c.sizes[0]; const el = selectCustom(c.sizes, settings.size, 'e.g. 1536x1024'); el.addEventListener('change', () => { settings.size = el.value; settings.custom = !c.sizes.includes(el.value); onChange(); }); box.append(field('Size', el)); }
  if (c.duration?.fixed) { settings.duration = c.duration.fixed; box.append(h('div', { class: 'small muted' }, `Duration: always ${c.duration.fixed} s`)); }
  else if (c.duration) {
    if (!(settings.duration >= c.duration.min && settings.duration <= c.duration.max) && settings.duration !== -1) settings.duration = Math.min(c.duration.max, Math.max(c.duration.min, Number(settings.duration) || 5));
    box.append(field(c.duration.undocumented ? 'Duration (s, range not documented)' : `Duration (${c.duration.min}–${c.duration.max} s)`, h('input', { type: 'number', min: c.duration.min, max: c.duration.max, value: settings.duration === -1 ? '' : settings.duration, onchange: (e) => set('duration', Number(e.target.value)) })));
  }
  const extras = h('div');
  if (c.audio) extras.append(h('label', { class: 'toggle', style: { marginBottom: '8px' } }, h('input', { type: 'checkbox', checked: settings.audio !== false, onchange: (e) => set('audio', e.target.checked) }), 'Native audio'));
  if (c.negative) extras.append(field('Negative prompt', h('input', { value: settings.negative || '', onchange: (e) => set('negative', e.target.value) })));
  return h('div', {}, box, extras);
}

const CONT_LABEL = { continuous: 'Continues from the previous clip', new_scene: 'New scene', new_location: 'New location', new_time: 'Time jump' };
const CONT_SHORT = { continuous: '↳ cont.', new_scene: 'scene', new_location: 'place', new_time: 'time' };
const REF_ROLES_CLIP = ['face', 'front', 'full_body', 'outfit', 'style', 'background', 'composition', 'keyframe'];

// Grabs the last frame of a stored take in the browser and saves it, so the next continuous clip can start from it.
async function captureFrame(take, which = 'last') {
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto'; video.src = take.url;
  await new Promise((ok, fail) => { video.onloadedmetadata = ok; video.onerror = () => fail(new Error('The take could not be loaded')); });
  video.currentTime = which === 'last' ? Math.max(0, video.duration - 0.05) : 0.01;
  await new Promise((ok) => { video.onseeked = ok; });
  const canvas = Object.assign(document.createElement('canvas'), { width: video.videoWidth, height: video.videoHeight });
  canvas.getContext('2d').drawImage(video, 0, 0);
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  video.removeAttribute('src'); video.load();
  if (!blob) throw new Error('The browser could not read this video');
  const up = await uploadFile(new File([blob], 'frame.jpg', { type: 'image/jpeg' }), 'frame');
  return api('POST', `/api/assets/${take.id}/frames`, { which, url: up.url, media_key: up.key });
}

// Captures missing last frames one by one in the background. Free: only your own storage is used.
const capturing = new Set();
async function captureMissing(clips, onDone) {
  let n = 0;
  for (const c of clips) {
    const take = c.takes.find((t) => t.id === c.current_asset);
    if (!take || take.last_frame_url || capturing.has(take.id)) continue;
    capturing.add(take.id);
    try { await captureFrame(take, 'last'); n++; } catch { /* shown as "not captured" on the clip */ } finally { capturing.delete(take.id); }
  }
  if (n) onDone?.(n);
}

// Touch and mouse drag-and-drop for the clip strip. A press of 250 ms starts the drag, so normal scrolling still works.
function enableDrag(strip, onDrop) {
  let drag = null, timer = null;
  const cards = () => [...strip.querySelectorAll('.cl')];
  const end = () => { clearTimeout(timer); timer = null; if (!drag) return; cards().forEach((c) => c.classList.remove('drag', 'over')); const d = drag; drag = null; if (d.to != null && d.to !== d.from) onDrop(d.from, d.to); };
  strip.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('.cl');
    if (!card) return;
    const from = cards().indexOf(card);
    timer = setTimeout(() => { drag = { from, to: null, id: e.pointerId }; card.classList.add('drag'); strip.setPointerCapture?.(e.pointerId); navigator.vibrate?.(15); }, 250);
  });
  strip.addEventListener('pointermove', (e) => {
    if (!drag) { if (timer && (Math.abs(e.movementX) > 4 || Math.abs(e.movementY) > 4)) { clearTimeout(timer); timer = null; } return; }
    e.preventDefault();
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.cl');
    cards().forEach((c) => c.classList.toggle('over', c === over));
    if (over) drag.to = cards().indexOf(over);
    const r = strip.getBoundingClientRect();
    if (e.clientX > r.right - 40) strip.scrollLeft += 12; else if (e.clientX < r.left + 40) strip.scrollLeft -= 12;
  });
  strip.addEventListener('pointerup', end);
  strip.addEventListener('pointercancel', end);
  strip.addEventListener('contextmenu', (e) => { if (drag || timer) e.preventDefault(); });
}

function clipThumb(c, i, selected, aspect) {
  const take = c.takes.find((t) => t.id === c.current_asset);
  const job = c.jobs[0];
  const pending = job && PENDING.includes(job.status);
  const failed = job && ['failed', 'store_failed', 'unknown'].includes(job.status) && !take;
  const img = take?.last_frame_url || take?.first_frame_url;
  return h('div', { class: `cl${selected ? ' sel' : ''}`, 'data-i': i, role: 'button', tabindex: 0, 'aria-label': `Clip ${i + 1}` },
    h('div', { class: 'th', style: { aspectRatio: aspect.replace(':', '/') } },
      img ? h('img', { src: img, alt: '', draggable: 'false' }) : take ? h('video', { src: `${take.url}#t=0.5`, muted: true, playsinline: true, preload: 'metadata' }) : h('span', {}, pending ? 'Generating…' : failed ? 'Failed' : 'Empty')),
    i > 0 ? h('span', { class: 'cont' }, CONT_SHORT[c.continuity] || '') : null,
    h('div', { class: 'lb' }, h('b', {}, `${i + 1}`),
      h('span', { class: 'row nowrap', style: { gap: '4px' } }, c.locked ? '🔒' : null,
        h('span', { class: `dot ${pending ? 'run' : c.approved ? 'ok' : take ? 'warn' : failed ? 'err' : ''}` }))));
}

function framePicker(label, value, disabled, onSet) {
  const row = h('div', { class: 'lrow', style: { marginBottom: '8px' } });
  const draw = (v) => row.replaceChildren(
    v ? h('img', { src: v, alt: '', style: { width: '44px', height: '44px', objectFit: 'cover', borderRadius: '8px', flexShrink: 0 } }) : h('div', { class: 'placeholder', style: { width: '44px', height: '44px', aspectRatio: 'auto', padding: 0, flexShrink: 0 } }, '—'),
    h('div', { class: 'main' }, h('div', { class: 't small' }, label), h('div', { class: 's' }, v ? 'Set on this clip' : 'Not set')),
    h('button', { class: 'btn sm', disabled, onclick: async () => { const m = await pickMedia({ title: label }); if (m) { await onSet(m.url); draw(m.url); } } }, 'Choose'),
    v ? h('button', { class: 'btn sm ghost icon', disabled, 'aria-label': 'Clear', onclick: async () => { await onSet(null); draw(null); } }, '✕') : null);
  draw(value);
  return row;
}

async function showPlan(clip, ctxModels = []) {
  const plan = await api('GET', `/api/clips/${clip.id}/plan`);
  const input = { ...plan.input }; const prompt = input.prompt; delete input.prompt;
  sheet(`What clip ${clip.position + 1} sends`, h('div', { class: 'stack-sm' },
    h('p', { class: 'small muted' }, 'Exactly what will go to iCreat when you press Generate. Nothing is sent from this screen.'),
    h('dl', { class: 'kv' },
      h('dt', {}, 'Model'), h('dd', {}, plan.model ? (ctxModels.find((m) => m.id === plan.model)?.name || plan.model) : 'not chosen'),
      h('dt', {}, 'Continuity'), h('dd', {}, CONT_LABEL[plan.continuity]),
      h('dt', {}, 'First frame'), h('dd', {}, plan.firstFrameSource || 'none'),
      h('dt', {}, 'References'), h('dd', {}, plan.references.length ? plan.references.map((r) => r.label || r.role).join(', ') : 'none')),
    plan.input.firstFrame || plan.references.length ? h('div', { class: 'row' }, [plan.input.firstFrame, ...plan.references.map((r) => r.url)].filter(Boolean).map((u) => h('img', { src: u, alt: '', style: { width: '56px', height: '56px', objectFit: 'cover', borderRadius: '8px' } }))) : null,
    plan.notes.length ? h('div', { class: 'card flat' }, plan.notes.map((n) => h('div', { class: 'small', style: { color: 'var(--warn)' } }, `• ${n}`))) : null,
    h('label', { class: 'f' }, 'Prompt'), h('div', { class: 'small', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, prompt || '(empty)'),
    h('details', {}, h('summary', {}, 'Settings'), h('pre', { class: 'mono', style: { whiteSpace: 'pre-wrap' } }, JSON.stringify({ ...input, firstFrame: input.firstFrame ? '(image)' : undefined, references: input.references?.length }, null, 2)))));
}

function clipPanel(clip, i, ctx) {
  const { cat, reload, aspect, chars, scenes, clips } = ctx;
  const current = clip.takes.find((t) => t.id === clip.current_asset);
  const lastJob = clip.jobs[0];
  const locked = clip.locked;
  const settings = { ...clip.settings };
  const patch = (body) => api('PATCH', `/api/clips/${clip.id}`, body);
  const prompt = h('textarea', { disabled: locked, style: { minHeight: '110px' }, placeholder: 'What happens in this clip: action, camera, light, sound, dialogue. Sent exactly as written.' }, clip.prompt || '');
  const title = h('input', { disabled: locked, value: clip.title || '', placeholder: `Clip ${i + 1}` });
  const models = cat.models.filter((m) => m.tasks.some((t) => t.includes('video')));
  const modelSel = modelPicker(models, clip.model_id, { title: 'Video model for this clip' });
  modelSel.disabled = locked;
  const est = h('div', { class: 'estimate' });
  const settingsBox = h('div');
  const model = () => cat.models.find((m) => m.id === modelSel.value);
  const refresh = () => { const m = model(); est.textContent = m ? estimate(m, settings).text : 'Choose a video model.'; };
  const drawSettings = () => { settingsBox.replaceChildren(settingsEditor(model(), settings, refresh)); refresh(); if (locked) settingsBox.querySelectorAll('input,select,textarea,button').forEach((x) => { x.disabled = true; }); };
  modelSel.addEventListener('change', drawSettings);
  drawSettings();
  const continuity = select(Object.entries(CONT_LABEL), clip.continuity, { disabled: locked || i === 0 });
  const scene = select([['', 'No scene'], ...scenes.map((sc, k) => [sc.id, `${k + 1}. ${sc.title || 'Untitled scene'}`])], clip.scene_id || '', { disabled: locked });
  const chosen = new Set(clip.characters);
  const charChips = h('div', { class: 'chips wrap' }, chars.length ? chars.map((c) => {
    const b = h('button', { type: 'button', class: `chip${chosen.has(c.id) ? ' on' : ''}`, disabled: locked, onclick: () => { chosen.has(c.id) ? chosen.delete(c.id) : chosen.add(c.id); b.classList.toggle('on'); } }, c.name);
    return b;
  }) : h('span', { class: 'tiny faint' }, 'No characters in this project yet.'));
  const refs = [...clip.refs];
  const refsBox = h('div');
  const drawRefs = () => refsBox.replaceChildren(h('div', { class: 'row between' }, h('span', { class: 'small' }, `Extra references (${refs.length})`),
    h('button', { class: 'btn sm', disabled: locked, onclick: async () => { const m = await pickMedia({ title: 'Add a reference' }); if (m) { refs.push({ url: m.url, role: m.role || 'style' }); drawRefs(); } } }, '+ Add')),
  refs.length ? h('div', { class: 'grid thumbs', style: { marginTop: '6px' } }, refs.map((r, k) => h('div', {}, h('img', { src: r.url, alt: '', style: { width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: '8px' } }),
    select(REF_ROLES_CLIP, r.role, { disabled: locked, onchange: (e) => { r.role = e.target.value; } }),
    h('button', { class: 'btn sm ghost block', disabled: locked, onclick: () => { refs.splice(k, 1); drawRefs(); } }, 'Remove')))) : null);
  drawRefs();
  const save = () => patch({ prompt: prompt.value, title: title.value, model_id: modelSel.value, settings, continuity: continuity.value, scene_id: scene.value, characters: [...chosen], refs });

  const busy = lastJob && PENDING.includes(lastJob.status);
  const gen = h('button', { class: 'btn primary block lg', disabled: busy || locked }, busy ? 'Generating…' : locked ? 'Approved and locked' : current ? '↻ Generate a new take' : 'Generate this clip');
  gen.onclick = () => guard(gen, async () => {
    if (gen.dataset.sent) return;
    const m = model();
    if (!m) throw new Error('Choose a video model');
    await save();
    if (!(await confirmBox(`Generate clip ${i + 1} with ${m.name}?\n${estimate(m, settings).text}\n\nThe current take is kept; the new one is added as another take.`, { title: 'Paid generation', ok: 'Generate' }))) return;
    gen.dataset.sent = '1';
    let r;
    try { r = await api('POST', `/api/clips/${clip.id}/generate`, { idemKey: uid() }); }
    catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'daily_limit') throw e;
      if (!(await confirmBox(`${e.message}\n\nGenerate anyway, just this time?`, { title: 'Daily spending limit', ok: 'Generate anyway' }))) return;
      r = await api('POST', `/api/clips/${clip.id}/generate`, { idemKey: uid(), allowOverLimit: true });
    }
    toast('Clip submitted. It appears here when it is saved in your Studio.');
    watchJob(r.job, reload);
    reload();
  });
  const jobLine = lastJob && lastJob.status !== 'completed' ? h('div', { class: 'card flat', style: { padding: '10px' } },
    h('div', { class: 'row' }, chip(lastJob.status.replace('_', ' '), lastJob.status === 'store_failed' || lastJob.status === 'failed' ? 'err' : 'gold'), PENDING.includes(lastJob.status) ? h('span', { class: 'spin' }) : null),
    lastJob.error ? h('div', { class: 'tiny', style: { color: 'var(--warn)', marginTop: '6px', overflowWrap: 'anywhere' } }, lastJob.error.slice(0, 240)) : null,
    lastJob.status === 'store_failed' ? h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn sm', onclick: (e) => guard(e.currentTarget, async () => { await api('POST', `/api/jobs/${lastJob.id}/store`, {}); reload(); }) }, 'Retry download (free)'), diagnoseButton(lastJob.id)) : null) : null;
  if (busy) watchJob(lastJob, reload);

  const approve = current ? h('button', { class: `btn sm ${clip.approved ? '' : 'primary'}`, onclick: (e) => guard(e.currentTarget, async () => { await patch({ approved: !clip.approved }); reload(); }) }, clip.approved ? 'Unapprove and unlock' : '✓ Approve and lock') : null;
  const frameNote = current && !current.last_frame_url ? h('span', { class: 'tiny faint' }, capturing.has(current.id) ? 'Capturing last frame…' : 'Last frame not captured yet') : current ? h('span', { class: 'tiny', style: { color: 'var(--ok)' } }, 'Last frame saved for continuity') : null;

  return h('div', { class: 'card', 'aria-label': `Clip ${i + 1} editor` },
    h('div', { class: 'card-head' }, h('h2', {}, `Clip ${i + 1}${clip.title ? ` · ${clip.title}` : ''}`),
      h('div', { class: 'row nowrap' },
        h('button', { class: 'btn sm ghost icon', disabled: i === 0, 'aria-label': 'Move left', onclick: () => ctx.move(i, i - 1) }, '←'),
        h('button', { class: 'btn sm ghost icon', disabled: i === clips.length - 1, 'aria-label': 'Move right', onclick: () => ctx.move(i, i + 1) }, '→'))),
    h('div', { class: 'split clipsplit' },
      h('div', { class: 'stack-sm' },
        current ? h('div', { class: 'media', style: { '--ar': aspect.replace(':', '/') } }, h('video', { src: current.url, controls: true, playsinline: true, preload: 'metadata', poster: current.first_frame_url || undefined }))
          : h('div', { class: 'placeholder', style: { '--ar': aspect.replace(':', '/') } }, busy ? 'Generating…' : 'No take yet'),
        current ? h('div', { class: 'row' }, approve, h('a', { class: 'btn sm', href: dl(current.url), download: '' }, '⬇'), h('button', { class: 'btn sm', onclick: () => openViewer(current, { title: `Clip ${i + 1}` }) }, '⤢')) : null,
        frameNote, jobLine,
        clip.takes.length > 1 ? h('div', {}, h('label', { class: 'f' }, `Takes (${clip.takes.length}, all kept)`), h('div', { class: 'takes' }, clip.takes.map((t) => h('div', {},
          h('div', { class: 'media', style: { '--ar': aspect.replace(':', '/'), outline: t.id === clip.current_asset ? '2px solid var(--gold)' : '' } }, t.last_frame_url ? h('img', { src: t.last_frame_url, alt: '' }) : h('video', { src: `${t.url}#t=0.5`, muted: true, playsinline: true, preload: 'metadata' })),
          h('div', { class: 'tiny faint' }, `${ago(t.created_at)}${t.meta?.costUSD != null ? ` · ${fmtCost(t.meta.costUSD)}` : ''}`),
          t.id === clip.current_asset ? chip('in use', 'gold') : h('button', { class: 'btn sm block', onclick: async () => { await patch({ current_asset: t.id }); reload(); } }, 'Use'))))) : null),
      h('div', {},
        locked ? h('div', { class: 'card flat small', style: { marginBottom: '10px', borderColor: '#22543a' } }, '🔒 Approved and locked. Its take is used in the episode and continuity. Unapprove to change it.') : null,
        h('div', { class: 'grid g2 stack-sm' }, field('Title', title), field('Scene', scene)),
        field('Continuity', continuity, i === 0 ? 'The first clip starts the episode.' : clip.continuity === 'continuous' ? 'Starts from the last frame of the previous clip when the model accepts a first frame.' : 'Does not inherit the previous clip\'s last frame.'),
        field('Characters', charChips, 'Their approved references are sent first, identity before outfit.'),
        field('Prompt', prompt), field('Video model', modelSel), settingsBox,
        h('details', {}, h('summary', {}, 'First frame, last frame and extra references'), h('div', { style: { marginTop: '8px' } },
          framePicker('First frame (overrides continuity)', clip.first_frame, locked, (v) => patch({ first_frame: v })),
          framePicker('Last frame (end on this image)', clip.last_frame, locked, (v) => patch({ last_frame: v })),
          refsBox)),
        h('div', { class: 'row', style: { margin: '10px 0' } },
          h('button', { class: 'btn sm', disabled: locked, onclick: (e) => guard(e.currentTarget, async () => { await save(); toast('Clip saved', 'ok'); reload(); }) }, 'Save'),
          h('button', { class: 'btn sm', onclick: (e) => guard(e.currentTarget, async () => { if (!locked) await save(); await showPlan(clip, cat.models); }) }, 'What will be sent?'),
          h('button', { class: 'btn sm ghost danger', disabled: locked, onclick: async () => { if (!(await confirmBox('Remove this clip slot? Its takes stay in History and the Asset Library.', { danger: true, ok: 'Remove' }))) return; await api('DELETE', `/api/clips/${clip.id}`); ctx.select(Math.max(0, i - 1)); reload(); } }, 'Remove')),
        h('div', { class: 'actionbar' }, est, gen))));
}

function sceneSheet(eid, sc, reload) {
  const title = h('input', { value: sc?.title || '' });
  const location = h('input', { value: sc?.location || '' });
  const time = h('input', { value: sc?.time_of_day || '', placeholder: 'e.g. night, golden hour' });
  const summary = h('textarea', {}, sc?.summary || '');
  const save = h('button', { class: 'btn primary' }, sc ? 'Save scene' : 'Add scene');
  let close;
  save.onclick = () => guard(save, async () => {
    const body = { title: title.value, location: location.value, time_of_day: time.value, summary: summary.value };
    await (sc ? api('PATCH', `/api/episodes/${eid}/scenes/${sc.id}`, body) : api('POST', `/api/episodes/${eid}/scenes`, body));
    close(); reload();
  });
  close = sheet(sc ? `Scene: ${sc.title || 'untitled'}` : 'New scene', h('div', {},
    field('Title', title), h('div', { class: 'grid g2 stack-sm' }, field('Location', location), field('Time of day', time)), field('What happens', summary),
    h('div', { class: 'row' }, save, sc ? h('button', { class: 'btn ghost danger', onclick: async () => { if (!(await confirmBox('Delete this scene? Its clips stay, without a scene.', { danger: true, ok: 'Delete' }))) return; await api('DELETE', `/api/episodes/${eid}/scenes/${sc.id}`); close(); reload(); } }, 'Delete') : null)));
}

async function stitchEpisode(eid, episode, use, aspect, bar, out, note) {
  const takes = use.map((c) => c.takes.find((t) => t.id === c.current_asset));
  const setP = (p) => { bar.firstChild.style.width = `${Math.round(p * 100)}%`; };
  let blob, method, seconds, msg;
  try {
    note.textContent = 'Loading clips…';
    const mb = await loadMediabunny();
    const files = [];
    for (const [k, t] of takes.entries()) {
      note.textContent = `Loading clip ${k + 1} of ${takes.length}…`;
      const res = await fetch(t.url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`Clip ${k + 1} could not be loaded (HTTP ${res.status})`);
      files.push(await res.blob());
      setP(((k + 1) / takes.length) * 0.3);
    }
    note.textContent = 'Joining into one MP4…';
    const r = await stitchMp4(mb, files, { onProgress: (p) => setP(0.3 + p * 0.7) });
    blob = new Blob([r.buffer], { type: 'video/mp4' }); method = r.method; seconds = r.seconds; msg = r.note;
  } catch (e) {
    if (!window.MediaRecorder) throw e;
    note.textContent = `MP4 joining failed (${e.message}). Recording a WebM in real time instead; keep this screen open.`;
    blob = await render(takes.map((t) => ({ track: 'video', asset_id: t.id, trim_in: 0, trim_out: null, data: { transition: 'cut', volume: 1 } })), takes, aspect, setP);
    method = 'realtime-webm'; msg = `Recorded as WebM because MP4 joining failed: ${e.message}`;
  }
  const ext = blob.type === 'video/mp4' ? 'mp4' : 'webm';
  const url = URL.createObjectURL(blob);
  const name = `${(episode.title || 'episode').replace(/[^\w\- ]+/g, '').trim() || 'episode'}.${ext}`;
  out.replaceChildren(h('div', { class: 'media', style: { '--ar': aspect.replace(':', '/'), maxWidth: '360px' } }, h('video', { src: url, controls: true, playsinline: true })),
    h('div', { class: 'row', style: { marginTop: '8px' } }, h('a', { class: 'btn sm primary', href: url, download: name }, `⬇ Download ${ext.toUpperCase()}`)));
  note.textContent = `${msg} ${(blob.size / 1048576).toFixed(1)} MB.`;
  if (blob.size > 95 * 1024 * 1024) { toast('Over 95 MB: download it now. It was not saved to storage.', 'err'); return; }
  const up = await uploadFile(new File([blob], name, { type: blob.type }));
  await api('POST', `/api/episodes/${eid}/exports`, { url: up.url, media_key: up.key, clips: use.map((c) => c.current_asset), seconds, method, bytes: blob.size });
  toast('Episode saved in your Studio', 'ok');
}

async function episodeDetail(eid) {
  const cat = await loadCatalog();
  await loadOverrides().catch(() => ({}));
  const b = await loadProject();
  const aspect = b.project.aspect || '9:16';
  const body = h('div', { class: 'stack' });
  const selKey = `afd.clip.${eid}`;
  let sel = Number(sessionStorage.getItem(selKey) || 0);
  let data;
  const reload = async () => {
    data = await api('GET', `/api/episodes/${eid}`);
    draw();
    captureMissing(data.clips, (n) => { toast(`Saved ${n} last frame${n > 1 ? 's' : ''} for continuity`, 'ok'); reload(); });
  };
  const move = async (from, to) => {
    const ids = data.clips.map((c) => c.id);
    const [x] = ids.splice(from, 1); ids.splice(to, 0, x);
    if (data.clips.some((c) => c.locked)) toast('Moved. Locked clips keep their takes; check continuity of the neighbours.');
    await api('PUT', `/api/episodes/${eid}/order`, { ids });
    sel = to; sessionStorage.setItem(selKey, sel);
    reload();
  };
  const select_ = (i) => { sel = i; sessionStorage.setItem(selKey, i); draw(); };
  function draw() {
    const { episode, clips, scenes, exports, cost } = data;
    if (sel >= clips.length) sel = Math.max(0, clips.length - 1);
    const approved = clips.filter((c) => c.approved && c.current_asset);
    const withTake = clips.filter((c) => c.current_asset);
    const strip = h('div', { class: 'strip', 'aria-label': 'Clips. Press and hold to drag.' }, clips.map((c, i) => clipThumb(c, i, i === sel, aspect)),
      h('button', { class: 'cl', style: { display: 'grid', placeItems: 'center', color: 'var(--muted)', background: 'none', borderStyle: 'dashed', minHeight: '120px' }, onclick: async () => { await api('POST', `/api/episodes/${eid}/clips`, {}); sel = clips.length; sessionStorage.setItem(selKey, sel); reload(); } }, '+ Clip'));
    strip.addEventListener('click', (e) => { const card = e.target.closest('.cl[data-i]'); if (card) select_(Number(card.dataset.i)); });
    enableDrag(strip, move);
    const bar = h('div', { class: 'progress' }, h('i', { style: { width: '0%' } }));
    const out = h('div', { style: { marginTop: '10px' } });
    const note = h('div', { class: 'tiny muted', style: { marginTop: '6px' } });
    const use = approved.length ? approved : withTake;
    const stitch = h('button', { class: 'btn primary', disabled: !use.length }, `Join ${use.length} clip${use.length === 1 ? '' : 's'} into one MP4`);
    stitch.onclick = () => guard(stitch, async () => {
      if (approved.length && approved.length < withTake.length && !(await confirmBox(`Only ${approved.length} of ${withTake.length} clips are approved. Join only the approved ones?`))) return;
      await stitchEpisode(eid, episode, use, aspect, bar, out, note);
      reload();
    });
    const ctx = { cat, reload, aspect, chars: b.characters, scenes, clips, move, select: select_ };
    body.replaceChildren(
      h('div', { class: 'card-head' }, h('div', { style: { minWidth: 0 } }, h('h2', {}, episode.title), h('div', { class: 'tiny muted' }, `${clips.length} clips · ${withTake.length} generated · ${approved.length} approved · spent ${fmtCost(cost)}`)),
        h('a', { class: 'btn sm', href: '#/project/episodes' }, '← Episodes')),
      h('div', { class: 'card', style: { padding: '10px' } },
        h('div', { class: 'small muted', style: { marginBottom: '6px' } }, 'Tap a clip to edit it. Press and hold, then drag, to change the order.'),
        strip,
        h('div', { class: 'chips', style: { marginTop: '6px' } }, scenes.map((sc, k) => h('button', { class: 'chip', onclick: () => sceneSheet(eid, sc, reload) }, `${k + 1}. ${sc.title || 'Untitled scene'}${sc.location ? ` · ${sc.location}` : ''}`)),
          h('button', { class: 'chip', onclick: () => sceneSheet(eid, null, reload) }, '+ Scene'))),
      clips.length ? clipPanel(clips[sel], sel, ctx) : h('div', { class: 'empty' }, h('b', {}, 'No clips yet'), 'Add a clip, or ask the Director to plan this episode (stage "Episodes & clips").'),
      h('div', { class: 'card' }, h('h2', {}, 'Final episode'),
        h('p', { class: 'small muted' }, 'Joins the current take of each approved clip (or every clip with a take, if none is approved) in order into one MP4, in this browser. Clips with the same format are joined without re-encoding. Original clips are kept.'),
        stitch, h('div', { style: { marginTop: '10px' } }, bar), note, out,
        exports.length ? h('div', { class: 'stack-sm', style: { marginTop: '12px' } }, h('h3', {}, 'Saved versions'), exports.map((x) => h('div', { class: 'lrow' },
          h('div', { class: 'main' }, h('div', { class: 't small' }, `${ago(x.created_at)} · ${x.meta?.method === 'remux' ? 'MP4, original quality' : x.meta?.method === 'reencode' ? 'MP4, re-encoded' : 'WebM'}`), h('div', { class: 's' }, `${x.meta?.clips?.length || '?'} clips${x.meta?.seconds ? ` · ${Math.round(x.meta.seconds)} s` : ''}${x.meta?.bytes ? ` · ${x.meta.bytes < 1048576 ? `${Math.max(1, Math.round(x.meta.bytes / 1024))} KB` : `${(x.meta.bytes / 1048576).toFixed(1)} MB`}` : ''}`)),
          h('button', { class: 'btn sm', onclick: () => openViewer({ ...x, kind: 'video' }, { title: episode.title }) }, '▶'), h('a', { class: 'btn sm', href: dl(x.url), download: '' }, '⬇')))) : null));
  }
  await reload();
  return body;
}


export async function episodesView({ rerender }) {
  const b = await loadProject(true);
  if (!b) return h('div', {}, await header('Episodes', 'Clips, takes and final episodes'), needProject());
  const eid = (location.hash.match(/episodes\/([^/?]+)/) || [])[1];
  if (eid) return h('div', {}, await header('Episode Studio', null), await episodeDetail(eid));
  const cat = await loadCatalog();
  const title = h('input', { placeholder: `Episode ${(b.episodes?.length || 0) + 1}` });
  const count = h('input', { type: 'number', min: 1, max: 120, value: 6 });
  const secs = h('input', { type: 'number', min: 2, max: 60, value: 5 });
  const model = select([['', 'Choose later'], ...videoModels(cat).map((m) => [m.id, m.name])], '');
  const fromShots = h('input', { type: 'checkbox', disabled: !b.shots.length });
  const create = h('button', { class: 'btn primary block', type: 'submit' }, 'Create episode');
  const form = h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); guard(create, async () => {
    const r = await api('POST', `/api/projects/${b.project.id}/episodes`, { title: title.value, clips: Number(count.value), clip_seconds: Number(secs.value), model_id: model.value, from_shots: fromShots.checked, settings: { aspect: b.project.aspect } });
    location.hash = `#/project/episodes/${r.episode.id}`;
  }); } }, h('h2', {}, 'New episode'), field('Title', title), h('div', { class: 'grid g2' }, field('Number of clips', count), field('Seconds per clip', secs)),
  field('Video model for all clips', model, 'You can change it per clip.'),
  h('label', { class: 'toggle', style: { marginBottom: '12px' } }, fromShots, b.shots.length ? `One clip per storyboard shot (${b.shots.length}), using its video prompt` : 'No storyboard shots yet'), create);
  const list = b.episodes?.length ? h('div', { class: 'grid auto' }, b.episodes.map((e) => h('a', { class: 'card', href: `#/project/episodes/${e.id}`, style: { textDecoration: 'none', color: 'inherit' } },
    h('h3', {}, e.title), h('div', { class: 'tiny muted' }, `${e.clips} clips · ${e.ready} generated · ${e.approved} approved`), h('div', { class: 'progress', style: { marginTop: '8px' } }, h('i', { style: { width: `${e.clips ? Math.round((e.approved / e.clips) * 100) : 0}%` } })))))
    : h('div', { class: 'empty' }, h('b', {}, 'No episodes yet'), 'An episode is a row of short clips (for example 6 × 5 s) that you generate, review, replace and stitch.');
  return h('div', {}, await header('Episodes', 'Generate short clips, replace any one, stitch the final episode'), h('div', { class: 'split' }, form, list));
}
