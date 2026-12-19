// Shared helpers for DSP tests.
import { LR4, Biquad } from '../public/dsp/biquad.js';

export { makeMouthyClip } from '../public/app/testclip.js';

export const db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
export const idx = (fs, t) => Math.max(0, Math.round(t * fs));

/** Run a block processor the way an AudioWorklet would (128-sample quanta). */
export function runBlocks(channels, fn, block = 128) {
  const n = channels[0].length;
  const out = channels.map(() => new Float32Array(n));
  for (let off = 0; off < n; off += block) {
    const len = Math.min(block, n - off);
    const inV = channels.map((ch) => ch.subarray(off, off + len));
    const outV = out.map((ch) => ch.subarray(off, off + len));
    fn(inV, outV, len);
  }
  return out;
}

export function rms(buf, a = 0, b = buf.length) {
  let s = 0;
  for (let i = a; i < b; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

export function peak(buf, a = 0, b = buf.length) {
  let p = 0;
  for (let i = a; i < b; i++) p = Math.max(p, Math.abs(buf[i]));
  return p;
}

/** High band above `fc` (LR4), used to measure clicks / sibilance. */
export function highBand(buf, fs, fc = 3000) {
  return new LR4('highpass', fc, fs).processBlock(buf);
}

/** One-octave band power (dB) around `fc`, for spectral-slope checks. */
export function octavePowerDb(buf, fs, fc) {
  const bp1 = new Biquad('bandpass', fc, 1.41, 0, fs);
  const bp2 = new Biquad('bandpass', fc, 1.41, 0, fs);
  let s = 0;
  const skip = Math.round(0.1 * fs);
  for (let i = 0; i < buf.length; i++) {
    const y = bp2.process(bp1.process(buf[i]));
    if (i >= skip) s += y * y;
  }
  return 10 * Math.log10(s / (buf.length - skip));
}

export function sine(fs, freq, seconds, amp = 0.5) {
  const n = Math.round(fs * seconds);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / fs);
  return out;
}
