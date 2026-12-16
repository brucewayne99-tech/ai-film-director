import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import * as mb from '../public/vendor/mediabunny.min.mjs';
import { stitchMp4, StitchError } from '../public/js/stitch.js';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

async function probe(buffer) {
  const input = new mb.Input({ source: new mb.BufferSource(buffer), formats: mb.ALL_FORMATS });
  const v = await input.getPrimaryVideoTrack();
  const a = await input.getPrimaryAudioTrack();
  const out = { duration: await input.computeDuration(), video: v?.codec, audio: a?.codec, width: v?.codedWidth, height: v?.codedHeight, packets: 0 };
  for await (const p of new mb.EncodedPacketSink(v).packets()) { out.packets++; out.lastVideoTs = p.timestamp; }
  return out;
}

test('stitch: clips with the same encoding are joined without re-encoding, in order, with sound', async () => {
  const a = await probe(fx('a.mp4')), b = await probe(fx('b.mp4'));
  const progress = [];
  const r = await stitchMp4(mb, [fx('a.mp4'), fx('b.mp4'), fx('a.mp4')], { onProgress: (p) => progress.push(p) });
  assert.equal(r.method, 'remux');
  const out = await probe(r.buffer);
  assert.equal(out.video, 'avc');
  assert.equal(out.audio, 'aac');
  assert.equal(out.packets, a.packets * 2 + b.packets, 'every video packet is copied once');
  assert.ok(Math.abs(out.duration - (a.duration * 2 + b.duration)) < 0.15, `duration ${out.duration}`);
  assert.ok(Math.abs(r.seconds - out.duration) < 0.15);
  assert.equal(progress.at(-1), 1);
  assert.ok(progress.every((p, i) => i === 0 || p >= progress[i - 1] - 1e-9), 'progress never goes backwards');
});

test('stitch: the result is a valid MP4 that ffprobe and ffmpeg can decode end to end', async (t) => {
  let ok = true;
  try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); } catch { ok = false; }
  if (!ok) return t.skip('ffprobe not installed');
  const r = await stitchMp4(mb, [fx('a.mp4'), fx('b.mp4')]);
  const { writeFileSync, mkdtempSync } = await import('node:fs');
  const dir = mkdtempSync('/tmp/stitch-');
  writeFileSync(`${dir}/out.mp4`, new Uint8Array(r.buffer));
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', `${dir}/out.mp4`]).toString());
  assert.deepEqual(info.streams.map((s) => s.codec_name).sort(), ['aac', 'h264']);
  assert.ok(Math.abs(Number(info.format.duration) - 5) < 0.2, `duration ${info.format.duration}`);
  // Full decode: fails on broken packets or a wrong decoder setup.
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', `${dir}/out.mp4`, '-f', 'null', '-']);
});

test('stitch: clips with different sizes or missing sound are not copied blindly', async () => {
  await assert.rejects(stitchMp4(mb, [fx('a.mp4'), fx('small-silent.mp4')], { allowReencode: false }),
    (e) => e instanceof StitchError && e.code === 'needs_reencode' && /different size/.test(e.message));
  // In Node there is no WebCodecs, so re-encoding reports that clearly instead of producing a broken file.
  await assert.rejects(stitchMp4(mb, [fx('a.mp4'), fx('small-silent.mp4')]), (e) => e.code === 'no_webcodecs');
  await assert.rejects(stitchMp4(mb, []), (e) => e.code === 'empty');
});
