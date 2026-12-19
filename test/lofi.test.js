import test from 'node:test';
import assert from 'node:assert/strict';
import { LoFi } from '../public/dsp/lofi.js';
import { runBlocks, sine } from './signals.js';

const FS = 48000;
const x = sine(FS, 440, 0.5, 0.8);

function render(bits, rate) {
  const lf = new LoFi({ sampleRate: FS, channels: 1 });
  return runBlocks([x], (i, o, n) => lf.process(i, o, n, bits, rate))[0];
}

test('16-bit at 48 kHz is bit-transparent', () => {
  const y = render(16, 48000);
  for (let i = 0; i < x.length; i++) assert.equal(y[i], x[i]);
});

test('4-bit quantization yields at most 16 distinct levels', () => {
  const levels = new Set(render(4, 48000));
  assert.ok(levels.size <= 16, `got ${levels.size} levels`);
  assert.ok(levels.size >= 12, `suspiciously few levels: ${levels.size}`);
});

test('silence stays silent when quantized (no DC offset)', () => {
  const lf = new LoFi({ sampleRate: FS, channels: 1 });
  const y = runBlocks([new Float32Array(1024)], (i, o, n) => lf.process(i, o, n, 4, 8000))[0];
  assert.ok(y.every((v) => v === 0));
});

test('4 kHz rate holds each sample for about 12 samples', () => {
  const y = render(16, 4000);
  const runs = [];
  let len = 1;
  for (let i = 1; i < y.length; i++) {
    if (y[i] === y[i - 1]) len++;
    else { runs.push(len); len = 1; }
  }
  const mean = runs.reduce((a, b) => a + b, 0) / runs.length;
  assert.ok(Math.abs(mean - 12) < 0.5, `mean run ${mean.toFixed(2)}`);
});
