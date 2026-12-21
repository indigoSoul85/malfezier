import test from 'node:test';
import assert from 'node:assert/strict';
import { Biquad, LR4 } from '../public/dsp/biquad.js';
import { db, rms, sine } from './signals.js';

const FS = 48000;

test('lowpass is about -3 dB at the cutoff (analytic and simulated)', () => {
  const lp = new Biquad('lowpass', 1000, Math.SQRT1_2, 0, FS);
  assert.ok(Math.abs(db(lp.magnitudeAt(1000)) + 3.01) < 0.05);

  const x = sine(FS, 1000, 1);
  const y = new Biquad('lowpass', 1000, Math.SQRT1_2, 0, FS).processBlock(x);
  const gain = db(rms(y, FS / 2) / rms(x, FS / 2));
  assert.ok(Math.abs(gain + 3.01) < 0.1, `got ${gain.toFixed(2)} dB`);
});

test('highpass passes the top and blocks the bottom', () => {
  const hp = new Biquad('highpass', 300, Math.SQRT1_2, 0, FS);
  assert.ok(db(hp.magnitudeAt(5000)) > -0.1);
  assert.ok(db(hp.magnitudeAt(30)) < -35);
});

test('peaking applies its gain at the center frequency', () => {
  const pk = new Biquad('peaking', 3500, 1, -9, FS);
  assert.ok(Math.abs(db(pk.magnitudeAt(3500)) + 9) < 0.05);
  assert.ok(Math.abs(db(pk.magnitudeAt(100))) < 0.2);
});

test('high shelf lifts the top by its gain and leaves the bottom alone', () => {
  const shelf = new Biquad('highshelf', 1500, Math.SQRT1_2, 4, FS);
  assert.ok(Math.abs(db(shelf.magnitudeAt(15000)) - 4) < 0.1);
  assert.ok(Math.abs(db(shelf.magnitudeAt(1500)) - 2) < 0.1);
  assert.ok(Math.abs(db(shelf.magnitudeAt(50))) < 0.05);
});

test('all-pass has a flat magnitude', () => {
  const ap = new Biquad('allpass', 150, Math.SQRT1_2, 0, FS);
  for (const f of [20, 150, 1000, 15000]) assert.ok(Math.abs(db(ap.magnitudeAt(f))) < 1e-6);
});

test('LR4 low + high sums to a flat (all-pass) magnitude', () => {
  for (const f of [200, 1500, 3000, 6000, 12000]) {
    const x = sine(FS, f, 0.5);
    const lo = new LR4('lowpass', 3000, FS).processBlock(x);
    const hi = new LR4('highpass', 3000, FS).processBlock(x);
    const sum = lo.map((v, i) => v + hi[i]);
    const gain = db(rms(sum, FS / 4) / rms(x, FS / 4));
    assert.ok(Math.abs(gain) < 0.05, `${f} Hz: ${gain.toFixed(3)} dB`);
  }
});
