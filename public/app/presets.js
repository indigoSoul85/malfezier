// The parameter space and the character presets.
//
// Every preset gives each parameter an `at0` value (knob at 0: subtle) and
// an `at100` value (knob at 100: full). The Malfezier knob interpolates
// between them (see macro.js). A parameter missing from a preset falls back to
// the other endpoint, then to the spec default.

import { NOISE_COLORS } from '../dsp/noise.js';
export { NOISE_COLORS };

/** Modules in signal order (see engine.js). */
export const MODULES = [
  { id: 'mouth', name: 'Mouth Tamer', blurb: 'Softens lip smacks, clicks, popping P’s and sharp S’s without touching the body of the voice.' },
  { id: 'comp', name: 'Compressor', blurb: 'Evens out punchy, over-enunciated consonants.' },
  { id: 'sat', name: 'Saturation', blurb: 'Warm tanh distortion that rounds off sharp edges.' },
  { id: 'lofi', name: 'Lo-fi', blurb: 'Fewer bits and a lower sample rate: digital grit.' },
  { id: 'noise', name: 'Noise bed', blurb: 'A masking layer of hiss or crackle that follows the speech.' },
  { id: 'tone', name: 'Tone', blurb: 'Band-limits the sound and dips the "over-articulation" zone.' },
  { id: 'wobble', name: 'Wobble', blurb: 'Tape wow and flutter.' },
  { id: 'smear', name: 'Smear', blurb: 'A short room that blurs transients.' },
];

/**
 * scale: 'log' interpolates geometrically (frequencies, rates); 'lin' linearly
 * (dB values are already logarithmic, so linear-in-dB).
 * fmt: how the UI prints the value.
 */
export const PARAM_SPEC = [
  { key: 'mouth.clickReduction', label: 'Click softening', unit: 'dB', min: 0, max: 30, step: 0.5, scale: 'lin', default: 18 },
  { key: 'mouth.sensitivity', label: 'Click sensitivity', unit: '%', min: 0, max: 1, step: 0.01, scale: 'lin', default: 0.5 },
  { key: 'mouth.popReduction', label: 'Pop softening (P, B)', unit: 'dB', min: 0, max: 30, step: 0.5, scale: 'lin', default: 15 },
  { key: 'mouth.popSensitivity', label: 'Pop sensitivity', unit: '%', min: 0, max: 1, step: 0.01, scale: 'lin', default: 0.5 },
  { key: 'mouth.deEss', label: 'De-ess depth', unit: 'dB', min: 0, max: 24, step: 0.5, scale: 'lin', default: 10 },
  { key: 'mouth.deEssThreshold', label: 'De-ess threshold', unit: 'dB', min: -30, max: 0, step: 0.5, scale: 'lin', default: -14 },
  { key: 'mouth.crossover', label: 'Crisp band starts at', unit: 'Hz', min: 1500, max: 6000, step: 10, scale: 'log', default: 3000 },

  { key: 'comp.threshold', label: 'Threshold', unit: 'dB', min: -50, max: 0, step: 0.5, scale: 'lin', default: -24 },
  { key: 'comp.ratio', label: 'Ratio', unit: ':1', min: 1, max: 12, step: 0.1, scale: 'lin', default: 3 },

  { key: 'sat.drive', label: 'Drive', unit: '×', min: 1, max: 24, step: 0.1, scale: 'log', default: 2 },
  { key: 'sat.asym', label: 'Asymmetry', unit: '%', min: 0, max: 1, step: 0.01, scale: 'lin', default: 0 },

  { key: 'lofi.bits', label: 'Bit depth', unit: 'bits', min: 3, max: 16, step: 0.1, scale: 'lin', default: 16 },
  { key: 'lofi.rate', label: 'Sample rate', unit: 'Hz', min: 2000, max: 48000, step: 10, scale: 'log', default: 48000 },

  { key: 'noise.level', label: 'Level', unit: 'dB', min: -80, max: -12, step: 0.5, scale: 'lin', default: -60 },
  { key: 'noise.duck', label: 'Follow speech', unit: '%', min: 0, max: 1, step: 0.01, scale: 'lin', default: 0.7 },

  { key: 'tone.hp', label: 'Low cut', unit: 'Hz', min: 20, max: 800, step: 1, scale: 'log', default: 30 },
  { key: 'tone.lp', label: 'High cut', unit: 'Hz', min: 800, max: 20000, step: 10, scale: 'log', default: 18000 },
  { key: 'tone.dipFreq', label: 'Presence dip at', unit: 'Hz', min: 1500, max: 6000, step: 10, scale: 'log', default: 3500 },
  { key: 'tone.dipGain', label: 'Presence dip', unit: 'dB', min: -18, max: 0, step: 0.5, scale: 'lin', default: 0 },

  { key: 'wobble.rate', label: 'Speed', unit: 'Hz', min: 0.1, max: 8, step: 0.01, scale: 'log', default: 0.6 },
  { key: 'wobble.depth', label: 'Depth', unit: 'ms', min: 0, max: 3, step: 0.01, scale: 'lin', default: 0 },

  { key: 'smear.size', label: 'Room size', unit: 's', min: 0.06, max: 0.6, step: 0.01, scale: 'log', default: 0.18 },
  { key: 'smear.mix', label: 'Amount', unit: '%', min: 0, max: 1, step: 0.01, scale: 'lin', default: 0 },
];

export const SPEC_BY_KEY = Object.fromEntries(PARAM_SPEC.map((s) => [s.key, s]));

const ON = (...ids) => Object.fromEntries(MODULES.map((m) => [m.id, ids.includes(m.id)]));

export const PRESETS = [
  {
    id: 'soft-focus',
    name: 'Soft Focus',
    blurb: 'Mouth noise gone, voice still natural. Start here.',
    on: ON('mouth', 'comp', 'sat', 'tone', 'smear'),
    noiseColor: 'pink',
    at0: {
      'mouth.popReduction': 12, 'mouth.popSensitivity': 0.45,
      'mouth.clickReduction': 10, 'mouth.sensitivity': 0.35, 'mouth.deEss': 4, 'mouth.deEssThreshold': -12,
      'comp.threshold': -16, 'comp.ratio': 1.5, 'sat.drive': 1,
      'tone.lp': 18000, 'tone.dipGain': 0, 'smear.mix': 0, 'smear.size': 0.12,
    },
    at100: {
      'mouth.popReduction': 24, 'mouth.popSensitivity': 0.8,
      'mouth.clickReduction': 30, 'mouth.sensitivity': 0.85, 'mouth.deEss': 16, 'mouth.deEssThreshold': -20,
      'comp.threshold': -32, 'comp.ratio': 4, 'sat.drive': 3,
      'tone.lp': 6000, 'tone.dipGain': -9, 'smear.mix': 0.18, 'smear.size': 0.12,
    },
  },
  {
    id: 'telephone',
    name: 'Telephone',
    blurb: 'Narrow-band landline: nothing above 3.4 kHz survives.',
    on: ON('mouth', 'comp', 'sat', 'lofi', 'tone'),
    noiseColor: 'pink',
    at0: {
      'mouth.popReduction': 14, 'mouth.popSensitivity': 0.5,
      'mouth.clickReduction': 14, 'mouth.deEss': 8,
      'comp.threshold': -20, 'comp.ratio': 2, 'sat.drive': 2,
      'lofi.bits': 12, 'lofi.rate': 16000, 'tone.hp': 120, 'tone.lp': 6000,
    },
    at100: {
      'mouth.popReduction': 22, 'mouth.popSensitivity': 0.7,
      'mouth.clickReduction': 24, 'mouth.deEss': 14,
      'comp.threshold': -34, 'comp.ratio': 6, 'sat.drive': 8,
      'lofi.bits': 8, 'lofi.rate': 8000, 'tone.hp': 400, 'tone.lp': 3000, 'tone.dipGain': -3,
    },
  },
  {
    id: 'am-radio',
    name: 'AM Radio',
    blurb: 'Warm, compressed broadcast with a little static.',
    on: ON('mouth', 'comp', 'sat', 'noise', 'tone', 'wobble'),
    noiseColor: 'pink',
    at0: {
      'mouth.popReduction': 14, 'mouth.popSensitivity': 0.5,
      'mouth.clickReduction': 14, 'mouth.deEss': 8,
      'comp.threshold': -22, 'comp.ratio': 3, 'sat.drive': 2,
      'noise.level': -64, 'noise.duck': 0.5, 'tone.hp': 80, 'tone.lp': 7000,
      'wobble.rate': 0.3, 'wobble.depth': 0.05,
    },
    at100: {
      'mouth.popReduction': 22, 'mouth.popSensitivity': 0.7,
      'mouth.clickReduction': 24, 'mouth.deEss': 14,
      'comp.threshold': -36, 'comp.ratio': 8, 'sat.drive': 10, 'sat.asym': 0.3,
      'noise.level': -36, 'noise.duck': 0.5, 'tone.hp': 200, 'tone.lp': 4000,
      'wobble.rate': 0.5, 'wobble.depth': 0.25,
    },
  },
  {
    id: 'cassette',
    name: 'Cassette',
    blurb: 'Third-generation dub: soft top end, tape hiss, gentle warble.',
    on: ON('mouth', 'comp', 'sat', 'noise', 'tone', 'wobble'),
    noiseColor: 'pink',
    at0: {
      'mouth.popReduction': 12, 'mouth.popSensitivity': 0.45,
      'mouth.clickReduction': 12, 'mouth.deEss': 6,
      'comp.threshold': -18, 'comp.ratio': 2, 'sat.drive': 1.5,
      'noise.level': -68, 'noise.duck': 0.3, 'tone.lp': 14000,
      'wobble.rate': 0.6, 'wobble.depth': 0.2,
    },
    at100: {
      'mouth.popReduction': 20, 'mouth.popSensitivity': 0.65,
      'mouth.clickReduction': 24, 'mouth.deEss': 14,
      'comp.threshold': -30, 'comp.ratio': 4, 'sat.drive': 6, 'sat.asym': 0.2,
      'noise.level': -42, 'noise.duck': 0.3, 'tone.hp': 60, 'tone.lp': 7000,
      'wobble.rate': 1.2, 'wobble.depth': 1.2,
    },
  },
  {
    id: 'vinyl',
    name: 'Vinyl',
    blurb: 'Crackle and warmth. The crackle masks clicks with nicer clicks.',
    on: ON('mouth', 'sat', 'noise', 'tone', 'wobble'),
    noiseColor: 'crackle',
    at0: {
      'mouth.popReduction': 12, 'mouth.popSensitivity': 0.45,
      'mouth.clickReduction': 12, 'mouth.deEss': 6, 'sat.drive': 1.2,
      'noise.level': -54, 'noise.duck': 0.2, 'tone.lp': 15000,
      'wobble.rate': 0.55, 'wobble.depth': 0.05,
    },
    at100: {
      'mouth.popReduction': 20, 'mouth.popSensitivity': 0.65,
      'mouth.clickReduction': 24, 'mouth.deEss': 12, 'sat.drive': 3,
      'noise.level': -30, 'noise.duck': 0.2, 'tone.hp': 90, 'tone.lp': 8000,
      'wobble.rate': 0.55, 'wobble.depth': 0.4,
    },
  },
  {
    id: 'walkie-talkie',
    name: 'Walkie-Talkie',
    blurb: 'Crunchy, narrow and very hard to hear lips through.',
    on: ON('mouth', 'comp', 'sat', 'lofi', 'noise', 'tone'),
    noiseColor: 'white',
    at0: {
      'mouth.popReduction': 16, 'mouth.popSensitivity': 0.55,
      'mouth.clickReduction': 18, 'mouth.deEss': 10,
      'comp.threshold': -24, 'comp.ratio': 4, 'sat.drive': 6,
      'lofi.bits': 10, 'lofi.rate': 12000, 'noise.level': -60, 'noise.duck': 0.9,
      'tone.hp': 300, 'tone.lp': 4000,
    },
    at100: {
      'mouth.popReduction': 26, 'mouth.popSensitivity': 0.8,
      'mouth.clickReduction': 30, 'mouth.deEss': 18,
      'comp.threshold': -40, 'comp.ratio': 10, 'sat.drive': 24,
      'lofi.bits': 5, 'lofi.rate': 6000, 'noise.level': -34, 'noise.duck': 0.9,
      'tone.hp': 600, 'tone.lp': 2500,
    },
  },
  {
    id: 'next-room',
    name: 'Next Room',
    blurb: 'Heard through a wall: muffled and roomy, with no detail left.',
    on: ON('mouth', 'comp', 'tone', 'smear'),
    noiseColor: 'brown',
    at0: {
      'mouth.popReduction': 16, 'mouth.popSensitivity': 0.55,
      'mouth.clickReduction': 18, 'mouth.deEss': 10,
      'comp.threshold': -20, 'comp.ratio': 2,
      'tone.lp': 6000, 'smear.mix': 0.2, 'smear.size': 0.15,
    },
    at100: {
      'mouth.popReduction': 26, 'mouth.popSensitivity': 0.8,
      'mouth.clickReduction': 30, 'mouth.deEss': 18,
      'comp.threshold': -30, 'comp.ratio': 4,
      'tone.hp': 80, 'tone.lp': 900, 'tone.dipGain': -6, 'smear.mix': 0.6, 'smear.size': 0.45,
    },
  },
];

export const DEFAULT_PRESET_ID = 'soft-focus';
export const DEFAULT_AMOUNT = 40;
