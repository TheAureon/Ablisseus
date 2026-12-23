// Terrain: a noise-based island. `heightAt(x, z)` is the single source of truth
// for ground height — the mesh, the props and the player all use it.

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { applyAtmosphere, NOISE_GLSL } from '../atmosphere.js';
import { heightNoise, canyonNoise, noise2, smoothstep } from './noise.js';
import { biomeWeights, blend, blendColor } from './biomes.js';
import { landAt } from './islands.js';

// The sea floor away from every island (the seabed depth, passed through the same beach shaping as everything else).
const openSeaFloor = (() => {
  const above = -CONFIG.terrain.seabedDepth - CONFIG.water.level;
  const b = CONFIG.terrain.beach;
  return CONFIG.water.level + above * (b.flatten + (1 - b.flatten) * smoothstep(0, b.height, Math.abs(above)));
})();

/** The natural, unmodified ground height. */
export function groundBeforeRivers(x, z) {
  const c = CONFIG.terrain;
  const land = landAt(x, z);
  if (land <= 0) return openSeaFloor; // nothing to work out far from any island
  let n = 0;
  let amp = 1;
  let freq = c.frequency;
  let norm = 0;
  for (let i = 0; i < c.octaves; i++) {
    n += amp * heightNoise.noise((x + c.noiseOffset[0]) * freq, (z + c.noiseOffset[1]) * freq);
    norm += amp;
    amp *= c.persistence;
    freq *= c.lacunarity;
  }
  n /= norm;

  // Each biome reshapes the land: flatter, hillier, higher or lower.
  const weights = biomeWeights(x, z);
  let height = c.baseHeight + blend(weights, 'heightOffset', 0) + n * c.amplitude * blend(weights, 'heightScale', 1);
  height = applyCanyonlands(x, z, height, weights, land);
  const raw = land * height - (1 - land) * c.seabedDepth;

  // Beaches: ease the slope either side of the waterline so the shore is a
  // broad, gentle strand instead of a narrow bank.
  const above = raw - CONFIG.water.level;
  const b = c.beach;
  const shaped = CONFIG.water.level + above * (b.flatten + (1 - b.flatten) * smoothstep(0, b.height, Math.abs(above)));
  return applyHeadlands(x, z, applyCliffCoasts(x, z, raw, shaped));
}

/** Natural ground including river channels (river.js). */
function naturalHeightAt(x, z) {
  const ground = groundBeforeRivers(x, z);
  return carver ? carver(x, z, ground) : ground;
}

// Biomes with `canyons` (see CONFIG.biomes.types) are shaped as canyonlands.
const canyonBiomes = Object.values(CONFIG.biomes.types).map((t) => t.canyons ?? null);

/**
 * Canyonlands: flat-topped tiers of rock with sheer risers between them, cut
 * by winding canyons whose floors you can walk along. The canyons follow the
 * lines where a slow noise field crosses zero, so they wind and branch
 * naturally; a second, finer field adds side canyons. Kept off the coast so
 * the island's edge stays whole.
 */
function applyCanyonlands(x, z, height, weights, land) {
  let strength = 0;
  let spec = null;
  for (let i = 0; i < canyonBiomes.length; i++) {
    if (canyonBiomes[i] && weights[i] > strength) {
      strength = weights[i];
      spec = canyonBiomes[i];
    }
  }
  if (!spec || strength < 0.01) return height;
  strength *= smoothstep(0.25, 0.55, land); // not right at the shore

  // Tiers: the land rises in flat steps with near-vertical risers.
  const T = spec.tierHeight;
  const level = Math.max(0, height - spec.floor) / T;
  const step = Math.floor(level);
  const tiered = spec.floor + (step + smoothstep(1 - spec.riser, 1, level - step)) * T;

  // Canyons: narrow, winding, with steep walls. Warp the field a little so they meander.
  const s = spec.scale;
  const wx = x + noise2(x * 0.02, z * 0.02) * 18;
  const wz = z + noise2(x * 0.02 + 40, z * 0.02) * 18;
  const main = Math.abs(canyonNoise.noise(wx * s, wz * s));
  const side = Math.abs(canyonNoise.noise(wx * s * 2.3 + 17, wz * s * 2.3 - 9));
  const halfWidth = (spec.width / 2) * s * 1.6; // metres → noise units (the field changes about 1.6·s per metre)
  const sideWidth = halfWidth * 2.3 * (spec.side ?? 0.6); // side canyons are narrower
  const canyon = Math.max(1 - smoothstep(halfWidth * 0.55, halfWidth, main), (1 - smoothstep(sideWidth * 0.5, sideWidth, side)) * 0.85);
  const floorHeight = spec.floor + noise2(x * 0.04, z * 0.04) * 0.6;
  const shaped = tiered + (floorHeight - tiered) * canyon;

  return height + (shaped - height) * strength;
}

// Rivers (river.js) hand in a function that cuts their channels into the land;
// every height after that includes them.
let carver = null;
export function setCarver(fn) {
  carver = fn;
}

/** Blocky ups and downs for the top edge of a cliff, as if chunks had broken away (metres). */
function crownBreak(x, z) {
  const J = CONFIG.terrain.cliffJag;
  const n = noise2(x * 0.11 + 31, z * 0.11 + 7);
  return (Math.round(n * 2.2) / 2.2) * J.crown; // stepped, not smooth
}

/**
 * Cliff coasts (CONFIG.terrain.cliffCoasts): hand-placed stretches of shore
 * where the land meets the sea as a cliff instead of a beach. Inside each
 * circle, ground just above the water leaps up to the cliff's height (and the
 * land behind is never lower than that), while the water at its foot is made
 * deep. It follows the island's own coastline, so the cliff line is natural.
 * Worked from the height before beach shaping, so the face is steep; fades
 * back to the ordinary shore toward the circle's rim.
 * @param raw the height before beach shaping   @param shaped the height after it
 */
function applyCliffCoasts(x, z, raw, shaped) {
  const water = CONFIG.water.level;
  for (const cc of CONFIG.terrain.cliffCoasts ?? []) {
    const d = Math.hypot(x - cc.x, z - cc.z);
    if (d >= cc.radius) continue;
    const weight = 1 - smoothstep(cc.radius * 0.6, cc.radius, d);
    // Jag the shoreline before deciding where the face stands: inlets and
    // buttresses a few metres across, and smaller notches within them.
    const J = CONFIG.terrain.cliffJag;
    const jag = (noise2(x * 0.075 + 17, z * 0.075 - 5) * 1.0 + noise2(x * 0.19 - 3, z * 0.19 + 9) * 0.55 + noise2(x * 0.43, z * 0.43) * 0.25) * J.outline;
    const above = raw - water + jag;
    let cliff;
    if (above >= -cc.foot) {
      // From the foot of the face to the top over a metre or two of height:
      // since the land rises gently here, that is a near-vertical wall.
      cliff = water + Math.max(above, cc.height * smoothstep(-cc.foot, cc.foot * 0.5 + 1.2, above));
      cliff += noise2(x * 0.06, z * 0.06) * cc.roughness * smoothstep(0, cc.height * 0.5, cliff - water);
      cliff += crownBreak(x, z) * smoothstep(cc.height * 0.6, cc.height, cliff - water); // a broken, blocky top edge
    } else {
      cliff = Math.min(shaped, water - cc.depth); // deep water right at the foot
    }
    shaped += (cliff - shaped) * weight;
  }
  return shaped;
}

/**
 * Headlands (CONFIG.terrain.headlands): hand-placed spurs of high ground that
 * run out from the land into the sea and end in a sheer drop to deep water.
 * Each is shaped along a line from `from` (on the land) to `to` (out at sea):
 * its top falls from height[0] to height[1], its width narrows from width[0]
 * to width[1], and past its ragged edge the ground drops to the sea floor over
 * just `drop` metres. Applied after the beaches, so the foot of the cliff is
 * a wall, not a sandy shelf.
 */
function applyHeadlands(x, z, h) {
  for (const hd of CONFIG.terrain.headlands ?? []) {
    const [ax, az] = hd.from;
    const [bx, bz] = hd.to;
    const ex = bx - ax;
    const ez = bz - az;
    const len = Math.hypot(ex, ez);
    const along = ((x - ax) * ex + (z - az) * ez) / len; // metres from `from`, along the spur
    const reachOut = Math.max(hd.width[0], hd.width[1]) + hd.drop + 4;
    if (along < -reachOut || along > len + reachOut) continue;
    const t = Math.min(1, Math.max(0, along / len));
    const cx = ax + ex * t;
    const cz = az + ez * t;
    const d = Math.hypot(x - cx, z - cz); // from the spur's spine (rounded at both ends)
    if (d > reachOut) continue;
    // A ragged outline, so the cliff line wanders like a real coast.
    const angle = Math.atan2(z - cz, x - cx);
    const J = CONFIG.terrain.cliffJag;
    const ragged =
      1 +
      0.16 * noise2(Math.cos(angle) * 1.7 + along * 0.025 + 3, Math.sin(angle) * 1.7 + 11) +
      J.headland * (0.09 * noise2(x * 0.09 + 4, z * 0.09 - 7) + 0.05 * noise2(x * 0.23 - 2, z * 0.23 + 3));
    const width = (hd.width[0] + (hd.width[1] - hd.width[0]) * t) * ragged;
    const top = hd.height[0] + (hd.height[1] - hd.height[0]) * t ** 0.85;
    // On top: rounded across, and rough.
    const surface = top * (1 - 0.3 * (d / width) ** 2) + noise2(x * 0.05, z * 0.05) * hd.roughness + crownBreak(x, z) * smoothstep(-6, 0, d - width);
    const floor = -CONFIG.terrain.seabedDepth;
    const edge = d - width;
    const shape = edge < 0 ? surface : surface + (floor - surface) * smoothstep(0, hd.drop, edge);
    h = Math.max(h, shape);
  }
  return h;
}

// Pads: discs of levelled ground under camps and landmarks, so nothing sits
// half-buried on a hillside. Each blends smoothly back into the natural slope.
const pads = [];

/** Levels the ground around (x, z). Must be called before the terrain mesh is built. */
export function addPad(x, z, radius, blendWidth = 10, height = naturalHeightAt(x, z)) {
  pads.push({ x, z, radius, blendWidth, height });
}

// Rock shelves: flat slabs of stone at the waterline that hold the tide pools.
const shelves = [];

/** A level stone shelf at the given height. Call before the terrain mesh is built. */
export function addRockShelf(x, z, radius, height) {
  shelves.push({ x, z, radius });
  addPad(x, z, radius, radius * 0.9, height);
}

// Road beds: the ground under a path is cut level across its width, like a
// real hillside track, and eased back into the slope either side. Samples are
// kept in a coarse grid so looking one up costs almost nothing.
const ROAD_CELL = 8;
const roadCells = new Map();
let roadWidth = 0;
let roadReach = 0;
const roadKey = (cx, cz) => cx * 8192 + cz;

/**
 * Cuts a level bed along a path. Must be called before the terrain mesh is built.
 * @param samples [[x, z, height]] every couple of metres along the path
 * @param width half-width of the level part   @param blendWidth distance over which it eases back into the hillside
 */
export function addRoadBed(samples, width, blendWidth) {
  roadWidth = width;
  roadReach = width + blendWidth;
  for (const [x, z, h] of samples) {
    const sample = { x, z, h };
    for (let cx = Math.floor((x - roadReach) / ROAD_CELL); cx <= Math.floor((x + roadReach) / ROAD_CELL); cx++) {
      for (let cz = Math.floor((z - roadReach) / ROAD_CELL); cz <= Math.floor((z + roadReach) / ROAD_CELL); cz++) {
        const key = roadKey(cx, cz);
        if (!roadCells.has(key)) roadCells.set(key, []);
        roadCells.get(key).push(sample);
      }
    }
  }
}

export { naturalHeightAt };

/** Ground height — the single source of truth for the mesh, props and player. */
/**
 * A small patch levelled after everything else (clearings and path beds), so a tent or a camp's fire
 * ring stands on flat ground even where a path passes close by. It takes the height its middle
 * would have without it.
 */
const levels = [];
export function addLevel(x, z, radius, blendWidth = 2) {
  levels.push({ x, z, radius, blendWidth });
}

export function heightAt(x, z) {
  let height = shapedHeightAt(x, z);
  for (const lv of levels) {
    const d = Math.hypot(x - lv.x, z - lv.z);
    if (d >= lv.radius + lv.blendWidth) continue;
    const flat = shapedHeightAt(lv.x, lv.z);
    height = flat + (height - flat) * smoothstep(lv.radius, lv.radius + lv.blendWidth, d);
  }
  return height;
}

/** The ground with its clearings and path beds, before the small levelled patches (see addLevel). */
function shapedHeightAt(x, z) {
  let height = naturalHeightAt(x, z);

  // Level clearings first, then path beds on top, so a path keeps its own grade right up to a clearing.
  for (const pad of pads) {
    const d = Math.hypot(x - pad.x, z - pad.z);
    if (d < pad.radius + pad.blendWidth) height = pad.height + (height - pad.height) * smoothstep(pad.radius, pad.radius + pad.blendWidth, d);
  }

  const nearby = roadCells.size ? roadCells.get(roadKey(Math.floor(x / ROAD_CELL), Math.floor(z / ROAD_CELL))) : null;
  if (nearby) {
    let strongest = 0;
    let weightSum = 0;
    let heightSum = 0;
    for (const s of nearby) {
      const d = Math.hypot(x - s.x, z - s.z);
      if (d >= roadReach) continue;
      const k = 1 - smoothstep(roadWidth, roadReach, d);
      strongest = Math.max(strongest, k);
      weightSum += k * k;
      heightSum += k * k * s.h;
    }
    if (strongest > 0) height += (heightSum / weightSum - height) * strongest;
  }
  return height;
}

/** Steepness at a point: 0 = flat, 1 = a 45° slope. */
export function slopeAt(x, z) {
  const dx = heightAt(x + 0.5, z) - heightAt(x - 0.5, z);
  const dz = heightAt(x, z + 0.5) - heightAt(x, z - 0.5);
  return Math.hypot(dx, dz);
}

/** Values the terrain shader reads every frame (main.js keeps the sea level current with the tide). */
export const terrainUniforms = { uSeaLevel: { value: CONFIG.water.level } };


let colorCache = null;
let groundMaterial = null;
let groundTint = null;
let localWater = null;
/** Lets river.js say where its water stands (so the riverbed's light ripples match the river, not the sea). */
export function setLocalWater(fn) {
  localWater = fn;
}
/** Lets river.js colour the ground along its banks. */
export function setGroundTint(fn) {
  groundTint = fn;
}
/** The ground's own material (made by createTerrain), for other meshes that should look like the ground. */
export const terrainMaterial = () => groundMaterial;
/** The ground's colour at (x, z), height y, on ground this steep (0 flat … 1 sheer). */
export function groundColorAt(x, z, y, steep, out) {
  const c = CONFIG.terrain;
  const water = CONFIG.water.level;
  if (!colorCache) colorCache = { col: Object.fromEntries(Object.entries(c.colors).map(([k, v]) => [k, new THREE.Color(v)])), alt: new THREE.Color(), rockTint: new THREE.Color() };
  const { col, alt, rockTint } = colorCache;
  if (y < water - 4) return out.copy(col.seabed); // deep sea: no need to work out a biome
  // Ground colour comes from the biomes here, with a little noise variation.
  const weights = biomeWeights(x, z);
  blendColor(weights, 'ground', out);
  out.lerp(blendColor(weights, 'groundAlt', alt), noise2(x * 0.02, z * 0.02) * 0.5 + 0.5);
  out.lerp(col.sand, 1 - smoothstep(water + c.sandHeight * 0.5, water + c.sandHeight * 1.5, y));
  out.lerp(col.seabed, 1 - smoothstep(water - 3, water - 0.3, y));
  const rockSlope = c.rockSlope / blend(weights, 'rockiness', 1); // some biomes (snow) cling to steeper ground
  out.lerp(blendColor(weights, 'rockColor', rockTint, c.colors.rock), smoothstep(rockSlope * 0.7, rockSlope * 1.3, steep));
  for (const shelf of shelves) {
    const d = Math.hypot(x - shelf.x, z - shelf.z);
    if (d < shelf.radius * 1.6) out.lerp(col.shelf, 1 - smoothstep(shelf.radius * 0.9, shelf.radius * 1.6, d));
  }
  if (groundTint) groundTint(x, z, y, out); // (river banks: wet gravel and mud, from river.js)
  return out;
}

/** @param pathTexture optional trail mask from trails.js; its red channel tints the ground into footpath */
/**
 * @param pathTexture optional trail mask (red channel = footpath)
 * @param canopies    optional [{ x, z, r }] trees, whose shade darkens the ground beneath them
 */
export function createTerrain(pathTexture = null, canopies = [], ground = null) {
  const c = CONFIG.terrain;
  const { grid, resolution } = ensureHeightGrid();
  const cells = resolution - 1;
  const cell = c.size / cells;
  const water = CONFIG.water.level;

  // Shading normals and vertex colours for the whole grid.
  const col = Object.fromEntries(Object.entries(c.colors).map(([k, v]) => [k, new THREE.Color(v)]));
  const normals = new Float32Array(resolution * resolution * 3);
  const colors = new Float32Array(resolution * resolution * 3);
  const out = new THREE.Color();
  const alt = new THREE.Color();
  const rockTint = new THREE.Color();

  for (let j = 0; j < resolution; j++) {
    for (let i = 0; i < resolution; i++) {
      const k = j * resolution + i;
      const x = (i / cells - 0.5) * c.size;
      const z = (j / cells - 0.5) * c.size;
      const y = grid[k];

      // The slope of the ground, from its neighbours.
      const dx = (grid[k + (i < cells ? 1 : 0)] - grid[k - (i > 0 ? 1 : 0)]) / ((i > 0 && i < cells ? 2 : 1) * cell);
      const dz = (grid[k + (j < cells ? resolution : 0)] - grid[k - (j > 0 ? resolution : 0)]) / ((j > 0 && j < cells ? 2 : 1) * cell);
      const length = Math.hypot(dx, 1, dz);
      normals[k * 3] = -dx / length;
      normals[k * 3 + 1] = 1 / length;
      normals[k * 3 + 2] = -dz / length;
      const steep = 1 - 1 / length;

      groundColorAt(x, z, y, steep, out);
      colors[k * 3] = out.r;
      colors[k * 3 + 1] = out.g;
      colors[k * 3 + 2] = out.b;
    }
  }

  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: c.flatShading });
  groundMaterial = material;
  // Ground is matte: only a little of the shared sky-coloured rim light (see atmosphere.js).
  material.defines = { ATMO_RIM_SCALE: CONFIG.terrain.surface.rim.toFixed(3), ATMO_PER_VERTEX: '' }; // (cloud shadows and mist per corner: atmosphere.js)
  if (ground) material.defines.GROUND_TEX = 1; // photographic ground textures (groundTextures.js)
  // Without trails there is still a (blank) mask, so the shader is the same either way.
  const pathMap = pathTexture ?? new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  pathMap.needsUpdate = true;
  material.onBeforeCompile = (shader) => {
    applyAtmosphere(shader);
    shader.uniforms.uCaustics = { value: CONFIG.water.caustics };
    shader.uniforms.uGroundDetail = { value: c.detail };
    shader.uniforms.uSurface = { value: c.surface.texture };
    shader.uniforms.uSheen = { value: c.surface.sheen };
    shader.uniforms.uRockFacets = { value: CONFIG.terrain.cliffJag.facets };
    shader.uniforms.uPathMap = { value: pathMap };
    shader.uniforms.uPathColor = { value: new THREE.Color(CONFIG.trails.color) };
    shader.uniforms.uPathStrength = { value: CONFIG.trails.strength };
    shader.uniforms.uTerrainSize = { value: c.size };
    shader.uniforms.uSeaLevel = terrainUniforms.uSeaLevel;
    shader.uniforms.uWetReach = { value: c.beach.wetReach };
    shader.uniforms.uBeachTop = { value: CONFIG.water.level + c.sandHeight * 1.5 };
    if (ground) {
      const T = c.textures;
      shader.uniforms.uGroundCol = { value: ground.colour };
      shader.uniforms.uGroundNor = { value: ground.normal };
      shader.uniforms.uGroundMean = { value: ground.means.map((m) => new THREE.Vector3(m.r, m.g, m.b)) };
      shader.uniforms.uGroundScale = { value: [T.grass, T.earth, T.rock, T.sand, T.snow] };
      shader.uniforms.uGroundBumps = { value: T.bumps };
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTerrainSize;\nattribute float aOcclusion;\nattribute float aWaterLevel;\nattribute vec2 aSandy;\nvarying vec2 vSandy;\nvarying float vWaterLevel;\nvarying float vOcclusion;\nvarying vec3 vNormalWorld;\nvarying vec2 vPathUv;\nvarying vec3 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGround = position;\nvOcclusion = aOcclusion;\nvWaterLevel = aWaterLevel;\nvSandy = aSandy;\nvNormalWorld = normal;\nvPathUv = position.xz / uTerrainSize + 0.5;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uPathMap;
        uniform vec3 uPathColor;
        uniform float uPathStrength;
        uniform float uSeaLevel;
        uniform float uWetReach;
        uniform float uBeachTop;
        varying vec2 vPathUv;
        varying vec3 vGround;
        varying float vOcclusion;
        varying float vWaterLevel;
        varying vec2 vSandy;
        varying vec3 vNormalWorld;
        uniform float uTime;
        uniform float uCaustics;
        uniform float uGroundDetail;
        uniform float uSurface;
        uniform float uSheen;
        uniform float uRockFacets;
        float groundWet = 0.0;
        ${NOISE_GLSL}
        float pathNoise(vec2 p) { return aNoise(p); }
        // Fine unevenness of the ground, used to roughen how it catches the light.
        float groundBump(vec2 p) { return aNoise(p * 0.9) * 0.65 + aNoise(p * 2.6) * 0.35; }
        // Larger relief: tussocks, hummocks and rills a few metres across.
        float groundRelief(vec2 p) { return aNoise(p * 0.18) * 0.55 + aNoise(mat2(0.8, 0.6, -0.6, 0.8) * p * 0.47 + 31.0) * 0.3 + aNoise(mat2(0.6, -0.8, 0.8, 0.6) * p * 1.3 + 17.0) * 0.15; }
        // Each octave is turned by an odd angle, so the noise's square grid never lines up between layers.
        const mat2 octaveTurn = mat2(1.6, 1.2, -1.2, 1.6);
        float fbm4(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * aNoise(p); p = octaveTurn * p + 11.0; a *= 0.5; } return v / 0.9375; }
        #ifdef GROUND_TEX
        uniform highp sampler2DArray uGroundCol;
        uniform highp sampler2DArray uGroundNor;
        uniform vec3 uGroundMean[5];
        uniform float uGroundScale[5];
        uniform float uGroundBumps;
        vec4 gW = vec4(0.0); // how much grass, earth, rock, sand is here…
        float gSnow = 0.0; // …and snow
        // Each texture is read twice, at two sizes and angles, and the two mixed by a slow
        // noise: no repeating pattern shows across a field.
        const mat2 GROT = mat2(0.8, -0.6, 0.6, 0.8);
        float gMix(vec2 p, float layer) { return smoothstep(0.3, 0.7, aNoise(p * 0.031 + layer * 7.3)); }
        vec3 gCol(vec2 p, int i) {
          float l = float(i);
          float sc = uGroundScale[i];
          vec3 a = texture(uGroundCol, vec3(p / sc, l)).rgb;
          vec3 b = texture(uGroundCol, vec3(GROT * p / (sc * 1.37) + 0.37, l)).rgb;
          return mix(a, b, gMix(p, l)) / max(uGroundMean[i], vec3(0.02));
        }
        // Normal map bumps as a world-space lean (x, z), from a top-down projection.
        vec2 gNor(vec2 p, int i) {
          float l = float(i);
          float sc = uGroundScale[i];
          vec2 a = texture(uGroundNor, vec3(p / sc, l)).xy * 2.0 - 1.0;
          vec2 b = texture(uGroundNor, vec3(GROT * p / (sc * 1.37) + 0.37, l)).xy * 2.0 - 1.0;
          b = transpose(GROT) * b; // (turned back to match)
          return mix(a, b, gMix(p, l));
        }
        #endif`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec2 vGroundXZ = vGround.xz;
        // Footpaths: a worn, slightly ragged strip of earth over the biome's ground colour.
        float pathWear = texture2D(uPathMap, vPathUv).r;
        float ragged = pathNoise(vGroundXZ * 0.9) * 0.6 + pathNoise(vGroundXZ * 3.1) * 0.4;
        pathWear = smoothstep(0.3, 0.75, pathWear + (ragged - 0.5) * 0.45);
        diffuseColor.rgb = mix(diffuseColor.rgb, uPathColor * (0.85 + ragged * 0.3), pathWear * uPathStrength);

        // Beaches: fine speckle and faint ripple lines in the sand, and a dark
        // wet band that follows the tide up and down the shore.
        float beach = 1.0 - smoothstep(uBeachTop - 0.4, uBeachTop + 0.3, vGround.y);
        float grains = pathNoise(vGroundXZ * 9.0) * 0.6 + pathNoise(vGroundXZ * 23.0) * 0.4;
        float ripples = sin((vGround.y - uSeaLevel) * 26.0 + pathNoise(vGroundXZ * 0.7) * 5.0);
        diffuseColor.rgb *= 1.0 + beach * ((grains - 0.5) * 0.045 + ripples * 0.018);
        groundWet = 1.0 - smoothstep(uSeaLevel + uWetReach * 0.35, uSeaLevel + uWetReach + (ragged - 0.5) * 0.12, vGround.y);
        diffuseColor.rgb *= mix(1.0, 0.68, groundWet);

        // Broad, soft variation so large areas are never one flat colour.
        diffuseColor.rgb *= 0.93 + 0.14 * aNoise(vGroundXZ * 0.021 + 7.0);

        // ── The ground as a material, not paint ──
        // What kind of ground is this? Judged from its colour: green = vegetated,
        // pale = snow or sand. (Fine detail fades out with distance, where it
        // would only shimmer.)
        vec3 baseCol = diffuseColor.rgb;
        float luma = dot(baseCol, vec3(0.3, 0.55, 0.15));
        float green = clamp((baseCol.g - max(baseCol.r, baseCol.b)) / max(baseCol.g, 0.02) * 2.5, 0.0, 1.0);
        float pale = smoothstep(0.55, 0.8, luma);
        float viewDist = length(vViewPosition);
        float near = 1.0 - smoothstep(25.0, 140.0, viewDist);
        float mid = 1.0 - smoothstep(120.0, 520.0, viewDist);
        float S = uSurface;
        float steepness = 1.0 - normalize(vNormalWorld).y;
        #ifdef GROUND_TEX
        {
          // Which kind of ground: rock on steep slopes, sand on the beaches, snow where the
          // biome is white, grass where it is green, bare earth elsewhere (and in worn patches).
          float wRock = smoothstep(0.24, 0.46, steepness);
          float sandy = max(beach, smoothstep(0.2, 0.8, vSandy.x));
          float wSand = (1.0 - wRock) * sandy;
          // Snow: pale AND colourless (so pale sand, a warm yellow-white, never counts as snow).
          float sat = (max(baseCol.r, max(baseCol.g, baseCol.b)) - min(baseCol.r, min(baseCol.g, baseCol.b))) / max(max(baseCol.r, max(baseCol.g, baseCol.b)), 0.02);
          float snowy = smoothstep(0.38, 0.62, luma) * (1.0 - smoothstep(0.14, 0.3, sat));
          float wSnow = (1.0 - wRock) * (1.0 - sandy) * snowy;
          float rest = max(0.0, 1.0 - wRock - wSand - wSnow);
          float worn = smoothstep(0.55, 0.85, fbm4(vGroundXZ * 0.07 + 77.0)) * 0.7 + pathWear;
          float wGrass = rest * clamp(green * 1.8, 0.0, 1.0) * (1.0 - clamp(worn, 0.0, 1.0));
          float wEarth = rest - wGrass;
          gW = vec4(wGrass, wEarth, wRock, wSand);
          gSnow = wSnow;
          vec3 detail = vec3(0.0);
          if (wGrass > 0.01) detail += wGrass * gCol(vGroundXZ, 0);
          if (wEarth > 0.01) detail += wEarth * gCol(vGroundXZ, 1);
          if (wSand > 0.01) detail += wSand * gCol(vGroundXZ, 3);
          if (wSnow > 0.01) detail += wSnow * gCol(vGroundXZ, 4);
          if (wRock > 0.01) {
            // Rock is projected from all three sides, so cliffs aren't smeared.
            vec3 nw = abs(normalize(vNormalWorld));
            vec3 tw = pow(nw, vec3(4.0));
            tw /= tw.x + tw.y + tw.z;
            vec3 rx = texture(uGroundCol, vec3(vGround.zy / uGroundScale[2], 2.0)).rgb;
            vec3 ry = texture(uGroundCol, vec3(vGround.xz / uGroundScale[2], 2.0)).rgb;
            vec3 rz = texture(uGroundCol, vec3(vGround.xy / uGroundScale[2], 2.0)).rgb;
            detail += wRock * (rx * tw.x + ry * tw.y + rz * tw.z) / max(uGroundMean[2], vec3(0.02));
          }
          // The biome's colour, with the photographs' detail (their own average colour taken out).
          float keep = 1.0 - smoothstep(500.0, 1400.0, viewDist) * 0.6;
          diffuseColor.rgb *= mix(vec3(1.0), clamp(detail, 0.0, 2.5), keep);
          // Snow is a clean, bright, nearly even white (about 85% of light back): its look comes from
          // the drifts' shading, blue shade and sparkle, not from colour. Only a faint trace of the
          // photograph's texture and of wind-scoured, slightly greyer patches stays.
          if (gSnow > 0.01) {
            float dl = clamp(dot(detail, vec3(0.333)), 0.5, 1.5);
            float scour = fbm4(vGroundXZ * 0.06 + 31.0);
            vec3 snowAlb = vec3(0.78, 0.8, 0.84) * (0.97 + (dl - 1.0) * 0.06) * (0.96 + 0.06 * scour);
            diffuseColor.rgb = mix(diffuseColor.rgb, snowAlb, gSnow);
          }
          // Inland sand: darker coarse grains gather in the ripple troughs, and wind-sorted streaks run downwind.
          if (wSand > 0.01 && vSandy.x > 0.01) {
            vec2 wp = mat2(0.94, 0.34, -0.34, 0.94) * vGroundXZ;
            float warp = aNoise(wp * vec2(0.12, 0.45)) * 3.0 + aNoise(wp * vec2(0.6, 1.8) + 3.0) * 0.5;
            float saw = fract((wp.x * 24.0 + warp * 6.2832) / 6.2832);
            float trough = smoothstep(0.7, 0.85, saw) * (1.0 - smoothstep(0.9, 1.0, saw));
            float streaks = aNoise(vec2(wp.x * 0.05, wp.y * 0.6) + 21.0);
            float rip = wSand * vSandy.y * near;
            diffuseColor.rgb *= 1.0 - rip * trough * 0.2;
            diffuseColor.rgb *= 1.0 + wSand * vSandy.x * (streaks - 0.5) * 0.12;
          }
          // Broad patchwork of lusher and drier grass, so a meadow isn't one even colour.
          float patchB = fbm4(vGroundXZ * 0.045 - 9.0);
          diffuseColor.rgb *= mix(vec3(1.0), mix(vec3(0.86, 0.98, 0.9), vec3(1.08, 1.02, 0.82), smoothstep(0.3, 0.72, patchB)), clamp(wGrass * 0.8, 0.0, 1.0));
          // Real ground is far less saturated than the biome colours read as paint: grass is an olive
          // green mixed with dead stems and soil, sand and earth are dusty. Take some colour out
          // (more from grass than from rock), and let grass sit a little darker.
          float gLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          float keepSat = mix(0.68, 0.85, wRock + wSand) ;
          diffuseColor.rgb = mix(vec3(gLum), diffuseColor.rgb, mix(keepSat, 1.0, gSnow));
          diffuseColor.rgb *= 1.0 - 0.12 * wGrass;
        }
        #else

        // Patchwork a few metres across: lusher and drier, warmer and cooler.
        float patchA = fbm4(vGroundXZ * 0.11 + 3.0);
        float patchB = fbm4(vGroundXZ * 0.045 - 9.0);
        vec3 dryTint = vec3(1.1, 1.02, 0.78);
        vec3 lushTint = vec3(0.82, 0.98, 0.88);
        diffuseColor.rgb *= mix(vec3(1.0), mix(lushTint, dryTint, smoothstep(0.3, 0.72, patchB)), clamp(green * 0.9 * S * mid, 0.0, 1.0));
        diffuseColor.rgb *= 1.0 + (patchA - 0.5) * 0.6 * S * mid * (1.0 - pale * 0.6);

        // Clumps and hollows in grassland: darker tufts, with earth showing through in places.
        float clumps = fbm4(vGroundXZ * 0.55 + 41.0);
        diffuseColor.rgb *= 1.0 - smoothstep(0.45, 0.75, clumps) * 0.4 * green * S * near;
        float bare = smoothstep(0.62, 0.8, fbm4(vGroundXZ * 0.16 + 77.0) * 0.7 + clumps * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.34, 0.24) * (0.85 + clumps * 0.3), clamp(bare * green * 0.7 * S * mid, 0.0, 1.0));

        // Grit: a fine speckle of light and dark close up, on every kind of ground.
        float grit = aNoise(vGroundXZ * 3.7) * 0.55 + aNoise(octaveTurn * vGroundXZ * 5.8 + 5.0) * 0.45;
        diffuseColor.rgb *= 1.0 + (grit - 0.5) * (0.34 - pale * 0.18) * S * near;

        // Steep ground: weathered rock with streaks running down the slope and darker cracks.
        float rockiness = smoothstep(0.2, 0.5, steepness);
        if (rockiness > 0.0) {
          vec2 face = vec2(vGround.x + vGround.z, vGround.y * 2.4);
          float streaks = fbm4(vec2(face.x * 0.55, face.y * 0.12));
          float cracks = smoothstep(0.03, 0.0, abs(aNoise(face * vec2(0.4, 0.25)) - 0.5));
          diffuseColor.rgb *= 1.0 - rockiness * S * ((streaks - 0.5) * 0.4 + cracks * 0.3 * mid);
        }

        #endif

        // Under water: ripples of light dance across the bottom in the shallows.
        // (in a river: its own level, and only faintly — river water is seldom still and clear enough for a bright web)
        float inRiver = step(uSeaLevel + 0.05, vWaterLevel);
        float under = max(uSeaLevel, vWaterLevel) - vGround.y;
        // (the sea's waterline wanders over flat shore — the same lowering the water itself uses —
        // so the light web stops where the water does, not along the ground's grid)
        if (inRiver < 0.5) {
          vec2 sp = vGroundXZ;
          #define SW(q) ((aNoise(mat2(0.825, 0.565, -0.565, 0.825) * (q)) + aNoise(mat2(-0.317, 0.948, -0.948, -0.317) * (q) + 17.3) - 1.0) * 1.35 + 0.5)
          under -= (SW(sp * 0.22 + 5.0) * 0.55 + SW(sp * 0.9 - 2.0) * 0.3 + SW(sp * 3.1 + 7.7) * 0.15) * 0.17;
          #undef SW
        }
        if (under > 0.0 && uCaustics > 0.0) {
          vec2 cp = vGroundXZ * 0.55;
          // (each layer turned to its own angle: two grids lying square to each other draw squares)
          float c1 = aNoise(mat2(0.825, 0.565, -0.565, 0.825) * cp + vec2(uTime * 0.28, uTime * 0.17));
          float c2 = aNoise(mat2(-0.317, 0.948, -0.948, -0.317) * cp * 1.31 - vec2(uTime * 0.22, uTime * 0.31) + 11.0);
          float web = pow(1.0 - abs(c1 - c2), 9.0);
          diffuseColor.rgb *= 1.0 + web * uCaustics * smoothstep(0.0, 0.25, under) * (1.0 - smoothstep(1.2, 3.5, under)) * 1.6 * (1.0 - 0.8 * inRiver);
        }`,
      )
      // Roughen the surface: lean the shading normal by the slope of the fine bumps, fading out with distance.
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        // Cliffs and other steep rock: light it as broken, angular facets (from
        // the triangles themselves) with vertical ribs and fissures, not as a
        // smooth slope.
        #ifdef GROUND_TEX
        {
          // The photographs' bumps: soil, pebbles, grass roots, cracks in the rock.
          float fadeN = 1.0 - smoothstep(30.0, 260.0, length(vViewPosition));
          if (fadeN > 0.0) {
            vec3 nw = normalize(vNormalWorld);
            vec2 lean = vec2(0.0);
            if (gW.x > 0.01) lean += gW.x * gNor(vGround.xz, 0);
            if (gW.y > 0.01) lean += gW.y * gNor(vGround.xz, 1);
            if (gW.w > 0.01) lean += gW.w * gNor(vGround.xz, 3);
            if (gSnow > 0.01) lean += gSnow * gNor(vGround.xz, 4);
            vec3 n = nw + vec3(lean.x, 0.0, lean.y) * uGroundBumps;
            if (gW.z > 0.01) {
              vec3 tw = pow(abs(nw), vec3(4.0));
              tw /= tw.x + tw.y + tw.z;
              vec2 nx = texture(uGroundNor, vec3(vGround.zy / uGroundScale[2], 2.0)).xy * 2.0 - 1.0;
              vec2 ny = texture(uGroundNor, vec3(vGround.xz / uGroundScale[2], 2.0)).xy * 2.0 - 1.0;
              vec2 nz = texture(uGroundNor, vec3(vGround.xy / uGroundScale[2], 2.0)).xy * 2.0 - 1.0;
              // (each projection's bumps leaned onto the axes it lies across)
              vec3 rockLean = tw.x * vec3(0.0, nx.y, nx.x) * sign(nw.x) + tw.y * vec3(ny.x, 0.0, ny.y) + tw.z * vec3(nz.x, nz.y, 0.0) * sign(nw.z);
              n += rockLean * gW.z * uGroundBumps * 1.4;
            }
            normal = normalize(mix(normal, normalize((viewMatrix * vec4(normalize(n), 0.0)).xyz), fadeN));
          }
        }
        // Wind ripples in dry sand: long, wavy ridges a hand's width apart, steep on the lee side,
        // bending round each other and breaking into forks, the way blown sand really lies.
        float sandRipple = gW.w * vSandy.y * (1.0 - smoothstep(4.0, 30.0, length(vViewPosition)));
        if (sandRipple > 0.01) {
          vec2 wp = mat2(0.94, 0.34, -0.34, 0.94) * vGround.xz;
          float warp = aNoise(wp * vec2(0.12, 0.45)) * 3.0 + aNoise(wp * vec2(0.6, 1.8) + 3.0) * 0.5;
          float ph = wp.x * 24.0 + warp * 6.2832;
          float saw = fract(ph / 6.2832);
          // (slope of the ripple profile: a gentle rise to the crest, then a short steep drop)
          float slope = saw < 0.78 ? 1.0 / 0.78 : -1.0 / 0.22;
          float amp = 0.22 * smoothstep(0.15, 0.6, aNoise(wp * 0.25 + 11.0) + 0.3);
          vec2 leanW = vec2(-slope * amp, 0.0) * mat2(0.94, 0.34, -0.34, 0.94);
          vec3 nr = normalize(vec3(leanW.x, 1.0, leanW.y));
          normal = normalize(mix(normal, normalize((viewMatrix * vec4(nr, 0.0)).xyz), sandRipple));
        }
        // Snowfields: wind-packed drifts and ripples (sastrugi), long across the wind, short along it.
        if (gSnow > 0.01) {
          float driftFade = 1.0 - smoothstep(40.0, 300.0, length(vViewPosition));
          vec2 dp = mat2(0.8, 0.6, -0.6, 0.8) * vGround.xz;
          vec2 dq = vec2(dp.x * 0.55, dp.y * 0.12);
          float d0 = aNoise(dq) * 0.7 + aNoise(dq * 3.1 + 5.0) * 0.3;
          float dx = aNoise(dq + vec2(0.1, 0.0)) * 0.7 + aNoise((dq + vec2(0.1, 0.0)) * 3.1 + 5.0) * 0.3;
          float dz = aNoise(dq + vec2(0.0, 0.1)) * 0.7 + aNoise((dq + vec2(0.0, 0.1)) * 3.1 + 5.0) * 0.3;
          vec2 g = vec2((d0 - dx) * 0.55, (d0 - dz) * 0.12) / 0.1;
          // Small wind ripples, a hand's width apart, close by only.
          vec2 rq = vec2(dp.x * 2.6, dp.y * 0.5);
          float r0 = aNoise(rq), rx = aNoise(rq + vec2(0.05, 0.0)), rz = aNoise(rq + vec2(0.0, 0.05));
          g += vec2((r0 - rx) * 2.6, (r0 - rz) * 0.5) / 0.05 * 0.25 * (1.0 - smoothstep(8.0, 45.0, length(vViewPosition)));
          g = transpose(mat2(0.8, 0.6, -0.6, 0.8)) * g;
          normal = normalize(normal + (viewMatrix * vec4(g.x * 0.5, 0.0, g.y * 0.5, 0.0)).xyz * gSnow * driftFade);
        }
        float rockFace = 0.0; // (real rock texture instead of faceting)
        #else
        float rockFace = smoothstep(0.28, 0.55, steepness) * uRockFacets;
        #endif
        if (rockFace > 0.0) {
          vec3 facet = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
          normal = normalize(mix(normal, facet, rockFace * 0.85));
          vec2 face = vec2(vGround.x * 0.7 + vGround.z * 0.7, vGround.y);
          float r0 = aNoise(vec2(face.x * 0.55, face.y * 0.06)) * 0.7 + aNoise(vec2(face.x * 1.6, face.y * 0.15) + 9.0) * 0.3;
          float r1 = aNoise(vec2((face.x + 0.3) * 0.55, face.y * 0.06)) * 0.7 + aNoise(vec2((face.x + 0.3) * 1.6, face.y * 0.15) + 9.0) * 0.3;
          vec3 across = normalize(vec3(0.7, 0.0, -0.7));
          normal = normalize(normal + (viewMatrix * vec4(across * (r1 - r0) / 0.3 * 1.4 * rockFace, 0.0)).xyz);
        }
        // Larger relief, out to the middle distance, so slopes aren't glassy-smooth.
        float reliefFade = 1.0 - smoothstep(80.0, 420.0, length(vViewPosition));
        if (reliefFade > 0.0 && uSurface > 0.0) {
          float r0 = groundRelief(vGround.xz);
          float rx = groundRelief(vGround.xz + vec2(0.6, 0.0));
          float rz = groundRelief(vGround.xz + vec2(0.0, 0.6));
          vec3 relief = vec3(r0 - rx, 0.0, r0 - rz) * 4.5 * uSurface * reliefFade * (1.0 - groundWet);
          #ifdef GROUND_TEX
          relief *= 0.5; // (the textures carry the small bumps now)
          #endif
          normal = normalize(normal + (viewMatrix * vec4(relief, 0.0)).xyz);
        }
        #ifdef GROUND_TEX
        float bumpFade = 0.0;
        #else
        float bumpFade = 1.0 - smoothstep(18.0, 90.0, length(vViewPosition));
        #endif
        if (bumpFade > 0.0) {
          float b0 = groundBump(vGround.xz);
          float bx = groundBump(vGround.xz + vec2(0.2, 0.0));
          float bz = groundBump(vGround.xz + vec2(0.0, 0.2));
          vec3 lean = vec3((b0 - bx), 0.0, (b0 - bz)) * uGroundDetail * bumpFade * (1.0 - groundWet * 0.7);
          normal = normalize(normal + (viewMatrix * vec4(lean, 0.0)).xyz);
        }`,
      )
      // Wet ground is glossy.
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        #ifdef GROUND_TEX
        roughnessFactor = dot(gW, vec4(0.95, 0.92, 0.78, 0.9)) + gSnow * 0.55;
        #endif
        roughnessFactor = mix(roughnessFactor, 0.28, groundWet);`,
      )
      // Occlusion takes away soft sky light fully, and a little of the direct light too.
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse *= vOcclusion;
        reflectedLight.directDiffuse *= mix(1.0, vOcclusion, 0.3);
        // Earth, grass and rock don't shine: keep only a trace of reflected light (except where wet).
        float shine = mix(uSheen, 1.0, groundWet);
        #ifdef GROUND_TEX
        shine = mix(shine, 0.25, gSnow); // (packed snow has a faint sheen)
        // Snow in shade is lit by the blue sky, not by bounced green: it goes a pale cool blue-grey.
        // Snow also lights itself: sunlit snow all around throws light into the shade, and light
        // scatters through the snowpack, so its shadows stay bright (about a third of the sunlit
        // side on a clear day), never deep navy.
        reflectedLight.indirectDiffuse *= mix(vec3(1.0), vec3(1.4, 1.48, 1.58), gSnow);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uFogSunColor * 0.025 * gSnow * vOcclusion;
        #endif
        reflectedLight.indirectSpecular *= shine * vOcclusion;
        reflectedLight.directSpecular *= shine;
        #if defined(GROUND_TEX) && defined(USE_FOG)
        // Sparkle: ice crystals catching the sun, a few here and there, only close by (where each is
        // smaller than a pixel they'd shimmer).
        if (gSnow > 0.01) {
          float glintNear = 1.0 - smoothstep(6.0, 28.0, length(vViewPosition));
          if (glintNear > 0.0) {
            vec2 cell = floor(vGround.xz * 22.0);
            float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
            vec3 viewW = normalize(cameraPosition - vGround);
            vec3 facet = normalize(vec3(fract(h * 13.7) - 0.5, 1.2, fract(h * 71.3) - 0.5)); // (each crystal tilted its own way)
            float catchLight = pow(max(dot(reflect(-viewW, facet), uFogSunDir), 0.0), 60.0);
            float glint = step(0.93, h) * catchLight * gSnow * glintNear * smoothstep(0.0, 0.15, uFogSunDir.y);
            reflectedLight.directSpecular += uFogSunColor * glint * 4.0;
          }
        }
        #endif`,
      );
  };
  // Ambient occlusion: how open to the sky each point of ground is. Hollows,
  // valleys and the feet of slopes see less sky and so less soft light; so
  // does the ground under trees. Worked out once, from the height grid.
  const occlusion = new Float32Array(resolution * resolution).fill(1);
  const AO = c.occlusion;
  if (AO.strength > 0) {
    const reach = [1, 2, 4, 7, 12]; // in grid cells (about 3.6 m each)
    const dirs = [];
    for (let d = 0; d < 8; d++) dirs.push([Math.cos((d / 8) * Math.PI * 2), Math.sin((d / 8) * Math.PI * 2)]);
    for (let j = 0; j < resolution; j++) {
      for (let i = 0; i < resolution; i++) {
        const k = j * resolution + i;
        const y = grid[k];
        if (y < water - 5) continue; // deep sea
        let blocked = 0;
        for (const [dx, dz] of dirs) {
          let steepest = 0; // sine of the highest angle to the horizon this way
          for (const r of reach) {
            const si = Math.round(i + dx * r);
            const sj = Math.round(j + dz * r);
            if (si < 0 || sj < 0 || si > cells || sj > cells) break;
            const rise = grid[sj * resolution + si] - y;
            if (rise > 0) steepest = Math.max(steepest, rise / Math.hypot(rise, r * cell));
          }
          blocked += steepest;
        }
        occlusion[k] = 1 - Math.min(1, (blocked / 8) * AO.strength * 1.6);
      }
    }
    // Shade under trees: soft discs, darkest at the trunk.
    for (const tree of canopies) {
      const r = tree.r * 1.35;
      const ci = (tree.x / c.size + 0.5) * cells;
      const cj = (tree.z / c.size + 0.5) * cells;
      const reachCells = Math.ceil(r / cell);
      for (let j = Math.max(0, Math.floor(cj - reachCells)); j <= Math.min(cells, Math.ceil(cj + reachCells)); j++) {
        for (let i = Math.max(0, Math.floor(ci - reachCells)); i <= Math.min(cells, Math.ceil(ci + reachCells)); i++) {
          const d = Math.hypot(i - ci, j - cj) * cell;
          if (d < r) occlusion[j * resolution + i] *= 1 - AO.underTrees * (1 - smoothstep(0, r, d));
        }
      }
    }
  }

  // Cut the grid into tiles. Each is its own mesh, so the renderer can skip
  // the ones behind you — and tiles that are nothing but deep sea are never
  // made at all (the endless seabed under the water stands in for them).
  const group = new THREE.Group();
  group.name = 'terrain';
  const per = Math.ceil(cells / c.tiles); // cells along one side of a tile
  for (let tj = 0; tj < cells; tj += per) {
    for (let ti = 0; ti < cells; ti += per) {
      const w = Math.min(per, cells - ti);
      const h = Math.min(per, cells - tj);
      const positions = new Float32Array((w + 1) * (h + 1) * 3);
      const tileNormals = new Float32Array(positions.length);
      const tileColors = new Float32Array(positions.length);
      const tileOcclusion = new Float32Array(positions.length / 3);
      const tileWater = new Float32Array(positions.length / 3).fill(-100); // a river's level here (-100: none)
      const tileSandy = new Float32Array((positions.length / 3) * 2); // how sandy the biome is here, and how rippled
      let highest = -Infinity;
      for (let j = 0; j <= h; j++) {
        for (let i = 0; i <= w; i++) {
          const k = (tj + j) * resolution + ti + i;
          const o = (j * (w + 1) + i) * 3;
          positions[o] = ((ti + i) / cells - 0.5) * c.size;
          positions[o + 1] = grid[k];
          positions[o + 2] = ((tj + j) / cells - 0.5) * c.size;
          highest = Math.max(highest, grid[k]);
          for (let n = 0; n < 3; n++) {
            tileNormals[o + n] = normals[k * 3 + n];
            tileColors[o + n] = colors[k * 3 + n];
          }
          tileOcclusion[o / 3] = occlusion[k];
          if (localWater) tileWater[o / 3] = localWater(positions[o], positions[o + 2]);
          const bw = biomeWeights(positions[o], positions[o + 2]);
          tileSandy[(o / 3) * 2] = blend(bw, 'sandy', 0);
          tileSandy[(o / 3) * 2 + 1] = blend(bw, 'dunes', 0);
        }
      }
      if (highest < water - 5) continue; // open sea

      const index = [];
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const a = j * (w + 1) + i;
          const b = a + w + 1;
          index.push(a, b, a + 1, b, b + 1, a + 1);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(tileNormals, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(tileColors, 3));
      geo.setAttribute('aOcclusion', new THREE.BufferAttribute(tileOcclusion, 1));
      geo.setAttribute('aWaterLevel', new THREE.BufferAttribute(tileWater, 1));
      geo.setAttribute('aSandy', new THREE.BufferAttribute(tileSandy, 2));
      geo.setIndex(index);
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
  return group;
}

/**
 * A picture of the ground height over the whole terrain, for shaders that need
 * to know how deep the water is at a point. Build it after all paths and
 * clearings have been cut.
 */
export function createHeightTexture() {
  const { grid, resolution } = ensureHeightGrid();
  const data = new Uint16Array(grid.length);
  for (let k = 0; k < grid.length; k++) data[k] = THREE.DataUtils.toHalfFloat(grid[k]);
  const texture = new THREE.DataTexture(data, resolution, resolution, THREE.RedFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The ground height at every vertex of the ground mesh, worked out once and
 * shared by the mesh, the water shader and quick lookups. Build it only after
 * every path and clearing has been cut.
 */
function ensureHeightGrid() {
  if (heightGrid) return heightGrid;
  const size = CONFIG.terrain.size;
  const cells = CONFIG.terrain.segments;
  const resolution = cells + 1;
  const grid = new Float32Array(resolution * resolution);
  for (let j = 0; j < resolution; j++) {
    const z = (j / cells - 0.5) * size;
    for (let i = 0; i < resolution; i++) grid[j * resolution + i] = heightAt((i / cells - 0.5) * size, z);
  }
  return (heightGrid = { grid, resolution });
}

let heightGrid = null;

/**
 * A quick, slightly blurred ground height read from the grid above (exact
 * heightAt() until that exists). Good for cheaply ruling places out when
 * scattering tens of thousands of props; use heightAt() for the final answer.
 */
export function approxHeightAt(x, z) {
  if (!heightGrid) return heightAt(x, z);
  const { grid, resolution } = heightGrid;
  const size = CONFIG.terrain.size;
  const fx = (x / size + 0.5) * (resolution - 1);
  const fz = (z / size + 0.5) * (resolution - 1);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= resolution - 1 || j >= resolution - 1) return -CONFIG.terrain.seabedDepth;
  const tx = fx - i;
  const tz = fz - j;
  const k = j * resolution + i;
  return (grid[k] * (1 - tx) + grid[k + 1] * tx) * (1 - tz) + (grid[k + resolution] * (1 - tx) + grid[k + resolution + 1] * tx) * tz;
}

/**
 * The height of the ground as it is drawn: the ground mesh's own triangles between its points
 * (3.6 m apart), which can sit a little above or below heightAt's exact curve between them. Things
 * stood on the ground are seated on this, so none is buried in (or floats over) the drawn surface.
 */
export function drawnHeightAt(x, z) {
  const { grid, resolution } = ensureHeightGrid();
  const size = CONFIG.terrain.size;
  const fx = (x / size + 0.5) * (resolution - 1);
  const fz = (z / size + 0.5) * (resolution - 1);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= resolution - 1 || j >= resolution - 1) return heightAt(x, z);
  const tx = fx - i;
  const tz = fz - j;
  const k = j * resolution + i;
  const h00 = grid[k], h10 = grid[k + 1], h01 = grid[k + resolution], h11 = grid[k + resolution + 1];
  // (each cell is split along the diagonal from its (i, j+1) corner to its (i+1, j) corner)
  return tx + tz <= 1 ? h00 + (h10 - h00) * tx + (h01 - h00) * tz : h11 + (h01 - h11) * (1 - tx) + (h10 - h11) * (1 - tz);
}

/** Quick steepness from the same grid (see approxHeightAt). */
export function approxSlopeAt(x, z) {
  return Math.hypot(approxHeightAt(x + 1, z) - approxHeightAt(x - 1, z), approxHeightAt(x, z + 1) - approxHeightAt(x, z - 1)) / 2;
}

/**
 * How far the swell lifts the water at a point, in metres — the same waves the
 * water shader draws, so things can float on them.
 */
export function swellAt(x, z, time) {
  const w = CONFIG.water.waves;
  const k = (Math.PI * 2) / w.length;
  const t = time * w.speed;
  return (
    (Math.sin((x * 0.8 + z * 0.6) * k + t) * 0.5 +
      Math.sin((x * -0.45 + z * 0.89) * k * 1.7 + t * 1.31) * 0.3 +
      Math.sin((x * 0.95 + z * -0.31) * k * 2.9 + t * 1.83) * 0.2) *
    w.height
  );
}

/**
 * The sea (and the lakes — it is one sheet of water).
 *   - a slow swell moves the surface, so water really runs up and down beaches
 *   - smaller ripples catch the light
 *   - shallows are clear and pale; foam laces the edge and rolls in in sets
 * Its `userData.uniforms` are updated from main.js every frame.
 */
/** @param riverMask optional texture (from river.js): where rivers run, the sea's surface is not drawn */
/**
 * How sheltered the water is at each spot (0 = open sea … 1 = a small lake), from how far the wind
 * can blow across open water toward it (its "fetch"): wind raises real waves only over a long run of
 * water, so ponds and lakes lie glassy while the open sea keeps rolling.
 */
function createShelterTexture() {
  const res = 160;
  const size = CONFIG.terrain.size;
  const level = CONFIG.water.level;
  const half = size / 2;
  drawnHeightAt(0, 0); // (builds the height grid the quick lookups below use)
  const dirs = 16, step = 12, reach = 360;
  const raw = new Float32Array(res * res);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const x = ((i + 0.5) / res - 0.5) * size;
      const z = ((j + 0.5) / res - 0.5) * size;
      let total = 0;
      for (let d = 0; d < dirs; d++) {
        const a = (d / dirs) * Math.PI * 2;
        const cx = Math.cos(a), cz = Math.sin(a);
        let fetch = reach;
        for (let r = step; r < reach; r += step) {
          const px = x + cx * r, pz = z + cz * r;
          if (px < -half || pz < -half || px > half || pz > half) break; // (out to the open ocean)
          if (approxHeightAt(px, pz) > level + 0.3) { fetch = r; break; }
        }
        total += fetch;
      }
      const mean = total / dirs;
      const t = Math.min(1, Math.max(0, (mean - 70) / (250 - 70)));
      raw[j * res + i] = 1 - t * t * (3 - 2 * t);
    }
  }
  // (softened once, so the calm fades in and out over a few dozen metres)
  const data = new Uint8Array(res * res);
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      let sum = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= res || jj >= res) continue;
        sum += raw[jj * res + ii]; n++;
      }
      data[j * res + i] = Math.round((sum / n) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, res, res, THREE.RedFormat);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export function createWater(heightTexture, riverMask = null, reflection = null) {
  const w = CONFIG.water;

  // One sheet centred on the camera: finely divided nearby, where the swell is
  // visible, and stretched out to the horizon beyond.
  const segments = 170;
  const geo = new THREE.PlaneGeometry(2, 2, segments, segments).rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const ring = Math.max(Math.abs(x), Math.abs(z)); // 0 at the centre … 1 at the rim
    const reach = (150 * ring + 9850 * ring ** 4) / (ring || 1);
    pos.setXYZ(i, x * reach, 0, z * reach);
  }

  const uniforms = {
    uTime: { value: 0 },
    uHeightMap: { value: heightTexture },
    uTerrainSize: { value: CONFIG.terrain.size },
    uHeightTexels: { value: CONFIG.terrain.segments + 1 },
    uSeabed: { value: -CONFIG.terrain.seabedDepth },
    uWaveHeight: { value: w.waves.height },
    uWaveLength: { value: w.waves.length },
    uWaveSpeed: { value: w.waves.speed },
    uRipple: { value: w.waves.ripple },
    uShallowColor: { value: new THREE.Color(w.shallowColor) },
    uShallowDepth: { value: w.shallowDepth },
    uFoam: { value: w.foam },
    uReflection: { value: w.reflection },
    uGlitter: { value: w.glitter },
    uRiverMask: { value: riverMask ?? new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat) },
    uShelter: { value: createShelterTexture() },
    uCalm: { value: w.calmLakes ?? 1 },
  };
  uniforms.uRiverMask.value.needsUpdate = true;
  // Mirror image of the world above (seaReflection.js); without it, the sea reflects only the sky's colour.
  Object.assign(uniforms, reflection?.uniforms ?? { uReflectMap: { value: null }, uReflectMatrix: { value: new THREE.Matrix4() }, uReflectOn: { value: 0 }, uReflectLevel: { value: 0 } });

  const material = new THREE.MeshStandardMaterial({ color: w.color, transparent: true, opacity: w.opacity, roughness: 0.16, metalness: 0.1 });
  const waveFunction = /* glsl */ `
    uniform float uTime;
    uniform float uWaveLength;
    uniform float uWaveSpeed;
    // The swell: three trains of waves crossing at different angles and sizes.
    float swell(vec2 p) {
      float k = 6.2831 / uWaveLength;
      float t = uTime * uWaveSpeed;
      return sin(dot(p, vec2(0.80, 0.60)) * k + t * 1.00) * 0.50
           + sin(dot(p, vec2(-0.45, 0.89)) * k * 1.7 + t * 1.31) * 0.30
           + sin(dot(p, vec2(0.95, -0.31)) * k * 2.9 + t * 1.83) * 0.20;
    }`;
  material.onBeforeCompile = (shader) => {
    applyAtmosphere(shader);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${waveFunction}\nuniform float uWaveHeight;\nuniform mat4 uReflectMatrix;\nuniform sampler2D uShelter;\nuniform float uCalm;\nuniform float uTerrainSize;\nvarying vec3 vWater;\nvarying vec4 vReflect;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 waterWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        // Only the nearby sea is fine enough to move; further out it stays level.
        float near = 1.0 - smoothstep(140.0, 420.0, distance(waterWorld.xz, cameraPosition.xz));
        float vCalm = texture2D(uShelter, waterWorld.xz / uTerrainSize + 0.5).r * uCalm;
        transformed.y += swell(waterWorld.xz) * uWaveHeight * near * (1.0 - 0.9 * vCalm);
        vWater = vec3(waterWorld.x, waterWorld.y + transformed.y, waterWorld.z);
        vReflect = uReflectMatrix * vec4(waterWorld.x, waterWorld.y + transformed.y, waterWorld.z, 1.0);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        ${waveFunction}
        uniform sampler2D uHeightMap;
        uniform float uTerrainSize;
        uniform float uHeightTexels;
        uniform float uSeabed;
        uniform float uRipple;
        uniform vec3 uShallowColor;
        uniform float uShallowDepth;
        uniform float uFoam;
        varying vec3 vWater;
        uniform vec3 uSkyColor;
        uniform float uReflection;
        uniform float uGlitter;
        uniform sampler2D uRiverMask;
        uniform sampler2D uShelter;
        uniform float uCalm;
        float waterCalm = 0.0;
        float waterKeep = 1.0;
        float foamShow = 0.0; // (the foam's own opacity, kept through the shore fade)
        uniform sampler2D uReflectMap;
        uniform float uReflectOn;
        uniform float uReflectLevel;
        varying vec4 vReflect;
        float waterFoam = 0.0;
        float waterDepth = 10.0;
        float seaShown = 1.0;
        ${NOISE_GLSL}
        // (two noise grids laid at different angles and averaged: one alone shows its square
        // cells in the ripples' light, like a quilt)
        float wNoise(vec2 p) {
          float a = aNoise(mat2(0.825, 0.565, -0.565, 0.825) * p);
          float b = aNoise(mat2(-0.317, 0.948, -0.948, -0.317) * p + 17.3);
          return (a + b - 1.0) * 1.35 + 0.5;
        }
        // The ground's height under the water, smoothly curved between its sample points (a plain
        // lookup blends them in straight lines, and the shallows' colour and the rolling foam then
        // follow the grid's squares).
        float smoothGround(vec2 uv) {
          vec2 t = uv * (uHeightTexels - 1.0);
          vec2 i = floor(t); vec2 f = t - i;
          vec2 f2 = f * f, f3 = f2 * f;
          vec2 w0 = (-f3 + 3.0 * f2 - 3.0 * f + 1.0) / 6.0;
          vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
          vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0;
          vec2 w3 = f3 / 6.0;
          vec2 g0 = w0 + w1, g1 = w2 + w3;
          vec2 p0 = (i - 1.0 + w1 / g0 + 0.5) / uHeightTexels;
          vec2 p1 = (i + 1.0 + w3 / g1 + 0.5) / uHeightTexels;
          return g0.y * (g0.x * texture2D(uHeightMap, p0).r + g1.x * texture2D(uHeightMap, vec2(p1.x, p0.y)).r)
               + g1.y * (g0.x * texture2D(uHeightMap, vec2(p0.x, p1.y)).r + g1.x * texture2D(uHeightMap, p1).r);
        }
        // Surface detail used for lighting: the swell plus two layers of drifting ripples.
        // Each layer of ripples fades out before it gets too fine for the pixels to show: past
        // that it only flickers as speckle, like static. Mid-sized wavelets carry on further out.
        float surface(vec2 p, vec3 fade) {
          return swell(p) * 0.35
               + wNoise(p * 0.55 + vec2(uTime * 0.35, uTime * 0.21)) * 0.4 * fade.x
               + wNoise(p * 1.7 - vec2(uTime * 0.5, uTime * 0.28)) * 0.2 * fade.y
               + wNoise(mat2(0.6, -0.8, 0.8, 0.6) * p * 0.11 + vec2(uTime * 0.06, -uTime * 0.04)) * 1.6 * fade.z;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // How deep is the water here?
        // (looked up at a slightly wandering spot: the ground's height is known only every few
        // metres, so the line where water meets it would otherwise run straight from point to
        // point; real swash edges curve and scallop at every scale)
        vec2 warp = vec2(wNoise(vWater.xz * 0.21 + vec2(1.7, 9.2)), wNoise(vWater.xz * 0.21 + vec2(8.3, 2.8))) - 0.5;
        warp = warp * 2.4 + (vec2(wNoise(vWater.xz * 0.9 + 4.4), wNoise(vWater.xz * 0.9 - 6.1)) - 0.5) * 0.8;
        vec2 groundUv = vWater.xz / uTerrainSize + 0.5;
        vec2 shoreUv = (vWater.xz + warp) / uTerrainSize + 0.5;
        float inside = step(0.0, groundUv.x) * step(groundUv.x, 1.0) * step(0.0, groundUv.y) * step(groundUv.y, 1.0);
        waterCalm = texture2D(uShelter, groundUv).r * inside * uCalm; // (lakes and sheltered water lie glassy)
        // (texel centres sit on the terrain's vertices)
        float ground = mix(uSeabed, smoothGround(shoreUv), inside);
        float depth = vWater.y - ground;
        // (and drawn a touch inside where the water's sheet meets the ground, so the wandering
        // line, not the triangles' straight one, is the edge you see)
        depth -= 0.04 + wNoise(vWater.xz * 2.3 - uTime * 0.05) * 0.03;
        // Over very flat shore a few centimetres decide wet or dry, and the ground's grid lays those
        // few centimetres out in straight lines and square corners. A gentle, uneven lowering of the
        // water's reach (never raising it: then the ground's own triangles would cut it off) lets
        // the waterline wander there in curves, wet patches and dry bars, as on a real beach.
        float strand = (wNoise(vWater.xz * 0.22 + 5.0) * 0.55 + wNoise(vWater.xz * 0.9 - 2.0) * 0.3 + wNoise(vWater.xz * 3.1 + 7.7) * 0.15) * 0.17;
        depth -= strand;
        waterDepth = depth;
        // The ground as it is actually drawn (flat triangles) can rise above the smooth shore used
        // above; where it does, it would cut the water off along a triangle's straight side. So the
        // water also thins away a little before it reaches the drawn ground, at a wavering margin.
        float drawnGround = mix(uSeabed, texture2D(uHeightMap, (groundUv * (uHeightTexels - 1.0) + 0.5) / uHeightTexels).r, inside);
        float margin = 0.08 + wNoise(vWater.xz * 0.7 + 3.1) * 0.14;
        waterKeep = smoothstep(0.01, margin, vWater.y - drawnGround - strand);
        // The thinnest film fades in gradually too, so no edge is ever a hard line.
        waterKeep *= smoothstep(0.0, 0.04 + wNoise(vWater.xz * 1.7 - 4.2) * 0.06, depth);

        // Deep water darkens and turns bluer the further down the bottom drops.
        float deep = smoothstep(3.0, 22.0, depth);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.58, 0.82), deep);
        // Shallows: clear enough to see the sand through (tinted, not milky).
        float shallow = 1.0 - smoothstep(0.0, uShallowDepth, depth);
        diffuseColor.rgb = mix(diffuseColor.rgb, uShallowColor, shallow * 0.72);
        diffuseColor.a = mix(0.12, diffuseColor.a, smoothstep(0.0, uShallowDepth * 0.7, depth)) * smoothstep(-0.015, 0.0, depth);

        // Foam: a broken lace right at the edge, and soft lines rolling in over the shallows.
        float lace = wNoise(vWater.xz * 1.6 + uTime * 0.25) * 0.6 + wNoise(vWater.xz * 4.3 - uTime * 0.4) * 0.4;
        // (a ragged band a hand's depth in from the thinning film, so the shore fade doesn't swallow it)
        float edge = smoothstep(0.0, 0.03, depth) * (1.0 - smoothstep(0.05, 0.11 + lace * 0.14, depth)) * smoothstep(0.15, 0.48, lace); // (broken, not a solid line)
        float sets = sin(depth * 6.5 + uTime * 1.3 + wNoise(vWater.xz * 0.12) * 6.0);
        float rollers = (1.0 - waterCalm) * smoothstep(0.82, 1.0, sets) * smoothstep(0.03, 0.18, depth) * (1.0 - smoothstep(0.5, 1.5, depth)) * smoothstep(0.35, 0.7, lace);
        // (not inside a river channel: the river's own water is there)
        seaShown = 1.0 - texture2D(uRiverMask, (groundUv * (uHeightTexels - 1.0) + 0.5) / uHeightTexels).r * inside;
        diffuseColor.a *= seaShown;
        // The wash: a soft, wide sheet of thinning foam where each wave runs up the sand and
        // draws back, breathing in and out (under the broken lace right at the edge).
        float lap = (sin(uTime * 1.3 + depth * 9.0 + lace * 6.0) * 0.5 + 0.5) * (1.0 - 0.6 * waterCalm);
        float wash = (1.0 - smoothstep(0.0, 0.22 + lap * 0.22, depth + (lace - 0.5) * 0.14)) * (0.55 + 0.45 * lace);
        float foam = clamp(max(edge * 0.95, wash * 0.6) + rollers * 0.55, 0.0, 1.0) * uFoam * smoothstep(-0.015, 0.0, depth) * seaShown;
        waterFoam = foam;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), foam);
        diffuseColor.a = max(diffuseColor.a, foam * 0.8);
        foamShow = foam * 0.8;`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        // Light the surface as if it were rippled, fading the detail out with distance.
        float waterDist = distance(vWater.xz, cameraPosition.xz);
        float rippleFade = uRipple * (1.0 - smoothstep(300.0, 1400.0, waterDist)) * (1.0 - 0.85 * waterCalm);
        vec3 layerFade = vec3(1.0 - smoothstep(70.0, 200.0, waterDist), 1.0 - smoothstep(18.0, 60.0, waterDist), 0.35 + 0.65 * smoothstep(20.0, 120.0, waterDist));
        float eps = mix(0.4, 3.0, smoothstep(30.0, 300.0, waterDist)); // (the slope measured over a wider step far away)
        float s0 = surface(vWater.xz, layerFade);
        float sx = surface(vWater.xz + vec2(eps, 0.0), layerFade);
        float sz = surface(vWater.xz + vec2(0.0, eps), layerFade);
        vec3 rippled = normalize(vec3(-(sx - s0) / eps * rippleFade, 1.0, -(sz - s0) / eps * rippleFade));
        // Far out: the long swell and drifting wind patches (calmer, glassier lanes between them),
        // which is what keeps open water from looking like a flat painted sheet.
        float farFade = smoothstep(40.0, 260.0, distance(vWater.xz, cameraPosition.xz));
        float k2 = 6.2831 / (uWaveLength * 3.0);
        vec2 longSwell = vec2(cos(dot(vWater.xz, vec2(0.8, 0.6)) * k2 + uTime * 0.5), cos(dot(vWater.xz, vec2(-0.3, 0.95)) * k2 * 1.6 + uTime * 0.6) * 0.6);
        float windPatch = wNoise(vWater.xz * 0.006 + vec2(uTime * 0.004, uTime * 0.002));
        rippled = normalize(rippled + vec3(longSwell.x * 0.8, 0.0, longSwell.y) * 0.05 * farFade * (0.4 + windPatch));
        normal = normalize((viewMatrix * vec4(rippled, 0.0)).xyz);`,
      )
      // Seen at a glancing angle, water mirrors the sky; looking straight down, you see into it.
      .replace(
        '#include <opaque_fragment>',
        `// Fresnel (Schlick): water mirrors little looking straight down, nearly everything at a glancing angle.
        float cosV = max(dot(normal, normalize(vViewPosition)), 0.0);
        // (still water mirrors more: no ripples tilting the light away; a calm lake shows the far bank)
        float glance = (mix(0.04, 0.14, waterCalm) + 0.96 * pow(1.0 - cosV, 5.0)) * uReflection * mix(1.0, 1.7, waterCalm) * (1.0 - waterFoam);
        // What it mirrors: the world above (the mirrored view, shifted by the ripples), or the sky's colour.
        vec3 mirrored = uSkyColor;
        if (uReflectOn > 0.5 && abs(uReflectLevel - vWater.y) < 1.5) { // (not while it mirrors a river's surface)
          vec3 nW = (vec4(normal, 0.0) * viewMatrix).xyz; // (view → world)
          vec4 ruv = vReflect;
          ruv.xy += nW.xz * 0.28 * (1.0 - 0.75 * waterCalm) * ruv.w * (1.0 - smoothstep(30.0, 600.0, length(vViewPosition)) * 0.6); // (gently rippled, so the land stays recognisable)
          mirrored = texture2DProj(uReflectMap, ruv).rgb;
        }
        // Light scattered inside the water: a blue-green glow in thin wave crests, toward the sun.
        vec3 toSun = normalize((viewMatrix * vec4(uFogSunDir, 0.0)).xyz);
        float scatter = pow(max(dot(-normalize(vViewPosition), -toSun) * 0.5 + 0.5, 0.0), 3.0) * smoothstep(1.0, 6.0, waterDepth);
        outgoingLight += vec3(0.05, 0.22, 0.2) * uFogSunColor * scatter * 0.9 * seaShown;
        outgoingLight = mix(outgoingLight, mirrored, clamp(glance * 1.25, 0.0, 1.0));
        diffuseColor.a = max(diffuseColor.a, glance * seaShown);
        // Glitter: here and there a ripple throws the sun straight back at you.
        vec3 sunView = (viewMatrix * vec4(uFogSunDir, 0.0)).xyz;
        float mirror = pow(max(dot(reflect(-normalize(vViewPosition), normal), sunView), 0.0), 18.0) * seaShown;
        float glintScale = 1.0 / (1.0 + distance(vWater.xz, cameraPosition.xz) / 30.0); // (bigger glints far off: no speckle)
        float spark = smoothstep(0.86, 0.97, wNoise(vWater.xz * 7.0 * glintScale + vec2(uTime * 1.7, -uTime * 1.1)) * 0.6 + wNoise(vWater.xz * 19.0 * glintScale - uTime * 2.3) * 0.4);
        outgoingLight += uFogSunColor * mirror * spark * 60.0 * uGlitter * (1.0 - 0.7 * waterCalm) * (1.0 - waterFoam) * atmoCloudLight();
        diffuseColor.a = max(diffuseColor.a * waterKeep, foamShow * smoothstep(0.05, 0.45, waterKeep));
        #include <opaque_fragment>`,
      );
  };

  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = w.level;
  mesh.name = 'water';
  mesh.frustumCulled = false;
  mesh.userData.baseColor = new THREE.Color(w.color);
  mesh.userData.uniforms = uniforms;

  // A seabed stretching to the horizon, so the sea is the same colour beyond the
  // island's own terrain as above it (otherwise the terrain's edge shows through).
  const seabed = new THREE.Mesh(
    new THREE.PlaneGeometry(20000, 20000).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: CONFIG.terrain.colors.seabed, roughness: 1 }),
  );
  seabed.position.y = -CONFIG.terrain.seabedDepth - 0.05;
  mesh.add(seabed);
  return mesh;
}

/** Nearest walkable, dry point to (x, z), searched in an outward spiral. */
export function findDryLand(x, z) {
  for (let r = 0; r < 400; r += 3) {
    for (let a = 0; a < Math.PI * 2; a += 0.4) {
      const px = x + Math.cos(a) * r;
      const pz = z + Math.sin(a) * r;
      if (heightAt(px, pz) > CONFIG.water.level + 1) return [px, pz];
    }
  }
  return [x, z];
}

/**
 * Where the player starts: the nearest spot to CONFIG.player.spawn that is
 * level, comfortably above the water and not right on a shore.
 */
let spawn = null;
export function spawnPoint() {
  if (spawn) return spawn;
  const [sx, sz] = CONFIG.player.spawn;
  const water = CONFIG.water.level;
  for (let r = 0; r < 320; r += 4) {
    for (let a = 0; a < Math.PI * 2; a += r ? Math.min(0.5, 6 / r) : 7) {
      const x = sx + Math.cos(a) * r;
      const z = sz + Math.sin(a) * r;
      if (heightAt(x, z) < water + 2.5 || slopeAt(x, z) > 0.12) continue;
      let open = true;
      for (let b = 0; b < Math.PI * 2 && open; b += Math.PI / 4) {
        const h = heightAt(x + Math.cos(b) * 16, z + Math.sin(b) * 16);
        if (h < water + 1.2 || Math.abs(h - heightAt(x, z)) > 4) open = false;
      }
      if (open) return (spawn = [x, z]);
    }
  }
  return (spawn = findDryLand(sx, sz));
}

/** 0..1 — how close open water is (1 = at the water's edge). Used for sound. */
export function waterNearness(x, z) {
  for (const radius of [0, 5, 11, 18, 26]) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
      if (heightAt(x + Math.cos(a) * radius, z + Math.sin(a) * radius) < CONFIG.water.level) return 1 - radius / 30;
      if (radius === 0) break;
    }
  }
  return 0;
}
