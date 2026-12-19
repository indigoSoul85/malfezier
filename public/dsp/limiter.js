// Look-ahead peak limiter: the always-on safety stage at the end of the chain.
//
// It sees every peak LOOKAHEAD ms before it plays and lowers the gain along a
// smooth S-curve that arrives exactly in time, so the output never crosses
// the ceiling and no gain change is abrupt. After a peak the gain is held for
// HOLD ms (longer than half a cycle of a 35 Hz bass note) so it never rides
// individual waveform cycles, which is the crackle a fast compressor makes
// when pushed. Then it releases smoothly.
//
//   x ─► stereo peak ─► gain needed ─► min over HOLD ─► release ─► 2 box filters (LOOKAHEAD) ─► g
//   x ─► delay (LOOKAHEAD) ───────────────────────────────────────────────────────────── × g ─► y
//
// Why it never overshoots: the two box filters together average the last
// LOOKAHEAD samples of the held gain, and every one of those held values was
// computed with the sample now leaving the delay line inside its window, so
// each is ≤ the gain that sample needs, and so is their average.

import { timeCoef } from './envelope.js';

export const LIMITER_DEFAULTS = Object.freeze({
  ceilingDb: -1, // dBFS: highest sample the limiter lets out
  releaseMs: 120, // how fast the gain recovers after the hold
});

export const LIMITER_LOOKAHEAD_MS = 5;
export const LIMITER_HOLD_MS = 15;

/** Latency (samples) of a default Limiter at this sample rate. */
export const limiterLatency = (sampleRate) => Math.max(3, Math.round(LIMITER_LOOKAHEAD_MS * 1e-3 * sampleRate)) - 1;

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
    this.delay = span - 1;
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
    this.gain = 1;

    this.params = { ...LIMITER_DEFAULTS };
    this.setParams(params);
  }

  /** Latency in samples. */
  get latency() {
    return this.delay;
  }

  setParams(p = {}) {
    for (const k of Object.keys(LIMITER_DEFAULTS)) {
      if (typeof p[k] === 'number' && Number.isFinite(p[k])) this.params[k] = p[k];
    }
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
    let minGain = 1;

    for (let i = 0; i < n; i++) {
      // 1) Gain this sample needs (stereo-linked, so the image doesn't move).
      let pk = 0;
      for (let c = 0; c < C; c++) {
        const x = inC ? input[c < inC ? c : 0][i] : 0;
        const a = x < 0 ? -x : x;
        if (a > pk) pk = a;
      }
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
