// Thin AudioWorklet wrapper around the pure NoiseBed DSP.
// Input = program audio (sidechain for ducking); output = noise only.
import { NoiseBed, NOISE_COLORS } from '../dsp/noise.js';

class NoiseBedProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'level', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'duck', defaultValue: 0.7, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.dsp = new NoiseBed({ sampleRate, channels: 2, seed: (Math.random() * 0xffffffff) >>> 0 });
    this.color = 'pink';
    this.port.onmessage = (e) => {
      if (e.data?.type === 'color' && NOISE_COLORS.includes(e.data.color)) this.color = e.data.color;
    };
  }

  process(inputs, outputs, parameters) {
    const output = outputs[0];
    const sc = inputs[0] && inputs[0].length ? inputs[0] : null;
    this.dsp.process(sc, output, output[0].length, {
      color: this.color,
      level: parameters.level[0],
      duck: parameters.duck[0],
    });
    return true;
  }
}

registerProcessor('noise-bed', NoiseBedProcessor);
