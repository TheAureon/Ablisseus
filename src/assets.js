// ─────────────────────────────────────────────────────────────────────────────
//  ASSET REGISTRY — swap placeholders for real models here.
//
//  To use your own model:
//    1. Put the .glb / .gltf file in  /models/
//    2. Set `model` below, e.g.   pine: { model: 'models/pine.glb', ... }
//
//  While `model` is null (or fails to load) the placeholder shape is used.
//  (Models listed in BUILT_IN below are built into the game file, so they work on a
//  double-click too; any other model only loads when the game is served over http.)
//    fit      – scale the model to this many metres across (optional)
//  Models should have their origin at ground level, Y up.
//    scale    – uniform size multiplier applied to the model
//    yOffset  – raise/lower it (metres, after scaling)
//    rotation – [x, y, z] radians, to fix models exported lying down etc.
//
//  New entries can be added freely and referenced by name from
//  CONFIG.scatter / CONFIG.landmarks in config.js.
// ─────────────────────────────────────────────────────────────────────────────

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as placeholders from './placeholders.js';
// The models are built into the game file itself (as data), so they appear even when the game is
// opened by double-click, where a browser won't load separate files.
import boulder_red_a_glb from '../models/boulder_red_a.glb?url';
import dead_trunk_glb from '../models/dead_trunk.glb?url';
import fern_glb from '../models/fern.glb?url';
import fire_pit_glb from '../models/fire_pit.glb?url';
import lantern_glb from '../models/lantern.glb?url';
import pebble_glb from '../models/pebble.glb?url';
import rock_a_glb from '../models/rock_a.glb?url';
import rock_coast_a_glb from '../models/rock_coast_a.glb?url';
import rock_moss_b_glb from '../models/rock_moss_b.glb?url';
const BUILT_IN = {
  'models/boulder_red_a.glb': boulder_red_a_glb,
  'models/dead_trunk.glb': dead_trunk_glb,
  'models/fern.glb': fern_glb,
  'models/fire_pit.glb': fire_pit_glb,
  'models/lantern.glb': lantern_glb,
  'models/pebble.glb': pebble_glb,
  'models/rock_a.glb': rock_a_glb,
  'models/rock_coast_a.glb': rock_coast_a_glb,
  'models/rock_moss_b.glb': rock_moss_b_glb,
};

import { CONFIG } from './config.js';
import { MeshoptSimplifier } from 'meshoptimizer';
import { growTrees, makeSnowy } from './world/realTrees.js';
import { growGrass } from './world/realGrass.js';
import { ROCK_BUILDERS } from './world/realRocks.js';
import { CAMP_BUILDERS } from './world/realCamp.js';

export const ASSETS = {
  pine:   { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.pine },
  tree:   { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.tree },
  rock:   { model: 'models/rock_moss_b.glb', far: 0.15, fit: 1.8, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.rock },
  grass:  { model: null, grass: ['#3f6a2e', '#b4c878'], scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.grass },
  flower: { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.flower },

  // Biome variants — until you give them their own models they are recoloured placeholders.
  pineSnow:    { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.pine('#35604a', '#eef3f6') },
  treeAutumn:  { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.tree('#d2742c') },
  treeGold:    { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.tree('#e0b23c') },
  treeBlossom: { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.tree('#f3b3cf', '#5a4038') },
  cactus:      { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.cactus },
  bush:        { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.bush },
  rockSand:    { model: 'models/rock_coast_a.glb', far: 0.15, fit: 1.8, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rock('#b99468') },
  rockSnow:    { model: 'models/rock_a.glb', snow: 0.85, far: 0.15, fit: 1.7, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rock('#c9d2d8') },
  grassDark:   { model: null, grass: ['#29472c', '#76a05e'], scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.grass('#33583a', '#6f9a5a') },
  grassDry:    { model: null, grass: ['#7f6a34', '#e0c886', { height: 0.5, seeds: 2 }], scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.grass('#9a7f3a', '#e3c873') },
  grassPale:   { model: null, grass: ['#5b8a56', '#d3e6b4'], scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.grass('#6f9f6a', '#cfe6b0') },
  flowerPink:  { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.flower('#ffd3e6', '#ff7fb5') },

  // The Far Isle's own plants and rocks
  palm:        { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.palm },
  treeJungle:  { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.tree('#2f7a45', '#4f3d2c') },
  fern:        { model: 'models/fern.glb', brighten: 1.7, fit: 1.4, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.fern },
  lavender:    { model: null, grass: ['#4d6a3c', '#9d86d6', { height: 0.5, seeds: 3 }], scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.grass('#5d7a45', '#a78be0') },
  heather:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.bush('#9a6fb5') },
  basalt:      { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.basalt },
  rockAsh:     { model: 'models/rock_a.glb', far: 0.15, fit: 1.7, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rock('#3a3636') },
  emberBush:   { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.bush('#b5432e') },
  reed:        { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.reed },
  willow:      { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.tree('#9fb86a', '#5c5040') },
  glowcap:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.glowcap },

  // The small islands' plants and rocks
  crystal:      { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.crystal },
  rockSlate:    { model: 'models/rock_a.glb', far: 0.15, fit: 1.7, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rock('#45424f') },
  mushroom:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.mushroom },
  mushroomTall: { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.mushroomTall },
  hoodoo:       { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rockSpire('#b05a3a') },
  rockRed:      { model: 'models/boulder_red_a.glb', far: 0.15, fit: 2.0, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rock('#a8553a') },
  bamboo:       { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.bamboo },
  treeBirch:    { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.tree('#e3bf4a', '#e8e4da') },
  coral:        { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.coral },

  // Natural landmarks — one large feature per biome (placed via CONFIG.landmarks)
  elderTree:    { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.giantTree },
  motherBlossom:{ model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.giantTree('#f4a9cc', '#5a4038') },
  rockArch:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.rockArch },
  rockSpire:    { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.rockSpire },
  stoneCircle:  { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.stoneCircle },
  iceCrown:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.iceCrown },
  geode:        { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.iceCrown('#b58cf0', '#8a4fd8') },
  elderCap:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.elderCap },
  balancedStone:{ model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.balancedStone },
  silverBirch:  { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.giantTree('#efd060', '#ece8de') },
  whaleRibs:    { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.whaleRibs },
  greatBanyan:  { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.giantTree('#2c6b3f', '#4a3b2c') },
  basaltOrgan:  { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.basaltOrgan },
  cinderCone:   { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.cinderCone },
  drownedStones:{ model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.stoneCircle('#5d6a63', '#4f7a52') },

  // Shoreline
  driftwood:    { model: 'models/dead_trunk.glb', far: 0.15, fit: 2.6, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.driftwood },
  starfish:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.starfish },
  pebble:       { model: 'models/pebble.glb', fit: 0.45, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rock('#9b958c') },
  riverRock:    { model: 'models/rock_a.glb', fit: 1.4, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: () => placeholders.rock('#6b6a64') }, // boulders in and along rivers
  rockPool:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.rockPool }, // a tide pool; placed on rock shelves, see CONFIG.tidePools

  // Trail furniture (placed automatically along the paths, see CONFIG.trails)
  campfire:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.campfire },
  logSeat:      { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.logSeat },
  tent:         { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.tent },
  lantern:      { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.lantern },
  signpost:     { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.signpost },

  // Your own body, seen when looking down. See body.js for model requirements.
  body:   { model: null, scale: 1, yOffset: 0, rotation: [0, 0, 0], placeholder: placeholders.body },
};

/** Loads every asset and returns { name: THREE.Object3D } templates. */
export async function loadAssets() {
  const loader = new GLTFLoader();
  const templates = {};
  // Realistic trees and bushes, grown at load (see realTrees.js), unless a model file is given.
  const grown = CONFIG.render.realisticTrees ? growTrees(Object.keys(ASSETS).filter((n) => !ASSETS[n].model)) : {};
  // Realistic grass (realGrass.js): assets with a `grass` entry [base colour, tip colour, options].
  // (follows realisticTrees unless render.realisticGrass says otherwise)
  if (CONFIG.render.realisticGrass ?? CONFIG.render.realisticTrees) {
    for (const [name, def] of Object.entries(ASSETS)) if (def.grass && !def.model) grown[name] = { variants: growGrass(def.grass[0], def.grass[1], { ...def.grass[2], lodDistance: CONFIG.render.grassDetailDistance, cards: CONFIG.render.grassCards }) };
  }

  // Scanned parts the camp furniture is built round (realCamp.js): the fire pit and the lantern.
  const campParts = {};
  if (CONFIG.render.realisticTrees) {
    await Promise.all(
      [['firePit', 'models/fire_pit.glb'], ['lantern', 'models/lantern.glb']].map(async ([key, file]) => {
        try {
          campParts[key] = (await loader.loadAsync(BUILT_IN[file])).scene;
        } catch (err) {
          console.warn(`[assets] Could not load "${file}"; built in code instead.`, err);
        }
      }),
    );
  }

  await Promise.all(
    Object.entries(ASSETS).map(async ([name, def]) => {
      let object = null;
      let animations = [];
      if (def.model) {
        try {
          const gltf = await loader.loadAsync(BUILT_IN[def.model] ?? def.model);
          object = gltf.scene;
          animations = gltf.animations;
        } catch (err) {
          console.warn(`[assets] Could not load "${def.model}" for "${name}" — using placeholder.`, err);
        }
      }
      if (!object && grown[name]) {
        const wrapper = new THREE.Group();
        wrapper.name = name;
        wrapper.userData.animations = [];
        wrapper.userData.variants = grown[name].variants;
        wrapper.userData.lodScale = grown[name].lodScale;
        wrapper.add(grown[name].variants[0].high.clone()); // (for sizing: canopy shade, landmarks)
        templates[name] = wrapper;
        return;
      }
      // Realistic rock landmarks, sculpted at load (realRocks.js).
      if (!object && CONFIG.render.realisticTrees && ROCK_BUILDERS[name]) object = ROCK_BUILDERS[name]();
      if (!object && CONFIG.render.realisticTrees && CAMP_BUILDERS[name]) object = CAMP_BUILDERS[name](campParts);
      if (!object) {
        object = def.placeholder();
        object.userData.isPlaceholder = true;
      }

      // `brighten`: a model whose photograph is darker than the real thing (the fern's fronds).
      if (def.brighten && !object.userData.isPlaceholder) {
        object.traverse((o) => {
          if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiplyScalar(def.brighten); }
        });
      }
      // `snow`: snow lying on its upper faces (stones in the snowfields).
      if (def.snow && !object.userData.isPlaceholder) {
        object.traverse((o) => {
          if (o.isMesh) o.material = makeSnowy(o.material.clone(), def.snow);
        });
      }
      // `fit`: scale a model so it is this many metres across (matching the stand-in it replaces).
      if (def.fit && def.model && object !== null && !object.userData.isPlaceholder) {
        const box = new THREE.Box3().setFromObject(object);
        const across = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
        if (across > 0) object.scale.multiplyScalar(def.fit / across);
      }
      object.scale.multiplyScalar(def.scale ?? 1);
      object.rotation.set(...(def.rotation ?? [0, 0, 0]));
      object.position.y += def.yOffset ?? 0;

      const wrapper = new THREE.Group();
      wrapper.name = name;
      wrapper.userData.animations = animations;
      wrapper.add(object);
      // `far`: a lighter copy for further away, with this share of the triangles (see lighterCopy).
      if (def.far && def.model && !object.userData.isPlaceholder) {
        await MeshoptSimplifier.ready;
        const far = new THREE.Group();
        far.add(lighterCopy(object, def.far));
        wrapper.userData.far = far;
      }
      templates[name] = wrapper;
    }),
  );

  return templates;
}

/**
 * A copy of a model with fewer triangles, for seeing it from further away: its least visible edges
 * are folded away first, so the outline and the big shapes stay, and every corner that remains keeps
 * its own colour, texture and shading. (Rocks: 4,000 triangles near you, about 600 a little further
 * off, where each is only a few dozen pixels across and the difference can't be seen.)
 */
function lighterCopy(object, share) {
  const copy = object.clone(true);
  copy.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry.clone();
    const position = geometry.attributes.position;
    const positions = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) positions.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3);
    const indices = geometry.index ? Uint32Array.from(geometry.index.array) : Uint32Array.from({ length: position.count }, (_, i) => i);
    const target = Math.max(3, Math.floor((indices.length * share) / 3) * 3);
    const [kept] = MeshoptSimplifier.simplify(indices, positions, 3, target, 0.02, []);
    if (kept.length >= 3) geometry.setIndex(new THREE.BufferAttribute(kept, 1));
    mesh.geometry = geometry;
  });
  return copy;
}
