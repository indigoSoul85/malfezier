import test from 'node:test';
import assert from 'node:assert/strict';
import { Governor, LevelMatch, KWeight, DESIGN_LEVEL_DB, TRIM_RANGE_DB } from '../public/dsp/governor.js';
import { makeMouthyClip, runBlocks, rms, peak, db, idx, sine } from './signals.js';

const FS = 48000;
const clip = makeMouthyClip().channels;
const scaled = (chans, gainDb) => chans.map((c) => c.map((v) => v * Math.pow(10, gainDb / 20)));
const join = (...parts) => parts[0].map((_, c) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p[c].length, 0));
  let at = 0;
  for (const p of parts) { out.set(p[c], at); at += p[c].length; }
  return out;
});
const silence = (seconds) => [0, 1].map(() => new Float32Array(Math.round(seconds * FS)));

/** The source at the governor's level, and the gain it takes to undo that. */
function govern(source, fs = FS) {
  const g = new Governor({ sampleRate: fs });
  const restore = new Float32Array(source[0].length);
  let at = 0;
  const out = runBlocks(source, (i, o, n) => {
    g.process(i, o, restore.subarray(at, at + n), n);
    at += n;
  });
  return { out, restore };
}

/** governor → stage → level match, the way the engine wires them (without the delays). */
function through(source, stage, fs = FS) {
  const { out, restore } = govern(source, fs);
  const wet = out.map((c) => c.map(stage));
  const m = new LevelMatch({ sampleRate: fs });
  let at = 0;
  return runBlocks(wet, (i, o, n) => {
    m.process(i, restore.subarray(at, at + n), out.map((c) => c.subarray(at, at + n)), o, n);
    at += n;
  });
}

function loudness(buf, a = 0, b = buf.length, fs = FS) {
  const k = new KWeight(fs);
  return db(rms(buf.map((v) => k.process(v)), a, b));
}

test('whatever the governor does can be undone exactly', () => {
  const { out, restore } = govern(clip);
  let worst = 0;
  for (let i = 0; i < restore.length; i++) worst = Math.max(worst, Math.abs(out[0][i] * restore[i] - clip[0][i]));
  assert.ok(worst < 1e-7, `off by ${worst}`);
});

test('quiet and loud sources reach the stages at the same level', () => {
  const levels = [-24, -12, 0, 10].map((gainDb) => {
    const { out } = govern(scaled(clip, gainDb));
    return db(rms(out[0], idx(FS, 2)));
  });
  const spread = Math.max(...levels) - Math.min(...levels);
  assert.ok(spread < 2, `they differ by ${spread.toFixed(1)} dB`);
});

test('a pause does not make it turn up: the next word is not blasted', () => {
  const { restore } = govern(join(clip, silence(3), clip));
  const end = clip[0].length;
  const moved = db(restore[end + FS * 3 - 1] / restore[end - 1]);
  assert.ok(Math.abs(moved) < 1.5, `drifted ${moved.toFixed(2)} dB over 3 s of silence`);
});

test('the thump of a P does not turn it down, so the Mouth Tamer still sees all of it', () => {
  const voice = [0, 1].map(() => sine(FS, 400, 2.5, 0.11)); // −22 dBFS
  const x = voice.map((c) => c.map((v, i) => {
    const t = i / FS - 2;
    return t < 0 || t > 0.05 ? v : v + 0.6 * Math.sin(2 * Math.PI * 70 * t) * Math.sin((Math.PI * t) / 0.05);
  }));
  const { restore } = govern(x);
  const moved = db(restore[idx(FS, 2.025)] / restore[idx(FS, 1.99)]);
  assert.ok(moved < 2, `turned down ${moved.toFixed(1)} dB by the middle of the thump`);
});

test('a source that suddenly gets 24 dB louder is caught within 20 ms', () => {
  const x = join([0, 1].map(() => sine(FS, 300, 2, 0.04)), [0, 1].map(() => sine(FS, 300, 1, 0.63)));
  const { out } = govern(x);
  const steady = db(peak(out[0], idx(FS, 1.5), idx(FS, 2)));
  const after = db(peak(out[0], idx(FS, 2.02), idx(FS, 2.1)));
  assert.ok(after - steady < 10, `still ${(after - steady).toFixed(1)} dB too hot`);
});

test('a stage that squashes and changes the level: out as loud as in, over a 24 dB range', () => {
  const squash = (v) => 0.5 * Math.tanh(4 * v);
  for (const gainDb of [-24, -12, 0, 8]) {
    const x = scaled(clip, gainDb);
    const y = through(x, squash);
    const change = loudness(y[0], idx(FS, 1.5)) - loudness(x[0], idx(FS, 1.5));
    assert.ok(Math.abs(change) < 0.75, `source at ${gainDb} dB: ${change.toFixed(2)} dB louder`);
  }
});

test('the level match settles within a second of a setting changing', () => {
  const m = new LevelMatch({ sampleRate: FS });
  const ones = new Float32Array(128).fill(1);
  const x = [0, 1].map(() => sine(FS, 500, 6, 0.2));
  let at = 0, gain = 0.8;
  const y = runBlocks(x, (i, o, n) => {
    if (at === FS * 4 - (FS * 4) % 128) { gain = 0.56; m.retune(); }
    m.process(i.map((c) => c.map((v) => v * gain)), ones, i, o, n);
    at += n;
  });
  const change = (a, b) => db(rms(y[0], idx(FS, a), idx(FS, b)) / rms(x[0], idx(FS, a), idx(FS, b)));
  assert.ok(Math.abs(change(3, 4)) < 0.1);
  assert.ok(Math.abs(change(5, 6)) < 0.6, `${change(5, 6).toFixed(2)} dB off a second later`);
});

test('it never corrects by more than its range, and silence stays silent', () => {
  const y = through(clip, (v) => v * 0.001); // 60 dB down: a stage that all but mutes
  assert.ok(db(rms(y[0]) / rms(clip[0])) < -60 + TRIM_RANGE_DB + 0.1);
  const hush = through(silence(2), (v) => v);
  assert.equal(peak(hush[0]), 0);
});

test('nothing connected yet: silence, not NaN', () => {
  const g = new Governor({ sampleRate: FS });
  const m = new LevelMatch({ sampleRate: FS });
  const out = [new Float32Array(128).fill(9), new Float32Array(128).fill(9)];
  const restore = new Float32Array(128);
  g.process([], out, restore, 128);
  assert.ok(out[0].every((v) => v === 0) && restore.every((v) => v === 1));
  m.process([], undefined, [], out, 128);
  assert.ok(out[0].every((v) => v === 0));
});

test('K-weighting follows ITU-R BS.1770', () => {
  for (const [f, want, within] of [[38, -7.2, 1.5], [100, -1.1, 0.3], [997, 0.69, 0.1], [10000, 4, 0.15]]) {
    const x = sine(FS, f, 1, 0.5);
    const k = new KWeight(FS);
    const got = db(rms(x.map((v) => k.process(v)), FS / 2) / rms(x, FS / 2));
    assert.ok(Math.abs(got - want) <= within, `${f} Hz: ${got.toFixed(2)} dB, should be ${want}`);
  }
});

for (const fs of [44100, 96000]) {
  test(`${fs} Hz: same level into the stages, same loudness out`, () => {
    const x = scaled(makeMouthyClip({ sampleRate: fs }).channels, 9);
    const { out } = govern(x, fs);
    const at48 = db(rms(govern(scaled(clip, 9)).out[0], idx(FS, 2)));
    assert.ok(Math.abs(db(rms(out[0], idx(fs, 2))) - at48) < 0.5);
    const y = through(x, (v) => 0.5 * Math.tanh(4 * v), fs);
    const change = loudness(y[0], idx(fs, 1.5), y[0].length, fs) - loudness(x[0], idx(fs, 1.5), x[0].length, fs);
    assert.ok(Math.abs(change) < 0.75, `${change.toFixed(2)} dB louder`);
  });
}

test('the design level is where the test voice sits, so the presets sound as tuned', () => {
  const { restore } = govern(clip);
  let worst = 0;
  for (let i = idx(FS, 1); i < restore.length; i++) worst = Math.max(worst, Math.abs(db(restore[i])));
  assert.ok(worst < 3, `the test voice is moved by ${worst.toFixed(1)} dB (design level ${DESIGN_LEVEL_DB} dBFS)`);
});
