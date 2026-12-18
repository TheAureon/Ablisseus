// Realistic rock landmarks, sculpted in code: each a dense shape weathered by
// layered noise (fractures, fluting, eroded bands), covered in the same rock
// photograph as the cliffs (src/world/textures/rock.jpg), projected from three
// sides so it never smears on steep faces, and shaded darker in its crevices.
//
//   rockSpire      The Giant's Tooth: a fluted, tapering tooth of rock with
//                  fallen blocks at its foot
//   rockArch       The Sandgate: a natural arch, two worn legs and a lintel
//   stoneCircle    The Old Stones: nine standing slabs and a fallen altar stone
//   balancedStone  The Balanced Stone: rounded boulders stacked on a low ledge
//   hoodoo         Mesa hoodoos: a banded red column under a harder cap rock
//   basaltOrgan    The Organ Pipes: packed six-sided basalt columns
//
// Sizes match the shapes they replace.

import * as THREE from 'three';
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { applyAtmosphere } from '../atmosphere.js';
import { seededRandom } from './noise.js';
import rockPhoto from './textures/rock.jpg';

const noise = new SimplexNoise({ random: seededRandom(4242) });
/** Layered noise, -1..1 (ridged = sharp creases, as fractures and gullies are). */
function fbm(x, y, z, octaves = 5, ridged = false) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    let n = noise.noise3d(x, y, z);
    if (ridged) n = 1 - 2 * Math.abs(n);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    x *= 2.03;
    y *= 2.03;
    z *= 2.03;
  }
  return sum / norm;
}

// ── The rock material ───────────────────────────────────────────────────────
let photo = null;
// (loaded as soon as this file is, so it is ready before the first frame)
queueMicrotask(() => rockMaterial('#ffffff', 6));
const materials = new Map();
/** Rock with the photograph projected from three sides, tinted `tint` (vertex colours carry crevice shade). */
function rockMaterial(tint, scale = 6) {
  const key = `${tint}|${scale}`;
  if (materials.has(key)) return materials.get(key);
  if (!photo) {
    photo = new THREE.TextureLoader().load(rockPhoto);
    photo.wrapS = photo.wrapT = THREE.RepeatWrapping;
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.anisotropy = 8;
  }
  const m = new THREE.MeshStandardMaterial({ color: tint, vertexColors: true, roughness: 0.92 });
  m.onBeforeCompile = (shader) => {
    applyAtmosphere(shader);
    shader.uniforms.uRockPhoto = { value: photo };
    shader.uniforms.uRockScale = { value: 1 / scale };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRockPos;\nvarying vec3 vRockNormal;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRockPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvRockNormal = normalize(mat3(modelMatrix) * objectNormal);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uRockPhoto;\nuniform float uRockScale;\nvarying vec3 vRockPos;\nvarying vec3 vRockNormal;')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          // The photograph from three sides, blended by which way the surface faces.
          vec3 w = pow(abs(normalize(vRockNormal)), vec3(4.0));
          w /= w.x + w.y + w.z;
          vec3 p = vRockPos * uRockScale;
          vec3 photo = texture2D(uRockPhoto, p.zy).rgb * w.x + texture2D(uRockPhoto, p.xz).rgb * w.y + texture2D(uRockPhoto, p.xy).rgb * w.z;
          // (its own average colour taken out: the tint sets the colour, the photo gives the detail)
          diffuseColor.rgb *= clamp(photo / vec3(0.42, 0.36, 0.3), 0.0, 2.2);
        }`,
      );
  };
  m.customProgramCacheKey = () => 'rockLandmark';
  materials.set(key, m);
  return m;
}

// ── Sculpting ───────────────────────────────────────────────────────────────
/**
 * Moves every vertex of `geo` outward along its normal by `push(position)` metres, then
 * recomputes normals and paints the crevices (pushed in) darker, the ridges lighter.
 */
function sculpt(geo, push, shadeStrength = 0.5, tint = null) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const merged = mergeGeometries([g]);
  // Weld first so displacing doesn't tear the surface apart at the seams.
  const welded = weld(merged);
  welded.computeVertexNormals();
  const pos = welded.attributes.position;
  const nor = welded.attributes.normal;
  const colors = [];
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    const d = push(v, n);
    v.addScaledVector(n, d);
    pos.setXYZ(i, v.x, v.y, v.z);
    const shade = THREE.MathUtils.clamp(0.82 + d * shadeStrength, 0.45, 1.15);
    const c = tint ? tint(v, d) : null;
    colors.push(shade * (c ? c.r : 1), shade * (c ? c.g : 1), shade * (c ? c.b : 1));
  }
  welded.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  welded.computeVertexNormals();
  return welded;
}

/** Merges vertices at the same place, so a displaced surface stays closed. */
function weld(geo) {
  const pos = geo.attributes.position;
  const map = new Map();
  const remap = [];
  const keep = [];
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    if (!map.has(key)) {
      map.set(key, keep.length);
      keep.push(i);
    }
    remap.push(map.get(key));
  }
  const out = new THREE.BufferGeometry();
  const positions = new Float32Array(keep.length * 3);
  keep.forEach((src, k) => positions.set([pos.getX(src), pos.getY(src), pos.getZ(src)], k * 3));
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setIndex(remap);
  return out;
}

function rockMesh(geo, tint, scale) {
  const m = new THREE.Mesh(geo, rockMaterial(tint, scale));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

/** A boulder about `size` across: a squashed sphere, fractured and rounded by weather. */
function boulder(size, squash = 0.7, seed = 0, rough = 1) {
  const geo = new THREE.IcosahedronGeometry(size / 2, 5);
  geo.scale(1, squash, 1 + ((seed * 37) % 10) * 0.03);
  return sculpt(geo, (p) => (fbm(p.x * 0.35 + seed, p.y * 0.35, p.z * 0.35, 5, true) * 0.12 + fbm(p.x * 1.3 + seed, p.y * 1.3, p.z * 1.3, 3) * 0.04) * size * rough);
}

// ── The landmarks ───────────────────────────────────────────────────────────

/** The Giant's Tooth: a tall fluted spire, with fallen blocks round its foot (about 22 m). */
export function rockSpire() {
  const g = new THREE.Group();
  const H = 22;
  const geo = new THREE.CylinderGeometry(1, 1, H, 64, 80, false);
  geo.translate(0, H / 2, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const t = y / H;
    const a = Math.atan2(p.getZ(i), p.getX(i));
    // Tapering, leaning a little, a broad foot, and a crooked tip.
    // A tooth: slim and near-vertical for most of its height, flaring only at the very foot.
    const r = (2.4 * Math.pow(1 - t, 0.55) + 0.3) * (1 + 0.9 * Math.pow(1 - t, 10));
    const lean = t * t * 1.6;
    p.setXYZ(i, Math.cos(a) * r + lean, y, Math.sin(a) * r + lean * 0.3);
  }
  // Vertical flutes (rain cuts channels down the faces) and horizontal fractures.
  const spire = sculpt(geo, (v) => {
    const a = Math.atan2(v.z, v.x);
    const flutes = Math.abs(Math.sin(a * 7 + fbm(v.x * 0.1, v.y * 0.05, v.z * 0.1, 2) * 3)) * 0.35;
    const fracture = Math.max(0, fbm(v.y * 0.4, a * 2, 1.7, 3, true)) * 0.4;
    return -flutes - fracture + fbm(v.x * 0.25, v.y * 0.12, v.z * 0.25, 5, true) * 0.45;
  });
  g.add(rockMesh(spire, '#8d8982', 7));
  // Blocks that have fallen from it.
  const blocks = [];
  for (const [x, z, s] of [[-5, 2, 3.4], [4.6, -3, 2.8], [-2.8, -4.4, 2.2], [3.2, 4.2, 1.6], [-6.8, -1.6, 1.4]]) {
    const b = boulder(s, 0.65, x * 3 + z);
    b.translate(x, s * 0.25, z);
    blocks.push(b);
  }
  g.add(rockMesh(mergeGeometries(blocks), '#857f78', 6));
  return g;
}

/** The Sandgate: a natural sandstone arch, about 20 m across and 12 m high. */
export function rockArch() {
  const g = new THREE.Group();
  // The arch follows a half-ellipse; its thickness swells at the feet and thins at the crown.
  const curve = new THREE.EllipseCurve(0, 0, 7, 9.5, 0, Math.PI, false);
  const path = new THREE.CurvePath();
  const pts = curve.getPoints(40).map((q) => new THREE.Vector3(q.x, q.y, 0));
  // (each foot carries straight on down into the ground, so the tube's open ends are buried)
  const spline = new THREE.CatmullRomCurve3([new THREE.Vector3(7.25, -3.2, 0), ...pts, new THREE.Vector3(-7.25, -3.2, 0)]);
  const geo = new THREE.TubeGeometry(spline, 120, 1, 40, false);
  const pos = geo.attributes.position;
  // Scale the tube's cross-section by where along the arch it is (thick feet, thinner crown).
  const along = [];
  for (let i = 0; i <= 120; i++) along.push(spline.getPointAt(i / 120));
  for (let i = 0; i < pos.count; i++) {
    const ring = Math.floor(i / 41);
    const t = ring / 120;
    const centre = along[ring];
    const thick = 2.1 + 1.9 * Math.pow(Math.abs(t - 0.5) * 2, 2.2); // (thick at the feet)
    const depth = 2.6; // (front to back)
    const dx = pos.getX(i) - centre.x;
    const dy = pos.getY(i) - centre.y;
    const dz = pos.getZ(i) - centre.z;
    pos.setXYZ(i, centre.x + dx * thick, centre.y + dy * thick, centre.z + dz * depth);
  }
  geo.translate(0, 1.5, 0);
  // Sandstone weathers in horizontal beds (bands of harder and softer rock) and smooth hollows.
  const red = new THREE.Color('#c98a5a');
  const pale = new THREE.Color('#e0b48a');
  const arch = sculpt(
    geo,
    (v) => fbm(v.x * 0.18, v.y * 0.18, v.z * 0.18, 5) * 0.9 - Math.abs(Math.sin(v.y * 2.1 + fbm(v.x * 0.1, 0, v.z * 0.1, 2) * 2)) * 0.18,
    0.5,
    (v) => red.clone().lerp(pale, 0.5 + 0.5 * Math.sin(v.y * 1.3 + fbm(v.x * 0.05, v.y * 0.05, 0, 2) * 2)),
  );
  // Cut the feet off flat at ground level: nothing of the tube's ends shows.
  const ap = arch.attributes.position;
  for (let i = 0; i < ap.count; i++) if (ap.getY(i) < 0) ap.setY(i, 0);
  arch.computeVertexNormals();
  g.add(rockMesh(arch, '#ffffff', 8));
  const blocks = [];
  for (const [x, z, s] of [[-10, 2.4, 2.6], [10.3, -2, 2.2], [-3, 4, 1.2], [5, 3.6, 1.5]]) {
    const b = boulder(s, 0.6, x + z);
    b.translate(x, s * 0.2, z);
    blocks.push(b);
  }
  g.add(rockMesh(mergeGeometries(blocks), '#c48a5e', 6));
  return g;
}

/** The Old Stones: nine standing slabs in a ring 16 m across, one fallen altar stone in the middle. */
export function stoneCircle(stoneColour = '#9a9a96', mossColour = null, sink = 0) {
  const g = new THREE.Group();
  const slabs = [];
  const lichenGrey = new THREE.Color(stoneColour);
  const lichen = new THREE.Color(mossColour ?? '#8e9a72');
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    const h = 3.2 + ((i * 7) % 5) * 0.55;
    const w = 1.5 + ((i * 3) % 4) * 0.2;
    const geo = new THREE.BoxGeometry(w, h, 0.75, 8, 24, 4);
    // Round the edges a little and narrow the top, as worked stones wear.
    const p = geo.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k) / h + 0.5;
      p.setX(k, p.getX(k) * (1 - 0.22 * y * y));
      p.setZ(k, p.getZ(k) * (1 - 0.15 * y));
    }
    const slab = sculpt(
      geo,
      (v) => fbm(v.x * 0.6 + i * 9, v.y * 0.6, v.z * 0.6, 5, true) * 0.12 + fbm(v.x * 2 + i, v.y * 2, v.z * 2, 2) * 0.03,
      0.9,
      // Pale lichen on the tops and weather sides, green-grey moss toward the foot.
      (v) => lichenGrey.clone().lerp(lichen, Math.max(0, 0.6 - v.y / h) * (0.5 + 0.5 * fbm(v.x, v.y, v.z, 2))),
    );
    slab.rotateX(Math.sin(i * 3.1) * 0.08);
    slab.rotateZ(Math.cos(i * 1.7) * 0.08);
    slab.rotateY(-a + Math.PI / 2);
    slab.translate(Math.cos(a) * 8, h / 2 - 0.4 - sink * (0.5 + 0.5 * Math.sin(i * 2.3)), Math.sin(a) * 8);
    slabs.push(slab);
  }
  const altar = sculpt(new THREE.BoxGeometry(3.6, 0.9, 1.8, 16, 6, 10), (v) => fbm(v.x * 0.5, v.y * 0.5, v.z * 0.5, 4, true) * 0.1, 0.9, () => lichenGrey.clone().lerp(lichen, 0.35));
  altar.rotateY(0.4);
  altar.translate(0, 0.3, 0);
  slabs.push(altar);
  g.add(rockMesh(mergeGeometries(slabs), '#ffffff', 4));
  return g;
}

/** The Balanced Stone: rounded granite boulders stacked on a low ledge. */
export function balancedStone() {
  const g = new THREE.Group();
  const parts = [];
  let y = 0;
  const stones = [[3.4, 0.55], [2.3, 0.7], [1.6, 0.75], [1.0, 0.8]];
  stones.forEach(([size, squash], i) => {
    const b = boulder(size, squash, i * 11, 0.6);
    const h = size * squash;
    b.translate((i % 2 ? 0.18 : -0.1) * size, y + h * 0.45, 0);
    parts.push(b);
    y += h * 0.82;
  });
  g.add(rockMesh(mergeGeometries(parts), '#a29d93', 3));
  return g;
}

/** A hoodoo: a column of soft, banded red rock protected by a harder, wider cap (about 18 m). */
export function hoodoo() {
  const g = new THREE.Group();
  const H = 16;
  const geo = new THREE.CylinderGeometry(1, 1, H, 48, 64, false);
  geo.translate(0, H / 2, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const t = y / H;
    const a = Math.atan2(p.getZ(i), p.getX(i));
    // Soft layers erode back into waists; harder ones stand out as ledges.
    const waist = 1 - 0.22 * Math.max(0, Math.sin(t * Math.PI * 4.5 + 0.6));
    const r = (2.4 - 0.7 * t) * waist * (1 + 0.6 * Math.pow(1 - t, 8));
    p.setXYZ(i, Math.cos(a) * r, y, Math.sin(a) * r);
  }
  const red = new THREE.Color('#b8603e');
  const cream = new THREE.Color('#d9a07a');
  const column = sculpt(
    geo,
    (v) => fbm(v.x * 0.3, v.y * 0.15, v.z * 0.3, 5) * 0.4 - Math.abs(Math.sin(v.y * 3.1)) * 0.08,
    0.5,
    (v) => red.clone().lerp(cream, 0.5 + 0.5 * Math.sin(v.y * 1.7 + fbm(v.x * 0.1, v.y * 0.1, v.z * 0.1, 2))),
  );
  g.add(rockMesh(column, '#ffffff', 7));
  // The cap rock: a flat, wider slab of harder, paler stone.
  const cap = boulder(5.2, 0.42, 3, 0.7);
  cap.translate(0.2, H + 0.6, 0);
  g.add(rockMesh(cap, '#a89a86', 5));
  return g;
}

/** The Organ Pipes: tightly packed six-sided basalt columns, highest at the back (about 15 m). */
export function basaltOrgan() {
  const g = new THREE.Group();
  const rand = seededRandom(77);
  const cols = [];
  const R = 1.15;
  for (let q = -4; q <= 4; q++) {
    for (let r = -4; r <= 4; r++) {
      const x = R * 1.5 * q;
      const z = R * Math.sqrt(3) * (r + q / 2);
      const d = Math.hypot(x, z);
      if (d > 9.5) continue;
      const h = Math.max(1, 15 * (1 - d / 11) + (z < 0 ? 3 : -2) + (rand() - 0.5) * 3);
      const geo = new THREE.CylinderGeometry(R * 0.97, R * 0.99, h, 6, Math.max(2, Math.round(h * 2)), false);
      // The top of each column breaks off at a slant.
      const p = geo.attributes.position;
      const tilt = (rand() - 0.5) * 0.5;
      for (let k = 0; k < p.count; k++) if (p.getY(k) > h / 2 - 0.01) p.setY(k, p.getY(k) + p.getX(k) * tilt);
      geo.rotateY(Math.PI / 6);
      geo.translate(x, h / 2 - 0.3, z);
      // (flat faces, crisp edges: not welded or smoothed, just a little roughened along the face)
      const col = geo.toNonIndexed();
      const cp = col.attributes.position;
      for (let k = 0; k < cp.count; k++) cp.setY(k, cp.getY(k) + fbm(cp.getX(k) * 0.9, cp.getY(k) * 0.7, cp.getZ(k) * 0.9, 2) * 0.03);
      col.deleteAttribute('uv');
      col.computeVertexNormals();
      const shade = 0.75 + rand() * 0.35; // (each column a slightly different shade)
      col.setAttribute('color', new THREE.Float32BufferAttribute(new Array(cp.count * 3).fill(shade), 3));
      cols.push(col);
    }
  }
  // A few fallen sections at the foot.
  for (let i = 0; i < 6; i++) {
    const a = i * 1.1;
    const geo = new THREE.CylinderGeometry(R * 0.6, R * 0.6, 2.2 + (i % 3), 6, 3);
    geo.rotateZ(Math.PI / 2);
    geo.rotateY(a * 1.7);
    geo.translate(Math.cos(a) * 10.5, 0.4, Math.sin(a) * 10.5);
    const piece = geo.toNonIndexed();
    piece.deleteAttribute('uv');
    piece.computeVertexNormals();
    piece.setAttribute('color', new THREE.Float32BufferAttribute(new Array(piece.attributes.position.count * 3).fill(0.85), 3));
    cols.push(piece);
  }
  g.add(rockMesh(mergeGeometries(cols), '#454a55', 3)); // (cool dark grey: basalt)
  return g;
}

/** The Drowned Stones: the old circle, sunk and leaning in the marsh, green with moss. */
export function drownedStones() {
  return stoneCircle('#6d7a70', '#4f7a42', 1.2);
}

// ── Ice, crystal, bone and fire ─────────────────────────────────────────────

/** A jagged prism with a pointed tip, roughened: a shard of ice or crystal standing on the origin. */
function shard(r, h, sides, seed, rough = 0.08) {
  const geo = new THREE.CylinderGeometry(r * 0.35, r, h, sides, 6);
  geo.translate(0, h / 2, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y > h - 0.01) p.setXYZ(i, 0, h * 1.12, 0); // (closed to a point)
  }
  geo.deleteAttribute('uv');
  const flat = geo.toNonIndexed();
  const fp = flat.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const n = fbm(fp.getX(i) * 0.6 + seed, fp.getY(i) * 0.3, fp.getZ(i) * 0.6, 3) * rough * r;
    fp.setXYZ(i, fp.getX(i) + n, fp.getY(i), fp.getZ(i) - n);
  }
  flat.computeVertexNormals();
  return flat;
}

function glassMaterial(colour, glow, glowStrength) {
  return new THREE.MeshPhysicalMaterial({ color: colour, roughness: 0.12, metalness: 0, transmission: 0.45, thickness: 1.5, ior: 1.31, clearcoat: 1, clearcoatRoughness: 0.2, emissive: glow, emissiveIntensity: glowStrength, flatShading: true });
}

/** The Frost Crown: a crown of jagged blue-white ice shards round one great spire (about 17 m). */
export function iceCrown() {
  const g = new THREE.Group();
  const parts = [shard(2.1, 15, 7, 1)];
  for (let i = 0; i < 13; i++) {
    const a = (i / 13) * Math.PI * 2 + 0.3;
    const d = 2.6 + (i % 3) * 1.5;
    const h = 4 + ((i * 5) % 4) * 2.2;
    const sh = shard(0.8 + (i % 2) * 0.5, h, 5 + (i % 3), i * 3.1);
    sh.rotateX(Math.sin(a) * 0.35);
    sh.rotateZ(-Math.cos(a) * 0.35);
    sh.translate(Math.cos(a) * d, -0.4, Math.sin(a) * d);
    parts.push(sh);
  }
  const ice = new THREE.Mesh(mergeGeometries(parts), glassMaterial('#cfeaf7', '#5fb6e8', 0.3));
  ice.castShadow = ice.receiveShadow = true;
  g.add(ice);
  // Snow banked round its foot.
  const drift = boulder(11, 0.18, 9, 0.5);
  drift.translate(0, -0.4, 0);
  const snow = new THREE.Mesh(drift, new THREE.MeshStandardMaterial({ color: '#f4f8fb', vertexColors: true, roughness: 0.85 }));
  snow.receiveShadow = true;
  g.add(snow);
  return g;
}

/** The Geode: a great split stone, its hollow lined with violet crystals bursting out (about 9 m). */
export function geode() {
  const g = new THREE.Group();
  // The rind: a cracked boulder, its top split open.
  const rind = boulder(9, 0.75, 4, 0.8);
  const rp = rind.attributes.position;
  for (let i = 0; i < rp.count; i++) {
    const y = rp.getY(i);
    if (y > 1.2) rp.setY(i, 1.2 + (y - 1.2) * 0.25); // (the top broken away)
  }
  rind.computeVertexNormals();
  rind.translate(0, 2.4, 0);
  g.add(rockMesh(rind, '#6a6460', 5));
  // The crystals: a dense cluster of pointed prisms fanning up out of the opening.
  const parts = [];
  for (let i = 0; i < 26; i++) {
    const a = i * 2.39996;
    const d = Math.sqrt(i / 26) * 3.4;
    const h = 2 + (1 - d / 3.4) * 5 + (i % 3);
    const sh = shard(0.35 + (1 - d / 3.4) * 0.5, h, 6, i * 1.7, 0.04);
    sh.rotateX(Math.sin(a) * d * 0.14);
    sh.rotateZ(-Math.cos(a) * d * 0.14);
    sh.translate(Math.cos(a) * d * 0.8, 2.6, Math.sin(a) * d * 0.8);
    parts.push(sh);
  }
  const amethyst = new THREE.Mesh(mergeGeometries(parts), glassMaterial('#b58cf0', '#8a4fd8', 0.45));
  amethyst.castShadow = amethyst.receiveShadow = true;
  g.add(amethyst);
  return g;
}

/** The Whale Bones: a great skeleton half sunk in the sand, ribs arching up (about 18 m long). */
export function whaleRibs() {
  const g = new THREE.Group();
  const parts = [];
  const bone = new THREE.Color('#e9e1cc');
  const stain = new THREE.Color('#b9a888');
  const paint = (geo) => {
    geo.deleteAttribute('uv');
    const ng = geo.index ? geo.toNonIndexed() : geo;
    const p = ng.attributes.position;
    const cols = [];
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      // Weathered: pale where the sun bleaches it, stained toward the sand.
      c.copy(bone).lerp(stain, THREE.MathUtils.clamp(0.35 - p.getY(i) * 0.12 + fbm(p.getX(i) * 0.8, p.getY(i) * 0.8, p.getZ(i) * 0.8, 3) * 0.3, 0, 1));
      cols.push(c.r, c.g, c.b);
    }
    ng.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    return ng;
  };
  // Ribs: each a curved bone from the spine down into the sand on one side, flattened and tapering.
  for (let i = 0; i < 11; i++) {
    const z = (i - 5) * 1.45;
    const size = 3.8 - Math.abs(i - 4) * 0.33;
    for (const side of [-1, 1]) {
      if (i > 8 && side > 0) continue; // (a few washed away)
      const pts = [];
      for (let k = 0; k <= 10; k++) {
        const t = k / 10;
        const a = t * Math.PI * 0.62;
        pts.push(new THREE.Vector3(side * Math.sin(a) * size * 1.1, 3.1 - (1 - Math.cos(a)) * size * 1.15, z + t * t * 0.6));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = new THREE.TubeGeometry(curve, 16, 0.16 - Math.abs(i - 4) * 0.006, 6, false);
      tube.scale(1, 1, 0.8);
      parts.push(paint(tube));
    }
    // A vertebra on the spine above each pair.
    const v = boulder(0.75, 0.8, i, 0.6);
    v.translate(0, 3.15, z);
    parts.push(paint(v.index ? v.toNonIndexed() : v));
  }
  // The skull, half buried, and one jawbone lying on the sand.
  const skull = boulder(3.6, 0.55, 21, 0.5);
  skull.scale(1, 1, 1.6);
  skull.translate(0, 1.6, 9.6);
  parts.push(paint(skull.index ? skull.toNonIndexed() : skull));
  const jaw = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(1.8, 0.25, 8), new THREE.Vector3(2.6, 0.35, 11), new THREE.Vector3(2.4, 0.25, 14)]), 12, 0.22, 6, false);
  parts.push(paint(jaw));
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  // (bone, not rock: its own colour, no rock photograph)
  const bones = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  bones.castShadow = bones.receiveShadow = true;
  g.add(bones);
  return g;
}

/** The Cinder Cone: a steep cone of dark cinders, a ragged crater glowing with lava, old flows down its flanks (about 22 m). */
export function cinderCone() {
  const g = new THREE.Group();
  // The cone's profile, spun round: a broad foot, steep sides, a lip, and the crater dropping inside.
  const profile = [];
  const steps = 40;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = 27 - t * 19;
    profile.push(new THREE.Vector2(r, Math.pow(t, 1.15) * 21));
  }
  profile.push(new THREE.Vector2(7.2, 21.6), new THREE.Vector2(6.4, 20.4), new THREE.Vector2(4.2, 18.6), new THREE.Vector2(0.01, 18.2));
  profile.reverse();
  const geo = new THREE.LatheGeometry(profile, 96);
  const black = new THREE.Color('#2c2826');
  const rust = new THREE.Color('#5a3428');
  const flow = new THREE.Color('#1c1918');
  const cone = sculpt(
    geo,
    (v) => fbm(v.x * 0.12, v.y * 0.12, v.z * 0.12, 5, true) * 0.9 + fbm(v.x * 0.5, v.y * 0.5, v.z * 0.5, 2) * 0.2,
    0.4,
    (v) => {
      const a = Math.atan2(v.z, v.x);
      // Rusty cinders near the rim; old lava flows as dark tongues down five sides.
      const flowing = Math.max(0, Math.cos(a * 5 + 0.7) - 0.75) * 4 * (1 - v.y / 22);
      return black.clone().lerp(rust, THREE.MathUtils.clamp((v.y - 14) / 8, 0, 1) * 0.7).lerp(flow, THREE.MathUtils.clamp(flowing, 0, 1));
    },
  );
  g.add(rockMesh(cone, '#ffffff', 4));
  // The lava lake in the crater: molten, with a crust breaking up on it.
  const lake = new THREE.CircleGeometry(4.6, 48);
  lake.rotateX(-Math.PI / 2);
  lake.translate(0, 18.9, 0);
  const lava = new THREE.MeshStandardMaterial({ color: '#100604', emissive: '#ff5a1c', emissiveIntensity: 3.2, roughness: 0.9 });
  g.add(new THREE.Mesh(lake, lava));
  return g;
}

/** The builders, by asset name. */
export const ROCK_BUILDERS = { rockSpire, rockArch, stoneCircle, balancedStone, hoodoo, basaltOrgan, drownedStones, iceCrown, geode, whaleRibs, cinderCone };
