import test from 'node:test';
import assert from 'node:assert/strict';
import { gearPath, meshWith } from '../public/app/gears.js';

const mod = (x, m) => ((x % m) + m) % m;

test('gear radii follow the module', () => {
  const g = gearPath({ teeth: 20, module: 4 });
  assert.equal(g.pitch, 40);
  assert.equal(g.tip, 44);
  assert.ok(!g.d.includes('NaN'));
  assert.ok(!gearPath({ teeth: 16, module: 4, spokes: 5 }).d.includes('NaN'));
});

test('meshed gears sit one pitch-sum apart and interleave at every rotation', () => {
  for (const [nA, nB, angle] of [[20, 12, 75], [16, 10, 250], [12, 8, 10]]) {
    const a = { x: 10, y: 20, teeth: nA, module: 4 };
    const b = meshWith(a, nB, angle);
    assert.ok(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - 2 * (nA + nB)) < 1e-9);
    const sA = 360 / nA, sB = 360 / nB;
    for (let i = 0; i < 50; i++) {
      const rotA = i * 13.7 - 200;
      const rotB = b.follow(rotA);
      // Offset of A's nearest tooth from the contact line, and of B's.
      const dA = mod(angle - (-90 + rotA), sA);
      const dB = mod(angle + 180 - (-90 + rotB), sB);
      // A tooth of A at the contact line ⇔ a gap of B there.
      const err = mod(dB + dA * (nA / nB) - sB / 2 + sB / 2, sB) - sB / 2;
      assert.ok(Math.abs(err) < 1e-6, `${nA}/${nB} at ${rotA}°: off by ${err.toFixed(4)}°`);
    }
  }
});
