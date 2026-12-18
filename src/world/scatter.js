// Scatters instanced props over the terrain (CONFIG.scatter). Works the same for placeholders and
// loaded models: every mesh inside an asset becomes one InstancedMesh.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';
import { applyAtmosphere } from '../atmosphere.js';
import { heightAt, drawnHeightAt, approxHeightAt, approxSlopeAt } from './terrain.js';
import { distanceToRiver, tunnelAt } from './river.js';
import { makeImpostor } from './impostors.js';
import { noise2, seededRandom, smoothstep } from './noise.js';
import { approxBiomeWeight, biomeIndex } from './biomes.js';
import { randomIslandPoint } from './islands.js';

function addSway(material, amount, height, thin, fadeAt = 0) {
  const m = material.clone();
  // Keep whatever the material already does to its shader (e.g. recoloured leaves), then add the sway.
  const own = Object.hasOwn(material, 'onBeforeCompile') ? material.onBeforeCompile : null;
  const ownKey = own ? material.customProgramCacheKey() : '';
  m.customProgramCacheKey = () => `sway|${thin ? 1 : 0}|${fadeAt ? 1 : 0}|${ownKey}`;
  m.onBeforeCompile = (shader) => {
    own?.(shader);
    applyAtmosphere(shader);
    shader.uniforms.uSway = { value: amount };
    shader.uniforms.uWindSpeed = { value: CONFIG.wind.speed };
    shader.uniforms.uWindDir = { value: new THREE.Vector2(...CONFIG.wind.direction).normalize() };
    shader.uniforms.uGustLength = { value: CONFIG.wind.gustLength };
    shader.uniforms.uPlantHeight = { value: Math.max(height, 0.05) };
    shader.uniforms.uThin = { value: thin ? 1 : 0 };
    shader.uniforms.uFieldVariation = { value: CONFIG.wind.fieldVariation };
    shader.uniforms.uFadeAt = { value: fadeAt };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uSway;\nuniform float uWindSpeed;\nuniform vec2 uWindDir;\nuniform float uGustLength;\nuniform float uPlantHeight;\nuniform float uFadeAt;\nvarying float vPlantHeight;\nvarying vec2 vField;\nfloat fieldHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }\nfloat fieldNoise(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(fieldHash(i), fieldHash(i + vec2(1.0, 0.0)), f.x), mix(fieldHash(i + vec2(0.0, 1.0)), fieldHash(i + vec2(1.0, 1.0)), f.x), f.y); }')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPlantHeight = clamp(position.y / uPlantHeight, 0.0, 1.0);
        #ifdef USE_INSTANCING
          vec2 plantAt = instanceMatrix[3].xz;
          // Broad patches across a field: some sun-dried, some lush (x), some lighter or darker (y).
          vField = vec2(fieldNoise(plantAt * 0.021), fieldNoise(plantAt * 0.053 + 19.0));
          // The wind's direction, seen from this (randomly turned) plant's own point of view.
          vec3 windLocal = transpose(mat3(instanceMatrix)) * vec3(uWindDir.x, 0.0, uWindDir.y);
          windLocal /= max(dot(windLocal, windLocal), 1e-5);
          float plantScale = length(instanceMatrix[0].xyz);
          // (a layer drawn only near you sinks into the ground toward its edge, so it has no hard rim)
          if (uFadeAt > 0.0) transformed.y *= smoothstep(uFadeAt, uFadeAt * 0.6, distance((modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xz, cameraPosition.xz));
        #else
          vec2 plantAt = vec2(0.0);
          vField = vec2(0.5);
          vec3 windLocal = vec3(uWindDir.x, 0.0, uWindDir.y);
          float plantScale = 1.0;
        #endif
        // Gusts roll across the land as broad waves, with a quicker flutter on top.
        float along = dot(plantAt, uWindDir);
        float across = dot(plantAt, vec2(-uWindDir.y, uWindDir.x));
        float t = uTime * uWindSpeed;
        float gust = sin(along * 6.2831 / uGustLength - t * 0.9 + sin(across * 0.05) * 2.0) * 0.5 + 0.5;
        gust = gust * gust;
        float flutter = sin(t * 3.3 + along * 1.1 + across * 0.7) * 0.22;
        float lean = (0.25 + gust * 0.9 + flutter) * uSway;
        float reach = max(transformed.y, 0.0);
        transformed += windLocal * lean * reach * plantScale;
        transformed.y -= lean * lean * reach * 0.35;   // a bent stem is a little shorter`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;\nuniform vec3 uSunColor;\nuniform float uThin;\nuniform float uFieldVariation;\nvarying float vPlantHeight;\nvarying vec2 vField;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Darker where the plant meets the ground, brighter at the tips.
        diffuseColor.rgb *= mix(0.72, 1.08, smoothstep(0.0, 0.85, vPlantHeight));
        vec3 fieldTint = mix(vec3(1.07, 1.02, 0.8), vec3(0.86, 1.0, 0.95), smoothstep(0.25, 0.75, vField.x));
        diffuseColor.rgb *= mix(vec3(1.0), fieldTint * (0.9 + 0.2 * vField.y), uFieldVariation);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Thin leaves glow when the sun is behind them.
        vec3 sunView = (viewMatrix * vec4(uSunDir, 0.0)).xyz;
        float backlit = pow(max(dot(normalize(-vViewPosition), sunView), 0.0), 3.0);
        totalEmissiveRadiance += diffuseColor.rgb * uSunColor * backlit * vPlantHeight * uThin * 3.2;`,
      );
  };
  return m;
}

/** Picks instance transforms for one scatter layer. */
// Things that lie on the ground (rocks, driftwood, shells) settle into the slope; plants grow upright.
const SETTLES = /^(rock|driftwood|pebble|starfish|coral)/;
const UP = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();

/** Tents by 8 m cell, so checking a spot is quick. */
let tentCells = null;
function underTent(trails, x, z) {
  if (!tentCells) {
    tentCells = new Map();
    for (const t of trails.props?.tent ?? []) {
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const key = `${Math.floor(t.x / 8) + i},${Math.floor(t.z / 8) + j}`;
        if (!tentCells.has(key)) tentCells.set(key, []);
        tentCells.get(key).push(t);
      }
    }
  }
  const near = tentCells.get(`${Math.floor(x / 8)},${Math.floor(z / 8)}`);
  // (the tent's floor, 2 × 2.2 m, and a little round it: within 1.75 m of its middle)
  return !!near && near.some((t) => Math.hypot(x - t.x, z - t.z) < 1.75);
}

/**
 * How wide a shape is where it meets the ground: the furthest of its points in the lowest tenth of
 * its height (at most 35 cm up) (a tree's trunk, a rock's underside, a hoodoo's foot), not its crown or overhang.
 */
function baseOf(object) {
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) return null;
  const cut = box.min.y + Math.min(Math.max(0.05, (box.max.y - box.min.y) * 0.1), 0.35); // (below a pine's lowest boughs)
  const v = new THREE.Vector3();
  let radius = 0;
  object.updateMatrixWorld(true);
  object.traverse((child) => {
    if (!child.isMesh) return;
    const pos = child.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
      if (v.y <= cut) radius = Math.max(radius, Math.hypot(v.x, v.z));
    }
  });
  return { bottom: box.min.y, height: box.max.y - box.min.y, radius: radius || Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5 };
}

const bases = new WeakMap();
const _seat = new THREE.Object3D();
/**
 * The height to stand a hand-placed object at (x, z) so no part of its foot is above the ground:
 * the same seating as the scattered things get. `bed`: how far it then sinks in.
 */
export function seatY(object, x, z, rotationY = 0, scale = 1, bed = 0.03, maxTilt = 0, into = null, edgeSlack = Infinity) {
  if (!bases.has(object)) bases.set(object, baseOf(object));
  const base = bases.get(object);
  const y = drawnHeightAt(x, z);
  if (!base) return y;
  _seat.position.set(x, y, z);
  _seat.rotation.set(0, rotationY, 0);
  if (maxTilt > 0) {
    // Lean with the ground under it, up to `maxTilt` (a log lies along a slope; a tent leans a little).
    const r = Math.max(0.3, base.radius * scale * 0.7);
    const hx = drawnHeightAt(x + r, z) - drawnHeightAt(x - r, z);
    const hz = drawnHeightAt(x, z + r) - drawnHeightAt(x, z - r);
    _n.set(-hx / (2 * r), 1, -hz / (2 * r)).normalize();
    const angle = Math.min(Math.acos(Math.min(1, _n.y)), maxTilt);
    if (angle > 1e-4) {
      _p.set(_n.z, 0, -_n.x).normalize(); // (the axis it leans about)
      _seat.quaternion.premultiply(_q.setFromAxisAngle(_p, angle));
    }
  }
  _seat.scale.setScalar(scale);
  _seat.updateMatrix();
  // Lower it until its middle (a ring halfway out) and its outer edge touch down. With `edgeSlack`,
  // only that much further for the edge's sake: a tent's pegs and guy lines, or a log's far end on a
  // hump, shouldn't drag the whole thing under the ground.
  let inner = 0, outer = 0;
  for (let k = 0; k < 24; k++) {
    const a = (k / 12) * Math.PI * 2, rr = base.radius * (k < 12 ? 0.85 : 0.45);
    _p.set(Math.cos(a) * rr, base.bottom, Math.sin(a) * rr).applyMatrix4(_seat.matrix);
    const gap = _p.y - drawnHeightAt(_p.x, _p.z);
    if (k < 12) outer = Math.max(outer, gap);
    else inner = Math.max(inner, gap);
  }
  const lowered = y - Math.max(inner, Math.min(outer, inner + edgeSlack)) - bed;
  if (into) {
    into.position.set(x, lowered, z);
    into.quaternion.copy(_seat.quaternion);
  }
  return lowered;
}

/** `base`: the shape's height and foot (see baseOf), so each item is seated on the ground around its whole base. */
function placeLayer(layer, index, trails, base = null) {
  const rand = seededRandom(CONFIG.seed * 31 + index * 977 + 5);
  const [minH, maxH] = layer.height ?? [-Infinity, Infinity];
  const [minS, maxS] = layer.scale ?? [1, 1];
  const items = []; // { matrix, tint, x, z }
  const dummy = new THREE.Object3D();
  const biome = layer.biome ? biomeIndex(layer.biome) : -1;
  if (layer.biome && biome < 0) console.warn(`[scatter] Unknown biome "${layer.biome}"`);

  for (let tries = 0; items.length < layer.count && tries < layer.count * 120; tries++) {
    const [x, z] = randomIslandPoint(rand);

    // Stay inside the layer's biome, thinning out toward its borders.
    if (biome >= 0 && rand() > smoothstep(0.3, 0.65, approxBiomeWeight(x, z, biome))) continue;
    // Cheapest tests first: most candidates fail on height or slope, and those
    // are read from a prebuilt grid rather than worked out from scratch.
    const rough = approxHeightAt(x, z);
    if (rough < minH - 0.15 || rough > maxH + 0.15) continue;
    if (approxSlopeAt(x, z) > (layer.maxSlope ?? 1)) continue;

    if (layer.cluster) {
      const n = noise2(x * layer.cluster.scale + index * 50, z * layer.cluster.scale);
      if (layer.cluster.invert ? n > layer.cluster.threshold : n < layer.cluster.threshold) continue;
    }

    // Keep trails, camps and landmarks clear: nothing on the path itself, and
    // nothing tall close beside it.
    if (trails && (layer.castShadow ? trails.clearanceAt(x, z) : trails.pathAt(x, z)) > 0.25) continue;
    if (trails && underTent(trails, x, z)) continue; // (no grass growing up through a groundsheet)

    if (distanceToRiver(x, z) < (layer.castShadow ? 1.5 : 0.2) || tunnelAt(x, z)) continue; // nothing growing in the river (or inside a tunnel's rock)

    const y = drawnHeightAt(x, z); // the ground as drawn, for the few that survive
    if (y < minH || y > maxH) continue;

    // (all three drawn first, so dropping an item below leaves every later one where it was)
    const yaw = rand() * Math.PI * 2;
    const scale = minS + rand() * (maxS - minS);
    const tint = 1 - rand() * (layer.colorJitter ?? 0);

    // Seat it on the ground around its whole base, not just at its centre: on a slope a centred
    // item floats on the downhill side and sinks on the uphill one.
    let sink = layer.sink ?? 0;
    dummy.rotation.set(0, yaw, 0);
    if (base) {
      const height = base.height * scale;
      const settles = SETTLES.test(layer.asset);
      const r = Math.max(0.12, Math.min(base.radius * scale * 0.85, 4));
      // The ground around it: two rings, fine enough to catch a narrow gully or a cliff edge.
      let lo = y, hi = y;
      for (let k = 0; k < 18; k++) {
        const a = (k / 12) * Math.PI * 2 + (k >= 12 ? 0.26 : 0), rr = k >= 12 ? r * 0.5 : r;
        const h = drawnHeightAt(x + Math.cos(a) * rr, z + Math.sin(a) * rr);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      // Not on a cliff edge or a near-vertical bank: there's no way to sit there naturally.
      if (hi - lo > (settles ? 2.2 : 1.0) * r + 0.25) continue;
      const hx = drawnHeightAt(x + r, z) - drawnHeightAt(x - r, z);
      const hz = drawnHeightAt(x, z + r) - drawnHeightAt(x, z - r);
      const spreads = !settles && base.radius > base.height * 1.5;
      if (settles || spreads) {
        // Rocks and driftwood lie along the slope, and so does the rosette of a low spreading plant (a fern).
        _n.set(-hx / (2 * r), 1, -hz / (2 * r)).normalize();
        dummy.quaternion.setFromUnitVectors(UP, _n).multiply(_q.setFromAxisAngle(UP, yaw));
      }
      // Lower it until no part of its foot is above the ground, then bed it in a little.
      dummy.position.set(x, y, z);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      let gap = 0;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        _p.set(Math.cos(a) * base.radius * 0.85, base.bottom, Math.sin(a) * base.radius * 0.85).applyMatrix4(dummy.matrix);
        gap = Math.max(gap, _p.y - drawnHeightAt(_p.x, _p.z));
      }
      // Bed it in only a little, in proportion to its size (a layer's fixed `sink` would bury a small rock
      // whole). Where it would have to go deeper than a quarter of its height to touch down all round,
      // the ground is too uneven for it: skip the spot rather than show it half swallowed.
      const bed = settles ? Math.min(sink, 0.1 * height) : spreads ? 0.02 : sink + 0.02;
      if (gap + bed > Math.max(0.05, (settles ? 0.3 : 0.25) * height)) continue;
      sink = gap + bed;
    }
    dummy.position.set(x, y - sink, z);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    items.push({ matrix: dummy.matrix.clone(), tint, x, z });
  }
  return items;
}

/**
 * Flattens a template into as few { geometry, material } parts as possible:
 * meshes that share a material are welded into one geometry, so a tree made
 * of five shapes costs two draw calls instead of five.
 */
export function flattenTemplate(template, layer = {}) {
  template.updateMatrixWorld(true);
  const byMaterial = new Map();
  template.traverse((child) => {
    if (!child.isMesh) return;
    // Keep shared corners shared (an index): the same triangles, but each corner is processed once
    // instead of once per triangle that uses it. Pieces without one get a plain index, so all merge.
    const geometry = child.geometry.clone().applyMatrix4(child.matrixWorld);
    if (!geometry.index) geometry.setIndex([...Array(geometry.attributes.position.count).keys()]);
    if (!byMaterial.has(child.material)) byMaterial.set(child.material, []);
    byMaterial.get(child.material).push(geometry);
  });

  const parts = [];
  for (const [source, geometries] of byMaterial) {
    const merged = geometries.length > 1 ? mergeGeometries(geometries) : geometries[0];
    let material = source;
    if (layer.sway) {
      (merged ?? geometries[0]).computeBoundingBox();
      // Small plants that don't cast shadows (grass, flowers) are treated as thin and let light through.
      material = addSway(source, layer.sway, (merged ?? geometries[0]).boundingBox.max.y, !layer.castShadow, layer.fade ? (layer.drawDistance ?? 0) * CONFIG.render.drawDistanceScale : 0);
    }
    // Geometries with mismatched attributes can't be welded; keep them separate.
    for (const geometry of merged ? [merged] : geometries) parts.push({ geometry, material });
  }
  return parts;
}

/**
 * Each tree (or rock, or grass clump) is drawn at exactly one level of detail, chosen by its own
 * distance from you. Chunks of land only decide roughly what might be needed (a chunk is drawn
 * while any of it is within a level's distances); the graphics chip then skips every tree in it
 * whose own distance belongs to another level. Before, the whole chunk switched at once: trees
 * up to ~35 m away were drawn at full detail (where 14 m was asked for), and trees in the 110 m
 * chunk you stand in, beyond the near ones, weren't drawn at all.
 */
const lodClip = { value: 1 }; // (for tree pictures: 0 while the mirror views draw, which show only those, see treesForMirror)
const alwaysClip = { value: 1 };
function withinRange(material, near, far, clip) {
  const m = material.clone();
  const own = material.onBeforeCompile; // (its own, or the shared one that adds the atmosphere)
  const ownKey = material.customProgramCacheKey();
  m.customProgramCacheKey = () => `lod|${ownKey}`;
  const scale = () => CONFIG.render.drawDistanceScale;
  m.userData.lodRange = [near, far]; // (for the performance readout's count of what is really drawn)
  m.onBeforeCompile = (shader, renderer) => {
    own.call(m, shader, renderer);
    shader.uniforms.uLodNear = { get value() { return near * scale(); } };
    shader.uniforms.uLodFar = { get value() { return far * scale(); } };
    shader.uniforms.uLodClip = clip;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uLodNear;\nuniform float uLodFar;\nuniform float uLodClip;')
      .replace(
        '#include <project_vertex>',
        `#ifdef USE_INSTANCING
          {
            float lodD = distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz);
            if (uLodClip > 0.5 && (lodD < uLodNear || lodD >= uLodFar)) transformed = vec3(0.0); // (another level draws this one)
          }
        #endif
        #include <project_vertex>`,
      );
  };
  return m;
}
const ranged = (parts, near, far, clip = alwaysClip) => parts.map((p) => ({ geometry: p.geometry, material: withinRange(p.material, near, far, clip) }));

/** One InstancedMesh per part, holding the given items. */
// Leaf pre-pass materials: one per leaf material, shared by every chunk.
const prepassOf = new Map();
const mainOf = new Map();
/**
 * For a cut-out leaf material: a depth-only twin (drawn first: notes the nearest leaf at each pixel)
 * and a main version that shades only where its leaf is that nearest one (depth equal), with no
 * cut-out test of its own: so each pixel is lit and shaded once instead of once per layer of leaves.
 */
function leafPasses(material) {
  if (!prepassOf.has(material)) {
    const depth = material.clone();
    depth.onBeforeCompile = material.onBeforeCompile;
    depth.customProgramCacheKey = material.customProgramCacheKey;
    depth.colorWrite = false;
    prepassOf.set(material, depth);
    const main = material.clone();
    main.onBeforeCompile = material.onBeforeCompile;
    main.customProgramCacheKey = material.customProgramCacheKey;
    main.depthFunc = THREE.EqualDepth;
    main.depthWrite = false;
    main.alphaTest = 0; // (pixels the leaf doesn't cover never matched the depth: no cut-out test needed)
    mainOf.set(material, main);
  }
  return [prepassOf.get(material), mainOf.get(material)];
}

function buildInstances(parts, layer, items, prepass = false) {
  const group = new THREE.Group();
  const tint = new THREE.Color();

  for (const part of parts) {
    // Cut-out leaves (and the pictures of far trees) get smooth edges: with antialiasing on, each
    // edge pixel is partly covered instead of all-or-nothing, so leaves don't look jagged or pixelated.
    if (part.material.alphaTest > 0 && CONFIG.render.antialias > 0) part.material.alphaToCoverage = true;
    part.material.defines = { ...part.material.defines, ATMO_PER_VERTEX: '' }; // (small triangles: cloud shadows and mist per corner, see atmosphere.js)
    const cutout = prepass && part.material.alphaTest > 0;
    const [depthMaterial, mainMaterial] = cutout ? leafPasses(part.material) : [null, part.material];
    const inst = new THREE.InstancedMesh(part.geometry, mainMaterial, items.length);
    if (cutout) inst.renderOrder = 1; // (after the pre-pass)
    items.forEach((item, i) => {
      inst.setMatrixAt(i, item.matrix);
      if (layer.colorJitter) inst.setColorAt(i, tint.setScalar(item.tint));
    });
    inst.castShadow = !!layer.castShadow;
    inst.receiveShadow = true;
    // Small plants (grass, flowers, ferns) go on their own layer: too small to show in the sea's reflection,
    // which skips them (see seaReflection.js).
    if (!layer.castShadow && (layer.drawDistance ?? Infinity) <= 200) inst.layers.set(SMALL_PLANTS_LAYER);
    group.add(inst);
    if (cutout) {
      // The pre-pass: the same leaves, same placements, depth only.
      const pre = new THREE.InstancedMesh(part.geometry, depthMaterial, items.length);
      pre.instanceMatrix = inst.instanceMatrix;
      // The pre-pass leaves cast the shadows (their material keeps the cut-out test, so shadows keep the
      // leaves' shapes); the shading pass doesn't.
      pre.castShadow = inst.castShadow;
      inst.castShadow = false;
      pre.receiveShadow = false;
      pre.renderOrder = 0;
      pre.layers.mask = inst.layers.mask;
      group.add(pre);
    }
  }
  return group;
}

/** Render layer of small plants (the main camera sees it, the sea's mirror view doesn't). */
export const SMALL_PLANTS_LAYER = 1;
/** Render layer seen only by the sun's shadow camera: lighter stand-ins that cast nearby trees' shadows. */
export const SHADOW_PROXY_LAYER = 2;

// Props are grouped into square chunks of land. A chunk is skipped entirely
// when it is off-screen or further away than its layer's drawDistance, which
// is what keeps the frame rate up with tens of thousands of grass tufts.
const chunks = [];

/**
 * Where the trees stand: { x, z, r } with r the radius of the canopy. Filled
 * in by createScatter; the terrain darkens the ground beneath them.
 */
export const canopies = [];

/** @param renderer used once, to photograph far-away trees (impostors.js) */
/** For checking how things sit on the ground: each layer's shape bounds and placements. */
export const scatterAudit = [];

export function createScatter(templates, trails, renderer = null) {
  const group = new THREE.Group();
  const size = CONFIG.render.chunkSize;
  const R = CONFIG.render;
  const impostorCache = new Map();

  CONFIG.scatter.forEach((layer, index) => {
    const template = templates[layer.asset];
    if (!template) return console.warn(`[scatter] Unknown asset "${layer.asset}"`);
    // Realistic plants (realTrees.js, realGrass.js) come in variants, each in up to three levels of
    // detail: the full plant close up, a lighter one further off, and a picture of it (an impostor)
    // in the distance. Each level is drawn only between its own distances.
    const variants = template.userData.variants;
    const lodScale = template.userData.lodScale ?? 1; // (bushes switch sooner than trees)
    const looks = variants
      ? variants.map((v) => {
          if (v.lodDistance && layer.lowDetail) return [{ parts: flattenTemplate(v.low, layer) }]; // (a light layer: always the simpler clumps)
          if (v.lodDistance) return [{ parts: flattenTemplate(v.high, layer), to: v.lodDistance }, { parts: flattenTemplate(v.low, layer), from: v.lodDistance }]; // grass: two levels
          const levels = [
            { parts: flattenTemplate(v.high, layer), to: R.treeDetailDistance * lodScale },
            { parts: flattenTemplate(v.low, layer), from: R.treeDetailDistance * lodScale, to: renderer && R.impostorDistance ? R.impostorDistance * lodScale : undefined },
          ];
          if (renderer && R.impostorDistance) {
            if (!impostorCache.has(v)) impostorCache.set(v, makeImpostor(renderer, v.low));
            levels.push({ parts: flattenTemplate(impostorCache.get(v), { castShadow: false }), from: R.impostorDistance * lodScale, impostor: true });
          }
          return levels;
        })
      : template.userData.far
        ? // (rocks and driftwood: their full shape near you, a lighter copy further off; see assets.js)
          [[{ parts: flattenTemplate(template, layer), to: R.propDetailDistance }, { parts: flattenTemplate(template.userData.far, layer), from: R.propDetailDistance }]]
        : [[{ parts: flattenTemplate(template, layer) }]];

    // Tall shadow-casting props (trees) leave shade on the ground beneath them.
    const box = new THREE.Box3().setFromObject(template);
    const canopy = layer.castShadow && box.max.y > 2.5 ? Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5 : 0;

    const base = baseOf(variants ? variants[0].high : template);
    const items = placeLayer(layer, index, trails, base);
    scatterAudit.push({ asset: layer.asset, box: new THREE.Box3().setFromObject(variants ? variants[0].high : template), base, items });
    for (const item of items) {
      if (canopy) canopies.push({ x: item.x, z: item.z, r: canopy * Math.hypot(item.matrix.elements[0], item.matrix.elements[1], item.matrix.elements[2]) });
    }
    const drawDistance = layer.drawDistance ?? R.farDrawDistance;
    // (each item takes one of the variants, by where it stands)
    const variantOf = (item) => Math.abs(Math.floor(item.x * 7.13 + item.z * 3.71)) % looks.length;

    // Each level is cut into its own chunks: small ones for the full-detail plants (so only those
    // actually close are drawn in full), large ones for the rest (fewer draw calls).
    const levelCount = Math.max(...looks.map((l) => l.length));
    for (let l = 0; l < levelCount; l++) {
      // (trees' lighter version too: it is only drawn up to where they turn into pictures, so small
      // chunks keep the trees sent to the graphics chip to the ones that may be drawn)
      const beforePictures = looks.some((lv) => lv[l + 1]?.impostor);
      const cell = (l === 0 && levelCount > 1) || beforePictures ? R.detailChunkSize : size;
      const cells = new Map();
      for (const item of items) {
        const key = Math.floor(item.x / cell) + ',' + Math.floor(item.z / cell) + ',' + variantOf(item);
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(item);
      }
      for (const [key, group_] of cells) {
        const [cx, cz, v] = key.split(',').map(Number);
        const level = looks[v][l];
        if (!level || (level.from ?? 0) >= drawDistance) continue; // (never seen this far)
        // Full-detail trees cast no shadow themselves: their lighter version stands in for them in the
        // shadow pass only (soft shadows don't show the difference; it halves the cost of nearby trees).
        const proxied = l === 0 && looks[v].length === 3 && layer.castShadow && R.lightShadows;
        const multi = looks[v].length > 1;
        if (multi) level.drawParts ??= ranged(level.parts, level.from ?? 0, level.to ?? 1e9, level.impostor ? lodClip : alwaysClip);
        const chunk = buildInstances(multi ? level.drawParts : level.parts, level.impostor ? { castShadow: false, colorJitter: layer.colorJitter } : proxied ? { ...layer, castShadow: false } : layer, group_, R.leafPrepass && l === 0 && looks[v].length === 3);
        chunk.name = `scatter:${layer.asset}${l === 0 ? '' : level.impostor ? ':impostor' : ':far'}`;
        chunk.userData = { x: (cx + 0.5) * cell, z: (cz + 0.5) * cell, reach: cell * 0.71, count: group_.length, drawDistance: Math.min(level.to ?? Infinity, drawDistance), nearDistance: level.from, perTree: multi, impostor: !!level.impostor, tree: looks[v].length === 3 };
        noteCasters(chunk);
        chunks.push(chunk);
        group.add(chunk);
        if (proxied) {
          const proxy = buildInstances(looks[v][1].parts, layer, group_);
          proxy.traverse((m) => m.layers.set(SHADOW_PROXY_LAYER));
          proxy.name = `scatter:${layer.asset}:shadow`;
          proxy.userData = { ...chunk.userData, shadowProxy: true };
          noteCasters(proxy);
          chunks.push(proxy);
          group.add(proxy);
        }
      }
    }
  });
  return group;
}

/** Notes, for updateShadowCasters, which of a chunk's meshes cast shadows, how high it reaches and how wide its props are. */
function noteCasters(chunk) {
  const d = chunk.userData;
  const casts = chunk.children.filter((m) => m.castShadow);
  if (!casts.length) return;
  let top = -Infinity;
  let spread = 0;
  for (const mesh of casts) {
    mesh.computeBoundingBox();
    top = Math.max(top, mesh.boundingBox.max.y);
    mesh.geometry.computeBoundingBox();
    const g = mesh.geometry.boundingBox;
    // (widest prop, at the largest scale in the chunk)
    let scale = 0;
    for (let i = 0; i < mesh.count; i++) scale = Math.max(scale, Math.hypot(mesh.instanceMatrix.array[i * 16], mesh.instanceMatrix.array[i * 16 + 1], mesh.instanceMatrix.array[i * 16 + 2]));
    spread = Math.max(spread, Math.max(-g.min.x, g.max.x, -g.min.z, g.max.z) * scale);
  }
  Object.assign(d, { casts, top, spread, reach: d.reach ?? CONFIG.render.chunkSize * 0.71, castingNow: true, castsShadow: true });
}

/** Hides chunks beyond their draw distance. Call once per frame. */
const lastCamera = new THREE.Vector3();
export function updateScatter(cameraPosition) {
  lastCamera.copy(cameraPosition);
  const scale = CONFIG.render.drawDistanceScale;
  let changed = false;
  for (const chunk of chunks) {
    const d = chunk.userData;
    const reach = d.reach ?? CONFIG.render.chunkSize * 0.71; // half a chunk's diagonal
    const dist = Math.hypot(d.x - cameraPosition.x, d.z - cameraPosition.z);
    // A chunk of one level of detail is drawn while any of it lies within that level's distances
    // (its trees are then sorted out one by one, see withinRange); otherwise each level takes over
    // where the one before stops, by whole chunks.
    const nearEdge = d.perTree ? dist + reach : dist - reach;
    const visible = dist - reach < d.drawDistance * scale && !(d.nearDistance !== undefined && nearEdge < d.nearDistance * scale);
    if (visible !== chunk.visible) {
      chunk.userData.castsShadow ??= chunk.children.some((m) => m.castShadow);
      if (chunk.userData.castsShadow) changed = true;
    }
    chunk.visible = visible;
    if (visible && d.perTree && !d.impostor && !d.shadowProxy && dist - reach < NEAR_FIRST_WITHIN) nearestFirst(chunk, cameraPosition);
  }
  return changed; // (true when something that casts a shadow came or went)
}

/**
 * Nearby plants are drawn nearest first. Leaves are cut-outs, so the graphics chip can't know in
 * advance which parts of a leaf card are see-through: drawn far-to-near, every leaf behind is
 * fully lit and coloured and then painted over by the leaves in front, layer after layer. Drawn
 * near-to-far, the chip already knows what's in front and skips the hidden leaves behind it before
 * doing any work on them. The picture is the same; only the order of drawing changes. (Chunks are
 * already drawn nearest first; this orders the trees within each, again whenever you have moved
 * a few metres.)
 */
const NEAR_FIRST_WITHIN = 90; // metres
const NEAR_FIRST_STEP = 3; // re-sort after you move this far
function nearestFirst(chunk, camera) {
  const d = chunk.userData;
  if (d.sortedAt && Math.hypot(d.sortedAt.x - camera.x, d.sortedAt.z - camera.z) < NEAR_FIRST_STEP) return;
  (d.sortedAt ??= { x: 0, z: 0 }).x = camera.x;
  d.sortedAt.z = camera.z;
  const first = chunk.children[0];
  if (!first?.isInstancedMesh || first.count < 2) return;
  const m = first.instanceMatrix.array;
  const n = first.count;
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) dist[i] = (m[i * 16 + 12] - camera.x) ** 2 + (m[i * 16 + 14] - camera.z) ** 2;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => dist[a] - dist[b]);
  if (order.every((v, i) => v === i)) return;
  // (every part of the plant, bark and leaves, keeps the same order; some parts share one list)
  const lists = new Set();
  for (const mesh of chunk.children) {
    if (!mesh.isInstancedMesh) continue;
    lists.add(mesh.instanceMatrix);
    if (mesh.instanceColor) lists.add(mesh.instanceColor);
  }
  for (const list of lists) {
    const size = list.itemSize;
    const from = list.array.slice(0, n * size);
    for (let i = 0; i < n; i++) list.array.set(from.subarray(order[i] * size, order[i] * size + size), i * size);
    list.needsUpdate = true;
  }
}

/**
 * Shadow draw distance: props only cast a shadow when it can fall within shadowDistance of you.
 * The sun's shadow box is square, and tilted with the sun, so on its own it reaches about twice
 * as far along the sun's direction (and draws every tree there into the shadow map) as across
 * it. Each chunk's shadow is followed from its trees away from the sun, as long as the tallest
 * of them could throw it, and kept only if it can reach the circle around you.
 * Call once per frame, after the sky has moved the sun. @param lightDir toward the sun (or moon)
 * @param R how far from focus shadows are drawn
 */
export function updateShadowCasters(focus, lightDir, R = CONFIG.render.shadowDistance) {
  const flat = Math.hypot(lightDir.x, lightDir.z);
  const tanElevation = lightDir.y / Math.max(flat, 1e-6);
  // Away from the sun, along the ground.
  const ax = flat > 1e-6 ? -lightDir.x / flat : 0;
  const az = flat > 1e-6 ? -lightDir.z / flat : 0;
  const ground = Math.min(CONFIG.water.level, focus.y) - 2; // (the lowest anything that receives a shadow could be)
  let changed = false;
  for (const chunk of chunks) {
    const d = chunk.userData;
    if (!d.casts) continue;
    let near = true;
    if (tanElevation > 0.02) {
      // The shadow runs from the chunk's centre for up to `length` metres away from the sun.
      const length = Math.min(2000, Math.max(0, d.top - ground) / tanElevation);
      const px = focus.x - d.x;
      const pz = focus.z - d.z;
      const t = Math.min(length, Math.max(0, px * ax + pz * az));
      near = Math.hypot(px - ax * t, pz - az * t) < R + d.reach + d.spread;
    }
    if (near !== d.castingNow) {
      d.castingNow = near;
      for (const mesh of d.casts) mesh.castShadow = near;
      if (chunk.visible) changed = true;
    }
  }
  return changed; // (true when a visible chunk started or stopped casting: the shadow map needs redrawing)
}

/**
 * For the sea's mirror view: trees as their impostors only, at every distance (cheap, and at the
 * mirror's lower resolution indistinguishable). Call with true before drawing it, false after.
 */
const mirrorRestore = [];
export function treesForMirror(on) {
  lodClip.value = on ? 0 : 1;
  if (!on) {
    for (const [chunk, visible] of mirrorRestore) chunk.visible = visible;
    mirrorRestore.length = 0;
    return;
  }
  for (const chunk of chunks) {
    const d = chunk.userData;
    if (!d.tree) continue;
    mirrorRestore.push([chunk, chunk.visible]);
    if (d.impostor) chunk.visible = Math.hypot(d.x - lastCamera.x, d.z - lastCamera.z) - (d.reach ?? CONFIG.render.chunkSize * 0.71) < d.drawDistance * CONFIG.render.drawDistanceScale; // (near ones too)
    else chunk.visible = false;
  }
}

/**
 * Instances hand-placed props (trail furniture) through the same chunked,
 * culled path as the scatter layers.
 * @param placements [{ x, z, rotation, scale }] — y snaps to the ground
 */
// How far a hand-placed thing may lean with the slope under it (posts and lanterns stand plumb).
const LEANS = { logSeat: 0.35, tent: 0.12 };

export function createPlacedProps(template, name, placements, options = {}) {
  const group = new THREE.Group();
  const size = CONFIG.render.chunkSize;
  const layer = { castShadow: options.castShadow ?? true };
  const parts = flattenTemplate(template, layer);
  const dummy = new THREE.Object3D();

  const cells = new Map();
  for (const p of placements) {
    // (y: a set height, e.g. a boulder half under water; otherwise seated on the ground around its whole foot)
    // (`rest`: a set height, but never higher than resting on the ground; where the river runs deep its
    // boulders sit on the bed under the water rather than hanging at the surface)
    if (p.y === undefined && !p.tilt) {
      seatY(template, p.x, p.z, p.rotation ?? 0, p.scale ?? 1, 0.03, LEANS[name] ?? 0, dummy, LEANS[name] ? 0.08 : Infinity);
    } else {
      let y = p.y ?? drawnHeightAt(p.x, p.z);
      if (p.rest) y = Math.min(y, seatY(template, p.x, p.z, p.rotation ?? 0, p.scale ?? 1, 0.1 * (p.scale ?? 1)) - Math.abs(p.tilt ?? 0) * 0.5 * (p.scale ?? 1));
      dummy.position.set(p.x, y, p.z);
      dummy.rotation.set(p.tilt ?? 0, p.rotation ?? 0, (p.tilt ?? 0) * 0.6);
    }
    dummy.scale.setScalar(p.scale ?? 1);
    dummy.updateMatrix();
    const key = Math.floor(p.x / size) + ',' + Math.floor(p.z / size);
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push({ matrix: dummy.matrix.clone(), tint: 1 });
  }
  for (const [key, items] of cells) {
    const [cx, cz] = key.split(',').map(Number);
    const chunk = buildInstances(parts, layer, items);
    chunk.name = `prop:${name}`;
    chunk.userData = { x: (cx + 0.5) * size, z: (cz + 0.5) * size, count: items.length, drawDistance: options.drawDistance ?? Infinity };
    noteCasters(chunk);
    chunks.push(chunk);
    group.add(chunk);
  }
  return group;
}
