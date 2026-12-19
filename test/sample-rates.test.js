// The engine follows whatever rate the output device runs at, so the DSP has
// to keep its promises away from 48 kHz too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Limiter, LIMITER_DEFAULTS, limiterLatency } from '../public/dsp/limiter.js';
import { MouthTamer, MOUTH_DEFAULTS } from '../public/dsp/mouth-tamer.js';
import { PhaseRotator } from '../public/dsp/phase-rotator.js';
import { LoFi } from '../public/dsp/lofi.js';
import { makeMouthyClip, runBlocks, peak, rms, db } from './signals.js';

const RATES = [44100, 48000, 88200, 96000];
const CEIL = Math.pow(10, LIMITER_DEFAULTS.ceilingDb / 20);

for (const fs of RATES) {
  test(`${fs} Hz: the limiter holds the ceiling with ~5 ms of delay`, () => {
    const clip = makeMouthyClip({ sampleRate: fs });
    const hot = clip.channels.map((ch) => ch.map((v) => v * 8));
    const lim = new Limiter({ sampleRate: fs, channels: 2 });
    const out = runBlocks(hot, (i, o, n) => lim.process(i, o, n));
    for (const ch of out) assert.ok(peak(ch) <= CEIL * (1 + 1e-6), `peak ${db(peak(ch)).toFixed(3)} dBFS`);
    const ms = (limiterLatency(fs) / fs) * 1000;
    assert.ok(ms > 4 && ms < 6, `${ms.toFixed(2)} ms`);
  });

  test(`${fs} Hz: the phase rotator keeps the loudness and stays finite`, () => {
    const clip = makeMouthyClip({ sampleRate: fs });
    const rot = new PhaseRotator({ sampleRate: fs, channels: 2 });
    const out = runBlocks(clip.channels, (i, o, n) => rot.process(i, o, n));
    assert.ok(out[0].every(Number.isFinite));
    const change = db(rms(out[0]) / rms(clip.channels[0]));
    assert.ok(Math.abs(change) < 0.5, `${change.toFixed(2)} dB`);
  });

  test(`${fs} Hz: the Mouth Tamer still takes clicks off and stays finite`, () => {
    const clip = makeMouthyClip({ sampleRate: fs });
    const mt = new MouthTamer({ sampleRate: fs, channels: 2 });
    mt.setParams({ ...MOUTH_DEFAULTS, clickReduction: 24, sensitivity: 0.7 });
    let maxGr = 0;
    const out = runBlocks(clip.channels, (i, o, n) => {
      maxGr = Math.max(maxGr, mt.process(i, o, n));
    });
    assert.ok(out[0].every(Number.isFinite));
    assert.ok(maxGr > 6, `only ${maxGr.toFixed(1)} dB of click reduction`);
    const ms = (mt.latency / fs) * 1000;
    assert.ok(ms > 4 && ms < 6, `${ms.toFixed(2)} ms of lookahead`);
    assert.ok(rms(out[0]) > 0.2 * rms(clip.channels[0]), 'the voice is still there');
  });

  test(`${fs} Hz: lo-fi at the engine's own rate passes audio through untouched`, () => {
    const clip = makeMouthyClip({ sampleRate: fs, seconds: 1 });
    const lofi = new LoFi({ sampleRate: fs, channels: 2 });
    const out = runBlocks(clip.channels, (i, o, n) => lofi.process(i, o, n, 16, fs));
    assert.deepEqual(out[0], clip.channels[0]);
  });
}
