// Intake: carries captured sound into the engine without holes.
//
// Captured sound arrives in 10 ms packets, sometimes late, and on the capture
// device's clock, which is never quite the speakers' clock. The browser's own
// source node keeps no reserve: a late packet becomes 10 ms of silence (heard
// as a tick), and one that finds the queue full is thrown away. The intake
// keeps a small reserve and reads it a few parts per million faster or slower,
// so the reserve stays the same size however far apart the clocks are.
//
//   packets ─► ring buffer ─► windowed-sinc reader at speed 1 ± ε ─► output
//                   └─► reserve, averaged ─► ε ──────┘

const HALF = 24; // the reader looks at this many samples on either side
const TAPS = 2 * HALF;
const PHASES = 256; // rows in its table, one per position between two samples
const KAISER = 11; // window shape: level to 20 kHz, with errors at least 97 dB down
const SETTLE_S = 8; // how gently the speed steers the reserve back to its target
const MAX_BEND = 0.003; // most the speed may change: 5 cents, too little to hear
const FADE_S = 0.004; // in and out around a hole, so it never clicks
const MARGIN_S = 0.005; // to spare when a packet is as late as the latest one so far
const MAX_RESERVE_S = 0.1; // the longest delay worth paying for a source that stutters
const BACKLOG_S = 0.1; // this much more than needed piled up while nobody listened: skip it

/** Windowed-sinc table: PHASES + 1 rows of TAPS, cut off at `cutoff` × Nyquist. */
function sincTable(cutoff) {
  const bessel = (x) => {
    let sum = 1, term = 1;
    for (let k = 1; k < 30; k++) sum += term *= (x / 2 / k) ** 2;
    return sum;
  };
  const table = new Float32Array((PHASES + 1) * TAPS);
  for (let p = 0; p <= PHASES; p++) {
    const row = table.subarray(p * TAPS, (p + 1) * TAPS);
    let sum = 0;
    for (let k = 0; k < TAPS; k++) {
      const t = k - (HALF - 1) - p / PHASES;
      const x = Math.PI * cutoff * t;
      sum += row[k] = (x === 0 ? 1 : Math.sin(x) / x) * bessel(KAISER * Math.sqrt(Math.max(0, 1 - (t / HALF) ** 2)));
    }
    for (let k = 0; k < TAPS; k++) row[k] /= sum;
  }
  return table;
}

export class Intake {
  /** @param {{sampleRate?:number, channels?:number, reserve?:number}} [opts] reserve in seconds */
  constructor({ sampleRate = 48000, channels = 2, reserve = 0.025 } = {}) {
    this.fs = sampleRate;
    this.channels = channels;
    this.target = reserve; // s: the reserve to keep, on average
    this.holes = 0; // times it ran out
    this.weights = new Float32Array(TAPS);
    this._setRate(sampleRate);
  }

  _setRate(rate) {
    this.rate = rate;
    this.table = sincTable(Math.min(1, this.fs / rate));
    this.size = 2 ** Math.ceil(Math.log2(rate)); // about a second, a power of two
    this.ring = Array.from({ length: this.channels }, () => new Float32Array(this.size));
    this.written = 0; // samples received, ever
    this.at = 0; // where the reader is, in the same count (fractional)
    this.packet = 0; // samples in the latest packet
    this.average = 0; // samples in reserve, averaged over a second
    this.blocks = 0; // …or over this many blocks, since the start
    this.playing = false;
    this.empty = -1; // samples of silence since the reserve ran out (−1: it didn't)
    this.gain = 0;
  }

  /** Seconds of sound held back, on average. */
  get reserve() {
    return this.average / this.rate;
  }

  /** Take in one packet (mono is duplicated). */
  push(packet, rate = this.fs) {
    if (rate !== this.rate) this._setRate(rate);
    // How far the reserve had dipped when this packet came decides how big it
    // has to be. (A source that really stopped is no reason to hold more.)
    const late = this.empty / this.fs;
    if (this.playing) this._hold((this.average - (this.written - this.at - HALF)) / rate);
    else if (late >= 0 && late < MAX_RESERVE_S) this._hold(this.reserve + late);
    this.empty = -1;

    const n = packet[0].length, mask = this.size - 1;
    for (let c = 0; c < this.channels; c++) {
      const src = packet[c < packet.length ? c : 0], ring = this.ring[c];
      for (let i = 0; i < n; i++) ring[(this.written + i) & mask] = src[i];
    }
    this.written += n;
    this.packet = n;
  }

  /** Hold enough for a reserve that dips this far (s) below its average. */
  _hold(dip) {
    this.target = Math.min(MAX_RESERVE_S, Math.max(this.target, dip + MARGIN_S));
  }

  /** Fill one block of output. */
  process(output, n) {
    const { rate, table, ring, weights } = this;
    const mask = this.size - 1;
    const C = Math.min(this.channels, output.length);
    let ready = this.written - this.at - HALF; // samples that can be read right now

    // Packets come all at once, so the reserve is fullest just after one.
    const full = Math.round(this.target * rate + this.packet / 2);
    if (!this.playing || ready > full + BACKLOG_S * rate) {
      if (ready < full || !this.packet) {
        for (let c = 0; c < output.length; c++) output[c].fill(0, 0, n);
        if (this.empty >= 0) this.empty += n;
        return;
      }
      this.at = this.written - HALF - full;
      ready = full;
      this.blocks = 0;
      this.playing = true;
      this.gain = 0;
    }

    this.blocks = Math.min(this.blocks + 1, this.fs / n);
    this.average += (ready - this.average) / this.blocks;
    const bend = (this.average / rate - this.target) / SETTLE_S;
    const step = (rate / this.fs) * (1 + Math.min(MAX_BEND, Math.max(-MAX_BEND, bend)));

    const fade = 1 / (FADE_S * this.fs);
    const last = Math.floor(ready / step); // samples until the reserve runs out
    for (let i = 0; i < n; i++) {
      if (i >= last) {
        for (let c = 0; c < C; c++) output[c].fill(0, i, n);
        this.playing = false;
        this.empty = n - i;
        this.holes++;
        return;
      }
      this.gain = Math.min(1, this.gain + fade, (last - i) * fade); // bow out over the last of it
      const base = Math.floor(this.at);
      const pos = (this.at - base) * PHASES;
      const row = Math.floor(pos) * TAPS, mix = pos - Math.floor(pos);
      for (let k = 0; k < TAPS; k++) weights[k] = table[row + k] + mix * (table[row + TAPS + k] - table[row + k]);
      const from = base - HALF + 1;
      for (let c = 0; c < C; c++) {
        const src = ring[c];
        let v = 0;
        for (let k = 0; k < TAPS; k++) v += src[(from + k) & mask] * weights[k];
        output[c][i] = v * this.gain;
      }
      this.at += step;
    }
  }
}
