// Realistic trees and bushes, grown procedurally with EZ-Tree (MIT,
// github.com/dgreenheck/ez-tree): real branching, bark and leaf textures.
//
// Each kind is grown once at load, in a few variants, at two levels of detail:
// `high` for nearby and `low` (fewer branches and leaf cards) further away.
// scatter.js swaps between them by distance. To change a kind, edit KINDS:
//   preset   one of EZ-Tree's presets (Oak / Ash / Aspen / Pine Small/Medium/Large, Bush 1-3)
//   height   metres tall before the scatter layer's own random scale
//   leaves   leaf colour (multiplies the leaf photo), bark the same for bark
//   droop    pulls branches down (a weeping tree), 0 = none
//   density  leaf cards relative to the preset (1 = as designed)
//   recolour leaf colour that replaces the photo's green entirely (blossom, autumn),
//            keeping its light and shade; `vary` a second colour mixed in patchily
//   leafSize leaf card size relative to the preset
//   gnarl    how crooked the branches are, relative to the preset
//   spread   crown width relative to its height (1 = as grown)
//   aerialRoots  roots hanging from the branches to the ground, as a banyan's
//   landmark one tree, not scattered: a single variant, no far version
//   lodScale how soon it switches to lighter versions, relative to trees (small plants: sooner)

import * as THREE from 'three';
import { seededRandom } from './noise.js';
import { Tree } from '@dgreenheck/ez-tree';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyAtmosphere } from '../atmosphere.js';
import { PLANT_BUILDERS } from './realPlants.js';

export const KINDS = {
  pine: { preset: 'Pine Large', height: 11, leaves: '#c9dcc0', density: 1.15, leafSize: 1.2 },
  // (dark winter needles, with snow lying on top of the boughs: see toStandard)
  pineSnow: { preset: 'Pine Medium', height: 9, leaves: '#a9bfa8', bark: '#d8d0c8', density: 1.1, leafSize: 1.2, snow: 0.9 },
  tree: { preset: 'Oak Medium', height: 8, leaves: '#d8f0c0' },
  treeAutumn: { preset: 'Oak Medium', height: 8, recolour: '#d9622a', vary: '#b8361e' },
  treeGold: { preset: 'Aspen Medium', height: 9, recolour: '#e8b52c', vary: '#d48a1e' },
  treeBirch: { preset: 'Aspen Large', height: 11, recolour: '#7fae4c', vary: '#a2c463', density: 1.4, barkLift: 1.5 },
  // Cherry: a low, spreading crown thick with pale pink blossom, on reddish-brown bark.
  // (Bark tints multiply an already dark bark photo, so they stay near white.)
  treeBlossom: { preset: 'Oak Medium', height: 6.5, recolour: '#f7c6d8', vary: '#fde8f0', bark: '#ffe4dc', density: 1.9, leafSize: 0.85, glow: 1 },
  willow: { preset: 'Ash Medium', height: 8, leaves: '#cfe6a0', droop: 0.03 },
  treeJungle: { preset: 'Ash Large', height: 11, leaves: '#9fd890', density: 1.3 },
  // Shapes beyond EZ-Tree, grown by realPlants.js.
  palm: { build: 'palm', height: 8 },
  flower: { build: 'flower', args: ['#f2ede2', '#e8c040'], lodScale: 0.3 },
  flowerPink: { build: 'flower', args: ['#ffc3dc', '#f2d36a'], lodScale: 0.3 },
  reed: { build: 'reed', lodScale: 0.35 },
  heather: { build: 'heather', args: ['#a26fbf'], lodScale: 0.35 },
  emberBush: { build: 'heather', args: ['#c24a2e'], lodScale: 0.35 },
  mushroom: { build: 'mushroom', args: ['#7b5ba8', '#7fe3ff'], lodScale: 0.3 },
  mushroomTall: { build: 'mushroom', args: ['#5d6fb8', '#8ff0ff', 9], lodScale: 1 },
  elderCap: { build: 'mushroom', args: ['#6a4fb0', '#9ff4ff', 26], landmark: true },
  glowcap: { build: 'mushroom', args: ['#2a5a55', '#49e0c0', 0.55], lodScale: 0.3 },
  crystal: { build: 'crystal', args: ['#b58cf0', '#8a4fd8'], lodScale: 1 },
  coral: { build: 'coral', args: ['#e8705a'], lodScale: 0.4 },
  starfish: { build: 'starfish', args: ['#e0703a'], lodScale: 0.2 },
  basalt: { build: 'basalt', args: [], lodScale: 0.8 },
  bamboo: { build: 'bamboo', height: 9, lodScale: 0.8 },
  cactus: { build: 'cactus', height: 4.2, lodScale: 0.7 },
  bush: { preset: 'Bush 1', height: 1.3, leaves: '#c8d8a8', density: 0.55, lodScale: 0.35 },
  // Landmarks: one great tree each, at full detail, each shaped as no other tree on the islands.
  // `shape` adjusts EZ-Tree's own options: branch.length/radius/angle/children per level (0 = trunk).
  //
  // The Elder Tree: an ancient oak. A short, massive trunk; huge limbs reaching out almost level
  // and sagging under their own weight; a broad, low crown far wider than it is tall.
  elderTree: {
    preset: 'Oak Large', height: 17, leaves: '#b9d899', density: 1.6, gnarl: 2.6, spread: 1.25, landmark: true,
    shape: (o) => {
      o.branch.length[0] = 38;
      o.branch.radius[0] = 4.6;
      o.branch.angle[1] = 64;
      o.branch.length[1] = 34;
      o.branch.radius[1] = 0.8;
      o.branch.children[0] = 8;
      o.branch.start[1] = 0.34;
      o.branch.force.strength = -0.03;
    },
  },
  // The Mother Blossom: a weeping cherry. Its branches arch up and over, then fall in long
  // curtains of pink blossom almost to the ground.
  motherBlossom: {
    preset: 'Ash Large', height: 15, recolour: '#f7c6d8', vary: '#fde8f0', bark: '#f2d6cc', density: 3.2, spread: 1.3, glow: 1, landmark: true,
    shape: (o) => {
      o.branch.length[0] = 38;
      o.branch.angle[1] = 48;
      o.branch.length[1] = 30;
      o.branch.angle[2] = 55;
      o.branch.length[2] = 22;
      o.branch.children[1] = 6;
      o.branch.force.strength = -0.065; // (the weep)
      o.leaves.start = 0.0;
    },
  },
  // The Great Banyan: limbs spreading level far out from the trunk, a flat, wide crown, and a
  // forest of roots hanging from them — many grown down into the ground as pillars.
  greatBanyan: {
    preset: 'Oak Large', height: 15, leaves: '#a8d890', density: 1.9, spread: 1.8, gnarl: 1.6, aerialRoots: 150, pillars: 0.28, landmark: true,
    shape: (o) => {
      o.branch.length[0] = 40;
      o.branch.radius[0] = 4.2;
      o.branch.angle[1] = 70;
      o.branch.length[1] = 36;
      o.branch.children[0] = 10;
      o.branch.force.strength = 0.0;
    },
  },
  // The Silver Birch: a clump of slender white trunks springing from one root and leaning
  // apart, their twigs hanging down (as the silver birch's do).
  silverBirch: {
    preset: 'Aspen Large', height: 22, recolour: '#7fae4c', vary: '#a2c463', density: 2.8, stems: 5, landmark: true, barkLift: 1.5,
    shape: (o) => {
      o.branch.force.strength = -0.03;
      o.branch.angle[2] = 70;
    },
  },
};

const VARIANTS = 3; // different trees of each kind (seeds)

/**
 * Snow lying on a material: on whatever faces the sky (the tops of boughs, branches and stones), in
 * clumps; the undersides stay bare. `amount` 0..1. Works on instanced meshes too.
 */
export function makeSnowy(m, amount) {
  const before = m.onBeforeCompile;
  m.onBeforeCompile = (shader, renderer) => {
    if (before && before !== THREE.Material.prototype.onBeforeCompile) before(shader, renderer);
    else applyAtmosphere(shader);
    shader.uniforms.uSnow = { value: amount };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vSnowUp;\nvarying vec3 vSnowPos;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\nvSnowUp = inverseTransformDirection(transformedNormal, viewMatrix).y;')
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        #ifdef USE_INSTANCING
        vSnowPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
        #else
        vSnowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uSnow;\nvarying float vSnowUp;\nvarying vec3 vSnowPos;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float up = gl_FrontFacing ? vSnowUp : -vSnowUp;
          vec3 q = vSnowPos * 2.3;
          float clump = fract(sin(dot(floor(q), vec3(12.99, 78.23, 37.71))) * 43758.55) * 0.5
                      + fract(sin(dot(floor(q * 2.7), vec3(39.35, 11.13, 83.17))) * 24634.63) * 0.5;
          float cover = smoothstep(-0.05, 0.55, up + (clump - 0.5) * 0.7) * uSnow;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.97), cover);
        }`,
      );
  };
  const key = m.customProgramCacheKey?.();
  m.customProgramCacheKey = () => `snowy-${amount}-${key ?? m.name}`;
  return m;
}

function toStandard(material, recolour = null, vary = null, glow = 0.4, snow = 0) {
  // The game lights everything as physical materials (sky light, fog, shadows): match it.
  const m = new THREE.MeshStandardMaterial({
    map: material.map,
    color: material.color,
    alphaTest: material.alphaTest,
    transparent: false,
    side: material.side,
    roughness: 0.85,
    metalness: 0,
    normalMap: material.normalMap ?? null,
  });
  m.name = material.name;
  if (recolour) {
    // Keep only the photo's light and shade (its brightness), and paint it in the wanted colour,
    // varying between two shades from cluster to cluster as real blossom and autumn leaves do.
    const a = new THREE.Color(recolour);
    const b = new THREE.Color(vary ?? recolour);
    m.onBeforeCompile = (shader) => {
      applyAtmosphere(shader); // (a material with its own hook must still take the shared fog and haze)
      shader.uniforms.uLeafA = { value: a };
      shader.uniforms.uLeafGlow = { value: glow };
      shader.uniforms.uLeafB = { value: b };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uLeafA;\nuniform vec3 uLeafB;\nuniform float uLeafGlow;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float leafLight = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          float pick = fract(sin(dot(floor(vMapUv * 3.0 + gl_FragCoord.xy * 0.0), vec2(12.9898, 78.233))) * 43758.5453);
          diffuseColor.rgb = mix(uLeafA, uLeafB, pick * 0.6) * (0.7 + 0.5 * clamp(leafLight * 4.0, 0.0, 1.0)); // (the photo's shading, kept bright)`,
        )
        // Petals and thin leaves let light through: even in the crown's own shade they glow with
        // the sky's light (and the sun's, from behind), so blossom never turns dull and dark.
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          #ifdef USE_FOG
          totalEmissiveRadiance += diffuseColor.rgb * (uAtmoSky * 0.55 + uFogSunColor * 0.6) * uLeafGlow;
          #endif`,
        );
    };
    m.customProgramCacheKey = () => `leaf-${recolour}-${vary}-${glow}`;
  }
  if (snow > 0) makeSnowy(m, snow);
  return m;
}

function grow(spec, seed, detail) {
  if (spec.build) return PLANT_BUILDERS[spec.build](seed, detail, ...(spec.args ?? [spec.height]));
  const tree = new Tree();
  tree.loadPreset(spec.preset);
  const o = tree.options;
  o.seed = seed;
  if (spec.leaves) o.leaves.tint = new THREE.Color(spec.leaves).getHex();
  if (spec.bark) o.bark.tint = new THREE.Color(spec.bark).getHex();
  if (spec.droop) {
    o.branch.force.direction = { x: 0, y: -1, z: 0 };
    o.branch.force.strength = spec.droop;
  }
  o.leaves.count = Math.max(1, Math.round(o.leaves.count * (spec.density ?? 1) * (detail === 'low' ? 0.3 : 1)));
  if (spec.leafSize) o.leaves.size *= spec.leafSize;
  if (spec.gnarl) for (const k of Object.keys(o.branch.gnarliness)) o.branch.gnarliness[k] *= spec.gnarl;
  spec.shape?.(o);
  if (detail === 'low') {
    // Far away: fewer sides to the branches, the finest twigs gone, bigger leaf cards in their place.
    for (const k of Object.keys(o.branch.sections)) o.branch.sections[k] = Math.max(2, Math.round(o.branch.sections[k] * 0.4));
    for (const k of Object.keys(o.branch.segments)) o.branch.segments[k] = Math.max(3, Math.round(o.branch.segments[k] * 0.5));
    o.leaves.size *= 1.7;
  }
  tree.generate();

  // Scale to the wanted height, standing on the ground.
  const box = new THREE.Box3().setFromObject(tree);
  const group = new THREE.Group();
  const s = spec.height / Math.max(0.01, box.max.y);
  tree.traverse((child) => {
    if (!child.isMesh) return;
    const isLeaves = child === tree.leavesMesh;
    const mesh = new THREE.Mesh(child.geometry.clone(), toStandard(child.material, isLeaves ? spec.recolour : null, isLeaves ? spec.vary : null, spec.glow ?? 0.4, spec.snow ? (isLeaves ? spec.snow : spec.snow * 0.8) : 0));
    child.updateWorldMatrix(true, false);
    mesh.geometry.applyMatrix4(child.matrixWorld);
    mesh.geometry.scale(s * (spec.spread ?? 1), s, s * (spec.spread ?? 1));
    // (the birch bark photo is a mid grey; real birch bark is nearly white)
    if (!isLeaves && spec.barkLift) mesh.material.color.multiplyScalar(spec.barkLift);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  if (spec.aerialRoots) addAerialRoots(group, spec, seed);
  const leaves = group.children.find((m) => m.material.alphaTest > 0);
  if (leaves && !spec.build) shadeCrown(leaves, seed, spec.glow >= 1 ? 0.45 : 1); // (blossom: light passes through petals, so its heart is less dark)
  return group;
}

/**
 * A real crown is dark inside: the leaves in its heart see little of the sky, and the
 * light that reaches them has passed through the outer layers. Only the outer shell,
 * and its top most of all, is bright. Each leaf corner gets a darkening for how deep in
 * the crown it sits (kept as a vertex colour, so it multiplies all the light it gets).
 */
function shadeCrown(mesh, seed, strength = 1) {
  const geo = mesh.geometry;
  const pos = geo.attributes.position;
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  const c = box.getCenter(new THREE.Vector3());
  const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5).max(new THREE.Vector3(0.01, 0.01, 0.01));
  c.y += half.y * 0.12; // (the crown's heart sits a little above its middle: the lower leaves hang)
  const colours = new Float32Array(pos.count * 3);
  const rand = seededRandom(seed * 7 + 3);
  for (let i = 0; i < pos.count; i += 4) {
    // (per leaf card: its four corners share one value, and a little variety between cards)
    const jitter = 0.9 + rand() * 0.2;
    for (let k = i; k < Math.min(i + 4, pos.count); k++) {
      const dx = (pos.getX(k) - c.x) / half.x;
      const dy = (pos.getY(k) - c.y) / half.y;
      const dz = (pos.getZ(k) - c.z) / half.z;
      const out = Math.sqrt(dx * dx + dy * dy + dz * dz); // 0 at the heart … ~1 at the surface
      const height = (pos.getY(k) - box.min.y) / (half.y * 2); // 0 at the bottom … 1 at the top
      const depth = THREE.MathUtils.smoothstep(out, 0.2, 0.95);
      const v = Math.min(1, (0.3 + 0.7 * depth) * (0.72 + 0.28 * height) * jitter);
      colours[k * 3] = colours[k * 3 + 1] = colours[k * 3 + 2] = 1 - (1 - v) * strength;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  mesh.material.vertexColors = true;
}

/** Several trunks from one root, leaning apart (each grown from its own seed, a little shorter than the last). */
function clump(spec, seed) {
  const group = new THREE.Group();
  for (let k = 0; k < spec.stems; k++) {
    const stem = grow({ ...spec, height: spec.height * (1 - k * 0.09) }, seed + k * 101, 'high');
    const a = (k / spec.stems) * Math.PI * 2 + 0.4;
    const lean = k === 0 ? 0.04 : 0.2 + (k % 2) * 0.1;
    stem.rotation.set(Math.sin(a) * lean, k * 1.3, -Math.cos(a) * lean);
    stem.position.set(Math.cos(a) * 0.7 * Math.min(k, 1), 0, Math.sin(a) * 0.7 * Math.min(k, 1));
    group.add(stem);
  }
  return group;
}

/** A banyan's roots: thin strands hanging from the branches, the oldest grown thick down into the ground. */
function addAerialRoots(group, spec, seed) {
  const branches = group.children.find((m) => m.material.map && !m.material.alphaTest) ?? group.children[0];
  const pos = branches.geometry.attributes.position;
  let r = seed;
  const rand = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  const pieces = [];
  const H = spec.height;
  for (let tries = 0; pieces.length < spec.aerialRoots && tries < spec.aerialRoots * 200; tries++) {
    const i = Math.floor(rand() * pos.count);
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (y < H * 0.3 || y > H * 0.62 || Math.hypot(x, z) < H * 0.18) continue; // (from the spreading limbs, not the trunk or crown top)
    const pillar = pieces.length < spec.aerialRoots * (spec.pillars ?? 0.15); // (some have reached the ground and thickened into pillars)
    const length = pillar ? y + 0.4 : y * (0.35 + rand() * 0.6);
    const radius = pillar ? 0.18 + rand() * 0.22 : 0.025 + rand() * 0.04;
    const geo = new THREE.CylinderGeometry(radius * 0.8, radius * (pillar ? 1.6 : 1), length, pillar ? 14 : 4, pillar ? 18 : 4);
    // Roots never hang quite straight: a sway and a couple of kinks. A pillar is several roots grown
    // together, so it is fluted and twists, and it flares into buttresses where it meets the ground.
    const p = geo.attributes.position;
    const kx = (rand() - 0.5) * 0.6;
    const kz = (rand() - 0.5) * 0.6;
    const k2 = (rand() - 0.5) * 0.25;
    const twist = (rand() - 0.5) * 3;
    const strands = 3 + Math.floor(rand() * 3);
    for (let v = 0; v < p.count; v++) {
      const t = (p.getY(v) + length / 2) / length; // 0 at the foot … 1 at the limb
      let px = p.getX(v), pz = p.getZ(v);
      if (pillar) {
        const ang = Math.atan2(pz, px) + twist * t;
        const flute = 1 + 0.22 * Math.sin(ang * strands) + 0.06 * Math.sin(ang * strands * 2.7 + t * 9);
        const flare = 1 + 1.3 * Math.pow(1 - Math.min(1, t / 0.18), 2) * (0.6 + 0.4 * Math.abs(Math.sin(ang * strands * 0.5)));
        px *= flute * flare;
        pz *= flute * flare;
      }
      p.setX(v, px + kx * Math.sin(t * Math.PI) + k2 * Math.sin(t * Math.PI * 3));
      p.setZ(v, pz + kz * Math.sin(t * Math.PI) - k2 * Math.sin(t * Math.PI * 2.2));
    }
    geo.computeVertexNormals();
    geo.translate(x, y - length / 2, z);
    pieces.push(geo);
  }
  if (!pieces.length) return;
  const roots = new THREE.Mesh(mergeGeometries(pieces.map((g) => g.toNonIndexed())), branches.material);
  roots.castShadow = true;
  roots.receiveShadow = true;
  group.add(roots);
}

/** Grows every kind: { name: { variants: [{ high, low }] } }. */
export function growTrees(names = Object.keys(KINDS)) {
  const out = {};
  for (const name of names) {
    const spec = KINDS[name];
    if (!spec) continue;
    out[name] = { variants: [], lodScale: spec.lodScale ?? 1 };
    for (let v = 0; v < (spec.landmark ? 1 : VARIANTS); v++) {
      const seed = 1000 + v * 7919 + name.length * 31;
      const high = spec.stems ? clump(spec, seed) : grow(spec, seed, 'high');
      out[name].variants.push({ high, low: spec.landmark ? high : grow(spec, seed, 'low') });
    }
  }
  return out;
}

/** Triangle count of an object (for the console summary). */
export function triangles(object) {
  let n = 0;
  object.traverse((c) => c.isMesh && (n += (c.geometry.index ? c.geometry.index.count : c.geometry.attributes.position.count) / 3));
  return Math.round(n);
}
