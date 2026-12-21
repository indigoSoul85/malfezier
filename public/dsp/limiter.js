// Look-ahead peak limiter: the always-on safety stage at the end of the chain.
//
// It sees every peak LOOKAHEAD ms before it plays and lowers the gain along a
// smooth S-curve that arrives exactly in time, so the output never crosses
// the ceiling and no gain change is abrupt. After a peak the gain is held for
// HOLD ms (longer than half a cycle of a 35 Hz bass note) so it never rides
// individual waveform cycles, which is the crackle a fast compressor makes
// when pushed. Then it releases smoothly.
//
//   x ─► true stereo peak ─► gain needed ─► min over HOLD ─► release ─► 2 box filters (LOOKAHEAD) ─► g
//   x ─► delay (LOOKAHEAD) ────────────────────────────────────────────────────────────────── × g ─► y
//
// Why it never overshoots: the two box filters together average the last
// LOOKAHEAD samples of the held gain, and every one of those held values was
// computed with the sample now leaving the delay line inside its window, so
// each is ≤ the gain that sample needs, and so is their average.
//
// "True" peak: the sound card draws a smooth curve through the samples, and
// that curve can rise above all of them. The detector also measures the curve
// at three points between each pair of samples, so the ceiling can sit almost
// at full scale instead of leaving 1 dB unused for safety.

import { timeCoef } from './envelope.js';

export const LIMITER_DEFAULTS = Object.freeze({
  ceilingDb: -0.3, // dBFS: highest level the limiter lets out
  releaseMs: 120, // how fast the gain recovers after the hold
  truePeak: true, // false: look at the samples only
});

export const LIMITER_LOOKAHEAD_MS = 5;
export const LIMITER_HOLD_MS = 15;

// Windowed-sinc interpolators for ¼, ½ and ¾ of the way from one sample to the
// next, each looking at HALF samples on either side of the gap.
const HALF = 6;
const TAPS = 2 * HALF;
const BETWEEN = [0.25, 0.5, 0.75].map((f) => {
  const taps = Float64Array.from({ length: TAPS }, (_, k) => {
    const t = k - (HALF - 1) - f;
    const w = Math.cos((Math.PI * t) / (2 * HALF + 1));
    return ((t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * w * w);
  });
  const sum = taps.reduce((a, b) => a + b, 0);
  return taps.map((v) => v / sum);
});

/** Latency (samples) of a default Limiter at this sample rate. */
export const limiterLatency = (sampleRate) => Math.max(3, Math.round(LIMITER_LOOKAHEAD_MS * 1e-3 * sampleRate)) - 1 + HALF;

export class Limiter {
  constructor({
    sampleRate = 48000,
    channels = 2,
    lookaheadMs = LIMITER_LOOKAHEAD_MS,
    holdMs = LIMITER_HOLD_MS,
    ...params
  } = {}) {
    this.fs = sampleRate;
    this.channels = channels;
    const span = Math.max(3, Math.round(lookaheadMs * 1e-3 * sampleRate));
    this.boxA = Math.ceil(span / 2);
    this.boxB = span - this.boxA + 1; // the two boxes together cover `span` samples
    this.delay = span - 1 + HALF; // the peak detector looks HALF samples ahead
    this.hold = Math.max(span, Math.round(holdMs * 1e-3 * sampleRate));

    // Sliding-window minimum of the needed gain (monotonic deque in a ring).
    this.cap = this.hold + 1;
    this.dqVal = new Float64Array(this.cap);
    this.dqAt = new Float64Array(this.cap);
    this.dqHead = 0;
    this.dqLen = 0;
    this.n = 0;

    this.released = 1;
    this.bufA = new Float64Array(this.boxA).fill(1);
    this.bufB = new Float64Array(this.boxB).fill(1);
    this.sumA = this.boxA;
    this.sumB = this.boxB;
    this.wA = 0;
    this.wB = 0;

    this.lines = Array.from({ length: channels }, () => new Float32Array(this.delay));
    this.w = 0;
    // The last TAPS samples, stored twice so they can always be read in one run.
    this.recent = Array.from({ length: channels }, () => new Float64Array(2 * TAPS));
    this.h = 0;
    this.gain = 1;

    this.params = { ...LIMITER_DEFAULTS };
    this.setParams(params);
  }

  /** Latency in samples. */
  get latency() {
    return this.delay;
  }

  setParams(p = {}) {
    for (const k of ['ceilingDb', 'releaseMs']) {
      if (typeof p[k] === 'number' && Number.isFinite(p[k])) this.params[k] = p[k];
    }
    if (typeof p.truePeak === 'boolean') this.params.truePeak = p.truePeak;
    this.ceiling = Math.pow(10, this.params.ceilingDb / 20);
    this.relCoef = timeCoef(this.params.releaseMs * 1e-3, this.fs);
  }

  /**
   * Process one block.
   * @param {Float32Array[]} input  channel buffers (mono input is duplicated)
   * @param {Float32Array[]} output channel buffers
   * @param {number} n samples
   * @returns {number} the most gain reduction (dB, ≥ 0) applied in this block
   */
  process(input, output, n) {
    const C = Math.min(this.channels, output.length);
    const inC = input.length;
    const ceiling = this.ceiling;
    const cap = this.cap;
    const { dqVal, dqAt, bufA, bufB, boxA, boxB, lines } = this;
    const D = this.delay;
    const { truePeak } = this.params;
    let minGain = 1;

    for (let i = 0; i < n; i++) {
      // 1) Gain needed HALF samples back, by that sample and the curve from it
      //    to the next (stereo-linked, so the image doesn't move).
      let pk = 0;
      const h = this.h;
      for (let c = 0; c < C; c++) {
        const r = this.recent[c];
        r[h] = r[h + TAPS] = inC ? input[c < inC ? c : 0][i] : 0;
        const a = Math.abs(r[h + HALF]);
        if (a > pk) pk = a;
        if (!truePeak) continue;
        for (let f = 0; f < BETWEEN.length; f++) {
          const taps = BETWEEN[f];
          let v = 0;
          for (let k = 0; k < TAPS; k++) v += taps[k] * r[h + 1 + k];
          if (v < 0) v = -v;
          if (v > pk) pk = v;
        }
      }
      this.h = h + 1 === TAPS ? 0 : h + 1;
      const need = pk > ceiling ? ceiling / pk : 1;

      // 2) Minimum over the hold window.
      const now = this.n++;
      while (this.dqLen > 0) {
        const back = (this.dqHead + this.dqLen - 1) % cap;
        if (dqVal[back] >= need) this.dqLen--;
        else break;
      }
      const pos = (this.dqHead + this.dqLen) % cap;
      dqVal[pos] = need;
      dqAt[pos] = now;
      this.dqLen++;
      while (dqAt[this.dqHead] <= now - this.hold) {
        this.dqHead = this.dqHead + 1 === cap ? 0 : this.dqHead + 1;
        this.dqLen--;
      }
      const held = dqVal[this.dqHead];

      // 3) Instant down (the boxes shape the attack), smooth release up.
      this.released = held < this.released ? held : held + this.relCoef * (this.released - held);

      // 4) Two box filters: an S-shaped ramp spread over the look-ahead.
      this.sumA += this.released - bufA[this.wA];
      bufA[this.wA] = this.released;
      if (++this.wA === boxA) {
        this.wA = 0;
        this.sumA = resum(bufA); // stop floating-point drift
      }
      const a = this.sumA / boxA;
      this.sumB += a - bufB[this.wB];
      bufB[this.wB] = a;
      if (++this.wB === boxB) {
        this.wB = 0;
        this.sumB = resum(bufB);
      }
      const g = this.sumB / boxB;
      if (g < minGain) minGain = g;

      // 5) Apply to the delayed audio.
      const w = this.w;
      for (let c = 0; c < C; c++) {
        const x = inC ? input[c < inC ? c : 0][i] : 0;
        const line = lines[c];
        output[c][i] = line[w] * g;
        line[w] = x;
      }
      this.w = w + 1 === D ? 0 : w + 1;
    }
    this.gain = minGain;
    return minGain < 1 ? -20 * Math.log10(minGain) : 0;
  }
}

function resum(buf) {
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i];
  return s;
}
