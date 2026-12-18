import { h, api, toast, guard, field, select, loadProject, setBundle, uploadFile, filePicker, sheet, mediaEl, ago } from '../core.js';
import { header, needProject, assetById } from './common.js';
import { pickMedia } from './studio.js';

const sameOrigin = (url) => { try { return new URL(url, location.href).origin === location.origin; } catch { return false; } };

// Renders the timeline in the browser: clips are drawn to a canvas in order and recorded with
// MediaRecorder together with clip audio and the music/voice track. Output is WebM, in real time.
export async function render(items, assets, aspect, onProgress) {
  const clips = items.filter((i) => i.track === 'video').map((i) => ({ ...i, asset: assets.find((a) => a.id === i.asset_id) })).filter((c) => c.asset);
  const audios = items.filter((i) => i.track !== 'video').map((i) => ({ ...i, asset: assets.find((a) => a.id === i.asset_id) })).filter((c) => c.asset);
  if (!clips.length) throw new Error('Add at least one video clip');
  const bad = [...clips, ...audios].find((c) => !sameOrigin(c.asset.url));
  if (bad) throw new Error('Some media is still stored at iCreat (not copied to your R2 storage), so the browser cannot render it. Check the R2 binding, then regenerate or re-upload.');
  if (!window.MediaRecorder) throw new Error('This browser cannot record video. Use Chrome on Android or desktop.');
  const [aw, ah] = (aspect || '9:16').split(':').map(Number);
  const W = aw >= ah ? 1280 : Math.round(1280 * aw / ah / 2) * 2, H = aw >= ah ? Math.round(1280 * ah / aw / 2) * 2 : 1280;
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = canvas.getContext('2d');
  const ac = new AudioContext();
  const dest = ac.createMediaStreamDestination();
  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const music = audios.map((a) => {
    const el = new Audio(); el.crossOrigin = 'anonymous'; el.src = a.asset.url; el.currentTime = a.trim_in || 0;
    const gain = ac.createGain(); gain.gain.value = a.data?.volume ?? 1;
    ac.createMediaElementSource(el).connect(gain).connect(dest);
    return el;
  });
  rec.start(500);
  for (const m of music) m.play().catch(() => {});
  const total = clips.reduce((s, c) => s + ((c.trim_out ?? 0) - (c.trim_in || 0)), 0);
  let elapsed = 0;
  for (const c of clips) {
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous'; v.playsInline = true; v.src = c.asset.url;
    await new Promise((ok, fail) => { v.onloadedmetadata = ok; v.onerror = () => fail(new Error('A clip could not be loaded')); });
    const start = c.trim_in || 0, end = Math.min(v.duration, c.trim_out ?? v.duration);
    v.currentTime = start;
    await new Promise((ok) => { v.onseeked = ok; });
    const gain = ac.createGain(); gain.gain.value = c.data?.volume ?? 1;
    ac.createMediaElementSource(v).connect(gain).connect(dest);
    await v.play();
    await new Promise((done) => {
      const draw = () => {
        const t = v.currentTime - start;
        const scale = Math.max(W / v.videoWidth, H / v.videoHeight);
        const w = v.videoWidth * scale, hgt = v.videoHeight * scale;
        g.globalAlpha = c.data?.transition === 'fade' ? Math.min(1, t / 0.5) : 1;
        g.fillStyle = '#000'; if (g.globalAlpha < 1) { g.save(); g.globalAlpha = 1; g.fillRect(0, 0, W, H); g.restore(); }
        g.drawImage(v, (W - w) / 2, (H - hgt) / 2, w, hgt);
        g.globalAlpha = 1;
        if (c.data?.caption) {
          g.font = `600 ${Math.round(W / 24)}px system-ui, sans-serif`; g.textAlign = 'center';
          g.lineWidth = Math.round(W / 160); g.strokeStyle = 'rgba(0,0,0,.85)'; g.fillStyle = '#fff';
          g.strokeText(c.data.caption, W / 2, H * 0.86); g.fillText(c.data.caption, W / 2, H * 0.86);
        }
        onProgress?.((elapsed + t) / (total || 1));
        if (v.currentTime >= end - 0.03 || v.ended) { v.pause(); done(); } else requestAnimationFrame(draw);
      };
      requestAnimationFrame(draw);
    });
    elapsed += end - start;
  }
  for (const m of music) m.pause();
  rec.stop();
  await new Promise((ok) => { rec.onstop = ok; });
  ac.close();
  return new Blob(chunks, { type: 'video/webm' });
}

export async function timelineView({ rerender }) {
  const b = await loadProject(true);
  if (!b) return h('div', {}, await header('Timeline', 'Arrange, trim and export'), needProject());
  const pid = b.project.id;
  let items = b.timeline.map((t) => ({ track: t.track, asset_id: t.asset_id, trim_in: t.trim_in, trim_out: t.trim_out, data: t.data }));
  let sel = null;
  const durations = {};
  const tracks = h('div', { class: 'stack' });
  const inspector = h('div');
  const player = h('video', { controls: true, playsinline: true, style: { width: '100%', borderRadius: '10px', background: '#000', maxHeight: '60vh' } });
  const persist = async () => { setBundle(await api('PUT', `/api/projects/${pid}/timeline`, { items })); toast('Timeline saved', 'ok'); };

  const draw = () => {
    const lane = (track, label) => h('div', {}, h('div', { class: 'tiny muted', style: { marginBottom: '4px' } }, label),
      h('div', { class: 'track' }, items.map((it, i) => ({ it, i })).filter(({ it }) => (track === 'video' ? it.track === 'video' : it.track !== 'video')).map(({ it, i }) => {
        const a = assetById(b, it.asset_id);
        const len = (it.trim_out ?? durations[it.asset_id] ?? 5) - (it.trim_in || 0);
        return h('div', { class: `clip ${track === 'video' ? '' : 'audio'} ${sel === i ? 'sel' : ''}`, style: { width: `${Math.max(64, len * 16)}px` }, onclick: () => { sel = i; draw(); } },
          h('b', {}, b.shots.find((s) => s.id === a?.shot_id)?.data.id || a?.kind || '?'), h('span', {}, `${len.toFixed(1)}s${it.data?.transition === 'fade' ? ' · fade' : ''}`));
      }), h('button', { class: 'btn sm ghost', onclick: async () => {
        const m = await pickMedia({ kinds: track === 'video' ? ['video', 'export'] : ['audio'], title: track === 'video' ? 'Add video clip' : 'Add audio' });
        if (!m) return;
        let assetId = m.assetId;
        if (!assetId) assetId = (await api('POST', `/api/projects/${pid}/assets`, { kind: track === 'video' ? 'video' : 'audio', url: m.url, media_key: m.media_key })).id;
        items.push({ track: track === 'video' ? 'video' : 'audio', asset_id: assetId, trim_in: 0, trim_out: null, data: { transition: 'cut', volume: 1 } });
        b.assets = (await loadProject(true)).assets; draw();
      } }, '+')));
    tracks.replaceChildren(lane('video', 'Video'), lane('audio', 'Music & voice-over'));
    const it = items[sel];
    if (!it) { inspector.replaceChildren(h('p', { class: 'muted small' }, 'Tap a clip to trim it, add a caption or a fade.')); return; }
    const a = assetById(b, it.asset_id);
    const tin = h('input', { type: 'number', step: '0.1', min: 0, value: it.trim_in || 0 });
    const tout = h('input', { type: 'number', step: '0.1', min: 0, value: it.trim_out ?? '' , placeholder: 'end' });
    const cap = h('input', { value: it.data?.caption || '', placeholder: 'Burned-in caption (optional)' });
    const tr = select([['cut', 'Cut'], ['fade', 'Fade in']], it.data?.transition || 'cut');
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: it.data?.volume ?? 1 });
    const apply = () => { it.trim_in = Number(tin.value) || 0; it.trim_out = tout.value === '' ? null : Number(tout.value); it.data = { caption: cap.value, transition: tr.value, volume: Number(vol.value) }; draw(); };
    const swap = (d) => { const j = sel + d; if (j < 0 || j >= items.length || items[j].track !== it.track) return; [items[sel], items[j]] = [items[j], items[sel]]; sel = j; draw(); };
    if (a) player.src = a.url;
    inspector.replaceChildren(h('div', { class: 'grid g2' }, field('Start (s)', tin), field('End (s)', tout, durations[it.asset_id] ? `Clip length ${durations[it.asset_id].toFixed(1)} s` : null)),
      it.track === 'video' ? h('div', { class: 'grid g2' }, field('Caption', cap), field('Transition', tr)) : null, field('Volume', vol),
      h('div', { class: 'row' }, h('button', { class: 'btn sm primary', onclick: apply }, 'Apply'), h('button', { class: 'btn sm', onclick: () => swap(-1) }, '←'), h('button', { class: 'btn sm', onclick: () => swap(1) }, '→'),
        h('button', { class: 'btn sm danger', onclick: () => { items.splice(sel, 1); sel = null; draw(); } }, 'Remove')));
  };
  for (const it of items) {
    const a = assetById(b, it.asset_id);
    if (!a) continue;
    const probe = document.createElement(a.kind === 'audio' ? 'audio' : 'video');
    probe.preload = 'metadata'; probe.src = a.url; probe.onloadedmetadata = () => { durations[a.id] = probe.duration; draw(); };
  }

  const fromStoryboard = h('button', { class: 'btn sm', onclick: () => {
    const vids = b.shots.filter((s) => s.video_asset).map((s) => ({ track: 'video', asset_id: s.video_asset, trim_in: 0, trim_out: null, data: { transition: 'cut', volume: 1, caption: '' } }));
    if (!vids.length) return toast('No shot has a video yet');
    items = [...vids, ...items.filter((i) => i.track !== 'video')]; sel = null; draw(); toast(`${vids.length} clips placed in shot order`);
  } }, 'Build from storyboard');

  const playAll = h('button', { class: 'btn sm', onclick: async () => {
    const clips = items.filter((i) => i.track === 'video');
    for (const c of clips) {
      const a = assetById(b, c.asset_id); if (!a) continue;
      player.src = a.url; player.currentTime = c.trim_in || 0;
      await player.play().catch(() => {});
      await new Promise((ok) => { const t = () => { if (player.ended || (c.trim_out != null && player.currentTime >= c.trim_out)) { player.pause(); player.removeEventListener('timeupdate', t); ok(); } }; player.addEventListener('timeupdate', t); player.onended = t; });
    }
  } }, '▶ Preview sequence');

  const bar = h('div', { class: 'progress' }, h('i', { style: { width: '0%' } }));
  const out = h('div');
  const exportBtn = h('button', { class: 'btn primary' }, 'Render & export');
  exportBtn.onclick = () => guard(exportBtn, async () => {
    await persist();
    toast('Rendering in real time. Keep this screen open.');
    const blob = await render(items, b.assets, b.project.aspect, (p) => { bar.firstChild.style.width = `${Math.round(p * 100)}%`; });
    const url = URL.createObjectURL(blob);
    out.replaceChildren(h('video', { src: url, controls: true, playsinline: true, style: { width: '100%', borderRadius: '10px', marginTop: '10px' } }),
      h('div', { class: 'row', style: { marginTop: '8px' } }, h('a', { class: 'btn sm', href: url, download: `${b.project.title.replace(/[^\w\- ]+/g, '').trim() || 'film'}.webm` }, '⬇ Download WebM'),
        blob.size < 50 * 1024 * 1024 ? h('button', { class: 'btn sm', onclick: (e) => guard(e.target, async () => {
          const up = await uploadFile(new File([blob], 'export.webm', { type: 'video/webm' }));
          await api('POST', `/api/projects/${pid}/assets`, { kind: 'export', url: up.url, media_key: up.key, meta: { bytes: blob.size } });
          toast('Saved to the project', 'ok');
        }) }, 'Save to project') : h('span', { class: 'tiny muted' }, 'Over 50 MB: download it instead')));
  });

  draw();
  return h('div', {}, await header('Timeline', 'Real clips from your project, in order, with trims, captions and audio'),
    h('div', { class: 'split' },
      h('div', { class: 'stack' }, h('div', { class: 'card' }, player, h('div', { class: 'row', style: { marginTop: '8px' } }, playAll)), h('div', { class: 'card' }, h('h2', {}, 'Clip'), inspector)),
      h('div', { class: 'stack' }, h('div', { class: 'card' }, h('div', { class: 'row between', style: { marginBottom: '8px' } }, h('h2', { style: { margin: 0 } }, 'Tracks'), h('div', { class: 'row' }, fromStoryboard, h('button', { class: 'btn sm', onclick: persist }, 'Save'))), tracks),
        h('div', { class: 'card' }, h('h2', {}, 'Export'), h('p', { class: 'small muted' }, 'Renders in this browser to a WebM file at 1280 px, in real time (a 60 s film takes about 60 s). Captions are burned in; clip audio and the music track are mixed.'), exportBtn, h('div', { style: { marginTop: '10px' } }, bar), out,
          h('div', { class: 'sep' }), h('h3', {}, 'Previous exports'), b.assets.filter((a) => a.kind === 'export').map((a) => h('div', { class: 'row between small' }, h('span', {}, ago(a.created_at)), h('a', { href: a.url, download: '' }, 'Download')))))));
}

export async function audioView({ rerender }) {
  const b = await loadProject(true);
  if (!b) return h('div', {}, await header('Audio Studio', 'Voice-over, music and sound'), needProject());
  const pid = b.project.id;
  const add = async (file) => {
    const up = await uploadFile(file);
    setBundle((await api('POST', `/api/projects/${pid}/assets`, { kind: 'audio', url: up.url, media_key: up.key, meta: { name: file.name } })).project);
    toast('Audio added. Place it on the Timeline.', 'ok'); rerender();
  };
  let recorder = null, chunks = [];
  const recBtn = h('button', { class: 'btn' }, '● Record voice-over');
  recBtn.onclick = async () => {
    if (recorder) { recorder.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recorder = new MediaRecorder(stream); chunks = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => { stream.getTracks().forEach((t) => t.stop()); recorder = null; recBtn.textContent = '● Record voice-over'; await guard(null, () => add(new File(chunks, 'voiceover.webm', { type: 'audio/webm' }))); };
      recorder.start(); recBtn.textContent = '■ Stop recording';
    } catch (e) { toast(`Microphone not available: ${e.message}`, 'err'); }
  };
  const audio = b.assets.filter((a) => a.kind === 'audio');
  return h('div', {}, await header('Audio Studio', 'Voice-over, music and sound for the timeline'),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('h2', {}, 'Add audio'), h('div', { class: 'row' }, filePicker('audio/*', (f) => guard(null, () => add(f)), '⬆ Upload music or voice'), recBtn),
        h('div', { class: 'sep' }), h('h3', {}, 'AI audio'),
        h('p', { class: 'small muted' }, 'iCreat\'s documentation (synced 2026-12-16) lists no text-to-speech or music model with a public API schema, so there is no AI voice generator here yet. Video models with native audio (Seedance 2.5, Seedance 2.0) can generate dialogue and ambience inside each clip: turn on "Generate native audio" in Video Studio.')),
      h('div', { class: 'card' }, h('h2', {}, `Project audio (${audio.length})`), audio.length ? h('div', { class: 'list' }, audio.map((a) => h('div', {}, h('div', { class: 'small' }, a.meta?.name || 'Audio', ' ', h('span', { class: 'tiny faint' }, ago(a.created_at))), h('audio', { src: a.url, controls: true, style: { width: '100%' } }))))
        : h('p', { class: 'muted small' }, 'No audio yet.'), h('a', { class: 'btn sm', href: '#/project/timeline', style: { marginTop: '8px' } }, 'Open Timeline'))));
}
