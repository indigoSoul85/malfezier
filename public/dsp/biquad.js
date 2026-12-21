// RBJ "Audio EQ Cookbook" biquad, transposed direct form II.
// Pure JS (no Web Audio): shared by AudioWorklets and node tests.

export class Biquad {
  constructor(type = 'lowpass', freq = 1000, q = Math.SQRT1_2, gainDb = 0, sampleRate = 48000) {
    this.z1 = 0;
    this.z2 = 0;
    this.set(type, freq, q, gainDb, sampleRate);
  }

  set(type = this.type, freq = this.freq, q = this.q, gainDb = this.gainDb, sampleRate = this.fs) {
    this.type = type;
    this.freq = freq;
    this.q = q;
    this.gainDb = gainDb;
    this.fs = sampleRate;

    const f = Math.min(Math.max(freq, 1), sampleRate * 0.49);
    const w0 = (2 * Math.PI * f) / sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * q);
    const A = Math.pow(10, gainDb / 40);
    let b0, b1, b2, a0, a1, a2;

    switch (type) {
      case 'lowpass':
        b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'highpass':
        b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'bandpass': // constant 0 dB peak gain
        b0 = alpha; b1 = 0; b2 = -alpha;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'allpass': // flat magnitude; with Q = 1/√2 it equals an LR4 low+high sum
        b0 = 1 - alpha; b1 = -2 * cos; b2 = 1 + alpha;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'peaking':
        b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
        break;
      case 'highshelf': {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * (A + 1 + (A - 1) * cos + s); b1 = -2 * A * (A - 1 + (A + 1) * cos); b2 = A * (A + 1 + (A - 1) * cos - s);
        a0 = A + 1 - (A - 1) * cos + s; a1 = 2 * (A - 1 - (A + 1) * cos); a2 = A + 1 - (A - 1) * cos - s;
        break;
      }
      default:
        throw new Error(`Unknown biquad type: ${type}`);
    }

    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }

  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }

  processBlock(input, output = new Float32Array(input.length)) {
    for (let i = 0; i < input.length; i++) output[i] = this.process(input[i]);
    return output;
  }

  reset() {
    this.z1 = 0;
    this.z2 = 0;
  }

  /** Analytic magnitude response (linear) at `freq` Hz. */
  magnitudeAt(freq) {
    const w = (2 * Math.PI * freq) / this.fs;
    const cos1 = Math.cos(w), sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w), sin2 = Math.sin(2 * w);
    const nr = this.b0 + this.b1 * cos1 + this.b2 * cos2;
    const ni = -(this.b1 * sin1 + this.b2 * sin2);
    const dr = 1 + this.a1 * cos1 + this.a2 * cos2;
    const di = -(this.a1 * sin1 + this.a2 * sin2);
    return Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
  }
}

/** Two cascaded Butterworth sections = 4th-order Linkwitz-Riley (LR4) band. */
export class LR4 {
  constructor(type, freq, sampleRate) {
    this.a = new Biquad(type, freq, Math.SQRT1_2, 0, sampleRate);
    this.b = new Biquad(type, freq, Math.SQRT1_2, 0, sampleRate);
  }

  setFreq(freq) {
    this.a.set(undefined, freq);
    this.b.set(undefined, freq);
  }

  process(x) {
    return this.b.process(this.a.process(x));
  }

  processBlock(input, output = new Float32Array(input.length)) {
    for (let i = 0; i < input.length; i++) output[i] = this.process(input[i]);
    return output;
  }
}
