# Malfezier

Modern microphones capture lip smacks, saliva clicks, popping P's, sibilance and over-articulated consonants far too clearly. Malfezier sits between the sound and your speakers or headphones and softens that on purpose. Turn one dial until it stops bothering you.

It runs in Chrome or Edge as a plain web page: open **<https://indigosoul85.github.io/malfezier/>**, or run it from your own computer. All processing happens in your browser: no audio is uploaded, there is no account, and there are no npm dependencies. It works with the sound setup you already have: it doesn't need a particular sample rate, a particular cable, or any Windows setting changed.

## Quick start

1. Open **<https://indigosoul85.github.io/malfezier/>** in Chrome or Edge. There is nothing to install.
2. Press **Play test clip** under *Try it on a sample* and turn the dial to hear what it does. Hold **Space** to compare with the original.
3. To soften real sound, choose a source under **Sound path › Listen to** and press **Start listening**. A browser tab needs nothing else. For everything your computer plays, set up a virtual cable once ([below](#everything-your-computer-plays-a-virtual-cable)).

### Using the online copy

- **Chrome asks to use your microphone** the first time you choose a cable or device: that's its name for every audio input, cables included. Allow it for the site, not just this time, if you want *Start listening when this page opens* to work.
- **Nothing leaves your computer.** GitHub only serves the page's files. The sound is processed in your browser and never uploaded.
- **Settings and presets stay in this browser.** A copy run on your own computer keeps its own; move presets between them with *Export* and *Import* under *Fine-tune each stage*.
- **It updates itself** whenever this repository changes. Reload the page for the newest version.
- **Keep the tab open while you listen**, and bookmark it for next time. It needs an internet connection to open; to use Malfezier offline, run it on your own computer.

### On your own computer

Install [Node.js](https://nodejs.org/) 20 or newer, download [this repository](https://github.com/indigoSoul85/malfezier) (*Code › Download ZIP*, then unzip it), and double-click `start.cmd` (or run `npm start`). Chrome opens at <http://127.0.0.1:5173/>. This copy works offline and stays at the version you downloaded. Opening `index.html` straight from the folder doesn't work: browsers won't run the page from a file.

## Choosing what to soften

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

If the cable is your Windows output, the taskbar volume now controls the cable, not your speakers. Leave it at 100% and set your speakers' own volume under *Settings › System › Sound › All sound devices*, or you only get part of their range.

> **Sound gone?** If Windows plays into a cable and the Malfezier tab is closed, press **Win+Ctrl+V** and pick your speakers to switch back.

## Using it

| Control | What it does |
|---|---|
| **The dial** (0–100) | One knob for everything. Each preset defines a subtle end (0) and a full end (100); the dial moves every setting between them. Frequencies move on a log scale. |
| **Character** | *Soft Focus* (start here) · *Telephone* · *AM Radio* · *Cassette* · *Vinyl* · *Walkie-Talkie* · *Next Room* |
| **Hear original** | A/B comparison. **Hold Space** to hear the untouched audio, or press **B** to switch. It crossfades so it doesn't click. You can turn off the shortcuts in the footer. |
| **What's being taken off** | The original spectrum against what you hear. The hatched area is what was removed. |
| **Mouth noise removed** | How hard the Mouth Tamer is ducking clicks, P/B pops and "s" sounds right now. |
| **Output volume** and **Peak limiting** | 0 dB is as loud as the original, whatever the dial and the preset. Turn it up (to +24 dB) for a quiet source: the output stage keeps every peak under −0.3 dBFS without crackling. The *Peak limiting* meter shows how hard it is working. Past about 6 dB the voice is already as loud as it can get, and the page says *Maxed out*. Raise your speakers' own volume in Windows from there. |
| **Sound path** | *Listen to*: a browser tab, any virtual cable, or any other input. *Play through*: any output, including the system default and a second cable (to feed a recorder, say). The pipe diagram shows the route, and runs while sound is passing. The only route refused is the other end of the cable being listened to, because that would loop. If the system default later becomes that cable, Malfezier moves to your speakers and says so. |
| **Engine room** | *Sample rate*: match the output device (the default), or 44.1, 48, 88.2 or 96 kHz. *Buffering*: shortest delay, balanced, or steadiest (more sound held in reserve). *Start listening when this page opens* resumes a cable or device on its own. |
| **Try it on a sample** | Play the built-in test clip (synthetic vowels, lip smacks, P pops and sibilants) or any audio file through the same settings. You don't need a cable for this. |
| **Fine-tune each stage** | Per-stage switches and sliders. Moving a slider *holds* that value, so the dial stops moving it. "Follow the dial again" releases it. Save, export or import presets as JSON. |

Settings, devices and your presets are remembered in the browser. If a cable or device disappears (sleep, a driver restart, a replug), Malfezier picks it up again when it comes back.

## How it works

```
source ► intake ─┬─► dry ───────────────────────────────────────────────────────────────────────────┐ (Hear original)
                 └─► governor ► Mouth Tamer ► Compressor ► Saturation ► Lo-fi ─┬─► Tone ► Wobble ► Smear ► level match ─► wet
                                                                   Noise bed ─┘                                          ▼
                                                                   mix ► volume ► phase rotator ► limiter ► your speakers
```

- **Intake** (worker + AudioWorklet): captured sound arrives in 10 ms packets, now and then late, and on the cable's own clock rather than your speakers'. The browser's standard input node keeps no reserve, so a late packet becomes a tick, and so does the slow drift between the two clocks. The intake holds about 30 ms (more with steadier buffering, and more by itself if packets come later than that) and reads it a few parts per million faster or slower to keep it there. Browsers that can't hand over raw audio get the standard node.
- **Governor and level match** (AudioWorklets): every stage below reacts to level, and the presets were tuned on a voice around −22 dBFS. The governor brings any source to that level, and the level match gives it back its own. So the dial does the same thing to a quiet call and a loud video, a loud source isn't crushed or distorted, and the whole volume range comes out the other end. Without them, a voice 24 dB louder came out only 10 dB louder.
- **Mouth Tamer** (AudioWorklet): the core feature. It splits the audio into three bands with Linkwitz-Riley crossovers at about 150 Hz and 3 kHz, so the bands sum back to the original. Everything is ducked with a 5 ms lookahead, so the correction lands before the sound does.
  - **Clicks and smacks**: a fast envelope of the top band is compared with a slow one. Only the top band is ducked.
  - **Sibilance**: 5–9 kHz energy is compared with the whole signal. Only the top band is ducked.
  - **P and B pops**: the air blast of a plosive hits the mic as a sudden low thump below 150 Hz that is louder than the voice itself. When the low band jumps 6 dB over its recent level *and* outweighs the voice band, the low band is ducked (up to *Pop softening*) and the voice band slightly, for about 30 ms. A steady bass line or a deep voice doesn't trigger it.
  - The voice body is untouched the rest of the time.
- **Compressor, Tone, Wobble, Smear**: native Web Audio nodes. Tone comes *after* the distortion stages, so it band-limits the harmonics and hiss they add, the way a phone line or radio speaker would.
- **Saturation**: a tanh waveshaper with 4× oversampling. The curve covers ±4 (+12 dB of headroom), so loud peaks such as a P pop bend smoothly instead of hard-clipping at the edge of the shaper.
- **Lo-fi and Noise bed**: AudioWorklets. The noise bed can follow the speech level, so it masks mouth sounds without hissing in silence.
- **Level-neutral by design**: make-up gains cancel Web Audio's hidden compressor make-up and compensate for band-limiting and saturation, and the level match takes care of the rest. Turning the dial changes the *character*, not the volume, which keeps A/B comparisons honest. The self-test enforces ±2 dB across all presets.
- **Output stage** (AudioWorklet). Up to 0 dB of volume it only steps in when something wouldn't fit, and *Hear original* passes through sample for sample:
  - **Phase rotator**, when the volume is above 0 dB: four all-pass filters at 350 Hz. A voice's waveform is spiky because each glottal pulse lines its harmonics up, so its peaks sit far above its average level. The all-passes leave every frequency at the same level but shift the low harmonics by a few milliseconds, which spreads the spikes out. On the test voices that's 3.7–5.3 dB lower peaks with the same loudness, so the voice can go that much louder before anything is limited. Broadcast voice processors use the same trick.
  - **Look-ahead limiter**: it sees each peak 5 ms early and lowers the gain along a smooth curve that arrives just in time, so nothing ever crosses −0.3 dBFS. That includes the peaks *between* samples, which the sound card's smooth curve can push above the samples themselves. After a peak it holds the gain for 15 ms, longer than half a bass cycle, and then releases over about 120 ms. It never rides individual waveform cycles, which is what made the old limiter crackle when pushed. A 60 Hz tone limited by 9 dB comes out with no measurable distortion (the old one: 1.2%).

The DSP lives in `public/dsp/` as plain JS classes. The AudioWorklets (`public/worklets/`) are thin wrappers around them, so the same code is unit-tested in Node.

## Development

```sh
npm start          # serve on http://127.0.0.1:5173 and open Chrome
npm run serve      # same, without opening a browser
npm test           # DSP (at 44.1 to 96 kHz), routing, macro, loudness and curve unit tests (node:test)
npm run make-clip  # writes test/fixtures/mouthy.wav
```

The server uses port 5173. If another copy is already running there, `start.cmd` just opens it. If a different program holds the port, it moves to the next free one up to 5182 (settings are remembered per port). Choose a port yourself with `npm start -- --port=5200` or the `PORT` environment variable.

Open <http://127.0.0.1:5173/selftest.html>, or <https://indigosoul85.github.io/malfezier/selftest.html> for the online copy, to render the test clip through the **real** engine and worklets (OfflineAudioContext). It checks click and sibilance reduction, voice preservation, latency, loudness across every preset, the volume range, and distortion on loud sources.

| Path | Role |
|---|---|
| `server.mjs` | Zero-dependency static server, loopback only |
| `public/app/engine.js` | The Web Audio graph (works on live and offline contexts) |
| `public/app/intake.js`, `intake-worker.js` | Brings captured sound into the graph without dropouts |
| `public/app/presets.js`, `macro.js` | Parameter table, presets, dial interpolation, preset sanitizing |
| `public/app/devices.js` | Device discovery, virtual-cable detection, tab capture, feedback guard |
| `public/app/ui.js`, `main.js` | Interface and app wiring |
| `public/app/gears.js` | Gear outlines and meshing for the gauge and the masthead gear train |
| `public/styles.css`, `public/patent.svg` | The steampunk look: brass, stitched leather, parchment chart, patent-drawing backdrop |
| `public/dsp/*` | Pure DSP: biquads, intake, governor and level match, Mouth Tamer, lo-fi, noise, phase rotator, limiter |

## Troubleshooting

- **start.cmd says Node.js wasn't found**: `start.cmd` uses `node` from the Windows PATH. If that fails, it looks for the newest Node 20+ in the usual places (nvm, nvm-windows, fnm, Volta, or the official installer). Node that exists only inside Git Bash, set up by nvm in `~/.bashrc`, is found this way too. If it still fails, install Node from <https://nodejs.org/> or run `npm start` from a terminal where `node` works. Or skip Node altogether and use the [online copy](https://indigosoul85.github.io/malfezier/).
- **"Malfezier can't process audio…"**: the page was opened straight from the folder, or from a plain `http://` address other than 127.0.0.1. Browsers only let it work from a secure address: use the online copy, or `start.cmd`.
- **No sound at all**: if Windows plays into a cable, Malfezier must be listening to it. Press Win+Ctrl+V to get your speakers back. After about eight seconds of silence the page says where to look.
- **"Nothing is arriving from CABLE Output"**: Malfezier hears only what plays into the cable, and the notice says where Windows is sending its sound. If that's your speakers, set the output to CABLE Input under *Settings › System › Sound*, point one app at the cable, or press **Listen to a tab instead** for sound in Chrome. If Windows already plays into the cable, nothing is playing yet.
- **"No virtual cable was found"**: listen to a browser tab instead, or install a cable and restart Windows, then reload the page.
- **A tab plays twice**: share a single tab, not a window or screen. Only a tab can be silenced at its source.
- **Output list shows "(would loop back)"**: that output is the other end of the cable being listened to. Every other output, other cables included, is allowed.
- **"Click anywhere to start the sound"**: Chrome holds sound back on a page that hasn't been clicked yet. This shows after an automatic start.
- **Crackles or dropouts**: open *Engine room* and choose steadier buffering. Malfezier keeps the cable and your speakers in step by itself, so they don't need the same sample rate, but giving them the same one in the classic Sound control panel saves Windows a conversion.
- **Not loud enough**: first make sure your real speakers' own volume is up. With a cable as the Windows output, the taskbar volume controls the cable, not your speakers: leave that at 100%. Then turn up *Output volume* until *Peak limiting* shows a few dB. If the page says *Maxed out*, more Output volume won't help; the speakers' own volume will.
- **P pops still come through**: open *Fine-tune each stage* and raise *Pop softening* or *Pop sensitivity* in the Mouth Tamer.
- **Delay**: the page shows the estimated delay while listening, usually around a tenth of a second. For video, that can put lips slightly out of sync.

Best in Chrome or Edge 110 or newer. Browsers that can't choose an output device play through the system default. Written for Windows; the cable names it recognises include macOS ones.

## Publishing

The online copy comes from `.github/workflows/pages.yml`. Every push to `main` runs the unit tests and, if they pass, publishes `public/` to <https://indigosoul85.github.io/malfezier/> a few minutes later. If a test fails, nothing is published and the previous version stays online. Browsers may keep the old files for up to 10 minutes, so give a change that long before checking it there.

Everything the browser needs is in `public/`, with relative paths throughout, so any static HTTPS host works too. To publish a fork with GitHub Pages, turn it on once under *Settings › Pages › Source: GitHub Actions*.

## License

[MIT](LICENSE)
