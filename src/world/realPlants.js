// Realistic palms, bamboo and cacti, grown in code (realTrees.js grows the
// broadleaf trees and conifers; these shapes are beyond it).
//
//   palm    a coconut palm: a tall, leaning, gently curving trunk ringed with old
//           leaf scars, swelling at the foot, crowned with arching feather fronds
//           of many narrow leaflets, the oldest drooping, the youngest upright
//   bamboo  a clump of tall culms, green with pale nodes, leaning outward, with
//           sprays of narrow leaves along their upper halves
//   cactus  a saguaro: a ribbed column with a few upturned arms, waxy green,
//           a pale tip and rows of spine clusters along the ribs
//
// Every builder takes a seed (variants differ) and a detail level: 'high' up
// close, 'low' for the middle distance (scatter.js swaps them, and photographs
// the low one for the far-away impostor).

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { seededRandom } from './noise.js';
import { applyAtmosphere } from '../atmosphere.js';

// ── Shared pieces ───────────────────────────────────────────────────────────

/** A tube along points with radii, vertex-coloured by `shade(t, angle)` (t 0 base … 1 tip). */
function tube(points, radii, sides, shade, ribs = null) {
  const positions = [];
  const normals = [];
  const colors = [];
  const uvs = [];
  const index = [];
  const color = new THREE.Color();
  let normal = null;
  let length = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const t = new THREE.Vector3();
    if (i < points.length - 1) t.add(points[i + 1].clone().sub(p).normalize());
    if (i > 0) t.add(p.clone().sub(points[i - 1]).normalize());
    t.normalize();
    // Carry a steady side direction up the tube (no twisting).
    normal = normal ? normal.sub(t.clone().multiplyScalar(normal.dot(t))).normalize() : (Math.abs(t.y) < 0.95 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).cross(t).normalize();
    const binormal = t.clone().cross(normal);
    if (i) length += p.distanceTo(points[i - 1]);
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const n = normal.clone().multiplyScalar(Math.cos(a)).addScaledVector(binormal, Math.sin(a));
      const r = radii[i] * (ribs ? 1 - ribs.depth * (0.5 - 0.5 * Math.cos(a * ribs.count)) : 1);
      positions.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      normals.push(n.x, n.y, n.z);
      shade(i / (points.length - 1), a, color);
      colors.push(color.r, color.g, color.b);
      uvs.push(k / sides, length);
    }
  }
  for (let i = 0; i < points.length - 1; i++) {
    for (let k = 0; k < sides; k++) {
      const a = i * (sides + 1) + k;
      const b = a + sides + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(index);
  return geo;
}

/**
 * Flat leaves, each a pointed blade (base, two shoulders, tip), both faces drawn with the
 * same outward normal: lit like a rounded crown, never dark on the back.
 */
class Leaves {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
  }
  /** A blade from `base` along `dir` (length), `width` across `side`, lit as facing `normal`. */
  add(base, dir, side, length, width, normal, colour) {
    const tip = base.clone().addScaledVector(dir, length);
    const mid = base.clone().addScaledVector(dir, length * 0.38);
    const l = mid.clone().addScaledVector(side, -width / 2);
    const r = mid.clone().addScaledVector(side, width / 2);
    for (const tri of [[base, r, tip], [base, tip, l], [base, tip, r], [base, l, tip]]) {
      for (const v of tri) {
        this.positions.push(v.x, v.y, v.z);
        this.normals.push(normal.x, normal.y, normal.z);
        this.colors.push(colour.r, colour.g, colour.b);
      }
    }
  }
  geometry() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    return geo;
  }
}

/** A canvas texture of fine streaks (bark grain), drawn once per kind. */
const textures = {};
function grain(name, paint) {
  if (textures[name]) return textures[name];
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const g = canvas.getContext('2d');
  paint(g, 128);
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (textures[name] = t);
}

const materials = {};
function material(name, options) {
  return (materials[name] ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, ...options }));
}

function mesh(geometry, mat) {
  const m = new THREE.Mesh(geometry, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// ── Palm ────────────────────────────────────────────────────────────────────

function palmBark() {
  return grain('palm', (g, S) => {
    g.fillStyle = '#b7a58a';
    g.fillRect(0, 0, S, S);
    const rand = seededRandom(5);
    // Ring scars where old fronds fell, a few centimetres apart, each slightly uneven.
    for (let y = 0; y < S; y += 9 + rand() * 4) {
      g.fillStyle = `rgba(70,55,40,${0.35 + rand() * 0.25})`;
      g.fillRect(0, y, S, 2 + rand() * 2);
      g.fillStyle = 'rgba(230,215,190,0.25)';
      g.fillRect(0, y + 3, S, 1);
    }
    // Fine vertical fibres.
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(${rand() < 0.5 ? '60,48,36' : '220,205,180'},${0.08 + rand() * 0.12})`;
      g.fillRect(rand() * S, rand() * S, 1, 4 + rand() * 14);
    }
  });
}

/** A coconut palm about `height` metres tall. */
export function palm(seed, detail, height = 8) {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const group = new THREE.Group();

  // The trunk: leaning, curving back toward upright as it rises, swollen at the foot.
  const lean = 0.12 + rand() * 0.22;
  const heading = rand() * Math.PI * 2;
  const segments = high ? 14 : 7;
  const points = [];
  const radii = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const drift = height * lean * (t - 0.35 * t * t) * 1.2;
    points.push(new THREE.Vector3(Math.cos(heading) * drift, t * height, Math.sin(heading) * drift));
    radii.push(0.17 + 0.16 * Math.pow(1 - t, 6) - 0.03 * t);
  }
  const trunkColour = new THREE.Color('#ffffff');
  const trunk = tube(points, radii, high ? 9 : 5, (t, a, c) => c.copy(trunkColour).multiplyScalar(0.8 + 0.2 * t));
  group.add(mesh(trunk, material('palmBark', { map: palmBark(), roughness: 0.95 })));

  // The crown: 12-18 fronds. Each is a stalk (rachis) arching out and down, with narrow leaflets
  // on both sides, angled forward and up like a feather's barbs (a V when seen end on).
  const top = points[segments];
  const leaves = new Leaves();
  const fronds = high ? 13 + Math.floor(rand() * 5) : 8;
  const green = new THREE.Color('#4f7a33');
  const dry = new THREE.Color('#8c7d45');
  const c = new THREE.Color();
  for (let f = 0; f < fronds; f++) {
    const age = f / fronds; // 0 youngest (upright) … 1 oldest (drooping, yellowing)
    const a = f * 2.39996 + rand() * 0.3; // (the golden angle: fronds spiral round)
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const length = height * (0.42 + rand() * 0.12);
    const rise = 1.1 - age * 1.9; // how far up it starts before arching over
    const steps = high ? 14 : 6;
    let p = top.clone();
    let prev = p.clone();
    for (let s = 1; s <= steps; s++) {
      const u = s / steps;
      p = top.clone().addScaledVector(out, length * u).add(new THREE.Vector3(0, length * (rise * u - 0.55 * u * u * (0.6 + age)), 0));
      const along = p.clone().sub(prev).normalize();
      const side = along.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
      const up = side.clone().cross(along).normalize();
      // Leaflets: longest at the middle of the frond, short at both ends.
      const leafLength = length * 0.36 * Math.sin(Math.PI * Math.min(0.98, u * 0.9 + 0.08));
      c.copy(green).lerp(dry, Math.max(0, age - 0.65) * 1.8 + rand() * 0.1).multiplyScalar(0.85 + rand() * 0.25);
      const normal = up.clone().multiplyScalar(0.6).add(out.clone().multiplyScalar(0.4)).add(new THREE.Vector3(0, 0.5, 0)).normalize();
      const pairs = high ? 3 : 1;
      for (let k = 0; k < pairs; k++) {
        const base = prev.clone().lerp(p, (k + 0.5) / pairs);
        for (const sign of [-1, 1]) {
          // Out to the side, swept toward the tip, raised a little (the V) and drooping at the end.
          const dir = side.clone().multiplyScalar(sign).addScaledVector(along, 0.55).addScaledVector(up, 0.25 - age * 0.35).normalize();
          const across = dir.clone().cross(up).normalize();
          leaves.add(base, dir, across, leafLength * (0.9 + rand() * 0.2), leafLength * (high ? 0.11 : 0.3), normal, c);
        }
      }
      prev = p.clone();
    }
  }
  // A few coconuts tucked under the crown.
  if (high) {
    const nuts = [];
    for (let n = 0; n < 4 + Math.floor(rand() * 4); n++) {
      const a = rand() * Math.PI * 2;
      const g = new THREE.SphereGeometry(0.12 + rand() * 0.03, 7, 5);
      g.translate(top.x + Math.cos(a) * 0.22, top.y - 0.25 - rand() * 0.15, top.z + Math.sin(a) * 0.22);
      const col = new THREE.Color(rand() < 0.6 ? '#5d6b2c' : '#7a5a30');
      const colors = [];
      for (let v = 0; v < g.attributes.position.count; v++) colors.push(col.r, col.g, col.b);
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      g.deleteAttribute('uv');
      nuts.push(g);
    }
    group.add(mesh(mergeGeometries(nuts), material('coconut', { roughness: 0.7 })));
  }
  group.add(mesh(leaves.geometry(), material('palmLeaf', { roughness: 0.75 })));
  return group;
}

// ── Bamboo ──────────────────────────────────────────────────────────────────

function bambooSkin() {
  return grain('bamboo', (g, S) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, S, S);
    const rand = seededRandom(9);
    for (let i = 0; i < 200; i++) {
      g.fillStyle = `rgba(${rand() < 0.5 ? '40,70,20' : '255,255,230'},${0.05 + rand() * 0.08})`;
      g.fillRect(rand() * S, rand() * S, 1 + rand(), 10 + rand() * 30);
    }
  });
}

/** A clump of bamboo culms about `height` metres tall. */
export function bamboo(seed, detail, height = 9) {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const group = new THREE.Group();
  const culms = [];
  const leaves = new Leaves();
  const stems = high ? 9 + Math.floor(rand() * 5) : 6;
  const leafGreen = new THREE.Color('#5a8a35');
  const c = new THREE.Color();
  for (let s = 0; s < stems; s++) {
    const a = rand() * Math.PI * 2;
    const foot = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(rand() * 0.6);
    const h = height * (0.65 + rand() * 0.4);
    const lean = 0.05 + rand() * 0.12; // (leaning outward from the clump, bending further at the top)
    const r = 0.035 + rand() * 0.03;
    const nodes = high ? 12 : 5;
    const points = [];
    const radii = [];
    for (let i = 0; i <= nodes; i++) {
      const t = i / nodes;
      points.push(foot.clone().add(new THREE.Vector3(Math.cos(a) * h * lean * t * t, h * t, Math.sin(a) * h * lean * t * t)));
      radii.push(r * (1 - 0.45 * t));
    }
    const young = rand() < 0.3; // (young culms are a brighter green)
    const skin = new THREE.Color(young ? '#7fae4a' : '#8a9a50');
    culms.push(
      tube(points, radii, high ? 7 : 4, (t, ang, col) => {
        // Pale bands at each node (where t crosses a node): segments read clearly.
        const nodeT = (t * nodes) % 1;
        const band = nodeT < 0.06 || nodeT > 0.97 ? 1.25 : 1;
        col.copy(skin).multiplyScalar(band * (0.85 + 0.15 * Math.cos(ang)));
      }),
    );
    // Leaf sprays on the upper half: a few narrow lance-shaped leaves fanning from each node.
    // Leaf sprays on the upper half: from each node a short twig, then a fan of narrow lance-shaped
    // leaves hanging off it. Together they make the soft, dense foliage bamboo is known for.
    for (let i = Math.floor(nodes * 0.4); i <= nodes; i++) {
      const p = points[Math.min(nodes, i)];
      const sprays = high ? 3 : 2;
      for (let k = 0; k < sprays; k++) {
        const dirA = rand() * Math.PI * 2;
        const twigOut = new THREE.Vector3(Math.cos(dirA), 0.15, Math.sin(dirA)).normalize();
        const twig = p.clone().addScaledVector(twigOut, 0.25 + rand() * 0.35);
        const fan = high ? 7 : 3;
        for (let l = 0; l < fan; l++) {
          const spread = (l / (fan - 1) - 0.5) * 1.6;
          const out = new THREE.Vector3(Math.cos(dirA + spread), -0.35 - rand() * 0.45, Math.sin(dirA + spread)).normalize();
          const side = out.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
          const normal = new THREE.Vector3(out.x * 0.5, 0.85, out.z * 0.5).normalize();
          c.copy(leafGreen).multiplyScalar(0.75 + rand() * 0.4);
          leaves.add(twig.clone().addScaledVector(out, 0.03), out, side, 0.32 + rand() * 0.16, high ? 0.055 : 0.12, normal, c);
        }
      }
    }
  }
  group.add(mesh(mergeGeometries(culms), material('bambooCulm', { map: bambooSkin(), roughness: 0.55 })));
  group.add(mesh(leaves.geometry(), material('bambooLeaf', { roughness: 0.75 })));
  return group;
}

// ── Cactus (saguaro) ────────────────────────────────────────────────────────

/**
 * One rib of a saguaro's skin, a hand's length of it (the picture is tiled once per rib around the
 * stem, and every 24 cm up it): the rib's crest down the middle carrying a row of felted areoles,
 * each with its fan of pale grey spines; waxy, faintly streaked skin falling away into the grooves.
 */
function cactusSkin() {
  return grain('cactus', (g, S) => {
    const across = g.createLinearGradient(0, 0, S, 0);
    across.addColorStop(0, '#d2d2d2'); // (the grooves: slightly dustier; the ribs' own shape shades them)
    across.addColorStop(0.5, '#ffffff');
    across.addColorStop(1, '#d2d2d2');
    g.fillStyle = across;
    g.fillRect(0, 0, S, S);
    let seed = 3;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    // Fine vertical streaks in the wax, and pale scars.
    for (let i = 0; i < 70; i++) {
      g.fillStyle = `rgba(${rand() < 0.5 ? '0,0,0' : '255,255,240'},${0.04 + rand() * 0.05})`;
      g.fillRect(rand() * S, rand() * S, 1, 8 + rand() * 40);
    }
    // From a few steps away the spines read as a pale fuzz along each crest.
    const fuzz = g.createLinearGradient(S / 2 - 14, 0, S / 2 + 14, 0);
    fuzz.addColorStop(0, 'rgba(235,230,215,0)');
    fuzz.addColorStop(0.5, 'rgba(240,235,220,0.8)');
    fuzz.addColorStop(1, 'rgba(235,230,215,0)');
    g.fillStyle = fuzz;
    g.fillRect(S / 2 - 14, 0, 28, S);
    // Areoles down the crest, about 6 cm apart, each a felt pad with spines radiating from it.
    for (let k = 0; k < 4; k++) {
      const x = S / 2 + (rand() - 0.5) * 3;
      const y = (k + 0.5) * (S / 4);
      g.strokeStyle = 'rgba(205,200,185,0.9)';
      g.lineWidth = 1;
      for (let n = 0; n < 9; n++) {
        const a = rand() * Math.PI * 2;
        const len = 7 + rand() * 12;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * len * 0.55, y + Math.sin(a) * len);
        g.stroke();
      }
      g.fillStyle = '#b8a888';
      g.beginPath();
      g.arc(x, y, 3.2, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(90,75,55,0.6)';
      g.beginPath();
      g.arc(x, y + 0.8, 1.6, 0, Math.PI * 2);
      g.fill();
    }
  });
}

/** A saguaro about `height` metres tall: a ribbed column with a few upturned arms. */
export function cactus(seed, detail, height = 4.2) {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const sides = high ? 48 : 16;
  const ribs = { count: high ? 12 : 8, depth: high ? 0.12 : 0.06 };
  const body = new THREE.Color('#a7ac94'); // (dusty grey-green: wax and dust over the green) // (a saguaro's dusty grey-green, not leaf green)
  const shade = (t, a, c) => {
    // The ribs' crests catch the light and carry the spine clusters; the grooves are darker.
    const crest = 0.5 + 0.5 * Math.cos(a * ribs.count);
    c.copy(body).multiplyScalar(0.84 + 0.2 * crest);
    if (t > 0.93) c.lerp(new THREE.Color('#9aa070'), (t - 0.93) * 8); // (a paler crown at the tip)
  };
  const column = (from, path, radius, steps) => {
    const points = [];
    const radii = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      points.push(path(t));
      // Straight sides, then a rounded dome over the last stretch (as wide as the column).
      const dome = radius * 1.0;
      const len = points.length > 1 ? 0 : 0;
      radii.push(radius * (1 - 0.06 * t));
    }
    // The dome: rings of shrinking radius stacked over the top, so the tip is rounded, not pointed.
    const last = points[points.length - 1];
    const prev = points[points.length - 2];
    const axis = last.clone().sub(prev).normalize();
    const rTop = radii[radii.length - 1];
    for (let k = 1; k <= 5; k++) {
      const a = (k / 5) * (Math.PI / 2);
      points.push(last.clone().addScaledVector(axis, Math.sin(a) * rTop * 0.9));
      radii.push(Math.max(0.002, Math.cos(a) * rTop));
    }
    const geo = tube(points, radii, sides, shade, ribs);
    geo.computeVertexNormals(); // (normals from the actual ribbed surface: crests lit, grooves shaded)
    return geo;
  };
  const parts = [];
  const r = 0.26 + rand() * 0.06;
  parts.push(column(null, (t) => new THREE.Vector3(0, t * height, 0), r, high ? 16 : 6));
  const arms = 1 + Math.floor(rand() * 3); // (1-3 arms)
  for (let k = 0; k < arms; k++) {
    const a = rand() * Math.PI * 2;
    const from = height * (0.35 + rand() * 0.25);
    const reach = 0.85 + rand() * 0.35;
    const up = height * (0.25 + rand() * 0.25);
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    // Out from inside the trunk, rising slightly, round a broad elbow (wider than the arm,
    // so its inner side never folds over itself), then straight up. Rings evenly spaced.
    const at = (o, y) => new THREE.Vector3(0, from + y, 0).addScaledVector(dir, o);
    const bend = Math.min(reach * 0.45, 0.5);
    const curve = new THREE.CatmullRomCurve3([
      at(0, -0.12), at(reach * 0.45, 0), at(reach - bend * 0.3, bend * 0.25), at(reach, bend),
      at(reach, Math.max(bend + 0.3, up * 0.6)), at(reach * 0.98, up),
    ], false, 'centripetal');
    const spaced = curve.getSpacedPoints(high ? 30 : 9);
    parts.push(column(null, (t) => spaced[Math.round(t * (spaced.length - 1))].clone(), r * 0.72, spaced.length - 1));
  }
  const group = new THREE.Group();
  // (the skin picture: once per rib round the stem, crest in the middle; every 24 cm up it)
  const skin = cactusSkin().clone(); // (its own copy: the close and far cacti have different rib counts)
  skin.needsUpdate = true;
  skin.repeat.set(ribs.count, 1 / 0.24);
  skin.offset.set(0.5, 0); // (crests fall where u × ribs is whole; the picture's crest is at its middle)
  group.add(mesh(mergeGeometries(parts), material('cactus' + ribs.count, { map: skin, roughness: 0.72 })));
  return group;
}

// ── Small plants ────────────────────────────────────────────────────────────

/** A thin curving strip (a stem or grass-like leaf) from `base`, both faces lit from above. */
function strip(leaves, base, dir, length, width, bend, colourA, colourB, segments) {
  const side = dir.clone().cross(new THREE.Vector3(0, 1, 0));
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  const out = new THREE.Vector3(dir.x, 0, dir.z);
  if (out.lengthSq() < 1e-6) out.copy(side).cross(new THREE.Vector3(0, 1, 0));
  out.normalize();
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  let prev = base.clone();
  let prevW = width;
  for (let s = 1; s <= segments; s++) {
    const t = s / segments;
    const p = base.clone().addScaledVector(dir, length * t).addScaledVector(out, bend * length * t * t).addScaledVector(up, -bend * length * 0.35 * t * t * t);
    const w = width * (1 - t * 0.85);
    c.copy(colourA).lerp(colourB, t);
    const quad = [prev.clone().addScaledVector(side, -prevW / 2), prev.clone().addScaledVector(side, prevW / 2), p.clone().addScaledVector(side, w / 2), p.clone().addScaledVector(side, -w / 2)];
    for (const tri of [[0, 1, 2], [0, 2, 3], [0, 2, 1], [0, 3, 2]]) {
      for (const k of tri) {
        leaves.positions.push(quad[k].x, quad[k].y, quad[k].z);
        leaves.normals.push(0, 1, 0);
        leaves.colors.push(c.r, c.g, c.b);
      }
    }
    prev = p;
    prevW = w;
  }
  return prev;
}

/** A wild flower: a thin stem with a couple of leaves, and a head of petals round a centre. */
export function flower(seed, detail, petalColour = '#f2ede2', centreColour = '#e8c040') {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const leaves = new Leaves();
  const stemGreen = new THREE.Color('#4a7a33');
  const stemTip = new THREE.Color('#6a9443');
  const petal = new THREE.Color(petalColour);
  const centre = new THREE.Color(centreColour);
  const heads = 2 + Math.floor(rand() * 3);
  for (let h = 0; h < heads; h++) {
    const a = rand() * Math.PI * 2;
    const base = new THREE.Vector3(Math.cos(a) * 0.04, 0, Math.sin(a) * 0.04);
    const dir = new THREE.Vector3(Math.cos(a) * 0.15, 1, Math.sin(a) * 0.15).normalize();
    const height = 0.3 + rand() * 0.18;
    const top = strip(leaves, base, dir, height, 0.012, 0.1, stemGreen, stemTip, high ? 4 : 2);
    // Two leaves low on the stem.
    for (let l = 0; l < (high ? 2 : 1); l++) {
      const la = a + Math.PI * l + rand();
      strip(leaves, base.clone().add(new THREE.Vector3(0, 0.03, 0)), new THREE.Vector3(Math.cos(la), 0.9, Math.sin(la)).normalize(), 0.15, 0.03, 0.6, stemGreen, stemTip, 2);
    }
    // The head: petals radiating from the centre, tilted up toward the sky.
    const petals = high ? 8 + Math.floor(rand() * 5) : 5;
    // (heads turn outward and up, toward the light, as daisies do)
    const tilt = new THREE.Vector3(Math.cos(a) * 0.9, 1, Math.sin(a) * 0.9).normalize();
    const ref = Math.abs(tilt.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = tilt.clone().cross(ref).normalize();
    const v = tilt.clone().cross(u).normalize();
    const radius = 0.06 + rand() * 0.025;
    const c = new THREE.Color();
    for (let k = 0; k < petals; k++) {
      const pa = (k / petals) * Math.PI * 2;
      const out = u.clone().multiplyScalar(Math.cos(pa)).addScaledVector(v, Math.sin(pa)).addScaledVector(tilt, 0.15).normalize();
      const across = out.clone().cross(tilt).normalize();
      c.copy(petal).multiplyScalar(0.88 + rand() * 0.2);
      leaves.add(top, out, across, radius, radius * 0.55, tilt, c);
    }
    // The centre (a small raised disc).
    for (let k = 0; k < 6; k++) {
      const pa = (k / 6) * Math.PI * 2;
      const out = u.clone().multiplyScalar(Math.cos(pa)).addScaledVector(v, Math.sin(pa));
      leaves.add(top.clone().addScaledVector(tilt, 0.008), out, out.clone().cross(tilt).normalize(), radius * 0.32, radius * 0.35, tilt, centre);
    }
  }
  const group = new THREE.Group();
  const m = mesh(leaves.geometry(), material('flower', { roughness: 0.8 }));
  m.castShadow = false;
  group.add(m);
  return group;
}

/** Reeds: a dense tuft of tall flat leaves, a few with brown cattail heads. */
export function reed(seed, detail) {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const leaves = new Leaves();
  const dark = new THREE.Color('#41622f');
  const light = new THREE.Color('#a9b56f');
  const blades = high ? 16 : 7;
  for (let i = 0; i < blades; i++) {
    const a = rand() * Math.PI * 2;
    const r = rand() * 0.12;
    const base = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
    const dir = new THREE.Vector3(Math.cos(a) * 0.18, 1, Math.sin(a) * 0.18).normalize();
    strip(leaves, base, dir, 1.1 + rand() * 0.8, high ? 0.035 : 0.06, 0.15 + rand() * 0.35, dark, light, high ? 5 : 2);
  }
  // Cattails: a stiff stem with a velvety brown head and a thin spike above it.
  const parts = [];
  const brown = new THREE.Color('#5a3d26');
  for (let k = 0; k < (high ? 3 : 1); k++) {
    const a = rand() * Math.PI * 2;
    const x = Math.cos(a) * 0.06;
    const z = Math.sin(a) * 0.06;
    const h = 1.5 + rand() * 0.4;
    const stem = new THREE.CylinderGeometry(0.008, 0.012, h, 4);
    stem.translate(x, h / 2, z);
    const head = new THREE.CapsuleGeometry(0.03, 0.22, 2, high ? 8 : 4);
    head.translate(x, h + 0.1, z);
    const spike = new THREE.CylinderGeometry(0.002, 0.005, 0.18, 3);
    spike.translate(x, h + 0.32, z);
    for (const [g, col] of [[stem, new THREE.Color('#5b7a3a')], [head, brown], [spike, new THREE.Color('#8a7a55')]]) {
      g.deleteAttribute('uv');
      const ng = g.index ? g.toNonIndexed() : g;
      ng.setAttribute('color', new THREE.Float32BufferAttribute(new Array(ng.attributes.position.count).fill([col.r, col.g, col.b]).flat(), 3));
      parts.push(ng);
    }
  }
  const group = new THREE.Group();
  const leafMesh = mesh(leaves.geometry(), material('reedLeaf', { roughness: 0.8 }));
  leafMesh.castShadow = false;
  group.add(leafMesh);
  group.add(mesh(mergeGeometries(parts), material('reedHead', { roughness: 0.95 })));
  return group;
}

/** Heather: a low dome of fine woody twigs, crowded with tiny flowers at the tips. */
export function heather(seed, detail, flowerColour = '#a26fbf') {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const leaves = new Leaves();
  const twig = new THREE.Color('#4e4a32');
  const green = new THREE.Color('#5e6d3e');
  const bloom = new THREE.Color(flowerColour);
  const count = high ? 46 : 16;
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 0.35;
    const base = new THREE.Vector3(Math.cos(a) * r * 0.4, 0, Math.sin(a) * r * 0.4);
    const dir = new THREE.Vector3(Math.cos(a) * r * 2, 1, Math.sin(a) * r * 2).normalize();
    const length = 0.35 + rand() * 0.25 - r * 0.4; // (a dome: taller in the middle)
    // Woody below, green higher up, flowering along the top third.
    const tip = strip(leaves, base, dir, length * 0.7, high ? 0.02 : 0.045, 0.2, twig, green, 2);
    const c = bloom.clone().multiplyScalar(0.8 + rand() * 0.35);
    strip(leaves, tip, dir, length * 0.3, high ? 0.04 : 0.07, 0.1, c, c.clone().multiplyScalar(1.15), high ? 2 : 1);
  }
  const group = new THREE.Group();
  group.add(mesh(leaves.geometry(), material('heather', { roughness: 0.9 })));
  return group;
}

/** How strongly glowing gills shine (main.js: faint by day, full at night). Shared by every copy of their material. */
export const gillGlow = { value: 0.04 };

/** A mushroom: a pale stalk with a ring, a rounded cap with a flared rim, and glowing gills beneath. */
export function mushroom(seed, detail, capColour = '#7b5ba8', glow = '#7fe3ff', size = 1) {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const sides = (high ? 16 : 7) * (size > 3 ? 3 : 1); // (giant ones need a rounder outline)
  const capH = 0.11 * size;
  const capR = (0.2 + rand() * 0.06) * size;
  const stalkH = (0.32 + rand() * 0.1) * size;
  const lean = (rand() - 0.5) * 0.12;
  // The stalk: a lathe, a little bulbous at the foot.
  const stalkPts = [];
  const rings = size > 3 ? 4 : 1; // (giant ones: small triangles, so their shading stays smooth)
  for (let i = 0; i <= 6 * rings; i++) {
    const t = i / (6 * rings);
    stalkPts.push(new THREE.Vector2((0.045 + 0.03 * Math.pow(1 - t, 3)) * size, t * stalkH));
  }
  const stalk = new THREE.LatheGeometry(stalkPts, sides);
  // The cap: a dome whose rim curls slightly under.
  const capPts = [];
  for (let i = 0; i <= 10 * rings; i++) {
    const t = i / (10 * rings);
    const a = t * Math.PI * 0.55;
    capPts.push(new THREE.Vector2(Math.sin(a) * capR * (1 - 0.06 * t * t), stalkH + Math.cos(a) * capH - capH * 0.35 * t * t * t));
  }
  capPts.reverse();
  const cap = new THREE.LatheGeometry(capPts, sides);
  const pale = new THREE.Color('#e6e0d0');
  const capC = new THREE.Color(capColour);
  const paint = (g, fn) => {
    g.deleteAttribute('uv');
    const ng = g.toNonIndexed();
    const p = ng.attributes.position;
    const cols = [];
    const c = new THREE.Color();
    for (let i = 0; i < p.count; i++) {
      fn(p.getX(i), p.getY(i), p.getZ(i), c);
      cols.push(c.r, c.g, c.b);
    }
    ng.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    return ng;
  };
  const stalkP = paint(stalk, (x, y, z, c) => c.copy(pale).multiplyScalar(0.8 + 0.2 * (y / stalkH)));
  // Cap: darker at the crown, paler toward the rim, with a few pale flecks.
  const capP = paint(cap, (x, y, z, c) => {
    const r = Math.hypot(x, z) / capR;
    // (fine radial fibres and soft mottling in the skin, and scattered pale scales)
    const ang = Math.atan2(z, x);
    const fibre = 0.92 + 0.08 * Math.sin(ang * 70 + Math.sin(ang * 7) * 3) * Math.sin(r * 9);
    const mottle = 0.9 + 0.2 * Math.sin(x * 13 / size + 1.3) * Math.sin(z * 11 / size + 0.4) * Math.sin(y * 17 / size);
    c.copy(capC).lerp(pale, r * r * 0.35).multiplyScalar((0.8 + 0.3 * r) * fibre * mottle);
    if (high && Math.sin(x * 90 / Math.sqrt(size)) * Math.sin(z * 83 / Math.sqrt(size)) > 0.9) c.lerp(pale, 0.55);
  });
  const body = mergeGeometries([stalkP, capP]);
  body.rotateZ(lean);
  body.computeVertexNormals();
  const group = new THREE.Group();
  group.add(mesh(body, material('mushroomBody', { roughness: 0.6, shadowSide: THREE.DoubleSide }))); // (the cap is a shell: both faces cast, so its shadow is solid)
  // Gills: a glowing ring of fine radial lines under the cap (their own material, so they glow at night).
  // (pale gills by day; their faint glow only shows as the light fails: main.js turns it up at night)
  const gillMat = (materials['gills' + glow] ??= (() => {
    const m = new THREE.MeshStandardMaterial({ color: '#b9b0a2', emissive: glow, emissiveIntensity: 1, side: THREE.DoubleSide, roughness: 0.9 });
    m.onBeforeCompile = (shader) => {
      applyAtmosphere(shader);
      shader.uniforms.uGillGlow = gillGlow;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uGillGlow;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= uGillGlow;');
    };
    m.customProgramCacheKey = () => 'gills';
    return m;
  })());
  const gills = new THREE.RingGeometry(0.05 * size, capR * 0.94, high ? 32 : 10, 1);
  gills.rotateX(Math.PI / 2);
  gills.translate(0, stalkH + 0.005, 0);
  gills.rotateZ(lean);
  const g = new THREE.Mesh(gills, gillMat);
  group.add(g);
  return group;
}

// ── Small props: crystals, coral, starfish, basalt ──────────────────────────

/** Colours every vertex of a geometry by `fn(x, y, z, colour)` and drops its uvs. */
function paintGeo(g, fn) {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng.attributes.uv) ng.deleteAttribute('uv');
  const p = ng.attributes.position;
  const cols = [];
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    fn(p.getX(i), p.getY(i), p.getZ(i), c);
    cols.push(c.r, c.g, c.b);
  }
  ng.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  return ng;
}

/** A hexagonal prism with a pointed six-faced tip, standing on the origin along +y, `h` tall. */
function prism(r, h, tip = 0.28) {
  const body = new THREE.CylinderGeometry(r, r * 1.04, h * (1 - tip), 6, 1, true);
  body.translate(0, (h * (1 - tip)) / 2, 0);
  const point = new THREE.ConeGeometry(r, h * tip, 6, 1, true);
  point.translate(0, h * (1 - tip) + (h * tip) / 2, 0);
  return [body, point];
}

/** A cluster of quartz-like crystals: hexagonal prisms with pointed tips fanning out of the rock. */
export function crystal(seed, detail, colour = '#b58cf0', glow = '#8a4fd8') {
  const rand = seededRandom(seed);
  const parts = [];
  const base = new THREE.Color(colour);
  const n = 5 + Math.floor(rand() * 5);
  for (let i = 0; i < n; i++) {
    const h = (i === 0 ? 1.5 : 0.4 + rand() * 1.0);
    const r = h * (0.1 + rand() * 0.05);
    const tilt = i === 0 ? rand() * 0.15 : 0.25 + rand() * 0.5;
    const turn = rand() * Math.PI * 2;
    for (const g of prism(r, h)) {
      g.rotateX(tilt);
      g.rotateY(turn);
      g.translate((rand() - 0.5) * 0.25, -0.05, (rand() - 0.5) * 0.25);
      // Clear toward the tip, milky toward the root (as real quartz grows).
      parts.push(paintGeo(g, (x, y, z, c) => c.copy(base).multiplyScalar(0.7 + 0.5 * Math.min(1, y / 1.4))));
    }
  }
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  const m = (materials['crystal' + colour] ??= new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.08, metalness: 0, transmission: 0.35, thickness: 0.4, ior: 1.54, clearcoat: 1, emissive: glow, emissiveIntensity: 0.35, flatShading: true }));
  const group = new THREE.Group();
  group.add(mesh(geo, m));
  return group;
}

/** Branching coral: stubby tapering arms that fork as they grow, rough-tipped. */
export function coral(seed, detail, colour = '#e8705a') {
  const rand = seededRandom(seed);
  const high = detail === 'high';
  const parts = [];
  const tint = new THREE.Color(colour);
  const pale = tint.clone().lerp(new THREE.Color('#fff2e0'), 0.45);
  const grow = (p, dir, len, r, depth) => {
    const end = p.clone().addScaledVector(dir, len);
    const g = new THREE.CylinderGeometry(r * 0.7, r, len, high ? 7 : 4, 1, true);
    g.translate(0, len / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    g.translate(p.x, p.y, p.z);
    parts.push(paintGeo(g, (x, y, z, c) => c.copy(tint).lerp(pale, Math.min(1, depth / 3 + 0.2))));
    if (depth >= (high ? 3 : 2) || r < 0.012) {
      const tip = new THREE.SphereGeometry(r * 0.8, high ? 6 : 4, 3);
      tip.translate(end.x, end.y, end.z);
      parts.push(paintGeo(tip, (x, y, z, c) => c.copy(pale)));
      return;
    }
    const forks = 2 + (rand() < 0.4 ? 1 : 0);
    for (let k = 0; k < forks; k++) {
      const d = dir.clone().add(new THREE.Vector3(rand() - 0.5, 0.3, rand() - 0.5).multiplyScalar(0.9)).normalize();
      grow(end, d, len * (0.6 + rand() * 0.25), r * 0.72, depth + 1);
    }
  };
  // A low, bushy head of many arms (as staghorn and finger corals grow).
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + rand();
    const foot = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(rand() * 0.12);
    grow(foot, new THREE.Vector3(Math.cos(a) * 0.8, 1, Math.sin(a) * 0.8).normalize(), 0.12 + rand() * 0.06, 0.05, 0);
  }
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  const group = new THREE.Group();
  group.add(mesh(geo, material('coral', { roughness: 0.95 })));
  return group;
}

/** A starfish: five tapering, gently arched arms, knobbly on top. */
export function starfish(seed, detail, colour = '#e0703a') {
  const rand = seededRandom(seed);
  const tint = new THREE.Color(colour);
  const geo = new THREE.CircleGeometry(1, 60, 0, Math.PI * 2);
  // Push the disc's rim out into five arms, raise the middle, curl the tips.
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const a = Math.atan2(y, x);
    const d = Math.hypot(x, y);
    const arm = Math.pow(Math.abs(Math.cos((a * 5) / 2)), 3); // 1 along an arm, 0 between
    const reach = 0.05 + 0.12 * arm;
    p.setXYZ(i, Math.cos(a) * d * reach, Math.sin(a) * d * reach, 0);
  }
  geo.rotateX(-Math.PI / 2);
  const top = paintGeo(geo, (x, y, z, c) => c.copy(tint).multiplyScalar(0.85 + 0.25 * Math.sin(x * 140) * Math.sin(z * 140)));
  const tp = top.attributes.position;
  for (let i = 0; i < tp.count; i++) {
    const d = Math.hypot(tp.getX(i), tp.getZ(i));
    tp.setY(i, 0.025 * Math.max(0, 1 - d / 0.17) + 0.004 * Math.sin(tp.getX(i) * 150) * Math.sin(tp.getZ(i) * 150) + 0.006);
  }
  top.computeVertexNormals();
  const m = mesh(top, material('starfish', { roughness: 0.85, side: THREE.DoubleSide }));
  m.castShadow = false;
  const group = new THREE.Group();
  group.rotation.y = rand() * Math.PI * 2;
  group.add(m);
  return group;
}

/** A small clump of six-sided basalt columns, crisp-edged, dark grey, their tops broken at a slant. */
export function basalt(seed, detail) {
  const rand = seededRandom(seed);
  const parts = [];
  const grey = new THREE.Color('#4a4d55');
  const R = 0.28;
  for (let i = 0; i < 7; i++) {
    const a = i * 2.4;
    const d = i ? R * 1.75 * (1 + (i > 3 ? 0.2 : 0)) : 0;
    const h = 2.4 * (0.4 + 0.6 * rand()) * (1 - d * 0.4);
    const g = new THREE.CylinderGeometry(R * 0.97, R, h, 6, 2);
    const gp = g.attributes.position;
    const slant = (rand() - 0.5) * 0.6;
    for (let k = 0; k < gp.count; k++) if (gp.getY(k) > h / 2 - 0.01) gp.setY(k, gp.getY(k) + gp.getX(k) * slant);
    g.rotateY(Math.PI / 6);
    g.translate(Math.cos(a) * d, h / 2 - 0.1, Math.sin(a) * d);
    const shade = 0.8 + rand() * 0.35;
    parts.push(paintGeo(g, (x, y, z, c) => c.copy(grey).multiplyScalar(shade)));
  }
  const geo = mergeGeometries(parts);
  geo.computeVertexNormals();
  const group = new THREE.Group();
  group.add(mesh(geo, material('basaltSmall', { roughness: 0.85, flatShading: true })));
  return group;
}

/** The builders, by asset name (realTrees.js looks here first). */
export const PLANT_BUILDERS = { palm, bamboo, cactus, flower, reed, heather, mushroom, crystal, coral, starfish, basalt };
