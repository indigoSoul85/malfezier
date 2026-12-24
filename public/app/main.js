// Malfezier app: state, audio routing, preview, shortcuts and the render loop.

import { createEngine } from './engine.js';
import { openIntake } from './intake.js';
import { PRESETS, DEFAULT_PRESET_ID, DEFAULT_AMOUNT } from './presets.js';
import { resolve, toEngineParams, pin, unpin, clonePreset, sanitizePreset } from './macro.js';
import { loadState, saveState, exportPreset, importPreset } from './store.js';
import {
  TAB_SOURCE, supportsSinkId, supportsTabCapture, sinkIdFor, permissionState, ensurePermission,
  listDevices, pickInput, pickOutput, assertNoLoop, wouldLoop, openInput, openTabCapture,
  isVirtual, isMonitor, displayName, cableFeed,
} from './devices.js';
import { makeMouthyClip } from './testclip.js';
import {
  $, initKnob, initWorks, renderPresetChips, renderModules, notify, dismiss,
  Spectrum, Meters, paintRange, reducedMotion,
} from './ui.js';

/* ------------------------------------------------------------------- state */

const saved = loadState();
const state = {
  presetId: saved.presetId || DEFAULT_PRESET_ID,
  working: saved.working || null, // modified copy of the selected preset
  pins: new Set(saved.working?.pins || []),
  amount: saved.amount ?? DEFAULT_AMOUNT,
  volume: saved.volume ?? 0,
  source: saved.source || 'device', // 'device' | 'tab'
  inputId: saved.inputId || null,
  outputId: saved.outputId || null,
  sampleRate: saved.sampleRate || 0, // 0: follow the output device
  latencyHint: saved.latencyHint || 'interactive',
  autoStart: !!saved.autoStart,
  shortcuts: saved.shortcuts !== false,
  customPresets: saved.customPresets || [],
  bypass: false,
  wantLive: false, // a device was listening and should resume if it comes back
};

const allPresets = () => [...PRESETS, ...state.customPresets];
const basePreset = () => allPresets().find((p) => p.id === state.presetId) || PRESETS[0];
const currentPreset = () => state.working || basePreset();

function persist() {
  const working = state.working ? { ...state.working, pins: [...state.pins] } : null;
  saveState({
    presetId: state.presetId,
    working,
    amount: state.amount,
    volume: state.volume,
    source: state.source,
    inputId: state.inputId,
    outputId: state.outputId,
    sampleRate: state.sampleRate,
    latencyHint: state.latencyHint,
    autoStart: state.autoStart,
    shortcuts: state.shortcuts,
    customPresets: state.customPresets,
  });
}

/* ------------------------------------------------------------------- audio */

const GRANT = '@grant'; // "show my sound devices": asks for audio access
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ctx = null;
let engine = null;
let enginePromise = null;
let devices = { inputs: [], outputs: [{ deviceId: 'default', groupId: '', label: '', kind: 'audiooutput' }], hasLabels: false };
let live = null; // { kind: 'device' | 'tab', stream, source (see intake.js), device, name }
let preview = null; // { source, buffer, label, isClip }
let clipBuffer = null;
let silentSince = 0;
let needsClick = false; // Chrome is holding the sound back until the page is clicked

/** A context at the chosen rate; if the device refuses that rate, at its own. */
function createContext() {
  const base = { latencyHint: state.latencyHint };
  if (state.sampleRate) {
    try {
      const c = new AudioContext({ ...base, sampleRate: state.sampleRate });
      dismiss('rate');
      return c;
    } catch {
      notify('rate', `This device can’t run at ${formatRate(state.sampleRate)}, so Malfezier is matching the output device instead.`);
    }
  }
  return new AudioContext(base);
}

async function ensureEngine() {
  if (engine) {
    // Never wait forever: before the first click Chrome keeps resume() pending.
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), sleep(500)]);
    return engine;
  }
  enginePromise ??= (async () => {
    const c = createContext();
    const e = await createEngine(c);
    e.output.connect(c.destination);
    e.setVolume(state.volume, { immediate: true });
    e.setBypass(state.bypass, { immediate: true });
    e.onMouthMeter((db) => { meters.gr = db; });
    spectrum.attach(e.preAnalyser, e.postAnalyser, c.sampleRate);
    c.addEventListener('statechange', () => {
      if (c !== ctx) return;
      // Windows or Chrome paused us (sleep, device change): pick up again.
      if ((live || preview) && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {});
      syncStatus();
    });
    ctx = c;
    engine = e;
    applyAll({ immediate: true });
    if (state.outputId) await routeOutput(state.outputId).catch(() => {});
    renderPath();
    return e;
  })();
  try {
    return await enginePromise;
  } catch (err) {
    enginePromise = null;
    throw err;
  }
}

/** Rebuild the context (new sample rate or buffering) and carry on as before. */
async function rebuildEngine() {
  // Let a start that is still in flight finish before pulling the context away.
  await enginePromise?.catch(() => {});
  if (!ctx) return;
  const resume = preview ? { buffer: preview.buffer, label: preview.label, isClip: preview.isClip } : null;
  stopPreviewSource();
  live?.source.close();
  const old = ctx;
  engine?.dispose();
  ctx = null;
  engine = null;
  enginePromise = null;
  clipBuffer = null;
  await old.close().catch(() => {});
  if (!live && !resume) return;
  await ensureEngine();
  if (live) {
    const current = live;
    const source = await openSource(current.stream);
    if (live === current) live.source = source;
    else source.close(); // stopped meanwhile
  }
  if (resume) await playPreview(resume.isClip ? await getClipBuffer() : resume.buffer, resume.label, { isClip: resume.isClip });
  else live?.source.connect(engine.input);
  syncStatus();
}

/** Captured sound as a source for the engine. */
async function openSource(stream) {
  for (;;) {
    if (!engine) await ensureEngine();
    const source = await openIntake(ctx, stream, { buffering: state.latencyHint });
    if (source.context === ctx) return source;
    source.close(); // the engine was rebuilt meanwhile
  }
}

async function refreshDevices() {
  devices = await listDevices();
  renderDeviceLists();
}

/** The device being listened to, or the one that will be on the next start. */
function inputDevice() {
  if (live) return live.device;
  if (state.source !== 'device') return null;
  return devices.inputs.find((d) => d.deviceId === state.inputId) || null;
}

function renderDeviceLists() {
  // Listen to
  const current = live ? (live.kind === 'tab' ? TAB_SOURCE : live.device.deviceId)
    : state.source === 'tab' ? TAB_SOURCE : state.inputId;
  inputSelect.replaceChildren();
  const known = current === TAB_SOURCE || devices.inputs.some((d) => d.deviceId === current);
  if (!known) {
    const o = new Option('Choose…', '');
    o.disabled = true;
    inputSelect.append(o);
  }
  const easy = document.createElement('optgroup');
  easy.label = 'Nothing to install';
  const tab = new Option(supportsTabCapture() ? 'A browser tab' : 'A browser tab (needs Chrome or Edge)', TAB_SOURCE);
  tab.disabled = !supportsTabCapture();
  easy.append(tab);
  const devs = document.createElement('optgroup');
  devs.label = 'Cables and devices';
  if (devices.inputs.length) {
    for (const d of devices.inputs) devs.append(new Option(displayName(d), d.deviceId));
  } else {
    devs.append(new Option('Show my cables and devices…', GRANT));
  }
  inputSelect.append(easy, devs);
  inputSelect.value = known ? current : '';

  // Play through
  const input = inputDevice();
  outputSelect.replaceChildren();
  const hasOut = devices.outputs.some((d) => d.deviceId === state.outputId);
  for (const d of devices.outputs) {
    const blocked = wouldLoop(input, d);
    const o = new Option(`${displayName(d)}${blocked ? ' (would loop back)' : ''}`, d.deviceId);
    o.disabled = blocked;
    outputSelect.append(o);
  }
  outputSelect.value = hasOut ? state.outputId : 'default';
  renderPath();
}

async function routeOutput(deviceId, input = live?.device ?? null) {
  const device = devices.outputs.find((d) => d.deviceId === deviceId);
  if (!device) throw new Error('That output isn’t connected any more. Pick another one.');
  assertNoLoop(input, device);
  if (ctx && supportsSinkId()) {
    const sink = sinkIdFor(deviceId);
    if (ctx.sinkId !== sink) await ctx.setSinkId(sink);
  }
  state.outputId = deviceId;
  outputSelect.value = deviceId;
  persist();
  renderPath();
}

/** Route to the saved output, or the best safe one for this input. */
async function settleOutput(input) {
  const out = pickOutput(devices.outputs, state.outputId, input);
  if (!out) throw new Error('The only output found is the other end of the cable. Plug in speakers or headphones, then press Start listening again.');
  await routeOutput(out.deviceId, input);
}

async function startLive({ auto = false } = {}) {
  setStatus('starting', 'Starting…');
  powerBtn.disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(whyItCantRun());
    }

    if (state.source === 'tab') {
      // First thing after the click: Chrome only shows its picker right away.
      const cap = await openTabCapture();
      try {
        await ensureEngine();
        await refreshDevices();
        await settleOutput(null);
      } catch (err) {
        cap.stream.getTracks().forEach((t) => t.stop());
        throw err;
      }
      state.wantLive = false;
      await attachLive({ kind: 'tab', stream: cap.stream, device: null, name: cap.surface === 'browser' ? 'A browser tab' : 'Shared screen sound' });
      if (cap.surface !== 'browser') {
        notify('tab', 'You shared a whole screen or window, so the original sound still plays alongside the softened one. Share a single tab to hear only Malfezier’s version.');
      } else if (!cap.suppressed) {
        notify('tab', 'This version of Chrome can’t silence the tab itself, so you may hear it twice. Updating Chrome fixes that; a cable avoids it.');
      } else {
        dismiss('tab');
      }
      return;
    }

    await ensureEngine();
    try {
      // Asking opens the default microphone for a moment, which can drop a
      // Bluetooth headset to call quality. Once is enough.
      if (await permissionState() !== 'granted') await ensurePermission();
    } catch {
      throw new Error('Audio access is blocked. Click the icon at the left of the address bar, allow the microphone (that is how Chrome names audio inputs), then press Start listening again.');
    }
    await refreshDevices();

    const input = pickInput(devices.inputs, state.inputId);
    if (!input) {
      if (!devices.inputs.some(isVirtual)) {
        notify('no-cable', 'No virtual cable was found, so there’s nothing carrying your computer’s sound here yet. Choose “A browser tab” under Listen to, pick another device, or set up a cable.', {
          action: { label: 'Ways to feed it sound', href: '#setup', onClick: () => { $('#setup').open = true; } },
        });
      }
      syncStatus();
      $('#status-text').textContent = 'Choose what to listen to';
      if (!auto) inputSelect.focus();
      return;
    }
    dismiss('no-cable');
    await settleOutput(input);
    const stream = await openInput(input.deviceId, { sampleRate: ctx.sampleRate });
    state.inputId = input.deviceId;
    state.wantLive = true;
    await attachLive({ kind: 'device', stream, device: input, name: displayName(input) });
    if (isMonitor(input)) {
      notify('mic', `“${displayName(input)}” records what your sound card plays. Play through a different device than the one it records, or the sound will loop.`);
    } else if (!isVirtual(input)) {
      notify('mic', `“${displayName(input)}” looks like a microphone rather than a cable. Use headphones, or the speakers will feed back into it.`);
    } else {
      dismiss('mic');
    }
  } catch (err) {
    if (err?.cancelled) {
      syncStatus(); // picker closed: carry on as before
    } else {
      syncStatus();
      if (!live) setStatus('error', 'Not listening');
      notify('start', err.message || String(err), { kind: 'error' });
    }
  } finally {
    powerBtn.disabled = !canRun;
    syncPower();
    renderDeviceLists();
  }
}

async function attachLive(next) {
  const source = await openSource(next.stream);
  closeLive();
  live = { ...next, source };
  silentSince = 0;
  persist();
  for (const id of ['start', 'lost', 'silent']) dismiss(id);
  next.stream.getAudioTracks()[0]?.addEventListener('ended', () => {
    if (live?.stream !== next.stream) return;
    closeLive();
    if (next.kind === 'tab') {
      syncStatus();
      if (!preview) ctx?.suspend();
      notify('lost', 'Sharing stopped, so Malfezier is no longer listening to the tab.');
    } else {
      syncStatus();
      if (!preview) setStatus('error', 'Not listening');
      notify('lost', `“${next.name}” disappeared. Malfezier will pick it up again if it comes back.`, { kind: 'error' });
    }
    syncPower();
    renderDeviceLists();
  });
  if (!preview) source.connect(engine.input);
  syncStatus();
  wakeContext();
}

/**
 * Chrome won't start sound before the first click on a page. After an
 * auto-start, wait for one and say so.
 */
function wakeContext() {
  if (!ctx || ctx.state === 'running') return;
  ctx.resume().catch(() => {});
  setTimeout(() => {
    if (!ctx || ctx.state === 'running' || !(live || preview)) return;
    needsClick = true;
    syncStatus();
  }, 600);
  const onGesture = () => {
    document.removeEventListener('pointerdown', onGesture, true);
    document.removeEventListener('keydown', onGesture, true);
    if (ctx && ctx.state !== 'running' && (live || preview)) ctx.resume().catch(() => {});
  };
  document.addEventListener('pointerdown', onGesture, true);
  document.addEventListener('keydown', onGesture, true);
}

function closeLive() {
  if (!live) return;
  live.source.close();
  live.stream.getTracks().forEach((t) => t.stop());
  live = null;
}

function stopLive() {
  state.wantLive = false;
  closeLive();
  for (const id of ['silent', 'mic', 'tab']) dismiss(id);
  if (!preview) ctx?.suspend();
  syncStatus();
  syncPower();
  renderDeviceLists();
}

/** Devices came or went, or the system default changed. */
async function onDeviceChange() {
  await refreshDevices();
  const input = live?.device ?? null;
  const current = devices.outputs.find((d) => d.deviceId === state.outputId);
  if (engine && (live || preview) && (!current || wouldLoop(input, current))) {
    const next = pickOutput(devices.outputs, null, input);
    if (next) {
      await routeOutput(next.deviceId, input);
      notify('output', current
        ? `The system default is now the cable Malfezier listens to, so it switched to “${displayName(next)}” to avoid a loop.`
        : `The output was unplugged, so Malfezier switched to “${displayName(next)}”.`);
    } else {
      stopLive();
      notify('output', 'The only output left is the other end of the cable, so Malfezier stopped to avoid a loop.', { kind: 'error' });
    }
    renderDeviceLists();
  }
  // The cable or device came back (after sleep, a driver restart, a replug).
  if (!live && state.wantLive && state.source === 'device' && devices.inputs.some((d) => d.deviceId === state.inputId)) {
    await startLive({ auto: true });
  }
  // Windows may now play somewhere else: keep the silence notice true.
  if (live && silentSince === -1 && $('#notices [data-id="silent"]')) notifySilent();
}

/* ---------------------------------------------------------------- preview */

async function playPreview(buffer, label, { isClip = false } = {}) {
  await ensureEngine();
  if (!devices.hasLabels) await refreshDevices().catch(() => {});
  // Not while live: the live route is already settled, and safe.
  if (!live) await settleOutput(inputDevice()).catch(() => {});
  stopPreviewSource();
  if (live) try { live.source.disconnect(); } catch { /* fine */ }
  const source = new AudioBufferSourceNode(ctx, { buffer, loop: true });
  source.connect(engine.input);
  source.start();
  preview = { source, buffer, label, isClip };
  stopPreviewBtn.disabled = false;
  previewStatus.textContent = devices.hasLabels
    ? `Playing ${label} on a loop.`
    : `Playing ${label} on a loop through the system default output. Silent? That output may be a cable: choose “Show my cables and devices” under Listen to.`;
  syncStatus();
  wakeContext();
}

function stopPreviewSource() {
  if (!preview) return;
  try { preview.source.stop(); } catch { /* already stopped */ }
  preview.source.disconnect();
  preview = null;
}

function stopPreview() {
  stopPreviewSource();
  stopPreviewBtn.disabled = true;
  previewStatus.textContent = 'Or drop an audio file here.';
  if (live) live.source.connect(engine.input);
  else ctx?.suspend();
  syncStatus();
}

async function getClipBuffer() {
  if (clipBuffer) return clipBuffer;
  await ensureEngine();
  const clip = makeMouthyClip({ sampleRate: ctx.sampleRate });
  clipBuffer = ctx.createBuffer(2, clip.channels[0].length, ctx.sampleRate);
  clip.channels.forEach((d, c) => clipBuffer.copyToChannel(d, c));
  return clipBuffer;
}

async function previewFile(file) {
  if (!file) return;
  try {
    await ensureEngine();
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    await playPreview(buffer, `“${file.name}”`);
    dismiss('file');
  } catch {
    notify('file', `Couldn’t read “${file.name}” as audio. Try a WAV, MP3, OGG or M4A file.`, { kind: 'error' });
  }
}

/* --------------------------------------------------------------- applying */

function applyAll({ immediate = false } = {}) {
  const preset = currentPreset();
  const flat = resolve(preset, state.amount);
  engine?.setParams(toEngineParams(preset, flat), { immediate });
  advanced.update(preset, flat, state.pins);
  knob.draw();
  $('#preset-blurb').textContent = preset.blurb || '';
  renderModified();
  $('#delete-preset').hidden = !basePreset().custom;
  persist();
}

function renderModified() {
  const box = $('#modified');
  if (!state.working) {
    box.hidden = true;
    return;
  }
  const base = basePreset();
  const changes = countChanges(state.working, base);
  if (!changes) {
    state.working = null;
    state.pins.clear();
    box.hidden = true;
    return;
  }
  box.hidden = false;
  $('#modified-text').textContent = `You’ve changed ${changes} ${changes === 1 ? 'setting' : 'settings'} in ${base.name}.`;
}

function countChanges(working, base) {
  let n = state.pins.size;
  for (const id of Object.keys(working.on)) if (!!working.on[id] !== !!base.on[id]) n++;
  if (working.noiseColor !== base.noiseColor) n++;
  return n;
}

function editWorking(fn) {
  const w = state.working ? state.working : clonePreset(basePreset());
  fn(w);
  state.working = w;
}

function selectPreset(id) {
  state.presetId = id;
  state.working = null;
  state.pins.clear();
  renderChips();
  applyAll();
}

function renderChips() {
  renderPresetChips($('#preset-list'), allPresets(), state.presetId, selectPreset);
}

/* --------------------------------------------------------------- status */

function setStatus(kind, text) {
  $('#status').dataset.state = kind;
  $('#status-text').textContent = text;
  $('#latency').hidden = kind !== 'live';
  document.title = kind === 'live' ? 'Malfezier · listening' : 'Malfezier';
  renderPath();
}

/** Work the status out from what is actually running. */
function syncStatus() {
  const running = ctx?.state === 'running';
  if (running) needsClick = false;
  if ((live || preview) && needsClick) setStatus('waiting', 'Click anywhere to start the sound');
  else if (preview) setStatus('preview', live ? 'Previewing (live paused)' : 'Previewing');
  else if (live) setStatus('live', 'Listening');
  else setStatus('idle', 'Not listening');
}

function syncPower() {
  const running = !!live;
  powerBtn.textContent = running ? 'Stop listening' : 'Start listening';
  powerBtn.dataset.running = String(running);
}

const formatRate = (hz) => `${+(hz / 1000).toFixed(1)} kHz`;
const BUFFER_NAMES = { interactive: 'shortest delay', balanced: 'balanced buffering', playback: 'steadiest buffering' };

/** What reaches the cable being listened to, judging by Windows' defaults. */
function cableHint(input) {
  const feed = cableFeed(input, devices.outputs);
  if (feed.everything) return 'Windows plays into this cable, so whatever it plays comes out softened.';
  if (feed.everything === false) {
    return `Windows plays to “${feed.systemName}”, so only ${feed.calls ? 'calls and apps' : 'apps'} you point at this cable come out softened.`;
  }
  return 'Whatever plays into this cable comes out softened.';
}

/** The pipe diagram, the hint under the lists and the engine read-out. */
function renderPath() {
  const out = devices.outputs.find((d) => d.deviceId === state.outputId);
  const input = inputDevice();
  // The plates are small: "CABLE Output", not "CABLE Output (VB-Audio Virtual Cable)".
  const plate = (name) => name.replace(/\s*\(.*$/, '') || name;
  $('#pipe-in').textContent = preview ? (preview.isClip ? 'Test clip' : preview.label)
    : live ? plate(live.name)
    : state.source === 'tab' ? 'A browser tab'
    : input ? plate(displayName(input)) : 'No source yet';
  $('#pipe-out').textContent = out ? plate(displayName(out)) : 'System default';
  $('#pipeline').dataset.flow = (live || preview) && ctx?.state === 'running' ? 'on' : 'off';

  $('#path-hint').textContent = live?.kind === 'tab'
    ? 'Chrome silences the tab itself, so you hear only Malfezier’s version. No Windows setting was changed.'
    : live && isVirtual(live.device) ? cableHint(live.device)
    : live ? 'Listening to a device rather than a cable. Use headphones so it can’t hear your speakers.'
    : 'Listen to a virtual cable to soften everything your computer plays, or to a browser tab to soften just that tab with nothing to install.';

  $('#engine-readout').textContent = ctx
    ? `Running at ${formatRate(ctx.sampleRate)} with ${BUFFER_NAMES[state.latencyHint]}.`
    : state.sampleRate ? `Will run at ${formatRate(state.sampleRate)}.` : 'Will run at your output device’s own rate.';
}

function setBypass(on) {
  if (state.bypass === on) return;
  state.bypass = on;
  bypassBtn.setAttribute('aria-pressed', String(on));
  engine?.setBypass(on);
}

/* ------------------------------------------------------------- the loop */

const spectrum = new Spectrum($('#spectrum'));
const meters = new Meters();
let lastFrame = 0;
let lastLatency = 0;
let lastLimiting = -Infinity;
let limitShown = false;

// Past ~6 dB of peak limiting the voice already peaks at the ceiling: more
// output volume only flattens it, it can't make it louder.
const LIMIT_MAXED_DB = 6;

/** Say so (in a live region, only on change) while the volume is maxed out. */
function updateLimitWarning(now, active, limitDb) {
  if (active && limitDb > LIMIT_MAXED_DB) lastLimiting = now;
  const show = active && now - lastLimiting < 2000;
  if (show === limitShown) return;
  limitShown = show;
  $('#limit-warning').textContent = show
    ? 'Maxed out: the voice already peaks at the limit, so turning this up further only flattens it. For more volume, raise your speakers’ own volume in Windows.'
    : '';
}

// Listening, but nothing has arrived for a while: say where to look.
const SILENT_AFTER_MS = 8000;
function watchSilence(now, inDb) {
  if (inDb > -85) {
    if (silentSince === -1) dismiss('silent');
    silentSince = 0;
    return;
  }
  if (silentSince === -1) return; // already said so
  if (!silentSince) silentSince = now;
  if (now - silentSince < SILENT_AFTER_MS) return;
  silentSince = -1;
  notifySilent();
}

/** Say where to look. For a cable, that depends on where Windows sends its sound. */
function notifySilent() {
  if (live.kind === 'tab') {
    notify('silent', 'Nothing is arriving from the tab. If it is playing, choose the tab again and leave “Also share tab audio” on.');
    return;
  }
  if (!isVirtual(live.device)) {
    notify('silent', `Nothing is arriving from “${live.name}”.`);
    return;
  }
  const feed = cableFeed(live.device, devices.outputs);
  if (feed.everything) {
    notify('silent', 'Nothing is playing right now. Windows sends its sound into the cable, so anything you play comes out here, softened. If something is playing, check that app’s own output setting.');
    return;
  }
  const end = feed.endName ? `“${feed.endName}”` : 'the cable';
  const why = feed.everything === false
    ? `Windows plays to “${feed.systemName}”, so only ${feed.calls ? 'calls and apps' : 'apps'} you point at the cable reach Malfezier.`
    : `Only sound played into ${end} reaches Malfezier.`;
  notify('silent', `Nothing is arriving from “${live.name}”. ${why} To soften everything, set the output to ${end} under Settings › System › Sound. For sound in Chrome, listen to a browser tab instead: no Windows change needed.`, {
    action: supportsTabCapture() ? { label: 'Listen to a tab instead', onClick: listenToTab } : null,
  });
}

/** Switch the source to a browser tab, as if it were chosen under Listen to. */
function listenToTab() {
  inputSelect.value = TAB_SOURCE;
  inputSelect.dispatchEvent(new Event('change'));
}

function frame(now) {
  requestAnimationFrame(frame);
  const active = engine && ctx.state === 'running' && (live || preview);
  $('#scope-idle').hidden = !!active;
  if (!active) {
    if (engine) updateLimitWarning(now, false, 0);
    if (lastFrame !== -1) { meters.reset(); spectrum.drawGrid(); lastFrame = -1; }
    return;
  }
  // Reduced motion: a calmer 8 fps display.
  if (reducedMotion() && now - lastFrame < 125) return;
  const dt = lastFrame > 0 ? now - lastFrame : 0;
  lastFrame = now;
  const limitDb = engine.takeLimiterReductionDb();
  updateLimitWarning(now, true, limitDb);
  meters.limit = limitDb;
  spectrum.draw();
  const outDb = engine.levelDb('out');
  const inDb = engine.levelDb('in');
  meters.update(inDb, outDb, now);
  works.turn(outDb, dt);
  if (live && !preview) watchSilence(now, inDb);
  if (live && now - lastLatency > 1000) {
    lastLatency = now;
    const inLat = live.stream.getAudioTracks()[0]?.getSettings?.().latency || 0;
    const ms = Math.round((engine.totalLatency() + inLat + live.source.delay()) * 1000);
    $('#latency').textContent = `${formatRate(ctx.sampleRate)} · about ${ms} ms behind`;
  }
}

/* ----------------------------------------------------------------- wiring */

const powerBtn = $('#power');
const bypassBtn = $('#bypass');
const inputSelect = $('#input-device');
const outputSelect = $('#output-device');
const stopPreviewBtn = $('#stop-preview');
const previewStatus = $('#preview-status');
const amountInput = $('#amount');
const volumeInput = $('#volume');

amountInput.value = String(state.amount);
const knob = initKnob($('#knob'), amountInput);
const works = initWorks($('#works'));
amountInput.addEventListener('input', () => {
  state.amount = Number(amountInput.value);
  applyAll();
});

const advanced = renderModules($('#modules'), {
  onParam(key, value) {
    editWorking((w) => Object.assign(w, pin(w, key, value)));
    state.pins.add(key);
    applyAll();
  },
  onUnpin(key) {
    editWorking((w) => Object.assign(w, unpin(w, basePreset(), key)));
    state.pins.delete(key);
    applyAll();
  },
  onToggle(id, on) {
    editWorking((w) => { w.on = { ...w.on, [id]: on }; });
    applyAll();
  },
  onColor(color) {
    editWorking((w) => { w.noiseColor = color; });
    applyAll();
  },
});

$('#reset-preset').addEventListener('click', () => {
  state.working = null;
  state.pins.clear();
  applyAll();
  $(`#preset-${CSS.escape(state.presetId)}`)?.focus();
});

volumeInput.value = String(state.volume);
const showVolume = () => {
  const v = Number(volumeInput.value);
  $('#volume-out').value = `${v > 0 ? '+' : v < 0 ? '\u2212' : ''}${Math.abs(v)} dB`;
  volumeInput.setAttribute('aria-valuetext', $('#volume-out').value);
  paintRange(volumeInput);
};
showVolume();
volumeInput.addEventListener('input', () => {
  state.volume = Number(volumeInput.value);
  showVolume();
  engine?.setVolume(state.volume);
  persist();
});

powerBtn.addEventListener('click', () => (live ? stopLive() : startLive()));
bypassBtn.addEventListener('click', () => setBypass(!state.bypass));

inputSelect.addEventListener('change', async () => {
  const id = inputSelect.value;
  if (!id) return;
  if (id === GRANT) {
    try {
      await ensurePermission();
      dismiss('start');
    } catch {
      notify('start', 'Audio access is blocked. Click the icon at the left of the address bar and allow the microphone (that is how Chrome names audio inputs).', { kind: 'error' });
    }
    await refreshDevices().catch(() => {});
    inputSelect.focus();
    return;
  }
  const before = { source: state.source, inputId: state.inputId };
  if (id === TAB_SOURCE) {
    state.source = 'tab';
  } else {
    state.source = 'device';
    state.inputId = id;
  }
  persist();
  await startLive();
  // The new choice didn't open while something else was live: keep that.
  const opened = live && (state.source === 'tab' ? live.kind === 'tab' : live.device?.deviceId === state.inputId);
  if (live && !opened) {
    Object.assign(state, before);
    persist();
    renderDeviceLists();
  }
});

outputSelect.addEventListener('change', async () => {
  const prev = state.outputId;
  try {
    await routeOutput(outputSelect.value);
    dismiss('output');
  } catch (err) {
    notify('output', err.message, { kind: 'error' });
    outputSelect.value = devices.outputs.some((d) => d.deviceId === prev) ? prev : 'default';
  }
});

navigator.mediaDevices?.addEventListener?.('devicechange', () => {
  onDeviceChange().catch(() => {});
});

// Engine room: sample rate, buffering, auto-start.
const rateSelect = $('#sample-rate');
const bufferSelect = $('#buffer');
const autoStartBox = $('#autostart');
rateSelect.value = String(state.sampleRate);
bufferSelect.value = state.latencyHint;
autoStartBox.checked = state.autoStart;
async function applyEngineSettings() {
  state.sampleRate = Number(rateSelect.value) || 0;
  state.latencyHint = bufferSelect.value;
  persist();
  rateSelect.disabled = bufferSelect.disabled = true;
  try {
    await rebuildEngine();
  } catch (err) {
    notify('start', `Couldn’t restart the sound: ${err.message}`, { kind: 'error' });
  } finally {
    rateSelect.disabled = bufferSelect.disabled = false;
    renderPath();
  }
}
rateSelect.addEventListener('change', applyEngineSettings);
bufferSelect.addEventListener('change', applyEngineSettings);
autoStartBox.addEventListener('change', () => {
  state.autoStart = autoStartBox.checked;
  persist();
});

$('#play-clip').addEventListener('click', async () => {
  try {
    await playPreview(await getClipBuffer(), 'the test clip', { isClip: true });
  } catch (err) {
    notify('preview', `Couldn’t start the preview: ${err.message}`, { kind: 'error' });
  }
});
$('#preview-file').addEventListener('change', (e) => {
  previewFile(e.target.files[0]);
  e.target.value = '';
});
stopPreviewBtn.addEventListener('click', () => {
  stopPreview();
  $('#play-clip').focus();
});

const previewZone = $('#preview');
previewZone.addEventListener('dragover', (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  previewZone.classList.add('dropping');
});
previewZone.addEventListener('dragleave', (e) => {
  if (!previewZone.contains(e.relatedTarget)) previewZone.classList.remove('dropping');
});
previewZone.addEventListener('drop', (e) => {
  e.preventDefault();
  previewZone.classList.remove('dropping');
  previewFile(e.dataTransfer.files[0]);
});

// Presets: save / export / import / delete
$('#save-preset').addEventListener('click', () => {
  const nameInput = $('#save-name');
  const err = $('#save-error');
  const name = nameInput.value.trim();
  if (!name) {
    err.textContent = 'Give the preset a name first.';
    nameInput.setAttribute('aria-invalid', 'true');
    nameInput.setAttribute('aria-describedby', 'save-error');
    nameInput.focus();
    return;
  }
  err.textContent = '';
  nameInput.removeAttribute('aria-invalid');
  const existing = state.customPresets.find((p) => p.name.toLowerCase() === name.toLowerCase());
  const preset = sanitizePreset({ ...currentPreset(), name, id: existing?.id, blurb: `Your own blend, based on ${basePreset().name}.` });
  if (existing) state.customPresets[state.customPresets.indexOf(existing)] = preset;
  else state.customPresets.push(preset);
  nameInput.value = '';
  selectPreset(preset.id);
  notify('saved', `Saved “${preset.name}”.`);
});
$('#save-name').addEventListener('input', () => {
  $('#save-error').textContent = '';
  $('#save-name').removeAttribute('aria-invalid');
});
$('#export-preset').addEventListener('click', () => {
  const p = currentPreset();
  exportPreset(state.working ? { ...p, name: `${basePreset().name} (changed)` } : p);
});
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const preset = await importPreset(file);
    state.customPresets.push(preset);
    selectPreset(preset.id);
    notify('saved', `Imported “${preset.name}”.`);
  } catch (err) {
    notify('saved', err.message, { kind: 'error' });
  }
});
$('#delete-preset').addEventListener('click', () => {
  const base = basePreset();
  if (!base.custom) return;
  state.customPresets = state.customPresets.filter((p) => p.id !== base.id);
  selectPreset(DEFAULT_PRESET_ID);
  notify('saved', `Deleted “${base.name}”.`);
  $(`#preset-${DEFAULT_PRESET_ID}`)?.focus();
});

// Keyboard shortcuts: hold Space to hear the original, B to switch.
const shortcutsBox = $('#shortcuts');
shortcutsBox.checked = state.shortcuts;
shortcutsBox.addEventListener('change', () => {
  state.shortcuts = shortcutsBox.checked;
  persist();
});
const typingTarget = (el) => el?.closest?.('button, select, textarea, summary, a, label, input:not([type="range"])');
let spaceHeld = false;
document.addEventListener('keydown', (e) => {
  if (!state.shortcuts || e.ctrlKey || e.metaKey || e.altKey || typingTarget(e.target)) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat && !spaceHeld) {
      spaceHeld = true;
      setBypass(true);
    }
  } else if (e.key === 'b' || e.key === 'B') {
    if (!e.repeat) setBypass(!state.bypass);
  }
});
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space' && spaceHeld) {
    spaceHeld = false;
    setBypass(false);
  }
});
window.addEventListener('blur', () => {
  if (spaceHeld) {
    spaceHeld = false;
    setBypass(false);
  }
});

/* ------------------------------------------------------------------ boot */

const canRun = window.isSecureContext && 'AudioWorkletNode' in window;

/** Where GitHub Pages publishes this repository. */
const ONLINE_COPY = 'https://indigosoul85.github.io/malfezier/';

/** Malfezier runs from its own local server or from any https address. */
function whyItCantRun() {
  if (location.protocol === 'file:') {
    return 'Malfezier can’t process audio when opened as a file. Use the online copy, or run start.cmd (or npm start) and use the address it opens.';
  }
  if (!window.isSecureContext) {
    return 'Browsers only allow audio processing on secure pages. Use the online copy, or run Malfezier on this computer with start.cmd.';
  }
  return 'This browser can’t process audio the way Malfezier needs. Use a recent Chrome or Edge.';
}
if (!canRun) {
  const elsewhere = location.protocol === 'file:' || !window.isSecureContext;
  notify('env', whyItCantRun(), {
    kind: 'error',
    dismissible: false,
    action: elsewhere ? { label: 'Open the online copy', href: ONLINE_COPY } : null,
  });
  powerBtn.disabled = true;
}

renderChips();
applyAll();
syncStatus();
renderDeviceLists();
requestAnimationFrame(frame);

(async () => {
  if (!canRun || !navigator.mediaDevices?.enumerateDevices) return;
  await refreshDevices().catch(() => {});
  if (state.autoStart && state.source === 'device' && state.inputId && (await permissionState()) === 'granted') {
    await startLive({ auto: true });
  }
})();

// Exposed for the self-test and debugging in DevTools.
window.malfezier = { state, get engine() { return engine; }, get ctx() { return ctx; } };
