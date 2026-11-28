// Realistic grass: clumps of many thin blades, each tapering to a point and
// curving over under its own weight, of different heights and leans, with now
// and then a taller seed stem. Every clump comes near (full detail) and far
// (a few broader blades) — scatter.js swaps between them by distance.
//
// Colours come from the asset (base near the ground, tip at the top); each
// blade varies a little in shade and warmth, as real grass does.

import * as THREE from 'three';
import { seededRandom } from './noise.js';

/**
 * One clump as a mesh.
 * @param base colour at the root   @param tip colour at the tip
 * @param o { blades, segments, height, width, spread, seeds }
 */
function clump(base, tip, o, seed) {
  const rand = seededRandom(seed);
  const positions = [];
  const normals = [];
  const colors = [];
  const b = new THREE.Color(base);
  const t = new THREE.Color(tip);
  const c = new THREE.Color();
  const shade = new THREE.Color();

  const blade = (x, z, height, width, bend, facing, outward, tint, segments, stem) => {
    // A blade is a strip up a curve: it rises, then arcs over in the direction it leans.
    const ox = Math.cos(outward);
    const oz = Math.sin(outward);
    const fx = Math.cos(facing);
    const fz = Math.sin(facing);
    const pts = [];
    for (let s = 0; s <= segments; s++) {
      const u = s / segments;
      const out = bend * height * u * u; // (droops more toward the tip)
      const y = height * (u - 0.35 * bend * u * u * u);
      const w = stem ? width * 0.5 : width * (1 - u) ** 0.8; // (tapers to a point)
      pts.push({ x: x + ox * out, y, z: z + oz * out, w, u });
    }
    for (let s = 0; s < segments; s++) {
      const p = pts[s];
      const q = pts[s + 1];
      const quad = [
        [p.x - fx * p.w, p.y, p.z - fz * p.w, p.u],
        [p.x + fx * p.w, p.y, p.z + fz * p.w, p.u],
        [q.x + fx * q.w, q.y, q.z + fz * q.w, q.u],
        [q.x - fx * q.w, q.y, q.z - fz * q.w, q.u],
      ];
      // Both faces (each with an upward normal, so both are lit like the ground beneath).
      for (const order of [[0, 1, 2, 0, 2, 3], [0, 2, 1, 0, 3, 2]]) {
        for (const k of order) {
          const [px, py, pz, u] = quad[k];
          positions.push(px, py, pz);
          normals.push(0, 1, 0);
          c.copy(b).lerp(t, Math.pow(u, 0.8)).multiply(tint);
          colors.push(c.r, c.g, c.b);
        }
      }
    }
  };

  for (let i = 0; i < o.blades; i++) {
    const r = o.spread * Math.sqrt(rand());
    const a = rand() * Math.PI * 2;
    const height = o.height * (0.45 + rand() * 0.75);
    const tint = shade.setRGB(0.82 + rand() * 0.3, 0.86 + rand() * 0.22, 0.8 + rand() * 0.2).clone();
    blade(Math.cos(a) * r, Math.sin(a) * r, height, o.width * (0.7 + rand() * 0.6), 0.15 + rand() * 0.55, rand() * Math.PI, a + (rand() - 0.5) * 1.2, tint, o.segments, false);
  }
  for (let i = 0; i < o.seeds; i++) {
    // A seed stem: taller, thin, nearly upright, pale and dry toward the top.
    const a = rand() * Math.PI * 2;
    const tint = shade.setRGB(1.05, 1.0, 0.82).clone();
    blade(Math.cos(a) * o.spread * 0.4, Math.sin(a) * o.spread * 0.4, o.height * (1.4 + rand() * 0.4), o.width * 0.6, 0.12, rand() * Math.PI, a, tint, o.segments, true);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })));
  return group;
}

/** Near and far versions of a grass clump, in a few variants: [{ high, low }]. */
export function growGrass(base, tip, { height = 0.42, seeds = 1, lodDistance = 40 } = {}) {
  const variants = [];
  for (let v = 0; v < 3; v++) {
    const seed = 77 + v * 131 + Math.round(height * 1000);
    variants.push({
      high: clump(base, tip, { blades: 18, segments: 3, height, width: 0.011, spread: 0.13, seeds }, seed),
      low: clump(base, tip, { blades: 6, segments: 1, height, width: 0.024, spread: 0.13, seeds: 0 }, seed),
      lodDistance,
    });
  }
  return variants;
}
