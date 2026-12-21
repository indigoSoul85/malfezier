import test from 'node:test';
import assert from 'node:assert/strict';
import { Intake } from '../public/dsp/intake.js';

/**
 * A capture device and speakers on their own clocks. The device sends 10 ms
 * packets of a tone, packet k arriving `late(k)` seconds after it is due; the
 * speakers ask for `burst` blocks of 128 at a time.
 *
 * The output is compared with the tone at the very positions the intake says
 * it read, so its small speed corrections don't count as errors; how far the
 * speed strays is reported separately.
 */
function run({ fs = 48000, rate = fs, ppm = 0, seconds = 20, from = 0.5, freq = 1000, late = () => 0, burst = 1, reserve } = {}) {
  const intake = new Intake({ sampleRate: fs, channels: 1, reserve });
  const size = Math.round(rate / 100);
  const real = rate * (1 + ppm * 1e-6); // the device's true speed
  const due = (k) => ((k + 1) * size) / real + late(k);
  const w = (2 * Math.PI * freq) / rate;
  const blocks = Math.floor((seconds * fs) / 128);
  const out = new Float32Array(blocks * 128);
  let sent = 0, err = 0, sig = 0, off = 0, least = Infinity, most = 0;
  for (let b = 0; b < blocks; b++) {
    const now = (Math.floor(b / burst) * burst * 128) / fs + 1e-4;
    for (; due(sent) <= now; sent++) {
      intake.push([Float32Array.from({ length: size }, (_, i) => 0.5 * Math.sin(w * (sent * size + i)))], rate);
    }
    const before = intake.at, steady = intake.playing && intake.gain === 1;
    const block = out.subarray(b * 128, b * 128 + 128);
    intake.process([block], 128);
    if ((b * 128) / fs < from || !steady || !intake.playing || intake.gain < 1) continue;
    const step = (intake.at - before) / 128;
    for (let i = 0; i < 128; i++) {
      const y = 0.5 * Math.sin(w * (before + i * step));
      err += (block[i] - y) ** 2;
      sig += y * y;
    }
    off = Math.max(off, Math.abs((step * fs) / rate - 1));
    least = Math.min(least, intake.reserve);
    most = Math.max(most, intake.reserve);
  }
  return { out, intake, errorDb: 10 * Math.log10(err / sig), off, least, most };
}

test('the reader is transparent: errors 95 dB down up to 19 kHz', () => {
  for (const freq of [100, 1000, 5000, 10000, 16000, 19000]) {
    const { errorDb, intake } = run({ freq, ppm: 60, seconds: 4 });
    assert.equal(intake.holes, 0);
    assert.ok(errorDb < -95, `${freq} Hz: ${errorDb.toFixed(1)} dB`);
  }
});

test('clocks up to 300 ppm apart: no holes, and the reserve stays put', () => {
  for (const ppm of [300, -300]) {
    const { intake, errorDb, off, least, most } = run({ ppm, seconds: 90, freq: 440 });
    assert.equal(intake.holes, 0, `${ppm} ppm`);
    assert.ok(errorDb < -90, `${ppm} ppm: ${errorDb.toFixed(1)} dB`);
    assert.ok(off < 0.001, `${ppm} ppm: speed off by ${(off * 1e6).toFixed(0)} ppm`); // under 2 cents
    assert.ok(least > 0.02 && most < 0.03, `${ppm} ppm: reserve ${least.toFixed(4)}–${most.toFixed(4)} s`);
  }
});

test('late packets: a packet later than the reserve makes one hole, not one every time', () => {
  // Every 50th packet is 30 ms late, and the ones behind it queue up.
  const due = (k) => (k % 50 === 0 ? 0.03 : k % 50 < 3 ? 0.03 - (k % 50) * 0.01 : 0);
  const { intake, off } = run({ late: due, seconds: 40, freq: 440 });
  assert.equal(intake.holes, 1);
  assert.ok(intake.target < 0.05, `holds ${(intake.target * 1000).toFixed(0)} ms`); // no more than it needs
  assert.ok(off < 0.003);
});

test('small lateness is covered from the start', () => {
  let s = 1;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const lateness = Array.from({ length: 4000 }, () => 0.01 * rnd());
  const { intake } = run({ late: (k) => lateness[k], seconds: 30, freq: 440 });
  assert.equal(intake.holes, 0);
});

test('speakers that ask for 20 or 40 ms at once are fine too', () => {
  for (const [burst, reserve] of [[8, 0.025], [15, 0.05]]) {
    const { intake, errorDb } = run({ burst, reserve, seconds: 30, freq: 440 });
    assert.ok(intake.holes <= 1, `${burst} blocks: ${intake.holes} holes`);
    assert.ok(errorDb < -90);
  }
});

test('when the source stops for a while it fades, then picks up again without a click', () => {
  const { intake, out } = run({ late: (k) => (k > 300 && k < 340 ? (340 - k) * 0.01 : 0), seconds: 8, freq: 200 });
  assert.equal(intake.holes, 1);
  let jump = 0;
  for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i] - out[i - 1]));
  assert.ok(jump < 0.02, `largest step ${jump.toFixed(3)}`); // the tone alone moves 0.013 per sample
  assert.ok(intake.target < 0.03, 'a stopped source is no reason to hold more');
});

test('a backlog is skipped instead of adding delay for good', () => {
  const intake = new Intake({ sampleRate: 48000, channels: 1 });
  const packet = [new Float32Array(480).fill(0.1)];
  for (let i = 0; i < 80; i++) intake.push(packet); // 0.8 s at once, as after a pause
  intake.process([new Float32Array(128)], 128);
  assert.ok(intake.reserve < 0.04, `${(intake.reserve * 1000).toFixed(0)} ms behind`);
});

test('another sample rate comes out at the right pitch and level', () => {
  for (const [rate, fs] of [[44100, 48000], [48000, 44100], [96000, 48000], [48000, 96000]]) {
    const { intake, errorDb } = run({ rate, fs, seconds: 6 });
    assert.equal(intake.holes, 0, `${rate} → ${fs}`);
    assert.ok(errorDb < -85, `${rate} → ${fs}: ${errorDb.toFixed(1)} dB`);
  }
});

test('mono packets reach both channels, and stereo stays stereo', () => {
  for (const packet of [[0.25], [0.25, -0.5]]) {
    const intake = new Intake({ sampleRate: 48000, channels: 2, reserve: 0.01 });
    const out = [new Float32Array(128), new Float32Array(128)];
    for (let i = 0; i < 20; i++) {
      intake.push(packet.map((v) => new Float32Array(480).fill(v)));
      for (let b = 0; b < 3; b++) intake.process(out, 128);
    }
    assert.ok(Math.abs(out[0][127] - packet[0]) < 1e-4);
    assert.ok(Math.abs(out[1][127] - (packet[1] ?? packet[0])) < 1e-4);
  }
});
