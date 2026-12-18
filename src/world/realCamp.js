// Realistic camp furniture, built in code: canvas tents, lanterns on posts,
// signposts, log seats and campfires. Wood and bark get their grain from small
// painted textures; everything keeps the sizes and names (e.g. the campfire's
// 'flame' meshes, which campfire.js flickers) of the shapes it replaces.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { seededRandom } from './noise.js';
import { nightGlowMaterials } from '../placeholders.js';
// Photographs (Poly Haven, CC0): a tree's bark and old weathered planks, each with its relief (normal map).
import barkPhoto from './textures/bark.jpg';
import barkRelief from './textures/bark_n.jpg';
import planksPhoto from './textures/planks.jpg';
import planksRelief from './textures/planks_n.jpg';
import canvasRelief from './textures/canvas_n.jpg'; // (a rough linen's weave)

const photoLoader = new THREE.TextureLoader();
const photoCache = {};
/** A photograph tiled `rx` × `ry` times (turned a quarter round if `turn`), loaded once per tiling. */
function photo(url, rx, ry, colour = true, turn = false) {
  const key = `${url}|${rx}|${ry}|${turn}`;
  if (photoCache[key]) return photoCache[key];
  const base = (photoCache[url] ??= photoLoader.load(url));
  const t = base.clone(); // (shares the picture; its own tiling)
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  if (turn) t.rotation = Math.PI / 2;
  t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  t.needsUpdate = true;
  base.addEventListener?.('load', () => (t.needsUpdate = true));
  return (photoCache[key] = t);
}
/** Real bark, tiled to suit a log `around` metres round and `along` metres long. */
function barkMaterial(around, along, tint = '#ffffff', key = '') {
  const k = `bark|${around.toFixed(2)}|${along.toFixed(2)}|${tint}|${key}`;
  if (mats[k]) return mats[k];
  const rx = Math.max(0.25, around / 0.9); // (the photo shows about 0.9 m of bark)
  const ry = Math.max(0.25, along / 0.9);
  return (mats[k] = new THREE.MeshStandardMaterial({
    color: tint,
    map: photo(barkPhoto, rx, ry),
    normalMap: photo(barkRelief, rx, ry, false),
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughness: 0.95,
  }));
}
/** Weathered wood: one plank of the photo across `width` metres, the grain running along `length`. */
function plankMaterial(across = 1, along = 1, turn = false) {
  const k = `planks|${across}|${along}|${turn}`;
  if (mats[k]) return mats[k];
  return (mats[k] = new THREE.MeshStandardMaterial({
    map: photo(planksPhoto, across, along, true, turn),
    normalMap: photo(planksRelief, across, along, false, turn),
    roughness: 0.88,
  }));
}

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

/** End grain of a sawn log: pale sapwood round a darker heart, uneven growth rings, drying cracks,
 *  saw marks across it, and the bark's thin dark rim. */
const endGrain = () =>
  painted('rings', 256, 256, (g, w, h, rand) => {
    const c = 128;
    const R = 124;
    const grad = g.createRadialGradient(c, c, 4, c, c, R);
    grad.addColorStop(0, '#9c7448'); // (heartwood)
    grad.addColorStop(0.55, '#b88f5e');
    grad.addColorStop(0.78, '#d7b98c'); // (sapwood)
    grad.addColorStop(0.93, '#cfae7e');
    grad.addColorStop(0.95, '#4a3423'); // (the bark's inner layer)
    grad.addColorStop(1, '#2e2219');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    // Growth rings: wobbling circles, closer together toward the outside.
    for (let r = 3; r < R * 0.93; r += 1.2 + (1 - r / R) * 4 * rand() + 0.8) {
      g.strokeStyle = `rgba(95,62,32,${0.18 + rand() * 0.25})`;
      g.lineWidth = 0.6 + rand() * 1.1;
      g.beginPath();
      for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.08) {
        const wob = r * (1 + 0.025 * Math.sin(a * 3 + r * 0.1) + 0.015 * Math.sin(a * 7 + r));
        const x = c + 3 * Math.sin(r * 0.02) + Math.cos(a) * wob;
        const y = c + 2 + Math.sin(a) * wob;
        a ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
    // Drying cracks running out from the heart.
    for (let k = 0; k < 5; k++) {
      const a = rand() * Math.PI * 2;
      const len = R * (0.35 + rand() * 0.5);
      g.strokeStyle = 'rgba(40,26,14,0.75)';
      g.lineWidth = 1 + rand() * 1.5;
      g.beginPath();
      g.moveTo(c, c);
      g.lineTo(c + Math.cos(a) * len * 0.5 + (rand() - 0.5) * 4, c + Math.sin(a) * len * 0.5);
      g.lineTo(c + Math.cos(a + 0.03) * len, c + Math.sin(a + 0.03) * len);
      g.stroke();
    }
    // Saw marks: faint parallel arcs across the cut, and weathering grey.
    for (let k = -8; k < 8; k++) {
      g.strokeStyle = `rgba(${rand() < 0.5 ? '255,240,215' : '70,50,30'},0.07)`;
      g.lineWidth = 3;
      g.beginPath();
      g.arc(c + 600, c + k * 16, 600, Math.PI * 0.9, Math.PI * 1.1);
      g.stroke();
    }
    g.fillStyle = 'rgba(120,115,105,0.12)';
    g.fillRect(0, 0, w, h);
  });

/** Canvas cloth: a faint weave and stains toward the hem. */
const canvasCloth = () =>
  painted('cloth', 128, 128, (g, w, h, rand) => {
    g.fillStyle = '#c4b38f'; // (weathered cotton duck: cream gone a little khaki)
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

/** Coals: glowing specks and cracks among grey ash (an emissive map: white glows, black doesn't). */
const emberSpeckle = () =>
  painted('embers', 128, 128, (g, w, h, rand) => {
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0.75)');
    grad.addColorStop(0.6, 'rgba(255,255,255,0.25)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'multiply';
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(0,0,0,${0.4 + rand() * 0.5})`;
      g.beginPath();
      g.arc(rand() * w, rand() * h, 2 + rand() * 5, 0, Math.PI * 2);
      g.fill();
    }
  });

const mats = {};
const wood = () => plankMaterial(0.11, 1); // (one weathered plank's width across each face)
const bark = () => barkMaterial(1.3, 1.5); // (a seat log's size)
const rings = () => (mats.rings ??= new THREE.MeshStandardMaterial({ map: endGrain(), roughness: 0.85 }));
const iron = () => (mats.iron ??= new THREE.MeshStandardMaterial({ color: '#2b2a28', roughness: 0.55, metalness: 0.6 }));
const stone = () => (mats.stone ??= new THREE.MeshStandardMaterial({ color: '#7a756e', roughness: 0.95 }));
const charred = () => barkMaterial(0.33, 0.75, '#2a211b', 'charred'); // (bark blackened by the fire)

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
  add(g, cloth, (mats.cloth ??= new THREE.MeshStandardMaterial({ map: canvasCloth(), normalMap: photo(canvasRelief, 5, 9, false), normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.95, side: THREE.DoubleSide })));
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
export function lantern(parts = {}) {
  const g = new THREE.Group();
  const post = new THREE.BoxGeometry(0.12, 2.25, 0.12);
  post.translate(0, 1.125, 0);
  add(g, post, wood());
  // The arm it hangs from, and the hook.
  const arm = new THREE.BoxGeometry(0.42, 0.07, 0.07);
  arm.translate(0.18, 2.2, 0);
  add(g, arm, wood());
  const hx = 0.34;
  if (parts.lantern) {
    // A scanned wooden lantern with glass panes (Poly Haven, CC0), hung from an iron hook.
    const hook = new THREE.TorusGeometry(0.03, 0.006, 6, 14);
    hook.translate(hx, 2.135, 0);
    add(g, hook, iron());
    const lamp = parts.lantern.clone(true);
    const box = new THREE.Box3().setFromObject(lamp);
    lamp.position.set(hx - (box.min.x + box.max.x) / 2, 2.12 - box.max.y, -(box.min.z + box.max.z) / 2);
    lamp.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      if (o.material.transparent) {
        // The glass: lit from within by the flame (glows at night; see main.js).
        o.material = o.material.clone();
        o.material.emissive = new THREE.Color('#ffb85c');
        o.material.emissiveIntensity = 1;
        o.material.opacity = Math.min(o.material.opacity, 0.9);
        nightGlowMaterials.push(o.material);
        o.castShadow = false;
      }
    });
    g.add(lamp);
    // The flame inside, seen through the glass.
    const flameMat = new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffd08a', emissiveIntensity: 1 });
    nightGlowMaterials.push(flameMat);
    const flame = new THREE.SphereGeometry(0.018, 10, 8);
    flame.scale(1, 1.9, 1);
    flame.translate(hx, 2.12 - (box.max.y - box.min.y) * 0.5, 0);
    add(g, flame, flameMat, false);
    return g;
  }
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
  add(g, mergeGeometries(parts.map((p) => p.toNonIndexed())), wood());
  // (the boards' faces are mapped in metres: one plank, its grain running along the board)
  add(g, mergeGeometries([board(0.85, 1.8, 0), board(0.75, 1.5, 1.2 + Math.PI)].map((p) => p.toNonIndexed())), plankMaterial(0.55, 0.45, true));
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
export function campfire(parts = {}) {
  const g = new THREE.Group();
  const rand = seededRandom(11);
  let floor = 0.02; // (height of the ash bed the fire sits on)
  if (parts.firePit) {
    // A scanned ring of fire-blackened stones round a bed of ash (Poly Haven, CC0).
    const pit = parts.firePit.clone(true);
    const box = new THREE.Box3().setFromObject(pit);
    pit.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    pit.traverse((o) => {
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
    });
    g.add(pit);
    floor = parts.firePitFloor ?? 0.05;
  } else {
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
  }
  // Split logs stood up in a tepee over the fire, their feet in the ash, blackened where they burn.
  const UP = new THREE.Vector3(0, 1, 0);
  const stick = (from, to, radius, seed, material) => {
    const dir = to.clone().sub(from);
    const len = dir.length();
    const { side, ends } = log(len, radius, seed);
    const parts = [side, ends];
    for (const geo of parts) {
      geo.rotateZ(Math.PI / 2); // (back along y)
      geo.translate(0, len / 2, 0);
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
      geo.translate(from.x, from.y, from.z);
    }
    add(g, side, material);
    add(g, ends, charred());
  };
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3 + (rand() - 0.5) * 0.3;
    const r = 0.3 + rand() * 0.06;
    const top = a + 0.5 + rand() * 0.4;
    stick(
      new THREE.Vector3(Math.cos(a) * r, floor - 0.03, Math.sin(a) * r),
      new THREE.Vector3(Math.cos(top) * 0.05, floor + 0.48 + rand() * 0.1, Math.sin(top) * 0.05),
      0.035 + rand() * 0.02,
      20 + i,
      i % 3 === 0 ? barkMaterial(0.3, 0.6) : charred(),
    );
  }
  // Two half-burnt logs lying in the ash underneath.
  for (let i = 0; i < 2; i++) {
    const a = i * 1.9 + 0.7;
    const h = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.3);
    stick(h.clone().setY(floor + 0.03), h.clone().negate().setY(floor + 0.05), 0.045, 40 + i, charred());
  }
  // A bed of glowing coals and ash.
  const coals = new THREE.CircleGeometry(0.36, 20);
  coals.rotateX(-Math.PI / 2);
  coals.translate(0, floor + 0.005, 0);
  const coal = new THREE.MeshStandardMaterial({ color: '#1a120d', emissive: '#ff4a12', emissiveIntensity: 1.1, roughness: 1, emissiveMap: emberSpeckle() });
  add(g, coals, coal, false);
  // Flames: tongues of light (added to what's behind, as real fire is), white-yellow at the root, orange,
  // then deep red and fading toward the tips and the edges (campfire.js flickers anything named 'flame').
  const flameMaterial = (gain) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uGain: { value: gain } },
      vertexShader: /* glsl */ `
        varying float vT;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vT = uv.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uGain;
        varying float vT;
        varying vec3 vN;
        varying vec3 vV;
        void main() {
          vec3 core = vec3(1.0, 0.82, 0.45);
          vec3 mid = vec3(1.0, 0.36, 0.06);
          vec3 tip = vec3(0.45, 0.06, 0.0);
          vec3 col = vT < 0.3 ? mix(core, mid, vT / 0.3) : mix(mid, tip, (vT - 0.3) / 0.7);
          float rim = abs(dot(normalize(vN), normalize(vV)));
          float a = pow(rim, 1.6) * pow(1.0 - vT, 1.3) * smoothstep(0.0, 0.06, vT);
          gl_FragColor = vec4(col * a * uGain, 1.0);
        }`,
    });
  const outer = flameMaterial(2.1);
  const inner = flameMaterial(3.2);
  const tongue = (r, h, twist) => {
    const pts = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      pts.push(new THREE.Vector2(r * Math.sin(Math.PI * Math.pow(t, 0.5)) * (1 - t * 0.9) + 0.001, t * h));
    }
    const geo = new THREE.LatheGeometry(pts, 14);
    const p = geo.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k) / h;
      p.setX(k, p.getX(k) + Math.sin(y * 5 + twist) * 0.05 * y);
      p.setZ(k, p.getZ(k) + Math.cos(y * 4 + twist) * 0.03 * y);
    }
    geo.computeVertexNormals();
    return geo;
  };
  for (const [geo, material, x, z] of [
    [tongue(0.2, 0.75, 0), outer, 0, 0],
    [tongue(0.11, 0.5, 2), outer, 0.1, -0.06],
    [tongue(0.1, 0.45, 4), outer, -0.09, 0.07],
    [tongue(0.1, 0.42, 1), inner, 0, 0],
  ]) {
    const flame = add(g, geo, material, false);
    flame.position.set(x, floor + 0.02, z);
    flame.name = 'flame';
  }
  return g;
}

/** The builders, by asset name. */
export const CAMP_BUILDERS = { tent, lantern, signpost, logSeat, campfire };
