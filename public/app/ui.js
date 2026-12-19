// DOM helpers: the dial, the preset chips, the Advanced panel, the spectrum
// and the meters. No audio logic lives here.

import { MODULES, PARAM_SPEC, NOISE_COLORS } from './presets.js';
import { clamp } from './macro.js';
import { gearPath, meshWith } from './gears.js';

export const $ = (sel, root = document) => root.querySelector(sel);

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------------------------------------------ format */

const MINUS = '\u2212';
const signed = (v, digits) => (v < 0 ? MINUS : '') + Math.abs(v).toFixed(digits);

export function formatValue(spec, v) {
  switch (spec.unit) {
    case 'Hz': return v >= 1000 ? `${(v / 1000).toFixed(v >= 9950 ? 0 : 1)} kHz` : `${Math.round(v)} Hz`;
    case 'dB': return `${signed(v, Math.abs(v) < 10 && v % 1 ? 1 : 0)} dB`;
    case '%': return `${Math.round(v * 100)}%`;
    case '×': return `${v.toFixed(1)}×`;
    case ':1': return `${v.toFixed(1)}:1`;
    case 'bits': return v >= 15.95 ? 'Full (16 bits)' : `${v.toFixed(1)} bits`;
    case 'ms': return `${v.toFixed(2)} ms`;
    case 's': return `${Math.round(v * 1000)} ms`;
    default: return String(v);
  }
}

/** Show a range input's progress as a filled track (and turn its knurled knob). */
export function paintRange(input) {
  const min = Number(input.min), max = Number(input.max);
  const pct = clamp(((Number(input.value) - min) / (max - min)) * 100, 0, 100);
  input.style.setProperty('--fill', `${pct}%`);
  input.style.setProperty('--turn', `${(pct * 3.6).toFixed(1)}deg`);
}

/* ------------------------------------------------------------------- gears */

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs, parent) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, typeof v === 'number' ? v.toFixed(2) : v);
  parent?.append(el);
  return el;
}

/** Put a gear at (x, y). Returns the inner group, which CSS turns about the gear's centre. */
function placeGear(parent, { x, y, teeth, module = 4, spokes = 0, metal = 'brass' }) {
  const at = svgEl('g', { transform: `translate(${x.toFixed(2)} ${y.toFixed(2)})`, class: `gear gear-${metal}` }, parent);
  const spin = svgEl('g', { class: 'gear-spin' }, at);
  svgEl('path', { d: gearPath({ teeth, module, spokes }).d, 'fill-rule': 'evenodd' }, spin);
  svgEl('circle', { r: Math.max(2.4, module * 0.85), class: 'gear-axle' }, at);
  return spin;
}

const turn = (el, deg) => { el.style.transform = `rotate(${deg.toFixed(2)}deg)`; };

/**
 * The gear train by the status lamp. It turns with the sound going through
 * the machine (louder, faster) and stands still in silence or with reduced motion.
 */
export function initWorks(svg) {
  const A = { x: 24, y: 25, teeth: 12, module: 3 };
  const B = meshWith(A, 8, 8);
  const gA = placeGear(svg, { ...A, spokes: 4, metal: 'brass' });
  const gB = placeGear(svg, { x: B.x, y: B.y, teeth: 8, module: 3, metal: 'copper' });
  let rot = 0;
  const set = () => { turn(gA, rot); turn(gB, B.follow(rot)); };
  set();
  return {
    turn(outDb, dtMs) {
      if (reducedMotion() || !(dtMs > 0)) return;
      const speed = clamp((outDb + 60) / 50, 0, 1);
      if (speed === 0) return;
      rot = (rot + speed * 0.09 * Math.min(dtMs, 100)) % 3600; // up to 90°/s
      set();
    },
  };
}

/* -------------------------------------------------------------------- knob */

const CX = 120, CY = 120, R_BAND = 84, SWEEP = 270;
const polar = (deg, r) => {
  const a = (deg * Math.PI) / 180;
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)];
};

/**
 * The dial is a picture of the real control (a native range input).
 * Dragging the picture moves the input; the input drives the picture.
 * Gears behind the gauge turn with the needle.
 */
export function initKnob(knobEl, input) {
  const ticks = $('#knob-ticks', knobEl);
  for (let v = 0; v <= 100; v += 5) {
    const deg = -SWEEP / 2 + (SWEEP * v) / 100;
    const major = v % 25 === 0;
    const [x1, y1] = polar(deg, major ? 89 : 94);
    const [x2, y2] = polar(deg, 99.5);
    svgEl('line', { x1, y1, x2, y2, class: major ? 'major' : 'minor' }, ticks);
    if (major) {
      const [tx, ty] = polar(deg, 72);
      svgEl('text', { x: tx, y: ty + 4, class: 'knob-num' }, ticks).textContent = String(v);
    }
  }
  const [sx, sy] = polar(-SWEEP / 2, R_BAND);
  const [ex, ey] = polar(SWEEP / 2, R_BAND);
  $('#knob-track', knobEl).setAttribute('d', `M ${sx} ${sy} A ${R_BAND} ${R_BAND} 0 1 1 ${ex} ${ey}`);

  // Two pairs of meshed gears tucked behind the bezel.
  const gearsEl = $('#dial-gears', knobEl);
  const A = { x: 222, y: 18, teeth: 20, module: 4 };
  const B = meshWith(A, 12, 75);
  const C = { x: 18, y: 222, teeth: 16, module: 4 };
  const D = meshWith(C, 10, 250);
  const gA = placeGear(gearsEl, { ...A, spokes: 5, metal: 'brass' });
  const gB = placeGear(gearsEl, { x: B.x, y: B.y, teeth: 12, metal: 'copper' });
  const gC = placeGear(gearsEl, { ...C, spokes: 4, metal: 'copper' });
  const gD = placeGear(gearsEl, { x: D.x, y: D.y, teeth: 10, metal: 'brass' });

  const arc = $('#knob-arc', knobEl);
  const pointer = $('#knob-pointer', knobEl);
  const readout = $('#amount-readout', knobEl);

  function draw() {
    const v = Number(input.value) / 100;
    const end = -SWEEP / 2 + SWEEP * v;
    const [x0, y0] = polar(-SWEEP / 2, R_BAND);
    const [x1, y1] = polar(end, R_BAND);
    const large = SWEEP * v > 180 ? 1 : 0;
    arc.setAttribute('d', v <= 0.001 ? `M ${x0} ${y0} L ${x0 + 0.01} ${y0}` : `M ${x0} ${y0} A ${R_BAND} ${R_BAND} 0 ${large} 1 ${x1} ${y1}`);
    turn(pointer, end);
    const rA = end * 0.9, rC = -end * 1.1;
    turn(gA, rA); turn(gB, B.follow(rA));
    turn(gC, rC); turn(gD, D.follow(rC));
    readout.textContent = String(Math.round(v * 100));
    paintRange(input);
  }

  let drag = null;
  knobEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    knobEl.setPointerCapture(e.pointerId);
    knobEl.classList.add('dragging');
    input.focus({ preventScroll: true });
    drag = { x: e.clientX, y: e.clientY, v: Number(input.value) };
  });
  knobEl.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const delta = (drag.y - e.clientY + (e.clientX - drag.x)) * 0.5;
    const next = Math.round(clamp(drag.v + delta, 0, 100));
    if (next !== Number(input.value)) {
      input.value = String(next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  const end = () => {
    if (!drag) return;
    drag = null;
    knobEl.classList.remove('dragging');
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  knobEl.addEventListener('pointerup', end);
  knobEl.addEventListener('pointercancel', end);

  draw();
  // Springy needle only after the first paint, so the page doesn't animate on load.
  requestAnimationFrame(() => requestAnimationFrame(() => knobEl.classList.add('ready')));
  return { draw };
}

/* ------------------------------------------------------------------- chips */

export function renderPresetChips(fieldset, presets, selectedId, onSelect) {
  fieldset.querySelectorAll('input, label').forEach((n) => n.remove());
  for (const p of presets) {
    const id = `preset-${p.id}`;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'preset';
    input.id = id;
    input.value = p.id;
    input.checked = p.id === selectedId;
    input.addEventListener('change', () => input.checked && onSelect(p.id));
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = p.name;
    if (p.custom) {
      label.classList.add('mine');
      const sr = document.createElement('span');
      sr.className = 'visually-hidden';
      sr.textContent = ' (your preset)';
      label.append(sr);
    }
    fieldset.append(input, label);
  }
}

/* ---------------------------------------------------------------- advanced */

const SLIDER_STEPS = 1000;
const idFor = (key) => `p-${key.replace('.', '-')}`;

/** Map between a spec value and slider position (log specs use 0..1000). */
function toSlider(spec, v) {
  if (spec.scale === 'log') return Math.round((Math.log(v / spec.min) / Math.log(spec.max / spec.min)) * SLIDER_STEPS);
  return v;
}
function fromSlider(spec, s) {
  if (spec.scale === 'log') return spec.min * Math.pow(spec.max / spec.min, Number(s) / SLIDER_STEPS);
  return Number(s);
}

const COLOR_NAMES = { white: 'Hiss', pink: 'Soft hiss', brown: 'Rumble', crackle: 'Vinyl crackle' };

export function renderModules(container, { onParam, onToggle, onUnpin, onColor }) {
  container.replaceChildren();
  const rows = new Map();
  const switches = new Map();
  const fieldsets = new Map();
  let colorSelect = null;

  for (const m of MODULES) {
    const fs = document.createElement('fieldset');
    fs.className = 'module';
    fs.id = `module-${m.id}`;
    const legend = document.createElement('legend');
    legend.textContent = m.name;
    fs.append(legend);

    const head = document.createElement('div');
    head.className = 'module-head';
    const blurb = document.createElement('p');
    blurb.className = 'blurb-sm';
    blurb.textContent = m.blurb;
    const sw = document.createElement('label');
    sw.className = 'switch';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.setAttribute('role', 'switch');
    cb.id = `on-${m.id}`;
    cb.addEventListener('change', () => onToggle(m.id, cb.checked));
    const swText = document.createElement('span');
    swText.textContent = 'Active';
    sw.append(cb, swText);
    head.append(blurb, sw);
    fs.append(head);
    switches.set(m.id, cb);
    fieldsets.set(m.id, fs);

    if (m.id === 'noise') {
      const wrap = document.createElement('div');
      wrap.className = 'field';
      const lab = document.createElement('label');
      lab.htmlFor = 'noise-color';
      lab.textContent = 'Type';
      colorSelect = document.createElement('select');
      colorSelect.id = 'noise-color';
      for (const c of NOISE_COLORS) colorSelect.append(new Option(COLOR_NAMES[c], c));
      colorSelect.addEventListener('change', () => onColor(colorSelect.value));
      wrap.append(lab, colorSelect);
      fs.append(wrap);
    }

    for (const spec of PARAM_SPEC.filter((s) => s.key.startsWith(`${m.id}.`))) {
      const row = document.createElement('div');
      row.className = 'param';
      const top = document.createElement('div');
      top.className = 'param-top';
      const label = document.createElement('label');
      label.htmlFor = idFor(spec.key);
      label.textContent = spec.label;
      const note = document.createElement('span');
      note.className = 'pin-note';
      note.textContent = 'Held';
      const out = document.createElement('output');
      out.htmlFor = idFor(spec.key);
      top.append(label, note, out);

      const range = document.createElement('input');
      range.type = 'range';
      range.id = idFor(spec.key);
      if (spec.scale === 'log') {
        range.min = '0'; range.max = String(SLIDER_STEPS); range.step = '1';
      } else {
        range.min = String(spec.min); range.max = String(spec.max); range.step = String(spec.step);
      }
      range.addEventListener('input', () => {
        const v = fromSlider(spec, range.value);
        out.value = formatValue(spec, v);
        range.setAttribute('aria-valuetext', out.value);
        paintRange(range);
        onParam(spec.key, v);
      });

      const unpin = document.createElement('button');
      unpin.type = 'button';
      unpin.className = 'btn btn-ghost btn-small unpin';
      unpin.textContent = 'Follow the dial again';
      unpin.setAttribute('aria-label', `${spec.label}: follow the dial again`);
      unpin.addEventListener('click', () => {
        onUnpin(spec.key);
        range.focus();
      });

      row.append(top, range, unpin);
      fs.append(row);
      rows.set(spec.key, { row, range, out, spec });
    }
    container.append(fs);
  }

  return {
    /** Reflect a preset + resolved values + pinned keys into the controls. */
    update(preset, flat, pins) {
      for (const [key, { row, range, out, spec }] of rows) {
        const v = flat[key];
        if (document.activeElement !== range || !row.hasAttribute('data-pinned')) range.value = String(toSlider(spec, v));
        out.value = formatValue(spec, v);
        range.setAttribute('aria-valuetext', out.value);
        paintRange(range);
        row.toggleAttribute('data-pinned', pins.has(key));
      }
      for (const [id, cb] of switches) {
        cb.checked = !!preset.on[id];
        fieldsets.get(id).toggleAttribute('data-off', !cb.checked);
      }
      if (colorSelect) colorSelect.value = preset.noiseColor;
    },
  };
}

/* ----------------------------------------------------------------- notices */

/**
 * Show (or replace) a notice. Text only: never HTML, because device labels
 * and file names are inserted here.
 */
export function notify(id, text, { kind = 'info', action = null, dismissible = true } = {}) {
  const host = $('#notices');
  dismiss(id);
  const el = document.createElement('div');
  el.className = `notice notice-${kind}`;
  el.dataset.id = id;
  if (kind === 'error') el.setAttribute('role', 'alert');
  const p = document.createElement('p');
  p.textContent = text;
  el.append(p);
  if (action) {
    const a = action.href ? document.createElement('a') : document.createElement('button');
    if (action.href) a.href = action.href;
    else { a.type = 'button'; a.className = 'btn btn-small'; }
    a.textContent = action.label;
    a.addEventListener('click', (e) => action.onClick?.(e));
    el.append(a);
  }
  if (dismissible) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn-ghost btn-small';
    b.textContent = 'Dismiss';
    b.setAttribute('aria-label', `Dismiss: ${text.slice(0, 60)}`);
    b.addEventListener('click', () => dismiss(id));
    el.append(b);
  }
  host.append(el);
  return el;
}

export function dismiss(id) {
  document.querySelector(`#notices [data-id="${CSS.escape(id)}"]`)?.remove();
}

/* ---------------------------------------------------------------- spectrum */

// Drawn on parchment, like a recording barograph. Lines are checked ≥ 3:1
// and labels ≥ 4.5:1 against the paper.
const COLORS = {
  grid: 'rgba(46, 30, 16, 0.26)',
  gridMinor: 'rgba(46, 30, 16, 0.11)',
  label: '#3f2b19',
  pre: '#2e1e10',
  post: '#8a4a1e',
  postFill: 'rgba(176, 116, 48, 0.32)',
  removed: '#8e2b1e',
};

export class Spectrum {
  constructor(canvas) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.fMin = 30;
    this.fMax = 20000;
    this.dbMin = -100;
    this.dbMax = -15;
    this.cols = null;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  attach(pre, post, sampleRate) {
    this.pre = pre;
    this.post = post;
    this.fs = sampleRate;
    this.preBins = new Float32Array(pre.frequencyBinCount);
    this.postBins = new Float32Array(post.frequencyBinCount);
    this.cols = null;
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, Math.round(width * dpr));
    this.h = Math.max(1, Math.round(height * dpr));
    this.dpr = dpr;
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.cols = null;
    this.hatch = this._hatch();
    this.drawGrid();
  }

  _hatch() {
    const s = Math.round(7 * this.dpr);
    const c = new OffscreenCanvas(s, s);
    const g = c.getContext('2d');
    g.strokeStyle = COLORS.removed;
    g.lineWidth = Math.max(1, 1.6 * this.dpr);
    g.beginPath();
    g.moveTo(0, s); g.lineTo(s, 0);
    g.moveTo(-s / 2, s / 2); g.lineTo(s / 2, -s / 2);
    g.moveTo(s / 2, s * 1.5); g.lineTo(s * 1.5, s / 2);
    g.stroke();
    return this.g.createPattern(c, 'repeat');
  }

  _columns() {
    const n = this.preBins.length;
    const nyq = this.fs / 2;
    const cols = [];
    for (let x = 0; x < this.w; x++) {
      const f0 = this.fMin * Math.pow(this.fMax / this.fMin, x / this.w);
      const f1 = this.fMin * Math.pow(this.fMax / this.fMin, (x + 1) / this.w);
      const b0 = Math.min(n - 1, Math.floor((f0 / nyq) * n));
      const b1 = Math.min(n - 1, Math.max(b0, Math.floor((f1 / nyq) * n)));
      cols.push([b0, b1]);
    }
    return cols;
  }

  _xFor(f) {
    return (Math.log(f / this.fMin) / Math.log(this.fMax / this.fMin)) * this.w;
  }

  _y(db) {
    const t = (db - this.dbMin) / (this.dbMax - this.dbMin);
    return this.h - clamp(t, 0, 1) * this.h;
  }

  drawGrid() {
    const g = this.g;
    g.clearRect(0, 0, this.w, this.h);
    g.lineWidth = this.dpr;
    // Fine ruling first: every 20 dB, and the 2s and 5s of each decade.
    g.strokeStyle = COLORS.gridMinor;
    g.beginPath();
    for (let db = -20; db > this.dbMin; db -= 20) {
      const y = Math.round(this._y(db)) + 0.5;
      g.moveTo(0, y);
      g.lineTo(this.w, y);
    }
    for (const f of [50, 200, 500, 2000, 5000]) {
      const x = Math.round(this._xFor(f)) + 0.5;
      g.moveTo(x, 0);
      g.lineTo(x, this.h);
    }
    g.stroke();
    g.strokeStyle = COLORS.grid;
    g.fillStyle = COLORS.label;
    g.font = `italic ${13 * this.dpr}px "Sitka Text", Constantia, Georgia, serif`;
    const pad = 5 * this.dpr;
    let lastRight = -Infinity;
    for (const [f, label] of [[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']]) {
      const x = Math.round(this._xFor(f)) + 0.5;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, this.h);
      g.stroke();
      // Labels sit right of their line, unless that would run off the paper;
      // on a narrow chart a label that would collide with the last is left out.
      const tw = g.measureText(label).width;
      const left = x + pad + tw <= this.w - pad ? x + pad : x - pad - tw;
      if (left < lastRight + pad * 2) continue;
      g.fillText(label, left, 16 * this.dpr);
      lastRight = left + tw;
    }
  }

  draw() {
    if (!this.pre) return;
    if (!this.cols) this.cols = this._columns();
    this.pre.getFloatFrequencyData(this.preBins);
    this.post.getFloatFrequencyData(this.postBins);
    const g = this.g;
    const W = this.w;
    const preY = new Float32Array(W);
    const postY = new Float32Array(W);
    for (let x = 0; x < W; x++) {
      const [b0, b1] = this.cols[x];
      let a = -Infinity, b = -Infinity;
      for (let i = b0; i <= b1; i++) {
        if (this.preBins[i] > a) a = this.preBins[i];
        if (this.postBins[i] > b) b = this.postBins[i];
      }
      preY[x] = this._y(a);
      postY[x] = this._y(b);
    }

    this.drawGrid();

    // Removed: between the original (above) and what you hear (below).
    g.beginPath();
    g.moveTo(0, Math.min(preY[0], postY[0]));
    for (let x = 1; x < W; x++) g.lineTo(x, Math.min(preY[x], postY[x]));
    for (let x = W - 1; x >= 0; x--) g.lineTo(x, postY[x]);
    g.closePath();
    g.fillStyle = this.hatch;
    g.fill();

    // What you hear: filled area + line.
    g.beginPath();
    g.moveTo(0, this.h);
    for (let x = 0; x < W; x++) g.lineTo(x, postY[x]);
    g.lineTo(W, this.h);
    g.closePath();
    g.fillStyle = COLORS.postFill;
    g.fill();
    g.beginPath();
    for (let x = 0; x < W; x++) g.lineTo(x, postY[x]);
    g.strokeStyle = COLORS.post;
    g.lineWidth = 2 * this.dpr;
    g.stroke();

    // Original: thin line on top.
    g.beginPath();
    for (let x = 0; x < W; x++) g.lineTo(x, preY[x]);
    g.strokeStyle = COLORS.pre;
    g.lineWidth = 1.4 * this.dpr;
    g.stroke();
  }
}

/* ------------------------------------------------------------------ meters */

export class Meters {
  constructor() {
    this.els = {
      in: [$('#m-in'), $('#m-in-v')],
      out: [$('#m-out'), $('#m-out-v')],
      gr: [$('#m-gr'), $('#m-gr-v')],
      limit: [$('#m-lim'), $('#m-lim-v')],
    };
    this.gr = 0;
    this.grShown = 0;
    this.limit = 0;
    this.limitShown = 0;
    this.lastText = 0;
  }

  update(inDb, outDb, now = performance.now()) {
    const level = (db) => clamp((db + 60) / 60, 0, 1);
    this.els.in[0].style.transform = `scaleX(${level(inDb)})`;
    this.els.out[0].style.transform = `scaleX(${level(outDb)})`;
    // Peak hold with a slow fall, so brief clicks stay visible.
    this.grShown = Math.max(this.gr, this.grShown - 0.6);
    this.els.gr[0].style.transform = `scaleX(${clamp(this.grShown / 24, 0, 1)})`;
    this.limitShown = Math.max(this.limit, this.limitShown - 0.3);
    this.els.limit[0].style.transform = `scaleX(${clamp(this.limitShown / 12, 0, 1)})`;
    if (now - this.lastText > 150) {
      this.lastText = now;
      const t = (db) => (db < -90 ? 'silent' : `${signed(db, 0)} dB`);
      this.els.in[1].textContent = t(inDb);
      this.els.out[1].textContent = t(outDb);
      this.els.gr[1].textContent = this.grShown < 0.5 ? 'none' : `${this.grShown.toFixed(0)} dB`;
      this.els.limit[1].textContent = this.limitShown < 0.5 ? 'none' : `${this.limitShown.toFixed(0)} dB`;
    }
  }

  reset() {
    for (const [bar, text] of Object.values(this.els)) {
      bar.style.transform = 'scaleX(0)';
      text.textContent = '–';
    }
    this.gr = this.grShown = 0;
    this.limit = this.limitShown = 0;
  }
}

export { reducedMotion };
