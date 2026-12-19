// Output stage: phase rotator (lower peaks, same sound) → look-ahead limiter.
import { Limiter } from '../dsp/limiter.js';
import { PhaseRotator } from '../dsp/phase-rotator.js';

const METER_EVERY = 4; // blocks (~11 ms at 48 kHz)

class LimiterProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    // rotate: 1 = phase rotator on (normal use); 0 lets the self-test look
    // at the waveform the earlier stages produce.
    return [{ name: 'rotate', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    this.rotator = new PhaseRotator({ sampleRate, channels: 2 });
    this.limiter = new Limiter({ sampleRate, channels: 2 });
    this.tmp = [new Float32Array(128), new Float32Array(128)];
    this.blocks = 0;
    this.peakGr = 0;
    this.port.postMessage({ type: 'latency', samples: this.limiter.latency });
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const input = inputs[0] || [];
    const n = output[0].length;
    if (this.tmp[0].length < n) this.tmp = [new Float32Array(n), new Float32Array(n)];
    let src = input;
    if (parameters.rotate[0] >= 0.5) {
      this.rotator.process(input, this.tmp, n);
      src = this.tmp;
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
}

registerProcessor('limiter', LimiterProcessor);
