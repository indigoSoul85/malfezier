// Thin AudioWorklet wrapper around the pure LoFi DSP.
import { LoFi, LOFI_DEFAULTS } from '../dsp/lofi.js';

class LoFiProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'bits', defaultValue: LOFI_DEFAULTS.bits, minValue: 1, maxValue: 16, automationRate: 'k-rate' },
      { name: 'rate', defaultValue: LOFI_DEFAULTS.rate, minValue: 500, maxValue: 192000, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.dsp = new LoFi({ sampleRate, channels: 2 });
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    this.dsp.process(inputs[0] || [], output, output[0].length, parameters.bits[0], parameters.rate[0]);
    return true;
  }
}

registerProcessor('lofi', LoFiProcessor);
