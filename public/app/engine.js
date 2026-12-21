// The Malfezier audio graph. Works on any BaseAudioContext (live or Offline).
//
// input ─┬─► dry ───────────────────────────────────────────────────────────────────────────┐
//        └─► governor ► mouth ► comp ► sat ► lofi ─┬─► tone ► wobble ► smear ► match ► wet ─┤
//                                                  └─► noise ─┘                             ▼
//                                          mix ► volume ► phase rotator + limiter ► output
//
// The governor brings any source to the level the stages were tuned for, and
// the level match gives it back its own: the dial does the same thing to a
// quiet and a loud source, and neither the character nor the settings cost any
// of the volume range (see dsp/governor.js).
//
// The output stage (one AudioWorklet) is a 5 ms look-ahead limiter that keeps
// peaks under −0.3 dBFS without ever riding individual waveform cycles. When
// the volume is turned up past the original's level, all-pass filters first
// spread out the voice's spiky peaks to make room.
//
// Each stage has a processed path and a bypass path, crossfaded on toggle.
// Tone sits after the distortion stages so it band-limits the harmonics and
// hiss they add, the way a phone line or radio speaker would.

import { saturationCurve, saturationMakeup, SAT_RANGE } from './curves.js';
import { bandLimitMakeupDb } from './loudness.js';
import { LOOKAHEAD_MS } from '../dsp/mouth-tamer.js';
import { limiterLatency } from '../dsp/limiter.js';
import { smearIR } from './ir.js';

const RAMP = 0.015; // time constant for parameter changes (s)
const XFADE = 0.01; // time constant for bypass / stage crossfades (s), ~30 ms to settle
const WOBBLE_BASE = 0.006; // s, centre delay for the wobble LFO
// BiquadFilterNode reads Q in *dB* for lowpass/highpass (linear for peaking).
const qDb = (q) => 20 * Math.log10(q);
const BUTTER4_Q = [0.5412, 1.3066].map(qDb); // 4th-order Butterworth as two biquads
const LOFI_FULL_RATE = 47999; // lofi.rate at (or within rounding of) its maximum
const WORKLETS = ['governor', 'mouth-tamer', 'lofi', 'noise-bed', 'limiter'];
// Delays the browser's own nodes add without saying so (measured).
const COMP_DELAY = 0.006; // s: DynamicsCompressorNode's look-ahead
const SHAPER_DELAY = 192; // samples: WaveShaperNode's 4× oversampling filters

const dbToGain = (db) => Math.pow(10, db / 20);

// Web Audio's DynamicsCompressorNode applies its own make-up gain:
// (1 / curve(0 dBFS))^0.6. With a hard knee the curve at 0 dBFS is exactly
// T·(1 − 1/R) dB, so this is the boost we have to cancel to stay level-neutral.
const builtinMakeupDb = (threshold, ratio) => 0.6 * -threshold * (1 - 1 / ratio);
// The compressor's detector follows peaks, so make-up is referenced to a
// typical speech *peak* level: quieter material keeps its loudness, louder
// material ends up a little denser.
const COMP_REF_PEAK_DB = -12;
// At the governor's level a real voice peaks ~6 dB higher than the synthetic
// one the presets were tuned on (speech is spikier). The compressor and the
// saturation go by peaks, so they get that much more headroom.
const PEAK_ROOM_DB = 6;

export async function createEngine(ctx, { workletBase = new URL('../worklets/', import.meta.url) } = {}) {
  await Promise.all(WORKLETS.map((n) => ctx.audioWorklet.addModule(new URL(`${n}.worklet.js`, workletBase))));
  return new Engine(ctx);
}

class Engine {
  constructor(ctx) {
    this.ctx = ctx;
    this.live = typeof OfflineAudioContext === 'undefined' || !(ctx instanceof OfflineAudioContext);
    this.applied = {};
    this.bypassed = false;
    this.volumeDb = 0;
    this.mouthGr = 0;
    this.mouthLatency = Math.round((LOOKAHEAD_MS / 1000) * ctx.sampleRate);
    this.smearTimer = null;
    this.listeners = new Set();

    const gain = (v = 1) => new GainNode(ctx, { gain: v });
    const stereo = { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' };

    this.input = gain();
    this.preAnalyser = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0.75 });
    this.input.connect(this.preAnalyser);

    // --- Governor and level match, around all the stages --------------------
    this.governor = new AudioWorkletNode(ctx, 'governor', { numberOfOutputs: 2, outputChannelCount: [2, 1], ...stereo });
    this.match = new AudioWorkletNode(ctx, 'level-match', { numberOfInputs: 3, outputChannelCount: [2], ...stereo });
    // What the match needs has to arrive when the stages' output does.
    this.restoreDelay = new DelayNode(ctx, { maxDelayTime: 0.1 });
    this.referenceDelay = new DelayNode(ctx, { maxDelayTime: 0.1 });
    this.governor.connect(this.restoreDelay, 1).connect(this.match, 0, 1);
    this.referenceDelay.connect(this.match, 0, 2);

    // --- Mouth Tamer -----------------------------------------------------
    this.mouthNode = new AudioWorkletNode(ctx, 'mouth-tamer', { outputChannelCount: [2], ...stereo });
    this.mouthNode.port.onmessage = (e) => {
      if (e.data?.type === 'gr') {
        this.mouthGr = e.data.db;
        for (const fn of this.listeners) fn(e.data.db);
      } else if (e.data?.type === 'latency') {
        this.mouthLatency = e.data.samples;
      }
    };
    const mouth = this._stage(this.mouthNode, this.mouthNode);

    // --- Compressor --------------------------------------------------------
    // Fast attack so the onset of a hard consonant doesn't slip through and
    // then get the make-up gain on top.
    this.comp = new DynamicsCompressorNode(ctx, { threshold: -24, ratio: 3, knee: 0, attack: 0.0015, release: 0.18 });
    this.compMakeup = gain();
    this.comp.connect(this.compMakeup);
    const comp = this._stage(this.comp, this.compMakeup);

    // --- Saturation --------------------------------------------------------
    // Scale into the shaper's ±1 window; the curve covers ±SAT_RANGE.
    this.satPre = gain(1 / SAT_RANGE);
    this.shaper = new WaveShaperNode(ctx, { curve: saturationCurve(2, 0), oversample: '4x' });
    this.satMakeup = gain(saturationMakeup(2));
    this.dcBlock = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 12, Q: qDb(Math.SQRT1_2) });
    chain(this.satPre, this.shaper, this.satMakeup, this.dcBlock);
    const sat = this._stage(this.satPre, this.dcBlock);

    // --- Lo-fi -------------------------------------------------------------
    this.lofiNode = new AudioWorkletNode(ctx, 'lofi', { outputChannelCount: [2], ...stereo });
    const lofi = this._stage(this.lofiNode, this.lofiNode);

    // --- Noise bed (parallel, ducked by the program) -----------------------
    this.noiseNode = new AudioWorkletNode(ctx, 'noise-bed', { outputChannelCount: [2], ...stereo });
    this.noiseOn = gain(0);
    this.noiseNode.connect(this.noiseOn);

    // --- Tone --------------------------------------------------------------
    this.hp = BUTTER4_Q.map((Q) => new BiquadFilterNode(ctx, { type: 'highpass', frequency: 30, Q }));
    this.lp = BUTTER4_Q.map((Q) => new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 18000, Q }));
    this.dip = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 3500, Q: 1, gain: 0 });
    this.toneMakeup = gain();
    chain(this.hp[0], this.hp[1], this.lp[0], this.lp[1], this.dip, this.toneMakeup);
    const tone = this._stage(this.hp[0], this.toneMakeup);

    // --- Wobble ------------------------------------------------------------
    this.delay = new DelayNode(ctx, { maxDelayTime: 0.05, delayTime: WOBBLE_BASE });
    this.wow = new OscillatorNode(ctx, { type: 'sine', frequency: 0.6 });
    this.flutter = new OscillatorNode(ctx, { type: 'sine', frequency: 0.6 * 4.7 });
    this.wowDepth = gain(0);
    this.flutterDepth = gain(0);
    this.wow.connect(this.wowDepth).connect(this.delay.delayTime);
    this.flutter.connect(this.flutterDepth).connect(this.delay.delayTime);
    this.wow.start();
    this.flutter.start();
    const wobble = this._stage(this.delay, this.delay);

    // --- Smear -------------------------------------------------------------
    this.smearIn = gain();
    this.smearOut = gain();
    this.smearDry = gain(1);
    this.smearWet = gain(0);
    this.convolver = new ConvolverNode(ctx, { disableNormalization: true });
    this._setIR(0.18);
    this.smearIn.connect(this.smearDry).connect(this.smearOut);
    this.smearIn.connect(this.convolver).connect(this.smearWet).connect(this.smearOut);
    const smear = this._stage(this.smearIn, this.smearOut);

    this.stages = { mouth, comp, sat, lofi, tone, wobble, smear };

    // --- Wiring ------------------------------------------------------------
    this.dry = gain(0);
    this.wet = gain(1);
    this.mix = gain();
    this.noiseSum = gain();
    this.input.connect(this.dry).connect(this.mix);
    chain(this.input, this.governor, mouth.input);
    // The match makes up for what the other stages do to the loudness, not for
    // the noises the Mouth Tamer takes out: those are meant to stay out.
    mouth.output.connect(this.referenceDelay);
    chain(mouth.output, gain(dbToGain(-PEAK_ROOM_DB)), comp.input);
    chain(comp.output, sat.input);
    chain(sat.output, gain(dbToGain(PEAK_ROOM_DB)), lofi.input);
    lofi.output.connect(this.noiseSum);
    lofi.output.connect(this.noiseNode); // sidechain for ducking
    this.noiseOn.connect(this.noiseSum);
    chain(this.noiseSum, tone.input);
    chain(tone.output, wobble.input);
    chain(wobble.output, smear.input);
    chain(smear.output, this.match, this.wet, this.mix);

    this.volume = gain(1);
    this.limiter = new AudioWorkletNode(ctx, 'limiter', { outputChannelCount: [2], ...stereo });
    this.limiterLatency = limiterLatency(ctx.sampleRate);
    this.limiterGr = 0;
    this.limiter.port.onmessage = ({ data }) => {
      if (data.type === 'gr' && data.db > this.limiterGr) this.limiterGr = data.db;
    };
    this.output = gain(1);
    chain(this.mix, this.volume, this.limiter, this.output);
    // The spectrum compares processing only (before the volume knob); the
    // Out meter reads what actually leaves the speakers.
    this.postAnalyser = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0.75 });
    this.outAnalyser = new AnalyserNode(ctx, { fftSize: 2048, smoothingTimeConstant: 0 });
    this.mix.connect(this.postAnalyser);
    this.output.connect(this.outAnalyser);

    this._timeBuf = new Float32Array(this.preAnalyser.fftSize);
  }

  _stage(procIn, procOut) {
    const ctx = this.ctx;
    const input = new GainNode(ctx);
    const output = new GainNode(ctx);
    const on = new GainNode(ctx, { gain: 1 });
    const off = new GainNode(ctx, { gain: 0 });
    input.connect(procIn);
    procOut.connect(on).connect(output);
    input.connect(off).connect(output);
    return { input, output, on, off, enabled: true };
  }

  _set(param, value, immediate) {
    const t = this.ctx.currentTime;
    if (immediate) {
      param.cancelScheduledValues(t);
      param.setValueAtTime(value, t);
    } else {
      param.setTargetAtTime(value, t, RAMP);
    }
  }

  _setEnabled(stage, enabled, immediate) {
    if (stage.enabled === enabled && !immediate) return;
    stage.enabled = enabled;
    const t = this.ctx.currentTime;
    for (const [g, v] of [[stage.on, enabled ? 1 : 0], [stage.off, enabled ? 0 : 1]]) {
      g.gain.cancelScheduledValues(t);
      if (immediate) g.gain.setValueAtTime(v, t);
      else g.gain.setTargetAtTime(v, t, XFADE);
    }
  }

  /** Delay (s) of the enabled stages between the governor and the level match… */
  _stageDelay() {
    return (this.stages.mouth.enabled ? this.mouthLatency / this.ctx.sampleRate : 0) + this._colourDelay();
  }

  /** …and of those after the Mouth Tamer. */
  _colourDelay() {
    const { comp, sat, wobble } = this.stages;
    return (comp.enabled ? COMP_DELAY : 0)
      + (sat.enabled ? SHAPER_DELAY / this.ctx.sampleRate : 0)
      + (wobble.enabled ? WOBBLE_BASE : 0);
  }

  /**
   * The output stage steps in only when it has to. Up to 0 dB of volume the
   * phase rotator stays out, and "Hear original" is the original, sample for
   * sample. Above that, both work to make the extra loudness fit.
   */
  _setOutputStage() {
    const louder = this.volumeDb > 0;
    const t = this.ctx.currentTime;
    this.limiter.parameters.get('rotate').setValueAtTime(louder ? 1 : 0, t);
    this.limiter.parameters.get('pure').setValueAtTime(this.bypassed && !louder ? 1 : 0, t);
  }

  _setIR(seconds) {
    const fs = this.ctx.sampleRate;
    const chans = smearIR(fs, seconds, { channels: 2 });
    const buf = this.ctx.createBuffer(2, chans[0].length, fs);
    chans.forEach((d, c) => buf.copyToChannel(d, c));
    this.convolver.buffer = buf;
  }

  /**
   * Apply nested params (see macro.toEngineParams). Pass { immediate: true }
   * for offline renders or initial state, so there are no ramps.
   */
  setParams(p, { immediate = false } = {}) {
    const prev = this.applied;
    const I = immediate;

    // Mouth Tamer
    const mp = this.mouthNode.parameters;
    this._set(mp.get('clickReduction'), p.mouth.clickReduction, I);
    this._set(mp.get('sensitivity'), p.mouth.sensitivity, I);
    this._set(mp.get('popReduction'), p.mouth.popReduction, I);
    this._set(mp.get('popSensitivity'), p.mouth.popSensitivity, I);
    this._set(mp.get('deEss'), p.mouth.deEss, I);
    this._set(mp.get('deEssThreshold'), p.mouth.deEssThreshold, I);
    this._set(mp.get('crossover'), p.mouth.crossover, I);

    // Compressor: cancel the node's built-in make-up, then add back the
    // reduction a typical speech peak receives.
    this._set(this.comp.threshold, p.comp.threshold, I);
    this._set(this.comp.ratio, p.comp.ratio, I);
    const wantDb = Math.max(0, COMP_REF_PEAK_DB - p.comp.threshold) * (1 - 1 / p.comp.ratio);
    this._set(this.compMakeup.gain, dbToGain(wantDb - builtinMakeupDb(p.comp.threshold, p.comp.ratio)), I);

    // Saturation: regenerate the curve only when it really changed
    if (!prev.sat || Math.abs(prev.sat.drive - p.sat.drive) > 0.02 || Math.abs(prev.sat.asym - p.sat.asym) > 0.005) {
      this.shaper.curve = saturationCurve(p.sat.drive, p.sat.asym);
      this._set(this.satMakeup.gain, saturationMakeup(p.sat.drive, p.sat.asym), I);
    }

    // Lo-fi
    this._set(this.lofiNode.parameters.get('bits'), p.lofi.bits, I);
    // The top of the slider means "no rate reduction", whatever rate the
    // engine itself runs at.
    this._set(this.lofiNode.parameters.get('rate'), p.lofi.rate >= LOFI_FULL_RATE ? this.ctx.sampleRate : p.lofi.rate, I);

    // Noise bed
    const np = this.noiseNode.parameters;
    this._set(np.get('level'), dbToGain(p.noise.level), I);
    this._set(np.get('duck'), p.noise.duck, I);
    if (prev.noise?.color !== p.noise.color) this.noiseNode.port.postMessage({ type: 'color', color: p.noise.color });
    this._set(this.noiseOn.gain, p.noise.on ? 1 : 0, I);

    // Tone
    for (const f of this.hp) this._set(f.frequency, p.tone.hp, I);
    for (const f of this.lp) this._set(f.frequency, p.tone.lp, I);
    this._set(this.dip.frequency, p.tone.dipFreq, I);
    this._set(this.dip.gain, p.tone.dipGain, I);
    this._set(this.toneMakeup.gain, dbToGain(bandLimitMakeupDb(p.tone.hp, p.tone.lp)), I);

    // Wobble (depth in ms, never deeper than the base delay)
    const depth = Math.min(p.wobble.depth / 1000, WOBBLE_BASE * 0.9);
    this._set(this.wow.frequency, p.wobble.rate, I);
    this._set(this.flutter.frequency, p.wobble.rate * 4.7, I);
    this._set(this.wowDepth.gain, depth, I);
    this._set(this.flutterDepth.gain, depth * 0.15, I);

    // Smear: wet/dry now, IR regeneration debounced while dragging
    this._set(this.smearWet.gain, p.smear.mix, I);
    this._set(this.smearDry.gain, 1 - 0.6 * p.smear.mix, I);
    if (!prev.smear || Math.abs(prev.smear.size - p.smear.size) > 0.005) {
      clearTimeout(this.smearTimer);
      if (I || !this.live) this._setIR(p.smear.size);
      else this.smearTimer = setTimeout(() => this._setIR(p.smear.size), 150);
    }

    for (const [id, stage] of Object.entries(this.stages)) this._setEnabled(stage, !!p[id]?.on, I);
    this._set(this.restoreDelay.delayTime, this._stageDelay(), I);
    this._set(this.referenceDelay.delayTime, this._colourDelay(), I);
    this.match.port.postMessage({ type: 'retune' });

    this.applied = structuredClone(p);
  }

  /** Output volume in dB: 0 is as loud as the source. */
  setVolume(db, { immediate = false } = {}) {
    this.volumeDb = db;
    this._set(this.volume.gain, dbToGain(db), immediate);
    this._setOutputStage();
  }

  setBypass(bypassed, { immediate = false } = {}) {
    this.bypassed = bypassed;
    const t = this.ctx.currentTime;
    for (const [g, v] of [[this.dry, bypassed ? 1 : 0], [this.wet, bypassed ? 0 : 1]]) {
      g.gain.cancelScheduledValues(t);
      if (immediate) g.gain.setValueAtTime(v, t);
      else g.gain.setTargetAtTime(v, t, XFADE);
    }
    this._setOutputStage();
  }

  /** Most gain reduction (dB, ≥ 0) the limiter applied since the last call. */
  takeLimiterReductionDb() {
    const db = this.limiterGr;
    this.limiterGr = 0;
    return db;
  }

  /** Called ~30×/s with the Mouth Tamer's peak gain reduction (dB). */
  onMouthMeter(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Processing latency added by enabled stages (s), excluding device buffers. */
  processingLatency() {
    return this._stageDelay() + this.limiterLatency / this.ctx.sampleRate;
  }

  /** Total estimated latency (s) for a live context. */
  totalLatency() {
    const c = this.ctx;
    return (c.baseLatency || 0) + (c.outputLatency || 0) + this.processingLatency();
  }

  /** RMS level (dBFS) of the input ('in') or of what reaches the speakers ('out'). */
  levelDb(which = 'out') {
    const a = which === 'in' ? this.preAnalyser : this.outAnalyser;
    const buf = this._timeBuf.subarray(0, a.fftSize);
    a.getFloatTimeDomainData(buf);
    let s = 0;
    for (const v of buf) s += v * v;
    return 10 * Math.log10(s / buf.length + 1e-12);
  }

  dispose() {
    clearTimeout(this.smearTimer);
    try { this.wow.stop(); this.flutter.stop(); } catch { /* already stopped */ }
    this.listeners.clear();
    this.mouthNode.port.onmessage = null;
    this.limiter.port.onmessage = null;
    this.input.disconnect();
    this.output.disconnect();
  }
}

function chain(...nodes) {
  for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
  return nodes[nodes.length - 1];
}
