// Audio sources and outputs: device discovery, virtual-cable detection,
// browser-tab capture and the feedback guard.
//
// Nothing here insists on one particular setup. Any virtual cable works, the
// system default output is a valid choice, and a browser tab can be captured
// with no cable at all. The only thing refused is a route that would feed
// Malfezier's output straight back into its own input.

/** Virtual audio cables: what plays into one end comes out of the other. */
const VIRTUAL_RE = /VB-Audio|\bCABLE(-[A-D])? (Input|Output)\b|VoiceMeeter|Virtual Audio Cable|Virtual Cable|Hi-Fi Cable|BlackHole|Soundflower|Loopback Audio/i;
const CABLE_OUT_RE = /\bCABLE Output\b/i;
/** Inputs that record what a real output is playing. */
const MONITOR_RE = /Stereo Mix|What U Hear|Wave Out Mix|^Monitor of /i;
const PSEUDO_PREFIX_RE = /^(Default|Communications)\s+-\s+/i;

/** Special values of the "Listen to" choice that are not devices. */
export const TAB_SOURCE = '@tab';

/** The device's own name, without Chrome's "Default - " prefix. */
export const realName = (d) => (d?.label || '').replace(PSEUDO_PREFIX_RE, '');

export const isVirtual = (d) => VIRTUAL_RE.test(realName(d));
export const isMonitor = (d) => MONITOR_RE.test(realName(d));
export const isPseudo = (d) => d?.deviceId === 'default' || d?.deviceId === 'communications';

/** How a device is shown in the lists. */
export function displayName(d) {
  if (!d) return '';
  const name = realName(d);
  if (d.deviceId === 'default') return name ? `System default (${name})` : 'System default';
  if (d.deviceId === 'communications') return name ? `Default for calls (${name})` : 'Default for calls';
  return name || 'Unnamed device';
}

/**
 * Two ends of one cable share a name once "Input"/"Output" is taken out:
 * "CABLE Input (VB-Audio Virtual Cable)" and "CABLE Output (VB-Audio Virtual
 * Cable)" match; "CABLE-A Input (VB-Audio Cable A)" is a different cable.
 */
export function cableKey(d) {
  return realName(d)
    .replace(/\b(Input|Output|In|Out|\d+ch)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Would playing into `output` come straight back in through `input`? */
export function wouldLoop(input, output) {
  if (!input || !output) return false;
  if (!isVirtual(input) || !isVirtual(output)) return false;
  if (input.groupId && output.groupId && input.groupId === output.groupId) return true;
  return cableKey(input) === cableKey(output);
}

/**
 * Where Windows sends its sound, seen from the cable `input`: does the system
 * default (everything) or the default for calls play into this cable? null
 * while the names are still hidden. Also names the default output and the
 * cable's other end ("CABLE Input" rather than its 16-channel twin).
 */
export function cableFeed(input, outputs = []) {
  const named = (id) => outputs.find((d) => d.deviceId === id && realName(d));
  const sys = named('default');
  const calls = named('communications');
  const ends = outputs.filter((d) => !isPseudo(d) && wouldLoop(input, d));
  const end = ends.find((d) => !/\b\d+\s?ch\b/i.test(realName(d))) || ends[0];
  return {
    everything: sys ? wouldLoop(input, sys) : null,
    calls: calls ? wouldLoop(input, calls) : null,
    systemName: sys ? realName(sys) : '',
    endName: end ? realName(end) : '',
  };
}

/** Throws if routing to `output` would feed it back into `input`. */
export function assertNoLoop(input, output) {
  if (wouldLoop(input, output)) {
    throw new Error(`“${displayName(output)}” is the other end of the cable Malfezier is listening to, so the sound would loop. Pick your speakers, headphones or a different cable.`);
  }
}

export function supportsSinkId() {
  return typeof AudioContext !== 'undefined' && 'setSinkId' in AudioContext.prototype;
}

export function supportsTabCapture() {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
}

/** The sinkId for AudioContext: the system default is the empty string. */
export const sinkIdFor = (deviceId) => (!deviceId || deviceId === 'default' ? '' : deviceId);

/** 'granted' | 'prompt' | 'denied' | 'unknown', without ever prompting. */
export async function permissionState() {
  try {
    return (await navigator.permissions.query({ name: 'microphone' })).state;
  } catch {
    return 'unknown';
  }
}

/** Ask for audio-input permission once, so device names become visible. */
export async function ensurePermission() {
  const s = await navigator.mediaDevices.getUserMedia({ audio: true });
  s.getTracks().forEach((t) => t.stop());
}

const plain = (d) => ({ deviceId: d.deviceId, groupId: d.groupId || '', label: d.label || '', kind: d.kind });

/**
 * Sort raw MediaDeviceInfo into the lists the app shows. Before audio access
 * is granted Chrome hides names and ids, so inputs are empty and the only
 * output is the system default. Without setSinkId the browser can only play
 * through the system default either.
 */
export function sortDevices(all, { canChooseOutput = true } = {}) {
  const named = all.filter((d) => d.deviceId && d.label).map(plain);
  const inputs = named.filter((d) => d.kind === 'audioinput');
  let outputs = named.filter((d) => d.kind === 'audiooutput');
  const pseudoLast = (list) => [...list.filter((d) => !isPseudo(d)), ...list.filter(isPseudo)];
  if (!canChooseOutput) outputs = outputs.filter((d) => d.deviceId === 'default');
  if (!outputs.some((d) => d.deviceId === 'default')) {
    outputs.push({ deviceId: 'default', groupId: '', label: '', kind: 'audiooutput' });
  }
  return { inputs: pseudoLast(inputs), outputs: pseudoLast(outputs), hasLabels: named.length > 0 };
}

export async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  return sortDevices(all, { canChooseOutput: supportsSinkId() });
}

/** The saved input if it is still there, otherwise the most likely cable. */
export function pickInput(inputs, savedId) {
  const real = inputs.filter((d) => !isPseudo(d));
  return (
    inputs.find((d) => d.deviceId === savedId) ||
    real.find((d) => CABLE_OUT_RE.test(d.label)) ||
    real.find(isVirtual) ||
    null
  );
}

/**
 * The saved output if it is still there and safe. Otherwise: when listening
 * to a cable, the system default is usually that same cable, so prefer real
 * speakers; when listening to anything else, the system default is right.
 */
export function pickOutput(outputs, savedId, input = null) {
  const safe = outputs.filter((d) => !wouldLoop(input, d));
  const saved = safe.find((d) => d.deviceId === savedId);
  if (saved) return saved;
  const def = safe.find((d) => d.deviceId === 'default');
  if (!input || !isVirtual(input)) return def || safe[0] || null;
  return (
    safe.find((d) => !isPseudo(d) && !isVirtual(d)) ||
    (def && !isVirtual(def) ? def : null) ||
    safe.find((d) => !isPseudo(d)) ||
    def ||
    null
  );
}

/** Open a capture device with every "helpful" voice-call processing turned off. */
export function openInput(deviceId, { sampleRate = 0 } = {}) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: { exact: deviceId },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
      ...(sampleRate ? { sampleRate: { ideal: sampleRate } } : {}),
      latency: { ideal: 0.01 },
    },
  });
}

/**
 * Capture the sound of a browser tab. Chrome silences the tab's own playback
 * (suppressLocalAudioPlayback), so only the processed sound is heard and no
 * Windows setting has to change. Must be called from a click or key press.
 *
 * Resolves to { stream, surface, suppressed }. Throws a readable error when
 * the share has no sound or would feed back.
 */
export async function openTabCapture() {
  if (!supportsTabCapture()) {
    throw new Error('This browser can’t share a tab’s sound. Use Chrome or Edge, or listen to a cable instead.');
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      // A picture is required by the API; ask for as little of it as possible.
      video: { displaySurface: 'browser', frameRate: { max: 1 } },
      audio: {
        suppressLocalAudioPlayback: true,
        restrictOwnAudio: true,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
      systemAudio: 'include',
      preferCurrentTab: false,
    });
  } catch (err) {
    if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
      throw Object.assign(new Error('No tab was chosen.'), { cancelled: true });
    }
    throw err;
  }
  const stop = () => stream.getTracks().forEach((t) => t.stop());
  const audio = stream.getAudioTracks()[0];
  if (!audio) {
    stop();
    throw new Error('That share has no sound. Choose a tab again and turn on “Also share tab audio” at the bottom of Chrome’s picker.');
  }
  const surface = stream.getVideoTracks()[0]?.getSettings?.().displaySurface || 'browser';
  const settings = audio.getSettings?.() || {};
  if (surface !== 'browser' && settings.restrictOwnAudio !== true) {
    // System-wide capture includes Malfezier's own output: an echo loop.
    stop();
    throw new Error('Sharing a whole screen or window would feed Malfezier’s own sound back in. Choose a tab in Chrome’s picker, or listen to a cable to cover everything.');
  }
  return { stream, surface, suppressed: settings.suppressLocalAudioPlayback === true };
}
