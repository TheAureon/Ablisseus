// Impostors: far-away trees drawn as pictures of themselves.
//
// Each tree variant is photographed once at load, from the front and from the
// side, into a small texture (its own colours only, no light or shade baked
// in). Far away, the tree becomes two crossed cards bearing those pictures:
// 4 triangles instead of thousands. The cards are lit like everything else,
// so they follow the time of day; their surfaces face up and out, as a crown does.

import * as THREE from 'three';

const PX = 512; // pixels per view (height); the texture holds two views side by side

let shared = null;
function studio(renderer) {
  if (shared) return shared;
  const scene = new THREE.Scene();
  // Pure ambient light, so the picture holds each surface's own colour (lit evenly, no shading).
  // A standard material reflects ambient light × colour / π, so π brings back the colour itself.
  scene.add(new THREE.AmbientLight(0xffffff, Math.PI));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);
  shared = { scene, camera };
  return shared;
}

/** The leaf and bark materials of a tree, set up to give their plain colour (the glow and fog left out). */
function flatten(object) {
  const swapped = [];
  object.traverse((child) => {
    if (!child.isMesh) return;
    const original = child.material;
    const m = original.clone();
    m.onBeforeCompile = original.onBeforeCompile; // (keeps recoloured leaves recoloured)
    m.customProgramCacheKey = () => `impostor|${original.customProgramCacheKey()}`;
    m.envMap = null;
    child.material = m;
    swapped.push([child, original]);
  });
  return () => swapped.forEach(([child, original]) => (child.material = original));
}

/**
 * Makes the impostor for one tree variant: an object of two crossed cards the
 * same size as the tree. `object` is the tree (standing on its origin, y up).
 */
export function makeImpostor(renderer, object) {
  const { scene, camera } = studio(renderer);
  // (precise: leaf cards' own extent, plus a margin so no edge of the plant is cut off into a hard border)
  const box = new THREE.Box3().setFromObject(object, true);
  const pad = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.12;
  box.min.x -= pad; box.max.x += pad; box.min.z -= pad; box.max.z += pad; box.max.y += pad;
  const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 1.04;
  const height = (box.max.y - box.min.y) * 1.02;
  const cx = (box.max.x + box.min.x) / 2;
  const cz = (box.max.z + box.min.z) / 2;
  const w = Math.max(16, Math.round((PX * width) / height / 4) * 4);
  const target = new THREE.WebGLRenderTarget(w * 2, PX, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });

  const restore = flatten(object);
  const parent = object.parent;
  scene.add(object);
  const before = { target: renderer.getRenderTarget(), color: renderer.getClearColor(new THREE.Color()), alpha: renderer.getClearAlpha(), scissor: renderer.getScissorTest(), tone: renderer.toneMapping, shadows: renderer.shadowMap.enabled };
  renderer.setRenderTarget(target);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  const autoClear = renderer.autoClear;
  renderer.autoClear = false; // (or drawing the side view would wipe the front one)
  target.scissorTest = true; // (a target's own scissor setting is the one used)
  renderer.setScissorTest(true);
  renderer.toneMapping = THREE.NoToneMapping;
  camera.left = -width / 2;
  camera.right = width / 2;
  camera.top = height;
  camera.bottom = 0;
  camera.updateProjectionMatrix();
  for (let view = 0; view < 2; view++) {
    // Front (looking along -z), then side (looking along -x).
    const d = 200;
    camera.position.set(cx + (view ? d : 0), box.min.y, cz + (view ? 0 : d));
    camera.lookAt(cx, box.min.y, cz);
    target.viewport.set(view * w, 0, w, PX);
    target.scissor.set(view * w, 0, w, PX);
    renderer.setRenderTarget(target); // (the renderer reads a target's viewport and scissor only when it is set)
    renderer.render(scene, camera);
  }
  renderer.autoClear = autoClear;
  renderer.setScissorTest(before.scissor);
  renderer.setRenderTarget(before.target);
  renderer.setClearColor(before.color, before.alpha);
  renderer.toneMapping = before.tone;
  scene.remove(object);
  if (parent) parent.add(object);
  restore();

  // Two crossed cards: one with the front picture (in the x-y plane), one with the side (in z-y).
  const positions = [];
  const uvs = [];
  const normals = [];
  const card = (axis, u0) => {
    const hw = width / 2;
    const corners = [
      [-hw, 0, 0],
      [hw, 0, 1],
      [hw, height, 1],
      [-hw, height, 0],
    ];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const [o, y, s] = corners[k];
      const along = axis === 'x' ? [cx + o, box.min.y + y, cz] : [cx, box.min.y + y, cz - o];
      positions.push(...along);
      uvs.push(u0 + s * 0.5, y / height);
      // Facing up and outward from the trunk, as a rounded crown does (lit like a tree, not a flat board).
      const n = new THREE.Vector3(axis === 'x' ? o / hw : 0, 1.2, axis === 'x' ? 0 : -o / hw).normalize();
      normals.push(n.x, n.y, n.z);
    }
  };
  card('x', 0);
  card('z', 0.5);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  const material = new THREE.MeshStandardMaterial({ map: target.texture, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  const group = new THREE.Group();
  group.add(new THREE.Mesh(geometry, material));
  return group;
}
