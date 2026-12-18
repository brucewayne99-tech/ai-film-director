// Story-to-Film autopilot workspace (project tab "Autopilot"): story → plan → references → production → review → film.
// Every paid step shows its cost and asks first; the Studio never spends beyond the budget you approve.
import { h, state, api, toast, guard, field, select, sheet, ask, chip, ago, fmtCost, loadCatalog, modelPicker, isVideoModel, uploadFile, filePicker, segmented } from '../core.js';
import { stitchMp4, loadMediabunny } from '../stitch.js';

const SIZE = { ECU: 'Extreme close-up', CU: 'Close-up', MCU: 'Medium close-up', MS: 'Medium', MWS: 'Medium wide', WS: 'Wide', EWS: 'Extreme wide', EST: 'Establishing', OTS: 'Over the shoulder', POV: 'Point of view', INSERT: 'Insert' };
const REF_STATE = { pending: ['Not made yet', ''], generating: ['Generating', 'gold'], review: ['Needs your review', 'warn'], approved: ['Approved', 'ok'], rejected: ['Rejected', 'err'], failed: ['Failed', 'err'], superseded: ['Older version', ''] };
const SHOT_STATE = { planned: ['Planned', ''], queued: ['Queued', ''], submitting: ['Sending', 'gold'], generating: ['Generating', 'gold'], retry: ['Retrying', 'warn'], review: ['Needs review', 'warn'], accepted: ['Accepted', 'ok'], rejected: ['Rejected', 'err'], failed: ['Failed', 'err'], skipped: ['Set aside', ''], storing: ['Saving file', 'gold'], needs_attention: ['Check needed', 'err'], removed: ['Removed', ''] };
const REASONS = [['wrong_identity', 'Face drifted'], ['plastic_skin', 'Plastic skin'], ['bad_hands', 'Hands'], ['wrong_outfit', 'Outfit'], ['wrong_location', 'Location'], ['wrong_lighting', 'Lighting'], ['too_cgi', 'Looks CGI'], ['stereotyped', 'Generic/stereotyped'], ['bad_motion', 'Motion'], ['flicker', 'Flicker'], ['ignored_instructions', 'Ignored instructions']];
const st = (map, s) => { const [l, k] = map[s] || [s, '']; return chip(l, k); };
const usd = (n) => (n == null ? 'unknown' : `$${Number(n).toFixed(2)}`);

function reasonPicker() {
  const picked = new Set();
  const el = h('div', { class: 'chips', style: { flexWrap: 'wrap' } }, REASONS.map(([k, l]) => { const b = h('button', { type: 'button', class: 'chip', onclick: () => { picked.has(k) ? picked.delete(k) : picked.add(k); b.classList.toggle('gold', picked.has(k)); } }, l); return b; }));
  return { el, value: () => [...picked] };
}

async function newProduction(reload) {
  const cat = await loadCatalog();
  const usable = cat.models.filter((m) => m.verification !== 'unavailable');
  const videos = usable.filter(isVideoModel), images = usable.filter((m) => !isVideoModel(m));
  const story = h('textarea', { placeholder: 'Your story idea, e.g. "A young adult Saudi woman wakes up in her bedroom, brushes her teeth, gets dressed, drives to university, and attends a lecture."', style: { minHeight: '110px' } });
  let seconds = 20;
  const custom = h('input', { type: 'number', min: 5, max: 600, value: 20, style: { maxWidth: '110px', display: 'none' } });
  const len = segmented([['10', '10 s'], ['20', '20 s'], ['40', '40 s'], ['60', '60 s'], ['c', 'Custom']], '20', (v) => { custom.style.display = v === 'c' ? '' : 'none'; if (v !== 'c') seconds = Number(v); });
  custom.oninput = () => { seconds = Number(custom.value); };
  const vPick = modelPicker(videos, videos.find((m) => m.id.includes('seedance-2-0-fast'))?.id || videos[0]?.id, { title: 'Video model' });
  const iPick = modelPicker(images, images.find((m) => m.id === 'google/gemini-3-pro-image')?.id || images[0]?.id, { title: 'Image model for references' });
  let quality = localStorage.getItem('afd.filmQuality') || '720p';
  const qual = segmented([['480p', '480p'], ['720p', '720p'], ['1080p', '1080p']], quality, (v) => { quality = v; localStorage.setItem('afd.filmQuality', v); });
  const looks = await lookPicker();
  const go = h('button', { class: 'btn primary' }, '✦ Plan my film');
  go.onclick = () => guard(go, async () => {
    const r = await api('POST', '/api/productions', { project_id: state.projectId, story: story.value, target_seconds: seconds, video_model: vPick.value, image_model: iPick.value, policy: { resolution: quality, cast: looks.value() } });
    toast('Planning with the Director…');
    await api('POST', `/api/productions/${r.production.id}/plan`, {}).catch((e) => toast(e.message, 'err'));
    sessionStorage.setItem('afd.production', r.production.id);
    reload();
  });
  return h('div', { class: 'card' }, h('h2', {}, 'New film from a story'),
    h('p', { class: 'small muted' }, 'The Director plans characters, places, wardrobe, scenes and shots. You approve every reference before any video is made, and production only starts after you approve the cost. Planning uses one Director call (a few cents of tokens); it makes no images or videos.'),
    field('Story idea', story), field('Film length', h('div', { class: 'row', style: { gap: '8px', flexWrap: 'wrap' } }, len, custom)),
    field('Video quality', h('div', {}, qual, h('div', { class: 'tiny muted', style: { marginTop: '4px' } }, 'Higher quality costs more per second. If the model does not offer it, the closest is used. You can change it later.'))),
    h('details', { class: 'card', style: { background: 'var(--bg2)' } }, h('summary', {}, 'Main character look (optional) · شكل الشخصية'), h('div', { style: { marginTop: '8px' } }, looks.el)),
    h('div', { class: 'grid g2 mobile-1' }, field('Video model', vPick), field('Image model (references)', iPick)), go);
}

// Look picker: the owner chooses a face/hair look and a body type from options (or edits the text). Nothing is
// generated here; the chosen text becomes the character's locked description.
let looksCache = null;
async function lookPicker({ look = '', body = '' } = {}) {
  looksCache ||= await api('GET', '/api/looks');
  const lookText = h('textarea', { style: { minHeight: '70px' }, placeholder: 'Pick a look above, or describe her/him in your own words (any language)' }, look);
  const bodyText = h('textarea', { style: { minHeight: '46px' }, placeholder: 'Pick a body type above, or describe it' }, body);
  const chips = (list, box, draw) => h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap', margin: '6px 0' } },
    h('button', { type: 'button', class: `chip ${!box.value ? 'on' : ''}`, onclick: () => { box.value = ''; draw(); } }, '✦ Director suggests'),
    list.map((o) => h('button', { type: 'button', class: `chip ${box.value === o.text ? 'on' : ''}`, onclick: () => { box.value = o.text; draw(); } }, `${o.label} · ${o.ar}`)));
  const lookBox = h('div'), bodyBox = h('div');
  const draw = () => { lookBox.replaceChildren(chips(looksCache.looks, lookText, draw)); bodyBox.replaceChildren(chips(looksCache.bodies, bodyText, draw)); };
  lookText.oninput = draw; bodyText.oninput = draw;
  draw();
  return {
    el: h('div', { class: 'stack-sm' }, h('div', { class: 'small', style: { fontWeight: 600 } }, 'Face and hair · الشكل'), lookBox, lookText,
      h('div', { class: 'small', style: { fontWeight: 600, marginTop: '6px' } }, 'Body · الجسم'), bodyBox, bodyText,
      h('div', { class: 'tiny muted' }, 'Your choice is used exactly in every image and clip. You can edit the text after picking.')),
    value: () => ({ look: lookText.value.trim(), body: bodyText.value.trim() }),
  };
}

function statusBanner(v, act) {
  const p = v.production, s = v.summary;
  let what, next = null;
  if (p.status === 'draft') { what = 'Waiting for a plan.'; next = act.plan; }
  else if (p.status === 'planned' || p.status === 'references') {
    what = s.refs_generating ? `Generating ${s.refs_generating} reference image(s)…` : s.refs_waiting ? `${s.refs_waiting} reference(s) need your review.` : `${s.refs_approved} of ${s.refs_total} references approved.`;
    if (!s.refs_generating && s.refs_approved < s.refs_total && !s.refs_waiting) next = act.refs;
  } else if (p.status === 'ready') { what = 'All references approved. Review the cost and start production.'; next = act.start; }
  else if (p.status === 'producing') what = `${s.shots_generating} clip(s) generating · ${s.shots_review + s.shots_accepted} of ${s.shots_total} ready${s.shots_failed ? ` · ${s.shots_failed} failed` : ''}.`;
  else if (p.status === 'review') what = `All clips generated: ${s.shots_review} to review.`;
  else if (p.status === 'assembling') { what = 'All clips accepted. Assemble the film.'; next = act.assemble; }
  else if (p.status === 'complete') what = 'Film finished and saved.';
  return h('div', { class: 'card', style: { borderColor: 'var(--gold, #c9a24a)' } },
    h('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '8px' } },
      h('div', { style: { minWidth: 0 } }, h('div', { class: 'tiny faint' }, `Status · ${p.status}`), h('div', { class: 'small' }, what), h('div', { class: 'tiny muted' }, p.stage || '')),
      next),
    h('div', { class: 'grid g4 mobile-1', style: { marginTop: '10px' } },
      h('div', { class: 'stat' }, h('div', { class: 'v' }, `${s.seconds}s`), h('div', { class: 'l' }, `of ${p.target_seconds}s target`)),
      h('div', { class: 'stat' }, h('div', { class: 'v' }, `${s.refs_approved}/${s.refs_total}`), h('div', { class: 'l' }, 'references approved')),
      h('div', { class: 'stat' }, h('div', { class: 'v' }, `${s.shots_accepted}/${s.shots_total}`), h('div', { class: 'l' }, 'clips accepted')),
      h('div', { class: 'stat' }, h('div', { class: 'v' }, usd(v.cost.committed_usd)), h('div', { class: 'l' }, `spent or committed${p.budget_usd ? ` of ${usd(p.budget_usd)} budget` : ''}`))),
    s.stale ? h('div', { class: 'small', style: { color: 'var(--warn)', marginTop: '8px' } }, `${s.stale} item(s) are out of date because something they depend on changed. Only those need regenerating.`) : null);
}

function timelineBar(plan) {
  const tl = plan.timeline || [];
  const total = tl.reduce((n, r) => n + r.seconds, 0) || 1;
  const colors = ['#c9a24a', '#5b8def', '#4caf84', '#d06b6b', '#9a7fd1', '#d19a4f'];
  const sceneIdx = Object.fromEntries(plan.scenes.map((s, i) => [s.key, i]));
  return h('div', {}, h('div', { style: { display: 'flex', height: '28px', borderRadius: '6px', overflow: 'hidden', gap: '2px' } },
    tl.map((r) => h('div', { title: `${r.shot} · ${r.seconds}s`, style: { flex: `${r.seconds} 0 0`, background: colors[sceneIdx[r.scene] % colors.length], color: '#000', fontSize: '11px', display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: 0, overflow: 'hidden' } }, `${r.seconds}s`))),
  h('div', { class: 'tiny faint', style: { marginTop: '4px' } }, `${total}s total · colors are scenes`));
}

function planSection(v, reload) {
  const plan = v.plan;
  if (!plan) return null;
  const edit = (shot) => {
    const f = Object.fromEntries(['action', 'shot_size', 'movement', 'angle', 'lens', 'lighting', 'composition', 'transition'].map((k) => [k, k === 'shot_size' ? select(Object.entries(SIZE), shot[k]) : h('input', { value: shot[k] || '' })]));
    const sec = h('input', { type: 'number', min: 1, max: 60, value: shot.seconds });
    const lock = h('input', { type: 'checkbox', checked: shot.locked_seconds });
    const save = h('button', { class: 'btn primary' }, 'Save shot');
    const close = sheet(`Shot ${shot.key}`, h('div', { class: 'stack-sm' }, h('div', { class: 'small muted' }, shot.purpose),
      field('Action', f.action), h('div', { class: 'grid g2 mobile-1' }, field('Shot size', f.shot_size), field('Camera movement', f.movement), field('Angle', f.angle), field('Lens', f.lens), field('Lighting', f.lighting), field('Transition', f.transition)),
      h('div', { class: 'row' }, field('Seconds', sec), h('label', { class: 'row small' }, lock, 'Keep this length')), save));
    save.onclick = () => guard(save, async () => {
      const shots = plan.shots.map((s) => (s.key === shot.key ? { ...s, ...Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value])), seconds: Number(sec.value), locked_seconds: lock.checked } : s));
      await api('PUT', `/api/productions/${v.production.id}/plan`, { plan: { ...plan, shots } }); toast('Shot saved', 'ok'); close(); reload();
    });
  };
  const sceneOf = (k) => plan.scenes.find((s) => s.key === k);
  const changeLook = async (c) => {
    const picker = await lookPicker({ look: c.identity, body: c.body });
    const save = h('button', { class: 'btn primary block' }, 'Save look');
    const close = sheet(`${c.name}: look`, h('div', { class: 'stack-sm' }, picker.el,
      h('div', { class: 'tiny muted' }, 'Saving marks this character\'s reference images as out of date, so you can make them again with the new look. Nothing is generated now.'), save));
    save.onclick = () => guard(save, async () => {
      const val = picker.value();
      const next = { ...plan, characters: plan.characters.map((x) => (x.key === c.key ? { ...x, identity: val.look || x.identity, body: val.body } : x)) };
      await api('PUT', `/api/productions/${v.production.id}/plan`, { plan: next });
      toast('Look saved', 'ok'); close(); reload();
    });
  };
  return h('details', { class: 'card', open: ['planned', 'draft'].includes(v.production.status) },
    h('summary', {}, h('h2', { style: { display: 'inline' } }, `Plan · ${plan.title || v.production.title}`)),
    plan.logline ? h('p', { class: 'small muted' }, plan.logline) : null,
    timelineBar(plan),
    (plan.duration_warnings || []).map((w) => h('div', { class: 'tiny', style: { color: 'var(--warn)' } }, w)),
    h('h3', {}, 'Characters'), plan.characters.map((c) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't small' }, `${c.name} · ${c.age}`), h('div', { class: 's' }, c.identity), c.body ? h('div', { class: 'tiny muted' }, `Body: ${c.body}`) : null, c.wardrobe.map((w) => h('div', { class: 'tiny muted' }, `Outfit (${w.key.replace(`${c.key}_`, '')}): ${w.description}`)),
      ['producing', 'review', 'assembling', 'complete'].includes(v.production.status) ? null : h('button', { class: 'btn sm', style: { marginTop: '6px' }, onclick: () => changeLook(c) }, '✎ Change look · غيّر الشكل')))),
    h('h3', {}, 'Locations'), plan.locations.map((l) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't small' }, l.name), h('div', { class: 's' }, [l.description, l.time_of_day, l.light].filter(Boolean).join(' · '))))),
    plan.props.length ? [h('h3', {}, 'Props'), h('div', { class: 'tiny muted' }, plan.props.map((p) => p.name).join(' · '))] : null,
    h('h3', {}, 'Shots'), h('div', { class: 'list' }, plan.shots.map((s) => h('button', { type: 'button', class: 'lrow', onclick: () => edit(s), style: { opacity: s.skipped ? 0.5 : 1 } },
      h('div', { class: 'main' }, h('div', { class: 't small' }, `${s.key} · ${SIZE[s.shot_size] || s.shot_size} · ${s.movement} · ${s.seconds || 0}s${s.skipped ? ' · set aside' : ''}`),
        h('div', { class: 's' }, `${sceneOf(s.scene)?.title || s.scene}: ${s.action}`), h('div', { class: 'tiny faint' }, `${s.purpose} · ${s.lens} · ${s.transition}`)), h('span', { class: 'faint' }, '✎')))));
}

function refSheet(v, ref, reload) {
  const history = v.ref_history.filter((x) => x.ref_key === ref.ref_key && x.url);
  const prompt = h('textarea', { style: { minHeight: '90px' } }, ref.prompt || '');
  const instr = h('input', { placeholder: 'e.g. make the lighting warmer, keep everything else' });
  const reasons = reasonPicker();
  const call = (body, label) => async (ev) => guard(ev.currentTarget, async () => { await api('POST', `/api/productions/${v.production.id}/references/${ref.id}`, body()); toast(label, 'ok'); close(); reload(); });
  const close = sheet(ref.label, h('div', { class: 'stack-sm' },
    ref.url ? h('img', { src: ref.url, style: { maxHeight: '320px', objectFit: 'contain', borderRadius: '8px', width: '100%' } }) : h('div', { class: 'placeholder' }, 'No image yet'),
    h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, st(REF_STATE, ref.status), chip(`v${ref.version}`), ref.stale ? chip('out of date', 'warn') : null, ref.note ? h('span', { class: 'tiny muted' }, ref.note) : null),
    history.length > 1 ? h('div', {}, h('h3', {}, 'Compare versions'), h('div', { class: 'grid g3' }, history.map((x) => h('figure', { style: { margin: 0 } }, h('img', { src: x.url, style: { width: '100%', borderRadius: '6px' } }), h('figcaption', { class: 'tiny faint' }, `v${x.version} · ${x.status}`))))) : null,
    ref.status === 'review' || (ref.url && ref.status !== 'approved') ? h('div', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } },
      h('button', { class: 'btn primary', onclick: call(() => ({ action: 'approve' }), 'Approved') }, '✓ Approve'),
      h('button', { class: 'btn', onclick: call(() => ({ action: 'reject', reasons: reasons.value() }), 'Rejected') }, '✕ Reject')) : null,
    ref.url && ref.status !== 'approved' ? h('div', {}, h('div', { class: 'tiny muted' }, 'What is wrong (helps the Studio learn):'), reasons.el) : null,
    h('details', {}, h('summary', {}, 'Ask Grok to change only one thing'), h('div', { class: 'stack-sm', style: { marginTop: '6px' } }, instr,
      h('button', { class: 'btn sm', onclick: call(() => ({ action: 'revise', instruction: instr.value }), 'Revised: generate again to see it') }, '✦ Revise'))),
    h('details', {}, h('summary', {}, 'Edit the exact prompt'), h('div', { class: 'stack-sm', style: { marginTop: '6px' } }, prompt, h('div', { class: 'tiny faint' }, 'Sent exactly as written on the next generation.'),
      h('button', { class: 'btn sm', onclick: call(() => ({ action: 'edit_prompt', prompt: prompt.value }), 'Prompt saved') }, 'Save prompt'))),
    h('div', { class: 'row' }, filePicker('image/*', async (f) => {
      const up = await uploadFile(f);
      const asset = await api('POST', `/api/projects/${state.projectId}/assets`, { kind: 'image', url: up.url, media_key: up.key, prompt: ref.label }).catch(() => null);
      const id = asset?.asset?.id || asset?.id;
      if (!id) return toast('Could not save the image', 'err');
      await api('POST', `/api/productions/${v.production.id}/references/${ref.id}`, { action: 'use_asset', asset_id: id }); close(); reload();
    }, 'Use my own image'))), { wide: true });
}

function refsSection(v, act, reload) {
  if (!v.refs.length) return null;
  return h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h2', {}, 'Reference gallery'), v.summary.refs_ready || ['producing', 'review', 'assembling', 'complete'].includes(v.production.status) ? null : act.refs),
    h('p', { class: 'small muted' }, 'Approved references are the authority for every clip. Faces come first; outfits and full-body images wait for the approved face so identity stays the same.'),
    h('div', { class: 'mgrid' }, v.refs.map((r) => h('button', { type: 'button', class: 'mcard', onclick: () => refSheet(v, r, reload) },
      h('div', { class: 'thumb' }, r.url ? h('img', { src: r.url, loading: 'lazy', alt: '' }) : h('div', { class: 'placeholder', style: { height: '100%', borderRadius: 0 } }, r.status === 'generating' ? '…' : r.kind),
        h('span', { class: 'chip state', style: { background: 'rgba(0,0,0,.7)' } }, r.stale ? 'out of date' : (REF_STATE[r.status] || [r.status])[0])),
      h('div', { class: 'meta' }, h('div', { class: 't clamp2' }, r.label), h('div', { class: 's' }, `v${r.version}${r.depends_on.length ? ` · needs ${r.depends_on.length}` : ''}`),
        r.status === 'failed' && r.note ? h('div', { class: 'tiny clamp2', style: { color: 'var(--err)' } }, r.note) : null)))),
    imageModelRow(v, reload));
}

// Image model used for references not approved yet (switch when a model keeps failing).
function imageModelRow(v, reload) {
  if (v.summary.refs_ready || ['producing', 'review', 'assembling', 'complete'].includes(v.production.status)) return null;
  const btn = h('button', { class: 'btn sm' }, 'Change image model');
  btn.onclick = async () => {
    const cat = await loadCatalog();
    const images = cat.models.filter((m) => m.verification !== 'unavailable' && !isVideoModel(m));
    const pick = modelPicker(images, v.production.image_model, { title: 'Image model for references' });
    const ok = await ask(h('div', { class: 'stack-sm' }, h('div', { class: 'small' }, 'References that are not approved yet will use this model next time. Approved ones stay as they are. Nothing is generated now.'), pick), { ok: 'Use this model' });
    if (!ok) return;
    try { await api('PUT', `/api/productions/${v.production.id}/settings`, { image_model: pick.value }); toast('Image model changed', 'ok'); } catch (e) { toast(e.message, 'err'); }
    reload();
  };
  return h('div', { class: 'row between', style: { marginTop: '10px', gap: '8px', flexWrap: 'wrap' } }, h('span', { class: 'tiny muted' }, `Image model: ${v.production.image_model}`), btn);
}

// Video quality for this film; applies to clips not made yet. Each change shows the new cost estimate.
function qualitySection(v, reload) {
  const c = v.cost;
  if (!c.resolutions?.length || v.production.status === 'complete') return null;
  const seg = segmented(c.resolutions.map((r) => [r, r]), c.resolution, async (r) => {
    try { const x = await api('PUT', `/api/productions/${v.production.id}/settings`, { resolution: r }); toast(x.note || `Video quality: ${r}`, 'ok'); reload(); } catch (e) { toast(e.message, 'err'); }
  });
  return h('div', { class: 'card' }, h('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '8px' } },
    h('div', {}, h('div', { class: 'small', style: { fontWeight: 600 } }, 'Video quality'),
      h('div', { class: 'tiny muted' }, ['producing', 'review'].includes(v.production.status) ? 'Applies to clips not made yet and to regenerations.' : 'Used for every clip. The cost below updates when you change it.')),
    seg));
}

function costSection(v) {
  const c = v.cost;
  return h('details', { class: 'card' }, h('summary', {}, h('h2', { style: { display: 'inline' } }, `Cost · about ${usd(c.total_usd)} still to spend`)),
    h('div', { class: 'grid g2 mobile-1', style: { marginTop: '8px' } },
      h('div', { class: 'small' }, `References: ${usd(c.references_usd)}`), h('div', { class: 'small' }, `Clips: ${usd(c.clips_usd)} (${c.resolution || 'default'})`),
      h('div', { class: 'small' }, `Regeneration allowance: ${usd(c.regeneration_allowance_usd)}`), h('div', { class: 'small' }, `Audio: ${c.audio}`),
      h('div', { class: 'small' }, `Spent or committed: ${usd(c.committed_usd)}`), h('div', { class: 'small' }, `Budget: ${c.budget_usd != null ? usd(c.budget_usd) : 'not approved yet'}${c.remaining_usd != null ? ` · ${usd(c.remaining_usd)} left` : ''}`)),
    h('p', { class: 'tiny muted' }, c.note),
    h('div', { class: 'list' }, c.items.map((i) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't tiny' }, i.label)), h('b', { class: 'tiny' }, i.usd == null ? 'unknown' : usd(i.usd))))));
}

function clipsSection(v, reload) {
  const shots = v.shots.filter((s) => !['removed'].includes(s.status) && (s.asset_id || s.job_id || ['failed', 'needs_attention', 'generating', 'retry', 'queued'].includes(s.status)));
  if (!shots.length) return null;
  const pid = v.production.id;
  const action = (s, body, label) => async (ev) => guard(ev.currentTarget, async () => { await api('POST', `/api/productions/${pid}/shots/${s.id}`, body()); toast(label, 'ok'); reload(); });
  return h('div', { class: 'card' }, h('h2', {}, 'Clips'), h('p', { class: 'small muted' }, 'File checks are automatic. Visual checks (face, hands, outfit, motion) are listed for you to confirm; the Studio does not claim to have seen them.'),
    h('div', { class: 'stack' }, shots.map((s) => {
      const take = (s.data.takes || []).find((t) => t.asset_id === s.asset_id);
      const instr = h('input', { placeholder: 'e.g. slower push-in, keep the action' });
      const reasons = reasonPicker();
      return h('div', { class: 'card', style: { background: 'var(--bg2)' } },
        h('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '6px' } }, h('b', { class: 'small' }, `${s.shot_key} · ${SIZE[s.data.shot_size] || s.data.shot_size} · ${s.seconds}s`), h('div', { class: 'row', style: { gap: '4px' } }, st(SHOT_STATE, s.status), s.stale ? chip('out of date', 'warn') : null)),
        h('div', { class: 'tiny muted' }, s.data.action),
        take?.url ? h('div', { class: 'media', style: { '--ar': '16/9', maxWidth: '420px', marginTop: '6px' } }, h('video', { src: take.url, controls: true, playsinline: true, preload: 'metadata' })) : null,
        (s.data.takes || []).length > 1 ? h('div', { class: 'chips', style: { marginTop: '6px' } }, s.data.takes.map((t, i) => h('button', { class: `chip ${t.asset_id === s.asset_id ? 'gold' : ''}`, onclick: action(s, () => ({ action: 'select_take', asset_id: t.asset_id }), 'Take selected') }, `Take ${i + 1}`))) : null,
        s.qc ? h('details', {}, h('summary', { class: 'tiny' }, `Checks: ${s.qc.passed.length} passed · ${s.qc.failed.length} failed · ${s.qc.uncertain.length} to confirm`),
          h('div', { class: 'tiny' }, [...s.qc.failed.map((x) => `✕ ${x.text}`), ...s.qc.passed.map((x) => `✓ ${x.text}`), ...s.qc.uncertain.map((x) => `? ${x.text}`)].map((t) => h('div', {}, t)))) : null,
        s.asset_id && s.status !== 'accepted' ? h('div', { class: 'row', style: { gap: '6px', marginTop: '6px', flexWrap: 'wrap' } },
          h('button', { class: 'btn sm primary', onclick: action(s, () => ({ action: 'accept' }), 'Accepted') }, '✓ Accept'),
          h('button', { class: 'btn sm', onclick: action(s, () => ({ action: 'reject', reasons: reasons.value() }), 'Rejected') }, '✕ Reject')) : null,
        s.asset_id && s.status !== 'accepted' ? reasons.el : null,
        ['review', 'rejected', 'failed', 'accepted'].includes(s.status) ? h('details', {}, h('summary', { class: 'tiny' }, 'Regenerate this clip (uses credits)'), h('div', { class: 'stack-sm', style: { marginTop: '6px' } }, instr,
          h('button', { class: 'btn sm', onclick: async (ev) => {
            const est = v.cost.items.find((i) => i.key === s.shot_key)?.usd;
            if (!(await ask(`Regenerate ${s.shot_key} (${s.seconds}s)? About ${usd(est)}, counted against your approved budget.`, { ok: 'Regenerate' }))) return;
            await action(s, () => ({ action: 'regenerate', instruction: instr.value || undefined, confirm: true }), 'Regenerating')(ev);
          } }, '↻ Regenerate'))) : null);
    })));
}

async function assemble(v, out, reload) {
  const { clips } = await api('GET', `/api/productions/${v.production.id}/assembly`);
  const note = h('div', { class: 'tiny muted' }, 'Loading clips…');
  out.replaceChildren(note);
  const mb = await loadMediabunny();
  const files = [];
  for (const [i, c] of clips.entries()) {
    note.textContent = `Loading clip ${i + 1} of ${clips.length}…`;
    const res = await fetch(c.url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`Clip ${c.shot} could not be loaded (HTTP ${res.status})`);
    files.push(await res.blob());
  }
  note.textContent = 'Joining into one MP4…';
  const r = await stitchMp4(mb, files, { onProgress: (p) => { note.textContent = `Joining into one MP4… ${Math.round(p * 100)}%`; } });
  const blob = new Blob([r.buffer], { type: 'video/mp4' });
  note.textContent = 'Saving the film…';
  const up = await uploadFile(new File([blob], `${(v.production.title || 'film').replace(/[^\w\- ]+/g, '').trim() || 'film'}.mp4`, { type: 'video/mp4' }));
  const ep = await api('POST', `/api/episodes/${v.production.episode_id}/exports`, { url: up.url, media_key: up.key, clips: clips.map((c) => c.asset_id), seconds: r.seconds, method: r.method, bytes: blob.size });
  await api('POST', `/api/productions/${v.production.id}/complete`, { asset_id: ep.exports[0].id });
  toast('Film saved and verified', 'ok');
  reload();
}

export async function productionView() {
  const root = h('div', { class: 'stack' });
  let timer = null;
  const reload = async () => {
    clearTimeout(timer);
    const { productions } = await api('GET', `/api/productions?project=${state.projectId}`);
    const want = sessionStorage.getItem('afd.production');
    const current = productions.find((p) => p.id === want) || productions[0];
    if (!current || want === 'new') { root.replaceChildren(productions.length ? h('button', { class: 'btn sm', onclick: () => { sessionStorage.removeItem('afd.production'); reload(); } }, '← Back to my films') : null, await newProduction(reload)); return; }
    const v = await api('GET', `/api/productions/${current.id}`);
    const pid = v.production.id;
    const out = h('div', {});
    const act = {
      plan: h('button', { class: 'btn sm primary', onclick: (ev) => guard(ev.currentTarget, async () => { await api('POST', `/api/productions/${pid}/plan`, {}); reload(); }) }, '✦ Plan with the Director'),
      refs: h('button', { class: 'btn sm primary', onclick: async () => {
        const items = v.cost.items.filter((i) => i.type === 'reference');
        const unknown = items.some((i) => i.usd == null);
        const total = items.reduce((n, i) => n + (i.usd || 0), 0);
        const budget = h('input', { type: 'number', min: 0, step: '0.5', value: Math.ceil((total * 2 + 0.5) * 2) / 2 });
        // iCreat publishes no price for some models; the owner's own price keeps the budget meaningful.
        const price = h('input', { type: 'number', min: 0, step: '0.001', placeholder: 'e.g. 0.05' });
        const ok = await ask(h('div', { class: 'stack-sm' },
          h('div', {}, `Create ${items.length} reference image(s) with ${v.production.image_model}. ${unknown ? 'iCreat does not publish a price for this image model.' : `Estimate ${usd(total)}.`} Faces are made first; outfits and full-body images are made after you approve the face.`),
          unknown ? field('Price of one image on your iCreat bill (USD)', price) : null,
          unknown ? h('div', { class: 'tiny muted' }, 'Saved as your price for this model (Settings → Limits & prices) so estimates and the budget below work. Without it nothing is made.') : null,
          field('Maximum for references (USD), including retakes', budget)), { ok: 'Create references' });
        if (!ok) return;
        try {
          if (unknown) {
            if (!(Number(price.value) > 0)) throw new Error('Enter the price of one image first. Nothing was made.');
            await api('PUT', `/api/pricing/${encodeURIComponent(v.production.image_model)}`, { price: Number(price.value), unit: 'image', note: 'Entered in Story to Film' });
          }
          const r = await api('POST', `/api/productions/${pid}/references`, { confirm: true, budget_usd: Number(budget.value) });
          const why = { 'price unknown': 'this image model has no price', 'reference budget reached': 'the budget is too low' };
          if (r.submitted.length) toast(`${r.submitted.length} reference image(s) are being made${r.waiting.length ? `; ${r.waiting.length} wait for the approved face` : ''}.`, 'ok');
          else if (r.held.length) toast(`Nothing was made: ${why[r.held[0].reason] || r.held[0].reason}. No credits were used for images.`, 'err');
          else toast('Nothing to make right now.', 'ok');
        } catch (e) { toast(e.message, 'err'); }
        reload();
      } }, '▧ Create references'),
      start: h('button', { class: 'btn sm primary', onclick: async () => {
        const c = v.cost;
        const budget = h('input', { type: 'number', min: 0, step: '0.5', value: Math.ceil((c.clips_usd + c.regeneration_allowance_usd) * 2) / 2 || '' });
        const retries = select([['0', 'No automatic retries'], ['1', '1 retry if the provider fails'], ['2', '2 retries']], '1');
        const clips = c.items.filter((i) => i.type === 'clip');
        const ok = await ask(h('div', { class: 'stack-sm' },
          h('div', {}, `${clips.length} clips with ${v.production.video_model}, ${v.summary.seconds}s total, ${v.refs.length} approved references sent to each clip as needed.`),
          h('div', {}, `Estimated clips: ${usd(c.clips_usd)} · retake allowance ${usd(c.regeneration_allowance_usd)} · already spent ${usd(c.committed_usd)}.`),
          c.unknown_items ? h('div', { style: { color: 'var(--warn)' } }, c.note) : null,
          field('Production budget (USD): the Studio stops and asks before going over it', budget), field('If a clip fails at the provider', retries)), { ok: 'Approve and start' });
        if (!ok) return;
        try { await api('POST', `/api/productions/${pid}/start`, { confirm: true, budget_usd: Number(budget.value), policy: { max_retries: Number(retries.value) } }); toast('Production started', 'ok'); } catch (e) { toast(e.message, 'err'); }
        reload();
      } }, '▶ Start production'),
      assemble: h('button', { class: 'btn sm primary', onclick: (ev) => guard(ev.currentTarget, () => assemble(v, out, reload)) }, '⧉ Assemble film'),
    };
    const exp = v.production.export_asset_id ? (await api('GET', `/api/episodes/${v.production.episode_id}`).catch(() => null))?.exports?.find((x) => x.id === v.production.export_asset_id) : null;
    root.replaceChildren(
      h('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '8px' } },
        h('div', { class: 'chips' }, productions.map((p) => h('button', { class: `chip ${p.id === pid ? 'gold' : ''}`, onclick: () => { sessionStorage.setItem('afd.production', p.id); reload(); } }, p.title.slice(0, 30)))),
        h('button', { class: 'btn sm', onclick: () => { sessionStorage.setItem('afd.production', 'new'); reload(); } }, '+ New film')),
      statusBanner(v, act),
      exp ? h('div', { class: 'card' }, h('h2', {}, 'Your film'), h('div', { class: 'media', style: { '--ar': '16/9', maxWidth: '560px' } }, h('video', { src: exp.url, controls: true, playsinline: true })),
        h('a', { class: 'btn sm primary', style: { marginTop: '8px' }, href: `${exp.url}?download=1`, download: '' }, '⬇ Download MP4')) : null,
      out,
      planSection(v, reload), refsSection(v, act, reload), qualitySection(v, reload), costSection(v), clipsSection(v, reload),
      h('details', { class: 'card' }, h('summary', {}, h('h2', { style: { display: 'inline' } }, 'What happened')), h('div', { class: 'list' }, v.events.map((e) => h('div', { class: 'lrow' }, h('div', { class: 'main' }, h('div', { class: 't tiny' }, e.message), h('div', { class: 's' }, `${e.kind} · ${ago(e.created_at)}`)))))));
    // While something is generating, advance the production and refresh (free status checks).
    if (['producing', 'references'].includes(v.production.status) && root.isConnected !== false) {
      timer = setTimeout(async () => { if (!root.isConnected) return; await api('POST', `/api/productions/${pid}/tick`, {}).catch(() => {}); reload(); }, 8000);
    }
  };
  await reload();
  return root;
}
