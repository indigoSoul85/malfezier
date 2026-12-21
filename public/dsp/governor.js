// Governor and level match: run the works at the level they were built for,
// then give the sound back at its own.
//
//   x ─► Governor × g ─► Mouth Tamer ─┬─► [other stages] ─► LevelMatch × 1/g × trim ─► y
//            │                        └──── delayed ──────────┘   ▲
//            └─► 1/g ────────────────────── delayed ──────────────┘
//
// The compressor, saturation, lo-fi stage and noise bed all react to level,
// and the presets were tuned on a voice around −22 dBFS. Without this, a
// louder source (mastered audio is often 10 dB hotter) drives them far past
// that: turning the source up 24 dB made the result only 10 dB louder, and the
// saturation distorted ten times as much. The top of the volume range was out
// of reach. With it, the dial does the same thing to every source, and the
// voice comes out as loud as it went in.
//
// Because the gain is undone afterwards, its accuracy only decides how hard
// the stages work, never how loud the result is.

import { Biquad } from './biquad.js';
import { timeCoef } from './envelope.js';

export const DESIGN_LEVEL_DB = -22; // dBFS: loud syllables of the voice the presets were tuned on
export const GOVERNOR_RANGE_DB = 24; // furthest the governor turns a source up or down
export const TRIM_RANGE_DB = 12; // furthest the level match corrects the stages' own gain

const TICK_S = 1 / 1500; // the slow maths runs 1500×/s; gains ramp in between
const SILENCE_DB = -70; // quieter than this is silence: hold everything
const PAUSE_DB = 25; // this far below the tracked level is a pause, not a quieter source
const PAUSE_SINK = 1; // dB/s the tracked level sinks while paused
const MEMORY_S = 5; // how long loud syllables are remembered once a source is known…
const FIRST_S = 0.4; // …and at first, so a new source is matched within a word or two
const SURGE_DB = 8; // a sudden sound this far above the tracked level is followed at once…
const SURGE_HZ = 150; // …but not the thump of a P: that is for the Mouth Tamer to take out

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const dbToGain = (db) => Math.pow(10, db / 20);

export class Governor {
  constructor({ sampleRate = 48000 } = {}) {
    this.tick = Math.max(8, Math.round(sampleRate * TICK_S));
    const dt = this.tick / sampleRate;
    this.powCoef = 1 - timeCoef(0.05, sampleRate);
    this.quickCoef = 1 - timeCoef(0.006, sampleRate);
    this.thumpless = [0, 1].map(() => new Biquad('highpass', SURGE_HZ, Math.SQRT1_2, 0, sampleRate));
    this.dt = dt;
    this.rise = 1 - Math.exp(-dt / 0.15); // follow the loud syllables…
    this.memory = FIRST_S; // s: …and forget them over this long
    this.forget = Math.exp(-dt / 2); // a pause of a few seconds makes the next sound a new source
    this.pow = 0; // power over ~50 ms, a syllable
    this.quick = 0; // …and over ~6 ms, to notice a surge
    this.level = DESIGN_LEVEL_DB; // dBFS: how loud this source is
    this.gain = 1;
    this.step = 0;
    this.left = this.tick;
  }

  /**
   * @param {Float32Array[]} input   channel buffers (mono input is duplicated)
   * @param {Float32Array[]} output  the source at the design level
   * @param {Float32Array}   restore 1/gain, sample by sample
   * @param {number} n samples
   */
  process(input, output, restore, n) {
    const inC = Math.min(input.length, 2);
    const C = output.length;
    for (let i = 0; i < n; i++) {
      let all = 0, top = 0; // the louder channel's power, whole and without the lows
      for (let c = 0; c < inC; c++) {
        const x = input[c][i];
        const y = this.thumpless[c].process(x);
        if (x * x > all) all = x * x;
        if (y * y > top) top = y * y;
      }
      this.pow += this.powCoef * (all - this.pow);
      this.quick += this.quickCoef * (top - this.quick);
      this.gain += this.step;
      for (let c = 0; c < C; c++) output[c][i] = inC ? input[c < inC ? c : 0][i] * this.gain : 0;
      restore[i] = 1 / this.gain;
      if (--this.left === 0) this._tick();
    }
  }

  _tick() {
    const now = 10 * Math.log10(this.pow + 1e-12);
    const over = now - this.level;
    if (now > SILENCE_DB && over > -PAUSE_DB) {
      this.memory = Math.min(MEMORY_S, this.memory + this.dt);
      this.level += over * (over > 0 ? this.rise : this.dt / this.memory);
    } else {
      this.memory = Math.max(FIRST_S, this.memory * this.forget);
      if (now > SILENCE_DB) this.level -= PAUSE_SINK * this.dt;
    }
    // A sudden loud passage can't wait for the average.
    const surge = 10 * Math.log10(this.quick + 1e-12) - SURGE_DB;
    this.level = clamp(Math.max(this.level, surge), DESIGN_LEVEL_DB - GOVERNOR_RANGE_DB, DESIGN_LEVEL_DB + GOVERNOR_RANGE_DB);
    this.step = (dbToGain(DESIGN_LEVEL_DB - this.level) - this.gain) / this.tick;
    this.left = this.tick;
  }
}

/** ITU-R BS.1770 K-weighting: levels the way the ear hears them. */
export class KWeight {
  constructor(sampleRate) {
    this.shelf = new Biquad('highshelf', 1499, 0.7072, 4, sampleRate);
    this.highpass = new Biquad('highpass', 38, 0.5, 0, sampleRate);
  }

  process(x) {
    return this.highpass.process(this.shelf.process(x));
  }
}

const AVERAGE_S = 3; // loudness is compared over this much sound (silence doesn't count)
const RETUNE_S = 0.4; // after a setting or the source changes, start over from this much
const RETUNE_DB = 4; // the governor moving this far means the source changed

export class LevelMatch {
  constructor({ sampleRate = 48000, channels = 2 } = {}) {
    this.tick = Math.max(8, Math.round(sampleRate * TICK_S));
    this.dt = this.tick / sampleRate;
    this.kDry = Array.from({ length: channels }, () => new KWeight(sampleRate));
    this.kWet = Array.from({ length: channels }, () => new KWeight(sampleRate));
    this.nowCoef = 1 - Math.exp(-this.dt / 0.05);
    this.slew = 1 - Math.exp(-this.dt / 0.1);
    this.forget = Math.exp(-this.dt / 2);
    this.now = 0; // power going into the stages, right now
    this.dry = 1e-5; // average power going into the stages…
    this.wet = 1e-5; // …and coming out of them
    this.seconds = 0.2; // how much sound those averages cover
    this.sumDry = 0;
    this.sumWet = 0;
    this.restore = 1; // the governor's 1/gain when the averages were started
    this.trim = 1;
    this.step = 0;
    this.left = this.tick;
  }

  /** The stages changed, or what they are fed: settle on the new loudness quickly. */
  retune() {
    this.seconds = Math.min(this.seconds, RETUNE_S);
  }

  /**
   * @param {Float32Array[]} wet     the stages' output
   * @param {Float32Array}   restore the governor's 1/gain, delayed like `wet`
   * @param {Float32Array[]} dry     what the stages were given, delayed like `wet`
   * @param {Float32Array[]} output  the stages' output at the source's own loudness
   * @param {number} n samples
   */
  process(wet, restore, dry, output, n) {
    const C = Math.min(this.kDry.length, output.length);
    const wC = wet.length, dC = dry.length;
    for (let i = 0; i < n; i++) {
      this.trim += this.step;
      for (let c = 0; c < C; c++) {
        const w = wC ? wet[c < wC ? c : 0][i] : 0;
        const kd = this.kDry[c].process(dC ? dry[c < dC ? c : 0][i] : 0);
        const kw = this.kWet[c].process(w);
        this.sumDry += kd * kd;
        this.sumWet += kw * kw;
        output[c][i] = restore ? w * restore[i] * this.trim : 0;
      }
      if (--this.left === 0) this._tick(restore ? restore[i] : 0);
    }
  }

  _tick(restore) {
    if (restore > 0 && Math.abs(20 * Math.log10(restore / this.restore)) > RETUNE_DB) {
      this.restore = restore;
      this.retune();
    }
    const d = this.sumDry / this.tick, w = this.sumWet / this.tick;
    this.now += this.nowCoef * (d - this.now);
    // Compare while there is sound. In a pause, keep the ratio but let go of
    // its size, so a much quieter source can take over in a while.
    if (this.now > Math.max(1e-7, this.dry * 0.01)) {
      this.seconds = Math.min(AVERAGE_S, this.seconds + this.dt / 2); // half speed: old sound is soon forgotten
      const c = this.dt / this.seconds;
      this.dry += (d - this.dry) * c;
      this.wet += (w - this.wet) * c;
    } else {
      this.dry *= this.forget;
      this.wet *= this.forget;
    }
    const most = dbToGain(TRIM_RANGE_DB);
    const want = clamp(Math.sqrt((this.dry + 1e-12) / (this.wet + 1e-12)), 1 / most, most);
    this.step = ((want - this.trim) * this.slew) / this.tick;
    this.left = this.tick;
    this.sumDry = this.sumWet = 0;
  }
}
