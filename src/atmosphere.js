// Shared shading: things every material in the world should agree on.
//
//   • Fog that behaves like air: it gathers in low ground, thins as you
//     climb, and glows warm when you look toward the sun.
//   • Cloud shadows: the light of the sun dims and brightens as clouds drift
//     over, in slow patches that cross the land.
//   • Fog the colour of the sky behind it, so distant land melts into the
//     sky exactly, with slow drifting patches of thicker mist.
//   • Hill shadows: when the sun is low, hills throw long shadows across the
//     land, far beyond the reach of ordinary shadows. A few times a second the
//     GPU works out, for every spot in the world, how high you'd have to stand
//     there to see the sun over the hills (HillShadowBaker, below); every
//     surface then needs just one look-up.
//   • A soft rim of sky light on the edges of everything, which rounds out
//     simple shapes and separates them from what is behind.
//   • A handful of "what is the light doing right now" values that any shader
//     can read (sun direction and colour, sky colour, time).
//
// three.js builds its materials from shared chunks of shader code, so the fog
// is upgraded once here, for everything, by replacing those chunks. Import
// this file before any material is created (main.js does so first).

import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { OutputShader } from 'three/addons/shaders/OutputShader.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { CONFIG } from './config.js';

/** Live values for shaders. main.js updates them every frame. */
export const atmosphere = {
  uFogSunDir: { value: new THREE.Vector3(0, 1, 0) }, // toward the sun or moon, world space
  uFogSunColor: { value: new THREE.Color(0, 0, 0) }, // its glow in the haze
  uFogFalloff: { value: 1 / CONFIG.atmosphere.mistHeight }, // how quickly mist thins with height
  uFogFloor: { value: CONFIG.atmosphere.highAirFog }, // share of the fog that remains high up
  uSkyColor: { value: new THREE.Color() }, // what water and wet things reflect
  uTime: { value: 0 },
  uAtmoTime: { value: 0 }, // (the same clock, under a name no other shader uses)
  uAtmoSky: { value: new THREE.Color() }, // the colour of the rim light
  uAtmoRim: { value: CONFIG.atmosphere.rimLight },
  uAtmoCloudCover: { value: CONFIG.sky.clouds.cover },
  uAtmoCloudShadow: { value: CONFIG.atmosphere.cloudShadows },
  uAtmoSkyTop: { value: new THREE.Color() }, // the sky overhead and at the horizon, for the fog
  uAtmoSkyHorizon: { value: new THREE.Color() },
  uAtmoMist: { value: CONFIG.atmosphere.mistPatches },
  // Hill shadows (filled in by HillShadowBaker): for each spot, the height the sun clears the hills at (r)
  // and how far off the hill that blocks it is (g, for soft shadow edges).
  uAtmoHillMap: { value: new THREE.DataTexture(new Float32Array([-1e4, 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.FloatType) },
  uAtmoTerrainSize: { value: CONFIG.terrain.size },
};
atmosphere.uAtmoHillMap.value.needsUpdate = true;

const HILL_ON = CONFIG.atmosphere.hillShadows.steps > 0;
// The same sun, under names shaders can declare for themselves (the fog code already declares the two above).
atmosphere.uSunDir = atmosphere.uFogSunDir;
atmosphere.uSunColor = atmosphere.uFogSunColor;

/** Gives a shader access to the values above. Call from any onBeforeCompile. */
export function applyAtmosphere(shader) {
  for (const name in atmosphere) if (!(name in shader.uniforms)) shader.uniforms[name] = atmosphere[name];
}

// Every material without its own onBeforeCompile gets the values automatically.
THREE.Material.prototype.onBeforeCompile = applyAtmosphere;

// Cloud shadows and mist patches change over hundreds of metres, so a material whose triangles are
// small (the ground, grass, trees: define ATMO_PER_VERTEX) works them out once per corner instead of
// once per pixel, and the pixels in between blend them, exactly as smooth. The noise behind them is the
// costliest part of the shared shading, and grass and leaves cover most of the screen many times over.
const ATMO_SHADING = /* glsl */ `
  uniform float uAtmoTime;
  uniform float uAtmoCloudCover;
  uniform float uAtmoCloudShadow;
  uniform float uAtmoMist;
  float atmoHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float atmoNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(atmoHash(i), atmoHash(i + vec2(1.0, 0.0)), f.x), mix(atmoHash(i + vec2(0.0, 1.0)), atmoHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  // How much direct light reaches this point through the drifting clouds (1 = full sun).
  float atmoCloudAt(vec3 world) {
    if (uAtmoCloudShadow <= 0.0) return 1.0;
    // The same slow drift as the clouds in the sky, laid over the ground.
    vec2 uv = world.xz * 0.0022 + vec2(uAtmoTime * 0.004, uAtmoTime * 0.0016);
    float density = atmoNoise(uv) * 0.5 + atmoNoise(uv * 2.03 + 17.0) * 0.3 + atmoNoise(uv * 4.1 + 31.0) * 0.2;
    float shade = smoothstep(1.0 - uAtmoCloudCover - 0.08, 1.0 - uAtmoCloudCover + 0.22, density * 1.15);
    return 1.0 - shade * uAtmoCloudShadow;
  }
  // Mist drifts in patches: how much thicker (or thinner) than usual along this line of sight.
  float atmoMistAt(vec3 view, float depth) {
    if (uAtmoMist <= 0.0) return 1.0;
    vec3 fogDir = normalize(transpose(mat3(viewMatrix)) * view);
    vec2 fogMid = (cameraPosition + fogDir * min(depth * 0.5, 240.0)).xz;
    float mistPatch = atmoNoise(fogMid * 0.009 + uAtmoTime * vec2(0.005, 0.003)) * 0.65 + atmoNoise(fogMid * 0.023 - uAtmoTime * 0.004) * 0.35;
    return mix(1.0, 0.35 + 1.4 * mistPatch, uAtmoMist);
  }`;

THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogView;
  #ifdef ATMO_PER_VERTEX
    varying vec2 vAtmo; // (cloud light, mist)
    ${ATMO_SHADING}
  #endif
#endif`;

THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogView = mvPosition.xyz;
  #ifdef ATMO_PER_VERTEX
    vAtmo = vec2(atmoCloudAt(cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz), atmoMistAt(mvPosition.xyz, vFogDepth));
  #endif
#endif`;

THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec3 vFogView;
  uniform vec3 uFogSunDir;
  uniform vec3 uFogSunColor;
  uniform float uFogFalloff;
  uniform float uFogFloor;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif

  uniform vec3 uAtmoSky;
  uniform float uAtmoRim;
  #ifdef ATMO_PER_VERTEX
    varying vec2 vAtmo;
    uniform float uAtmoTime;
    uniform float uAtmoCloudCover;
    uniform float uAtmoCloudShadow;
    uniform float uAtmoMist;
  #else
    ${ATMO_SHADING}
  #endif
  uniform vec3 uAtmoSkyTop;
  uniform vec3 uAtmoSkyHorizon;
  vec3 atmoWorldPosition() { return cameraPosition + transpose(mat3(viewMatrix)) * vFogView; }

  // How much direct light reaches this point past the hills between it and the sun (1 = all of it).
  #define ATMO_HILLS ${HILL_ON ? 1 : 0}
  #if ATMO_HILLS
    uniform sampler2D uAtmoHillMap;
    uniform float uAtmoTerrainSize;
    float atmoHillShadow(vec3 L) {
      if (L.y <= 0.0) return 1.0;
      vec3 w = atmoWorldPosition();
      vec2 uv = w.xz / uAtmoTerrainSize + 0.5;
      if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 1.0;
      vec2 hill = texture2D(uAtmoHillMap, uv).rg;
      // Soft edges: the further away the blocking hill, the wider the penumbra.
      return clamp((w.y + 0.9 - hill.r) / (0.6 + hill.g * ${CONFIG.atmosphere.hillShadows.softness.toFixed(3)}) + 0.5, 0.0, 1.0);
    }
  #else
    float atmoHillShadow(vec3 L) { return 1.0; }
  #endif

  float atmoCloudLight() {
    #ifdef ATMO_PER_VERTEX
      return vAtmo.x;
    #else
      return atmoCloudAt(atmoWorldPosition());
    #endif
  }
#endif`;

THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    // Mist lies low: judge the air by the average height of the line of sight.
    vec3 fogUp = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    float fogMeanHeight = cameraPosition.y + dot(vFogView, fogUp) * 0.5;
    float fogAir = mix(uFogFloor, 1.0, exp(-max(fogMeanHeight, 0.0) * uFogFalloff));
    float fogAmount = fogDensity * fogAir * vFogDepth;
    // Mist drifts in patches: thicker here, thinner there, slowly moving.
    #ifdef ATMO_PER_VERTEX
      fogAmount *= vAtmo.y;
    #else
      fogAmount *= atmoMistAt(vFogView, vFogDepth);
    #endif
    float fogFactor = 1.0 - exp(-fogAmount * fogAmount);
  #else
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  // The fog takes the colour of the sky behind it, and lights up toward the sun.
  vec3 fogLook = normalize(transpose(mat3(viewMatrix)) * vFogView);
  vec3 fogSky = mix(uAtmoSkyHorizon, uAtmoSkyTop, pow(max(fogLook.y, 0.0), 0.55));
  float fogTowardSun = pow(max(dot(fogLook, uFogSunDir), 0.0), 5.0);
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogSky + uFogSunColor * fogTowardSun, fogFactor);
#endif`;

// Cloud and hill shadows: dim each directional light (the sun, or the moon) by the clouds
// above the point being lit and by any hill standing between it and the light.
{
  const call = 'getDirectionalLightInfo( directionalLight, directLight );';
  if (!THREE.ShaderChunk.lights_fragment_begin.includes(call)) console.warn('[atmosphere] cloud shadows: three.js lighting code has changed; skipping');
  THREE.ShaderChunk.lights_fragment_begin = THREE.ShaderChunk.lights_fragment_begin.replace(
    call,
    `${call}
    #ifdef USE_FOG
      directLight.color *= atmoCloudLight() * atmoHillShadow(uFogSunDir);
    #endif`,
  );
}

// Rim light: surfaces seen edge-on pick up the colour of the sky, most of all where they face upward.
THREE.ShaderChunk.lights_fragment_end += /* glsl */ `
#ifdef USE_FOG
  #ifndef ATMO_RIM_SCALE
    #define ATMO_RIM_SCALE 1.0
  #endif
  {
    float atmoEdge = pow(1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0), 3.0);
    float atmoUp = dot(geometryNormal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) * 0.5 + 0.5;
    reflectedLight.indirectDiffuse += material.diffuseColor * uAtmoSky * atmoEdge * (0.35 + 0.65 * atmoUp) * uAtmoRim * ATMO_RIM_SCALE;
  }
#endif`;

/** Smooth 2D noise for use inside shaders (paste into a shader's header). */
export const NOISE_GLSL = /* glsl */ `
  // A hash without sin(): sin of large numbers is computed at low precision on
  // many GPUs, which turns noise into visible squares far from the world's centre.
  float aHash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  float aNoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);   // quintic ease: no visible grid creases
    return mix(mix(aHash(i), aHash(i + vec2(1.0, 0.0)), f.x), mix(aHash(i + vec2(0.0, 1.0)), aHash(i + vec2(1.0, 1.0)), f.x), f.y);
  }`;

/**
 * The finishing pass: everything that is laid over the finished picture, in one go.
 * It adds the light shafts and the bloom glow, applies a gentle colour grade and a
 * soft darkening toward the corners, and then turns the bright, high-range picture
 * into screen colours (tone mapping), straight onto the screen.
 *
 * These used to be four separate passes (shafts, bloom, grade, output), each reading
 * and rewriting every pixel of the full-size picture. On a sharp (Retina) screen that
 * is about 5 million pixels four times a frame, which built-in graphics feel most of
 * all. The sums are the same, so the picture is the same; it is only read once.
 * `bloom` and `godRays` work out their glow and shafts in their own small images
 * (see GlowBloomPass and GodRaysPass), and this pass adds them in.
 */
export class FinishPass extends OutputPass {
  constructor({ bloom, godRays }) {
    super();
    this.bloom = bloom;
    this.godRays = godRays;
    this.grade = { enabled: CONFIG.render.grade.enabled }; // (the G panel and the self-test switch this)
    const G = CONFIG.render.grade;
    Object.assign(this.uniforms, {
      tBloom: { value: null },
      uBloom: { value: 0 },
      tRays: { value: null },
      uRays: { value: 0 },
      uGrade: { value: 1 },
      uSaturation: { value: G.saturation },
      uContrast: { value: G.contrast },
      uVignette: { value: G.vignette },
      uWarmth: { value: G.warmth },
      uVibrance: { value: G.vibrance ?? 0 },
      uShadowLift: { value: G.shadowLift ?? 0 },
      uGolden: { value: 0 }, // (0 by day and night, up to 1 while the sun is low; set each frame)
    });
    const swap = (text, from, to) => {
      if (!text.includes(from)) throw new Error('FinishPass: three.js output shader changed; update atmosphere.js');
      return text.replace(from, to);
    };
    let f = OutputShader.fragmentShader;
    f = swap(f, 'uniform sampler2D tDiffuse;', /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform sampler2D tBloom;
      uniform float uBloom;
      uniform sampler2D tRays;
      uniform float uRays;
      uniform float uGrade;
      uniform float uSaturation;
      uniform float uContrast;
      uniform float uVignette;
      uniform float uWarmth;
      uniform float uVibrance;
      uniform float uShadowLift;
      uniform float uGolden;`);
    f = swap(f, 'gl_FragColor = texture2D( tDiffuse, vUv );', /* glsl */ `
      vec4 texel = texture2D( tDiffuse, vUv );
      vec3 c = texel.rgb;
      if ( uRays > 0.0 ) c += texture2D( tRays, vUv ).rgb * uRays;   // light shafts
      if ( uBloom > 0.0 ) c += texture2D( tBloom, vUv ).rgb;         // bloom glow
      if ( uGrade > 0.5 ) {
        float luma = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
        c = mix( vec3( luma ), c, uSaturation );
        // Vibrance: muted colours gain more than vivid ones (which stay put, so nothing goes garish).
        float hi = max( c.r, max( c.g, c.b ) ), lo = min( c.r, min( c.g, c.b ) );
        float chroma = ( hi - lo ) / max( hi, 1e-4 );
        c = mix( vec3( luma ), c, 1.0 + uVibrance * ( 1.0 - chroma ) * ( 1.0 - chroma ) );
        c = max( c, vec3( 0.0 ) );
        // A slight lift in the deepest shade, scaling its own colour (so dark pines stay green).
        c *= 1.0 + uShadowLift * ( 1.0 - smoothstep( 0.0, 0.1, luma ) );
        // Golden hour: the low sun gilds the lit parts, while the shade takes the sky's cool blue.
        if ( uGolden > 0.0 ) {
          float lit = smoothstep( 0.05, 0.6, luma );
          c *= mix( vec3( 1.0 ), mix( vec3( 0.95, 0.98, 1.06 ), vec3( 1.1, 1.0, 0.86 ), lit ), uGolden );
        }
        c = max( vec3( 0.0 ), ( c - 0.18 ) * uContrast + 0.18 );          // contrast about mid-grey
        c *= mix( vec3( 1.0 ), vec3( 1.04, 1.0, 0.95 ), uWarmth );       // a touch of warmth in the light…
        c += vec3( -0.004, 0.0, 0.008 ) * uWarmth * ( 1.0 - smoothstep( 0.0, 0.3, luma ) );   // …and coolness in the shadows
        vec2 q = vUv - 0.5;
        c *= 1.0 - uVignette * smoothstep( 0.25, 0.95, dot( q, q ) * 2.2 );
      }
      gl_FragColor = vec4( c, texel.a );`);
    this.material.fragmentShader = f;
  }

  render(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    const u = this.uniforms;
    const rays = this.godRays;
    u.uRays.value = rays?.enabled ? rays.strength : 0;
    u.tRays.value = rays?.target.texture ?? null;
    u.uBloom.value = this.bloom?.enabled ? 1 : 0;
    u.tBloom.value = this.bloom?.glow ?? null;
    u.uGrade.value = this.grade.enabled ? 1 : 0;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}

/**
 * Bloom (the soft glow around bright things), worked out exactly as three.js's UnrealBloomPass
 * does, but leaving its glow in its own small image (`glow`) for FinishPass to add, instead of
 * adding it onto the full-size picture itself. Bright light shafts glow too, as before: the
 * bright-spot picking adds them in on the way.
 */
export class GlowBloomPass extends UnrealBloomPass {
  constructor(resolution, strength, radius, threshold, godRays) {
    super(resolution, strength, radius, threshold);
    this.godRays = godRays;
    Object.assign(this.highPassUniforms, { tRays: { value: null }, uRays: { value: 0 } });
    const m = this.materialHighPassFilter;
    const from = 'vec4 texel = texture2D( tDiffuse, vUv );';
    if (!m.fragmentShader.includes(from)) throw new Error('GlowBloomPass: three.js bloom shader changed; update atmosphere.js');
    m.fragmentShader = m.fragmentShader
      .replace('uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\nuniform sampler2D tRays;\nuniform float uRays;')
      .replace(from, from + '\nif ( uRays > 0.0 ) texel.rgb += texture2D( tRays, vUv ).rgb * uRays;');
    m.uniforms = this.highPassUniforms;
    m.needsUpdate = true;
  }

  /** The finished glow, half the picture's size. */
  get glow() {
    return this.renderTargetsHorizontal[0].texture;
  }

  render(renderer, writeBuffer, readBuffer) {
    const oldClearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this._oldClearColor);
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(this.clearColor, 0);

    // 1. The bright parts of the picture (and of the light shafts)
    const rays = this.godRays;
    this.highPassUniforms.tRays.value = rays?.target.texture ?? null;
    this.highPassUniforms.uRays.value = rays?.enabled ? rays.strength : 0;
    this.highPassUniforms.tDiffuse.value = readBuffer.texture;
    this.highPassUniforms.luminosityThreshold.value = this.threshold;
    this._fsQuad.material = this.materialHighPassFilter;
    renderer.setRenderTarget(this.renderTargetBright);
    renderer.clear();
    this._fsQuad.render(renderer);

    // 2. Blurred at ever smaller sizes
    let input = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
      const blur = this.separableBlurMaterials[i];
      this._fsQuad.material = blur;
      blur.uniforms.colorTexture.value = input.texture;
      blur.uniforms.direction.value = UnrealBloomPass.BlurDirectionX;
      renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
      renderer.clear();
      this._fsQuad.render(renderer);
      blur.uniforms.colorTexture.value = this.renderTargetsHorizontal[i].texture;
      blur.uniforms.direction.value = UnrealBloomPass.BlurDirectionY;
      renderer.setRenderTarget(this.renderTargetsVertical[i]);
      renderer.clear();
      this._fsQuad.render(renderer);
      input = this.renderTargetsVertical[i];
    }

    // 3. All sizes combined into the glow (half the picture's size); FinishPass adds it.
    this._fsQuad.material = this.compositeMaterial;
    this.compositeMaterial.uniforms.bloomStrength.value = this.strength;
    this.compositeMaterial.uniforms.bloomRadius.value = this.radius;
    this.compositeMaterial.uniforms.bloomTintColors.value = this.bloomTintColors;
    renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
    renderer.clear();
    this._fsQuad.render(renderer);

    renderer.setClearColor(this._oldClearColor, oldClearAlpha);
    renderer.autoClear = oldAutoClear;
  }
}

/**
 * Light shafts: where the sun is in view, its brightness is smeared outward
 * along lines from the sun, so anything in front of it — trees, hills, rocks —
 * cuts visible shafts of light and shadow through the haze.
 * Worked out at half resolution; FinishPass lays them over the picture.
 */
export class GodRaysPass extends Pass {
  constructor() {
    super();
    const G = CONFIG.render.godRays;
    this.target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    // First, the light that gives off shafts (bright sky near the sun) is picked out into a small
    // image, a quarter of the picture's width and height; the shafts are then traced through that.
    // Tracing through the full picture read dozens of scattered spots of a big image for every pixel,
    // which on built-in graphics cost more than everything else on screen. The shafts are long, soft
    // streaks, so they come out the same.
    this.light = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.quad = new FullScreenQuad();
    const vertexShader = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
    this.pick = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2() }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uAspect: { value: 1 } },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec2 uTexel;
        uniform vec2 uSun;
        uniform float uAspect;
        varying vec2 vUv;
        // Only the bright sky close around the sun gives off shafts; everything else blocks them.
        vec3 light(vec2 uv) {
          vec3 c = texture2D(tDiffuse, uv).rgb;
          vec2 away = (uv - uSun) * vec2(uAspect, 1.0);
          float nearSun = 1.0 - smoothstep(0.05, 0.42, length(away));
          float bright = smoothstep(0.75, 1.9, dot(c, vec3(0.2126, 0.7152, 0.0722)));
          return min(c, vec3(6.0)) * bright * nearSun;
        }
        void main() {
          // (four smoothed looks cover the 4 x 4 picture pixels this one stands for)
          gl_FragColor = vec4((light(vUv + uTexel * vec2(-1.0, -1.0)) + light(vUv + uTexel * vec2(1.0, -1.0)) + light(vUv + uTexel * vec2(-1.0, 1.0)) + light(vUv + uTexel * vec2(1.0, 1.0))) * 0.25, 1.0);
        }`,
    });
    this.rays = new THREE.ShaderMaterial({
      uniforms: { tLight: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) } },
      defines: { SAMPLES: G.samples },
      vertexShader,
      fragmentShader: /* glsl */ `
        uniform sampler2D tLight;
        uniform vec2 uSun;
        varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        void main() {
          vec2 step = (uSun - vUv) / float(SAMPLES) * 0.92;
          vec2 uv = vUv + step * hash(vUv * 917.0) * 0.2;   // a very little jitter softens the separate samples without adding grain
          vec3 sum = vec3(0.0);
          float weight = 1.0;
          for (int i = 0; i < SAMPLES; i++) {
            uv += step;
            sum += texture2D(tLight, uv).rgb * weight;
            weight *= 0.965;
          }
          gl_FragColor = vec4(sum / float(SAMPLES), 1.0);
        }`,
    });
    this.strength = 0; // set every frame by main.js; 0 switches the pass off
    this.needsSwap = false; // (it leaves the picture as it is: FinishPass adds the shafts)
  }

  /** Aims the shafts. `sun` is the sun's position on screen (0..1 each way); `strength` 0 turns them off. */
  aim(sunX, sunY, strength, aspect) {
    this.rays.uniforms.uSun.value.set(sunX, sunY);
    this.pick.uniforms.uSun.value.set(sunX, sunY);
    this.pick.uniforms.uAspect.value = aspect;
    this.strength = strength;
    this.enabled = strength > 0.003;
  }

  setSize(width, height) {
    this.target.setSize(Math.max(1, Math.ceil(width / 2)), Math.max(1, Math.ceil(height / 2)));
    this.light.setSize(Math.max(1, Math.ceil(width / 4)), Math.max(1, Math.ceil(height / 4)));
    this.pick.uniforms.uTexel.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
  }

  render(renderer, writeBuffer, readBuffer) {
    this.pick.uniforms.tDiffuse.value = readBuffer.texture;
    this.quad.material = this.pick;
    renderer.setRenderTarget(this.light);
    this.quad.render(renderer);

    this.rays.uniforms.tLight.value = this.light.texture;
    this.quad.material = this.rays;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    // (the shafts are laid over the picture by FinishPass, with the bloom and grade, in one go)
  }}

/**
 * Works out hill shadows for the whole world in one GPU pass over its height
 * map: for each spot, steps toward the sun and records the lowest height from
 * which the sun would clear every hill on the way (and how far off the highest
 * of them is). Re-run whenever the sun has moved a little.
 */
export class HillShadowBaker {
  constructor(renderer, heightTexture) {
    const H = CONFIG.atmosphere.hillShadows;
    this.renderer = renderer;
    this.enabled = H.steps > 0;
    this.last = new THREE.Vector3(0, -1, 0);
    if (!this.enabled) return;
    const size = heightTexture.image.width;
    this.target = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    const start = 2;
    const growth = Math.pow(H.reach / start, 1 / Math.max(1, H.steps - 1));
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uHeightMap: { value: heightTexture },
        uTexels: { value: size },
        uSize: { value: CONFIG.terrain.size },
        uSeabed: { value: -CONFIG.terrain.seabedDepth },
        uLight: { value: new THREE.Vector3(0, 1, 0) },
      },
      vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uHeightMap;
        uniform float uTexels;
        uniform float uSize;
        uniform float uSeabed;
        uniform vec3 uLight;
        varying vec2 vUv;
        float ground(vec2 xz) {
          vec2 uv = xz / uSize + 0.5;
          if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return uSeabed;
          return texture2D(uHeightMap, (uv * (uTexels - 1.0) + 0.5) / uTexels).r;
        }
        void main() {
          vec2 xz = (vUv - 0.5) * uSize;
          float clearHeight = -1e4;
          float blockerAt = 0.0;
          float t = ${start.toFixed(1)};
          for (int i = 0; i < ${H.steps}; i++) {
            // Standing at height y here, the sun clears the ground t metres along its ray if y > ground - t * rise.
            float needed = ground(xz + uLight.xz * t) - t * uLight.y;
            if (needed > clearHeight) { clearHeight = needed; blockerAt = t; }
            t *= ${growth.toFixed(5)};
          }
          gl_FragColor = vec4(clearHeight, blockerAt, 0.0, 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
    atmosphere.uAtmoHillMap.value = this.target.texture;
  }

  /** Re-bakes if the light (sun or moon) has moved enough to matter. */
  update(lightDir) {
    if (!this.enabled || lightDir.y <= 0 || this.last.distanceToSquared(lightDir) < 0.003 ** 2) return;
    this.last.copy(lightDir);
    this.material.uniforms.uLight.value.copy(lightDir);
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.target);
    this.quad.render(this.renderer);
    this.renderer.setRenderTarget(previous);
  }
}
