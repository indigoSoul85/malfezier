// Thin AudioWorklet wrapper around the pure MouthTamer DSP.
import { MouthTamer, MOUTH_DEFAULTS } from '../dsp/mouth-tamer.js';

const METER_EVERY = 12; // blocks (~32 ms at 48 kHz)

class MouthTamerProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = 'k-rate';
    return [
      { name: 'crossover', defaultValue: MOUTH_DEFAULTS.crossover, minValue: 1000, maxValue: 8000, automationRate: k },
      { name: 'clickReduction', defaultValue: MOUTH_DEFAULTS.clickReduction, minValue: 0, maxValue: 36, automationRate: k },
      { name: 'sensitivity', defaultValue: MOUTH_DEFAULTS.sensitivity, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'popReduction', defaultValue: MOUTH_DEFAULTS.popReduction, minValue: 0, maxValue: 36, automationRate: k },
      { name: 'popSensitivity', defaultValue: MOUTH_DEFAULTS.popSensitivity, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'deEss', defaultValue: MOUTH_DEFAULTS.deEss, minValue: 0, maxValue: 30, automationRate: k },
      { name: 'deEssThreshold', defaultValue: MOUTH_DEFAULTS.deEssThreshold, minValue: -40, maxValue: 0, automationRate: k },
    ];
  }

  constructor() {
    super();
    this.dsp = new MouthTamer({ sampleRate, channels: 2 });
    this.blocks = 0;
    this.peakGr = 0;
    this.port.postMessage({ type: 'latency', samples: this.dsp.latency });
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const input = inputs[0] || [];
    this.dsp.setParams({
      crossover: parameters.crossover[0],
      clickReduction: parameters.clickReduction[0],
      sensitivity: parameters.sensitivity[0],
      popReduction: parameters.popReduction[0],
      popSensitivity: parameters.popSensitivity[0],
      deEss: parameters.deEss[0],
      deEssThreshold: parameters.deEssThreshold[0],
    });
    const gr = this.dsp.process(input, output, output[0].length);
    if (gr > this.peakGr) this.peakGr = gr;
    if (++this.blocks >= METER_EVERY) {
      this.port.postMessage({ type: 'gr', db: this.peakGr });
      this.blocks = 0;
      this.peakGr = 0;
    }
    return true;
  }
}

registerProcessor('mouth-tamer', MouthTamerProcessor);
