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

import * as THREE from 'three';
import { Tree } from '@dgreenheck/ez-tree';

export const KINDS = {
  pine: { preset: 'Pine Large', height: 11, leaves: '#c9dcc0', density: 1.6 },
  pineSnow: { preset: 'Pine Medium', height: 9, leaves: '#e8f0ef', bark: '#b9b2aa', density: 1.5 },
  tree: { preset: 'Oak Medium', height: 8, leaves: '#d8f0c0' },
  treeAutumn: { preset: 'Oak Medium', height: 8, recolour: '#d9622a', vary: '#b8361e' },
  treeGold: { preset: 'Aspen Medium', height: 9, recolour: '#e8b52c', vary: '#d48a1e' },
  treeBirch: { preset: 'Aspen Large', height: 11, leaves: '#d9f0a8' },
  // Cherry: a low, spreading crown thick with pale pink blossom, on dark bark.
  treeBlossom: { preset: 'Oak Medium', height: 6.5, recolour: '#f7c6d8', vary: '#fde8f0', bark: '#5e463f', density: 1.9, leafSize: 0.85 },
  willow: { preset: 'Ash Medium', height: 8, leaves: '#cfe6a0', droop: 0.03 },
  treeJungle: { preset: 'Ash Large', height: 11, leaves: '#9fd890', density: 1.3 },
  bush: { preset: 'Bush 1', height: 1.3, leaves: '#c8d8a8' },
};

const VARIANTS = 3; // different trees of each kind (seeds)

function toStandard(material, recolour = null, vary = null) {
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
      shader.uniforms.uLeafA = { value: a };
      shader.uniforms.uLeafB = { value: b };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform vec3 uLeafA;\nuniform vec3 uLeafB;')
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float leafLight = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          float pick = fract(sin(dot(floor(vMapUv * 3.0 + gl_FragCoord.xy * 0.0), vec2(12.9898, 78.233))) * 43758.5453);
          diffuseColor.rgb = mix(uLeafA, uLeafB, pick * 0.6) * clamp(leafLight * 2.6, 0.35, 1.25);`,
        );
    };
    m.customProgramCacheKey = () => `leaf-${recolour}-${vary}`;
  }
  return m;
}

function grow(spec, seed, detail) {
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
  o.leaves.count = Math.round(o.leaves.count * (spec.density ?? 1) * (detail === 'low' ? 0.45 : 1));
  if (spec.leafSize) o.leaves.size *= spec.leafSize;
  if (detail === 'low') {
    // Far away: fewer sides to the branches, the finest twigs gone, bigger leaf cards in their place.
    for (const k of Object.keys(o.branch.sections)) o.branch.sections[k] = Math.max(3, Math.round(o.branch.sections[k] * 0.5));
    for (const k of Object.keys(o.branch.segments)) o.branch.segments[k] = Math.max(3, Math.round(o.branch.segments[k] * 0.6));
    o.leaves.size *= 1.45;
  }
  tree.generate();

  // Scale to the wanted height, standing on the ground.
  const box = new THREE.Box3().setFromObject(tree);
  const group = new THREE.Group();
  const s = spec.height / Math.max(0.01, box.max.y);
  tree.traverse((child) => {
    if (!child.isMesh) return;
    const isLeaves = child === tree.leavesMesh;
    const mesh = new THREE.Mesh(child.geometry.clone(), toStandard(child.material, isLeaves ? spec.recolour : null, isLeaves ? spec.vary : null));
    child.updateWorldMatrix(true, false);
    mesh.geometry.applyMatrix4(child.matrixWorld);
    mesh.geometry.scale(s, s, s);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });
  return group;
}

/** Grows every kind: { name: { variants: [{ high, low }] } }. */
export function growTrees(names = Object.keys(KINDS)) {
  const out = {};
  for (const name of names) {
    const spec = KINDS[name];
    if (!spec) continue;
    out[name] = { variants: [] };
    for (let v = 0; v < VARIANTS; v++) {
      const seed = 1000 + v * 7919 + name.length * 31;
      out[name].variants.push({ high: grow(spec, seed, 'high'), low: grow(spec, seed, 'low') });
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
