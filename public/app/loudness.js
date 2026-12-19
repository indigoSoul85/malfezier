// Loudness compensation for band-limiting, so narrowing the band (Telephone,
// Walkie-Talkie) changes the *character* without just making things quieter.
// Pure JS, unit-tested in node.

// Approximate long-term average speech spectrum: 1/3-octave band levels, dB.
const LTASS = [
  [63, -18], [125, -6], [250, -1], [500, 0], [1000, -5],
  [2000, -11], [4000, -17], [8000, -23], [16000, -32],
];

function ltassDb(f) {
  if (f <= LTASS[0][0]) return LTASS[0][1];
  for (let i = 1; i < LTASS.length; i++) {
    const [f1, d1] = LTASS[i];
    if (f <= f1) {
      const [f0, d0] = LTASS[i - 1];
      const t = Math.log(f / f0) / Math.log(f1 / f0);
      return d0 + (d1 - d0) * t;
    }
  }
  return LTASS[LTASS.length - 1][1];
}

/** |H|² of a 4th-order Butterworth low/high-pass. */
const butter4 = (f, fc, high) => {
  const r = high ? fc / f : f / fc;
  return 1 / (1 + r ** 8);
};

// Log-spaced analysis points, 1/12 octave from 40 Hz to 20 kHz.
const FREQS = Array.from({ length: Math.round(12 * Math.log2(20000 / 40)) + 1 }, (_, i) => 40 * 2 ** (i / 12));
const WEIGHTS = FREQS.map((f) => 10 ** (ltassDb(f) / 10));
const TOTAL = WEIGHTS.reduce((a, b) => a + b, 0);

/** Fraction of typical speech energy (dB, ≤ 0) that survives the band limits. */
export function bandLimitLossDb(hp, lp) {
  let kept = 0;
  for (let i = 0; i < FREQS.length; i++) {
    kept += WEIGHTS[i] * butter4(FREQS[i], hp, true) * butter4(FREQS[i], lp, false);
  }
  return 10 * Math.log10(Math.max(kept, 1e-9) / TOTAL);
}

/**
 * Make-up gain (dB) for a high-pass at `hp` and low-pass at `lp`. Gives back
 * `share` of the lost energy, capped, because a narrow band at the same RMS
 * already sounds louder (it sits where the ear is most sensitive).
 */
export function bandLimitMakeupDb(hp, lp, { share = 0.75, cap = 12 } = {}) {
  return Math.min(cap, -bandLimitLossDb(hp, lp) * share);
}
