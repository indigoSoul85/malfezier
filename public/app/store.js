// Persistence (localStorage) and preset import/export.
import { sanitizePreset } from './macro.js';

const KEY = 'malfezier:v1';

/** Engine sample rates on offer; 0 follows the output device. */
export const SAMPLE_RATES = [0, 44100, 48000, 88200, 96000];
/** AudioContext latency hints, from lowest delay to steadiest. */
export const LATENCY_HINTS = ['interactive', 'balanced', 'playback'];

export function loadState() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    const customPresets = Array.isArray(raw.customPresets)
      ? raw.customPresets.map(sanitizePreset).filter(Boolean)
      : [];
    let working = raw.working ? sanitizePreset(raw.working) : null;
    if (working) {
      const pins = Array.isArray(raw.working.pins) ? raw.working.pins : [];
      working.pins = pins.filter((k) => typeof k === 'string' && k in working.at0 && k in working.at100);
    }
    return {
      presetId: typeof raw.presetId === 'string' ? raw.presetId : null,
      working,
      amount: Number.isFinite(raw.amount) ? raw.amount : null,
      volume: Number.isFinite(raw.volume) ? raw.volume : 0,
      inputId: typeof raw.inputId === 'string' ? raw.inputId : null,
      outputId: typeof raw.outputId === 'string' ? raw.outputId : null,
      shortcuts: raw.shortcuts !== false,
      source: raw.source === 'tab' ? 'tab' : 'device',
      sampleRate: SAMPLE_RATES.includes(raw.sampleRate) ? raw.sampleRate : 0,
      latencyHint: LATENCY_HINTS.includes(raw.latencyHint) ? raw.latencyHint : 'interactive',
      autoStart: raw.autoStart === true,
      customPresets,
    };
  } catch {
    return { customPresets: [], shortcuts: true, volume: 0, source: 'device', sampleRate: 0, latencyHint: 'interactive', autoStart: false };
  }
}

let saveTimer = null;
export function saveState(state) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch {
      /* storage full or disabled: settings just won't persist */
    }
  }, 200);
}

export function exportPreset(preset) {
  const { custom, ...data } = preset;
  const blob = new Blob([JSON.stringify({ malfezier: 1, ...data }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${preset.name.replace(/[^\w-]+/g, '-').toLowerCase() || 'preset'}.malfezier.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function importPreset(file) {
  if (file.size > 64 * 1024) throw new Error('That file is too large to be a preset.');
  let raw;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  const preset = sanitizePreset(raw);
  if (!preset) throw new Error('That file is not a Malfezier preset (it needs at least a name).');
  preset.id = `custom-${Date.now().toString(36)}`;
  return preset;
}
