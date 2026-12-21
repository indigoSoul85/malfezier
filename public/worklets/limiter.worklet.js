// Output stage: phase rotator (lower peaks, same sound) → look-ahead limiter.
import { Limiter, LIMITER_DEFAULTS } from '../dsp/limiter.js';
import { PhaseRotator } from '../dsp/phase-rotator.js';

const METER_EVERY = 4; // blocks (~11 ms at 48 kHz)
const FADE_S = 0.03; // switching the phase rotator in or out

class LimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const flag = (name, defaultValue) => ({ name, defaultValue, minValue: 0, maxValue: 1, automationRate: 'k-rate' });
    return [
      // 1: phase rotator in. Only worth it when the sound is turned up.
      flag('rotate', 1),
      // 1: whatever already fits in full scale goes through untouched, sample
      //    for sample. 0: also keep the peaks between samples under the ceiling.
      flag('pure', 0),
    ];
  }

  constructor() {
    super();
    this.rotator = new PhaseRotator({ sampleRate, channels: 2 });
    this.limiter = new Limiter({ sampleRate, channels: 2 });
    this.tmp = [new Float32Array(128), new Float32Array(128)];
    this.mix = null; // 0: straight through … 1: rotated
    this.blocks = 0;
    this.peakGr = 0;
    this.port.postMessage({ type: 'latency', samples: this.limiter.latency });
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const input = inputs[0] || [];
    const n = output[0].length;
    if (this.tmp[0].length < n) this.tmp = [new Float32Array(n), new Float32Array(n)];

    const want = parameters.rotate[0] >= 0.5 ? 1 : 0;
    this.mix ??= want;
    this.rotator.process(input, this.tmp, n); // always running, so it can come in without a click
    let src = this.tmp;
    if (this.mix !== want || want === 0) src = this._blend(input, want, n);

    const pure = parameters.pure[0] >= 0.5;
    if (pure !== this.pure) {
      this.pure = pure;
      this.limiter.setParams(pure ? { ceilingDb: 0, truePeak: false } : { ceilingDb: LIMITER_DEFAULTS.ceilingDb, truePeak: true });
    }
    const gr = this.limiter.process(src, output, n);
    if (gr > this.peakGr) this.peakGr = gr;
    if (++this.blocks >= METER_EVERY) {
      this.port.postMessage({ type: 'gr', db: this.peakGr });
      this.blocks = 0;
      this.peakGr = 0;
    }
    return true;
  }

  /** Straight signal, or a short crossfade between it and the rotated one. */
  _blend(input, want, n) {
    if (this.mix === want) return input;
    const step = 1 / (FADE_S * sampleRate);
    let m = this.mix;
    for (let i = 0; i < n; i++) {
      m = want > m ? Math.min(want, m + step) : Math.max(want, m - step);
      for (let c = 0; c < 2; c++) {
        const x = input.length ? input[c < input.length ? c : 0][i] : 0;
        this.tmp[c][i] = x + m * (this.tmp[c][i] - x);
      }
    }
    this.mix = m;
    return this.tmp;
  }
}

registerProcessor('limiter', LimiterProcessor);
