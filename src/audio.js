// The soundscape, mixed from where you are: biome, time of day, nearby water and fire.
// The ambience is real field recordings (CC0, from Freesound; see CREDITS.md),
// each a minute long and looped with a slow crossfade so there is no seam:
//
//   wind      always there; stronger in open or cold places and up high
//   birds     daytime woodland birdsong, busier in lush biomes
//   crickets  at night
//   waves     surf, near the sea
//   stream    running water, near the river
//
// Synthesised on top: leaf rustle in the woods, the campfire's roar and crackle,
// footsteps that change with the ground (grass, sand, snow, path, water), and awe:
// a slow, warm pad that swells on high ground and before the landmarks (awePad.js),
// while the wind eases beneath it.
//
// Volumes are in CONFIG.audio; how lively each biome is lives on the biome
// itself (wind / leaves / birds / crickets in CONFIG.biomes.types).
// Browsers only allow sound after a click, so startAudio() is called then.

import { CONFIG } from './config.js';
import { createAwePad } from './awePad.js';
import windUrl from '../audio/wind.mp3?url';
import birdsUrl from '../audio/birds.mp3?url';
import cricketsUrl from '../audio/crickets.mp3?url';
import wavesUrl from '../audio/waves.mp3?url';
import streamUrl from '../audio/stream.mp3?url';

const RECORDINGS = { wind: windUrl, birds: birdsUrl, crickets: cricketsUrl, waves: wavesUrl, stream: streamUrl };

let ctx = null;
let master = null;
let noiseBuffer = null;
const layers = {};
const timers = { crackle: 0.2 };

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** A looping noise source through a filter, with its own volume. */
function noiseLayer(type, frequency, Q = 0.7) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  source.loop = true;
  source.loopStart = Math.random() * 2;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = Q;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  source.connect(filter).connect(gain).connect(master);
  source.start(0, Math.random() * 3);
  return { filter, gain };
}

/** A slow wobble applied to an audio parameter (gusts, swells). */
function wobble(param, rate, depth) {
  const lfo = ctx.createOscillator();
  lfo.frequency.value = rate;
  const amount = ctx.createGain();
  amount.gain.value = depth;
  lfo.connect(amount).connect(param);
  lfo.start();
}

/**
 * A looping recording with its own volume (silent until its file has loaded).
 * It plays as overlapping copies, each fading in over the last few seconds of the one
 * before, so the loop never clicks or gaps. Each layer starts at its own random point.
 */
function recordingLayer(url) {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.connect(master);
  const layer = { gain };
  fetch(url)
    .then((r) => r.arrayBuffer())
    .then((data) => ctx.decodeAudioData(data))
    .then((buffer) => {
      const fade = 4;
      const play = (when, offset) => {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const env = ctx.createGain();
        const length = buffer.duration - offset;
        env.gain.setValueAtTime(0, when);
        env.gain.linearRampToValueAtTime(1, when + fade);
        env.gain.setValueAtTime(1, when + length - fade);
        env.gain.linearRampToValueAtTime(0, when + length);
        source.connect(env).connect(gain);
        source.start(when, offset);
        const next = when + length - fade;
        setTimeout(() => play(next, 0), Math.max(0, (next - ctx.currentTime - 10) * 1000)); // (queued early: background tabs delay timers)
      };
      play(ctx.currentTime + 0.05, Math.random() * Math.max(0, buffer.duration - 20));
    })
    .catch((err) => console.warn('[audio] Could not load a recording:', err));
  return layer;
}

/** The surf, softened: its hiss rolled off, so it reads as a hush rather than a roar. */
function softened(layer, cutoff) {
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = cutoff;
  lp.Q.value = 0.5;
  layer.gain.disconnect();
  layer.gain.connect(lp).connect(master);
  return layer;
}

export function startAudio() {
  if (ctx) return;
  const c = CONFIG.audio;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  master = ctx.createGain();
  master.gain.value = 0;
  master.gain.linearRampToValueAtTime(c.masterVolume, ctx.currentTime + 3); // fade in
  // Everything passes through a gentle roll-off of the highest pitches and a
  // soft limiter, so nothing hisses or jumps out.
  const soften = ctx.createBiquadFilter();
  soften.type = 'lowpass';
  soften.frequency.value = c.softness;
  soften.Q.value = 0.3;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -20;
  limiter.knee.value = 24;
  limiter.ratio.value = 3;
  limiter.attack.value = 0.02;
  limiter.release.value = 0.4;
  master.connect(soften).connect(limiter).connect(ctx.destination);

  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  // Pink noise rather than white: equal energy per octave, which is how wind,
  // surf and rustling actually sound. (White noise is all hiss.)
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.16;
    b6 = white * 0.115926;
  }
  // Blend the last moments into the first so the loop has no audible seam.
  const seam = Math.floor(ctx.sampleRate * 0.25);
  for (let i = 0; i < seam; i++) {
    const t = i / seam;
    data[data.length - seam + i] = data[data.length - seam + i] * (1 - t) + data[i] * t;
  }

  for (const [name, url] of Object.entries(RECORDINGS)) layers[name] = recordingLayer(url);
  softened(layers.waves, 2200);
  layers.awe = createAwePad(ctx, master);

  layers.leaves = noiseLayer('bandpass', 2300, 0.35);
  wobble(layers.leaves.filter.frequency, 0.11, 500);

  layers.fire = noiseLayer('lowpass', 210, 0.5);


  if (c.music) {
    const music = new Audio(c.music);
    music.loop = true;
    music.volume = c.musicVolume;
    music.play().catch((err) => console.warn('[audio] Could not play music:', err));
  }
}

function fireCrackle(t, volume) {
  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = rand(1200, 3500);
  const gain = ctx.createGain();
  const length = rand(0.012, 0.05);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  source.connect(filter).connect(gain).connect(master);
  source.start(t, Math.random() * 3, length + 0.02);
}

/**
 * Call every frame. `env` describes the surroundings, each value roughly 0..1:
 *   wind, leaves, birds, crickets — from the biome you are in
 *   night  — 0 by day, 1 at night
 *   sea    — how close the sea is
 *   river  — how close the river is
 *   fire   — how close a campfire is
 *   awe    — how grand the moment is: high ground, or standing before a landmark
 */
export function updateSoundscape(dt, env) {
  if (!ctx) return;
  const c = CONFIG.audio;
  const now = ctx.currentTime;
  const set = (layer, volume) => layer.gain.gain.setTargetAtTime(volume, now, 0.9);

  // (dawn and dusk choruses: birds sing most just after sunrise and before sunset)
  const day = 1 - env.night;
  const awe = env.awe ?? 0;
  layers.awe.set(Math.max(awe, env.moment ?? 0), now, c.aweVolume);
  layers.awe.open(env.moment ?? 0, now);
  set(layers.wind, c.windVolume * env.wind * (1 - 0.5 * Math.max(awe, env.moment ?? 0))); // (the wind eases as the awe swells)
  set(layers.leaves, c.leavesVolume * env.leaves * 3);
  set(layers.birds, c.birdVolume * env.birds * day);
  set(layers.crickets, c.cricketVolume * env.crickets * env.night);
  set(layers.waves, c.waveVolume * env.sea);
  set(layers.stream, c.streamVolume * env.river);
  set(layers.fire, c.fireVolume * env.fire * 0.9);

  // Fire crackles
  timers.crackle -= dt;
  if (timers.crackle <= 0) {
    if (env.fire > 0.02) fireCrackle(now + 0.01, c.fireVolume * env.fire * rand(0.3, 1.2));
    timers.crackle = rand(0.03, 0.35);
  }
}

// Footsteps: a short burst of filtered noise, shaped by what is underfoot.
const SURFACES = {
  grass: { type: 'lowpass', frequency: 480, length: 0.14, volume: 1.6 },
  sand: { type: 'lowpass', frequency: 700, length: 0.2, volume: 1.2 },
  snow: { type: 'bandpass', frequency: 1300, length: 0.18, volume: 1.5 },
  path: { type: 'bandpass', frequency: 950, length: 0.1, volume: 1.6 },
  water: { type: 'bandpass', frequency: 1000, length: 0.3, volume: 1.5 },
};

export function playFootstep(strength = 1, surface = 'grass') {
  const c = CONFIG.audio;
  if (!ctx || !c.footsteps) return;
  const s = SURFACES[surface] ?? SURFACES.grass;
  const now = ctx.currentTime;

  const source = ctx.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = ctx.createBiquadFilter();
  filter.type = s.type;
  filter.frequency.value = s.frequency * rand(0.8, 1.2);
  filter.Q.value = 0.8;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(c.footstepVolume * s.volume * strength * rand(0.75, 1), now + 0.02); // a soft onset, not a click
  gain.gain.exponentialRampToValueAtTime(0.0001, now + s.length);

  source.connect(filter).connect(gain).connect(master);
  source.start(now, Math.random() * 3, s.length + 0.05);
}
