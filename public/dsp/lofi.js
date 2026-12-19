// Lo-fi: bit-depth reduction + sample-and-hold rate reduction.
// Pure JS, shared by the worklet and node tests.

export const LOFI_DEFAULTS = Object.freeze({ bits: 16, rate: 48000 });

/** Mid-tread quantizer with exactly 2^bits levels (silence stays silent). */
export function quantize(x, q) {
  let v = Math.round(x * q);
  if (v > q - 1) v = q - 1;
  else if (v < -q) v = -q;
  return v / q;
}

export class LoFi {
  constructor({ sampleRate = 48000, channels = 2 } = {}) {
    this.fs = sampleRate;
    this.channels = channels;
    this.phase = 1; // capture on the first sample
    this.held = new Float64Array(channels);
  }

  process(input, output, n, bits = 16, rate = this.fs) {
    const C = Math.min(this.channels, output.length);
    const inC = input.length;
    const quant = bits < 15.99;
    const q = Math.pow(2, Math.max(1, bits) - 1);
    const inc = rate / this.fs;

    if (inc >= 1) {
      for (let c = 0; c < C; c++) {
        const src = inC ? input[c < inC ? c : 0] : null;
        const dst = output[c];
        for (let i = 0; i < n; i++) {
          const x = src ? src[i] : 0;
          dst[i] = quant ? quantize(x, q) : x;
        }
      }
      this.phase = 1;
      return;
    }

    for (let i = 0; i < n; i++) {
      this.phase += inc;
      if (this.phase >= 1) {
        this.phase -= 1;
        for (let c = 0; c < C; c++) {
          const x = inC ? input[c < inC ? c : 0][i] : 0;
          this.held[c] = quant ? quantize(x, q) : x;
        }
      }
      for (let c = 0; c < C; c++) output[c][i] = this.held[c];
    }
  }
}
