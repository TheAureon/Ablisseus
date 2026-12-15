// Self-test (press T while the P readout is showing). Stand still: for a few seconds each,
// the game switches one effect off, times the frames, and switches it back on. The readout then
// lists what each effect costs on this computer, in milliseconds per frame. Nothing is changed
// for good: every effect comes back as it was. (Run once to see where a slow machine's time goes.)

import { CONFIG } from './config.js';

/**
 * @param h handles from main.js: renderer, composer, scene, camera, sun, passes, seaReflection, smallPlantsLayer
 * @returns {{ variants: {name: string, on: () => void, off: () => void}[], run: () => Promise<void>, lines: string[] }}
 */
export function createSelfTest(h) {
  const variants = [];
  const add = (name, on, off, active = () => true) => variants.push({ name, on, off, active });
  const hide = [];

  // (only what is switched on right now: an effect this quality level leaves off costs nothing,
  // and timing it would only list the frame-to-frame wobble as its cost)
  add('sun shadows', () => (h.sun.castShadow = false), () => (h.sun.castShadow = true), () => h.sun.castShadow);
  for (const [name, pass] of h.passes) if (pass) add(name, () => (pass.enabled = false), () => (pass.enabled = true), () => pass.enabled);
  if (h.seaReflection) {
    const update = h.seaReflection.update;
    add('sea reflection', () => (h.seaReflection.update = () => {}), () => (h.seaReflection.update = update));
  }
  add('grass & flowers', () => h.camera.layers.disable(h.smallPlantsLayer), () => h.camera.layers.enable(h.smallPlantsLayer));
  // (by moving them to a layer nothing draws: the world's own culling sets their visibility each frame)
  add(
    'trees',
    () => h.scene.traverse((o) => o.userData.tree && o.traverse((m) => m.isMesh && (hide.push([m, m.layers.mask]), m.layers.set(31)))),
    () => hide.splice(0).forEach(([m, mask]) => (m.layers.mask = mask)),
  );
  const targets = [h.composer.renderTarget1, h.composer.renderTarget2];
  const samples = targets[0].samples; // (MSAA: smooth edges; costs most on big, sharp screens)
  const setSamples = (n) => targets.forEach((t) => ((t.samples = n), t.dispose()));
  if (samples > 0) add('edge smoothing', () => setSamples(0), () => setSamples(samples));
  // (only to show whether the number of pixels is what limits this machine: put back straight after)
  let ratio = 1;
  const setRatio = (r) => {
    h.renderer.setPixelRatio(r);
    h.composer.setPixelRatio(r);
    h.composer.setSize(innerWidth, innerHeight);
  };
  add('half the pixels (test only)', () => ((ratio = h.renderer.getPixelRatio()), setRatio(ratio / 2)), () => setRatio(ratio));

  const test = { variants, lines: [], running: false, run };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  /** Average milliseconds per frame over the next few frames, after letting things settle. */
  // (the middle frame time, so one slow frame can't skew it; and switching shadows or edge smoothing
  // makes the browser rebuild shaders or images, a pause of up to seconds: wait until frames are steady)
  async function time(frames = 6, settle = 3) {
    let last = performance.now();
    const step = async () => {
      await frame();
      const now = performance.now();
      const ms = now - last;
      last = now;
      return ms;
    };
    for (let i = 0; i < settle; i++) await step();
    let a = await step();
    let b = await step();
    for (let i = 0; i < 20 && Math.abs(a - b) > 0.25 * Math.min(a, b); i++) [a, b] = [b, await step()];
    const times = [];
    for (let i = 0; i < frames; i++) times.push(await step());
    times.sort((a, b) => a - b);
    return times[Math.floor(frames / 2)];
  }

  async function run() {
    if (test.running) return;
    test.running = true;
    const paused = CONFIG.time.paused;
    CONFIG.time.paused = true; // (the same light throughout)
    test.lines = ['self-test: stand still…'];
    try {
      // Each effect is timed against frames with everything on taken just before it: a laptop's
      // speed drifts over a minute (it warms up and slows down), so one "everything on" time taken
      // at the start would make every later effect look far costlier or cheaper than it is.
      const active = variants.filter((v) => v.active());
      const bases = [];
      const rows = [];
      for (const [i, v] of active.entries()) {
        test.lines = [`self-test ${i + 1}/${active.length}: without ${v.name}…`];
        const base = await time();
        bases.push(base);
        v.on();
        const ms = await time();
        v.off();
        rows.push([v.name, base - ms]);
      }
      bases.sort((a, b) => a - b);
      const base = bases[Math.floor(bases.length / 2)] ?? 0;
      test.lines = [`self-test: ${base.toFixed(0)} ms per frame with everything on. Each costs:`];
      for (const [name, saved] of rows.sort((a, b) => b[1] - a[1])) test.lines.push(`  ${name.padEnd(28)} ${saved >= 0 ? '' : '−'}${Math.abs(saved).toFixed(0).padStart(4)} ms`);
    } finally {
      CONFIG.time.paused = paused;
      test.running = false;
    }
  }
  return test;
}
