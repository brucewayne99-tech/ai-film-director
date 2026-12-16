import { h, state, api, toast, guard, field, select, selectCustom, loadProject, loadCatalog, loadOverrides, estimate, dl, chip, uid, watchJob, uploadFile, sheet, ago, fmtCost, PENDING, confirmBox } from '../core.js';
import { header, needProject, diagnoseButton } from './common.js';
import { pickMedia, viewFull } from './studio.js';
import { render } from './timeline.js';

const videoModels = (cat) => cat.models.filter((m) => m.status !== 'listed' && m.tasks.some((t) => t.includes('video')));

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
  if (c.firstFrame || c.maxRefs) {
    const frame = h('div', { class: 'row', style: { marginBottom: '8px' } });
    const drawFrame = () => frame.replaceChildren(h('span', { class: 'small' }, c.firstFrame ? 'First frame' : 'Reference image'),
      settings.firstFrame || settings.references?.[0]?.url ? h('img', { src: settings.firstFrame || settings.references[0].url, style: { width: '48px', height: '48px', objectFit: 'cover', borderRadius: '8px' } }) : h('span', { class: 'tiny faint' }, 'none'),
      h('button', { class: 'btn sm', onclick: async () => {
        const m = await pickMedia({ title: 'Choose image' }); if (!m) return;
        if (c.firstFrame) settings.firstFrame = m.url; else settings.references = [{ url: m.url, role: 'keyframe' }];
        onChange(); drawFrame();
      } }, 'Choose'),
      settings.firstFrame || settings.references?.length ? h('button', { class: 'btn sm ghost', onclick: () => { delete settings.firstFrame; delete settings.references; onChange(); drawFrame(); } }, '✕') : null);
    drawFrame(); extras.append(frame);
  }
  return h('div', {}, box, extras);
}

function clipCard(clip, i, ctx) {
  const { cat, episode, reload, aspect } = ctx;
  const current = clip.takes.find((t) => t.id === clip.current_asset);
  const lastJob = clip.jobs[0];
  const settings = { ...clip.settings };
  const prompt = h('textarea', { style: { minHeight: '80px' }, placeholder: 'Clip prompt. Sent exactly as written.' }, clip.prompt || '');
  const modelSel = select([['', 'Choose a video model'], ...videoModels(cat).map((m) => [m.id, `${m.name}${m.status === 'beta' ? ' (beta)' : ''}`])], clip.model_id || '');
  const est = h('div', { class: 'tiny muted' });
  const settingsBox = h('div');
  const model = () => cat.models.find((m) => m.id === modelSel.value);
  const refresh = () => { const m = model(); est.textContent = m ? estimate(m, settings).text : ''; };
  const drawSettings = () => { settingsBox.replaceChildren(settingsEditor(model(), settings, refresh)); refresh(); };
  modelSel.onchange = drawSettings;
  drawSettings();
  const save = () => api('PATCH', `/api/clips/${clip.id}`, { prompt: prompt.value, model_id: modelSel.value, settings });
  const busy = lastJob && PENDING.includes(lastJob.status);
  const gen = h('button', { class: 'btn sm primary', disabled: busy }, busy ? 'Generating…' : current ? '↻ Regenerate (same settings)' : 'Generate clip');
  gen.onclick = () => guard(gen, async () => {
    if (gen.dataset.sent) return;
    const m = model();
    if (!m) throw new Error('Choose a video model');
    if (!(await confirmBox(`Generate clip ${i + 1} with ${m.name}?\n${estimate(m, settings).text}`, { title: 'Paid generation', ok: 'Generate' }))) return;
    await save();
    gen.dataset.sent = '1';
    const r = await api('POST', `/api/clips/${clip.id}/generate`, { idemKey: uid() });
    toast('Clip submitted. It appears here when it is saved in your Studio.');
    watchJob(r.job, reload);
    reload();
  });
  const takes = clip.takes.length > 1 ? h('details', {}, h('summary', {}, `${clip.takes.length} takes (originals are kept)`),
    h('div', { class: 'grid thumbs', style: { marginTop: '8px' } }, clip.takes.map((t) => h('div', {},
      h('video', { src: t.url, muted: true, playsinline: true, preload: 'metadata', style: { width: '100%', borderRadius: '8px', outline: t.id === clip.current_asset ? '2px solid var(--gold)' : '' } }),
      h('div', { class: 'tiny faint' }, `${ago(t.created_at)} · ${fmtCost(t.meta?.costUSD)}`),
      t.id !== clip.current_asset ? h('button', { class: 'btn sm block', onclick: async () => { await api('PATCH', `/api/clips/${clip.id}`, { current_asset: t.id }); reload(); } }, 'Use this take') : h('span', { class: 'chip gold' }, 'in use'))))) : null;
  const jobLine = lastJob && lastJob.status !== 'completed' ? h('div', { class: 'row', style: { margin: '6px 0' } }, chip(lastJob.status.replace('_', ' ')),
    PENDING.includes(lastJob.status) ? h('span', { class: 'spin' }) : null,
    lastJob.error ? h('span', { class: 'tiny', style: { color: 'var(--warn)' } }, lastJob.error.slice(0, 160)) : null,
    lastJob.status === 'store_failed' ? h('button', { class: 'btn sm', onclick: (e) => guard(e.target, async () => { await api('POST', `/api/jobs/${lastJob.id}/store`, {}); reload(); }) }, 'Retry download') : null,
    lastJob.status === 'store_failed' ? diagnoseButton(lastJob.id) : null) : null;
  if (lastJob && PENDING.includes(lastJob.status)) watchJob(lastJob, reload);
  return h('div', { class: 'card', style: { padding: '10px' } },
    h('div', { class: 'row between' }, h('b', {}, `Clip ${i + 1}`), h('div', { class: 'row' },
      clip.approved ? chip('✓ approved', 'ok') : null,
      h('button', { class: 'btn sm ghost', 'aria-label': 'Move up', onclick: async () => { await api('POST', `/api/clips/${clip.id}/move`, { dir: -1 }); reload(); } }, '↑'),
      h('button', { class: 'btn sm ghost', 'aria-label': 'Move down', onclick: async () => { await api('POST', `/api/clips/${clip.id}/move`, { dir: 1 }); reload(); } }, '↓'))),
    current ? h('video', { src: current.url, controls: true, playsinline: true, preload: 'metadata', style: { width: '100%', borderRadius: '10px', background: '#000', aspectRatio: aspect.replace(':', '/'), marginTop: '8px' } })
      : h('div', { class: 'placeholder', style: { '--ar': aspect.replace(':', '/'), marginTop: '8px' } }, 'No take yet'),
    current ? h('div', { class: 'row', style: { marginTop: '6px' } },
      h('button', { class: `btn sm ${clip.approved ? '' : 'primary'}`, onclick: async () => { await api('PATCH', `/api/clips/${clip.id}`, { approved: !clip.approved }); reload(); } }, clip.approved ? 'Unapprove' : '✓ Approve'),
      h('a', { class: 'btn sm', href: dl(current.url), download: '' }, '⬇'), h('button', { class: 'btn sm', onclick: () => viewFull(current) }, '⤢')) : null,
    jobLine,
    h('details', { open: !current }, h('summary', {}, 'Prompt, model and settings'), h('div', { style: { marginTop: '8px' } },
      field('Prompt', prompt), field('Video model', modelSel), settingsBox, est,
      h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn sm', onclick: (e) => guard(e.target, async () => { await save(); toast('Clip saved', 'ok'); }) }, 'Save'), gen,
        h('button', { class: 'btn sm ghost danger', onclick: async () => { if (!(await confirmBox('Remove this clip slot? Its takes stay in the Asset Library.'))) return; await api('DELETE', `/api/clips/${clip.id}`); reload(); } }, 'Remove')))),
    takes);
}

async function episodeDetail(eid, rerender) {
  const cat = await loadCatalog();
  await loadOverrides().catch(() => ({}));
  const b = await loadProject();
  const body = h('div', { class: 'stack' });
  const reload = async () => {
    const data = await api('GET', `/api/episodes/${eid}`);
    const { episode, clips, exports, cost } = data;
    const aspect = b.project.aspect;
    const approved = clips.filter((c) => c.approved && c.current_asset);
    const withTake = clips.filter((c) => c.current_asset);
    const bar = h('div', { class: 'progress' }, h('i', { style: { width: '0%' } }));
    const out = h('div');
    const stitch = h('button', { class: 'btn primary' }, `Stitch ${approved.length || withTake.length} clips into the episode`);
    stitch.onclick = () => guard(stitch, async () => {
      const use = approved.length ? approved : withTake;
      if (!use.length) throw new Error('Generate at least one clip first');
      if (approved.length && approved.length < withTake.length && !(await confirmBox(`Only ${approved.length} of ${withTake.length} clips are approved. Stitch only the approved ones?`))) return;
      const takes = use.map((c) => c.takes.find((t) => t.id === c.current_asset));
      toast('Stitching in real time. Keep this screen open.');
      const blob = await render(takes.map((t) => ({ track: 'video', asset_id: t.id, trim_in: 0, trim_out: null, data: { transition: 'cut', volume: 1 } })), takes, aspect, (p) => { bar.firstChild.style.width = `${Math.round(p * 100)}%`; });
      const url = URL.createObjectURL(blob);
      out.replaceChildren(h('video', { src: url, controls: true, playsinline: true, style: { width: '100%', borderRadius: '10px', marginTop: '8px' } }), h('a', { class: 'btn sm', href: url, download: `${episode.title.replace(/[^\w\- ]+/g, '') || 'episode'}.webm` }, '⬇ Download'));
      if (blob.size < 50 * 1024 * 1024) {
        const up = await uploadFile(new File([blob], 'episode.webm', { type: 'video/webm' }));
        await api('POST', `/api/projects/${b.project.id}/assets`, { kind: 'episode', url: up.url, media_key: up.key, meta: { episodeId: eid, clips: use.map((c) => c.current_asset), bytes: blob.size } });
        toast('Episode saved in your Studio', 'ok'); reload();
      } else toast('Over 50 MB: download it now; it was not saved to storage.', 'err');
    });
    body.replaceChildren(
      h('div', { class: 'row between' }, h('div', {}, h('h2', { style: { margin: 0 } }, episode.title), h('div', { class: 'tiny muted' }, `${clips.length} clips · ${withTake.length} generated · ${approved.length} approved · spent ${fmtCost(cost)}`)),
        h('button', { class: 'btn sm', onclick: async () => { await api('POST', `/api/episodes/${eid}/clips`, {}); reload(); } }, '+ Clip')),
      h('div', { class: 'board' }, clips.map((c, i) => clipCard(c, i, { cat, episode, reload, aspect }))),
      h('div', { class: 'card' }, h('h2', {}, 'Final episode'), h('p', { class: 'small muted' }, 'Joins the current take of each approved clip (or all clips if none are approved) in order, in this browser, as a WebM video with sound. Original clips are kept.'),
        stitch, h('div', { style: { marginTop: '10px' } }, bar), out,
        exports.length ? h('div', { class: 'stack', style: { marginTop: '12px' } }, h('h3', {}, 'Saved versions'), exports.map((x) => h('div', {}, h('video', { src: x.url, controls: true, playsinline: true, preload: 'metadata', style: { width: '100%', borderRadius: '10px' } }),
          h('div', { class: 'row between' }, h('span', { class: 'tiny muted' }, ago(x.created_at)), h('a', { class: 'btn sm', href: dl(x.url), download: '' }, '⬇ Download'))))) : null));
  };
  await reload();
  return body;
}

export async function episodesView({ rerender }) {
  const b = await loadProject(true);
  if (!b) return h('div', {}, await header('Episodes', 'Clips, takes and final episodes'), needProject());
  const eid = (location.hash.match(/episodes\/([^/?]+)/) || [])[1];
  if (eid) return h('div', {}, await header('Episode Studio', b.project.title, [h('a', { class: 'btn sm', href: '#/project/episodes' }, '← All episodes')]), await episodeDetail(eid, rerender));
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
