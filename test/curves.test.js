import test from 'node:test';
import assert from 'node:assert/strict';
import { saturationCurve, saturationMakeup, SAT_RANGE } from '../public/app/curves.js';

test('saturation curve is odd-symmetric without asymmetry and passes 0 → 0', () => {
  const c = saturationCurve(4, 0, { n: 4097 });
  assert.ok(Math.abs(c[2048]) < 1e-6);
  for (let i = 0; i < 100; i++) assert.ok(Math.abs(c[i] + c[4096 - i]) < 1e-6);
});

test('curve has unity small-signal gain in true input units', () => {
  const n = 8193;
  const c = saturationCurve(8, 0, { n });
  const dx = (2 * SAT_RANGE) / (n - 1);
  const mid = (n - 1) / 2;
  const slope = (c[mid + 1] - c[mid - 1]) / (2 * dx);
  assert.ok(Math.abs(slope - 1) < 0.01, `slope ${slope}`);
});

test('hot input saturates smoothly instead of hard-clipping', () => {
  // Gentle drive, a +6 dBFS peak (2.0): the curve must still be rising there,
  // i.e. the peak is rounded by tanh, not flattened at the shaper's edge.
  const n = 8193;
  const c = saturationCurve(1, 0, { n });
  const at = (x) => c[Math.round(((x / SAT_RANGE + 1) / 2) * (n - 1))];
  assert.ok(at(2.0) > at(1.5) + 0.02, 'curve flat between +3.5 and +6 dBFS');
  assert.ok(Math.abs(at(2.0) - Math.tanh(2)) < 1e-3);
  for (let i = 1; i < n; i++) assert.ok(c[i] >= c[i - 1], 'curve must be monotonic');
});

test('make-up is ~unity for gentle drive and grows with drive', () => {
  assert.ok(Math.abs(saturationMakeup(1) - 1) < 0.05);
  let prev = 0;
  for (const d of [1, 2, 4, 8, 16, 24]) {
    const m = saturationMakeup(d);
    assert.ok(m >= prev, `not monotonic at drive ${d}`);
    prev = m;
  }
  assert.ok(saturationMakeup(24) < 8, 'make-up stays bounded');
});
