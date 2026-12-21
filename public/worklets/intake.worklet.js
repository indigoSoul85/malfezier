// Thin AudioWorklet wrapper around the pure Intake DSP.
import { Intake } from '../dsp/intake.js';

class IntakeProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.dsp = new Intake({ sampleRate, reserve: processorOptions?.reserve });
    this.done = false;
    this.left = sampleRate;
    this.port.onmessage = ({ data }) => {
      if (data.packets) data.packets.onmessage = (e) => this.dsp.push(e.data.channels, e.data.rate);
      if (data.close) this.done = true;
    };
  }

  process(_, outputs) {
    const n = outputs[0][0].length;
    this.dsp.process(outputs[0], n);
    if ((this.left -= n) <= 0) {
      this.left += sampleRate;
      this.port.postMessage({ reserve: this.dsp.reserve, holes: this.dsp.holes });
    }
    return !this.done;
  }
}

registerProcessor('intake', IntakeProcessor);
