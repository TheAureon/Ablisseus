// Sky dome, sun/moon light, ambient light, fog and stars — all driven by the
// time-of-day keyframes in CONFIG.sky.

import * as THREE from 'three';
import { CONFIG } from '../config.js';
import cloudCoverUrl from './textures/clouds-a.jpg';
import cloudLightUrl from './textures/clouds-l.jpg';
import cloud2CoverUrl from './textures/clouds2-a.jpg';
import cloud2LightUrl from './textures/clouds2-l.jpg';

/** How far past shadowDistance the cached shadow area reaches, as a share of it (see main.js). */
export const SHADOW_MARGIN = 0.2;

// Pre-parse keyframes: colour strings become THREE.Color, numbers stay numbers.
const keyframes = CONFIG.sky.keyframes.map((k) =>
  Object.fromEntries(Object.entries(k).map(([key, v]) => [key, typeof v === 'string' ? new THREE.Color(v) : v])),
);

/** Blends the two keyframes surrounding time `t` into `out`. */
function sampleKeyframes(t, out) {
  let i = keyframes.findIndex((k) => k.t > t);
  if (i <= 0) i = keyframes.length - 1;
  const a = keyframes[i - 1];
  const b = keyframes[i];
  const f = THREE.MathUtils.clamp((t - a.t) / (b.t - a.t || 1), 0, 1);
  for (const key in a) {
    if (a[key].isColor) (out[key] ??= new THREE.Color()).copy(a[key]).lerp(b[key], f);
    else out[key] = a[key] + (b[key] - a[key]) * f;
  }
  return out;
}

const skyVertex = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }`;

const skyFragment = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uSunDir;        // toward the sun (may be below the horizon)
  uniform vec3 uLightDir;      // toward whichever of sun or moon is up: what lights the clouds
  uniform vec3 uSunColor;
  uniform float uSunStrength;
  uniform float uMoonStrength;
  uniform float uTime;
  uniform float uNight;        // 0 by day … 1 at night
  uniform float uCloudCover;   // 0 clear … 1 overcast
  uniform float uCirrus;       // amount of high wispy cloud
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShade;
  uniform sampler2D uCloudA;   // photographed clouds, cut out of a real sky: cover (0 sky .. 1 solid cloud)
  uniform sampler2D uCloudL;   // ...and their brightness in the photo (texture and form)
  uniform sampler2D uCloud2A;  // a second photographed sky: small, scattered fair-weather clouds
  uniform sampler2D uCloud2L;
  uniform float uCloudPhoto;   // 1: photographed clouds; 0: the drawn ones
  uniform float uSkyChange;    // seconds for one full round of the weather: big heaps, then fair weather, and back
  uniform float uAurora;
  uniform float uMilkyWay;
  uniform float uStarDensity;
  uniform float uStarBrightness;
  uniform float uTwinkle;
  uniform float uStarTurn;     // the stars wheel slowly through the night
  uniform vec3 uPlanetDir;
  uniform float uPlanetSize;   // angular radius in radians (0 = no planet)
  uniform vec3 uPlanetColorA;
  uniform vec3 uPlanetColorB;
  varying vec3 vDir;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec3 hash3(vec3 p) {
    p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6)));
    return fract(sin(p) * 43758.5453);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.0; a *= 0.5; }
    return v;
  }
  // Billows: round domes at every scale, the cauliflower surface of cumulus. Each cell holds
  // one dome (cell noise), so the heaps are rounded, not veined.
  vec2 hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
  // Returns the height of the highest dome here (x) and which way its surface faces (yz).
  vec3 domes(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    // (blended smoothly where domes meet, so heaps merge without creases)
    float sum = 0.0; vec2 lean = vec2(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 g = vec2(float(x), float(y));
      vec2 o = hash2(i + g);
      float r = 0.55 + 0.45 * o.y;                       // each dome its own size
      vec2 off = (f - (g + o * 0.8 + 0.1)) / r;
      float h = sqrt(max(0.0, 1.0 - dot(off, off)));     // a hemisphere's height
      float w = exp(h * 12.0) - 1.0;
      sum += w; lean += off * w;
    }
    return vec3(log(1.0 + sum) / 12.0, lean / max(sum, 1e-4));
  }
  // Heaps of domes at three sizes; .yz is the surface's lean of the dome on top (for lighting).
  vec3 billow(vec2 p) {
    vec3 a = domes(p), b = domes(p * 2.3 + 7.0), c = domes(p * 5.1 + 13.0);
    return vec3(a.x * 0.55 + b.x * 0.3 + c.x * 0.15, a.yz * 0.55 + b.yz * 0.3 + c.yz * 0.15);
  }
  float fbm3(vec2 p) {   // fewer octaves, for the lighting samples
    float v = 0.0; float a = 0.5;
    for (int i = 0; i < 3; i++) { v += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.0; a *= 0.5; }
    return v / 0.875;
  }

  // One layer of stars: a star sits somewhere in some of the cells of a grid
  // wrapped around the sky. Each is drawn about a pixel wide whatever the
  // screen, with its own brightness, colour and twinkle.
  vec3 starLayer(vec3 dir, float cells, float density, float brightness) {
    vec3 p = dir * cells;
    vec3 cell = floor(p);
    vec3 h = hash3(cell);
    if (h.x > density) return vec3(0.0);
    vec3 star = normalize(cell + 0.3 + hash3(cell + 7.1) * 0.4);
    float angle = length(cross(dir, star));
    float pixel = max(length(fwidth(dir)), 1e-5);
    float glow = exp(-pow(angle / (pixel * 0.9), 2.0));
    float twinkle = 1.0 - uTwinkle * (0.5 + 0.5 * sin(uTime * (1.7 + h.y * 4.0) + h.z * 60.0)) * smoothstep(0.35, 0.0, dir.y);
    vec3 tint = mix(vec3(0.72, 0.82, 1.0), vec3(1.0, 0.86, 0.66), h.z);   // blue-white to warm
    return tint * glow * (0.15 + 0.85 * pow(h.y, 4.0)) * brightness * 2.2 * twinkle;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = max(dir.y, 0.0);
    float day = smoothstep(-0.12, 0.08, uSunDir.y);
    float lowSun = 1.0 - smoothstep(0.0, 0.42, uSunDir.y);
    float s = max(dot(dir, uSunDir), 0.0);   // closeness to the sun
    vec3 flatSun = normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + 1e-5);
    float sunSide = dot(normalize(vec3(dir.x, 0.0, dir.z) + 1e-5), flatSun) * 0.5 + 0.5;   // 1 under the sun … 0 opposite

    // ── The air itself ──
    // Zenith to horizon, with a soft pale haze band just above the horizon.
    // A low sun colours the horizon on its own side only; away from it the horizon is a cool
    // blue-grey (where the earth's shadow and the pink belt rise later).
    vec3 horizon = mix(uHorizon, vec3(dot(uHorizon, vec3(0.3, 0.59, 0.11))) * vec3(0.78, 0.88, 1.12),
                       lowSun * pow(1.0 - sunSide, 1.3) * 0.85);
    vec3 col = mix(horizon, uTop, pow(h, 0.42));
    // At sunrise and sunset, toward the sun, the sky doesn't blend straight from the orange
    // horizon into the blue (orange and blue mixed make mauve): it passes through a pale,
    // yellowish band first, then a clear, whitish blue, as in a real evening sky.
    {
      float hl = dot(horizon, vec3(0.3, 0.59, 0.11));
      vec3 pale = mix(horizon, vec3(hl) * vec3(1.12, 1.04, 0.86) + 0.03, 0.6);
      vec3 clearBlue = mix(uTop, vec3(dot(uTop, vec3(0.3, 0.59, 0.11))) * vec3(0.86, 1.0, 1.2) + 0.04, 0.35);
      vec3 evening = mix(horizon, pale, smoothstep(0.0, 0.12, h));
      evening = mix(evening, clearBlue, smoothstep(0.08, 0.55, h));
      evening = mix(evening, uTop, smoothstep(0.45, 1.0, h));
      col = mix(col, evening, lowSun * smoothstep(-0.2, 0.0, uSunDir.y) * smoothstep(0.15, 0.75, sunSide));
    }
    col = mix(col, horizon * 1.06 + 0.02, exp(-h * 11.0) * 0.45);
    // Afterglow: once the sun is down, a band of orange and red lingers low over where it set.
    float afterglow = smoothstep(-0.16, -0.06, uSunDir.y) * (1.0 - smoothstep(-0.02, 0.04, uSunDir.y));
    col = mix(col, vec3(1.0, 0.46, 0.24) * 0.9, afterglow * pow(sunSide, 2.5) * exp(-h * 9.0) * 0.75);
    col = mix(col, vec3(1.0, 0.78, 0.5) * 0.55, afterglow * pow(sunSide, 3.0) * smoothstep(0.03, 0.1, h) * exp(-h * 6.0) * 0.35);
    // Light scattered by the air piles up around the sun: a broad warm glow and a tight bright aureole.
    // (its broad glow is a pale gold, never the deep orange of the sun itself: added to blue, that turns mauve)
    vec3 glowTint = mix(uSunColor, vec3(1.0, 0.93, 0.78), 0.5);
    col += uSunStrength * (glowTint * pow(s, 4.0) * 0.12 + glowTint * pow(s, 24.0) * 0.22 + uSunColor * pow(s, 260.0) * 0.55);
    // A low sun floods its side of the sky with colour, most of all near the horizon…
    float sunBand = lowSun * pow(sunSide, 3.0) * exp(-h * 5.0);
    col = mix(col, uSunColor * (0.85 + 0.4 * day), sunBand * 0.55 * smoothstep(-0.2, 0.0, uSunDir.y));
    // …while the far side stays cool, deepening toward violet overhead.
    col *= mix(vec3(1.0), vec3(0.9, 0.93, 1.06), (1.0 - sunSide) * lowSun * day * 0.6);
    // (only a touch: a real sunset sky stays blue overhead; the pink belongs low, opposite the sun)
    col = mix(col, col * vec3(0.96, 0.93, 1.03), lowSun * day * smoothstep(0.3, 0.9, h) * 0.3);

    // Twilight, opposite the sun: the earth's own shadow rises as a blue-grey
    // band along the horizon, with a pink glow (the belt of Venus) above it.
    float opposite = 1.0 - sunSide;
    float twilight = smoothstep(-0.24, -0.03, uSunDir.y) * (1.0 - smoothstep(0.03, 0.22, uSunDir.y));
    col = mix(col, col * vec3(0.6, 0.66, 0.88), twilight * pow(opposite, 2.0) * (1.0 - smoothstep(0.0, 0.07, h)) * 0.7);
    col += vec3(0.5, 0.22, 0.3) * twilight * pow(opposite, 2.0) * smoothstep(0.03, 0.09, h) * (1.0 - smoothstep(0.11, 0.3, h)) * 0.5;
    // Night: a faint green airglow hugging the horizon.
    col += vec3(0.03, 0.08, 0.05) * uNight * exp(-h * 14.0);

    // ── Stars and the Milky Way, wheeling slowly ──
    float sc = cos(uStarTurn), ss = sin(uStarTurn);
    vec3 sky = vec3(dir.x * sc - dir.y * ss, dir.x * ss + dir.y * sc, dir.z);
    vec3 stars = vec3(0.0);
    float band = 0.0;
    if (uNight > 0.01) {
      vec3 axis = normalize(vec3(0.45, 0.35, 0.82));
      // Measure position along and across the band, so its texture follows it
      // instead of smearing in blocks across the sky.
      vec3 b1 = normalize(cross(axis, vec3(0.0, 1.0, 0.0)));
      vec3 b2 = cross(axis, b1);
      float across = dot(sky, axis);
      float along = atan(dot(sky, b2), dot(sky, b1));
      band = exp(-pow(across / 0.2, 2.0));
      float clumps = fbm(vec2(along * 3.0, across * 9.0) + 5.0);
      float rift = exp(-pow((across - 0.03 * sin(along * 3.0)) / 0.045, 2.0)) * smoothstep(0.35, 0.7, fbm(vec2(along * 6.0, across * 20.0)));
      vec3 glow = vec3(0.55, 0.6, 0.78) * (0.35 + clumps * 0.9) * (1.0 - rift * 0.55);
      col += glow * band * uNight * uMilkyWay * smoothstep(0.0, 0.25, dir.y) * 0.22;

      float above = smoothstep(-0.02, 0.18, dir.y);
      // (A grid of n cells around has about 12·n² cells, so these fractions give ~9000 faint stars and ~700 bright ones.)
      stars += starLayer(sky, 170.0, (0.025 + band * 0.05) * uStarDensity, 0.7);   // many faint, thickest along the Milky Way
      stars += starLayer(sky, 62.0, 0.016 * uStarDensity, 1.4);                       // a few bright
      stars *= smoothstep(0.35, 0.9, uNight) * uStarBrightness * above;   // only once the sky is truly dark
    }

    // ── A vast pale world hanging low in the sky, lit by the same sun ──
    if (uPlanetSize > 0.0) {
      float cosAngle = dot(dir, uPlanetDir);
      float sinSize = sin(uPlanetSize);
      vec3 right = normalize(cross(uPlanetDir, vec3(0.0, 1.0, 0.0)));
      vec3 up = cross(right, uPlanetDir);
      vec2 disc = vec2(dot(dir, right), dot(dir, up)) / sinSize;
      float r2 = dot(disc, disc);
      if (cosAngle > 0.0 && r2 < 1.0) {
        vec3 n = normalize(disc.x * right + disc.y * up - sqrt(1.0 - r2) * uPlanetDir);
        float lit = smoothstep(-0.08, 0.35, dot(n, uSunDir));
        float bands = fbm(vec2(disc.y * 7.0 + fbm(disc * 3.0) * 0.8, disc.x * 1.3));
        vec3 surface = mix(uPlanetColorA, uPlanetColorB, bands) * lit;
        float edge = smoothstep(1.0, 0.92, r2);
        // By day it shows through the blue like a daytime moon; at night it glows, and hides the stars behind it.
        float presence = mix(0.34, 1.0, uNight);
        col = mix(col, col * (1.0 - 0.25 * presence) + surface * presence, edge);
        stars *= 1.0 - edge;
      }
      col += uPlanetColorB * pow(max(cosAngle, 0.0), 220.0 / max(uPlanetSize * 9.0, 0.2)) * 0.05 * mix(0.3, 1.0, uNight);
    }

    // ── The sun: a bright disc, darker toward its rim ──
    float sunAngle = acos(clamp(dot(dir, uSunDir), -1.0, 1.0));
    float sunR = 0.016;
    float sunDisc = 1.0 - smoothstep(sunR * 0.9, sunR * 1.05, sunAngle);
    float limb = sqrt(max(0.0, 1.0 - pow(sunAngle / sunR, 2.0)));
    col += uSunColor * uSunStrength * sunDisc * (0.55 + 0.45 * limb) * 9.0 * smoothstep(-0.01, 0.01, dir.y);

    // ── The moon, opposite the sun: grey seas on a pale face, and a soft halo ──
    vec3 moonDir = -uSunDir;
    float moonAngle = acos(clamp(dot(dir, moonDir), -1.0, 1.0));
    float moonR = 0.022;
    if (uMoonStrength > 0.0) {
      float face = 1.0 - smoothstep(moonR * 0.92, moonR, moonAngle);
      vec3 mr = normalize(cross(moonDir, vec3(0.0, 1.0, 0.0)));
      vec3 mu = cross(mr, moonDir);
      vec2 mp = vec2(dot(dir, mr), dot(dir, mu)) / moonR;
      float seas = smoothstep(0.45, 0.65, fbm(mp * 1.6 + 4.0));
      vec3 moon = vec3(0.92, 0.94, 1.0) * (1.0 - seas * 0.35) * (0.75 + 0.25 * sqrt(max(0.0, 1.0 - dot(mp, mp))));
      col = mix(col, moon * 1.6, face * uMoonStrength);
      col += vec3(0.6, 0.7, 1.0) * uMoonStrength * (pow(max(dot(dir, moonDir), 0.0), 900.0) * 0.5 + pow(max(dot(dir, moonDir), 0.0), 40.0) * 0.06);
      stars *= 1.0 - face;
    }

    // ── Aurora: slow curtains of light across the northern sky ──
    if (uAurora > 0.01 && dir.y > 0.03) {
      vec2 p = dir.xz / (dir.y + 0.35);
      float curtain = fbm(vec2(p.x * 1.6 + uTime * 0.02, p.y * 0.35 - uTime * 0.008));
      float ribbon = pow(1.0 - abs(curtain * 2.0 - 1.0), 11.0);
      float rays = 0.6 + 0.4 * vnoise(vec2(p.x * 26.0 + uTime * 0.15, uTime * 0.05));
      float where = smoothstep(0.03, 0.2, dir.y) * (1.0 - smoothstep(0.3, 0.75, dir.y)) * smoothstep(-0.2, 0.7, dir.z);
      vec3 hue = mix(vec3(0.15, 1.0, 0.55), vec3(0.6, 0.3, 1.0), smoothstep(0.15, 0.7, dir.y));
      col += hue * ribbon * rays * where * uAurora * 0.9;
    }

    // ── High cirrus: thin streaks combed out by the wind, first to catch the sunset ──
    float cloudShadowOnStars = 0.0;
    if (uCirrus > 0.01 && dir.y > 0.0) {
      vec2 cp = dir.xz / (dir.y + 0.32);
      vec2 streak = mat2(0.94, 0.34, -0.34, 0.94) * cp;
      // Only gently stretched: strongly stretched streaks all converge on the
      // horizon in perspective and read as rays of light.
      float wisp = fbm(vec2(streak.x * 1.3, streak.y * 2.8) + vec2(uTime * 0.006, 0.0));
      wisp *= fbm(cp * 1.1 + 9.0 + uTime * 0.003);
      float amount = smoothstep(0.32, 0.55, wisp) * uCirrus * smoothstep(0.05, 0.35, dir.y) * (1.0 - 0.85 * uNight);
      vec3 cirrus = mix(uCloudLit * 1.15, uSunColor * 1.5 + 0.1, lowSun * day * 0.75);
      cirrus += uSunColor * uSunStrength * pow(s, 6.0) * 0.8;
      col = mix(col, cirrus, amount * 0.42);
      cloudShadowOnStars = max(cloudShadowOnStars, amount);
    }

    // ── Cumulus: clouds with depth ──
    // Each cloud is a column between a flat base and a higher, lumpy top. The
    // same pattern is sampled where the line of sight crosses the base and
    // where it crosses the top, so looking up you see a dark, flat underside,
    // and toward the horizon its bright sides and sunlit tops rise above it.
    if (uCloudPhoto > 0.5 && uCloudCover > 0.01 && dir.y > 0.0) {
      // ── Photographed cumulus ──
      // A real sky, photographed all round and cut out, laid over our own sky. It drifts
      // slowly round, and a slow flow bends it and a slow tide grows and thins each cloud,
      // so shapes keep changing. The light comes from our sun, not the photo's: the photo
      // gives the clouds' outline, texture and thin, see-through edges.
      float az = atan(dir.z, dir.x) / 6.2831853;
      float el = asin(clamp(dir.y, 0.0, 1.0)) / 1.5707963;
      // (slow noise is measured on a plane above, not by angle round: angle jumps where it wraps,
      // and anything measured by it shows a seam there)
      vec2 sp = dir.xz / (dir.y + 0.35);
      vec2 flowP = sp * 2.6;
      vec2 flow = vec2(fbm3(flowP + vec2(uTime * 0.004, 0.0)), fbm3(flowP + 7.3 - vec2(0.0, uTime * 0.0035))) - 0.5;
      float u0 = az + uTime * 0.00018 + flow.x * 0.006;
      // (pick the seam-free copy of u, so the mip level never jumps where the panorama wraps)
      float uA = fract(u0);
      float uB = fract(u0 + 0.5) - 0.5;
      float u = fwidth(uA) <= fwidth(uB) + 1e-6 ? uA : uB;
      vec2 uv = vec2(u, clamp(el + flow.y * 0.008, 0.0, 0.999));
      // Which sky: the weather turns slowly from one photographed sky to the other and back.
      // They don't cross-fade: clouds of one dissolve here and there while the other's form,
      // place by place, as real weather changes.
      float turn = smoothstep(0.3, 0.7, 0.5 - 0.5 * cos(uTime * 6.2831853 / uSkyChange)); // (starting under the big heaps)
      float patchy = fbm3(sp * 3.0 + 3.7);
      float second = smoothstep(patchy - 0.18, patchy + 0.18, turn * 1.36 - 0.18);
      float cov = 0.0, thick = 0.0, lum = 0.0, lumSoft = 0.0;
      vec2 uvF = uv;
      if (second < 0.999) {
        cov = texture2D(uCloudA, uv).r;
        thick = texture2D(uCloudA, uv, 3.0).r;          // (blurred: how deep in the cloud this is)
        lum = texture2D(uCloudL, uv).r;
        lumSoft = texture2D(uCloudL, uv, 4.0).r;
      }
      if (second > 0.001) {
        // (the second sky turns the other way round, so the two never line up)
        // (and it is laid in three times, a third of a turn apart, for a fuller sky of small clouds)
        vec2 uv2 = vec2(1.0 - uv.x + 0.31, uv.y);
        vec2 uv3 = vec2(1.0 - uv.x + 0.643, uv.y);
        vec2 uv4 = vec2(1.0 - uv.x + 0.977, uv.y);
        float c2 = texture2D(uCloud2A, uv2).r, c3 = texture2D(uCloud2A, uv3).r, c4 = texture2D(uCloud2A, uv4).r;
        uvF = c3 > c2 ? (c4 > c3 ? uv4 : uv3) : (c4 > c2 ? uv4 : uv2);
        cov = mix(cov, max(c2, max(c3, c4)), second);
        thick = mix(thick, texture2D(uCloud2A, uvF, 3.0).r, second);
        lum = mix(lum, texture2D(uCloud2L, uvF).r, second);
        lumSoft = mix(lumSoft, texture2D(uCloud2L, uvF, 4.0).r, second);
      }
      // Growing and thinning: a slow tide in where each cloud's edge lies.
      float tide = (fbm3(sp * 4.2 + vec2(uTime * 0.0025, -uTime * 0.002)) - 0.5) * 0.5;
      float edge0 = mix(0.42, -0.05, uCloudCover) + tide - 0.3 * second; // (the fair-weather photo's clouds are fainter: let more of each through)
      float alpha = smoothstep(edge0, edge0 + 0.55, cov) * smoothstep(0.0, 0.05, dir.y);
      if (alpha > 0.002) {
        // Our sun's side: where the cloud thins toward the light, that face is lit.
        float lightAz = atan(uLightDir.z, uLightDir.x) / 6.2831853;
        float dAz = fract(lightAz - az + 0.5) - 0.5;
        float dEl = asin(clamp(uLightDir.y, -1.0, 1.0)) / 1.5707963 - el;
        vec2 toLight = normalize(vec2(dAz * cos(el * 1.5707963), dEl) + 1e-5);
        vec2 stepL = vec2(toLight.x / max(cos(el * 1.5707963), 0.15), toLight.y) * 0.006;
        float thickL = mix(second < 0.999 ? texture2D(uCloudA, uv + stepL, 2.0).r : 0.0,
                           second > 0.001 ? texture2D(uCloud2A, uvF + vec2(-stepL.x, stepL.y), 2.0).r : 0.0, second);
        float detail = lum - lumSoft;                            // the photo's own billows and creases
        float litSide = clamp(0.5 + (thick - thickL) * 3.5 + detail * 1.6, 0.0, 1.0);
        litSide *= mix(1.0, 0.7, smoothstep(0.5, 0.95, thick) * (1.0 - litSide)); // (deep inside, light doesn't get through)
        float lightUp = smoothstep(-0.1, 0.4, uLightDir.y);
        // Shade on a cloud is a soft, cool grey, not the colour of the sky around it.
        vec3 shadeN = mix(vec3(dot(uCloudShade, vec3(0.3, 0.59, 0.11))), uCloudShade, 0.35);
        vec3 shade = mix(uCloudShade * 0.82, shadeN * 0.8, lowSun);
        // In daylight the lit faces are the day's light. As the sun sinks they catch its colour,
        // gold then orange then rose, brightest on the side of the sky the sun is in; clouds are
        // high, so they keep the last light a while after the sun has set at the ground, and
        // only then fade to grey.
        float sunUp = smoothstep(-0.14, 0.02, uSunDir.y);
        vec3 glowCol = mix(vec3(1.0, 0.5, 0.3), uSunColor, smoothstep(0.02, 0.3, uSunDir.y));
        glowCol = mix(vec3(0.95, 0.36, 0.38), glowCol, smoothstep(-0.1, 0.02, uSunDir.y));
        vec3 lit = mix(uCloudLit * 1.28, glowCol * mix(0.75, 1.55, pow(sunSide, 1.5)), lowSun * sunUp);
        lit = mix(shadeN * 0.95, lit, sunUp);
        // The photo's own light and shade leads (it is what makes them read as real clouds);
        // our sun's side only leans on it, so lit faces still turn toward our sun.
        float photoLit = clamp((lum - 0.22) / 0.72, 0.0, 1.0);
        float shading = clamp(photoLit * 0.85 + (litSide - 0.5) * 0.3 + 0.08, 0.0, 1.0);
        vec3 cloud = mix(shade, lit, shading * (0.6 + 0.4 * max(lightUp, lowSun * sunUp)));
        cloud *= 0.94 + detail * 0.25;
        // Thin edges glow when the light is behind them: light through the cloud.
        float lightBehind = pow(max(dot(dir, uLightDir), 0.0), 40.0); // (only close to the sun: no halo round every cloud)
        cloud += mix(uSunColor, glowCol, lowSun) * mix(1.0, 0.35, uNight) * (uSunStrength + uMoonStrength * 0.4) * lightBehind * (1.0 - thick) * smoothstep(0.15, 0.6, cov) * 1.4;
        // At night, clouds are dim grey shapes a little paler than the dark sky, faintly moonlit.
        vec3 nightCloud = col * 1.35 + vec3(0.025, 0.03, 0.04) * (0.3 + litSide) * uMoonStrength;
        cloud = mix(cloud, nightCloud, smoothstep(0.2, 0.9, uNight));
        cloud = mix(cloud, col, exp(-h * 9.0) * 0.6);
        col = mix(col, cloud, alpha * 0.96);
        cloudShadowOnStars = max(cloudShadowOnStars, alpha);
      }
    } else if (uCloudCover > 0.01 && dir.y > 0.0) {
      vec2 onPlane = dir.xz / (dir.y + 0.1);
      vec2 drift = vec2(uTime * 0.008, uTime * 0.003);
      float threshold = mix(0.72, 0.3, uCloudCover);   // more cover, lower threshold, more cloud
      vec2 uvBase = onPlane * 0.85 + drift;
      vec2 uvTop = onPlane * 0.85 * 1.45 + drift;   // a higher plane: the same place appears further along
      // Where clouds stand comes from broad noise; their outline and surface from billows, so
      // each is a heap of rounded towers with a crisp edge rather than a smear.
      float massBase = fbm(uvBase);
      float massTop = fbm(uvTop);
      float shapeBase = massBase * 0.82 + (billow(uvBase * 2.4 + 40.0).x - 0.45) * 0.18;
      vec3 heap = billow(uvTop * 2.4 + 40.0);
      float puffs = heap.x;
      float shapeTop = massTop * 0.8 + (puffs - 0.45) * 0.2;
      float base = smoothstep(threshold, threshold + 0.05, shapeBase);           // the underside: flat and sharp-edged
      float body = smoothstep(threshold - 0.02, threshold + 0.07, shapeTop);     // sides and tops: crisp, billowing edges
      float thick = smoothstep(threshold, threshold + 0.3, shapeTop);           // how deep into the cloud this is
      float alpha = max(base, body * 0.95) * smoothstep(0.0, 0.12, dir.y);
      if (alpha > 0.002) {
        // Light: thinner toward the sun or moon means this is the lit side.
        vec2 toLight = normalize(uLightDir.xz + 1e-4) * 0.07;
        // The cloud as a whole is lit on the side toward the light...
        float lightward = fbm3(uvTop + toLight) * 0.8;
        float massLit = clamp(0.5 + (massTop * 0.8 - lightward) * 6.0, 0.0, 1.0);
        // ...and each dome on its surface has its own sunny and shaded side.
        vec3 domeN = normalize(vec3(heap.y, max(puffs, 0.15), heap.z));
        vec3 L = normalize(vec3(normalize(uLightDir.xz + 1e-4).x, max(uLightDir.y, 0.05) * 1.4, normalize(uLightDir.xz + 1e-4).y));
        float domeLit = clamp(dot(domeN, L) * 0.6 + 0.45, 0.0, 1.0);
        float litSide = clamp(massLit * 0.45 + domeLit * 0.75 - 0.1, 0.0, 1.0);
        litSide *= mix(1.0, 0.65, thick * (1.0 - litSide)); // (deep inside, light doesn't get through)
        float lightUp = smoothstep(-0.1, 0.4, uLightDir.y);   // a high light reaches the tops; a low one only the sides
        vec3 sides = mix(uCloudShade * 0.85, uCloudLit * 1.3, litSide * (0.5 + 0.5 * lightUp));
        // (the tops of the heaps catch the most sun; their lower flanks sit in their own shade)
        sides *= mix(0.82, 1.08, smoothstep(0.35, 0.8, puffs));
        // The underside: darkest in the middle of a big cloud, paler toward its edges.
        float inner = smoothstep(threshold, threshold + 0.3, shapeBase);
        vec3 under = mix(uCloudLit * 0.92, uCloudShade * 0.72, inner);
        // Low sun shines up under the clouds, gilding the bases from below.
        under += uSunColor * (0.9 + 0.6 * day) * lowSun * smoothstep(-0.18, 0.02, uSunDir.y) * pow(sunSide, 1.5) * (1.0 - inner * 0.5) * 0.7;
        sides += uSunColor * (0.9 + 0.6 * day) * lowSun * smoothstep(-0.18, 0.02, uSunDir.y) * pow(sunSide, 1.5) * litSide * 0.5;
        // Where the base hides the body you see the underside; elsewhere, the sides.
        vec3 cloud = mix(sides, under, base);
        // Silver lining: thin edges glow when the light is behind them.
        float lightBehind = pow(max(dot(dir, uLightDir), 0.0), 7.0);
        cloud += uSunColor * mix(1.0, 0.35, uNight) * (uSunStrength + uMoonStrength * 0.4) * lightBehind * (1.0 - max(base, body)) * 1.6;
        // At night they are grey shapes against the stars, not glowing.
        cloud *= mix(1.0, 0.55, uNight);
        // Far clouds fade into the haze along the horizon.
        cloud = mix(cloud, col, exp(-h * 9.0) * 0.6);
        col = mix(col, cloud, alpha * 0.94);
        cloudShadowOnStars = max(cloudShadowOnStars, alpha);
      }
    }

    col += stars * (1.0 - cloudShadowOnStars);

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** @param renderer needed to capture the sky as light for the world (see skyLight below) */
/** One of the photographed-cloud maps: wraps all the way round, mipmapped, crisp at a slant. */
function cloudMap(url) {
  const t = new THREE.TextureLoader().load(url);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createSky(scene, renderer) {
  const r = CONFIG.render;

  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1500, 32, 16),
    new THREE.ShaderMaterial({
      vertexShader: skyVertex,
      fragmentShader: skyFragment,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uLightDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color() },
        uSunStrength: { value: 1 },
        uMoonStrength: { value: 0 },
        uTime: { value: 0 },
        uNight: { value: 0 },
        uCloudCover: { value: CONFIG.sky.clouds.cover },
        uCirrus: { value: CONFIG.sky.clouds.cirrus },
        uStarDensity: { value: CONFIG.sky.stars.density },
        uStarBrightness: { value: CONFIG.sky.stars.brightness },
        uTwinkle: { value: CONFIG.sky.stars.twinkle },
        uStarTurn: { value: 0 },
        uCloudLit: { value: new THREE.Color() },
        uCloudShade: { value: new THREE.Color() },
        uCloudA: { value: cloudMap(cloudCoverUrl) },
        uCloudL: { value: cloudMap(cloudLightUrl) },
        uCloud2A: { value: cloudMap(cloud2CoverUrl) },
        uCloud2L: { value: cloudMap(cloud2LightUrl) },
        uCloudPhoto: { value: CONFIG.sky.clouds.photo ? 1 : 0 },
        uSkyChange: { value: CONFIG.sky.clouds.changeMinutes * 60 },
        uAurora: { value: 0 },
        uMilkyWay: { value: CONFIG.sky.milkyWay },
        uPlanetDir: { value: new THREE.Vector3(...CONFIG.sky.planet.direction).normalize() },
        uPlanetSize: { value: CONFIG.sky.planet.enabled ? THREE.MathUtils.degToRad(CONFIG.sky.planet.sizeDegrees) : 0 },
        uPlanetColorA: { value: new THREE.Color(CONFIG.sky.planet.colorA) },
        uPlanetColorB: { value: new THREE.Color(CONFIG.sky.planet.colorB) },
      },
    }),
  );
  dome.renderOrder = -2;
  dome.frustumCulled = false;

  // (Stars are drawn by the sky shader itself, so clouds, the moon and the planet hide them.)

  // Lights
  const sun = new THREE.DirectionalLight('#ffffff', 1);
  sun.castShadow = r.shadows;
  // With the shadow cache (main.js), the shadow area reaches a little past shadowDistance, so you can
  // walk a few metres before it has to be moved and redrawn. Its map grows to match: every shadow
  // keeps exactly the same sharpness.
  const shadowReach = r.shadowDistance * (r.shadowCache ? 1 + SHADOW_MARGIN : 1);
  sun.shadow.mapSize.setScalar(Math.ceil((r.shadowMapSize * shadowReach) / r.shadowDistance / 64) * 64);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -shadowReach;
  sc.right = sc.top = shadowReach;
  sc.near = 1;
  sc.far = 400;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.06;
  sun.shadow.camera.layers.enable(2); // (also the shadow stand-ins for nearby trees: SHADOW_PROXY_LAYER in scatter.js)
  sun.shadow.radius = r.shadowSoftness ?? 2.5; // (soft-edged, as real sunlight casts: the sun isn't a point)

  const ambient = new THREE.HemisphereLight('#ffffff', '#444444', 1);

  scene.fog = new THREE.FogExp2('#ffffff', 0.004);
  scene.add(dome, sun, sun.target, ambient);
  const snapped = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3();
  const AXIS_X = new THREE.Vector3(1, 0, 0);
  const AXIS_Y = new THREE.Vector3(0, 1, 0);

  // ── Sky light ──
  // Every so often the sky is captured into a soft, blurred image that lights
  // the world from every direction (scene.environment): blue from above, warm
  // on the sun's side, a little bounce from the ground below. Shaded sides of
  // things pick up the colour of the sky instead of going flat and dark, and
  // shiny surfaces such as water reflect it.
  const SL = CONFIG.atmosphere.skyLight;
  const skyLight = { target: null, timer: 0, generator: null, capturedAt: -1 };
  const envScene = new THREE.Scene();
  const envGround = new THREE.Mesh(new THREE.CircleGeometry(1400, 24).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#000000', fog: false, side: THREE.DoubleSide }));
  if (SL.enabled && renderer) {
    skyLight.generator = new THREE.PMREMGenerator(renderer);
    envScene.add(new THREE.Mesh(dome.geometry, dome.material)); // the same sky, at the origin
    envGround.position.y = -40;
    envScene.add(envGround);
  }
  function refreshSkyLight() {
    // The ground below the sky picture: what sunlit land actually sends back up. Grass and soil
    // reflect about a sixth of the light that falls on them (sun plus sky), in their own colour,
    // and that bounce is what lights tree trunks, the undersides of leaves and the shaded sides
    // of everything in a photograph. (The colour is set so that, after the sky light's overall
    // strength scales the picture, it comes out at that real brightness.)
    const tint = state.ambientGround;
    const top = Math.max(tint.r, tint.g, tint.b, 1e-4);
    const onGround = Math.max(lightDir.y, 0) * state.lightIntensity + state.ambientIntensity * 2.0; // sun (or moon) + sky
    const envStrength = Math.max(1e-3, state.ambientIntensity * SL.share * SL.strength);
    const bounce = (0.16 * onGround / Math.PI) / envStrength * SL.groundBounce;
    envGround.material.color.copy(tint).multiplyScalar(Math.max(bounce / top, SL.groundBounce * state.ambientIntensity));
    // Every recapture draws into the same picture. Left to itself the generator makes a new one each
    // time and the old one is thrown away: a fresh slab of graphics memory every few seconds, and
    // every material in the world re-checking its lighting setup for the new picture, which showed
    // as a small regular hitch.
    if (skyLight.target) skyLight.generator._allocateTarget = () => skyLight.target;
    const target = skyLight.generator.fromScene(envScene, 0, 1, 3000, { size: SL.size });
    if (scene.environment !== target.texture) scene.environment = target.texture;
    skyLight.target = target;
  }

  const state = {}; // current blended keyframe, readable by other systems
  const sunDir = new THREE.Vector3();
  const lightDir = new THREE.Vector3();

  /** @param t time of day 0..1   @param focus Vector3 the sky/shadows centre on (the camera) */
  /** @param extra { time, aurora } — seconds elapsed, and 0..1 aurora strength for where you stand */
  function update(t, focus, fogMultiplier = 1, extra = {}) {
    sampleKeyframes(t, state);

    const angle = (t - 0.25) * Math.PI * 2;
    sunDir.set(Math.cos(angle), Math.sin(angle), CONFIG.sky.sunTilt).normalize();
    const day = sunDir.y > 0;
    lightDir.copy(sunDir).multiplyScalar(day ? 1 : -1); // moon sits opposite the sun

    const u = dome.material.uniforms;
    u.uTop.value.copy(state.skyTop);
    u.uHorizon.value.copy(state.skyHorizon);
    u.uSunDir.value.copy(sunDir);
    u.uLightDir.value.copy(lightDir);
    u.uSunColor.value.copy(day ? state.lightColor : keyframes[Math.floor(keyframes.length / 2)].lightColor);
    u.uSunStrength.value = THREE.MathUtils.smoothstep(sunDir.y, -0.12, 0.05);
    u.uMoonStrength.value = THREE.MathUtils.smoothstep(-sunDir.y, -0.05, 0.1);
    u.uTime.value = extra.time ?? 0;
    u.uNight.value = state.stars;
    u.uCloudCover.value = CONFIG.sky.clouds.cover;
    u.uCirrus.value = CONFIG.sky.clouds.cirrus;
    u.uAurora.value = state.stars * (extra.aurora ?? 0);
    // Clouds take their colour from the light of the hour.
    const sunShare = Math.min(state.lightIntensity, 3) * 0.22;
    u.uCloudLit.value.copy(state.ambientSky).multiplyScalar(0.55 * state.ambientIntensity);
    u.uCloudLit.value.r += state.lightColor.r * sunShare;
    u.uCloudLit.value.g += state.lightColor.g * sunShare;
    u.uCloudLit.value.b += state.lightColor.b * sunShare;
    u.uCloudShade.value.copy(state.skyTop).lerp(state.skyHorizon, 0.55).multiplyScalar(0.8);

    dome.position.copy(focus);
    u.uStarTurn.value = angle * 0.5;

    sun.color.copy(state.lightColor);
    sun.intensity = state.lightIntensity;
    // The shadow area follows you in whole shadow-map pixels (seen from the sun), so it holds still
    // between steps: no shimmering edges, and an unchanged shadow map can be reused (see main.js).
    snapped.copy(extra.shadowFocus ?? focus); // (your feet, not the bobbing camera: still while you stand)
    const texel = (sc.right - sc.left) / sun.shadow.mapSize.x;
    side.crossVectors(lightDir, Math.abs(lightDir.y) > 0.99 ? AXIS_X : AXIS_Y).normalize();
    up.crossVectors(side, lightDir).normalize();
    const a = snapped.dot(side);
    const b = snapped.dot(up);
    snapped.addScaledVector(side, Math.round(a / texel) * texel - a).addScaledVector(up, Math.round(b / texel) * texel - b);
    sun.position.copy(snapped).addScaledVector(lightDir, 200);
    sun.target.position.copy(snapped);

    ambient.color.copy(state.ambientSky);
    ambient.groundColor.copy(state.ambientGround);
    ambient.intensity = state.ambientIntensity;

    if (skyLight.generator) {
      // The sky light takes over most of the soft light; the simple ambient keeps a little.
      ambient.intensity = state.ambientIntensity * (1 - SL.share);
      scene.environmentIntensity = state.ambientIntensity * SL.share * SL.strength;
      skyLight.timer -= extra.dt ?? 0;
      // Recapture every few seconds, and at once if the time of day has jumped (the G panel slider).
      const jumped = Math.abs(t - skyLight.capturedAt) > 0.004 && Math.abs(t - skyLight.capturedAt) < 0.996;
      if (skyLight.timer <= 0 || !skyLight.target || jumped) {
        skyLight.timer = SL.refreshSeconds;
        skyLight.capturedAt = t;
        refreshSkyLight();
      }
    }

    scene.fog.color.copy(state.skyHorizon);
    scene.fog.density = state.fogDensity * fogMultiplier;
  }

  return { update, state, lightDir, sunDir, sun };
}
