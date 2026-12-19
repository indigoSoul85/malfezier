import test from 'node:test';
import assert from 'node:assert/strict';
import { NoiseBed } from '../public/dsp/noise.js';
import { rms, octavePowerDb, runBlocks, sine } from './signals.js';

const FS = 48000;

function noise(color, seconds = 8, sidechain = null, duck = 0) {
  const nb = new NoiseBed({ sampleRate: FS, channels: 1 });
  const n = Math.round(seconds * FS);
  const sc = sidechain ?? [new Float32Array(n)];
  return runBlocks(sc, (i, o, len) => nb.process(i, o, len, { color, level: 0.1, duck }))[0];
}

test('duck = 1 with a silent program produces silence', () => {
  const y = noise('pink', 1, [new Float32Array(FS)], 1);
  assert.ok(y.every((v) => v === 0));
});

test('duck = 1 follows the program: noise appears when audio plays', () => {
  const prog = sine(FS, 300, 1, 0.3);
  const y = noise('white', 1, [prog], 1);
  assert.ok(rms(y, FS / 2) > 0.05);
});

test('levels are normalized: every color lands near the requested RMS', () => {
  for (const color of ['white', 'pink', 'brown']) {
    const r = rms(noise(color, 4), FS);
    assert.ok(r > 0.07 && r < 0.14, `${color} rms ${r.toFixed(3)}`);
  }
});

// Constant-Q (octave) band power is flat for pink, so its PSD falls 3 dB/oct.
function slopePerOctave(y) {
  const bands = [250, 500, 1000, 2000, 4000];
  const p = bands.map((f) => octavePowerDb(y, FS, f));
  return (p[p.length - 1] - p[0]) / (bands.length - 1);
}

test('pink noise PSD falls about 3 dB per octave', () => {
  const psdSlope = slopePerOctave(noise('pink')) - 3; // octave power → PSD
  assert.ok(Math.abs(psdSlope + 3) < 1, `pink PSD slope ${psdSlope.toFixed(2)} dB/oct`);
});

test('white noise PSD is flat and brown falls about 6 dB per octave', () => {
  const white = slopePerOctave(noise('white')) - 3;
  const brown = slopePerOctave(noise('brown')) - 3;
  assert.ok(Math.abs(white) < 1, `white ${white.toFixed(2)}`);
  assert.ok(Math.abs(brown + 6) < 1.5, `brown ${brown.toFixed(2)}`);
});
