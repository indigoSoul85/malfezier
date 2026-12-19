import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PARAM_SPEC, SPEC_BY_KEY, MODULES } from '../public/app/presets.js';
import { resolve, endpoints, toEngineParams, pin, unpin, isPinned, sanitizePreset } from '../public/app/macro.js';

test('every preset only uses known keys, inside their ranges', () => {
  for (const p of PRESETS) {
    for (const ends of [p.at0, p.at100]) {
      for (const [k, v] of Object.entries(ends)) {
        const spec = SPEC_BY_KEY[k];
        assert.ok(spec, `${p.id}: unknown key ${k}`);
        assert.ok(v >= spec.min && v <= spec.max, `${p.id}: ${k}=${v} out of range`);
      }
    }
    for (const m of MODULES) assert.equal(typeof p.on[m.id], 'boolean', `${p.id}: on.${m.id}`);
  }
});

test('endpoints are exact at 0 and 100', () => {
  for (const p of PRESETS) {
    const r0 = resolve(p, 0);
    const r100 = resolve(p, 100);
    for (const spec of PARAM_SPEC) {
      const [a, b] = endpoints(p, spec.key);
      assert.ok(Math.abs(r0[spec.key] - a) < 1e-9, `${p.id} ${spec.key} @0`);
      assert.ok(Math.abs(r100[spec.key] - b) < 1e-6 * Math.max(1, Math.abs(b)), `${p.id} ${spec.key} @100`);
    }
  }
});

test('the knob moves every parameter monotonically', () => {
  for (const p of PRESETS) {
    for (const spec of PARAM_SPEC) {
      const [a, b] = endpoints(p, spec.key);
      const dir = Math.sign(b - a);
      let prev = resolve(p, 0)[spec.key];
      for (let amt = 5; amt <= 100; amt += 5) {
        const v = resolve(p, amt)[spec.key];
        if (dir >= 0) assert.ok(v >= prev - 1e-9, `${p.id} ${spec.key} not rising @${amt}`);
        if (dir <= 0) assert.ok(v <= prev + 1e-9, `${p.id} ${spec.key} not falling @${amt}`);
        prev = v;
      }
    }
  }
});

test('frequencies interpolate on a log scale (midpoint = geometric mean)', () => {
  const p = { on: {}, at0: { 'tone.lp': 16000 }, at100: { 'tone.lp': 1000 } };
  assert.ok(Math.abs(resolve(p, 50)['tone.lp'] - 4000) < 1e-6);
  const q = { on: {}, at0: { 'tone.dipGain': 0 }, at100: { 'tone.dipGain': -12 } };
  assert.ok(Math.abs(resolve(q, 50)['tone.dipGain'] + 6) < 1e-9, 'dB params are linear in dB');
});

test('amount is clamped and non-numbers count as 0', () => {
  const p = PRESETS[0];
  assert.deepEqual(resolve(p, -20), resolve(p, 0));
  assert.deepEqual(resolve(p, 500), resolve(p, 100));
  assert.deepEqual(resolve(p, 'abc'), resolve(p, 0));
});

test('pin holds a value across the knob range; unpin restores the base', () => {
  const base = PRESETS[0];
  const pinned = pin(base, 'tone.lp', 5000);
  assert.ok(isPinned(pinned, 'tone.lp'));
  assert.equal(resolve(pinned, 0)['tone.lp'], 5000);
  assert.equal(resolve(pinned, 100)['tone.lp'], 5000);
  const back = unpin(pinned, base, 'tone.lp');
  assert.deepEqual(endpoints(back, 'tone.lp'), endpoints(base, 'tone.lp'));
});

test('toEngineParams nests values and carries switches and noise color', () => {
  const p = PRESETS.find((x) => x.id === 'vinyl');
  const e = toEngineParams(p, resolve(p, 50));
  assert.equal(e.noise.color, 'crackle');
  assert.equal(e.lofi.on, false);
  assert.equal(e.noise.on, true);
  assert.equal(typeof e.tone.lp, 'number');
});

test('sanitizePreset drops junk and clamps hostile values', () => {
  const s = sanitizePreset({
    name: '  Mine  ',
    on: { mouth: 1, bogus: true },
    noiseColor: '<script>',
    at0: { 'tone.lp': 1e9, 'evil.key': 3, 'sat.drive': 'x' },
    at100: { 'tone.lp': -5 },
  });
  assert.equal(s.name, 'Mine');
  assert.equal(s.on.mouth, true);
  assert.equal(s.noiseColor, 'pink');
  assert.equal(s.at0['tone.lp'], SPEC_BY_KEY['tone.lp'].max);
  assert.equal(s.at100['tone.lp'], SPEC_BY_KEY['tone.lp'].min);
  assert.ok(!('evil.key' in s.at0) && !('sat.drive' in s.at0));
  assert.equal(sanitizePreset({ name: '' }), null);
  assert.equal(sanitizePreset(null), null);
});
