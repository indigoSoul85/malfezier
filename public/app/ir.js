// Generated impulse response for the Smear stage: decaying, darkened,
// decorrelated stereo noise. No audio files needed.

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {number} sampleRate
 * @param {number} seconds  decay time to -60 dB
 * @param {{channels?:number, seed?:number, dampHz?:number}} [opts]
 * @returns {Float32Array[]} one IR per channel, unity gain in the voice band
 */
export function smearIR(sampleRate, seconds, { channels = 2, seed = 7, dampHz = 4500 } = {}) {
  const len = Math.max(64, Math.round(seconds * sampleRate));
  const tau = seconds / 6.9; // e^-6.9 ≈ -60 dB
  const damp = Math.exp((-2 * Math.PI * dampHz) / sampleRate);
  const fadeIn = Math.round(0.002 * sampleRate);
  const out = [];
  for (let c = 0; c < channels; c++) {
    const rnd = mulberry32(seed + c * 101);
    const ir = new Float32Array(len);
    // 1) Decaying white noise, normalized to unit energy (unity gain overall)…
    let energy = 0;
    for (let i = 0; i < len; i++) {
      const env = Math.exp(-i / sampleRate / tau) * (i < fadeIn ? i / fadeIn : 1);
      ir[i] = (rnd() * 2 - 1) * env;
      energy += ir[i] * ir[i];
    }
    const k = 1 / Math.sqrt(energy || 1);
    // 2) …then darkened. The one-pole has unity DC gain, so the voice band
    //    stays at unity and only the top end is absorbed, like a real room.
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp = damp * lp + (1 - damp) * ir[i] * k;
      ir[i] = lp;
    }
    out.push(ir);
  }
  return out;
}
