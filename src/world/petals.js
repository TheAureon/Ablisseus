// Cherry petals drifting down through the air around you in Blossom Hollow (and near the
// Mother Blossom). Like the motes, they live in a box that wraps around the camera, and all
// their motion (falling, swaying on the wind, tumbling) is worked out on the graphics chip, so
// they cost almost nothing on the main thread.

import * as THREE from 'three';

const COUNT = 700;
const BOX = new THREE.Vector3(20, 10, 20);

export function createPetals() {
  // One petal: a small cupped oval (about 5 × 3.6 cm: a little large, so they read on screen).
  const shape = new THREE.PlaneGeometry(0.05, 0.036, 4, 2);
  const p = shape.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / 0.025, y = p.getY(i) / 0.018;
    p.setZ(i, (x * x + y * y) * 0.005); // (cupped)
    p.setX(i, p.getX(i) * (1 - 0.35 * Math.abs(y))); // (oval)
  }
  const geo = new THREE.InstancedBufferGeometry().copy(shape);
  geo.instanceCount = COUNT;
  const base = new Float32Array(COUNT * 4);
  for (let i = 0; i < COUNT; i++) {
    base[i * 4] = Math.random() * BOX.x;
    base[i * 4 + 1] = Math.random() * BOX.y;
    base[i * 4 + 2] = Math.random() * BOX.z;
    base[i * 4 + 3] = Math.random();
  }
  geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 4));

  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uBox: { value: BOX },
      uWind: { value: new THREE.Vector2(0.6, 0.25) },
      uLight: { value: new THREE.Color(1, 1, 1) },
      uAmount: { value: 0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCam;
      uniform vec3 uBox;
      uniform vec2 uWind;
      attribute vec4 aBase;
      varying float vAlpha;
      varying float vShade;
      mat3 rot(vec3 a) {
        vec3 s = sin(a), c = cos(a);
        return mat3(c.y * c.z, c.y * s.z, -s.y,
                    s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y,
                    c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y);
      }
      void main() {
        float ph = aBase.w * 6.2831;
        float fall = 0.35 + aBase.w * 0.25; // metres per second
        vec3 drift = vec3(uWind.x, -fall, uWind.y) * uTime
          + vec3(sin(uTime * 0.9 + ph * 3.0), 0.0, cos(uTime * 0.7 + ph * 5.0)) * 0.45; // (sways as it falls)
        vec3 centre = mod(aBase.xyz + drift - uCam, uBox) - uBox * 0.5 + uCam;
        mat3 r = rot(vec3(uTime * 1.3 + ph * 2.0, uTime * 0.8 + ph * 4.0, uTime * 1.7 + ph));
        vec3 n = r * vec3(0.0, 0.0, 1.0);
        vec3 world = centre + r * position;
        vec4 mv = viewMatrix * vec4(world, 1.0);
        gl_Position = projectionMatrix * mv;
        float far = length((centre - uCam) / uBox);
        vAlpha = 1.0 - smoothstep(0.3, 0.48, far);
        vShade = 0.75 + 0.25 * abs(n.y); // (flat-on petals catch more sky)
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight;
      uniform float uAmount;
      varying float vAlpha;
      varying float vShade;
      void main() {
        vec3 petal = vec3(0.93, 0.62, 0.72); // (pale cherry pink, linear)
        gl_FragColor = vec4(petal * uLight * vShade, vAlpha * uAmount * 0.95);
      }`,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.name = 'petals';
  mesh.visible = false;

  /** amount: 0 (none) … 1 (a full drift of petals); light: the light falling on them. */
  function update(time, cameraPosition, amount, light, wind) {
    const u = material.uniforms;
    u.uTime.value = time;
    u.uCam.value.copy(cameraPosition);
    u.uAmount.value = amount;
    u.uLight.value.copy(light);
    if (wind) u.uWind.value.copy(wind);
    mesh.visible = amount > 0.01;
  }

  return { object: mesh, update };
}
