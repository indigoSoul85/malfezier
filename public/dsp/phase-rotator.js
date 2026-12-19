// Phase rotator: a chain of all-pass filters, the trick broadcast voice
// processors use before their limiter.
//
// A voice's waveform is lopsided and spiky (each glottal pulse lines its
// harmonics up in phase), so its peaks sit far above its average level. A
// peak limiter can only raise the voice until those spikes touch the ceiling.
// All-pass filters leave every frequency's level exactly as it was but shift
// the low harmonics' timing a few milliseconds, which spreads the spikes out:
// the same voice, the same tone, with lower peaks, so it can be turned up
// further before anything has to be limited.

import { Biquad } from './biquad.js';

export const ROTATOR_DEFAULTS = Object.freeze({
  freq: 350, // Hz: centre of the all-pass sections (voice fundamentals + low harmonics)
  q: 0.5,
  sections: 4,
});

export class PhaseRotator {
  constructor({ sampleRate = 48000, channels = 2, ...opts } = {}) {
    const { freq, q, sections } = { ...ROTATOR_DEFAULTS, ...opts };
    this.chains = Array.from({ length: channels }, () =>
      Array.from({ length: sections }, () => new Biquad('allpass', freq, q, 0, sampleRate)),
    );
  }

  /**
   * @param {Float32Array[]} input  channel buffers (mono input is duplicated)
   * @param {Float32Array[]} output channel buffers (may be the same arrays as input)
   * @param {number} n samples
   */
  process(input, output, n) {
    const inC = input.length;
    const C = Math.min(this.chains.length, output.length);
    for (let c = 0; c < C; c++) {
      const src = inC ? input[c < inC ? c : 0] : null;
      const dst = output[c];
      const chain = this.chains[c];
      const S = chain.length;
      for (let i = 0; i < n; i++) {
        let v = src ? src[i] : 0;
        for (let s = 0; s < S; s++) v = chain[s].process(v);
        dst[i] = v;
      }
    }
  }
}
