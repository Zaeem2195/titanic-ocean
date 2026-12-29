import * as THREE from 'three';
import { wavesGLSL, MAX_WAVE_AMP, bowSurge } from './waves.js';
import { HALF_BEAM_GLSL } from './hullform.js';
import { PANO_GLSL, SUN_IRRADIANCE } from './atmosphere.js';
import { WaveSpectrum, createFoamTexture, CASCADES, CASCADE_MSS } from './spectrum.js';

/**
 * Build a radial XZ ocean mesh centered at (0, 0, 0) reaching ~48 km.
 */
const MAX_BOATS = 24;

function createRadialOceanGeometry(rings, segments) {
  const positions = new Float32Array((1 + rings * segments) * 3);
  const indices = new Uint32Array(segments * 3 + (rings - 1) * segments * 6);
  const ratio = Math.pow(48000 / 0.8, 1 / (rings - 1));

  let p = 3; // vertex 0 stays at the origin
  for (let i = 0; i < rings; i++) {
    const r = 0.8 * Math.pow(ratio, i);
    // Offset every other ring by half a segment for an even triangle pattern
    const off = (i % 2) * 0.5;
    for (let j = 0; j < segments; j++) {
      const a = ((j + off) / segments) * Math.PI * 2;
      positions[p++] = r * Math.cos(a);
      positions[p++] = 0;
      positions[p++] = r * Math.sin(a);
    }
  }

  let q = 0;
  for (let j = 0; j < segments; j++) {
    indices[q++] = 0;
    indices[q++] = 1 + ((j + 1) % segments);
    indices[q++] = 1 + j;
  }
  for (let i = 0; i < rings - 1; i++) {
    const row0 = 1 + i * segments;
    const row1 = row0 + segments;
    for (let j = 0; j < segments; j++) {
      const jn = (j + 1) % segments;
      const a = row0 + j;
      const b = row1 + j;
      const c = row1 + jn;
      const d = row0 + jn;
      if (i % 2 === 0) {
        indices.set([a, d, b, d, c, b], q);
      } else {
        indices.set([a, d, c, a, c, b], q);
      }
      q += 6;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  return geom;
}

// Finely meshed stretch of sea around the bow (ship-local metres), where the wave curls and breaks
const PATCH = { x0: 58, x1: 147, z: 33 };

function createBowPatchGeometry(nx = 280, nz = 240) {
  const positions = new Float32Array((nx + 1) * (nz + 1) * 3);
  const indices = new Uint32Array(nx * nz * 6);
  let p = 0;
  for (let i = 0; i <= nx; i++) {
    // Tightest at the stem and against the plating
    const s = i / nx;
    const x = PATCH.x1 - (PATCH.x1 - PATCH.x0) * (0.55 * s + 0.45 * s * s);
    for (let j = 0; j <= nz; j++) {
      const t = (j / nz) * 2 - 1;
      positions[p++] = x;
      positions[p++] = 0;
      positions[p++] = PATCH.z * (0.4 * t + 0.6 * t * Math.abs(t));
    }
  }
  let q = 0;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < nz; j++) {
      const a = i * (nz + 1) + j;
      const b = a + nz + 1;
      indices.set((i + j) % 2 ? [a, b, a + 1, b, b + 1, a + 1] : [a, b, b + 1, a, b + 1, a + 1], q);
      q += 6;
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3((PATCH.x0 + PATCH.x1) / 2, 0, 0), 62);
  return geom;
}

const cascadeGLSL = CASCADES.map((c, i) => {
  const co = Math.cos(c.rot).toFixed(6);
  const si = Math.sin(c.rot).toFixed(6);
  // GLSL matrices are column-major: this rotates world xz into the patch, and back again
  return `
    const mat2 ROT${i} = mat2(${co}, ${si}, -${si}, ${co});
    const mat2 INV${i} = mat2(${co}, -${si}, ${si}, ${co});
    const float SIZE${i} = ${c.size.toFixed(3)};
    const float MSS${i} = ${CASCADE_MSS[i].toFixed(6)};`.replace(/--/g, '');
}).join('\n');

const WAKE_GLSL = /* glsl */ `
  uniform vec2 uShipPos;
  uniform float uShipYaw;
  uniform float uWakeCurve; // 1 / radius of the turn she is making
  uniform float uWakeStrength;
  uniform float uBowSurge;
  uniform sampler2D uFoamTex;
  ${HALF_BEAM_GLSL}

  // Smooth noise, eight lumps per unit
  float lump(vec2 p) { return clamp((textureLod(uFoamTex, p, 1.0).b - 0.5) * 1.5 + 0.5, 0.0, 1.0); }

  // The wave the stem throws off. a = metres aft of the stem; noise is fixed to the sea, so
  // surges in the crest run aft along the hull as the ship drives past them.
  void bowCrest(float a, vec2 xz, float side, out float line, out float width, out float amp) {
    float ap = max(a, 0.0);
    float n = lump(vec2(xz.x / 74.0, side * 0.29 + 0.11));
    float n2 = lump(vec2(xz.x / 23.0, side * 0.41 + 0.63));
    line = 0.45 + 0.17 * ap + (n - 0.5) * min(ap * 0.20, 3.2) + (n2 - 0.5) * min(ap * 0.07, 0.9);
    width = 0.62 + 0.060 * ap;
    // Climbs straight from the stem, then dies away aft
    amp = 2.55 * uBowSurge * (1.0 - exp(-max(a + 0.4, 0.0) / 4.6)) * exp(-ap / 29.0) * (0.56 + 0.56 * n + 0.32 * n2);
  }

  vec2 toShip(vec2 xz) {
    vec2 rel = xz - uShipPos;
    float cy = cos(uShipYaw), sy = sin(uShipYaw);
    vec2 l = vec2(rel.x * cy - rel.y * sy, rel.x * sy + rel.y * cy);
    // The wake lies along the way she came
    float aft = max(-110.0 - l.x, 0.0);
    l.y += clamp(0.5 * uWakeCurve * aft * aft, -0.8 * aft, 0.8 * aft);
    return l;
  }

  // Bow wave, diverging Kelvin arms, transverse stern waves and the hollow behind the screws
  float shipWakeHeight(vec2 xz) {
    vec2 l = toShip(xz);
    float lx = l.x, az = abs(l.y);
    float w = shipHalfBeam(lx);

    float h = 0.0;
    float a = 133.6 - lx;
    if (a > -9.0 && a < 150.0 && az < 48.0) {
      float ap = max(a, 0.0);
      float d = az - w;
      float line, width, amp;
      bowCrest(a, xz, sign(l.y), line, width, amp);
      // Steep outer face, long easy back
      float u = (d - line) / width;
      h += amp * exp(-u * u * (u > 0.0 ? 1.9 : 0.5));
      // Thin sheet riding up the plating, and the cushion shouldered ahead of the stem
      h += 0.95 * uBowSurge * smoothstep(-0.4, 2.4, a) * exp(-ap / 10.0) * exp(-max(d, 0.0) / 0.6);
      h += 0.50 * uBowSurge * exp(-(a + 0.8) * (a + 0.8) / 7.0) * exp(-az * az / 5.0);
      // Hollow left alongside once the wave has peeled away
      float t = d / (3.0 + 0.10 * ap);
      h -= 0.70 * smoothstep(12.0, 32.0, ap) * exp(-ap / 52.0) * exp(-t * t);
      // Heaped, broken water tumbling in behind the crest
      float broken = smoothstep(1.3, -0.2, u) * smoothstep(0.5, 6.0, a) * exp(-ap / 44.0);
      if (broken > 0.01) {
        h += broken * ((lump(xz / 26.0) - 0.5) * 0.62 + (lump(xz.yx / 10.5 + 0.37) - 0.5) * 0.36);
      }
    }

    if (lx < 118.0 && lx > -640.0) {
      float aft = 118.0 - lx;
      float arm = 3.0 + aft * 0.335;
      float d = az - arm;
      float width = 5.0 + aft * 0.045;
      float env = smoothstep(0.0, 40.0, aft) * exp(-aft / 230.0);
      h += env * exp(-(d * d) / (width * width)) * cos(d * 0.42 + aft * 0.03) * 0.55;
    }
    if (lx < -120.0 && lx > -640.0) {
      float aft = -120.0 - lx;
      float lane = exp(-(az * az) / pow(16.0 + aft * 0.16, 2.0));
      // Transverse wavelength for 11 m/s is about 77 m
      h += lane * cos(aft * 0.0815 + 2.4) * 0.42 * exp(-aft / 260.0) * smoothstep(0.0, 14.0, aft);
      float st = az / 6.0;
      h -= 0.45 * exp(-st * st) * smoothstep(0.0, 10.0, aft) * exp(-aft / 26.0);
    }
    return h * uWakeStrength;
  }
`;

/** Height of the sea (swell, wind waves and the ship's own waves) for things that spring from it. */
export const SEA_HEIGHT_GLSL = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uDisp0;
  uniform sampler2D uDisp1;
  ${wavesGLSL()}
  ${cascadeGLSL}
  ${WAKE_GLSL}

  vec2 fromShip(vec2 l) {
    float cy = cos(uShipYaw), sy = sin(uShipYaw);
    return uShipPos + vec2(l.x * cy + l.y * sy, -l.x * sy + l.y * cy);
  }

  vec3 seaMotion(vec2 xz) {
    vec3 n;
    float chop = mix(0.25, 1.0, clamp(uSeaState, 0.0, 1.0)) * max(1.0, uSeaState);
    vec3 d0 = textureLod(uDisp0, ROT0 * xz / SIZE0, 0.0).xyz;
    vec3 d1 = textureLod(uDisp1, ROT1 * xz / SIZE1, 1.0).xyz;
    d0.xz = INV0 * d0.xz;
    d1.xz = INV1 * d1.xz;
    return gerstner(xz, uTime, 1.0, n) + d0 * uSeaState + d1 * chop;
  }

  // Waves carry the surface sideways as well as up, so look for the water that is over this spot now
  float seaHeight(vec2 spot) {
    vec2 from = spot - seaMotion(spot).xz;
    from = spot - seaMotion(from).xz;
    return seaMotion(from).y + shipWakeHeight(spot);
  }
`;

const VERTEX = /* glsl */ `
  uniform float uTime;
  uniform vec3 uEye;
  uniform float uRingStep;
  uniform int uBoatCount;
  uniform vec3 uBoats[${MAX_BOATS}]; // x, z, and 1 once afloat
  uniform sampler2D uDisp0;
  uniform sampler2D uDisp1;

  varying vec3 vWorld;
  varying vec2 vXZ;
  varying vec2 vShipXZ;
  varying vec3 vSwellN;
  varying float vHeight;

  #include <common>
  #include <shadowmap_pars_vertex>

  ${wavesGLSL()}
  ${cascadeGLSL}
  ${WAKE_GLSL}

  void main() {
    vec4 baseWorld = modelMatrix * vec4(position, 1.0);
    vec2 xz = baseWorld.xz;
    float dist = length(xz - uEye.xz);

    vec3 swellN;
    vec3 disp = gerstner(xz, uTime, dist, swellN);

    // Skip wave detail that the mesh is too coarse to carry at this distance
    float spacing = max(0.05, dist * uRingStep);
    #ifdef BOW_PATCH
      // Full detail inside, easing to the surrounding mesh at the rim so the two surfaces meet
      float rim = min(min(${PATCH.x1.toFixed(1)} - position.x, position.x - ${PATCH.x0.toFixed(1)}), ${PATCH.z.toFixed(1)} - abs(position.z));
      spacing = mix(spacing, min(spacing, 0.35), smoothstep(0.5, 7.0, rim));
    #endif
    float lod0 = max(0.0, log2(spacing * 256.0 / SIZE0));
    float lod1 = max(0.0, log2(spacing * 256.0 / SIZE1));
    vec3 d0 = textureLod(uDisp0, ROT0 * xz / SIZE0, lod0).xyz;
    vec3 d1 = textureLod(uDisp1, ROT1 * xz / SIZE1, lod1).xyz;
    d0.xz = INV0 * d0.xz;
    d1.xz = INV1 * d1.xz;
    float chop = mix(0.25, 1.0, clamp(uSeaState, 0.0, 1.0)) * max(1.0, uSeaState);
    // A boat rides the swell but smooths the short sea close alongside
    float calm = 1.0;
    for (int i = 0; i < uBoatCount; i++) calm = min(calm, 1.0 - 0.85 * uBoats[i].z * (1.0 - smoothstep(4.0, 11.0, length(xz + disp.xz - uBoats[i].xy))));
    disp += (d0 * uSeaState + d1 * chop) * calm;

    // The ship's own waves stay with the ship: judge them by where the water has been carried to
    vec2 at = xz + disp.xz;
    vShipXZ = at;
    vec2 l = toShip(at);
    if (uWakeStrength > 0.01 && abs(l.x) < 660.0 && abs(l.y) < 280.0) {
      disp.y += shipWakeHeight(at);
      #ifdef BOW_PATCH
        // The lip outruns the wave beneath it and pitches over
        float side = l.y < 0.0 ? -1.0 : 1.0;
        float line, width, amp;
        bowCrest(133.6 - l.x, at, side, line, width, amp);
        float u = (abs(l.y) - shipHalfBeam(l.x) - line) / width;
        float lip = exp(-(u - 0.1) * (u - 0.1) * 2.6) * amp * uWakeStrength;
        float cy = cos(uShipYaw), sy = sin(uShipYaw);
        vec2 push = vec2(0.22, 0.97 * side) * lip * 0.48;
        disp.xz += vec2(push.x * cy + push.y * sy, -push.x * sy + push.y * cy);
      #endif
    }

    vec4 worldPosition = vec4(baseWorld.xyz + disp, 1.0);
    vWorld = worldPosition.xyz;
    vXZ = xz;
    vSwellN = swellN;
    vHeight = disp.y;

    vec4 mvPosition = viewMatrix * worldPosition;
    gl_Position = projectionMatrix * mvPosition;

    vec3 objectNormal = swellN;
    #include <defaultnormal_vertex>
    #include <shadowmap_vertex>
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uSlope0;
  uniform sampler2D uSlope1;
  uniform sampler2D uSlope2;
  uniform float uPatchOn;
  uniform sampler2D uSkyEnv;
  uniform sampler2D uSkyLut;
  uniform sampler2D mirrorSampler;
  uniform mat4 textureMatrix;
  uniform float uTime;
  uniform float uSeaState;
  uniform vec3 uSunDirection;
  uniform vec3 uSunRadiance;
  uniform vec3 uSkyAmbient;
  uniform float uFogDensity;
  uniform vec3 uEye;
  uniform float uPixelAngle;
  uniform float uMaxWaveAmp;
  uniform float uHullMaskStrength;
  uniform vec2 uSinkCenter;
  uniform float uSinkChurn;
  uniform vec2 uSinkSize;
  uniform float uSinkBoil;
  uniform vec2 uIcebergPos;
  uniform vec2 uIcebergSize;
  uniform float uIcebergActive;
  uniform float uNightFactor;
  uniform vec3 uMoonDir;
  uniform vec3 uFlarePos;
  uniform float uFlareIntensity;
  uniform float uFloodActive;
  uniform float uWaterlineX;
  uniform float uFloodWidth;
  uniform float uPlungeRingTime;

  varying vec3 vWorld;
  varying vec2 vXZ;
  varying vec2 vShipXZ;
  varying vec3 vSwellN;
  varying float vHeight;

  #include <common>
  #include <packing>
  #include <lights_pars_begin>
  #include <shadowmap_pars_fragment>
  #include <shadowmask_pars_fragment>

  ${PANO_GLSL}
  ${cascadeGLSL}
  ${WAKE_GLSL}

  // Soft tiling noise, one unit per lattice cell
  float fbm(vec2 p) { return clamp((texture2D(uFoamTex, p * 0.125).b - 0.5) * 1.35 + 0.5, 0.0, 1.0); }

  // Turns a coverage amount into bubbly foam: dense where strong, broken lace where weak
  float foamLace(float amount, vec2 xz) {
    // A gentle fold hides the tiling without dragging the bubbles into streaks
    vec2 fold = vec2(texture2D(uFoamTex, xz / 61.0).b, texture2D(uFoamTex, xz.yx / 67.0 + 0.61).b) - 0.5;
    vec2 p = xz + fold * 3.2;
    float lace = texture2D(uFoamTex, p / 27.0).r * 0.34
               + texture2D(uFoamTex, p.yx / 11.3 + 0.37).r * 0.34
               + texture2D(uFoamTex, p / 4.7).r * 0.20
               + texture2D(uFoamTex, p.yx / 2.3).g * 0.12;
    float th = 1.0 - amount;
    return smoothstep(th * 0.60, th * 0.60 + 0.26, lace + amount * 0.18) * smoothstep(0.0, 0.14, amount);
  }

  // Height of the froth itself: clots, bubble rafts and fine fizz
  float foamBump(vec2 xz) {
    return texture2D(uFoamTex, xz / 17.0 + 0.17).b * 0.52
         + texture2D(uFoamTex, xz.yx / 6.3).b * 0.24
         + texture2D(uFoamTex, xz / 3.7 + 0.4).r * 0.14
         + texture2D(uFoamTex, xz.yx / 1.7).g * 0.10;
  }

  void main() {
    vec3 viewVec = uEye - vWorld;
    float dist = length(viewVec);
    vec3 V = viewVec / max(dist, 0.001);
    vec2 xz = vXZ;

    // --- Surface normal: swell + three wave patches + ship wake ------------------------------
    // Slow gusts roughen some patches of sea and leave others glassy
    float gust = texture2D(uFoamTex, xz / 1450.0 + vec2(uTime * 0.0021, -uTime * 0.0009)).b * 0.65
               + texture2D(uFoamTex, xz.yx / 410.0 - vec2(uTime * 0.004, 0.0)).b * 0.35;
    gust = mix(0.55, 1.35, smoothstep(0.30, 0.70, gust));
    float chop = mix(0.25, 1.0, clamp(uSeaState, 0.0, 1.0)) * max(1.0, uSeaState);
    float ripple = mix(0.35, 1.0, clamp(uSeaState, 0.0, 1.0)) * gust;

    vec2 uv0 = ROT0 * xz / SIZE0, uv1 = ROT1 * xz / SIZE1, uv2 = ROT2 * xz / SIZE2;
    vec4 s0 = texture2D(uSlope0, uv0);
    vec4 s1 = texture2D(uSlope1, uv1);
    vec4 s2 = texture2D(uSlope2, uv2);
    vec2 slope = -vSwellN.xz / max(vSwellN.y, 0.2);
    slope += (INV0 * s0.xy) * uSeaState / max(0.45, 1.0 + s0.z * 0.5 * uSeaState);
    slope += (INV1 * s1.xy) * chop * mix(1.0, gust, 0.6) / max(0.45, 1.0 + s1.z * 0.5 * chop);
    slope += (INV2 * s2.xy) * ripple;

    #ifndef BOW_PATCH
      vec2 cell = toShip(xz);
      if (uPatchOn > 0.5 && cell.x > ${(PATCH.x0 + 1).toFixed(1)} && cell.x < ${(PATCH.x1 - 1).toFixed(1)} && abs(cell.y) < ${(PATCH.z - 1).toFixed(1)}) discard;
    #endif
    vec2 ls = toShip(vShipXZ);
    float lx = ls.x, lz = ls.y, absZ = abs(lz);
    float wakeH = 0.0;
    if (uWakeStrength > 0.01 && abs(lx) < 660.0 && absZ < 280.0) {
      float e = clamp(dist * 0.0022, 0.22, 1.4);
      wakeH = shipWakeHeight(vShipXZ);
      slope += vec2(shipWakeHeight(vShipXZ + vec2(e, 0.0)) - wakeH, shipWakeHeight(vShipXZ + vec2(0.0, e)) - wakeH) / e;
    }
    vec3 N = normalize(vec3(-slope.x, 1.0, -slope.y));
    // Never let a facet turn away from the viewer
    N = normalize(N + V * max(0.0, 0.02 - dot(N, V)) * 1.2);

    // Slope variance lost to filtering returns as roughness, so distant sea shimmers correctly
    vec2 fw = vec2(length(dFdx(xz)), length(dFdy(xz)));
    float foot = max(fw.x, fw.y) * 0.7 + min(fw.x, fw.y) * 0.3;
    float lost = MSS0 * uSeaState * uSeaState * smoothstep(3.0, 30.0, foot)
               + MSS1 * chop * chop * smoothstep(0.5, 5.0, foot)
               + MSS2 * ripple * ripple * smoothstep(0.08, 0.9, foot);
    float mss = 0.0022 * ripple + lost;
    float sigma = sqrt(mss);

    // --- Sky and ship reflection --------------------------------------------------------------
    float NoV = max(dot(N, V), 0.0);
    float fresnel = 0.02 + 0.98 * pow(1.0 - NoV, 5.0 * exp(-2.69 * sigma)) / (1.0 + 22.7 * pow(sigma, 1.5));

    vec3 R = reflect(-V, N);
    // Rough water seen at a glancing angle mirrors higher sky than a flat plane would
    R.y = abs(R.y) + sigma * 0.55 * (1.0 - NoV);
    R = normalize(R);
    vec3 rdx = dFdx(R), rdy = dFdy(R);
    float skyLod = log2(1.0 + sigma * 95.0 + sqrt(max(dot(rdx, rdx), dot(rdy, rdy))) * 90.0);
    skyLod = clamp(skyLod, 0.0, 6.0);
    vec3 refl = textureLod(uSkyEnv, dirToPano(R), skyLod).rgb;

    // The mirror pass holds only solid objects. Follow the reflected ray to the hull (or berg)
    // and look that point up, which stretches and breaks the reflection the way real waves do.
    vec2 Rl = toShip(uShipPos + R.xz);
    float w = shipHalfBeam(lx);
    float towardShip = -Rl.y * sign(lz);
    float tHit = towardShip > 0.02 ? max(absZ - w, 0.4) / towardShip : 140.0;
    if (uIcebergActive > 0.01) {
      tHit = min(tHit, max(1.0, length(vWorld.xz - uIcebergPos) - uIcebergSize.x * 0.8));
    }
    tHit = clamp(tHit, 0.4, 220.0);
    vec4 mc = textureMatrix * vec4(vWorld.x + R.x * tHit, max(0.05, R.y * tHit), vWorld.z + R.z * tHit, 1.0);
    vec2 muv = mc.xy / max(mc.w, 1e-3);
    float inside = step(0.0, mc.w)
                 * smoothstep(0.0, 0.02, muv.x) * smoothstep(1.0, 0.98, muv.x)
                 * smoothstep(0.0, 0.02, muv.y) * smoothstep(1.0, 0.98, muv.y);
    float blurPx = sigma * 3.4 * (tHit / (tHit + dist)) / uPixelAngle;
    // Where neighbouring pixels reflect far-apart points, sample a matching blur instead of stippling
    vec2 mdx = dFdx(muv) * vec2(1536.0, 864.0), mdy = dFdy(muv) * vec2(1536.0, 864.0);
    float gradLod = 0.5 * log2(max(max(dot(mdx, mdx), dot(mdy, mdy)), 1.0)) - 0.6;
    vec4 solid = textureLod(mirrorSampler, clamp(muv, 0.0, 1.0), clamp(max(gradLod, log2(1.0 + blurPx)), 0.0, 5.0)) * inside;
    refl = refl * (1.0 - clamp(solid.a, 0.0, 1.0)) + solid.rgb;

    // --- Light coming back out of the water ---------------------------------------------------
    // The shadow map looks along the sun, so a low sun's long shadows stay inside it far down-sun
    vec2 sunFlat = normalize(uSunDirection.xz + vec2(1e-5, 0.0));
    vec2 fromShip = vWorld.xz - uShipPos;
    float downSun = -dot(fromShip, sunFlat);
    float shSide = max(abs(fromShip.x * sunFlat.y - fromShip.y * sunFlat.x), abs(downSun) * uSunDirection.y);
    float shadowFade = (1.0 - smoothstep(140.0, 166.0, shSide)) * step(-380.0, downSun) * (1.0 - smoothstep(150.0, 540.0, downSun));
    float shadowMask = mix(1.0, getShadowMask(), shadowFade * smoothstep(-0.005, 0.03, uSunDirection.y));

    vec3 sunIn = uSunRadiance * (0.10 + max(uSunDirection.y, 0.0)) * shadowMask;
    vec3 scatterTint = vec3(0.0070, 0.0440, 0.0560);
    vec3 body = scatterTint * (uSkyAmbient * 1.6 + sunIn * 0.62);
    // Low sun shining through thin crests: the green-gold glow at the top of a wave
    float through = pow(max(dot(V, -normalize(vec3(uSunDirection.x, 0.0, uSunDirection.z))), 0.0), 3.0);
    float crest = clamp((vHeight + 0.15) * 0.42 / max(0.4, uSeaState), 0.0, 1.0);
    float facing = clamp(dot(slope, normalize(uSunDirection.xz + 1e-5)) * 2.2 + 0.35, 0.0, 1.0);
    body += vec3(0.015, 0.060, 0.062) * uSunRadiance * shadowMask * crest * crest * (through * 0.40 * facing + 0.022);
    // Sky light through steep faces
    body += vec3(0.012, 0.060, 0.062) * uSkyAmbient * clamp(length(slope) * 1.8, 0.0, 1.0);

    // --- Sun glitter: Beckmann facets, sharp up close and a broad golden road far away --------
    vec3 H = normalize(uSunDirection + V);
    float NoH = max(dot(N, H), 1e-3);
    float NoL = max(dot(N, uSunDirection), 0.0);
    float tan2 = (1.0 - NoH * NoH) / (NoH * NoH);
    float a2 = 2.0 * (mss * 0.5 + 0.00035);
    float D = exp(-tan2 / a2) / (3.14159 * a2 * NoH * NoH * NoH * NoH);
    float Fh = 0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0);
    float spec = D * Fh / (4.0 * max(NoV, 0.09) * max(NoL, 0.09)) * NoL;
    vec3 sunSpec = uSunRadiance * min(spec, 9.0) * shadowMask * smoothstep(-0.01, 0.01, uSunDirection.y);

    // Cold moonlight laid across the swell at night
    if (uNightFactor > 0.01) {
      vec3 Hm = normalize(uMoonDir + V);
      float mh = max(dot(N, Hm), 1e-3);
      float mt = (1.0 - mh * mh) / (mh * mh);
      float ma = 2.0 * (mss * 0.5 + 0.0009);
      float mD = exp(-mt / ma) / (3.14159 * ma * mh * mh * mh * mh);
      float mF = 0.02 + 0.98 * pow(1.0 - max(dot(V, Hm), 0.0), 5.0);
      sunSpec += vec3(0.30, 0.42, 0.60) * 0.10 * uNightFactor * min(mD * mF / (4.0 * max(NoV, 0.09)), 14.0);
    }

    // --- Distress flare light on the water ----------------------------------------------------
    vec3 flareGlow = vec3(0.0);
    float flareAtt = 0.0;
    if (uFlareIntensity > 0.01) {
      vec3 flareVec = uFlarePos - vWorld;
      vec3 flareDir = normalize(flareVec);
      flareAtt = min(1.35, uFlareIntensity / (1.0 + dot(flareVec, flareVec) * 0.00024));
      float fSpec = pow(max(dot(N, normalize(flareDir + V)), 1e-4), 72.0) * 1.15;
      float fDiff = max(dot(N, flareDir), 0.0) * 0.10;
      flareGlow = vec3(0.95, 0.97, 1.0) * flareAtt * (fSpec + fDiff);
    }

    // Hull contact occlusion
    float distOut = absZ - w;
    float nearHull = smoothstep(-142.0, -128.0, lx) * (1.0 - smoothstep(118.0, 137.0, lx));
    float hullAO = mix(1.0, mix(0.35, 1.0, smoothstep(0.0, 9.0, max(distOut, 0.0))), uHullMaskStrength * nearHull);
    body *= hullAO;

    // --- Foam ---------------------------------------------------------------------------------
    // Whitecaps where the surface folds over itself
    float squeeze = -(s0.z * uSeaState * 1.25 + s1.z * chop * 0.75) + (1.0 - vSwellN.y) * 1.5;
    float capPatch = fbm(xz * 0.045 + vec2(uTime * 0.02, 0.0));
    float crestFoam = smoothstep(0.42, 0.95, squeeze + (capPatch - 0.5) * 0.35 + (gust - 1.0) * 0.18 + (uSeaState - 1.0) * 0.12)
                    * smoothstep(0.1, 0.5, uSeaState);
    // Faint old foam drawn into wind streaks
    vec2 windUv = vec2(dot(xz, vec2(0.944, 0.330)) * 0.010, dot(xz, vec2(-0.330, 0.944)) * 0.075);
    float streaks = smoothstep(0.66, 0.92, texture2D(uFoamTex, windUv + uTime * 0.0006).b) * 0.20 * clamp(uSeaState, 0.0, 1.4) * gust;

    float outsideHull = mix(1.0, step(w - 0.1, absZ) + step(134.4, lx) + step(lx, -128.0), uHullMaskStrength);
    outsideHull = clamp(outsideHull, 0.0, 1.0);

    float wakeFoam = 0.0;
    float churned = 0.0;
    float glass = 0.0; // clear water lifted thin enough to glow
    float distOutBow = distOut;
    if (uWakeStrength > 0.01 && lx < 140.0 && lx > -1500.0 && absZ < 420.0) {
      float n1 = fbm(xz * 0.11);
      float n2 = fbm(xz * 0.034 + 4.2);
      float a = 133.6 - lx;
      float bowFoam = 0.0;
      if (a > -4.0 && a < 190.0 && absZ < 60.0) {
        float ap = max(a, 0.0);
        float line, width, amp;
        bowCrest(a, vShipXZ, lz < 0.0 ? -1.0 : 1.0, line, width, amp);
        float u = (distOutBow - line) / width;
        float tear = texture2D(uFoamTex, xz / 9.0).r;
        // Metres since this patch of sea was hit by the breaking crest: foam is fresh there and ages inward
        float since = max(0.0, ap - max(0.0, distOutBow - 0.45) / 0.17);
        float under = 1.0 - smoothstep(0.30, 1.55, u + (n1 - 0.5) * 1.1 + (tear - 0.4) * 0.9);
        float fresh = exp(-since / 7.0) * exp(-ap / 58.0);
        float old = exp(-since / 40.0) * exp(-ap / 95.0) * (0.30 + 0.75 * smoothstep(0.35, 0.70, n1 * 0.6 + n2 * 0.4));
        // The first metres are a clear glassy sheet that has not broken yet
        float broke = smoothstep(0.4, 5.5, a + (n1 - 0.5) * 3.0 + (tear - 0.4) * 5.0);
        // Water draining off the lip pulls the foam into ribs down the face
        float ribs = texture2D(uFoamTex, vec2(xz.x / 6.5, distOutBow / 26.0)).b;
        float lip = exp(-(u - 0.15) * (u - 0.15) * 3.2) * (0.62 + 0.75 * ribs);
        bowFoam = under * broke * clamp(0.90 * fresh * lip + 0.42 * fresh * (0.6 + tear) + 0.60 * old, 0.0, 1.0);
        // Thin white lace torn along the plating
        bowFoam = max(bowFoam, exp(-max(distOutBow, 0.0) / 0.45) * smoothstep(0.0, 2.0, a) * exp(-ap / 30.0) * 0.55);
        // White water boiling right where the stem cuts in
        float cut = exp(-max(distOutBow, 0.0) / (0.42 + 0.16 * ap)) * smoothstep(-1.5, -0.2, a + (tear - 0.3) * 0.9) * exp(-ap / 7.0);
        bowFoam = max(bowFoam, min(1.0, cut * (0.85 + 0.65 * tear)));
        // Drops raining back leave a scatter of froth outside the wave
        float rain = smoothstep(0.7, 1.7, u) * exp(-max(distOutBow - line - width, 0.0) / 2.4) * smoothstep(0.5, 4.0, a) * exp(-ap / 17.0);
        bowFoam = max(bowFoam, rain * (0.16 + 0.62 * smoothstep(0.35, 0.75, n1 * 0.5 + tear * 0.7)));
        glass = smoothstep(0.35, 1.9, wakeH) * (1.0 - bowFoam);
      }

      // Turbulent skin of water dragged along the side, thickening toward the stern
      float along = clamp((133.0 - lx) / 262.0, 0.0, 1.0);
      float skinW = 0.5 + 3.6 * along * (0.55 + 0.9 * n1);
      float skin = lx > -130.0 ? smoothstep(0.03, 0.22, along) * exp(-pow(max(distOut, 0.0) / skinW, 1.5)) * (0.42 + 0.30 * along) * smoothstep(0.22, 0.62, n1 + 0.10) : 0.0;

      // Screw race: a long pale road astern that spreads and dissolves
      float aft = -124.0 - lx;
      float race = 0.0;
      if (aft > 0.0) {
        float half_ = 9.5 + 17.0 * (1.0 - exp(-aft / 170.0)) + aft * 0.012;
        float edge = absZ + (n2 - 0.5) * half_ * 0.9;
        float lane = 1.0 - smoothstep(half_ * 0.55, half_ * 1.12, edge);
        float age = exp(-aft / 330.0);
        // Two brighter bands from the wing propellers
        float band = exp(-pow((absZ - half_ * 0.48) / (half_ * 0.26), 2.0));
        // Foam is drawn out into strands and boils left by the screws
        vec2 sUv = vec2(lx * 0.0105, lz * 0.052) + (vec2(n1, n2) - 0.5) * 0.16;
        float strands = smoothstep(0.30, 0.72, texture2D(uFoamTex, sUv).b * 0.62 + texture2D(uFoamTex, sUv * 2.3 + 0.3).a * 0.38);
        float boil = smoothstep(0.45, 0.80, fbm(ls * 0.055 + vec2(0.0, 7.7)));
        race = lane * smoothstep(0.0, 9.0, aft) * (0.16 + 0.26 * band + 0.42 * strands + 0.24 * boil - 0.10) * age;
        race += lane * exp(-aft / 30.0) * 0.32;
        churned = lane * (0.25 * exp(-aft / 700.0) + 0.75 * exp(-aft / 210.0));
      }

      // Breaking tips along the diverging Kelvin arms
      float ka = 118.0 - lx;
      float kd = (absZ - (3.0 + ka * 0.335)) / (2.2 + ka * 0.022);
      float kelvin = ka > 0.0 ? exp(-kd * kd) * smoothstep(20.0, 60.0, ka) * exp(-ka / 190.0) * smoothstep(0.42, 0.72, n1) * 0.55 : 0.0;

      wakeFoam = clamp(max(bowFoam, skin) + 0.35 * min(bowFoam, skin) + race + kelvin, 0.0, 1.0) * uWakeStrength;
      churned = clamp(churned + bowFoam * 0.9 + skin * 0.7, 0.0, 1.0) * uWakeStrength;
    }

    // Iceberg waterline frothy surf collar (feathered lacy foam)
    float iceFoam = 0.0;
    if (uIcebergActive > 0.01) {
      vec2 icD = (xz - uIcebergPos) / uIcebergSize;
      float rEll = length(icD);
      if (rEll > 0.72 && rEll < 1.48) {
        float surfN1 = fbm(xz * 0.24 + vec2(uTime * 0.2, -uTime * 0.15));
        float surfN2 = fbm(xz * 0.65 - vec2(uTime * 0.28, uTime * 0.2));
        float surfN = surfN1 * 0.62 + surfN2 * 0.38;
        float ringD = (rEll - 1.0) / 0.15;
        float ring = exp(-(ringD * ringD)) * smoothstep(0.72, 0.88, rEll) * smoothstep(1.48, 1.24, rEll);
        iceFoam = ring * smoothstep(0.36, 0.78, surfN + 0.14) * uIcebergActive * 0.68;
      }
    }


    // Live sinking waterline flood collar boiling over bow, bridge & boat deck
    float floodFoam = 0.0;
    if (uFloodActive > 0.01 && lx > -136.0 && lx < 136.0) {
      float fw = max(4.0, uFloodWidth);
      float dxF = (lx - uWaterlineX) / fw;
      float frontBand = exp(-(dxF * dxF)) * smoothstep(w + 7.5, w - 3.5, absZ);
      float sideRim = smoothstep(-28.0, 2.0, lx - uWaterlineX) * exp(-pow(max(0.0, abs(absZ - w) / 3.4), 1.6)) * smoothstep(w + 6.0, w - 1.5, absZ);
      float fn1 = fbm(vec2(lx * 0.28 - uTime * 0.85, lz * 0.42 + uTime * 0.35));
      float fn2 = fbm(vec2(lx * 0.65 + uTime * 0.55, lz * 0.72 - uTime * 0.6));
      float fn = fn1 * 0.58 + fn2 * 0.42;
      floodFoam = clamp((frontBand * (0.45 + 0.75 * fn) + sideRim * 0.65 * fn) * smoothstep(0.24, 0.74, fn + 0.22) * uFloodActive, 0.0, 0.88);
    }


    // White water round the piece of hull going down: air and displaced water well up along its outline
    // and slide outward, leaving old foam lace behind. Then one slow ring as the sea closes over it.
    float sinkFoam = 0.0;
    if (uSinkChurn > 0.01 || uPlungeRingTime >= 0.0) {
      vec2 dSink = xz - uSinkCenter;
      float far_ = length(dSink);
      if (far_ < 190.0) {
        float cy = cos(uShipYaw), sy = sin(uShipYaw);
        vec2 sl = vec2(dSink.x * cy - dSink.y * sy, dSink.x * sy + dSink.y * cy);
        vec2 sz = max(uSinkSize, vec2(1.0));
        float e = length(sl / sz);
        float outD = (e - 1.0) * min(sz.x, sz.y) * mix(1.0, far_ / max(1.0, e * min(sz.x, sz.y)), 0.55);
        vec2 dirOut = dSink / max(far_, 1.0);
        // Foam is carried outward: two overlapping cycles, so the pattern travels without stretching
        vec2 cyc = fract(vec2(uTime * 0.16, uTime * 0.16 + 0.5));
        vec2 wgt = 1.0 - abs(cyc * 2.0 - 1.0);
        float cn1 = 0.0, cn2 = 0.0;
        for (int c = 0; c < 2; c++) {
          vec2 slide = xz - dirOut * cyc[c] * 5.5 + float(c) * 37.0;
          float a1 = fbm(slide * 0.13);
          cn1 += wgt[c] * a1;
          cn2 += wgt[c] * fbm(slide * 0.41 + a1 * 1.7);
        }
        float reach = 3.0 + 15.0 * uSinkChurn;
        float rim = exp(-max(outD, 0.0) / reach) * smoothstep(-sz.y * 0.9 - 2.0, 0.0, outD + sz.y * uSinkBoil);
        float lace = exp(-max(outD, 0.0) / (reach * 3.4)) * 0.55;
        sinkFoam = rim * smoothstep(0.26, 0.60, cn1 * 0.55 + cn2 * 0.45 + 0.42 * uSinkChurn - 0.17) * (0.35 + 0.95 * uSinkChurn);
        sinkFoam *= smoothstep(0.0, 0.22, uSinkChurn);
        sinkFoam += lace * smoothstep(0.46, 0.70, cn2 * 0.7 + cn1 * 0.4) * uSinkChurn;
        if (uPlungeRingTime >= 0.0 && uPlungeRingTime < 14.0) {
          float r1 = 9.0 + uPlungeRingTime * 7.5;
          float w1 = 2.0 + uPlungeRingTime * 0.7;
          float q = (far_ - r1) / w1;
          sinkFoam += exp(-q * q) * (1.0 - smoothstep(1.0, 9.0, uPlungeRingTime)) * smoothstep(0.42, 0.72, cn2 * 0.6 + cn1 * 0.5) * 0.4;
        }
        sinkFoam = clamp(sinkFoam, 0.0, 0.94);
      }
    }


    // Air bubbles below the surface scatter pale turquoise light around every foam patch
    float aerated = clamp(churned * 0.75 + wakeFoam * 0.5 + floodFoam * 0.9 + sinkFoam * 0.8 + crestFoam * 0.45 + iceFoam * 0.5, 0.0, 1.0);
    vec3 light = uSkyAmbient * 2.6 + uSunRadiance * (0.05 + 0.32 * max(NoL, 0.0)) * shadowMask;
    body = mix(body, vec3(0.055, 0.205, 0.205) * light * hullAO, aerated * 0.62);
    // Thin sheets of clear water at the stem let the light through
    body += vec3(0.006, 0.030, 0.030) * light * glass * mix(1.0, hullAO, 0.5);

    float foamAmt = clamp((crestFoam * 0.85 + streaks + wakeFoam) * outsideHull, 0.0, 1.0);
    float foam = foamLace(foamAmt, xz);
    foam = max(foam, max(iceFoam * outsideHull, max(floodFoam, sinkFoam)) * (0.55 + 0.6 * texture2D(uFoamTex, xz / 9.0).r));
    foam = clamp(foam, 0.0, 0.94);

    // Foam breaks up the mirror finish beneath it
    vec3 water = mix(body, refl, fresnel * (1.0 - 0.45 * aerated)) + sunSpec * (1.0 - foam) + flareGlow;
    float crease = 0.85;
    float hollow = 0.85; // how much open sky a spot of foam sees
    vec3 Nf = N;
    if (foam > 0.02 && dist < 600.0) {
      // Foam has thickness, so clots catch the low sun on one side and shade their neighbours
      float near_ = 1.0 - smoothstep(200.0, 600.0, dist);
      float e = 0.10 + dist * 0.0016;
      float b0 = foamBump(xz);
      vec2 g = vec2(foamBump(xz + vec2(e, 0.0)) - b0, foamBump(xz + vec2(0.0, e)) - b0) / e;
      Nf = normalize(N + vec3(-g.x, 0.0, -g.y) * (0.28 + 0.34 * foam) * near_);
      crease = mix(0.85, smoothstep(0.18, 0.62, b0) * 0.42 + 0.62, near_);
      // Out of the sun this is all that shapes it, so clots and gaps need to read on their own
      float fine = texture2D(uFoamTex, xz / 7.3 + 0.29).r * 0.55 + texture2D(uFoamTex, xz.yx / 2.9).r * 0.45;
      hollow = mix(0.85, smoothstep(0.20, 0.60, b0) * 0.62 + smoothstep(0.12, 0.62, fine) * 0.42 + 0.22, near_);
    }
    // Froth scatters every colour alike: whiter than the water, tinted only by the light on it
    vec3 skyWhite = mix(uSkyAmbient, vec3(dot(uSkyAmbient, vec3(0.2126, 0.7152, 0.0722))), 0.45);
    float wrap = max(0.0, (dot(Nf, uSunDirection) + 0.18) / 1.18);
    vec3 foamLight = skyWhite * 2.2 * hollow * (0.45 + 0.55 * Nf.y)
                   + uSunRadiance * (0.05 + 0.38 * wrap) * shadowMask * mix(0.8, 1.0, crease);
    vec3 foamCol = vec3(0.80, 0.83, 0.84) * foamLight * 0.70 * mix(1.0, hullAO, 0.45)
                 + vec3(0.92, 0.96, 1.0) * flareAtt * 0.16
                 + vec3(0.016, 0.022, 0.030) * uNightFactor * hollow;
    vec3 col = mix(water, foamCol, foam);

    // Aerial perspective fades into the very same sky the dome shows at the horizon
    vec3 haze = texture2D(uSkyLut, dirToPano(normalize(vec3(-V.x, 0.006, -V.z)))).rgb;
    float fog = 1.0 - exp(-dist * uFogDensity);
    col = mix(col, haze, clamp(fog, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export class Ocean extends THREE.Mesh {
  constructor(renderer, sky, { rings = 380, segments = 480, mirrorWidth = 1536, mirrorHeight = 864, anisotropy = 8 } = {}) {
    const geometry = createRadialOceanGeometry(rings, segments);

    // Planar reflection of solid objects only: alpha 0 means "nothing here, show the sky"
    const mirrorRenderTarget = new THREE.WebGLRenderTarget(mirrorWidth, mirrorHeight, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      samples: 4,
    });

    const spectrum = new WaveSpectrum(renderer, anisotropy);
    const textureMatrix = new THREE.Matrix4();
    const eye = new THREE.Vector3();

    const uniforms = {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.lights),
      uDisp0: { value: spectrum.targets[0].textures[0] },
      uDisp1: { value: spectrum.targets[1].textures[0] },
      uSlope0: { value: spectrum.targets[0].textures[1] },
      uSlope1: { value: spectrum.targets[1].textures[1] },
      uSlope2: { value: spectrum.targets[2].textures[1] },
      uFoamTex: { value: createFoamTexture(renderer, anisotropy) },
      uSkyEnv: { value: sky.envRT.texture },
      uSkyLut: { value: sky.lutRT.texture },
      mirrorSampler: { value: mirrorRenderTarget.texture },
      textureMatrix: { value: textureMatrix },
      uTime: { value: 0 },
      uSeaState: { value: 1.0 },
      uBoatCount: { value: 0 },
      uBoats: { value: Array.from({ length: MAX_BOATS }, () => new THREE.Vector3()) },
      uRingStep: { value: Math.max(Math.pow(48000 / 0.8, 1 / (rings - 1)) - 1, (Math.PI * 2) / segments) },
      uSunDirection: { value: new THREE.Vector3(0.8, 0.05, -0.3) },
      uSunRadiance: { value: new THREE.Color() },
      uSkyAmbient: { value: new THREE.Color() },
      uFogDensity: { value: 0.00011 },
      uEye: { value: eye },
      uPixelAngle: { value: 0.001 },
      uShipPos: { value: new THREE.Vector2() },
      uMaxWaveAmp: { value: MAX_WAVE_AMP },
      uWakeStrength: { value: 1.0 },
      uHullMaskStrength: { value: 1.0 },
      uSinkCenter: { value: new THREE.Vector2() },
      uSinkChurn: { value: 0.0 },
      uSinkSize: { value: new THREE.Vector2(20, 12) },
      uSinkBoil: { value: 0.0 },
      uIcebergSize: { value: new THREE.Vector2(43, 25) },
      uWakeCurve: { value: 0.0 },
      uIcebergPos: { value: new THREE.Vector2() },
      uIcebergActive: { value: 0.0 },
      uNightFactor: { value: 0.0 },
      uMoonDir: { value: new THREE.Vector3(-135, 145, -190).normalize() },
      uFlarePos: { value: new THREE.Vector3(0, 80, 0) },
      uFlareIntensity: { value: 0.0 },
      uShipYaw: { value: 0.0 },
      uBowSurge: { value: 1.0 },
      uPatchOn: { value: 1.0 },
      uFloodActive: { value: 0.0 },
      uWaterlineX: { value: 135.0 },
      uFloodWidth: { value: 12.0 },
      uPlungeRingTime: { value: -1.0 },
    };

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      lights: true,
    });

    super(geometry, material);

    this.frustumCulled = false;
    this.receiveShadow = true;
    this.renderOrder = 1;
    this.spectrum = spectrum;
    this.sky = sky;
    this._hideList = [];

    // Same shader and live uniforms on a much finer mesh that travels with the bow
    this.bowPatch = new THREE.Mesh(
      createBowPatchGeometry(),
      new THREE.ShaderMaterial({
        uniforms,
        defines: { BOW_PATCH: 1 },
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        lights: true,
        side: THREE.DoubleSide,
      })
    );
    this.bowPatch.receiveShadow = true;
    this.bowPatch.renderOrder = 1.1; // after the main surface, which refreshes the reflections
    this.add(this.bowPatch);

    // Mirror plane math (radial grid lives in XZ so local normal is (0, 1, 0))
    const mirrorPlane = new THREE.Plane();
    const normal = new THREE.Vector3();
    const mirrorWorldPos = new THREE.Vector3();
    const camWorldPos = new THREE.Vector3();
    const rotMat = new THREE.Matrix4();
    const lookAtPos = new THREE.Vector3();
    const view = new THREE.Vector3();
    const target = new THREE.Vector3();
    const clipPlane = new THREE.Vector4();
    const q = new THREE.Vector4();
    const mirrorCamera = new THREE.PerspectiveCamera();
    const prevClear = new THREE.Color();

    const scope = this;
    this.onBeforeRender = function (renderer, scene, camera) {
      mirrorWorldPos.setFromMatrixPosition(scope.matrixWorld);
      camWorldPos.setFromMatrixPosition(camera.matrixWorld);

      rotMat.extractRotation(scope.matrixWorld);
      normal.set(0, 1, 0).applyMatrix4(rotMat);

      view.subVectors(mirrorWorldPos, camWorldPos);
      if (view.dot(normal) > 0) return;

      view.reflect(normal).negate().add(mirrorWorldPos);

      rotMat.extractRotation(camera.matrixWorld);
      lookAtPos.set(0, 0, -1).applyMatrix4(rotMat).add(camWorldPos);

      target.subVectors(mirrorWorldPos, lookAtPos).reflect(normal).negate().add(mirrorWorldPos);

      mirrorCamera.position.copy(view);
      mirrorCamera.up.set(0, 1, 0).applyMatrix4(rotMat).reflect(normal);
      mirrorCamera.lookAt(target);
      mirrorCamera.far = camera.far;
      mirrorCamera.updateMatrixWorld();
      mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);

      textureMatrix.set(
        0.5, 0.0, 0.0, 0.5,
        0.0, 0.5, 0.0, 0.5,
        0.0, 0.0, 0.5, 0.5,
        0.0, 0.0, 0.0, 1.0
      );
      textureMatrix.multiply(mirrorCamera.projectionMatrix);
      textureMatrix.multiply(mirrorCamera.matrixWorldInverse);

      mirrorPlane.setFromNormalAndCoplanarPoint(normal, mirrorWorldPos);
      mirrorPlane.applyMatrix4(mirrorCamera.matrixWorldInverse);
      clipPlane.set(
        mirrorPlane.normal.x,
        mirrorPlane.normal.y,
        mirrorPlane.normal.z,
        mirrorPlane.constant
      );

      const proj = mirrorCamera.projectionMatrix;
      q.x = (Math.sign(clipPlane.x) + proj.elements[8]) / proj.elements[0];
      q.y = (Math.sign(clipPlane.y) + proj.elements[9]) / proj.elements[5];
      q.z = -1.0;
      q.w = (1.0 + proj.elements[10]) / proj.elements[14];

      clipPlane.multiplyScalar(2.0 / clipPlane.dot(q));
      proj.elements[2] = clipPlane.x;
      proj.elements[6] = clipPlane.y;
      proj.elements[10] = clipPlane.z + 1.0;
      proj.elements[14] = clipPlane.w;

      eye.setFromMatrixPosition(camera.matrixWorld);
      uniforms.uPixelAngle.value = (2 * Math.tan((camera.fov * Math.PI) / 360)) / mirrorHeight;

      const prevTarget = renderer.getRenderTarget();
      const prevShadowAuto = renderer.shadowMap.autoUpdate;
      const prevAlpha = renderer.getClearAlpha();
      renderer.getClearColor(prevClear);

      scope.visible = false;
      const savedVisibility = scope._hideList.map((obj) => {
        const v = obj.visible;
        obj.visible = false;
        return v;
      });

      renderer.shadowMap.autoUpdate = false;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(mirrorRenderTarget);
      renderer.state.buffers.depth.setMask(true);
      renderer.clear();
      const prevAuto = scene.matrixWorldAutoUpdate;
      scene.matrixWorldAutoUpdate = false; // matrices are already current this frame
      renderer.render(scene, mirrorCamera);
      scene.matrixWorldAutoUpdate = prevAuto;

      scope.visible = true;
      for (let i = 0; i < scope._hideList.length; i++) {
        scope._hideList[i].visible = savedVisibility[i];
      }
      renderer.setClearColor(prevClear, prevAlpha);
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      renderer.setRenderTarget(prevTarget);
    };
  }

  /** Objects that must not appear in the planar reflection (sky, particles). */
  setReflectionHideList(objects) {
    this._hideList = objects || [];
  }

  update(time, camera, shipPos, fogDensity, seaState, state = null) {
    this.spectrum.update(time);
    this.position.set(camera.position.x, 0, camera.position.z);

    const u = this.material.uniforms;
    const s = state || {};
    u.uTime.value = time;
    u.uSeaState.value = seaState;
    u.uShipPos.value.set(shipPos.x, shipPos.z);
    u.uSunDirection.value.copy(this.sky.sunDir);
    u.uSunRadiance.value.copy(this.sky.sunColor).multiplyScalar(SUN_IRRADIANCE);
    u.uSkyAmbient.value.copy(this.sky.ambientColor);
    u.uFogDensity.value = fogDensity;

    u.uWakeStrength.value = s.wakeStrength ?? 1.0;
    u.uHullMaskStrength.value = s.hullMaskStrength ?? 1.0;
    if (s.sinkCenter) u.uSinkCenter.value.copy(s.sinkCenter);
    u.uSinkChurn.value = s.sinkChurn ?? 0.0;
    if (s.sinkSize) u.uSinkSize.value.copy(s.sinkSize);
    u.uSinkBoil.value = s.sinkBoil ?? 0.0;
    if (s.icebergPos) u.uIcebergPos.value.copy(s.icebergPos);
    if (s.icebergSize) u.uIcebergSize.value.copy(s.icebergSize);
    else u.uIcebergSize.value.set(43, 25);
    u.uWakeCurve.value = s.wakeCurve ?? 0.0;
    u.uIcebergActive.value = s.icebergActive ?? 0.0;
    u.uNightFactor.value = s.nightFactor ?? this.sky.nightFactor;
    if (s.flarePos) u.uFlarePos.value.copy(s.flarePos);
    u.uFlareIntensity.value = s.flareIntensity ?? 0.0;
    u.uShipYaw.value = s.shipYaw ?? 0.0;
    u.uBowSurge.value = bowSurge(shipPos.x, shipPos.z, time, seaState);
    const patchOn = u.uWakeStrength.value > 0.02;
    u.uPatchOn.value = patchOn ? 1 : 0;
    this.bowPatch.visible = patchOn;
    this.bowPatch.position.set(shipPos.x - this.position.x, 0, shipPos.z - this.position.z);
    this.bowPatch.rotation.y = u.uShipYaw.value;
    const afloat = s.boats || [];
    u.uBoatCount.value = Math.min(MAX_BOATS, afloat.length);
    for (let i = 0; i < u.uBoatCount.value; i++) u.uBoats.value[i].copy(afloat[i]);
    u.uFloodActive.value = s.floodActive ?? 0.0;
    u.uWaterlineX.value = s.waterlineX ?? 135.0;
    u.uFloodWidth.value = s.floodWidth ?? 12.0;
    u.uPlungeRingTime.value = s.plungeRingTime ?? -1.0;
  }
}
