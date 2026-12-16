// Reflections in the sea: each frame the world is drawn a second time, as seen
// from below the water's surface (the camera mirrored in it), into a texture
// the sea's shader samples, rippled by its waves. Hills, trees, the sky and
// the sun's glow all show in the water, as they do on a real calm sea.
//
// The mirror view is drawn at a reduced resolution (CONFIG.water.reflections.scale)
// and only things above the surface are drawn into it.

import * as THREE from 'three';

export function createSeaReflection(renderer, scene, camera, hidden = []) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 0 });
  const mirror = new THREE.PerspectiveCamera();
  const textureMatrix = new THREE.Matrix4();
  const normal = new THREE.Vector3(0, 1, 0);
  const point = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const view = new THREE.Vector3();
  const look = new THREE.Vector3();
  const up = new THREE.Vector3();
  const rotation = new THREE.Matrix4();
  const clip = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const size = new THREE.Vector2();
  const uniforms = {
    uReflectMap: { value: target.texture },
    uReflectMatrix: { value: textureMatrix },
    uReflectOn: { value: 0 },
    uReflectLevel: { value: 0 }, // (the height of the plane it mirrors in: the sea, or a river near you)
  };

  /** Draws the mirrored view. `level`: the sea's surface height now; `scale`: resolution share;
   *  `seaInView`: false when no sea can be on screen (then there is nothing to draw it for). */
  function update(level, scale, seaInView = true) {
    camera.getWorldPosition(camPos);
    if (camPos.y < level + 0.05) {
      uniforms.uReflectOn.value = 0; // (under the water: nothing to reflect from above)
      return;
    }
    if (!seaInView) {
      uniforms.uReflectOn.value = 0; // (none of the sea is on screen to show it)
      return;
    }
    renderer.getDrawingBufferSize(size);
    const w = Math.max(1, Math.round(size.x * scale));
    const h = Math.max(1, Math.round(size.y * scale));
    if (target.width !== w || target.height !== h) target.setSize(w, h);

    // The camera mirrored in the plane of the sea.
    point.set(camPos.x, level, camPos.z);
    view.subVectors(point, camPos).reflect(normal).negate().add(point);
    rotation.extractRotation(camera.matrixWorld);
    look.set(0, 0, -1).applyMatrix4(rotation).add(camPos);
    look.subVectors(point, look).reflect(normal).negate().add(point);
    up.set(0, 1, 0).applyMatrix4(rotation).reflect(normal);
    mirror.position.copy(view);
    mirror.up.copy(up);
    mirror.lookAt(look);
    mirror.layers.set(0); // (not the small plants' layer)
    mirror.near = camera.near;
    mirror.far = camera.far;
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.matrixWorldInverse.copy(mirror.matrixWorld).invert();
    textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);

    // Draw only what stands above the surface, without the water itself.
    const shown = hidden.map((o) => o.visible);
    hidden.forEach((o) => (o.visible = false));
    clip.constant = -(level - 0.1);
    const planes = renderer.clippingPlanes;
    const shadows = renderer.shadowMap.autoUpdate;
    const pending = renderer.shadowMap.needsUpdate;
    renderer.clippingPlanes = [clip];
    // (the shadows from the main view will do; and a pending redraw is left for the main view, which
    // has every tree in place: this mirror view draws only stand-ins)
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = false;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, mirror);
    renderer.setRenderTarget(before);
    renderer.clippingPlanes = planes;
    renderer.shadowMap.autoUpdate = shadows;
    renderer.shadowMap.needsUpdate = pending;
    hidden.forEach((o, i) => (o.visible = shown[i]));
    uniforms.uReflectOn.value = 1;
    uniforms.uReflectLevel.value = level;
  }

  return { uniforms, update, disable: () => (uniforms.uReflectOn.value = 0) };
}
