// Awe: a slow, warm, breathing pad that swells on high ground and before the landmarks.
//
// Soft string-like voices (each note two gently detuned saws, a little apart in the stereo
// field) drift through three open chords: G with a raised fourth (the bright, floating,
// "opening up" sound), then D, then B minor, and back, each held for a long breath and
// crossfaded slowly into the next. Everything passes through a mellow filter that opens as
// the swell grows, and into a long, airy reverb, so it feels like space rather than a note.
// A faint shimmer an octave above glints in and out at the top.
//
// createAwePad(ctx, destination) builds it; pad.set(level, now) moves the swell (0..1).
// It has no dependencies, so it can also be rendered offline for listening.

const CHORDS = [
  [98.0, 146.83, 246.94, 369.99, 554.37], // G (lydian): G2 D3 B3 F#4 C#5
  [146.83, 220.0, 329.63, 369.99, 554.37], // D (add9): D3 A3 E4 F#4 C#5
  [123.47, 185.0, 293.66, 329.63, 440.0], // B minor (11): B2 F#3 D4 E4 A4
  [146.83, 220.0, 329.63, 369.99, 554.37], // D again
];
const HOLD = 14; // seconds each chord is held
const BLEND = 5; // seconds of crossfade between chords

/** A long stereo reverb tail, made from decaying noise (no impulse file needed). */
function reverbImpulse(ctx, seconds = 6.5) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // (darker as it decays, like a real hall: a gently low-passed noise)
      smooth += (Math.random() * 2 - 1 - smooth) * (0.6 - 0.45 * t);
      data[i] = smooth * Math.pow(1 - t, 2.4) * (i < ctx.sampleRate * 0.02 ? i / (ctx.sampleRate * 0.02) : 1);
    }
  }
  return buffer;
}

export function createAwePad(ctx, destination) {
  const out = ctx.createGain();
  out.gain.value = 0;
  // Mellow filter, opening with the swell and drifting slowly on its own.
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 600;
  filter.Q.value = 0.4;
  const drift = ctx.createOscillator();
  drift.frequency.value = 0.045;
  const driftDepth = ctx.createGain();
  driftDepth.gain.value = 180;
  drift.connect(driftDepth).connect(filter.frequency);
  drift.start();
  // Into a large space: mostly reverb, a little dry.
  const reverb = ctx.createConvolver();
  reverb.buffer = reverbImpulse(ctx);
  const wet = ctx.createGain();
  wet.gain.value = 0.75;
  const dry = ctx.createGain();
  dry.gain.value = 0.35;
  filter.connect(dry).connect(out);
  filter.connect(reverb).connect(wet).connect(out);
  out.connect(destination);

  // One voice per note used in any chord; each chord just fades its notes up and the rest down.
  const notes = [...new Set(CHORDS.flat())].sort((a, b) => a - b);
  const voices = new Map();
  notes.forEach((f, n) => {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    pan.pan.value = ((n % 2 ? 1 : -1) * (0.2 + (n / notes.length) * 0.5));
    // (higher notes quieter, as in a real string section's balance)
    const level = 0.12 * Math.pow(110 / f, 0.35);
    for (const cents of [-7, 6]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.detune.value = cents + (Math.random() - 0.5) * 3;
      // A slow vibrato on each, out of step with the others, so the chord breathes.
      const vib = ctx.createOscillator();
      vib.frequency.value = 0.15 + Math.random() * 0.2;
      const vibDepth = ctx.createGain();
      vibDepth.gain.value = 4;
      vib.connect(vibDepth).connect(osc.detune);
      vib.start();
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g).connect(gain);
      osc.start();
    }
    gain.connect(pan).connect(filter);
    voices.set(f, gain);
  });
  // Shimmer: a soft sine two octaves over the top note, glinting in and out.
  const shimmer = ctx.createOscillator();
  shimmer.type = 'sine';
  shimmer.frequency.value = 1108.73; // C#6
  const shimmerGain = ctx.createGain();
  shimmerGain.gain.value = 0;
  const glint = ctx.createOscillator();
  glint.frequency.value = 0.07;
  const glintDepth = ctx.createGain();
  glintDepth.gain.value = 0.006;
  glint.connect(glintDepth).connect(shimmerGain.gain);
  glint.start();
  shimmer.connect(shimmerGain).connect(reverb);
  let opened = 0;
  shimmer.start();

  let chord = -1;
  let nextChange = 0;
  let level = 0;
  const pad = {
    /** Move the swell toward `target` (0..1) at `volume`; call often (every frame) with the audio clock. */
    /** opening: 0 … 1 during a sublime moment, when the high shimmer rings out clearly. */
    open(opening, now) {
      if (Math.abs(opening - opened) < 0.01) return;
      opened = opening;
      shimmerGain.gain.setTargetAtTime(0.014 * opening, now, 1.5);
      glintDepth.gain.setTargetAtTime(0.006 + 0.008 * opening, now, 1.5);
    },
    set(target, now, volume = 1) {
      if (Math.abs(target - level) > 0.004 || now >= nextChange) {
        out.gain.setTargetAtTime(target * volume, now, target > level ? 3.5 : 5); // (swells in slowly, ebbs away slower)
        filter.frequency.setTargetAtTime(500 + target * 1500, now, 4);
        level = target;
      }
      if (now >= nextChange) {
        chord = (chord + 1) % CHORDS.length;
        nextChange = now + HOLD;
        for (const [f, gain] of voices) gain.gain.setTargetAtTime(CHORDS[chord].includes(f) ? 1 : 0, now, BLEND / 3);
      }
    },
    get level() {
      return level;
    },
  };
  return pad;
}
