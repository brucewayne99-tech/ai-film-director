// Joins episode clips into one MP4 file in the browser, with mediabunny (MPL-2.0, vendored in /vendor).
//
// 1. Remux (preferred): when every clip has the same video codec, size and codec setup, the encoded packets are
//    copied into one MP4 with shifted timestamps. No re-encoding, no quality loss, fast even on phones.
// 2. Re-encode: when clips differ (size, codec, missing audio), every frame is decoded, fitted to the first clip's
//    size and encoded again with the browser's WebCodecs encoder (H.264 + AAC). Slower, small quality loss.
// The caller falls back to the old real-time WebM recorder only if both fail.
//
// Works with Blob or ArrayBuffer/Uint8Array sources, so the remux path is also unit-tested in Node.

export class StitchError extends Error { constructor(code, message) { super(message); this.code = code; } }

const same = (a, b) => {
  if (a === b) return true;
  if (!a || !b) return false;
  const x = new Uint8Array(a.buffer ? a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength) : a);
  const y = new Uint8Array(b.buffer ? b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) : b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

async function open(mb, sources) {
  const out = [];
  for (const [i, s] of sources.entries()) {
    const input = new mb.Input({ source: typeof Blob !== 'undefined' && s instanceof Blob ? new mb.BlobSource(s) : new mb.BufferSource(s), formats: mb.ALL_FORMATS });
    const v = await input.getPrimaryVideoTrack();
    if (!v) throw new StitchError('no_video', `Clip ${i + 1} has no video track`);
    const a = await input.getPrimaryAudioTrack();
    out.push({ input, v, a, vcfg: await v.getDecoderConfig(), acfg: a ? await a.getDecoderConfig() : null, duration: await input.computeDuration() });
  }
  return out;
}

// Why the clips cannot be copied without re-encoding, or null when they can.
export function remuxBlocker(clips) {
  const f = clips[0];
  for (const [i, c] of clips.entries()) {
    if (c.v.codedWidth !== f.v.codedWidth || c.v.codedHeight !== f.v.codedHeight) return `clip ${i + 1} has a different size (${c.v.codedWidth}×${c.v.codedHeight} vs ${f.v.codedWidth}×${f.v.codedHeight})`;
    if (c.v.codec !== f.v.codec || c.vcfg?.codec !== f.vcfg?.codec) return `clip ${i + 1} uses a different video codec (${c.vcfg?.codec} vs ${f.vcfg?.codec})`;
    if (!same(c.vcfg?.description, f.vcfg?.description)) return `clip ${i + 1} was encoded with different settings`;
    if (Boolean(c.a) !== Boolean(f.a)) return `clip ${i + 1} ${c.a ? 'has' : 'has no'} sound while clip 1 ${f.a ? 'has' : 'has no'} sound`;
    if (c.a && (c.a.codec !== f.a.codec || c.a.sampleRate !== f.a.sampleRate || c.a.numberOfChannels !== f.a.numberOfChannels || !same(c.acfg?.description, f.acfg?.description))) return `clip ${i + 1} has a different audio format`;
  }
  return null;
}

async function remux(mb, clips, onProgress) {
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const vs = new mb.EncodedVideoPacketSource(clips[0].v.codec);
  output.addVideoTrack(vs, clips[0].v.rotation ? { rotation: clips[0].v.rotation } : {});
  const as = clips[0].a ? new mb.EncodedAudioPacketSource(clips[0].a.codec) : null;
  if (as) output.addAudioTrack(as);
  await output.start();
  let offset = 0, firstV = true, firstA = true, done = 0;
  const total = clips.reduce((s, c) => s + c.duration, 0) || 1;
  for (const c of clips) {
    // Each clip starts exactly where the previous one ended (by the longer of its tracks).
    // Both tracks shift by the same amount, so lip sync inside the clip is kept and no timestamp turns negative.
    let vEnd = 0, aEnd = 0, start = Infinity;
    for await (const p of new mb.EncodedPacketSink(c.v).packets()) start = Math.min(start, p.timestamp);
    if (as && c.a) { const p = await new mb.EncodedPacketSink(c.a).getFirstPacket(); if (p) start = Math.min(start, p.timestamp); }
    if (!Number.isFinite(start)) start = 0;
    for await (const p of new mb.EncodedPacketSink(c.v).packets()) {
      const t = offset + p.timestamp - start;
      await vs.add(p.clone({ timestamp: t }), firstV ? { decoderConfig: c.vcfg } : undefined);
      firstV = false;
      vEnd = Math.max(vEnd, t + p.duration);
      done = Math.max(done, Math.min(0.99, t / total));
      onProgress?.(done);
    }
    if (as && c.a) {
      for await (const p of new mb.EncodedPacketSink(c.a).packets()) {
        const t = offset + p.timestamp - start;
        await as.add(p.clone({ timestamp: t }), firstA ? { decoderConfig: c.acfg } : undefined);
        firstA = false;
        aEnd = Math.max(aEnd, t + p.duration);
      }
    }
    offset = Math.max(vEnd, aEnd, offset + c.duration);
  }
  await output.finalize();
  onProgress?.(1);
  return { buffer: target.buffer, seconds: offset, method: 'remux' };
}

// Decodes and re-encodes. Needs WebCodecs (Chrome, Edge, Android Chrome; Safari 17+).
async function reencode(mb, clips, onProgress) {
  if (typeof VideoEncoder === 'undefined') throw new StitchError('no_webcodecs', 'This browser cannot re-encode video (no WebCodecs)');
  const W = clips[0].v.displayWidth - (clips[0].v.displayWidth % 2), H = clips[0].v.displayHeight - (clips[0].v.displayHeight % 2);
  const withAudio = clips.some((c) => c.a);
  const target = new mb.BufferTarget();
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  // H.264 + AAC plays everywhere; browsers without those encoders (for example Linux Chromium) get VP9/AV1 and Opus in MP4.
  const vcodec = await mb.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1', 'hevc'], { width: W, height: H, bitrate: mb.QUALITY_HIGH });
  if (!vcodec) throw new StitchError('no_encoder', 'This browser has no video encoder for MP4');
  const vs = new mb.VideoSampleSource({ codec: vcodec, bitrate: mb.QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(vs);
  const channels = Math.min(2, clips.find((c) => c.a)?.a.numberOfChannels || 2);
  let rate = clips.find((c) => c.a)?.a.sampleRate || 48000;
  let acodec = null;
  if (withAudio) {
    acodec = await mb.getFirstEncodableAudioCodec(['aac'], { numberOfChannels: channels, sampleRate: rate, bitrate: mb.QUALITY_HIGH });
    if (!acodec) { rate = 48000; acodec = await mb.getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: channels, sampleRate: rate, bitrate: mb.QUALITY_HIGH }); }
    if (!acodec) throw new StitchError('no_encoder', 'This browser has no audio encoder for MP4');
  }
  const as = withAudio ? new mb.AudioBufferSource({ codec: acodec, bitrate: mb.QUALITY_HIGH }) : null;
  if (as) output.addAudioTrack(as);
  await output.start();
  const total = clips.reduce((s, c) => s + c.duration, 0) || 1;
  let offset = 0;
  for (const c of clips) {
    let end = 0;
    for await (const { canvas, timestamp, duration } of new mb.CanvasSink(c.v, { width: W, height: H, fit: 'contain', poolSize: 2 }).canvases()) {
      const sample = new mb.VideoSample(canvas, { timestamp: offset + timestamp, duration });
      await vs.add(sample);
      sample.close();
      end = Math.max(end, timestamp + duration);
      onProgress?.(Math.min(0.99, (offset + timestamp) / total));
    }
    const length = Math.max(end, c.duration);
    if (as) {
      // Audio buffers play back to back, so each clip contributes exactly `length` seconds (silence when it has none).
      const ctx = new OfflineAudioContext(channels, Math.max(1, Math.round(length * rate)), rate);
      if (c.a) {
        for await (const { buffer, timestamp } of new mb.AudioBufferSink(c.a).buffers()) {
          const src = ctx.createBufferSource();
          src.buffer = buffer; src.connect(ctx.destination); src.start(Math.max(0, timestamp));
        }
      }
      await as.add(await ctx.startRendering());
    }
    offset += length;
  }
  await output.finalize();
  onProgress?.(1);
  return { buffer: target.buffer, seconds: offset, method: 'reencode', codecs: [vcodec, acodec].filter(Boolean) };
}

// sources: Blob | ArrayBuffer | Uint8Array per clip, in order. Returns { buffer, seconds, method, note }.
export async function stitchMp4(mb, sources, { onProgress, allowReencode = true } = {}) {
  if (!sources.length) throw new StitchError('empty', 'No clips to stitch');
  const clips = await open(mb, sources);
  try {
    const blocker = remuxBlocker(clips);
    if (!blocker) return { ...(await remux(mb, clips, onProgress)), note: 'Joined without re-encoding (original quality).' };
    if (!allowReencode) throw new StitchError('needs_reencode', blocker);
    const r = await reencode(mb, clips, onProgress);
    return { ...r, note: `Re-encoded (${r.codecs.join(' + ')}) because ${blocker}.` };
  } finally {
    for (const c of clips) c.input.dispose?.();
  }
}

let loaded;
export const loadMediabunny = () => (loaded ??= import('/vendor/mediabunny.min.mjs'));
