// Live sound into the audio graph.
//
//   captured track ─► worker ─► intake worklet ─► engine
//
// The browser has a node for this (MediaStreamAudioSourceNode), but now and
// then it skips 10 ms or leaves a hole that long, which is heard as a tick.
// The intake holds a few hundredths of a second in reserve against that (see
// dsp/intake.js). Browsers that can't hand over the raw sound still get the
// plain node.

/** Seconds of sound to hold back at first, per buffering choice. It grows if packets come later than that. */
const RESERVE = { interactive: 0.03, balanced: 0.045, playback: 0.08 };

/**
 * A source node for a captured stream, with `delay()` (s) and `close()`.
 * @param {AudioContext} ctx
 * @param {MediaStream} stream
 */
export async function openIntake(ctx, stream, { buffering = 'interactive', workletBase = new URL('../worklets/', import.meta.url) } = {}) {
  try {
    if (typeof MediaStreamTrackProcessor !== 'function') throw new Error('no raw sound here');
    await ctx.audioWorklet.addModule(new URL('intake.worklet.js', workletBase));
    const node = new AudioWorkletNode(ctx, 'intake', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { reserve: RESERVE[buffering] },
    });
    // A copy, so that closing this lets go of everything without stopping
    // the caller's own track.
    const track = stream.getAudioTracks()[0].clone();
    const { readable } = new MediaStreamTrackProcessor({ track });
    const worker = new Worker(new URL('./intake-worker.js', import.meta.url), { type: 'module' });
    const { port1, port2 } = new MessageChannel();
    node.port.postMessage({ packets: port2 }, [port2]);
    worker.postMessage({ readable, packets: port1 }, [readable, port1]);

    let reserve = RESERVE[buffering];
    node.holes = 0;
    node.port.onmessage = ({ data }) => {
      reserve = data.reserve;
      node.holes = data.holes;
    };
    node.delay = () => reserve;
    node.close = () => {
      node.disconnect();
      node.port.postMessage({ close: true });
      track.stop();
      worker.terminate();
    };
    return node;
  } catch {
    const node = new MediaStreamAudioSourceNode(ctx, { mediaStream: stream });
    node.delay = () => 0;
    node.close = () => node.disconnect();
    return node;
  }
}
