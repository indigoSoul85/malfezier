// Synthetic "mouthy" speech for previews and tests: voiced vowels, lip
// smacks / saliva clicks, and sibilants, at known times. No Web Audio
// dependency, so node tests use exactly the same signal as the browser.

import { Biquad } from '../dsp/biquad.js';

const VOICED = [[0.2, 1.1], [1.6, 2.5], [3.0, 3.8], [4.0, 4.7], [4.87, 5.4]];
const SIBILANTS = [[1.25, 1.4], [2.62, 2.77]];
const CLICKS = [0.45, 0.85, 1.52, 1.95, 2.3, 2.9, 3.35];
const PLOSIVES = [3.93, 4.8]; // a "P" just before the next vowel
const CLICK_LEN = 0.0015; // seconds
const PLOSIVE_LEN = 0.07; // seconds

function mulberry32(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fade(i, len, edge) {
  if (i < edge) return 0.5 - 0.5 * Math.cos((Math.PI * i) / edge);
  if (i > len - edge) return 0.5 - 0.5 * Math.cos((Math.PI * (len - i)) / edge);
  return 1;
}

function scaleToRms(buf, target) {
  let s = 0;
  for (const v of buf) s += v * v;
  const rms = Math.sqrt(s / buf.length) || 1;
  const k = target / rms;
  for (let i = 0; i < buf.length; i++) buf[i] *= k;
}

function vowel(fs, seconds, pitch = 140) {
  const n = Math.round(seconds * fs);
  const out = new Float32Array(n);
  const formants = [[700, 140, 1.0], [1200, 200, 0.6], [2600, 320, 0.35]];
  const harmonics = Math.floor(3920 / pitch); // up to ~4 kHz
  const phases = new Float64Array(harmonics + 1);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const f0 = pitch + (pitch / 70) * Math.sin(2 * Math.PI * 5 * t);
    let s = 0;
    for (let k = 1; k <= harmonics; k++) {
      const fk = k * f0;
      let g = 0.15;
      for (const [F, B, A] of formants) g += A / (1 + ((fk - F) / B) ** 2);
      phases[k] += (2 * Math.PI * fk) / fs;
      s += (g / Math.pow(k, 0.7)) * Math.sin(phases[k]);
    }
    out[i] = s * fade(i, n, Math.round(0.03 * fs));
  }
  scaleToRms(out, 0.08); // about -22 dBFS
  return out;
}

function click(fs, rnd) {
  const n = Math.round(CLICK_LEN * fs);
  const hp = new Biquad('highpass', 2000, Math.SQRT1_2, 0, fs);
  const out = new Float32Array(n + Math.round(0.002 * fs));
  for (let i = 0; i < out.length; i++) {
    const w = i < n ? (rnd() * 2 - 1) * Math.exp(-i / (0.0004 * fs)) : 0;
    out[i] = hp.process(w);
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < out.length; i++) out[i] *= 0.25 / peak;
  return out;
}

function sibilant(fs, seconds, rnd) {
  const n = Math.round(seconds * fs);
  const f = [
    new Biquad('highpass', 5000, Math.SQRT1_2, 0, fs),
    new Biquad('highpass', 5000, Math.SQRT1_2, 0, fs),
    new Biquad('lowpass', 9000, Math.SQRT1_2, 0, fs),
    new Biquad('lowpass', 9000, Math.SQRT1_2, 0, fs),
  ];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = rnd() * 2 - 1;
    for (const b of f) v = b.process(v);
    out[i] = v;
  }
  scaleToRms(out, 0.06);
  const edge = Math.round(0.015 * fs);
  for (let i = 0; i < n; i++) out[i] *= fade(i, n, edge);
  return out;
}

/**
 * A plosive "P": the air blast hits the capsule as a big low-frequency thump
 * (a damped ~60 Hz swing), and the lips' release adds a short burst in the
 * voice band.
 */
function plosive(fs, rnd) {
  const n = Math.round(PLOSIVE_LEN * fs);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    out[i] = 0.45 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t / 0.02) * Math.min(1, t / 0.002);
  }
  const f = [
    new Biquad('highpass', 400, Math.SQRT1_2, 0, fs),
    new Biquad('lowpass', 4000, Math.SQRT1_2, 0, fs),
  ];
  const start = Math.round(0.003 * fs);
  const len = Math.round(0.012 * fs);
  const burst = new Float32Array(len);
  let peak = 0;
  for (let i = 0; i < len; i++) {
    let v = (rnd() * 2 - 1) * Math.exp(-i / (0.004 * fs));
    for (const b of f) v = b.process(v);
    burst[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i < len; i++) out[start + i] += (burst[i] * 0.12) / peak;
  return out;
}

function mixInto(dst, src, atSec, fs) {
  const off = Math.round(atSec * fs);
  for (let i = 0; i < src.length && off + i < dst.length; i++) dst[off + i] += src[i];
}

/**
 * @returns {{sampleRate:number, channels:Float32Array[], events:{
 *   voiced:{start:number,end:number}[], clicks:{start:number,end:number}[],
 *   sibilants:{start:number,end:number}[], plosives:{start:number,end:number}[] }}}
 * @param {{sampleRate?:number, seconds?:number, seed?:number, pitch?:number}} [opts]
 *   pitch: the voice's fundamental in Hz (140 ≈ typical male, 95 = deep)
 */
export function makeMouthyClip({ sampleRate = 48000, seconds = 5.5, seed = 1, pitch = 140 } = {}) {
  const fs = sampleRate;
  const rnd = mulberry32(seed);
  const mono = new Float32Array(Math.round(seconds * fs));

  for (const [a, b] of VOICED) mixInto(mono, vowel(fs, b - a, pitch), a, fs);
  for (const [a, b] of SIBILANTS) mixInto(mono, sibilant(fs, b - a, rnd), a, fs);
  for (const t of CLICKS) mixInto(mono, click(fs, rnd), t, fs);
  for (const t of PLOSIVES) mixInto(mono, plosive(fs, rnd), t, fs);

  return {
    sampleRate: fs,
    channels: [mono, mono.slice()],
    events: {
      voiced: VOICED.map(([start, end]) => ({ start, end })),
      sibilants: SIBILANTS.map(([start, end]) => ({ start, end })),
      clicks: CLICKS.map((t) => ({ start: t, end: t + CLICK_LEN })),
      plosives: PLOSIVES.map((t) => ({ start: t, end: t + PLOSIVE_LEN })),
    },
  };
}

/** Encode channels as a 16-bit PCM WAV file. */
export function encodeWav(channels, sampleRate) {
  const C = channels.length;
  const n = channels[0].length;
  const bytes = 44 + n * C * 2;
  const buf = new ArrayBuffer(bytes);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, bytes - 8, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, C, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * C * 2, true);
  v.setUint16(32, C * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, n * C * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < C; c++) {
      const s = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }
  return new Uint8Array(buf);
}
