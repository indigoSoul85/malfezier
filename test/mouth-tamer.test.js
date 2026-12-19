import test from 'node:test';
import assert from 'node:assert/strict';
import { MouthTamer, MOUTH_DEFAULTS } from '../public/dsp/mouth-tamer.js';
import { LR4 } from '../public/dsp/biquad.js';
import { makeMouthyClip, runBlocks, highBand, peak, rms, db, idx, sine } from './signals.js';

const clip = makeMouthyClip();
const FS = clip.sampleRate;

function render(params, source = clip) {
  const mt = new MouthTamer({ sampleRate: FS, channels: 2 });
  mt.setParams(params);
  let maxGr = 0;
  const out = runBlocks(source.channels, (i, o, n) => {
    maxGr = Math.max(maxGr, mt.process(i, o, n));
  });
  return { out, maxGr, latency: mt.latency };
}

const lowBand = (buf) => new LR4('lowpass', 150, FS).processBlock(buf);

/** Voiced windows at least 30 ms before / 120 ms after any mouth noise. */
function cleanVoicedWindows(source = clip) {
  const noisy = [...source.events.clicks, ...source.events.sibilants, ...source.events.plosives];
  const windows = [];
  for (const v of source.events.voiced) {
    let a = v.start + 0.05;
    const cuts = noisy
      .filter((e) => e.end > v.start && e.start < v.end)
      .map((e) => [e.start - 0.03, e.end + 0.12])
      .sort((x, y) => x[0] - y[0]);
    for (const [c0, c1] of cuts) {
      if (c0 - a > 0.05) windows.push([a, c0]);
      a = Math.max(a, c1);
    }
    if (v.end - 0.05 - a > 0.05) windows.push([a, v.end - 0.05]);
  }
  return windows;
}

const dflt = render({ ...MOUTH_DEFAULTS });
const shift = dflt.latency; // output lags the input by the lookahead

test('clicks: high-band peaks drop by at least 9 dB at default settings', () => {
  const hin = highBand(clip.channels[0], FS);
  const hout = highBand(dflt.out[0], FS);
  for (const c of clip.events.clicks) {
    const a = idx(FS, c.start);
    const b = idx(FS, c.end + 0.003);
    const reduction = db(peak(hin, a, b) / peak(hout, a + shift, b + shift));
    assert.ok(reduction >= 9, `click @${c.start}s reduced only ${reduction.toFixed(1)} dB`);
  }
});

function assertVoiceUntouched(source, result, label) {
  const windows = cleanVoicedWindows(source);
  assert.ok(windows.length >= 4, 'expected several clean voiced windows');
  for (const [s, e] of windows) {
    const a = idx(FS, s);
    const b = idx(FS, e);
    const change = db(rms(result.out[0], a + shift, b + shift) / rms(source.channels[0], a, b));
    assert.ok(Math.abs(change) < 0.5, `${label} ${s.toFixed(2)}-${e.toFixed(2)}s changed ${change.toFixed(2)} dB`);
  }
}

test('voice body: clean voiced segments change by less than 0.5 dB', () => {
  assertVoiceUntouched(clip, dflt, 'voiced');
});

test('plosives: the low-end thump of a "P" drops by at least 10 dB', () => {
  const lin = lowBand(clip.channels[0]);
  const lout = lowBand(dflt.out[0]);
  for (const p of clip.events.plosives) {
    const a = idx(FS, p.start);
    const b = idx(FS, p.end);
    const reduction = db(peak(lin, a, b) / peak(lout, a + shift, b + shift));
    assert.ok(reduction >= 10, `plosive @${p.start}s low end reduced only ${reduction.toFixed(1)} dB`);
  }
});

test('plosives: the whole burst gets softer by at least 6 dB', () => {
  for (const p of clip.events.plosives) {
    const a = idx(FS, p.start);
    const b = idx(FS, p.start + 0.03);
    const reduction = db(rms(clip.channels[0], a, b) / rms(dflt.out[0], a + shift, b + shift));
    assert.ok(reduction >= 6, `plosive @${p.start}s burst reduced only ${reduction.toFixed(1)} dB`);
  }
});

test('a deep voice (95 Hz) is not mistaken for pops', () => {
  const deep = makeMouthyClip({ pitch: 95 });
  assertVoiceUntouched(deep, render({ ...MOUTH_DEFAULTS }, deep), 'deep voice');
});

test('a sustained bass line is left alone (music keeps its low end)', () => {
  const bass = sine(FS, 60, 3, 0.3);
  for (let i = 0; i < FS * 0.05; i++) bass[i] *= i / (FS * 0.05);
  const src = { channels: [bass, bass.slice()] };
  const out = render({ ...MOUTH_DEFAULTS }, src).out[0];
  const change = db(rms(out, idx(FS, 0.6) + shift, idx(FS, 2.8) + shift) / rms(bass, idx(FS, 0.6), idx(FS, 2.8)));
  assert.ok(Math.abs(change) < 0.2, `bass changed ${change.toFixed(2)} dB`);
});

test('with nothing to reduce, the three bands sum back to a flat response', () => {
  const off = { ...MOUTH_DEFAULTS, clickReduction: 0, deEss: 0, popReduction: 0 };
  for (const f of [40, 150, 600, 3000, 9000]) {
    const x = sine(FS, f, 0.5, 0.3);
    const y = render(off, { channels: [x, x.slice()] }).out[0];
    const change = db(rms(y, FS / 4) / rms(x, FS / 4));
    assert.ok(Math.abs(change) < 0.05, `${f} Hz: ${change.toFixed(3)} dB`);
  }
});

test('sibilance: bursts are reduced by at least 6 dB', () => {
  for (const sb of clip.events.sibilants) {
    const a = idx(FS, sb.start + 0.03);
    const b = idx(FS, sb.end - 0.02);
    const reduction = db(rms(clip.channels[0], a, b) / rms(dflt.out[0], a + shift, b + shift));
    assert.ok(reduction >= 6, `sibilant @${sb.start}s reduced only ${reduction.toFixed(1)} dB`);
  }
});

test('amount 0 (no click/de-ess reduction) keeps overall RMS within 0.1 dB', () => {
  const off = render({ ...MOUTH_DEFAULTS, clickReduction: 0, deEss: 0, popReduction: 0 });
  assert.equal(off.maxGr, 0);
  const change = db(rms(off.out[0]) / rms(clip.channels[0]));
  assert.ok(Math.abs(change) < 0.1, `changed ${change.toFixed(3)} dB`);
});

test('higher sensitivity reduces at least as much as lower sensitivity', () => {
  const lo = render({ ...MOUTH_DEFAULTS, sensitivity: 0.1 });
  const hi = render({ ...MOUTH_DEFAULTS, sensitivity: 0.9 });
  const hin = highBand(clip.channels[0], FS);
  const energy = (out) => rms(highBand(out[0], FS)) / rms(hin);
  assert.ok(energy(hi.out) <= energy(lo.out) + 1e-9);
});

test('mono input is processed on both output channels', () => {
  const mt = new MouthTamer({ sampleRate: FS, channels: 2 });
  const out = runBlocks([clip.channels[0]], (i, o, n) => mt.process(i, [o[0], o[0].slice()], n));
  assert.ok(rms(out[0]) > 0.01);
});
