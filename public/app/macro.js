// The Malfezier knob: maps one 0–100 amount onto every parameter of a preset.

import { PARAM_SPEC, SPEC_BY_KEY, MODULES, NOISE_COLORS } from './presets.js';

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Interpolate one parameter between endpoints a (t=0) and b (t=1). */
export function lerpParam(spec, a, b, t) {
  if (spec.scale === 'log' && a > 0 && b > 0) return a * Math.pow(b / a, t);
  return a + (b - a) * t;
}

/** Endpoint values for one key, with fallbacks. */
export function endpoints(preset, key) {
  const spec = SPEC_BY_KEY[key];
  const a = preset.at0?.[key] ?? preset.at100?.[key] ?? spec.default;
  const b = preset.at100?.[key] ?? a;
  return [clamp(a, spec.min, spec.max), clamp(b, spec.min, spec.max)];
}

/** Flat params ({ 'tone.lp': 7000, … }) for a preset at an amount (0–100). */
export function resolve(preset, amount) {
  const t = clamp(Number(amount) || 0, 0, 100) / 100;
  const flat = {};
  for (const spec of PARAM_SPEC) {
    const [a, b] = endpoints(preset, spec.key);
    flat[spec.key] = lerpParam(spec, a, b, t);
  }
  return flat;
}

/** Nested params for engine.setParams(): { tone: { on, hp, lp, … }, … }. */
export function toEngineParams(preset, flat) {
  const out = {};
  for (const m of MODULES) out[m.id] = { on: !!preset.on?.[m.id] };
  for (const [key, value] of Object.entries(flat)) {
    const [mod, name] = key.split('.');
    out[mod][name] = value;
  }
  out.noise.color = NOISE_COLORS.includes(preset.noiseColor) ? preset.noiseColor : 'pink';
  return out;
}

/** Is a parameter pinned (same value at both ends, so the knob doesn't move it)? */
export function isPinned(preset, key) {
  const [a, b] = endpoints(preset, key);
  return a === b;
}

/** Deep-ish clone of a preset (presets are plain JSON). */
export function clonePreset(p) {
  return JSON.parse(JSON.stringify(p));
}

/** Return a copy of `preset` with `key` pinned to `value` at both ends. */
export function pin(preset, key, value) {
  const spec = SPEC_BY_KEY[key];
  const p = clonePreset(preset);
  const v = clamp(value, spec.min, spec.max);
  p.at0 = { ...p.at0, [key]: v };
  p.at100 = { ...p.at100, [key]: v };
  return p;
}

/** Restore `key` to the base preset's endpoints (un-pin). */
export function unpin(preset, base, key) {
  const p = clonePreset(preset);
  p.at0 = { ...p.at0 };
  p.at100 = { ...p.at100 };
  delete p.at0[key];
  delete p.at100[key];
  if (base?.at0 && key in base.at0) p.at0[key] = base.at0[key];
  if (base?.at100 && key in base.at100) p.at100[key] = base.at100[key];
  return p;
}

/**
 * Validate and sanitize a preset from untrusted JSON (import / localStorage).
 * Unknown keys are dropped and numbers are clamped. Returns null if unusable.
 */
export function sanitizePreset(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
  if (!name) return null;
  const clean = (ends) => {
    const out = {};
    if (!ends || typeof ends !== 'object') return out;
    for (const [k, v] of Object.entries(ends)) {
      const spec = SPEC_BY_KEY[k];
      if (spec && typeof v === 'number' && Number.isFinite(v)) out[k] = clamp(v, spec.min, spec.max);
    }
    return out;
  };
  const on = {};
  for (const m of MODULES) on[m.id] = !!raw.on?.[m.id];
  return {
    id: typeof raw.id === 'string' && /^[a-z0-9-]{1,48}$/.test(raw.id) ? raw.id : `custom-${Date.now().toString(36)}`,
    name,
    blurb: typeof raw.blurb === 'string' ? raw.blurb.slice(0, 160) : 'Your own blend.',
    on,
    noiseColor: NOISE_COLORS.includes(raw.noiseColor) ? raw.noiseColor : 'pink',
    at0: clean(raw.at0),
    at100: clean(raw.at100),
    custom: true,
  };
}
