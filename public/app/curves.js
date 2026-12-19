// Waveshaper curves for the saturation stage.

/**
 * Input range the curve covers. A WaveShaperNode flat-clips anything outside
 * ±1, so the engine scales the signal down by this factor before the shaper
 * and the curve is drawn over ±SAT_RANGE: hot peaks (a loud "P" after
 * compressor make-up) bend smoothly into tanh instead of hard-clipping.
 */
export const SAT_RANGE = 4; // +12 dB of headroom

/**
 * tanh saturation with unity small-signal gain: f(x) = tanh(d·(x+b)) / d,
 * sampled for true input x ∈ [-range, range].
 * `asym` (0..1) offsets the curve to add even harmonics (tube-ish); the DC
 * this creates is removed by a high-pass after the shaper.
 */
export function saturationCurve(drive, asym = 0, { n = 8192, range = SAT_RANGE } = {}) {
  const d = Math.max(0.01, drive);
  const b = Math.max(0, Math.min(1, asym)) * 0.5;
  const off = Math.tanh(d * b);
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * range;
    curve[i] = (Math.tanh(d * (x + b)) - off) / d;
  }
  return curve;
}

/**
 * Make-up gain that keeps speech loudness constant through the curve, so
 * turning up drive changes the texture, not the level. Speech amplitudes are
 * modelled as Laplacian at `rms` (default -20 dBFS); the gain is the RMS
 * ratio in/out of the curve (DC removed, as the DC blocker does).
 */
export function saturationMakeup(drive, asym = 0, rms = 0.1, steps = 800) {
  const d = Math.max(0.01, drive);
  const bias = Math.max(0, Math.min(1, asym)) * 0.5;
  const off = Math.tanh(d * bias);
  const b = rms / Math.SQRT2; // Laplacian scale for this RMS
  let wSum = 0, xx = 0, ff = 0, fm = 0;
  for (let i = -steps; i <= steps; i++) {
    const x = i / steps; // the curve's input range [-1, 1]
    const w = Math.exp(-Math.abs(x) / b);
    const f = (Math.tanh(d * (x + bias)) - off) / d;
    wSum += w; xx += w * x * x; ff += w * f * f; fm += w * f;
  }
  const mean = fm / wSum;
  const outVar = ff / wSum - mean * mean;
  return Math.sqrt((xx / wSum) / Math.max(outVar, 1e-12));
}
