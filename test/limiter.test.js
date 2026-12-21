import test from 'node:test';
import assert from 'node:assert/strict';
import { Limiter, LIMITER_DEFAULTS } from '../public/dsp/limiter.js';
import { makeMouthyClip, runBlocks, peak, rms, db, idx, sine } from './signals.js';

const FS = 48000;
const CEIL = Math.pow(10, LIMITER_DEFAULTS.ceilingDb / 20);

function limit(channels, params = {}) {
  const lim = new Limiter({ sampleRate: FS, channels: 2, ...params });
  let maxGr = 0;
  const out = runBlocks(channels, (i, o, n) => {
    maxGr = Math.max(maxGr, lim.process(i, o, n));
  });
  return { out, maxGr, latency: lim.latency };
}

const scaled = (buf, k) => buf.map((v) => v * k);

/** Total harmonic distortion (harmonics 2–10 vs the fundamental), as a ratio. */
function thd(buf, f, a, b) {
  const goertzel = (freq) => {
    const w = (2 * Math.PI * freq) / FS;
    let re = 0, im = 0;
    for (let i = a; i < b; i++) {
      re += buf[i] * Math.cos(w * i);
      im -= buf[i] * Math.sin(w * i);
    }
    return Math.hypot(re, im);
  };
  const fund = goertzel(f);
  let h = 0;
  for (let k = 2; k <= 10; k++) h += goertzel(k * f) ** 2;
  return Math.sqrt(h) / fund;
}

test('below the ceiling it is a pure delay (bit-transparent)', () => {
  const clip = makeMouthyClip();
  const x = scaled(clip.channels[0], 0.8 / peak(clip.channels[0]) * CEIL);
  const { out, maxGr, latency } = limit([x, x.slice()]);
  assert.equal(maxGr, 0);
  for (let i = latency; i < x.length; i++) {
    assert.ok(Math.abs(out[0][i] - x[i - latency]) < 1e-6, `sample ${i} differs`);
  }
});

test('nothing gets above the ceiling, even pushed 18 dB too hot', () => {
  const clip = makeMouthyClip();
  const k = 8; // +18 dB
  const { out, maxGr } = limit([scaled(clip.channels[0], k), scaled(clip.channels[1], k)]);
  assert.ok(maxGr > 6, 'expected real limiting');
  for (const ch of out) assert.ok(peak(ch) <= CEIL * (1 + 1e-6), `peak ${db(peak(ch)).toFixed(3)} dBFS`);
});

test('single-sample spikes are caught too', () => {
  const x = new Float32Array(FS);
  for (let i = 1000; i < x.length; i += 4111) x[i] = i % 2 ? 4 : -4;
  const { out } = limit([x, x.slice()]);
  assert.ok(peak(out[0]) <= CEIL * (1 + 1e-6));
});

test('peaks between the samples stay under the ceiling as well', () => {
  // A quarter of the sample rate at 45°: every sample sits 3 dB below the real peak.
  const x = Float32Array.from({ length: FS }, (_, i) => 1.3 * Math.sin((Math.PI / 2) * i + Math.PI / 4));
  assert.ok(peak(x) < CEIL, 'the samples alone look harmless');
  const { out, maxGr } = limit([x, x.slice()]);
  assert.ok(maxGr > 2, `only ${maxGr.toFixed(2)} dB of limiting`);
  const real = rms(out[0], FS / 2) * Math.SQRT2;
  assert.ok(real <= CEIL * 1.01, `real peak ${db(real).toFixed(2)} dBFS`);
});

test('told to leave alone what fits, it passes full scale sample for sample', () => {
  const x = sine(FS, 11025, 0.5, 1);
  const { out, maxGr, latency } = limit([x, x.slice()], { ceilingDb: 0, truePeak: false });
  assert.equal(maxGr, 0);
  assert.deepEqual(out[0].subarray(latency), x.subarray(0, x.length - latency));
});

test('bass stays clean when limited hard (no cycle-by-cycle crackle)', () => {
  for (const f of [40, 60, 100, 200]) {
    const x = sine(FS, f, 2, 2.5); // ~9 dB over the ceiling
    const { out } = limit([x, x.slice()]);
    const d = thd(out[0], f, idx(FS, 0.5), idx(FS, 1.9));
    assert.ok(d < 0.003, `${f} Hz: THD ${(d * 100).toFixed(3)}%`);
    assert.ok(peak(out[0], idx(FS, 0.5)) <= CEIL * (1 + 1e-6));
  }
});

test('gain recovers after a loud burst', () => {
  const x = sine(FS, 300, 2, 0.3);
  for (let i = idx(FS, 0.3); i < idx(FS, 0.5); i++) x[i] *= 12;
  const { out, latency } = limit([x, x.slice()]);
  const a = idx(FS, 1.4), b = idx(FS, 1.9);
  const change = db(rms(out[0], a + latency, b + latency) / rms(x, a, b));
  assert.ok(Math.abs(change) < 0.1, `still ${change.toFixed(2)} dB down 0.9 s later`);
});

test('stereo-linked: a loud left channel turns the right down equally', () => {
  const l = sine(FS, 200, 1, 3);
  const r = sine(FS, 330, 1, 0.2);
  const { out, latency } = limit([l, r]);
  const a = idx(FS, 0.5), b = idx(FS, 0.9);
  const gl = rms(out[0], a + latency, b + latency) / rms(l, a, b);
  const gr = rms(out[1], a + latency, b + latency) / rms(r, a, b);
  assert.ok(Math.abs(db(gl) - db(gr)) < 0.1, `L ${db(gl).toFixed(2)} dB vs R ${db(gr).toFixed(2)} dB`);
});

test('speech at a normal level turned up 12 dB gets at least 7 dB louder', () => {
  const clip = makeMouthyClip();
  const x = clip.channels[0]; // vowels around −22 dBFS RMS
  const hot = scaled(x, 4); // +12 dB
  const { out, latency } = limit([hot, hot.slice()]);
  const a = idx(FS, 0.55), b = idx(FS, 0.8);
  const gain = db(rms(out[0], a + latency, b + latency) / rms(x, a, b));
  assert.ok(gain > 7, `only ${gain.toFixed(1)} dB louder`);
  assert.ok(peak(out[0]) <= CEIL * (1 + 1e-6));
});
