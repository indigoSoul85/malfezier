// Takes captured sound off the browser as it arrives and hands it to the
// intake worklet. It has a thread of its own, so nothing the page does can
// hold a packet up.

onmessage = async ({ data: { readable, packets } }) => {
  const reader = readable.getReader();
  for (;;) {
    const { value: packet, done } = await reader.read();
    if (done) return;
    const channels = [];
    for (let c = 0; c < Math.min(2, packet.numberOfChannels); c++) {
      const x = new Float32Array(packet.numberOfFrames);
      packet.copyTo(x, { planeIndex: c, format: 'f32-planar' });
      channels.push(x);
    }
    packets.postMessage({ channels, rate: packet.sampleRate }, channels.map((x) => x.buffer));
    packet.close();
  }
};
