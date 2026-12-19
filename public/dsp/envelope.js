// Envelope helpers. Pure JS, shared by worklets and tests.

/** One-pole smoothing coefficient for a time constant in seconds. */
export function timeCoef(seconds, sampleRate) {
  return seconds <= 0 ? 0 : Math.exp(-1 / (seconds * sampleRate));
}

export const dbToLin = (db) => Math.pow(10, db / 20);
export const linToDb = (x) => 20 * Math.log10(Math.max(x, 1e-12));

/** Peak follower with separate attack/release. */
export class EnvelopeFollower {
  constructor(attackSec, releaseSec, sampleRate) {
    this.att = timeCoef(attackSec, sampleRate);
    this.rel = timeCoef(releaseSec, sampleRate);
    this.env = 0;
  }

  process(x) {
    const a = x < 0 ? -x : x;
    const c = a > this.env ? this.att : this.rel;
    this.env = c * this.env + (1 - c) * a;
    return this.env;
  }
}
