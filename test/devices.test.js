import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isVirtual, isMonitor, displayName, cableKey, wouldLoop, assertNoLoop,
  sortDevices, pickInput, pickOutput, sinkIdFor, cableFeed,
} from '../public/app/devices.js';

const dev = (kind, deviceId, label, groupId = '') => ({ kind, deviceId, label, groupId });
const cableIn = dev('audiooutput', 'ci', 'CABLE Input (VB-Audio Virtual Cable)');
const cableOut = dev('audioinput', 'co', 'CABLE Output (VB-Audio Virtual Cable)');
const cableAIn = dev('audiooutput', 'cai', 'CABLE-A Input (VB-Audio Cable A)');
const speakers = dev('audiooutput', 'sp', 'Speakers (Realtek(R) Audio)');
const headset = dev('audiooutput', 'hs', 'Headphones (USB Audio)');
const mic = dev('audioinput', 'mic', 'Microphone (USB Audio)');
const defSpeakers = dev('audiooutput', 'default', 'Default - Speakers (Realtek(R) Audio)');
const defCable = dev('audiooutput', 'default', 'Default - CABLE Input (VB-Audio Virtual Cable)');

test('recognises virtual cables from several makers, not just VB-CABLE', () => {
  for (const label of [
    'CABLE Output (VB-Audio Virtual Cable)',
    'CABLE-B Output (VB-Audio Cable B)',
    'VoiceMeeter Output (VB-Audio VoiceMeeter VAIO)',
    'Line 1 (Virtual Audio Cable)',
    'Hi-Fi Cable Output (VB-Audio Hi-Fi Cable)',
    'BlackHole 2ch (Virtual)',
    'Default - CABLE Output (VB-Audio Virtual Cable)',
  ]) assert.ok(isVirtual({ label }), label);
  for (const label of ['Microphone (USB Audio)', 'Speakers (Realtek(R) Audio)', 'Stereo Mix (Realtek(R) Audio)', '']) {
    assert.ok(!isVirtual({ label }), label);
  }
  assert.ok(isMonitor({ label: 'Stereo Mix (Realtek(R) Audio)' }));
  assert.ok(!isMonitor(mic));
});

test('names the system defaults by what they point at', () => {
  assert.equal(displayName(defSpeakers), 'System default (Speakers (Realtek(R) Audio))');
  assert.equal(displayName(dev('audiooutput', 'default', '')), 'System default');
  assert.equal(displayName(dev('audiooutput', 'communications', 'Communications - Headset')), 'Default for calls (Headset)');
  assert.equal(displayName(speakers), 'Speakers (Realtek(R) Audio)');
});

test('only the two ends of the same cable count as a loop', () => {
  assert.equal(cableKey(cableIn), cableKey(cableOut));
  assert.ok(wouldLoop(cableOut, cableIn));
  assert.ok(wouldLoop(cableOut, defCable), 'a system default that points at the cable loops too');
  assert.ok(!wouldLoop(cableOut, cableAIn), 'a second cable is a fine place to send the result');
  assert.ok(!wouldLoop(cableOut, speakers));
  assert.ok(!wouldLoop(mic, cableIn), 'a microphone cannot hear a cable');
  assert.ok(!wouldLoop(null, cableIn), 'tab capture has no input device to loop into');
  assert.ok(wouldLoop(
    dev('audioinput', 'a', 'Line 1 (Virtual Audio Cable)', 'g1'),
    dev('audiooutput', 'b', 'Line 1 (Virtual Audio Cable)', 'g1'),
  ));
  assert.throws(() => assertNoLoop(cableOut, cableIn), /loop/);
  assert.doesNotThrow(() => assertNoLoop(cableOut, cableAIn));
});

test('says whether Windows plays into the cable being listened to', () => {
  const in16 = dev('audiooutput', 'c16', 'CABLE In 16ch (VB-Audio Virtual Cable)');
  const def16 = dev('audiooutput', 'default', 'Default - CABLE In 16ch (VB-Audio Virtual Cable)');
  const callsCable = dev('audiooutput', 'communications', 'Communications - CABLE Input (VB-Audio Virtual Cable)');
  const callsSpeakers = dev('audiooutput', 'communications', 'Communications - Speakers (Realtek(R) Audio)');
  for (const def of [defCable, def16]) {
    const feed = cableFeed(cableOut, [def, callsCable, speakers, in16, cableIn]);
    assert.equal(feed.everything, true, def.label);
    assert.equal(feed.endName, 'CABLE Input (VB-Audio Virtual Cable)', 'the plain input, not its 16-channel twin');
  }
  assert.deepEqual(cableFeed(cableOut, [defSpeakers, callsCable, speakers, cableIn]), {
    everything: false, calls: true, systemName: 'Speakers (Realtek(R) Audio)', endName: 'CABLE Input (VB-Audio Virtual Cable)',
  });
  assert.equal(cableFeed(cableOut, [defSpeakers, callsSpeakers, speakers, cableIn]).calls, false);
  assert.equal(cableFeed(cableOut, [defSpeakers, cableAIn]).endName, '', 'a second cable is not this one’s other end');
  assert.deepEqual(cableFeed(cableOut, [dev('audiooutput', 'default', '')]), { everything: null, calls: null, systemName: '', endName: '' },
    'names still hidden: unknown, not "no"');
});

test('before audio access is granted there is still a system default output', () => {
  const hidden = [dev('audioinput', '', ''), dev('audiooutput', '', '')];
  const { inputs, outputs, hasLabels } = sortDevices(hidden);
  assert.equal(inputs.length, 0);
  assert.deepEqual(outputs.map((d) => d.deviceId), ['default']);
  assert.equal(hasLabels, false);
});

test('lists real devices first and keeps the system defaults', () => {
  const { inputs, outputs } = sortDevices([dev('audioinput', 'default', 'Default - Microphone (USB Audio)'), mic, cableOut, defCable, cableIn, speakers]);
  assert.deepEqual(inputs.map((d) => d.deviceId), ['mic', 'co', 'default']);
  assert.deepEqual(outputs.map((d) => d.deviceId), ['ci', 'sp', 'default']);
  const fixed = sortDevices([defSpeakers, speakers, headset], { canChooseOutput: false });
  assert.deepEqual(fixed.outputs.map((d) => d.deviceId), ['default']);
});

test('input: the saved one, else a cable, else nothing', () => {
  assert.equal(pickInput([mic, cableOut], 'mic').deviceId, 'mic');
  assert.equal(pickInput([mic, cableOut], 'gone').deviceId, 'co');
  assert.equal(pickInput([mic], null), null);
  const vm = dev('audioinput', 'vm', 'VoiceMeeter Output (VB-Audio VoiceMeeter VAIO)');
  assert.equal(pickInput([mic, vm], null).deviceId, 'vm');
});

test('output: honours any saved choice that does not loop', () => {
  const outs = [cableIn, cableAIn, speakers, headset, defCable];
  assert.equal(pickOutput(outs, 'hs', cableOut).deviceId, 'hs');
  assert.equal(pickOutput(outs, 'cai', cableOut).deviceId, 'cai', 'chaining into another cable is allowed');
  assert.equal(pickOutput(outs, 'ci', cableOut).deviceId, 'sp', 'the same cable is not');
  assert.equal(pickOutput(outs, 'default', cableOut).deviceId, 'sp', 'nor a default that points at it');
  assert.equal(pickOutput(outs, null, cableOut).deviceId, 'sp');
});

test('output: with no cable in play the system default is the right answer', () => {
  const outs = [speakers, headset, defSpeakers];
  assert.equal(pickOutput(outs, null, null).deviceId, 'default');
  assert.equal(pickOutput(outs, null, mic).deviceId, 'default');
  assert.equal(pickOutput(outs, 'default', cableOut).deviceId, 'default', 'calls-only routing: default is the speakers');
  assert.equal(pickOutput([cableIn, defCable], null, cableOut), null, 'nowhere safe to play');
  assert.equal(pickOutput([cableIn, defCable], null, null).deviceId, 'default', 'tab capture may play into a cable');
});

test('the system default is the empty sink id', () => {
  assert.equal(sinkIdFor('default'), '');
  assert.equal(sinkIdFor(null), '');
  assert.equal(sinkIdFor('abc'), 'abc');
});
