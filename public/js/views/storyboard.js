import { h, api, toast, guard, field, loadProject, setBundle, chip, mediaEl, sheet, uploadFile, confirmBox } from '../core.js';
import { header, needProject, assetById, shotTitle } from './common.js';
import { genPanel, resultTile } from './studio.js';

const EDITABLE = ['purpose', 'seconds', 'subject', 'action', 'location', 'framing', 'angle', 'lens', 'movement', 'composition', 'lighting', 'wardrobe', 'props', 'sound', 'dialogue', 'imagePrompt', 'videoPrompt', 'continuity'];

// Grabs the final frame of a video in the browser and stores it as a "frame" asset,
// so the next shot can start where this one ends.
async function captureLastFrame(projectId, shot, asset) {
  const video = document.createElement('video');
  video.crossOrigin = 'anonymous'; video.muted = true; video.playsInline = true; video.src = asset.url;
  await new Promise((ok, fail) => { video.onloadedmetadata = ok; video.onerror = () => fail(new Error('Could not load the video')); });
  video.currentTime = Math.max(0, video.duration - 0.05);
  await new Promise((ok) => { video.onseeked = ok; });
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth; canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) throw new Error('This video cannot be read by the browser (stored outside the studio?)');
  const up = await uploadFile(new File([blob], 'frame.png', { type: 'image/png' }));
  return api('POST', `/api/projects/${projectId}/assets`, { kind: 'frame', url: up.url, media_key: up.key, shot_id: shot.id, meta: { fromAsset: asset.id } });
}

async function shotSheet(shot, rerender) {
  let b = await loadProject();
  const pid = b.project.id;
  const d = shot.data;
  const inputs = Object.fromEntries(EDITABLE.map((k) => [k, k.endsWith('Prompt') || ['action', 'dialogue', 'continuity'].includes(k) ? h('textarea', { style: { minHeight: k.endsWith('Prompt') ? '110px' : '60px' } }, d[k] ?? '') : h('input', { value: d[k] ?? '', type: k === 'seconds' ? 'number' : 'text' })]));
  const save = h('button', { class: 'btn primary' }, 'Save shot');
  save.onclick = () => guard(save, async () => {
    const data = Object.fromEntries(EDITABLE.map((k) => [k, k === 'seconds' ? Number(inputs[k].value) || null : inputs[k].value]));
    setBundle(await api('PATCH', `/api/projects/${pid}/shots/${shot.id}`, { data })); toast('Saved', 'ok');
  });
  const kf = assetById(b, shot.keyframe_asset), vid = assetById(b, shot.video_asset);
  const prev = b.shots[b.shots.findIndex((s) => s.id === shot.id) - 1];
  const prevFrame = prev && b.assets.find((a) => a.shot_id === prev.id && a.kind === 'frame');
  const charRefs = (d.characters || []).flatMap((name) => b.characters.filter((c) => c.name.toLowerCase() === String(name).toLowerCase()))
    .flatMap((c) => c.refs.slice().sort((x, y) => y.approved - x.approved).map((r) => ({ url: r.url, role: r.role })));
  const body = h('div', { class: 'stack' });
  const tabs = [['details', 'Details'], ['keyframe', 'Keyframe'], ['video', 'Video'], ['media', 'All media']];
  const tabBar = h('div', { class: 'tabs' });
  const show = async (t) => {
    tabBar.replaceChildren(...tabs.map(([id, l]) => h('button', { class: `btn sm ${id === t ? 'on' : ''}`, onclick: () => show(id) }, l)));
    b = await loadProject();
    if (t === 'details') {
      body.replaceChildren(h('div', { class: 'grid g2' }, mediaEl(kf, b.project.aspect), mediaEl(vid, b.project.aspect)),
        h('div', { class: 'grid g2' }, EDITABLE.map((k) => field(k, inputs[k]))), save,
        h('div', { class: 'row' },
          h('button', { class: 'btn sm', onclick: async () => { setBundle(await api('PATCH', `/api/projects/${pid}/shots/${shot.id}`, { status: 'approved' })); toast('Shot approved', 'ok'); } }, '✓ Approve shot'),
          h('button', { class: 'btn sm', onclick: async () => { setBundle(await api('PATCH', `/api/projects/${pid}/shots/${shot.id}`, { status: 'needs_revision' })); toast('Marked for revision'); } }, 'Needs revision'),
          h('button', { class: 'btn sm danger', onclick: async () => { if (!(await confirmBox('Delete this shot?'))) return; setBundle(await api('DELETE', `/api/projects/${pid}/shots/${shot.id}`)); close(); rerender(); } }, 'Delete')));
    } else if (t === 'keyframe') {
      body.replaceChildren(await genPanel({ kind: 'image', shot, prompt: inputs.imagePrompt.value, modelId: d.keyframeModel, initialRefs: charRefs, onChange: () => {} }));
    } else if (t === 'video') {
      const first = kf?.url || prevFrame?.url || null;
      body.replaceChildren(
        h('div', { class: 'tiny muted' }, kf ? 'The keyframe is attached as first frame or reference.' : prevFrame ? "The previous shot's last frame is attached to continue the motion." : 'Tip: generate a keyframe first for better identity and composition.'),
        await genPanel({ kind: 'video', shot, prompt: inputs.videoPrompt.value, modelId: d.videoModel, firstFrameUrl: first, initialRefs: first ? [{ url: first, role: 'keyframe' }, ...charRefs] : charRefs, onChange: () => {} }));
    } else {
      const mine = b.assets.filter((a) => a.shot_id === shot.id);
      body.replaceChildren(mine.length ? h('div', { class: 'grid thumbs' }, mine.map((a) => h('div', {}, resultTile(a, { bundle: b, shot, aspect: b.project.aspect, onChange: () => show('media') }),
        a.kind === 'video' ? h('button', { class: 'btn sm block', style: { marginTop: '4px' }, onclick: (e) => guard(e.target, async () => { await captureLastFrame(pid, shot, a); toast('Last frame saved for the next shot', 'ok'); show('media'); }) }, 'Save last frame') : null)))
        : h('p', { class: 'muted small' }, 'No media for this shot yet.'));
    }
  };
  const close = sheet(shotTitle(shot, b.shots.indexOf(shot)), h('div', {}, tabBar, body), { onClose: rerender });
  show('details');
}

export async function storyboardView({ rerender }) {
  const b = await loadProject(true);
  if (!b) return h('div', {}, await header('Storyboard', 'Scenes and shots'), needProject());
  const { project, shots } = b;
  const move = async (i, dir) => {
    const ids = shots.map((s) => s.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setBundle(await api('POST', `/api/projects/${project.id}/shots/reorder`, { ids })); rerender();
  };
  const askDirector = (msg) => async (e) => guard(e.target, async () => {
    const r = await api('POST', `/api/projects/${project.id}/director`, { message: msg });
    setBundle(r.project); toast('The Director replied with proposals', 'ok'); location.hash = '#/project/plan';
  });
  const cards = shots.map((s, i) => {
    const kf = assetById(b, s.keyframe_asset), vid = assetById(b, s.video_asset);
    return h('div', { class: 'card', style: { padding: '10px' } },
      h('div', { onclick: () => shotSheet(s, rerender), style: { cursor: 'pointer' } }, mediaEl(vid || kf, project.aspect)),
      h('div', { class: 'row between', style: { marginTop: '8px' } }, h('b', { class: 'small' }, shotTitle(s, i)), chip(s.status.replace('_', ' '), s.status === 'approved' ? 'ok' : s.status === 'needs_revision' ? 'err' : '')),
      h('div', { class: 'tiny muted', style: { minHeight: '34px' } }, [s.data.framing, s.data.action].filter(Boolean).join(' · ').slice(0, 120)),
      h('div', { class: 'row', style: { marginTop: '6px' } }, h('button', { class: 'btn sm', onclick: () => shotSheet(s, rerender) }, 'Open'),
        h('button', { class: 'btn sm ghost', onclick: () => move(i, -1), 'aria-label': 'Move earlier' }, '↑'), h('button', { class: 'btn sm ghost', onclick: () => move(i, 1), 'aria-label': 'Move later' }, '↓')));
  });
  const missingKf = shots.filter((s) => !s.keyframe_asset).length;
  const readyToAnimate = shots.filter((s) => s.keyframe_asset && !s.video_asset).length;
  return h('div', {}, await header('Storyboard', `${shots.length} shots · ${shots.reduce((t, s) => t + (Number(s.data.seconds) || 0), 0)} s planned`),
    h('div', { class: 'row', style: { marginBottom: '12px' } },
      h('button', { class: 'btn sm', onclick: async () => { setBundle(await api('POST', `/api/projects/${project.id}/shots`, { data: {} })); rerender(); } }, '+ Add shot'),
      missingKf ? h('button', { class: 'btn sm', onclick: askDirector(`Propose keyframe generate actions for the ${missingKf} shots that have no keyframe. Use the best integrated image model for identity consistency, attach character references, and write each prompt for that model.`) }, `✦ Plan ${missingKf} keyframes`) : null,
      readyToAnimate ? h('button', { class: 'btn sm', onclick: askDirector(`Propose video generate actions for the ${readyToAnimate} shots that have a keyframe but no video. Use the keyframe, keep continuity with the previous shot, and choose durations within each model's limits.`) }, `✦ Plan ${readyToAnimate} animations`) : null),
    shots.length ? h('div', { class: 'board' }, cards) : h('div', { class: 'empty' }, h('b', {}, 'No shots yet'), 'Ask the AI Director to plan the shot list, or add shots by hand.', h('div', { style: { marginTop: '12px' } }, h('a', { class: 'btn primary', href: '#/project/plan' }, 'Open the Director'))));
}
