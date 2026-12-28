// Entry point: builds the world and runs the frame loop.
// Tunable values are in config.js; model assignments are in assets.js.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import GUI from 'lil-gui';

import { CONFIG, QUALITY_PRESETS, IS_TOUCH_DEVICE } from './config.js';
import { atmosphere, FinishPass, GlowBloomPass, GodRaysPass, HillShadowBaker } from './atmosphere.js'; // (first: it upgrades the fog for every material made after)
import { loadAssets } from './assets.js';
import { loadGroundTextures } from './world/groundTextures.js';
import { createTerrain, createWater, createHeightTexture, terrainUniforms, waterNearness, heightAt, approxHeightAt, drawnHeightAt } from './world/terrain.js';
import { placeTidePools } from './world/shore.js';
import { biomeWeights, blend, blendColor, dominant, biomeLabel, biomeIndex, BIOME_NAMES } from './world/biomes.js';
import { scatterAudit, createScatter, createPlacedProps, updateScatter, updateShadowCasters, canopies, SMALL_PLANTS_LAYER, treesForMirror } from './world/scatter.js';
import { placeLandmarks, createLandmarks } from './world/landmarks.js';
import { createTrails } from './world/trails.js';
import { buildRivers, rivers, createRiverWater, createBridges, createTunnels, riverRocks, distanceToRiver, nearestRiverLevel, createSeaMask } from './world/river.js';
import { createCampfires } from './world/campfire.js';
import { createHorizon } from './world/horizon.js';
import { nightGlowMaterials } from './placeholders.js';
import { gillGlow } from './world/realPlants.js';
import { createSky, SHADOW_MARGIN } from './world/sky.js';
import { createSeaReflection } from './world/seaReflection.js';
import { createSelfTest } from './selftest.js';
import { createMotes } from './world/motes.js';
import { createPetals } from './world/petals.js';
import { createPlayer } from './player.js';
import { createBody } from './body.js';
import { createMap } from './map.js';
import { createTouchControls } from './touchControls.js';
import { startAudio, playFootstep, updateSoundscape } from './audio.js';

const canvas = document.getElementById('scene');
const overlay = document.getElementById('overlay');
const overlayStatus = document.getElementById('overlay-status');
const hint = document.getElementById('hint');
const crosshair = document.getElementById('crosshair');
crosshair.style.width = crosshair.style.height = CONFIG.ui.crosshairSize + 'px';
const isTouch = IS_TOUCH_DEVICE || matchMedia('(pointer: coarse)').matches;

// ── Renderer ────────────────────────────────────────────────────────────────
// The screen itself gets no edge smoothing and no depth: the world is drawn (smoothed) into the
// picture below, and the screen only ever receives that finished picture as one flat image. Edge
// smoothing on the screen as well smoothed nothing, but kept a second, 4-times-the-pixels copy of
// the screen and resolved it every frame: on a Retina screen, about 20 million samples a frame.
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, powerPreference: 'high-performance' });
const basePixelRatio = Math.min(devicePixelRatio, CONFIG.render.maxPixelRatio);
renderer.setPixelRatio(basePixelRatio);
renderer.setSize(innerWidth, innerHeight);
// How bright light and colour roll off into white: 'neutral' keeps hues truest; 'aces' is punchier and warmer; 'agx' is softest.
renderer.toneMapping = { neutral: THREE.NeutralToneMapping, aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping }[CONFIG.render.toneMapping] ?? THREE.NeutralToneMapping;
renderer.shadowMap.enabled = CONFIG.render.shadows;
renderer.shadowMap.type = THREE.PCFShadowMap;
// Smooth shadow edges. three.js scatters its 5 shadow samples with per-pixel noise,
// meant to be averaged away over frames; without that, every penumbra shows a dotted
// screen-door pattern. Four fixed taps, each already smoothed by the graphics chip over
// the 2×2 shadow-map pixels around it, give the same soft edge, smoothly. (A 3×3 tent of
// 9 taps looked the same but read the shadow map twice as often, for every pixel of
// every surface: on built-in laptop graphics that was a noticeable share of the frame.)
{
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const from = chunk.indexOf('float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;'); // (the shipped chunk has its comments stripped)
  const to = chunk.indexOf(') * 0.2;', from);
  if (from > 0 && to > from) {
    THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, from) + `vec2 step = radius * 0.5;
				shadow = 0.25 * (
					texture( shadowMap, vec3( shadowCoord.xy + vec2( -step.x, -step.y ), shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vec2(  step.x, -step.y ), shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vec2( -step.x,  step.y ), shadowCoord.z ) ) +
					texture( shadowMap, vec3( shadowCoord.xy + vec2(  step.x,  step.y ), shadowCoord.z ) ) );` + chunk.slice(to + ') * 0.2;'.length);
  }
}
// The sun's shadows are never redrawn automatically: left to itself, every pass that draws the world
// (ambient occlusion's included) would redraw them, drawing every shadow twice for the same picture.
// With shadowCache, the world's shadows are baked: drawn once into the shadow map and then reused, frame
// after frame, until they would come out different. That happens when you walk out of the area they
// were baked for (it reaches a little past shadowDistance, see sky.js), when the sun has moved far
// enough to shift a shadow by a whole shadow-map pixel, or when trees come or go. Your own body moves
// all the time, so its shadow is not baked in: each frame it is drawn on top of a saved copy of the rest.
// Without shadowCache, everything is redrawn once per frame, just before the main view (see the frame loop).
renderer.shadowMap.autoUpdate = false;
const shadowCache = { dirty: true, centre: new THREE.Vector3(Infinity, 0, 0), dir: new THREE.Vector3(), bakedPos: new THREE.Vector3(), bakedTarget: new THREE.Vector3(), bodyVisible: null, saved: null, pending: null, why: { trees: 0, sun: 0, area: 0, body: 0 } };

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(CONFIG.render.fov, innerWidth / innerHeight, 0.1, 12000);
camera.layers.enable(SMALL_PLANTS_LAYER);

// ── Post-processing (bloom) ─────────────────────────────────────────────────
const bloomCfg = CONFIG.render.bloom;
// (with ambient occlusion on, the picture keeps its depth too: see below)
let aoPass = null;
const composer = new EffectComposer(
  renderer,
  new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: CONFIG.render.antialias, depthTexture: CONFIG.render.ao.enabled ? new THREE.DepthTexture(1, 1) : null }),
);
composer.setPixelRatio(renderer.getPixelRatio());
composer.setSize(innerWidth, innerHeight);
composer.addPass(new RenderPass(scene, camera));
// Ambient occlusion: the soft darkening where things meet — tree roots in the
// ground, the gaps between rocks, the shade under a bridge.
if (CONFIG.render.ao.enabled) {
  const ao = new GTAOPass(scene, camera, innerWidth, innerHeight);
  ao.updateGtaoMaterial({ radius: CONFIG.render.ao.radius, distanceExponent: 1.5, thickness: 2, scale: 1, samples: CONFIG.render.ao.samples });
  ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  ao.blendIntensity = CONFIG.render.ao.strength;
  // Ambient occlusion reads the depth of the picture just drawn, instead of drawing the whole
  // world over again for itself (which on its own it does, at the cost of a second full view).
  // Its surface directions come from that depth too, so leaves and swaying grass shade exactly
  // as they were drawn (its own redraw ignored their cut-out shapes and the wind).
  ao.setGBuffer(composer.readBuffer.depthTexture);
  const aoRender = ao.render.bind(ao);
  ao.render = (renderer_, writeBuffer, readBuffer, ...rest) => {
    const depth = readBuffer.depthTexture; // (the composer's two buffers take turns holding the picture)
    if (ao.depthTexture !== depth) {
      ao.depthTexture = depth;
      for (const m of [ao.gtaoMaterial, ao.pdMaterial, ao.depthRenderMaterial]) m.uniforms.tDepth.value = depth;
    }
    aoRender(renderer_, writeBuffer, readBuffer, ...rest);
  };
  composer.addPass(ao);
  aoPass = ao;
}
// Light shafts and bloom each work out their light in small images of their own; the finishing
// pass then adds both, grades the colour and puts the picture on screen, reading it only once.
const godRays = new GodRaysPass();
composer.addPass(godRays);
const bloom = new GlowBloomPass(new THREE.Vector2(innerWidth, innerHeight), bloomCfg.strength, bloomCfg.radius, bloomCfg.threshold, godRays);
composer.addPass(bloom);
const finish = new FinishPass({ bloom, godRays });
const grade = finish.grade; // (switched on and off from the G panel and the self-test)
composer.addPass(finish);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

// ── World ───────────────────────────────────────────────────────────────────
const live = { time: CONFIG.title.time ?? CONFIG.time.start, fog: 1, tidePhase: -0.9 }; // values the tweak panel changes at runtime
document.addEventListener('visibilitychange', () => (adaptive.resumed = true));
const adaptive = { resumed: false, scale: 1, frames: 0, seconds: 0, goodSeconds: 0, patience: 4, warmup: 3, steppedUp: false }; // resolution auto-scaling state

const [templates, groundTextures] = await Promise.all([loadAssets(), loadGroundTextures()]);

// Landmarks choose their spots first, trails are planned between them, and
// only then is everything else grown around the paths.
buildRivers(); // (rivers cut their valleys into the land before anything else reads it)
const tidePools = placeTidePools(); // (these reshape the shore, so they go first)
const landmarks = placeLandmarks();
const trails = createTrails(landmarks);
const heightTexture = createHeightTexture();
const hillShadows = new HillShadowBaker(renderer, heightTexture);
const reflectionHidden = [];
const seaReflection = CONFIG.water.reflections.enabled ? createSeaReflection(renderer, scene, camera, reflectionHidden) : null;
/** Draws the world mirrored in the sea, when the sea is in view. */
function createSeaReflectionFrame(level) {
  // The river reflects from the same mirror view. With a river close by, the mirror is drawn at the
  // river's own surface (the water beside you matters more than a distant sea, whose far reflection
  // is then the sky's colour), so the river's banks and trees reflect exactly.
  const river = riverNear();
  if (!river && !seaInView(level)) return seaReflection.update(level, CONFIG.water.reflections.scale, false);
  if (river) level = nearestRiverLevel(seaSight.from.x, seaSight.from.z) ?? level;
  treesForMirror(true); // (trees as their pictures only: cheap, and at the mirror's resolution the same)
  seaReflection.update(level, CONFIG.water.reflections.scale);
  treesForMirror(false);
}

// Can any of the sea be on screen? Sight lines across the view (a grid of them, reaching a little past
// its edges) are followed over the land: if one reaches the sea before a hill hides it, yes. In a
// valley or a forest inland, no, and the mirror view, a whole second drawing of the world, is skipped.
// Errs toward yes: the land is taken as half a metre lower than it is, and a sight line that slips
// between two steps over a ridge counts as reaching the sea. Once the sea is seen, it is only
// checked again every few frames.
function riverNear() {
  camera.getWorldPosition(seaSight.from);
  return rivers.length > 0 && distanceToRiver(seaSight.from.x, seaSight.from.z) < 35;
}
const seaSight = { visible: true, wait: 0, from: new THREE.Vector3(), point: new THREE.Vector3(), dir: new THREE.Vector3() };
function seaInView(level) {
  const s = seaSight;
  if (s.visible && s.wait-- > 0) return true;
  s.wait = 6;
  s.visible = lookForSea(level);
  return s.visible;
}
function lookForSea(level) {
  const { from, point, dir } = seaSight;
  camera.getWorldPosition(from);
  const half = CONFIG.terrain.size / 2;
  const COLS = 24;
  const ROWS = 14;
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      point.set(((i + 0.5) / COLS) * 2.3 - 1.15, ((j + 0.5) / ROWS) * 2.3 - 1.15, 0.5).unproject(camera);
      dir.subVectors(point, from).normalize();
      if (dir.y > -1e-4) continue; // (level or upward: never meets the sea)
      const reach = (from.y - level) / -dir.y;
      if (reach > camera.far) continue;
      let blocked = false;
      // Steps that grow with distance, as the detail that could hide the sea shrinks on screen.
      for (let t = Math.min(0.5, reach); ; t = Math.min(reach, t * 1.08 + 0.4)) {
        const x = from.x + dir.x * t;
        const z = from.z + dir.z * t;
        if (Math.abs(x) > half || Math.abs(z) > half) break; // (past the land: only sea)
        if (approxHeightAt(x, z) - 0.5 > from.y + dir.y * t) {
          blocked = true; // (a hill in the way, or, at the end, land rather than sea)
          break;
        }
        if (t >= reach) break;
      }
      if (!blocked) return true;
    }
  }
  return false;
}
const water = createWater(heightTexture, createSeaMask(), seaReflection);
const scatter = createScatter(templates, trails, renderer); // (before the terrain, which shades the ground under the trees)
scene.add(createTerrain(trails.texture, canopies, groundTextures), water, scatter, createLandmarks(templates, landmarks));
if (tidePools.length) scene.add(createPlacedProps(templates.rockPool, 'rockPool', tidePools, { castShadow: false, drawDistance: 220 }));
for (const [asset, placements] of Object.entries(trails.props)) {
  if (placements.length) scene.add(createPlacedProps(templates[asset], asset, placements, { drawDistance: 380 }));
}
const riverWater = createRiverWater(heightTexture, seaReflection);
scene.add(riverWater.object, createBridges(trails.bridges), createTunnels());
const bridgeMids = trails.bridges.map((b) => ({ x: (b.ax + b.bx) / 2, z: (b.az + b.bz) / 2 }));
scene.add(createPlacedProps(templates.riverRock, 'riverRock', riverRocks(bridgeMids), { drawDistance: 260 }));
const campfires = createCampfires(templates.campfire, trails.campfires);
scene.add(campfires.object);


const sky = createSky(scene, renderer);
const horizon = createHorizon();
scene.add(horizon.object);
const motes = createMotes();
scene.add(motes.object);
const petals = createPetals();
scene.add(petals.object);
const petalLight = new THREE.Color();
const petalState = { amount: 0 }; // (eased toward where you are)

const player = createPlayer(camera, canvas);

// Compile every shader up front so the first steps don't stutter.
updateScatter(camera.position);
await renderer.compileAsync(scene, camera);
// Footsteps sound like whatever is underfoot.
player.onStep = (strength, inWater) => {
  const { x, z } = player.position;
  const surface = inWater ? 'water' : trails.pathAt(x, z) > 0.4 ? 'path' : CONFIG.biomes.types[BIOME_NAMES[currentBiome]]?.footstep ?? 'grass';
  playFootstep(strength, surface);
};
const body = createBody(templates.body);
scene.add(body.object);
reflectionHidden.push(water, riverWater.object, motes.object, petals.object, body.object); // (not drawn in the sea's mirror image)

// ── Map ─────────────────────────────────────────────────────────────────────
const map = createMap({ landmarks, trails });
if (CONFIG.ui.map.enabled) map.preload(); // (painted while loading: the first M press would otherwise stall the game)
if (CONFIG.ui.map.enabled) {
  addEventListener('keydown', (e) => {
    if (e.code === CONFIG.ui.map.key && !e.repeat && overlay.classList.contains('hidden')) map.toggle();
    if (e.code === 'Escape') map.close();
  });
  document.getElementById('map-button').addEventListener('click', () => map.toggle());
  document.getElementById('map').addEventListener('click', () => map.close());
} else {
  document.getElementById('map-button').remove();
}

// ── Title view ──────────────────────────────────────────────────────────────
// Until you click, the camera hangs high over the island and drifts slowly.
// Then it glides down to your eyes, the fog and clouds easing back to normal.
const title = { active: true, leaving: false, progress: 0, cloudsWere: CONFIG.sky.clouds.cover };
const titleSpot = (() => {
  const T = CONFIG.title;
  const anchor = landmarks.find((lm) => lm.asset === T.around) ?? { x: CONFIG.player.spawn[0], z: CONFIG.player.spawn[1] };
  return {
    camera: new THREE.Vector3(anchor.x + T.camera[0], T.camera[1], anchor.z + T.camera[2]),
    target: new THREE.Vector3(anchor.x + T.lookAt[0], T.lookAt[1], anchor.z + T.lookAt[2]),
  };
})();
const titleCamera = new THREE.PerspectiveCamera(); // (a camera, so lookAt aims its view rather than its back)
const firstPerson = new THREE.Object3D();

function updateTitle(dt, elapsed) {
  if (!title.active) return;
  const T = CONFIG.title;
  // The drifting overhead view: a slow swing around the point it looks at.
  const swing = Math.sin(elapsed * 0.05) * T.drift;
  const offset = titleSpot.camera.clone().sub(titleSpot.target).applyAxisAngle(THREE.Object3D.DEFAULT_UP, swing);
  titleCamera.position.copy(titleSpot.target).add(offset);
  titleCamera.lookAt(titleSpot.target);

  if (title.leaving) title.progress = Math.min(1, title.progress + dt / T.descentSeconds);
  const k = title.progress * title.progress * (3 - 2 * title.progress); // ease in and out
  // Blend from the title view to where the player's own camera is this frame.
  firstPerson.position.copy(camera.position);
  firstPerson.quaternion.copy(camera.quaternion);
  camera.position.lerpVectors(titleCamera.position, firstPerson.position, k);
  camera.quaternion.slerpQuaternions(titleCamera.quaternion, firstPerson.quaternion, k);
  if (k < 1) camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + 2.5); // never fly through a hill
  CONFIG.sky.clouds.cover = THREE.MathUtils.lerp(T.clouds, title.cloudsWere, k);
  titleFog = THREE.MathUtils.lerp(T.fog, 1, k);
  if (title.progress >= 1) {
    title.active = false;
    titleFog = 1;
  }
}
let titleFog = CONFIG.title.fog;

// ── Coordinates readout ─────────────────────────────────────────────────────
// x is east, z is south (north is up on the map), y is height above the sea.
const coordsText = document.getElementById('coords');
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
let coordsTimer = 0;
function updateCoords(dt) {
  if (!coordsText.classList.contains('show') || (coordsTimer -= dt) > 0) return;
  coordsTimer = 0.1; // ten times a second is plenty
  const { x, y, z } = player.position;
  const yaw = player.state.yaw;
  // Facing: the way you look, measured clockwise from north.
  const bearing = ((Math.atan2(-Math.sin(yaw), Math.cos(yaw)) * 180) / Math.PI + 360) % 360;
  coordsText.textContent = `X ${Math.round(x)}   Y ${Math.round(y)}   Z ${Math.round(z)}\n${COMPASS[Math.round(bearing / 45) % 8]} ${Math.round(bearing)}°`;
}
addEventListener('keydown', (e) => {
  if (e.code === 'KeyC' && !e.repeat && overlay.classList.contains('hidden')) {
    CONFIG.ui.coordinates = !CONFIG.ui.coordinates;
    coordsText.classList.toggle('show', CONFIG.ui.coordinates);
    coordsTimer = 0;
  }
});

// ── Performance readout (P) ─────────────────────────────────────────────────
// Frames per second, and how much is drawn per frame across every pass (the
// view itself, shadows, the sea's reflection, ambient occlusion…).
const perfText = document.getElementById('perf');
const perf = { frames: 0, time: 0, worst: 0, triangles: 0, calls: 0 };
renderer.info.autoReset = false; // (reset once per frame, below, so the totals add up all passes)
// The graphics chip the browser is actually drawing with. A software renderer here (SwiftShader,
// llvmpipe, "Basic Render") means hardware acceleration is off in the browser: everything crawls.
const gpuName = (() => {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).replace(/^ANGLE \((.*)\)$/, '$1').slice(0, 70);
  } catch {
    return 'unknown';
  }
})();
const softwareGpu = /swiftshader|llvmpipe|software|basic render/i.test(gpuName);
function updatePerf(rawDt) {
  perf.triangles = renderer.info.render.triangles;
  perf.calls = renderer.info.render.calls;
  renderer.info.reset();
  if (!perfText.classList.contains('show')) return;
  perf.frames++;
  perf.time += rawDt;
  perf.worst = Math.max(perf.worst, rawDt);
  if (perf.time < 0.5) return;
  const fps = perf.frames / perf.time;
  const pixels = renderer.getPixelRatio(); // (the adaptive scale is already folded in)
  perfText.textContent =
    `${fps.toFixed(0).padStart(3)} fps   ${((perf.time / perf.frames) * 1000).toFixed(1)} ms (worst ${(perf.worst * 1000).toFixed(0)})\n` +
    `${(perf.triangles / 1e6).toFixed(2)} M triangles   ${perf.calls} draws\n` +
    `quality ${CONFIG.render.quality}   resolution ${(pixels * 100).toFixed(0)}%\n` +
    `${gpuName}${softwareGpu ? '\n⚠ software rendering: turn on hardware acceleration in your browser' : ''}` +
    `\n${selfTest.lines.length ? selfTest.lines.join('\n') : 'press T for a self-test (stand still)'}`;
  perf.frames = 0;
  perf.time = 0;
  perf.worst = 0;
}
addEventListener('keydown', (e) => {
  if (e.code === 'KeyP' && !e.repeat) perfText.classList.toggle('show');
  if (e.code === 'KeyT' && !e.repeat && perfText.classList.contains('show')) selfTest.run();
});

// ── Start / pause ───────────────────────────────────────────────────────────
overlayStatus.textContent = isTouch ? 'tap to wander' : 'click to wander';
if (isTouch) overlay.querySelector('.keys').textContent = 'drag on the left to walk (all the way out to hurry) · drag on the right to look · tap the right or JUMP to jump · FLY to soar · MAP · ⚙ for settings';
overlay.classList.remove('loading'); // the world is ready: let the view show through

function begin() {
  if (overlay.classList.contains('hidden')) return;
  overlay.classList.add('hidden');
  title.leaving = true;
  if (CONFIG.ui.crosshair) crosshair.style.opacity = CONFIG.ui.crosshairOpacity;
  coordsText.classList.toggle('show', CONFIG.ui.coordinates);
  startAudio();
  if (isTouch) {
    player.setEnabled(true);
    touch.begin();
  } else canvas.requestPointerLock();
}
overlay.addEventListener('click', begin);
canvas.addEventListener('click', () => {
  if (!isTouch && overlay.classList.contains('hidden')) canvas.requestPointerLock();
});
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  player.setEnabled(locked);
  hint.classList.toggle('show', !locked && overlay.classList.contains('hidden'));
});

// ── Tweak panel (press G; Esc frees the mouse so you can use it; ⚙ on a touch screen) ─────────────
let gui = null;
if (CONFIG.debug.gui) {
  gui = new GUI({ title: 'Terra Ablisseus — tweaks' });
  // Quality: remembered by the browser, and needs a reload to take effect.
  const quality = { preset: CONFIG.render.quality };
  gui.add(quality, 'preset', [...Object.keys(QUALITY_PRESETS), 'custom']).name('quality (reloads)').onChange((value) => {
    try {
      localStorage.setItem('terra.quality', value);
    } catch {
      // (storage unavailable)
    }
    location.reload();
  });
  gui.add(live, 'time', 0, 1, 0.001).name('time of day').listen();
  gui.add(CONFIG.time, 'paused').name('freeze time');
  gui.add(CONFIG.time, 'dayLengthSeconds', 30, 3600, 10).name('day length (s)');
  gui.add(live, 'fog', 0, 4, 0.05).name('fog amount');
  gui.add(live, 'tidePhase', -Math.PI, Math.PI, 0.01).name('tide (shift)');
  gui.add(CONFIG.water.waves, 'height', 0, 0.6, 0.01).name('wave height');
  gui.add(CONFIG.player, 'walkSpeed', 1, 15, 0.1).name('walk speed');
  gui.add(CONFIG.player, 'sprintSpeed', 1, 40, 0.5).name('sprint speed');
  gui.add(CONFIG.body, 'enabled').name('show body');
  gui.add(bloomCfg, 'enabled').name('bloom');
  gui.add(bloomCfg, 'strength', 0, 2, 0.01).name('bloom strength');
  gui.add(grade, 'enabled').name('colour grade');
  gui.add(CONFIG.render.godRays, 'enabled').name('light shafts');
  gui.add(atmosphere.uAtmoCloudShadow, 'value', 0, 1, 0.01).name('cloud shadows');
  gui.add(atmosphere.uAtmoRim, 'value', 0, 1.5, 0.01).name('rim light');
  gui.add(atmosphere.uAtmoMist, 'value', 0, 1, 0.01).name('mist patches');
  gui.add(CONFIG.render, 'fov', 40, 100, 1).name('field of view');
  gui.add(CONFIG.render, 'drawDistanceScale', 0.3, 3, 0.05).name('draw distance');
  gui.add(CONFIG.render.adaptive, 'enabled').name('auto resolution');
  gui.add(adaptive, 'scale').name('resolution scale').listen().disable();
  gui.add({ toggle: () => perfText.classList.toggle('show') }, 'toggle').name('performance readout (P)');
  gui.add({ toggle: () => coordsText.classList.toggle('show') }, 'toggle').name('coordinates (C)');
  gui.hide();
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyG') gui.show(gui._hidden);
  });
}

// ── Touch screens: on-screen stick and buttons ───────────────────────────────
const touch = isTouch ? createTouchControls({ canvas, player, gui }) : null;

// Handy for poking at things from the browser console.
const timer = new THREE.Timer();
const selfTest = createSelfTest({ renderer, composer, scene, camera, sun: sky.sun, seaReflection, smallPlantsLayer: SMALL_PLANTS_LAYER, passes: [['ambient occlusion', aoPass], ['light shafts', CONFIG.render.godRays], ['bloom', bloomCfg], ['colour grade', grade]] }); // (light shafts and bloom: their settings, which the frame loop follows)
window.TERRA = { petalState, startAudio, tidePools, drawnHeightAt, scatterAudit, selfTest, shadowCache, timer, frameLoop, composer, godRays, bloom, grade, seaReflection, Frustum: THREE.Frustum, debugUpdateScatter: updateScatter, perf, rivers, CONFIG, scene, camera, renderer, player, live, adaptive, trails, landmarks, map, heightAt, atmosphere, hillShadows, title };

// ── Frame loop ──────────────────────────────────────────────────────────────
/** Where the baked shadows are centred: moved to you (and redrawn) only once you walk out of their margin. */
function shadowFocus() {
  if (!CONFIG.render.shadowCache) return player.position;
  const c = shadowCache;
  if (Math.hypot(player.position.x - c.centre.x, player.position.z - c.centre.z) > CONFIG.render.shadowDistance * SHADOW_MARGIN) {
    c.centre.copy(player.position);
    c.dirty = true;
    c.why.area++;
  }
  return c.centre;
}

/** Re-bakes the world's shadows if they'd come out different, and draws your body's shadow over them. */
function updateShadowCache() {
  if (!CONFIG.render.shadowCache || !renderer.shadowMap.enabled) return;
  const sun = sky.sun;
  const c = shadowCache;
  const sc = sun.shadow.camera;
  // How far a shadow moves for this much change in the sun's direction: about 40 m (the tallest trees
  // and cliffs) times the angle. Re-bake once that reaches a shadow-map pixel (with soft edges spread over
  // a few pixels, a one-pixel step can't be seen).
  const texel = (sc.right - sc.left) / sun.shadow.mapSize.x;
  if (c.dir.angleTo(sky.lightDir) * 40 > texel) (c.dirty = true), c.why.sun++;
  body.object.updateMatrixWorld();
  let bodyMoved = body.object.visible !== c.bodyVisible;
  if (body.object.visible) body.object.traverse((o) => { if (o.isMesh && !o.matrixWorld.equals(o.userData.shadowSeen ?? (o.userData.shadowSeen = new THREE.Matrix4()))) bodyMoved = true; });
  if (!c.dirty && !bodyMoved) return; // (last frame's shadow map is still exact)

  // (drawn when three.js starts the next picture: see renderer.shadowMap.render below)
  c.pending = c.dirty || c.pending === 'bake' ? 'bake' : 'body';
  c.dirty = false;
  c.bodyVisible = body.object.visible;
  body.object.traverse((o) => o.isMesh && (o.userData.shadowSeen ?? (o.userData.shadowSeen = new THREE.Matrix4())).copy(o.matrixWorld));
  renderer.shadowMap.needsUpdate = true;
}

// three.js draws shadow maps as it starts a picture. With shadowCache this takes its place: bake the
// world's shadows without your body and keep a copy, or just restore that copy; then add your body's
// shadow, seen from where the sun stood at the bake (so the two line up).
const drawShadowMap = renderer.shadowMap.render.bind(renderer.shadowMap);
renderer.shadowMap.render = (lights, drawn, view) => {
  const c = shadowCache;
  const sun = sky.sun;
  if (!c.pending || !renderer.shadowMap.needsUpdate || !lights.includes(sun)) return drawShadowMap(lights, drawn, view);
  const pending = c.pending;
  c.pending = null;
  if (pending === 'bake') {
    c.dir.copy(sky.lightDir);
    c.bakedPos.copy(sun.position);
    c.bakedTarget.copy(sun.target.position);
    const bodyWas = body.object.visible;
    body.object.visible = false;
    drawShadowMap(lights, drawn, view);
    body.object.visible = bodyWas;
    const depth = sun.shadow.map.depthTexture;
    if (!c.saved) {
      c.saved = new THREE.WebGLRenderTarget(depth.image.width, depth.image.height, { depthTexture: new THREE.DepthTexture(depth.image.width, depth.image.height, depth.type) });
      c.saved.depthTexture.format = depth.format;
      renderer.initRenderTarget(c.saved);
    }
    renderer.copyTextureToTexture(depth, c.saved.depthTexture);
  } else {
    c.why.body++;
    renderer.copyTextureToTexture(c.saved.depthTexture, sun.shadow.map.depthTexture);
  }
  if (!body.object.visible) return;
  const pos = sun.position.clone();
  const target = sun.target.position.clone();
  sun.position.copy(c.bakedPos);
  sun.target.position.copy(c.bakedTarget);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  const clear = renderer.clear;
  renderer.clear = () => {}; // (keep the baked shadows underneath)
  renderer.shadowMap.needsUpdate = true;
  drawShadowMap([sun], body.object, view);
  renderer.clear = clear;
  sun.position.copy(pos);
  sun.target.position.copy(target);
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
};
const waterColor = new THREE.Color();
const sunOnScreen = new THREE.Vector3();

// ── Adaptive resolution ─────────────────────────────────────────────────────
// Once a second, compare the frame rate with the target. Too slow: render at a
// lower resolution. Comfortably fast for a while: step back up. Each failed
// step up makes the next attempt wait longer, so it settles instead of hunting.
function adaptResolution(rawDt) {
  const a = CONFIG.render.adaptive;
  if (!a.enabled && adaptive.scale !== 1) {
    // Switched off (G panel): straight back to full resolution, rather than staying wherever it had got to.
    adaptive.scale = 1;
    renderer.setPixelRatio(basePixelRatio);
    composer.setPixelRatio(basePixelRatio);
    composer.setSize(innerWidth, innerHeight);
  }
  if (!a.enabled || document.hidden) return;
  // (skip the one long gap after coming back to the tab; a slow frame is still a frame)
  if (adaptive.resumed) return void (adaptive.resumed = false);
  if (adaptive.warmup > 0) return void (adaptive.warmup -= rawDt);
  adaptive.frames++;
  adaptive.seconds += rawDt;
  if (adaptive.seconds < 1) return;
  const fps = adaptive.frames / adaptive.seconds;
  adaptive.frames = adaptive.seconds = 0;

  // The lowest it goes, as a share of the full resolution: minScale of one pixel per screen point
  // (on a Retina screen, whose full resolution is two per point, that is half as far again).
  const floor = a.minScale / basePixelRatio;
  let scale = adaptive.scale;
  if (fps < a.targetFps - 7 && scale > floor) {
    // Far too slow: bigger steps, so it recovers in seconds rather than a minute.
    const step = fps < a.targetFps * 0.4 ? 0.3 : 0.15;
    scale = Math.max(floor, scale - step);
    if (adaptive.steppedUp) adaptive.patience = Math.min(60, adaptive.patience * 2);
    adaptive.steppedUp = false;
    adaptive.goodSeconds = 0;
  } else if (fps >= a.targetFps - 1 && scale < 1) {
    if (++adaptive.goodSeconds >= adaptive.patience) {
      scale = Math.min(1, scale + 0.15);
      adaptive.steppedUp = true;
      adaptive.goodSeconds = 0;
    }
  } else {
    adaptive.goodSeconds = 0;
    adaptive.steppedUp = false;
  }

  if (scale !== adaptive.scale) {
    adaptive.scale = scale;
    renderer.setPixelRatio(basePixelRatio * scale);
    composer.setPixelRatio(basePixelRatio * scale);
    composer.setSize(innerWidth, innerHeight);
  }
}
const moteColor = new THREE.Color(CONFIG.motes.color);
const petalAmbient = new THREE.Color();
const moteTarget = new THREE.Color();
let biomeFog = 1;

// Shows a place name for a few seconds: a biome as you walk well into it, a
// landmark as you reach it.
const placeText = document.getElementById('biome');
let currentBiome = -1;
let currentLandmark = null;
let placeTimer = null;
function announce(text) {
  if (!CONFIG.ui.biomeLabel || !text) return;
  placeText.textContent = text;
  placeText.classList.add('show');
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => placeText.classList.remove('show'), 4500);
}
function announceBiome(index, weights) {
  if (index === currentBiome || weights[index] < 0.7) return;
  const first = currentBiome < 0;
  currentBiome = index;
  if (!first) announce(biomeLabel(index)); // no announcement for where you start
}
function announceLandmark(position) {
  const near = landmarks.find((lm) => Math.hypot(lm.x - position.x, lm.z - position.z) < lm.radius + 22);
  if (near && near !== currentLandmark) announce(near.label);
  if (near || !currentLandmark || Math.hypot(currentLandmark.x - position.x, currentLandmark.z - position.z) > 90) currentLandmark = near ?? null;
}

// Sublime moments: on arriving at a landmark, or on a summit, the world draws a breath.
const moment = { t: -1, value: 0, last: new Map(), lastAny: -1e9, wasLandmark: null };
window.TERRA.moment = moment; // (for testing)
function startMoment(key, now) {
  const M = CONFIG.moments;
  if (!M.enabled || moment.t >= 0 || now - moment.lastAny < 60) return;
  if (now - (moment.last.get(key) ?? -1e9) < M.cooldownSeconds) return;
  moment.last.set(key, now);
  moment.lastAny = now;
  moment.t = 0;
}
/** A summit: high, on foot, and nothing within 25 m stands higher. */
function onSummit(position) {
  const ground = heightAt(position.x, position.z);
  if (ground - CONFIG.water.level < CONFIG.moments.summitHeight || player.state.flying) return null;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    if (heightAt(position.x + Math.cos(a) * 25, position.z + Math.sin(a) * 25) > ground + 1.5) return null;
  }
  return `summit ${Math.round(position.x / 60)},${Math.round(position.z / 60)}`;
}
function updateMoment(dt, now) {
  if (currentLandmark && currentLandmark !== moment.wasLandmark) startMoment(currentLandmark.label, now);
  moment.wasLandmark = currentLandmark;
  if (moment.t < 0) return (moment.value = 0);
  moment.t += dt;
  const S = CONFIG.moments.seconds;
  moment.value = THREE.MathUtils.smoothstep(moment.t, 0, S * 0.22) * (1 - THREE.MathUtils.smoothstep(moment.t, S * 0.55, S));
  if (moment.t > S) moment.t = -1;
  return moment.value;
}

// Surroundings that are a little costly to work out are refreshed a few times a second.
const surroundings = { water: 0, timer: 0 };
const frameWeights = new Float32Array(BIOME_NAMES.length); // this frame's biome mix, kept separate from the shared scratch array

function frameLoop() {
  timer.update();
  const rawDt = timer.getDelta();
  const dt = Math.min(rawDt, 0.1);
  adaptResolution(rawDt);
  updatePerf(rawDt);
  const elapsed = timer.getElapsed();

  if (!CONFIG.time.paused && !(title.active && !title.leaving)) live.time = (live.time + dt / CONFIG.time.dayLengthSeconds) % 1;

  player.update(dt);
  updateTitle(dt, elapsed);
  body.update(dt, player.state);
  map.update(player.position, player.state.yaw);
  updateCoords(dt);
  if (updateScatter(camera.position)) (shadowCache.dirty = true), shadowCache.why.trees++;
  // The biome you are standing in tints the air: fog thickness and mote colour.
  const weights = biomeWeights(player.position.x, player.position.z, frameWeights);
  biomeFog += (blend(weights, 'fog', 1) - biomeFog) * Math.min(1, dt * 0.8);
  moteColor.lerp(blendColor(weights, 'motes', moteTarget, CONFIG.motes.color), Math.min(1, dt * 0.8));
  announceBiome(dominant(weights), weights);
  announceLandmark(player.position);
  const sublime = updateMoment(dt, elapsed);

  // Height above the sea: the air clears as you climb, and the view opens.
  const altitude = Math.max(0, camera.position.y - CONFIG.player.eyeHeight - CONFIG.water.level);
  const snowIndex = biomeIndex('snow');
  const aurora = THREE.MathUtils.lerp(CONFIG.sky.aurora.strength, CONFIG.sky.aurora.inSnow, snowIndex >= 0 ? weights[snowIndex] : 0);

  // Campfires, lanterns and the soundscape all follow where you are and the hour.
  const night = sky.state.stars ?? 0;
  const fireDistance = campfires.update(elapsed, player.position, night);
  for (const material of nightGlowMaterials) material.emissiveIntensity = THREE.MathUtils.lerp(CONFIG.lanterns.dayGlow, CONFIG.lanterns.nightGlow, night);
  gillGlow.value = THREE.MathUtils.lerp(0.04, 0.9, night); // (glowing fungi: invisible in sunlight)
  surroundings.timer -= dt;
  if (surroundings.timer <= 0) {
    surroundings.timer = 0.25;
    surroundings.sea = waterNearness(player.position.x, player.position.z);
    surroundings.river = 1 - Math.min(1, distanceToRiver(player.position.x, player.position.z) / 35);
    surroundings.water = Math.max(surroundings.sea, 0.8 * surroundings.river);
    const summit = onSummit(player.position);
    if (summit) startMoment(summit, elapsed);
  }
  updateSoundscape(dt, {
    wind: blend(weights, 'wind', 1) + THREE.MathUtils.smoothstep(altitude, 25, 80) * CONFIG.audio.altitudeWind,
    leaves: blend(weights, 'leaves', 0),
    birds: blend(weights, 'birds', 0),
    crickets: blend(weights, 'crickets', 0),
    night,
    sea: surroundings.sea ?? 0,
    river: surroundings.river ?? 0,
    awe: Math.max(THREE.MathUtils.smoothstep(altitude, 22, 70), currentLandmark ? 0.8 : 0),
    fire: 1 - THREE.MathUtils.smoothstep(fireDistance, 2, 28),
    moment: sublime,
  });

  const focus = shadowFocus();
  sky.update(live.time, camera.position, live.fog * biomeFog * titleFog * (1 - CONFIG.moments.fogClear * sublime), { time: elapsed, aurora, dt, shadowFocus: focus });
  if (CONFIG.render.shadows && updateShadowCasters(focus, sky.lightDir, CONFIG.render.shadowDistance * (CONFIG.render.shadowCache ? 1 + SHADOW_MARGIN : 1))) (shadowCache.dirty = true), shadowCache.why.trees++;
  updateShadowCache();
  horizon.update(sky.state, sky.lightDir, sublime * CONFIG.moments.fogClear);

  // Tell every shader what the light is doing.
  atmosphere.uTime.value = elapsed;
  atmosphere.uFogSunDir.value.copy(sky.lightDir);
  atmosphere.uFogSunColor.value.copy(sky.state.lightColor).multiplyScalar(Math.min(sky.state.lightIntensity, 3) * CONFIG.atmosphere.sunGlow);
  atmosphere.uSkyColor.value.copy(sky.state.skyHorizon).lerp(sky.state.skyTop, 0.35);
  atmosphere.uAtmoTime.value = elapsed;
  atmosphere.uAtmoSky.value.copy(sky.state.skyHorizon).lerp(sky.state.skyTop, 0.5).multiplyScalar(sky.state.ambientIntensity);
  atmosphere.uAtmoCloudCover.value = CONFIG.sky.clouds.cover;
  atmosphere.uAtmoSkyTop.value.copy(sky.state.skyTop);
  hillShadows.update(sky.lightDir);
  atmosphere.uAtmoSkyHorizon.value.copy(sky.state.skyHorizon);

  // Light shafts: find where the sun is on screen; fade them out as it leaves view, climbs high or sets.
  const G = CONFIG.render.godRays;
  let shafts = 0;
  if (G.enabled && sky.sunDir.y > -0.06) {
    sunOnScreen.copy(camera.position).addScaledVector(sky.sunDir, 1000).project(camera);
    const inFront = sunOnScreen.z < 1;
    const offScreen = Math.max(Math.abs(sunOnScreen.x), Math.abs(sunOnScreen.y));
    const low = 1 - THREE.MathUtils.smoothstep(sky.sunDir.y, 0.3, 0.85) * 0.75; // strongest when the sun is low
    shafts = inFront ? G.strength * low * (1 - THREE.MathUtils.smoothstep(offScreen, 0.85, 1.35)) * THREE.MathUtils.smoothstep(sky.sunDir.y, -0.06, 0.03) : 0;
  }
  // Golden hour: the half hour either side of the sun touching the horizon.
  const golden = sky.sunDir.y > -0.08 ? (1 - THREE.MathUtils.smoothstep(sky.sunDir.y, 0.12, 0.32)) * THREE.MathUtils.smoothstep(sky.sunDir.y, -0.08, 0.02) : 0;
  const shift = sublime * CONFIG.moments.light; // (a sublime moment: the light warms, deepens and lifts)
  finish.uniforms.uGolden.value = Math.max(golden, 0.45 * shift) * (CONFIG.render.grade.golden ?? 0);
  finish.uniforms.uVibrance.value = (CONFIG.render.grade.vibrance ?? 0) + 0.25 * shift;
  shafts *= 1 + 0.8 * shift;
  shafts *= 1 + 0.5 * golden; // (and its light shafts run a little stronger)
  godRays.aim(sunOnScreen.x * 0.5 + 0.5, sunOnScreen.y * 0.5 + 0.5, shafts, camera.aspect);
  // Fireflies: from dusk on the specks turn into slow, blinking yellow-green lights.
  const fireflies = THREE.MathUtils.smoothstep(sky.state.stars, 0.1, 0.7);
  motes.update(elapsed, camera.position, sky.state.motes, moteColor, fireflies);
  // Cherry petals drift wherever the cherries are in bloom (and fade in and out as you come and go).
  const petalTarget = blend(weights, 'petals', 0) * CONFIG.petals;
  petalState.amount += (petalTarget - petalState.amount) * Math.min(1, dt * 0.5);
  petalLight.copy(sky.state.lightColor).multiplyScalar(sky.state.lightIntensity * 0.22)
    .add(petalAmbient.copy(sky.state.ambientSky).multiplyScalar(sky.state.ambientIntensity * 0.55));
  petals.update(elapsed, camera.position, petalState.amount, petalLight);

  waterColor.copy(water.userData.baseColor).lerp(sky.state.skyHorizon, CONFIG.water.skyTint);
  water.material.color.copy(waterColor);
  riverWater.update(elapsed, waterColor); // (the river is the same water as the sea)
  // The sheet of water follows you (in whole steps, so its mesh doesn't shimmer)
  // and rises and falls with the tide.
  const tide = CONFIG.water.tide;
  const seaLevel = CONFIG.water.level + (tide.range > 0 ? Math.sin((elapsed / tide.periodSeconds) * Math.PI * 2 + live.tidePhase) * tide.range * 0.5 : 0);
  water.position.set(Math.round(camera.position.x / 4) * 4, seaLevel, Math.round(camera.position.z / 4) * 4);
  water.userData.uniforms.uTime.value = elapsed;
  water.userData.uniforms.uWaveHeight.value = CONFIG.water.waves.height;
  terrainUniforms.uSeaLevel.value = seaLevel;

  renderer.toneMappingExposure = sky.state.exposure * (1 + 0.1 * sublime * CONFIG.moments.light);
  const fov = CONFIG.render.fov + player.fovOffset;
  if (Math.abs(camera.fov - fov) > 0.01) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  bloom.enabled = bloomCfg.enabled;
  bloom.strength = bloomCfg.strength;
  if (seaReflection) createSeaReflectionFrame(seaLevel);
  if (!CONFIG.render.shadowCache) renderer.shadowMap.needsUpdate = CONFIG.render.shadows; // (once, by the main view's pass; see the renderer setup)
  composer.render(dt);
}
renderer.setAnimationLoop(frameLoop);
