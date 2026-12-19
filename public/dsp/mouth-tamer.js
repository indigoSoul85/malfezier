// Mouth Tamer: softens lip smacks, saliva clicks, sibilance and popping P/B
// plosives, while the body of the voice passes untouched.
//
//   x ─┬─ LR4 LP @crossover ─┬─ LR4 LP @150 Hz ─► sub  ─► [lookahead] × gSub ──┐
//      │                     └─ LR4 HP @150 Hz ─► body ─► [lookahead] × gBody ─┼─► y
//      └─ LR4 HP @crossover ─── all-pass @150 ─► crisp ► [lookahead] × gCrisp ─┘
//
//   crisp band      → click detector (fast vs slow envelope crest)
//   mono 5–9 kHz    → sibilance detector (vs full band)
//   mono sub band   → plosive detector (sudden low-end burst that outweighs
//                     the voice band: a P/B pop, not a voice or a bass line)
//
// LR4 low + high sums to an all-pass, and the crisp band gets the 150 Hz
// crossover's all-pass too, so with no gain reduction the three bands sum to
// the input's magnitude response exactly.

import { Biquad, LR4 } from './biquad.js';
import { timeCoef } from './envelope.js';

export const MOUTH_DEFAULTS = Object.freeze({
  crossover: 3000, // Hz: split between voice body and "crisp" band
  clickReduction: 18, // dB: max ducking of the crisp band on a click
  sensitivity: 0.5, // 0..1: higher = smaller transients count as clicks
  popReduction: 15, // dB: max ducking of the low end on a P/B pop
  popSensitivity: 0.5, // 0..1: higher = gentler pops count as pops
  deEss: 10, // dB: max ducking of the crisp band on sibilance
  deEssThreshold: -14, // dB: sibilance-to-full-band ratio where de-essing starts
});

/** Lookahead: long enough to catch the first low-frequency swing of a pop. */
export const LOOKAHEAD_MS = 5;

const FLOOR = 1e-3; // -60 dBFS: ignore "transients" in near-silence
const POW_GATE = 1e-6; // mean-square gate (~-60 dBFS RMS)
const POP_SPLIT = 150; // Hz: below this is where a plosive's thump lives
const POP_CREST = 2; // the low end must jump 6 dB over its recent level
const POP_BODY_SHARE = 0.35; // the voice band gets this share of the pop ducking

export class MouthTamer {
  constructor({ sampleRate = 48000, channels = 2, lookaheadMs = LOOKAHEAD_MS } = {}) {
    this.fs = sampleRate;
    this.channels = channels;
    this.lookahead = Math.max(1, Math.round(lookaheadMs * 1e-3 * sampleRate));
    this.params = { ...MOUTH_DEFAULTS };

    const fs = sampleRate;
    this.lo = []; this.hi = []; this.sub = []; this.body = []; this.hiAp = [];
    this.subBuf = []; this.bodyBuf = []; this.hiBuf = [];
    for (let c = 0; c < channels; c++) {
      this.lo.push(new LR4('lowpass', this.params.crossover, fs));
      this.hi.push(new LR4('highpass', this.params.crossover, fs));
      this.sub.push(new LR4('lowpass', POP_SPLIT, fs));
      this.body.push(new LR4('highpass', POP_SPLIT, fs));
      this.hiAp.push(new Biquad('allpass', POP_SPLIT, Math.SQRT1_2, 0, fs));
      this.subBuf.push(new Float32Array(this.lookahead));
      this.bodyBuf.push(new Float32Array(this.lookahead));
      this.hiBuf.push(new Float32Array(this.lookahead));
    }
    this.tmpSub = new Float64Array(channels);
    this.tmpBody = new Float64Array(channels);
    this.tmpHi = new Float64Array(channels);
    this.w = 0;

    // Click detector: fast peak envelope vs slow envelope of the crisp band.
    this.fastAtt = timeCoef(0.0001, fs);
    this.fastRel = timeCoef(0.003, fs);
    this.slowAtt = timeCoef(0.02, fs);
    // Short-ish release so a preceding "s" doesn't mask a click right after it.
    this.slowRel = timeCoef(0.05, fs);
    this.fast = 0;
    this.slow = 0;
    this.grAtt = timeCoef(0.0002, fs);
    this.grRel = timeCoef(0.025, fs);
    this.holdSamples = Math.round(0.01 * fs);
    this.hold = 0;
    this.clickGr = 0;

    // Sibilance detector.
    this.sibHp = new Biquad('highpass', 5000, Math.SQRT1_2, 0, fs);
    this.sibLp = new Biquad('lowpass', 9000, Math.SQRT1_2, 0, fs);
    this.powCoef = timeCoef(0.005, fs);
    this.sibPow = 0;
    this.fullPow = 0;
    this.sibAtt = timeCoef(0.001, fs);
    this.sibRel = timeCoef(0.04, fs);
    this.sibGr = 0;

    // Plosive detector.
    this.subFastAtt = timeCoef(0.0005, fs);
    this.subFastRel = timeCoef(0.02, fs);
    this.subSlowAtt = timeCoef(0.06, fs);
    this.subSlowRel = timeCoef(0.2, fs);
    this.subFast = 0;
    this.subSlow = 0;
    this.subPow = 0;
    this.bodyPow = 0;
    this.popAtt = timeCoef(0.0005, fs);
    this.popRel = timeCoef(0.08, fs); // low-end thump rings for a while
    this.popHoldSamples = Math.round(0.03 * fs);
    this.popHold = 0;
    this.popGr = 0;
    this.burstRel = timeCoef(0.025, fs); // the burst in the voice band is short
    this.burstHoldSamples = Math.round(0.01 * fs);
    this.burstHold = 0;
    this.burstGr = 0;

    this._updateDerived();
  }

  /** Latency added by the lookahead, in samples. */
  get latency() {
    return this.lookahead;
  }

  setParams(p) {
    const prev = this.params.crossover;
    Object.assign(this.params, p);
    if (Math.abs(this.params.crossover - prev) > 0.5) {
      for (let c = 0; c < this.channels; c++) {
        this.lo[c].setFreq(this.params.crossover);
        this.hi[c].setFreq(this.params.crossover);
      }
    }
    this._updateDerived();
  }

  _updateDerived() {
    const s = Math.min(1, Math.max(0, this.params.sensitivity));
    // Click crest threshold: 18 dB at sensitivity 0 down to 4 dB at 1.
    this.crestThr = Math.pow(10, (18 - 14 * s) / 20);
    const ps = Math.min(1, Math.max(0, this.params.popSensitivity));
    // Pop threshold (low end vs voice band): +6 dB at sensitivity 0, -6 dB at 1.
    this.popThrDb = 6 - 12 * ps;
  }

  /**
   * Process one block.
   * @param {Float32Array[]} input  channel buffers (mono input is duplicated)
   * @param {Float32Array[]} output channel buffers
   * @param {number} n samples
   * @returns {number} max gain reduction (dB) applied in this block
   */
  process(input, output, n) {
    const C = Math.min(this.channels, output.length);
    const inC = input.length;
    const L = this.lookahead;
    const { clickReduction, deEss, deEssThreshold, popReduction } = this.params;
    const thr = this.crestThr;
    const popThrDb = this.popThrDb;
    let maxGr = 0;

    for (let i = 0; i < n; i++) {
      // 1) Three-band split; stereo-linked detection signals.
      let det = 0, mono = 0, monoSub = 0, monoBody = 0;
      for (let c = 0; c < C; c++) {
        const x = inC ? input[c < inC ? c : 0][i] : 0;
        const lo = this.lo[c].process(x);
        const hi = this.hi[c].process(x);
        const sub = this.sub[c].process(lo);
        const body = this.body[c].process(lo);
        this.tmpSub[c] = sub;
        this.tmpBody[c] = body;
        this.tmpHi[c] = this.hiAp[c].process(hi);
        const a = hi < 0 ? -hi : hi;
        if (a > det) det = a;
        mono += x;
        monoSub += sub;
        monoBody += body;
      }
      const inv = 1 / (C || 1);
      mono *= inv; monoSub *= inv; monoBody *= inv;

      // 2) Click detector: crest of the crisp band.
      let k = det > this.fast ? this.fastAtt : this.fastRel;
      this.fast = k * this.fast + (1 - k) * det;
      k = det > this.slow ? this.slowAtt : this.slowRel;
      this.slow = k * this.slow + (1 - k) * det;

      let clickTarget = 0;
      if (clickReduction > 0) {
        const ref = (this.slow > FLOOR ? this.slow : FLOOR) * thr;
        if (this.fast > ref) {
          // 2 dB of reduction per dB of crest over threshold: decisive on clicks.
          clickTarget = 40 * Math.log10(this.fast / ref);
          if (clickTarget > clickReduction) clickTarget = clickReduction;
        }
      }
      if (clickTarget >= this.clickGr) {
        this.clickGr = clickTarget + this.grAtt * (this.clickGr - clickTarget);
        this.hold = this.holdSamples;
      } else if (this.hold > 0) {
        this.hold--;
      } else {
        this.clickGr = clickTarget + this.grRel * (this.clickGr - clickTarget);
      }

      // 3) Sibilance detector: 5–9 kHz power relative to full-band power.
      const s = this.sibLp.process(this.sibHp.process(mono));
      const pc = this.powCoef;
      this.sibPow = pc * this.sibPow + (1 - pc) * s * s;
      this.fullPow = pc * this.fullPow + (1 - pc) * mono * mono;
      let sibTarget = 0;
      if (deEss > 0 && this.fullPow > POW_GATE) {
        const over = 10 * Math.log10(this.sibPow / this.fullPow + 1e-12) - deEssThreshold;
        if (over > 0) sibTarget = over < deEss ? over : deEss;
      }
      k = sibTarget > this.sibGr ? this.sibAtt : this.sibRel;
      this.sibGr = sibTarget + k * (this.sibGr - sibTarget);

      // 4) Plosive detector: the low end jumps suddenly (not a sustained bass
      //    line) AND outweighs the voice band (not a deep voice).
      const as = monoSub < 0 ? -monoSub : monoSub;
      k = as > this.subFast ? this.subFastAtt : this.subFastRel;
      this.subFast = k * this.subFast + (1 - k) * as;
      k = as > this.subSlow ? this.subSlowAtt : this.subSlowRel;
      this.subSlow = k * this.subSlow + (1 - k) * as;
      this.subPow = pc * this.subPow + (1 - pc) * monoSub * monoSub;
      this.bodyPow = pc * this.bodyPow + (1 - pc) * monoBody * monoBody;

      let popTarget = 0;
      if (popReduction > 0 && this.subPow > POW_GATE && this.subFast > this.subSlow * POP_CREST) {
        const over = 10 * Math.log10(this.subPow / (this.bodyPow + 1e-12)) - popThrDb;
        if (over > 0) popTarget = Math.min(popReduction, over * 1.5);
      }
      if (popTarget >= this.popGr) {
        this.popGr = popTarget + this.popAtt * (this.popGr - popTarget);
        this.popHold = this.popHoldSamples;
      } else if (this.popHold > 0) {
        this.popHold--;
      } else {
        this.popGr = popTarget + this.popRel * (this.popGr - popTarget);
      }
      const burstTarget = popTarget * POP_BODY_SHARE;
      if (burstTarget >= this.burstGr) {
        this.burstGr = burstTarget + this.popAtt * (this.burstGr - burstTarget);
        this.burstHold = this.burstHoldSamples;
      } else if (this.burstHold > 0) {
        this.burstHold--;
      } else {
        this.burstGr = burstTarget + this.burstRel * (this.burstGr - burstTarget);
      }

      // 5) Apply to the delayed bands.
      const crispGr = this.clickGr > this.sibGr ? this.clickGr : this.sibGr;
      const gHi = crispGr > 1e-4 ? Math.pow(10, -crispGr / 20) : 1;
      const gSub = this.popGr > 1e-4 ? Math.pow(10, -this.popGr / 20) : 1;
      const gBody = this.burstGr > 1e-4 ? Math.pow(10, -this.burstGr / 20) : 1;
      const gr = crispGr > this.popGr ? crispGr : this.popGr;
      if (gr > maxGr) maxGr = gr;

      const w = this.w;
      for (let c = 0; c < C; c++) {
        const sb = this.subBuf[c], bb = this.bodyBuf[c], hb = this.hiBuf[c];
        const y = sb[w] * gSub + bb[w] * gBody + hb[w] * gHi;
        sb[w] = this.tmpSub[c];
        bb[w] = this.tmpBody[c];
        hb[w] = this.tmpHi[c];
        output[c][i] = y;
      }
      this.w = w + 1 === L ? 0 : w + 1;
    }
    return maxGr;
  }
}
