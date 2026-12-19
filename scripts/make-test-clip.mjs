// Writes test/fixtures/mouthy.wav: synthetic vowels + lip smacks + sibilants,
// for previewing Malfezier with a known "annoying" signal.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { makeMouthyClip, encodeWav } from '../public/app/testclip.js';

const dir = new URL('../test/fixtures/', import.meta.url);
await mkdir(dir, { recursive: true });
const clip = makeMouthyClip({ sampleRate: 48000 });
const file = new URL('mouthy.wav', dir);
await writeFile(file, encodeWav(clip.channels, clip.sampleRate));
console.log(`Wrote ${fileURLToPath(file)}`);
console.log('Events (seconds):', JSON.stringify(clip.events));
