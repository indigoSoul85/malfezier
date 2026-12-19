# Malfezier

Modern microphones capture lip smacks, saliva clicks, popping P's, sibilance and over-articulated consonants far too clearly. Malfezier sits between the sound and your speakers or headphones and softens that on purpose. Turn one dial until it stops bothering you.

It runs in Chrome or Edge as a plain web page, either from a hosted copy or from your own computer. All processing happens in your browser: no audio is uploaded, there is no account, and there are no npm dependencies. It works with the sound setup you already have: it doesn't need a particular sample rate, a particular cable, or any Windows setting changed.

## Quick start

Open Malfezier one of two ways:

- **Hosted copy**: if this repository publishes to GitHub Pages, the link is in its *About* box. Nothing to install.
- **On your own computer**: install [Node.js](https://nodejs.org/) 20 or newer, download this repository, and double-click `start.cmd` (or run `npm start`). Chrome opens at <http://127.0.0.1:5173/>.

Then pick what to listen to under **Sound path › Listen to**. Settings are remembered per address, so the hosted copy and a local copy keep separate presets (use Export and Import to move them).

### One browser tab (nothing to install)

1. Choose **A browser tab**.
2. Pick the tab in Chrome's picker and leave *Also share tab audio* on.

Chrome silences the tab itself, so you hear only the softened version. No Windows setting changes, and everything else on the computer sounds as it did.

### Everything your computer plays (a virtual cable)

1. **Install a virtual cable once.** The free [VB-CABLE](https://vb-audio.com/Cable/) works well (run its installer as administrator, then restart Windows). VoiceMeeter, Virtual Audio Cable, Hi-Fi Cable and BlackHole are recognised too.
2. **Send sound into the cable**, as much or as little as you like:
   - *Everything*: in *Settings › System › Sound*, set the output device to **CABLE Input**.
   - *One app*: set that app's output to the cable in *Settings › System › Sound › Volume mixer*.
   - *Calls only*: in the classic *Sound* control panel (`mmsys.cpl`), set the cable as the *Default Communication Device*, or pick it as the speaker inside Teams, Zoom or Discord.
3. Press **Start listening** and allow audio access. Chrome calls this "microphone" access; it's how Chrome reaches the cable. Malfezier suggests the cable's other end (**CABLE Output**) as the input and your speakers as the output. Both are yours to change.

If the cable is your Windows output, the taskbar volume now controls the cable. Set your real speakers' own volume under *Settings › System › Sound › All sound devices*.

> **Sound gone?** If Windows plays into a cable and the Malfezier tab is closed, press **Win+Ctrl+V** and pick your speakers to switch back.

## Using it

| Control | What it does |
|---|---|
| **The dial** (0–100) | One knob for everything. Each preset defines a subtle end (0) and a full end (100); the dial moves every setting between them. Frequencies move on a log scale. |
| **Character** | *Soft Focus* (start here) · *Telephone* · *AM Radio* · *Cassette* · *Vinyl* · *Walkie-Talkie* · *Next Room* |
| **Hear original** | A/B comparison. **Hold Space** to hear the untouched audio, or press **B** to switch. It crossfades so it doesn't click. You can turn off the shortcuts in the footer. |
| **What's being taken off** | The original spectrum against what you hear. The hatched area is what was removed. |
| **Mouth noise removed** | How hard the Mouth Tamer is ducking clicks, P/B pops and "s" sounds right now. |
| **Output volume** and **Peak limiting** | Turn the volume up as far as you like: the output stage keeps every peak under −1 dBFS without crackling. The *Peak limiting* meter shows how hard it is working. Past about 6 dB the voice is already as loud as it can get, and the page says *Maxed out*. Raise your speakers' own volume in Windows from there. |
| **Sound path** | *Listen to*: a browser tab, any virtual cable, or any other input. *Play through*: any output, including the system default and a second cable (to feed a recorder, say). The pipe diagram shows the route, and runs while sound is passing. The only route refused is the other end of the cable being listened to, because that would loop. If the system default later becomes that cable, Malfezier moves to your speakers and says so. |
| **Engine room** | *Sample rate*: match the output device (the default), or 44.1, 48, 88.2 or 96 kHz. *Buffering*: shortest delay, balanced, or steadiest. *Start listening when this page opens* resumes a cable or device on its own. |
| **Try it on a sample** | Play the built-in test clip (synthetic vowels, lip smacks, P pops and sibilants) or any audio file through the same settings. You don't need a cable for this. |
| **Fine-tune each stage** | Per-stage switches and sliders. Moving a slider *holds* that value, so the dial stops moving it. "Follow the dial again" releases it. Save, export or import presets as JSON. |

Settings, devices and your presets are remembered in the browser. If a cable or device disappears (sleep, a driver restart, a replug), Malfezier picks it up again when it comes back.

## How it works

```
source ───────► input ─┬─► dry ───────────────────────────────────────────┐ (Hear original)
                       └─► Mouth Tamer ► Compressor ► Saturation ► Lo-fi ─┬─► Tone ► Wobble ► Smear ─► wet
                                                              Noise bed ─┘                              ▼
                                                                   mix ► volume ► phase rotator ► limiter ► your speakers
```

- **Mouth Tamer** (AudioWorklet): the core feature. It splits the audio into three bands with Linkwitz-Riley crossovers at about 150 Hz and 3 kHz, so the bands sum back to the original. Everything is ducked with a 5 ms lookahead, so the correction lands before the sound does.
  - **Clicks and smacks**: a fast envelope of the top band is compared with a slow one. Only the top band is ducked.
  - **Sibilance**: 5–9 kHz energy is compared with the whole signal. Only the top band is ducked.
  - **P and B pops**: the air blast of a plosive hits the mic as a sudden low thump below 150 Hz that is louder than the voice itself. When the low band jumps 6 dB over its recent level *and* outweighs the voice band, the low band is ducked (up to *Pop softening*) and the voice band slightly, for about 30 ms. A steady bass line or a deep voice doesn't trigger it.
  - The voice body is untouched the rest of the time.
- **Compressor, Tone, Wobble, Smear**: native Web Audio nodes. Tone comes *after* the distortion stages, so it band-limits the harmonics and hiss they add, the way a phone line or radio speaker would.
- **Saturation**: a tanh waveshaper with 4× oversampling. The curve covers ±4 (+12 dB of headroom), so loud peaks such as a P pop bend smoothly instead of hard-clipping at the edge of the shaper.
- **Lo-fi and Noise bed**: AudioWorklets. The noise bed can follow the speech level, so it masks mouth sounds without hissing in silence.
- **Level-neutral by design**: make-up gains cancel Web Audio's hidden compressor make-up and compensate for band-limiting and saturation. Turning the dial changes the *character*, not just the volume, which keeps A/B comparisons honest. The self-test enforces ±3 dB across all presets.
- **Output stage** (AudioWorklet), always on:
  - **Phase rotator**: four all-pass filters at 350 Hz. A voice's waveform is spiky because each glottal pulse lines its harmonics up, so its peaks sit far above its average level. The all-passes leave every frequency at the same level but shift the low harmonics by a few milliseconds, which spreads the spikes out. On the test voices that's 3.7–5.3 dB lower peaks with the same loudness, so the voice can go that much louder before anything is limited. Broadcast voice processors use the same trick.
  - **Look-ahead limiter**: it sees each peak 5 ms early and lowers the gain along a smooth curve that arrives just in time, so nothing ever crosses −1 dBFS. After a peak it holds the gain for 15 ms, longer than half a bass cycle, and then releases over about 120 ms. It never rides individual waveform cycles, which is what made the old limiter crackle when pushed. A 60 Hz tone limited by 9 dB comes out with no measurable distortion (the old one: 1.2%).

The DSP lives in `public/dsp/` as plain JS classes. The AudioWorklets (`public/worklets/`) are thin wrappers around them, so the same code is unit-tested in Node.

## Development

```sh
npm start          # serve on http://127.0.0.1:5173 and open Chrome
npm run serve      # same, without opening a browser
npm test           # DSP (at 44.1 to 96 kHz), routing, macro, loudness and curve unit tests (node:test)
npm run make-clip  # writes test/fixtures/mouthy.wav
```

The server uses port 5173. If another copy is already running there, `start.cmd` just opens it. If a different program holds the port, it moves to the next free one up to 5182 (settings are remembered per port). Choose a port yourself with `npm start -- --port=5200` or the `PORT` environment variable.

Open <http://127.0.0.1:5173/selftest.html> to render the test clip through the **real** engine and worklets (OfflineAudioContext). It checks click and sibilance reduction, voice preservation, latency, and loudness across every preset.

| Path | Role |
|---|---|
| `server.mjs` | Zero-dependency static server, loopback only |
| `public/app/engine.js` | The Web Audio graph (works on live and offline contexts) |
| `public/app/presets.js`, `macro.js` | Parameter table, presets, dial interpolation, preset sanitizing |
| `public/app/devices.js` | Device discovery, virtual-cable detection, tab capture, feedback guard |
| `public/app/ui.js`, `main.js` | Interface and app wiring |
| `public/app/gears.js` | Gear outlines and meshing for the gauge and the masthead gear train |
| `public/styles.css`, `public/patent.svg` | The steampunk look: brass, stitched leather, parchment chart, patent-drawing backdrop |
| `public/dsp/*` | Pure DSP: biquads, Mouth Tamer, lo-fi, noise, phase rotator, limiter |

## Troubleshooting

- **start.cmd says Node.js wasn't found**: `start.cmd` uses `node` from the Windows PATH. If that fails, it looks for the newest Node 20+ in the usual places (nvm, nvm-windows, fnm, Volta, or the official installer). Node that exists only inside Git Bash, set up by nvm in `~/.bashrc`, is found this way too. If it still fails, install Node from <https://nodejs.org/> or run `npm start` from a terminal where `node` works.
- **No sound at all**: if Windows plays into a cable, Malfezier must be listening to it. Press Win+Ctrl+V to get your speakers back. After about eight seconds of silence the page says where to look.
- **"No virtual cable was found"**: listen to a browser tab instead, or install a cable and restart Windows, then reload the page.
- **A tab plays twice**: share a single tab, not a window or screen. Only a tab can be silenced at its source.
- **Output list shows "(would loop back)"**: that output is the other end of the cable being listened to. Every other output, other cables included, is allowed.
- **"Click anywhere to start the sound"**: Chrome holds sound back on a page that hasn't been clicked yet. This shows after an automatic start.
- **Crackles or dropouts**: open *Engine room* and choose steadier buffering. If they build up over time, the cable and your sound card are drifting apart: set both cable endpoints to the same rate as your speakers in the classic Sound control panel. Drift compensation isn't built yet.
- **Not loud enough**: first make sure your real speakers' own volume is up. With a cable as the Windows output, the taskbar volume controls the cable, not your speakers. Then turn up *Output volume* until *Peak limiting* shows a few dB. If the page says *Maxed out*, more Output volume won't help; the speakers' own volume will.
- **P pops still come through**: open *Fine-tune each stage* and raise *Pop softening* or *Pop sensitivity* in the Mouth Tamer.
- **Delay**: the page shows the estimated delay while listening, usually a few tens of milliseconds. For video, that can put lips slightly out of sync.

Best in Chrome or Edge 110 or newer. Browsers that can't choose an output device play through the system default. Written for Windows; the cable names it recognises include macOS ones.

## Publishing your own copy

Everything the browser needs is in `public/`, with relative paths throughout, so any static HTTPS host works. For GitHub Pages, `.github/workflows/pages.yml` runs the tests and publishes `public/` on every push to `main`. Turn it on once under *Settings › Pages › Source: GitHub Actions*.

## License

[MIT](LICENSE)
