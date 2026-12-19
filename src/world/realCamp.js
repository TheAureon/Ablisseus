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

/**
 * Weathered wood for timbers mapped plank by plank (UVs in photo space, see river.js's bridges):
 * the photo untiled, its relief, and per-vertex tint for each board's own weathering.
 */
export function timberMaterial() {
  return (mats.timber ??= new THREE.MeshStandardMaterial({
    map: photo(planksPhoto, 1, 1),
    normalMap: photo(planksRelief, 1, 1, false),
    normalScale: new THREE.Vector2(1.2, 1.2),
    vertexColors: true,
    roughness: 0.9,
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

/**
 * A canvas tent panel, ridge at the top of the picture and hem at the bottom: weathered cotton duck,
 * sun-bleached higher up, two sewn seams running down it, a ridge strip and a doubled hem, leather
 * patches where it's pegged, rain streaks, and mud splashed up from the ground.
 */
const canvasCloth = () =>
  painted('cloth', 512, 512, (g, w, h, rand) => {
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#cfc19f'); // (bleached by the sun)
    sky.addColorStop(0.6, '#c2b18c');
    sky.addColorStop(1, '#a89773');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    // Uneven weathering: big soft patches lighter and darker.
    for (let i = 0; i < 60; i++) {
      const x = rand() * w;
      const y = rand() * h;
      const r = 20 + rand() * 70;
      const blot = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = rand() < 0.5;
      blot.addColorStop(0, dark ? 'rgba(90,75,50,0.07)' : 'rgba(255,248,230,0.07)');
      blot.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = blot;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    // Rain streaks running down from the ridge.
    for (let i = 0; i < 90; i++) {
      const x = rand() * w;
      const y0 = rand() * h * 0.5;
      const len = 40 + rand() * 220;
      g.strokeStyle = `rgba(95,82,58,${0.03 + rand() * 0.05})`;
      g.lineWidth = 1 + rand() * 3;
      g.beginPath();
      g.moveTo(x, y0);
      g.lineTo(x + (rand() - 0.5) * 6, y0 + len);
      g.stroke();
    }
    // Mud splashed up from the ground along the bottom.
    const mud = g.createLinearGradient(0, h * 0.72, 0, h);
    mud.addColorStop(0, 'rgba(90,70,45,0)');
    mud.addColorStop(1, 'rgba(90,70,45,0.45)');
    g.fillStyle = mud;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) {
      const y = h - Math.pow(rand(), 2.2) * h * 0.3;
      g.fillStyle = `rgba(${70 + rand() * 30},${55 + rand() * 20},${35 + rand() * 15},${0.15 + rand() * 0.3})`;
      g.beginPath();
      g.arc(rand() * w, y, 0.6 + rand() * 2.2, 0, Math.PI * 2);
      g.fill();
    }
    // A few spots of mildew low down.
    for (let i = 0; i < 25; i++) {
      g.fillStyle = `rgba(80,85,60,${0.1 + rand() * 0.15})`;
      g.beginPath();
      g.arc(rand() * w, h * (0.75 + rand() * 0.22), 1 + rand() * 4, 0, Math.PI * 2);
      g.fill();
    }
    // Seams down the panel (folded edges, a little darker, with a line of stitching each side).
    for (const sx of [w / 3, (2 * w) / 3]) {
      g.fillStyle = 'rgba(100,85,58,0.28)';
      g.fillRect(sx - 4, 0, 8, h);
      g.fillStyle = 'rgba(255,250,235,0.12)';
      g.fillRect(sx - 1, 0, 2, h);
      g.fillStyle = 'rgba(70,58,40,0.45)';
      for (let y = 0; y < h; y += 6) {
        g.fillRect(sx - 6, y, 1, 3);
        g.fillRect(sx + 5, y + 3, 1, 3);
      }
    }
    // The ridge strip along the top, and the doubled hem with its stitching.
    g.fillStyle = 'rgba(105,90,62,0.35)';
    g.fillRect(0, 0, w, 14);
    g.fillStyle = 'rgba(95,80,55,0.45)';
    g.fillRect(0, h - 22, w, 22);
    g.fillStyle = 'rgba(60,48,32,0.5)';
    for (let x = 0; x < w; x += 6) {
      g.fillRect(x, h - 24, 3, 1);
      g.fillRect(x + 3, 15, 3, 1);
    }
    // Leather patches where the pegs pull.
    for (const px of [2, w / 3, (2 * w) / 3, w - 2]) {
      g.fillStyle = 'rgba(92,62,38,0.85)';
      g.fillRect(px - 9, h - 30, 18, 30);
      g.fillStyle = 'rgba(40,28,18,0.6)';
      g.beginPath();
      g.arc(px, h - 12, 3, 0, Math.PI * 2);
      g.fill();
    }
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

/** A grid of `cols` × `rows` quads from `at(u, v)` (u, v from 0 to 1), with uv = (u, 1 - v) unless `uv` is given. */
function sheet(cols, rows, at, uv = (u, v) => [u, 1 - v], flip = false) {
  const positions = [];
  const uvs = [];
  const index = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const v = j / rows;
      positions.push(...at(u, v));
      uvs.push(...uv(u, v));
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + cols + 1;
      if (flip) index.push(a, a + 1, b, a + 1, b + 1, b);
      else index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

/** A rope from `a` to `b`, sagging a little in the middle. */
function rope(a, b, sag = 0.03, radius = 0.006) {
  const mid = a.clone().lerp(b, 0.5);
  mid.y -= sag;
  return new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, b), 10, radius, 5, false);
}

/** A tent peg: a split wooden stake driven in leaning away from what it holds, a hand's width showing. */
function peg(x, z, awayX, awayZ) {
  const geo = new THREE.CylinderGeometry(0.014, 0.006, 0.3, 5);
  geo.translate(0, 0.15 - 0.17, 0);
  const lean = new THREE.Vector3(awayX, 0, awayZ).normalize();
  geo.applyQuaternion(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(lean.z, 0, -lean.x), 0.35));
  geo.translate(x, 0, z);
  return geo;
}

/**
 * A ridge tent of weathered canvas: two poles and a ridge pole, the canvas sagging between them,
 * creased where the pegs pull its hem out and where it hangs from the pole tops, scalloped between
 * pegs; guy ropes fore, aft and at the sides; the door's two flaps rolled back and tied, so you see
 * the shaded inside, the groundsheet and a sleeping bag. The door faces +z.
 */
export function tent() {
  const g = new THREE.Group();
  const L = 2.2; // length (along z)
  const W = 2.0; // width at the ground
  const H = 1.25; // ridge height
  const rand = seededRandom(5);
  const PEGS = 3; // spaces between pegs along each side (4 pegs)
  // Creases fan out from a point where the canvas is pulled: `n` folds, `depth` deep, fading over `reach` m.
  const creases = (du, dv, n, depth, reach, phase) => {
    const d = Math.hypot(du, dv);
    return depth * Math.sin(Math.atan2(du, dv) * n + phase) * Math.exp(-d / reach) * Math.min(1, d / 0.05);
  };
  const outside = (mats.cloth ??= new THREE.MeshStandardMaterial({ map: canvasCloth(), normalMap: photo(canvasRelief, 5, 9, false), normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.95 }));
  // The inside: the same canvas seen from within, in the shade (a little warm light comes through it).
  const inside = (mats.clothInside ??= new THREE.MeshStandardMaterial({ map: canvasCloth(), color: '#8f8068', emissive: '#2a2010', roughness: 1, side: THREE.BackSide }));
  const slant = Math.hypot(W / 2, H);
  // ── The two sides ──
  for (const side of [-1, 1]) {
    const n = new THREE.Vector3(side * H, W / 2, 0).normalize(); // (outward)
    const geo = sheet(44, 18, (u, v) => {
      const z = (u - 0.5) * L;
      let x = side * (W / 2) * v;
      let y = H * (1 - v);
      // The ridge sags a little between the poles; the panel sags inward where nothing holds it.
      y -= 0.035 * Math.sin(Math.PI * u) * (1 - v);
      let push = -0.055 * Math.sin(Math.PI * u) * Math.sin(Math.PI * Math.min(1, v * 1.15));
      // Hem: pulled out at each peg, lifting and tucking in between them.
      const k = Math.round(u * PEGS);
      const gap = Math.sin(Math.PI * ((u * PEGS) % 1));
      const hem = THREE.MathUtils.smoothstep(v, 0.8, 1);
      y += 0.05 * gap * hem;
      push -= 0.03 * gap * hem;
      // Creases fanning up from each peg and down from each pole top, and a gentle drape.
      const du = (u - k / PEGS) * L;
      push += creases(du, (1 - v) * slant, 7, 0.02, 0.35, k * 1.7);
      push += creases(u < 0.5 ? u * L : (1 - u) * L, v * slant, 9, 0.014, 0.45, side);
      push += 0.006 * Math.sin(u * 23 + v * 7 + side) * Math.sin(v * 11);
      x += n.x * push;
      y += n.y * push;
      return [x, y, z];
    }, undefined, side > 0); // (wound so each side faces outward)
    add(g, geo, outside);
    add(g, geo, inside, false);
  }
  // ── The back wall ──
  const back = sheet(16, 14, (w, v) => {
    const across = (w * 2 - 1) * (W / 2) * v;
    const y = H * (1 - v) - 0.03 * Math.sin(Math.PI * w) * v;
    const z = -L / 2 + 0.045 * Math.sin(Math.PI * v) * (1 - Math.pow(w * 2 - 1, 2)) + creases(across, H * (1 - v) - H, 6, 0.006, 0.35, 0.4);
    return [across, y, z];
  }, (w, v) => [0.5 + (w - 0.5) * v * 0.9, 1 - v], true);
  add(g, back, outside);
  add(g, back, inside, false);
  // ── The door: two flaps rolled back to the sides and tied, a strip of canvas left at the top ──
  const top = sheet(10, 3, (w, v) => {
    const vv = v * 0.12; // (only the top of the doorway is closed)
    return [(w * 2 - 1) * (W / 2) * vv, H * (1 - vv), L / 2 + 0.01];
  }, (w, v) => [0.5 + (w - 0.5) * v * 0.1, 1 - v * 0.12]);
  add(g, top, outside);
  add(g, top, inside, false);
  const rolls = [];
  const ties = [];
  for (const side of [-1, 1]) {
    // (a sausage of rolled canvas down each door edge, thickest at the bottom, tied at two places)
    const from = new THREE.Vector3(side * 0.12, H * 0.88, L / 2 + 0.03);
    const to = new THREE.Vector3(side * W * 0.47, 0.12, L / 2 + 0.05);
    const dir = to.clone().sub(from);
    const len = dir.length();
    const roll = new THREE.CylinderGeometry(0.055, 0.028, len, 10, 6);
    const p = roll.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const wob = 1 + 0.12 * Math.sin(p.getY(k) * 31 + Math.atan2(p.getZ(k), p.getX(k)) * 2);
      p.setX(k, p.getX(k) * wob);
      p.setZ(k, p.getZ(k) * wob * 0.8);
    }
    roll.computeVertexNormals();
    roll.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize()));
    roll.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    rolls.push(roll);
    for (const t of [0.35, 0.7]) {
      const at = from.clone().lerp(to, t);
      const tie = new THREE.TorusGeometry(0.05 - t * 0.02, 0.006, 4, 12);
      tie.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().normalize()));
      tie.translate(at.x, at.y, at.z);
      ties.push(tie);
    }
  }
  add(g, mergeGeometries(rolls), outside);
  // ── Poles: one at each end and the ridge pole, a pin through the canvas at each top ──
  const poles = [];
  for (const z of [-L / 2 + 0.03, L / 2 - 0.03]) {
    const pole = new THREE.CylinderGeometry(0.02, 0.024, H + 0.1, 8);
    pole.translate(0, (H + 0.1) / 2, z);
    poles.push(pole);
  }
  const ridge = new THREE.CylinderGeometry(0.02, 0.02, L - 0.04, 8);
  ridge.rotateX(Math.PI / 2);
  ridge.translate(0, H - 0.03, 0);
  poles.push(ridge);
  add(g, mergeGeometries(poles), plankMaterial(0.05, 0.6));
  // ── On the ground: a groundsheet, and a sleeping bag laid out inside ──
  const ground = new THREE.PlaneGeometry(W - 0.15, L - 0.05);
  ground.rotateX(-Math.PI / 2);
  ground.translate(0, 0.04, 0); // (clear of the ground's own bumps)
  add(g, ground, (mats.sheet ??= new THREE.MeshStandardMaterial({ color: '#4a4a3c', roughness: 0.8 })), false);
  const bag = new THREE.CapsuleGeometry(0.3, 1.2, 6, 14);
  bag.rotateX(Math.PI / 2);
  bag.scale(1, 0.32, 1);
  const bp = bag.attributes.position;
  for (let k = 0; k < bp.count; k++) bp.setY(k, bp.getY(k) + 0.012 * Math.sin(bp.getZ(k) * 18)); // (quilted)
  bag.computeVertexNormals();
  bag.translate(-0.35, 0.13, -0.1);
  add(g, bag, (mats.bag ??= new THREE.MeshStandardMaterial({ color: '#7a4a2e', normalMap: photo(canvasRelief, 3, 3, false), roughness: 0.75 })));
  // ── Guy ropes and pegs ──
  const lines = [];
  const pegs = [];
  for (const z of [-1, 1]) {
    const from = new THREE.Vector3(0, H + 0.08, z * (L / 2 - 0.03));
    const to = new THREE.Vector3(0, 0.03, z * (L / 2 + 1.1));
    lines.push(rope(from, to, 0.04));
    pegs.push(peg(to.x, to.z, 0, z));
  }
  for (const side of [-1, 1]) {
    for (let k = 0; k <= PEGS; k++) {
      const z = (k / PEGS - 0.5) * L;
      // (a peg at every hem loop, and guy lines from the side panels at the two middle ones)
      pegs.push(peg(side * (W / 2 + 0.06), z * 1.0, side, 0));
      lines.push(rope(new THREE.Vector3(side * (W / 2 - 0.01), 0.03, z), new THREE.Vector3(side * (W / 2 + 0.06), 0.02, z), 0.0, 0.005));
      if (k === 1 || k === 2) {
        const from = new THREE.Vector3(side * (W / 2) * 0.45, H * 0.55, z);
        const to = new THREE.Vector3(side * (W / 2 + 0.55), 0.03, z + (k === 1 ? -0.15 : 0.15));
        lines.push(rope(from, to, 0.03, 0.005));
        pegs.push(peg(to.x, to.z, side, 0));
      }
    }
  }
  add(g, mergeGeometries([...lines, ...ties].map((r) => (r.index ? r.toNonIndexed() : r))), (mats.rope ??= new THREE.MeshStandardMaterial({ color: '#a8916a', roughness: 1 })), false);
  add(g, mergeGeometries(pegs), (mats.peg ??= new THREE.MeshStandardMaterial({ color: '#9c8462', roughness: 0.9 }))); // (pale split ash)
  rand();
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
