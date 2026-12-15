// Realistic camp furniture, built in code: canvas tents, lanterns on posts,
// signposts, log seats and campfires. Wood and bark get their grain from small
// painted textures; everything keeps the sizes and names (e.g. the campfire's
// 'flame' meshes, which campfire.js flickers) of the shapes it replaces.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { seededRandom } from './noise.js';
import { nightGlowMaterials } from '../placeholders.js';

// ── Textures ────────────────────────────────────────────────────────────────
const textures = {};
function painted(name, w, h, paint) {
  if (textures[name]) return textures[name];
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext('2d'), w, h, seededRandom(name.length * 97));
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return (textures[name] = t);
}

/** Weathered planks: long grain lines and a few knots, greyed by the weather. */
const woodGrain = () =>
  painted('wood', 64, 256, (g, w, h, rand) => {
    g.fillStyle = '#8a6d50';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) {
      const x = rand() * w;
      g.strokeStyle = `rgba(${rand() < 0.5 ? '50,35,22' : '170,150,125'},${0.12 + rand() * 0.2})`;
      g.lineWidth = 0.6 + rand() * 1.4;
      g.beginPath();
      g.moveTo(x, 0);
      g.bezierCurveTo(x + (rand() - 0.5) * 8, h * 0.3, x + (rand() - 0.5) * 8, h * 0.7, x + (rand() - 0.5) * 6, h);
      g.stroke();
    }
    for (let k = 0; k < 2; k++) {
      const x = rand() * w;
      const y = rand() * h;
      g.fillStyle = 'rgba(45,30,18,0.55)';
      g.beginPath();
      g.ellipse(x, y, 2.5, 6, 0, 0, Math.PI * 2);
      g.fill();
    }
  });

/** Bark: rough vertical ridges and furrows. */
const barkGrain = () =>
  painted('bark', 128, 128, (g, w, h, rand) => {
    g.fillStyle = '#5a4433';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 140; i++) {
      const x = rand() * w;
      const y = rand() * h;
      g.fillStyle = `rgba(${rand() < 0.5 ? '30,22,15' : '130,110,90'},${0.25 + rand() * 0.3})`;
      g.fillRect(x, y, 1 + rand() * 3, 10 + rand() * 40);
    }
  });

/** End grain of a sawn log: growth rings round a darker heart, cracked. */
const endGrain = () =>
  painted('rings', 128, 128, (g, w, h, rand) => {
    g.fillStyle = '#c8a578';
    g.fillRect(0, 0, w, h);
    for (let r = 60; r > 2; r -= 2 + rand() * 3) {
      g.strokeStyle = `rgba(120,85,50,${0.3 + rand() * 0.3})`;
      g.lineWidth = 1;
      g.beginPath();
      g.arc(64 + rand() * 2, 64 + rand() * 2, r, 0, Math.PI * 2);
      g.stroke();
    }
    g.strokeStyle = 'rgba(60,40,22,0.6)';
    g.beginPath();
    g.moveTo(64, 64);
    g.lineTo(64 + 40 * Math.cos(rand() * 6), 64 + 40 * Math.sin(rand() * 6));
    g.stroke();
  });

/** Canvas cloth: a faint weave and stains toward the hem. */
const canvasCloth = () =>
  painted('cloth', 128, 128, (g, w, h, rand) => {
    g.fillStyle = '#d4c3a0';
    g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) {
      g.fillStyle = `rgba(120,100,70,${0.04 + rand() * 0.04})`;
      g.fillRect(0, y, w, 1);
    }
    for (let x = 0; x < w; x += 2) {
      g.fillStyle = `rgba(255,250,235,${0.03 + rand() * 0.03})`;
      g.fillRect(x, 0, 1, h);
    }
    // Seams where the panels are stitched, and the reinforced hem.
    for (const y of [h * 0.33, h * 0.66]) {
      g.fillStyle = 'rgba(110,90,60,0.35)';
      g.fillRect(0, y, w, 2);
    }
    g.fillStyle = 'rgba(95,80,55,0.6)';
    g.fillRect(0, h - 6, w, 6);
    const grad = g.createLinearGradient(0, h * 0.6, 0, h);
    grad.addColorStop(0, 'rgba(90,70,45,0)');
    grad.addColorStop(1, 'rgba(90,70,45,0.35)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
  });

const mats = {};
const wood = () => (mats.wood ??= new THREE.MeshStandardMaterial({ map: woodGrain(), roughness: 0.9 }));
const bark = () => (mats.bark ??= new THREE.MeshStandardMaterial({ map: barkGrain(), roughness: 0.95 }));
const rings = () => (mats.rings ??= new THREE.MeshStandardMaterial({ map: endGrain(), roughness: 0.85 }));
const iron = () => (mats.iron ??= new THREE.MeshStandardMaterial({ color: '#2b2a28', roughness: 0.55, metalness: 0.6 }));
const stone = () => (mats.stone ??= new THREE.MeshStandardMaterial({ color: '#7a756e', roughness: 0.95, flatShading: true }));
const charred = () => (mats.char ??= new THREE.MeshStandardMaterial({ color: '#1d1714', roughness: 1 }));

function add(group, geometry, material, castShadow = true) {
  const m = new THREE.Mesh(geometry, material);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

/** A round log `length` long along x: bark round the sides, sawn rings on the ends. */
function log(length, radius, seed) {
  const rand = seededRandom(seed);
  const side = new THREE.CylinderGeometry(radius * (0.95 + rand() * 0.08), radius, length, 14, 4, true);
  const p = side.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getX(i));
    const bump = 1 + 0.05 * Math.sin(a * 7 + p.getY(i) * 3) + 0.03 * Math.sin(a * 13);
    p.setX(i, p.getX(i) * bump);
    p.setZ(i, p.getZ(i) * bump);
  }
  side.computeVertexNormals();
  const ends = [];
  for (const s of [-1, 1]) {
    const e = new THREE.CircleGeometry(radius * 0.97, 14);
    e.rotateX(s * -Math.PI / 2);
    e.translate(0, (s * length) / 2, 0);
    ends.push(e);
  }
  side.rotateZ(Math.PI / 2);
  const endGeo = mergeGeometries(ends);
  endGeo.rotateZ(Math.PI / 2);
  return { side, ends: endGeo };
}

// ── The pieces ──────────────────────────────────────────────────────────────

/** A ridge tent of canvas: two A-frame poles, sagging sides pegged out, guy ropes, a tied-back door. */
export function tent() {
  const g = new THREE.Group();
  const L = 2.2; // length (along z)
  const W = 2.0; // width at the ground
  const H = 1.25; // ridge height
  // The canvas: a grid draped from the ridge to the ground on both sides, sagging between the poles.
  const seg = 12;
  const positions = [];
  const uvs = [];
  const index = [];
  for (const side of [-1, 1]) {
    const start = positions.length / 3;
    for (let j = 0; j <= seg; j++) {
      const u = j / seg; // along the ridge
      for (let i = 0; i <= 6; i++) {
        const v = i / 6; // ridge (0) to ground (1)
        const sag = 0.1 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        positions.push(side * (W / 2) * v * (1 - sag * 0.8), H * (1 - v) - sag * 0.6, (u - 0.5) * L);
        uvs.push(u * 2, v);
      }
    }
    for (let j = 0; j < seg; j++) {
      for (let i = 0; i < 6; i++) {
        const a = start + j * 7 + i;
        const b = a + 7;
        if (side > 0) index.push(a, a + 1, b, a + 1, b + 1, b);
        else index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  // The back wall (a triangle), and the front with its door flaps tied back.
  const back = positions.length / 3;
  positions.push(0, H, -L / 2, -W / 2, 0, -L / 2, W / 2, 0, -L / 2);
  uvs.push(0.5, 0, 0, 1, 1, 1);
  index.push(back, back + 1, back + 2, back, back + 2, back + 1);
  const flap = positions.length / 3;
  for (const s of [-1, 1]) {
    positions.push(0, H, L / 2, s * W * 0.5, 0, L / 2, s * W * 0.32, 0.05, L / 2 + 0.12);
    uvs.push(0.5, 0, 1, 1, 0.8, 1);
  }
  index.push(flap, flap + 1, flap + 2, flap, flap + 2, flap + 1, flap + 3, flap + 4, flap + 5, flap + 3, flap + 5, flap + 4);
  const cloth = new THREE.BufferGeometry();
  cloth.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  cloth.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  cloth.setIndex(index);
  cloth.computeVertexNormals();
  add(g, cloth, (mats.cloth ??= new THREE.MeshStandardMaterial({ map: canvasCloth(), roughness: 0.95, side: THREE.DoubleSide })));
  // Poles at each end and the ridge, guy ropes out to pegs.
  const poles = [];
  for (const z of [-L / 2 - 0.02, L / 2 + 0.02]) {
    const pole = new THREE.CylinderGeometry(0.02, 0.025, H + 0.15, 6);
    pole.translate(0, (H + 0.15) / 2, z);
    poles.push(pole);
  }
  add(g, mergeGeometries(poles), wood());
  // The ridge pole along the top, showing through the canvas line.
  const ridge = new THREE.CylinderGeometry(0.022, 0.022, L + 0.12, 6);
  ridge.rotateX(Math.PI / 2);
  ridge.translate(0, H + 0.015, 0);
  add(g, ridge, wood());
  // A groundsheet edging out from under the canvas, and the dark interior seen through the door.
  const sheet = new THREE.PlaneGeometry(W + 0.2, L + 0.15);
  sheet.rotateX(-Math.PI / 2);
  sheet.translate(0, 0.012, 0);
  add(g, sheet, (mats.sheet ??= new THREE.MeshStandardMaterial({ color: '#5b5a44', roughness: 1 })), false);
  const shadowInside = new THREE.BufferGeometry();
  shadowInside.setAttribute('position', new THREE.Float32BufferAttribute([0, H - 0.05, L / 2 - 0.05, -W * 0.3, 0.02, L / 2 - 0.05, W * 0.3, 0.02, L / 2 - 0.05], 3));
  shadowInside.computeVertexNormals();
  add(g, shadowInside, (mats.inside ??= new THREE.MeshBasicMaterial({ color: '#1e1a14', side: THREE.DoubleSide })), false);
  const ropes = [];
  for (const z of [-1, 1]) {
    const from = new THREE.Vector3(0, H + 0.1, z * (L / 2 + 0.02));
    const to = new THREE.Vector3(0, 0, z * (L / 2 + 1.1));
    const len = from.distanceTo(to);
    const rope = new THREE.CylinderGeometry(0.006, 0.006, len, 3);
    rope.translate(0, len / 2, 0);
    rope.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()));
    rope.translate(from.x, from.y, from.z);
    ropes.push(rope);
    const peg = new THREE.CylinderGeometry(0.015, 0.008, 0.25, 4);
    peg.translate(to.x, 0.05, to.z);
    ropes.push(peg);
  }
  add(g, mergeGeometries(ropes.map((r) => r.toNonIndexed())), (mats.rope ??= new THREE.MeshStandardMaterial({ color: '#b59f78', roughness: 1 })), false);
  return g;
}

/** A lantern on a wooden post: an iron frame, four glowing panes, a vented cap and a hanging ring. */
export function lantern() {
  const g = new THREE.Group();
  const post = new THREE.BoxGeometry(0.12, 2.25, 0.12);
  post.translate(0, 1.125, 0);
  add(g, post, wood());
  // The arm it hangs from, and the hook.
  const arm = new THREE.BoxGeometry(0.42, 0.07, 0.07);
  arm.translate(0.18, 2.2, 0);
  add(g, arm, wood());
  const hx = 0.34;
  const ring = new THREE.TorusGeometry(0.035, 0.006, 4, 10);
  ring.translate(hx, 2.13, 0);
  const frame = [ring];
  // The box: four corner rods, a base and a pyramid cap.
  const top = 2.08;
  const bottom = 1.8;
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const rod = new THREE.CylinderGeometry(0.008, 0.008, top - bottom, 4);
    rod.translate(hx + x * 0.075, (top + bottom) / 2, z * 0.075);
    frame.push(rod);
  }
  const base = new THREE.BoxGeometry(0.18, 0.025, 0.18);
  base.translate(hx, bottom, 0);
  const cap = new THREE.ConeGeometry(0.14, 0.1, 4);
  cap.rotateY(Math.PI / 4);
  cap.translate(hx, top + 0.05, 0);
  frame.push(base, cap);
  add(g, mergeGeometries(frame.map((f) => f.toNonIndexed())), iron());
  // The panes: warm glass lit from within (glows at night; see main.js).
  const glow = new THREE.MeshStandardMaterial({ color: '#3a2c18', emissive: '#ffc878', emissiveIntensity: 1, roughness: 0.3, transparent: true, opacity: 0.92 });
  nightGlowMaterials.push(glow);
  const glass = new THREE.BoxGeometry(0.14, top - bottom - 0.02, 0.14);
  glass.translate(hx, (top + bottom) / 2, 0);
  add(g, glass, glow, false);
  return g;
}

/** A signpost: a weathered square post and two arrow-ended boards pointing different ways. */
export function signpost() {
  const g = new THREE.Group();
  const post = new THREE.BoxGeometry(0.11, 2.1, 0.11);
  post.translate(0, 1.05, 0);
  const cap = new THREE.ConeGeometry(0.09, 0.08, 4);
  cap.rotateY(Math.PI / 4);
  cap.translate(0, 2.14, 0);
  const parts = [post, cap];
  const board = (len, y, yaw) => {
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.09);
    shape.lineTo(len - 0.12, -0.09);
    shape.lineTo(len, 0);
    shape.lineTo(len - 0.12, 0.09);
    shape.lineTo(0, 0.09);
    shape.closePath();
    const b = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1 });
    b.translate(0.04, 0, -0.0175);
    b.rotateZ((yaw * 0.04) % 0.06); // (hung a little crooked)
    b.rotateY(yaw);
    b.translate(0, y, 0);
    return b;
  };
  parts.push(board(0.85, 1.8, 0), board(0.75, 1.5, 1.2 + Math.PI));
  add(g, mergeGeometries(parts.map((p) => p.toNonIndexed())), wood());
  return g;
}

/** A log seat: a sawn log lying on the ground, bark on, rings showing at the ends. */
export function logSeat() {
  const g = new THREE.Group();
  const { side, ends } = log(1.5, 0.21, 3);
  side.translate(0, 0.19, 0);
  ends.translate(0, 0.19, 0);
  add(g, side, bark());
  add(g, ends, rings());
  return g;
}

/** A campfire: a ring of fire-blackened stones, split logs leaned together, glowing coals and flames. */
export function campfire() {
  const g = new THREE.Group();
  const rand = seededRandom(11);
  // Stones: rough, each a little different, blackened on the inner side.
  const stones = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const s = new THREE.IcosahedronGeometry(0.16 + rand() * 0.05, 1);
    const p = s.attributes.position;
    // (lumpy by where each corner is, so corners shared by several faces move together: no cracks)
    const sx = 1 + (rand() - 0.5) * 0.3;
    const sz = 1 + (rand() - 0.5) * 0.3;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k);
      const y = p.getY(k);
      const z = p.getZ(k);
      const lump = 1 + 0.12 * Math.sin(x * 31 + i) * Math.sin(z * 27 + y * 19);
      p.setXYZ(k, x * sx * lump, y * 0.7 * lump, z * sz * lump);
    }
    s.translate(Math.cos(a) * 0.64, 0.07, Math.sin(a) * 0.64);
    stones.push(s);
  }
  const stoneGeo = mergeGeometries(stones);
  stoneGeo.computeVertexNormals();
  add(g, stoneGeo, stone());
  // Logs: leaned together in a cone, charred toward the fire.
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const { side } = log(0.75, 0.05 + rand() * 0.015, 20 + i);
    side.rotateZ(Math.PI / 2); // (back to standing along y)
    side.translate(0, 0.375, 0);
    side.rotateX(-0.95); // (tops leaning in over the fire)
    side.rotateY(-a + Math.PI / 2);
    side.translate(Math.cos(a) * 0.32, 0, Math.sin(a) * 0.32);
    add(g, side, i % 2 ? bark() : charred());
  }
  // A bed of glowing coals and ash.
  const coals = new THREE.CircleGeometry(0.42, 20);
  coals.rotateX(-Math.PI / 2);
  coals.translate(0, 0.02, 0);
  const coal = new THREE.MeshStandardMaterial({ color: '#1a120d', emissive: '#ff5a1a', emissiveIntensity: 1.4, roughness: 1 });
  add(g, coals, coal, false);
  // Flames: soft tongues of fire (campfire.js flickers anything named 'flame').
  const outer = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ff7a1c', emissiveIntensity: 3.2, transparent: true, opacity: 0.85, depthWrite: false });
  const inner = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffd27a', emissiveIntensity: 5, transparent: true, opacity: 0.9, depthWrite: false });
  const tongue = (r, h, twist) => {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      pts.push(new THREE.Vector2(r * Math.sin(Math.PI * Math.pow(t, 0.6)) * (1 - t * 0.85), t * h));
    }
    const geo = new THREE.LatheGeometry(pts, 10);
    const p = geo.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k) / h;
      p.setX(k, p.getX(k) + Math.sin(y * 5 + twist) * 0.04 * y);
    }
    geo.computeVertexNormals();
    return geo;
  };
  for (const [geo, material, x, z] of [[tongue(0.26, 0.8, 0), outer, 0, 0], [tongue(0.12, 0.55, 2), outer, 0.12, -0.06], [tongue(0.13, 0.5, 1), inner, 0, 0]]) {
    const flame = add(g, geo, material, false);
    flame.position.set(x, 0.05, z);
    flame.name = 'flame';
  }
  return g;
}

/** The builders, by asset name. */
export const CAMP_BUILDERS = { tent, lantern, signpost, logSeat, campfire };
