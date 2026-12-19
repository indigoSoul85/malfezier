// Noise bed: a masking layer (white / pink / brown hiss or vinyl crackle).
// "Duck" makes it follow the program level, so it masks speech without
// hissing during silence. Pure JS, shared by the worklet and node tests.

import { timeCoef } from './envelope.js';

export const NOISE_COLORS = Object.freeze(['white', 'pink', 'brown', 'crackle']);

// Scale each color to roughly unit RMS so `level` means the same thing for all.
// (Measured: raw pink RMS ≈ 0.193, brown ≈ 0.2. Crackle is spiky, so it is
// scaled by ear rather than RMS.)
const NORM = { white: Math.sqrt(3), pink: 5.2, brown: 5.0, crackle: 4 };
const DUCK_REF = 0.05; // program envelope treated as "full" (about -26 dBFS)
const CRACKLE_PER_SEC = 14;

export class NoiseBed {
  constructor({ sampleRate = 48000, channels = 2, seed = 0x9e3779b9 } = {}) {
    this.fs = sampleRate;
    this.channels = channels;
    this.state = seed >>> 0 || 1;
    this.pink = Array.from({ length: channels }, () => new Float64Array(7));
    this.brown = new Float64Array(channels);
    this.env = 0;
    this.envAtt = timeCoef(0.01, sampleRate);
    this.envRel = timeCoef(0.3, sampleRate);
    this.gain = 0; // smoothed output gain
    this.gainCoef = timeCoef(0.02, sampleRate);
    this.crackle = 0;
    this.crackleDecay = timeCoef(0.00025, sampleRate);
    this.crackleProb = CRACKLE_PER_SEC / sampleRate;
  }

  /** xorshift32 → [0, 1) */
  rand01() {
    let x = this.state;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.state = x;
    return x / 4294967296;
  }

  white() {
    return this.rand01() * 2 - 1;
  }

  _pink(c, w) {
    const b = this.pink[c];
    // Paul Kellet's refined pink filter.
    b[0] = 0.99886 * b[0] + w * 0.0555179;
    b[1] = 0.99332 * b[1] + w * 0.0750759;
    b[2] = 0.969 * b[2] + w * 0.153852;
    b[3] = 0.8665 * b[3] + w * 0.3104856;
    b[4] = 0.55 * b[4] + w * 0.5329522;
    b[5] = -0.7616 * b[5] - w * 0.016898;
    const out = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362;
    b[6] = w * 0.115926;
    return out * 0.11;
  }

  _brown(c, w) {
    const v = (this.brown[c] + 0.02 * w) / 1.02;
    this.brown[c] = v;
    return v * 3.5;
  }

  /**
   * @param {Float32Array[]|null} sidechain program audio used for ducking
   * @param {Float32Array[]} output
   * @param {number} n
   * @param {{color?:string, level?:number, duck?:number}} p level is linear RMS
   */
  process(sidechain, output, n, { color = 'pink', level = 0, duck = 0 } = {}) {
    const C = Math.min(this.channels, output.length);
    const scC = sidechain ? sidechain.length : 0;
    const norm = NORM[color] ?? 1;
    const gc = this.gainCoef;

    for (let i = 0; i < n; i++) {
      // Program envelope (mono, peak follower).
      let a = 0;
      for (let c = 0; c < scC; c++) {
        const v = sidechain[c][i];
        a += v < 0 ? -v : v;
      }
      if (scC) a /= scC;
      const k = a > this.env ? this.envAtt : this.envRel;
      this.env = k * this.env + (1 - k) * a;

      const follow = this.env >= DUCK_REF ? 1 : this.env / DUCK_REF;
      const target = level * ((1 - duck) + duck * follow);
      this.gain = target + gc * (this.gain - target);

      if (color === 'crackle') {
        if (this.rand01() < this.crackleProb) {
          const r = this.rand01();
          this.crackle = (this.rand01() < 0.5 ? -1 : 1) * (0.15 + 0.85 * r * r * r);
        } else {
          this.crackle *= this.crackleDecay;
        }
      }

      for (let c = 0; c < C; c++) {
        const w = this.white();
        let s;
        switch (color) {
          case 'pink': s = this._pink(c, w); break;
          case 'brown': s = this._brown(c, w); break;
          case 'crackle': s = this.crackle * (0.5 + 0.5 * Math.abs(w)) + this._pink(c, w) * 0.06; break;
          default: s = w;
        }
        output[c][i] = s * norm * this.gain;
      }
    }
  }
}
