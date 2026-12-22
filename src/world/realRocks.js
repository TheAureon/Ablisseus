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
import { makeSnowy } from './realTrees.js';
import { starfish } from './realPlants.js';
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
function rockMaterial(tint, scale = 6, mono = false) {
  const key = `${tint}|${scale}|${mono}`;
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
          ${mono
            ? '// (grey stone: only the photo\'s light and shade, none of its warm colour)\n          diffuseColor.rgb *= clamp(dot(photo, vec3(0.2126, 0.7152, 0.0722)) / 0.37, 0.0, 2.2);'
            : 'diffuseColor.rgb *= clamp(photo / vec3(0.42, 0.36, 0.3), 0.0, 2.2);'}
        }`,
      );
  };
  m.customProgramCacheKey = () => (mono ? 'rockLandmarkMono' : 'rockLandmark');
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

function rockMesh(geo, tint, scale, mono = false) {
  const m = new THREE.Mesh(geo, rockMaterial(tint, scale, mono));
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
  const R = 0.62; // (real basalt columns are about a metre across)
  const JOINT = 0.75; // (each column is cracked across every 60-90 cm, as lava cooled)
  for (let q = -9; q <= 9; q++) {
    for (let r = -9; r <= 9; r++) {
      const x = R * 1.5 * q;
      const z = R * Math.sqrt(3) * (r + q / 2);
      const d = Math.hypot(x, z);
      if (d > 9.5 + (rand() - 0.5) * 1.2) continue;
      // A stepped dome, higher at the back, each column its own height.
      const h = Math.max(0.6, 15 * (1 - d / 11) + (z < 0 ? 3 : -2) + (rand() - 0.5) * 2.4 + (rand() < 0.12 ? -3 : 0));
      const rows = Math.max(2, Math.round(h / JOINT) * 2);
      const geo = new THREE.CylinderGeometry(R * 0.9, R * 0.93, h, 6, rows, false);
      const p = geo.attributes.position;
      const tilt = (rand() - 0.5) * 0.55;
      const phase = rand() * JOINT;
      for (let k = 0; k < p.count; k++) {
        const y = p.getY(k);
        // Joints: every other ring pulled in, a shallow groove round the column.
        const ring = Math.round((y + h / 2) / (h / rows));
        if (ring % 2 === 1 && y < h / 2 - 0.01 && y > -h / 2 + 0.01) { p.setX(k, p.getX(k) * 0.93); p.setZ(k, p.getZ(k) * 0.93); }
        if (y > h / 2 - 0.01) p.setY(k, y + p.getX(k) * tilt); // (the top breaks off at a slant)
      }
      geo.rotateY(Math.PI / 6 + (rand() - 0.5) * 0.12);
      geo.translate(x, h / 2 - 0.3, z);
      const col = geo.toNonIndexed();
      const cp = col.attributes.position;
      for (let k = 0; k < cp.count; k++) cp.setX(k, cp.getX(k) + fbm(cp.getX(k) * 0.9, cp.getY(k) * 0.7 + phase, cp.getZ(k) * 0.9, 2) * 0.03);
      col.deleteAttribute('uv');
      col.computeVertexNormals();
      const shade = 0.8 + rand() * 0.3;
      const colours = new Float32Array(cp.count * 3);
      for (let k = 0; k < cp.count; k++) {
        // (weathering: paler toward the tops, lichen-grey streaks; darker low down where it stays damp)
        const v = shade * (0.85 + 0.25 * Math.min(1, cp.getY(k) / 12));
        colours[k * 3] = v; colours[k * 3 + 1] = v; colours[k * 3 + 2] = v * 1.02;
      }
      col.setAttribute('color', new THREE.BufferAttribute(colours, 3));
      cols.push(col);
    }
  }
  // Broken-off sections in a scree at the foot: short six-sided blocks, tumbled.
  for (let i = 0; i < 26; i++) {
    const a = rand() * Math.PI * 2;
    const dist = 9.8 + rand() * 3;
    const len = 0.45 + rand() * 0.6;
    const geo = new THREE.CylinderGeometry(R * 0.85, R * 0.88, len, 6, 1);
    geo.rotateX((rand() - 0.5) * 2.4);
    geo.rotateZ((rand() - 0.5) * 2.4);
    geo.rotateY(rand() * 6);
    geo.translate(Math.cos(a) * dist, 0.25, Math.sin(a) * dist);
    const piece = geo.toNonIndexed();
    piece.deleteAttribute('uv');
    piece.computeVertexNormals();
    piece.setAttribute('color', new THREE.Float32BufferAttribute(new Array(piece.attributes.position.count * 3).fill(0.8 + rand() * 0.2), 3));
    cols.push(piece);
  }
  g.add(rockMesh(mergeGeometries(cols), '#6c727c', 3, true)); // (cool dark grey: basalt)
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
    if (y > h - 0.01) p.setXYZ(i, r * 0.12 * Math.sin(seed * 3.7), h * (1.02 + 0.1 * Math.abs(Math.sin(seed))), r * 0.12 * Math.cos(seed * 2.3)); // (closed to a slightly off-centre point)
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
  // Glacier ice: frosted and scratched (not glassy), blue-white, a faint blue glow where it is thick,
  // with old snow lodged on every upward ledge.
  const iceGeo = mergeGeometries(parts);
  const iceMat = new THREE.MeshPhysicalMaterial({ color: '#dcecf4', roughness: 0.42, metalness: 0, transmission: 0.25, thickness: 2.5, ior: 1.31, clearcoat: 0.5, clearcoatRoughness: 0.45, emissive: '#3f86b8', emissiveIntensity: 0.07, sheen: 0.4, sheenColor: '#bfe0f2' });
  makeSnowy(iceMat, 0.75);
  const ice = new THREE.Mesh(iceGeo, iceMat);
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

/** The Geode: a great stone split in two, the halves fallen apart, each cut face a bowl of violet crystals (about 9 m). */
export function geode() {
  const g = new THREE.Group();
  const rand = seededRandom(41);
  const rinds = [];
  const crystals = [];
  const GAP = 1.5;
  for (const side of [-1, 1]) {
    // Half a boulder: everything past the split pushed back onto a flat face.
    const half = boulder(9, 0.75, 4 + (side > 0 ? 3 : 0), 0.8);
    const hp = half.attributes.position;
    let ry = 0, rz = 0;
    for (let i = 0; i < hp.count; i++) {
      if (hp.getX(i) * side < 0) hp.setX(i, 0);
      ry = Math.max(ry, Math.abs(hp.getY(i)));
      rz = Math.max(rz, Math.abs(hp.getZ(i)));
    }
    half.computeVertexNormals();
    half.translate(side * GAP, 2.4, 0);
    half.rotateY(side * 0.4); // (the halves fallen open like a book)
    rinds.push(half);
    // The lining: crystals packed over the cut face inside a band of rind, pointing out of it.
    for (let k = 0; k < 150; k++) {
      const a = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * 0.74;
      const y = Math.sin(a) * rr * ry, z = Math.cos(a) * rr * rz;
      const len = (0.35 + rand() * 0.9) * (1.1 - rr * 0.6);
      const sh = shard(0.1 + rand() * 0.16, len, 6, k * 1.31 + side, 0.03);
      sh.rotateX((rand() - 0.5) * 0.9);
      sh.rotateZ(-side * Math.PI / 2 + (rand() - 0.5) * 0.9); // (tips toward the gap)
      sh.translate(side * GAP - side * 0.05, 2.4 + y, z);
      sh.rotateY(side * 0.4);
      crystals.push(sh);
    }
  }
  g.add(rockMesh(mergeGeometries(rinds), '#6a6460', 5));
  // (inside, behind the crystals, the hollow is dark: the cut faces of the halves show it)
  const amethyst = new THREE.Mesh(mergeGeometries(crystals), new THREE.MeshPhysicalMaterial({ color: '#9a78cf', roughness: 0.18, metalness: 0, transmission: 0.3, thickness: 0.6, ior: 1.54, clearcoat: 0.8, clearcoatRoughness: 0.15, emissive: '#5a2fa0', emissiveIntensity: 0.12 }));
  amethyst.castShadow = amethyst.receiveShadow = true;
  g.add(amethyst);
  return g;
}

/**
 * Sweeps an oval cross-section along a curve: a smooth bone. `radii(t)` gives [half-width,
 * half-depth] at t (0..1). Ends are rounded off unless `snapped`, which leaves a jagged break.
 */
function boneSweep(points, radii, seed, { segments = 40, radial = 16, snapped = false, up = null } = {}) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const frames = curve.computeFrenetFrames(segments, false);
  const pos = [];
  const index = [];
  const P = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), T = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, P);
    T.copy(frames.tangents[i]);
    // (a steady sideways direction, so the oval doesn't spin along the bone)
    N.copy(up ?? frames.normals[i]).addScaledVector(T, -T.dot(up ?? frames.normals[i])).normalize();
    B.crossVectors(T, N);
    let [rw, rd] = radii(t);
    // Rounded ends (or, at a break, full width right to the end).
    const round = (e) => Math.sqrt(Math.max(0, 1 - Math.pow(Math.max(0, 1 - e / 0.035), 2)));
    const endShape = round(t) * (snapped ? 1 : round(1 - t));
    for (let k = 0; k < radial; k++) {
      const a = (k / radial) * Math.PI * 2;
      const bump = 1 + fbm(P.x * 3 + seed, P.y * 3 + a, P.z * 3, 2) * 0.12;
      let jag = 0;
      if (snapped && i === segments) jag = (fbm(a * 3 + seed, seed, 0, 2) * 0.5) * rw;
      const x = Math.cos(a) * rw * endShape * bump;
      const y = Math.sin(a) * rd * endShape * bump;
      pos.push(P.x + N.x * x + B.x * y + T.x * jag, P.y + N.y * x + B.y * y + T.y * jag, P.z + N.z * x + B.z * y + T.z * jag);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let k = 0; k < radial; k++) {
      const a = i * radial + k, b = i * radial + ((k + 1) % radial);
      index.push(a, a + radial, b, b, a + radial, b + radial);
    }
  }
  if (snapped) { // close the break with a cap
    const c = pos.length / 3;
    const last = segments * radial;
    curve.getPointAt(1, P);
    pos.push(P.x, P.y, P.z);
    for (let k = 0; k < radial; k++) index.push(last + k, last + ((k + 1) % radial), c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  // Make sure the surface faces outward (which way the frame turns decides the winding).
  const mid = Math.floor(segments / 2);
  curve.getPointAt(mid / segments, P);
  const v0 = mid * radial;
  const out = new THREE.Vector3(pos[v0 * 3] - P.x, pos[v0 * 3 + 1] - P.y, pos[v0 * 3 + 2] - P.z);
  const n0 = new THREE.Vector3().fromBufferAttribute(geo.attributes.normal, v0);
  if (out.dot(n0) < 0) {
    for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]];
    geo.setIndex(index);
    geo.computeVertexNormals();
  }
  return geo;
}

/**
 * A whale skeleton bleaching on the sand (about 22 m long): a sagging spine of real vertebrae
 * (disc-shaped bodies with a tall spine and side wings), ribs curving down from the wing tips,
 * some snapped or fallen, the tail vertebrae trailing off across the beach, a long flat baleen-
 * whale skull half buried at the head, and the two great bowed jawbones lying beside it.
 */
export function whaleRibs() {
  const g = new THREE.Group();
  const parts = [];
  const rand = seededRandom(13);
  const bone = new THREE.Color('#e4dccb');
  const stain = new THREE.Color('#a79878');
  const green = new THREE.Color('#8f9472');
  const paint = (geo) => {
    const p = geo.attributes.position;
    const cols = [];
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      // Sun-bleached on top; yellowed and stained low down where the sand and damp reach; a trace of algae at the foot.
      const low = THREE.MathUtils.clamp(1 - y / 1.2, 0, 1);
      c.copy(bone).lerp(stain, THREE.MathUtils.clamp(low * 0.55 + fbm(x * 0.9, y * 0.9, z * 0.9, 3) * 0.35, 0, 0.85));
      c.lerp(green, Math.max(0, 1 - y / 0.35) * 0.35);
      c.multiplyScalar(0.9 + fbm(x * 6, y * 6, z * 6, 2) * 0.14 + fbm(x * 25, y * 25, z * 25, 1) * 0.08);
      cols.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    return geo;
  };
  const X = new THREE.Vector3(1, 0, 0);
  const Y = new THREE.Vector3(0, 1, 0);

  // The spine: high at the shoulders, sagging and sinking toward the tail.
  const spineY = (z) => 2.75 - Math.max(0, -z) * 0.13 - Math.max(0, z - 6) * 0.25;
  /** One vertebra at z, `s` its size: the body, the tall spine above it, the wings to each side. */
  const vertebra = (z, s, y, tip = 0, roll = 0) => {
    const local = [];
    const body = new THREE.CylinderGeometry(0.2 * s, 0.22 * s, 0.3 * s, 20, 1);
    body.rotateX(Math.PI / 2);
    body.deleteAttribute('uv');
    local.push(body);
    local.push(boneSweep([new THREE.Vector3(0, 0.2 * s, 0), new THREE.Vector3(0, 0.55 * s, -0.05 * s), new THREE.Vector3(0, 0.95 * s, -0.16 * s)],
      (t) => [0.05 * s * (1 - t * 0.3), 0.17 * s * (1 - t * 0.45)], z, { segments: 10, radial: 10, up: X }));
    for (const side of [-1, 1]) {
      local.push(boneSweep([new THREE.Vector3(side * 0.22 * s, 0, 0), new THREE.Vector3(side * 0.5 * s, -0.03 * s, 0), new THREE.Vector3(side * 0.78 * s, -0.08 * s, 0.02 * s)],
        (t) => [0.15 * s * (1 - t * 0.4), 0.045 * s], z + side, { segments: 10, radial: 10, up: new THREE.Vector3(0, 0, 1) }));
    }
    const v = mergeGeometries(local);
    v.rotateZ(roll);
    v.rotateX(tip);
    v.translate((rand() - 0.5) * 0.1, y, z);
    parts.push(paint(v));
  };

  // Chest vertebrae with their ribs.
  for (let i = 0; i < 11; i++) {
    const z = (i - 5) * 1.4 + (rand() - 0.5) * 0.2;
    const y = spineY(z);
    const s = 1.15 - Math.abs(i - 6) * 0.035;
    if (rand() < 0.92) vertebra(z, s, y, (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.15);
    const size = (3.7 - Math.abs(i - 5) * 0.3) * (0.9 + rand() * 0.2);
    for (const side of [-1, 1]) {
      if ((i < 2 && side > 0) || rand() < 0.1) continue; // (a few washed away)
      const snapped = rand() < 0.28;
      const broken = snapped ? 0.45 + rand() * 0.35 : 1;
      const lean = (rand() - 0.5) * 0.3 + side * rand() * 0.2; // (pushed over by the sand)
      const sweep = (rand() - 0.5) * 0.5;
      const pts = [];
      for (let k = 0; k <= 10; k++) {
        const t = (k / 10) * broken;
        const a = t * Math.PI * 0.6;
        const v = new THREE.Vector3(side * (0.85 * s + Math.sin(a) * size * 1.05), y - 0.08 - (1 - Math.cos(a)) * size * 1.2, z - t * t * 0.7 + t * sweep);
        v.applyAxisAngle(new THREE.Vector3(0, 0, 1), lean * t);
        pts.push(v);
      }
      const thick = (0.13 - Math.abs(i - 5) * 0.005) * (0.9 + rand() * 0.2);
      // (a rib: broad and flat near the spine, rounder and thinner toward the tip)
      parts.push(paint(boneSweep(pts, (t) => [thick * (1.25 - t * 0.6), thick * (0.6 + t * 0.15)], i * 7 + side, { snapped, up: new THREE.Vector3(0, 0, 1) })));
      if (snapped) { // the lost end lying on the sand below
        const e = pts[10];
        const lie = [new THREE.Vector3(e.x + side * 0.3, 0.08, e.z + 0.2), new THREE.Vector3(e.x + side * 1.2, 0.1, e.z + 0.9), new THREE.Vector3(e.x + side * 1.9, 0.06, e.z + 1.4)];
        parts.push(paint(boneSweep(lie, (t) => [thick * 0.7 * (1 - t * 0.4), thick * 0.55], i * 11, { segments: 14, radial: 12, snapped: true, up: Y })));
      }
    }
  }
  // The tail: smaller vertebrae, sinking and scattering across the sand.
  let tz = -8.6;
  for (let i = 0; i < 9; i++) {
    const s = 0.95 - i * 0.07;
    const y = Math.max(0.12 * s, spineY(tz) - i * 0.12);
    const fallen = i > 2 ? (rand() < 0.5 ? -1 : 1) * (0.9 + rand() * 0.6) : (rand() - 0.5) * 0.3; // (the loose ones tipped over in the sand)
    vertebra(tz + (rand() - 0.5) * 0.2, s, i > 2 ? 0.22 * s : y, (rand() - 0.5) * 0.5, fallen);
    tz -= 0.6 * s + 0.15 + rand() * 0.35 * (i / 9);
  }

  // The skull: braincase at the back, then a long, flat, tapering rostrum; tipped and half buried.
  const skullPts = [];
  for (let k = 0; k <= 6; k++) skullPts.push(new THREE.Vector3(0, 0, k * 0.8));
  const skull = boneSweep(skullPts, (t) => {
    const w = 1.35 * (1 - t * 0.82) + 0.12;
    const h = t < 0.25 ? 0.85 - t * 2.2 : 0.3 - t * 0.17;
    return [w, Math.max(0.12, h)];
  }, 41, { segments: 36, radial: 24, up: X });
  skull.rotateX(-0.06);
  skull.rotateY(0.12);
  skull.translate(0.2, spineY(7.6) - 0.85, 7.6);
  parts.push(paint(skull));
  // The two jawbones: the longest bones of all, bowed outward, lying in the sand either side.
  for (const side of [-1, 1]) {
    const jaw = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      jaw.push(new THREE.Vector3(side * (1.4 + Math.sin(t * Math.PI) * 0.9 + t * 0.3), 0.12 + Math.sin(t * Math.PI) * 0.08, 7.2 + t * 5.6));
    }
    jaw.forEach((v) => v.applyAxisAngle(Y, side * 0.08));
    parts.push(paint(boneSweep(jaw, (t) => [0.2 * (1 - t * 0.45), 0.15 * (1 - t * 0.35)], 50 + side, { segments: 30, radial: 14, up: Y })));
  }

  const smooth = mergeGeometries(parts); // (each bone keeps its own smooth normals)
  // (bone: dry and matte, its own colour and staining in the vertices)
  const bones = new THREE.Mesh(smooth, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 }));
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
  const black = new THREE.Color('#4a423e'); // (real cinders reflect ~8-10% of light, not ~3%)
  const rust = new THREE.Color('#7e4a34');
  const flow = new THREE.Color('#34302d');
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

/**
 * A tide pool (about 3.5 m across) on a rock shelf: a ring of wet, weed-hung boulders round a
 * shallow basin of gravel and pink coralline crust, clear still water, and the life that
 * lives there: anemones, mussel clumps, barnacles, wrack and a starfish.
 */
export function rockPool() {
  const g = new THREE.Group();
  const rand = seededRandom(2718);
  const wet = new THREE.Color('#3f4042');
  const dry = new THREE.Color('#8e8c88');
  const weed = new THREE.Color('#3e4a26');
  // The rim: boulders of different sizes, dark and weedy low down where the sea keeps them wet.
  const rim = [];
  const stones = 24;
  for (let i = 0; i < stones; i++) {
    const a = (i / stones) * Math.PI * 2 + (rand() - 0.5) * 0.3;
    const r = 1.66 + (rand() - 0.5) * 0.3;
    const size = 0.22 + rand() * 0.38;
    const geo = sculpt(new THREE.IcosahedronGeometry(size / 2, 4).scale(1.2, 0.42 + rand() * 0.2, 0.8 + rand() * 0.5),
      (p) => (fbm(p.x * 2.2 + i, p.y * 2.2, p.z * 2.2, 4, true) * 0.16 + fbm(p.x * 7 + i, p.y * 7, p.z * 7, 2) * 0.04) * size,
      0.5,
      (p) => {
        const low = THREE.MathUtils.clamp(0.5 - p.y / (size * 0.5), 0, 1);
        return dry.clone().lerp(wet, 0.3 + low * 0.7).lerp(weed, low * low * 0.35 * (0.5 + fbm(p.x * 5, p.y * 5, p.z * 5, 2)));
      });
    geo.rotateY(rand() * 6);
    geo.translate(Math.cos(a) * r, size * 0.2, Math.sin(a) * r);
    rim.push(geo);
  }
  g.add(rockMesh(mergeGeometries(rim), '#ffffff', 1.2, true)); // (grey stone: the photo's grain, not its warm colour)
  // The basin: a shallow dish of grit and shell sand on an even grid, with muted patches of
  // pink coralline crust and green weed, and the stone photo's grain for detail.
  const grit = new THREE.Color('#8f897d');
  const pink = new THREE.Color('#9c7c76');
  const green = new THREE.Color('#5f6e3e');
  const dish = new THREE.PlaneGeometry(3.5, 3.5, 70, 70).rotateX(-Math.PI / 2);
  const dp = dish.attributes.position;
  for (let k = 0; k < dp.count; k++) {
    let x = dp.getX(k), z = dp.getZ(k);
    const d = Math.hypot(x, z);
    if (d > 1.75) { x *= 1.75 / d; z *= 1.75 / d; } // (the square's corners gathered to the rim)
    const t = Math.min(1, d / 1.75);
    dp.setXYZ(k, x, 0.09 + 0.06 * (1 - Math.cos(t * Math.PI * 0.5)), z);
  }
  const basin = sculpt(dish,
    (p) => fbm(p.x * 9, 0, p.z * 9, 3) * 0.015,
    0.3,
    (p) => {
      const c = grit.clone().multiplyScalar(0.88 + 0.24 * fbm(p.x * 30, 0, p.z * 30, 2));
      c.lerp(pink, THREE.MathUtils.smoothstep(fbm(p.x * 2.5, 1, p.z * 2.5, 3), 0.1, 0.4) * 0.6);
      return c.lerp(green, THREE.MathUtils.smoothstep(fbm(p.x * 3 + 5, 2, p.z * 3, 3), 0.18, 0.45) * 0.5);
    });
  const floor = rockMesh(basin, '#ffffff', 0.6, true);
  floor.castShadow = false;
  g.add(floor);
  // The water: clear and still, so you see the floor through it and the sky in it.
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(1.64, 64).rotateX(-Math.PI / 2).translate(0, 0.19, 0),
    new THREE.MeshStandardMaterial({ color: '#2a4d4c', transparent: true, opacity: 0.32, roughness: 0.03, metalness: 0.0, depthWrite: false, envMapIntensity: 1.4 }),
  );
  water.renderOrder = 2;
  g.add(water);
  // Anemones: a short soft column and a ring of curled tentacles.
  const anemones = [];
  const anemoneCols = [new THREE.Color('#7a2a34'), new THREE.Color('#6b7552'), new THREE.Color('#b0645a')]; // (beadlet red, a dull olive, strawberry)
  for (let i = 0; i < 6; i++) {
    const a = rand() * Math.PI * 2;
    const d = 0.35 + rand() * 1.0;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    const y = 0.09 + 0.06 * (1 - Math.cos((d / 1.75) * Math.PI * 0.5));
    const s = 0.7 + rand() * 0.6;
    const col = anemoneCols[i % anemoneCols.length];
    const parts = [];
    const body = new THREE.CylinderGeometry(0.035 * s, 0.045 * s, 0.05 * s, 14, 1).translate(0, 0.025 * s, 0);
    parts.push(body);
    for (let k = 0; k < 22; k++) {
      const ta = (k / 22) * Math.PI * 2;
      const ring = k % 2 ? 0.026 : 0.018;
      const tent = new THREE.ConeGeometry(0.0045 * s, 0.045 * s, 5, 1).translate(0, 0.0225 * s, 0);
      tent.rotateZ(-(0.5 + (k % 2) * 0.35));
      tent.rotateY(-ta);
      tent.translate(Math.cos(ta) * ring * s, 0.05 * s, Math.sin(ta) * ring * s);
      parts.push(tent);
    }
    const geo = mergeGeometries(parts.map((p) => p.toNonIndexed()));
    const n = geo.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) {
      const shade = 0.75 + 0.45 * Math.min(1, geo.attributes.position.getY(k) / (0.09 * s));
      c[k * 3] = col.r * shade; c[k * 3 + 1] = col.g * shade; c[k * 3 + 2] = col.b * shade;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    geo.translate(x, y, z);
    anemones.push(geo);
  }
  g.add(new THREE.Mesh(mergeGeometries(anemones), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45 })));
  // Mussels in clumps at the foot of the rim, and barnacles crusting the stones above them.
  const shells = [];
  const mussel = new THREE.Color('#1d2130');
  const barnacle = new THREE.Color('#c9c3b4');
  const tinted = (geo, col, k) => {
    const n = geo.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c[i * 3] = col.r * k; c[i * 3 + 1] = col.g * k; c[i * 3 + 2] = col.b * k; }
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return geo;
  };
  for (let clump = 0; clump < 5; clump++) {
    const a = rand() * Math.PI * 2;
    for (let i = 0; i < 14; i++) {
      const aa = a + (rand() - 0.5) * 0.35;
      const r = 1.35 + rand() * 0.2;
      const m = new THREE.SphereGeometry(1, 10, 6).scale(0.014, 0.011, 0.034).toNonIndexed();
      m.rotateX((rand() - 0.5) * 1.2);
      m.rotateY(rand() * 6);
      m.translate(Math.cos(aa) * r, 0.15 + rand() * 0.06, Math.sin(aa) * r);
      shells.push(tinted(m, mussel, 0.8 + rand() * 0.4));
    }
  }
  for (let i = 0; i < 90; i++) {
    const a = rand() * Math.PI * 2;
    const r = 1.42 + rand() * 0.3;
    const b = new THREE.ConeGeometry(0.009 + rand() * 0.006, 0.01, 6, 1, true).toNonIndexed();
    b.rotateX((rand() - 0.5) * 0.6);
    b.translate(Math.cos(a) * r, 0.22 + rand() * 0.14, Math.sin(a) * r);
    shells.push(tinted(b, barnacle, 0.8 + rand() * 0.3));
  }
  g.add(new THREE.Mesh(mergeGeometries(shells), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.05 })));
  // A starfish on the pool floor.
  const star = starfish(31, 1, '#b8562e');
  star.position.set(0.25, 0.095, -0.15);
  star.scale.setScalar(1.1);
  g.add(star);
  g.traverse((o) => { if (o.isMesh && o !== water) { o.castShadow = o !== floor; o.receiveShadow = true; } });
  return g;
}

/** The builders, by asset name. */
export const ROCK_BUILDERS = { rockPool, rockSpire, rockArch, stoneCircle, balancedStone, hoodoo, basaltOrgan, drownedStones, iceCrown, geode, whaleRibs, cinderCone };
