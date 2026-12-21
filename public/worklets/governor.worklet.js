// Thin AudioWorklet wrappers around the pure Governor and LevelMatch DSP.
import { Governor, LevelMatch } from '../dsp/governor.js';

/** In: the source. Out 0: the source at the design level. Out 1: 1/gain, mono. */
class GovernorProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.dsp = new Governor({ sampleRate });
  }

  process(inputs, outputs) {
    this.dsp.process(inputs[0] || [], outputs[0], outputs[1][0], outputs[0][0].length);
    return true;
  }
}

/** In 0: the softened sound. In 1: the governor's 1/gain. In 2: the original. */
class LevelMatchProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.dsp = new LevelMatch({ sampleRate, channels: 2 });
    this.port.onmessage = (e) => {
      if (e.data?.type === 'retune') this.dsp.retune();
    };
  }

  process(inputs, outputs) {
    const output = outputs[0];
    this.dsp.process(inputs[0], inputs[1][0], inputs[2], output, output[0].length);
    return true;
  }
}

registerProcessor('governor', GovernorProcessor);
registerProcessor('level-match', LevelMatchProcessor);
