import test from 'node:test';
import assert from 'node:assert/strict';
import { PhaseRotator } from '../public/dsp/phase-rotator.js';
import { Limiter, LIMITER_DEFAULTS } from '../public/dsp/limiter.js';
import { MouthTamer, MOUTH_DEFAULTS } from '../public/dsp/mouth-tamer.js';
import { makeMouthyClip, runBlocks, peak, rms, db, idx, sine } from './signals.js';

const FS = 48000;
const VOWELS = [[0.55, 0.8], [1.7, 1.9], [3.45, 3.75], [4.15, 4.65], [4.95, 5.35]];

function rotate(channels) {
  const r = new PhaseRotator({ sampleRate: FS, channels: 2 });
  return runBlocks(channels, (i, o, n) => r.process(i, o, n));
}

/** A test voice the way it reaches the output stage: Mouth Tamer already done. */
function tamedVoice(pitch, seed = 1) {
  const clip = makeMouthyClip({ pitch, seed });
  const mt = new MouthTamer({ sampleRate: FS });
  mt.setParams(MOUTH_DEFAULTS);
  return runBlocks(clip.channels, (i, o, n) => mt.process(i, o, n));
}

function vowelStats(buf) {
  let s = 0, n = 0, p = 0;
  for (const [t0, t1] of VOWELS) {
    for (let i = idx(FS, t0); i < idx(FS, t1); i++) {
      s += buf[i] * buf[i];
      n++;
      p = Math.max(p, Math.abs(buf[i]));
    }
  }
  const r = Math.sqrt(s / n);
  return { rms: r, crestDb: db(p / r) };
}

test('tone is untouched: every frequency keeps its level', () => {
  for (const f of [30, 100, 350, 1000, 4000, 12000]) {
    const x = sine(FS, f, 1, 0.5);
    const y = rotate([x, x.slice()])[0];
    const change = db(rms(y, FS / 2) / rms(x, FS / 2));
    assert.ok(Math.abs(change) < 0.01, `${f} Hz changed ${change.toFixed(3)} dB`);
  }
});

test('voices get lower peaks for the same loudness (crest down ≥ 3 dB)', () => {
  for (const pitch of [95, 140, 220]) {
    const x = tamedVoice(pitch)[0];
    const before = vowelStats(x);
    const after = vowelStats(rotate([x, x.slice()])[0]);
    assert.ok(Math.abs(db(after.rms / before.rms)) < 0.1, 'loudness must not change');
    const gain = before.crestDb - after.crestDb;
    assert.ok(gain >= 3, `${pitch} Hz voice: crest only ${gain.toFixed(1)} dB lower`);
  }
});

test('with the limiter maxed out, rotation makes the voice ≥ 3 dB louder', () => {
  for (const pitch of [95, 140, 220]) {
    const x = tamedVoice(pitch).map((c) => c.map((v) => v * 8)); // +18 dB: well past the ceiling
    const run = (src) => {
      const lim = new Limiter({ sampleRate: FS, channels: 2 });
      return runBlocks(src, (i, o, n) => lim.process(i, o, n))[0];
    };
    const plain = vowelStats(run(x));
    const rotated = vowelStats(run(rotate(x)));
    const gain = db(rotated.rms / plain.rms);
    assert.ok(gain >= 3, `${pitch} Hz voice: only ${gain.toFixed(1)} dB louder`);
    assert.ok(peak(run(rotate(x))) <= Math.pow(10, LIMITER_DEFAULTS.ceilingDb / 20) * (1 + 1e-6));
  }
});
