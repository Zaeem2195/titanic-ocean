import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Physically based sky for the whole scene.
 *
 *  - Rayleigh / Mie / ozone single scattering baked into a small panorama whenever the sun moves
 *  - Volumetric clouds raymarched through real 3D noise into a large panorama, a few tiles per frame
 *  - A mip-mapped composite of both, used by the ocean and image-based lighting so that
 *    everything in the scene reflects exactly the sky you see
 */

export const SUN_IRRADIANCE = 10.0;

const R_GROUND = 6371e3;
const R_TOP = 6471e3;
const BETA_R = [5.8e-6, 13.5e-6, 33.1e-6];
const BETA_M = 5.2e-6;
const BETA_O = [0.65e-6, 1.881e-6, 0.085e-6];
const MIE_G = 0.8;
const EYE_ALT = 120.0;
const MULTI_SCATTER = 0.07; // stand-in for higher scattering orders

/* -------------------------------------------------------------------------- */
/*  CPU copy of the scattering integral (light and fog colours)                */
/* -------------------------------------------------------------------------- */

function raySphere(oy, dy, r) {
  const b = oy * dy;
  const c = oy * oy - r * r;
  const d = b * b - c;
  if (d < 0) return null;
  const s = Math.sqrt(d);
  return [-b - s, -b + s];
}

/** Atmospheric transmittance toward the sun from a given altitude. */
export function sunTransmittance(sunY, altitude = 10, out = new THREE.Color()) {
  const oy = R_GROUND + altitude;
  const far = raySphere(oy, sunY, R_TOP)[1];
  const N = 40;
  const ds = far / N;
  let r = 0;
  let m = 0;
  let o = 0;
  let minH = Infinity;
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) * ds;
    const h = Math.sqrt(oy * oy + t * t + 2 * oy * t * sunY) - R_GROUND;
    minH = Math.min(minH, h);
    const hc = Math.max(0, h);
    r += Math.exp(-hc / 8000) * ds;
    m += Math.exp(-hc / 1200) * ds;
    o += Math.max(0, 1 - Math.abs(hc - 25000) / 15000) * ds;
  }
  const vis = THREE.MathUtils.smoothstep(minH, -2600, 0);
  return out.setRGB(
    Math.exp(-(BETA_R[0] * r + BETA_M * 1.1 * m + BETA_O[0] * o)) * vis,
    Math.exp(-(BETA_R[1] * r + BETA_M * 1.1 * m + BETA_O[1] * o)) * vis,
    Math.exp(-(BETA_R[2] * r + BETA_M * 1.1 * m + BETA_O[2] * o)) * vis
  );
}

const _t = new THREE.Color();

/** Aerosol haze turns the low-sun horizon from yellow-green to the peach and rose of a real sunset. */
function lowSunWarmth(sunY) {
  return 1 - THREE.MathUtils.smoothstep(sunY, 0.05, 0.27);
}

/** Sky radiance in one direction (same model as the shader below). */
export function skyRadiance(dir, sunDir, out = new THREE.Color()) {
  const oy = R_GROUND + EYE_ALT;
  const dy = Math.max(dir.y, 0.002);
  const far = raySphere(oy, dy, R_TOP)[1];
  const N = 20;
  const mu = dir.x * sunDir.x + dir.y * sunDir.y + dir.z * sunDir.z;
  const g2 = MIE_G * MIE_G;
  const pR = 0.0596831 * (1 + mu * mu);
  const pM = (0.1193662 * ((1 - g2) * (1 + mu * mu))) / ((2 + g2) * Math.pow(1 + g2 - 2 * MIE_G * mu, 1.5));
  let odR = 0;
  let odM = 0;
  let odO = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  let tPrev = 0;
  for (let i = 0; i < N; i++) {
    const tNext = far * Math.pow((i + 1) / N, 2);
    const ds = tNext - tPrev;
    const t = (tNext + tPrev) * 0.5;
    tPrev = tNext;
    const px = dir.x * t;
    const py = oy + dy * t;
    const pz = dir.z * t;
    const len = Math.hypot(px, py, pz);
    const h = len - R_GROUND;
    const dR = Math.exp(-h / 8000) * ds;
    const dM = Math.exp(-h / 1200) * ds;
    odR += dR;
    odM += dM;
    odO += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * ds;
    const sy = (px * sunDir.x + py * sunDir.y + pz * sunDir.z) / len;
    const T = sunTransmittance(sy, h, _t);
    const vR = Math.exp(-(BETA_R[0] * odR + BETA_M * 1.1 * odM + BETA_O[0] * odO));
    const vG = Math.exp(-(BETA_R[1] * odR + BETA_M * 1.1 * odM + BETA_O[1] * odO));
    const vB = Math.exp(-(BETA_R[2] * odR + BETA_M * 1.1 * odM + BETA_O[2] * odO));
    r += vR * (T.r * (BETA_R[0] * dR * pR + BETA_M * dM * pM) + Math.pow(T.r, 0.55) * MULTI_SCATTER * (BETA_R[0] * dR + BETA_M * dM));
    g += vG * (T.g * (BETA_R[1] * dR * pR + BETA_M * dM * pM) + Math.pow(T.g, 0.55) * MULTI_SCATTER * (BETA_R[1] * dR + BETA_M * dM));
    b += vB * (T.b * (BETA_R[2] * dR * pR + BETA_M * dM * pM) + Math.pow(T.b, 0.55) * MULTI_SCATTER * (BETA_R[2] * dR + BETA_M * dM));
  }
  const w = lowSunWarmth(sunDir.y) * Math.exp(-dy * 4.5) * SUN_IRRADIANCE;
  const e = SUN_IRRADIANCE;
  return out.setRGB(r * (e + 0.2 * w), g * (e - 0.15 * w), b * (e + 0.24 * w));
}

/* -------------------------------------------------------------------------- */
/*  Shared GLSL                                                                */
/* -------------------------------------------------------------------------- */

/** Panorama mapping: azimuth across, elevation up (denser near the horizon). */
export const PANO_GLSL = /* glsl */ `
  vec2 dirToPano(vec3 d) {
    float e = asin(clamp(d.y, 0.0, 1.0)) / 1.5707963;
    return vec2(atan(d.z, d.x) / 6.2831853 + 0.5, clamp(-0.5 + sqrt(0.25 + 2.0 * e), 0.002, 0.998));
  }
  vec3 panoToDir(vec2 uv) {
    float a = (uv.x - 0.5) * 6.2831853;
    float el = 0.5 * uv.y * (1.0 + uv.y) * 1.5707963;
    return vec3(cos(a) * cos(el), sin(el), sin(a) * cos(el));
  }
`;

const f = (v) => {
  const s = v.toExponential(6);
  return s;
};

const SCATTER_GLSL = /* glsl */ `
  const float RG = ${R_GROUND.toFixed(1)};
  const float RT = ${R_TOP.toFixed(1)};
  const vec3 BR = vec3(${BETA_R.map(f).join(', ')});
  const float BM = ${f(BETA_M)};
  const vec3 BO = vec3(${BETA_O.map(f).join(', ')});

  float sphereFar(float oy, float dy, float r) {
    float b = oy * dy;
    return -b + sqrt(max(0.0, b * b - (oy * oy - r * r)));
  }
  vec3 densities(float h) {
    h = max(h, 0.0);
    return vec3(exp(-h / 8000.0), exp(-h / 1200.0), max(0.0, 1.0 - abs(h - 25000.0) / 15000.0));
  }
  vec3 sunT(float sy, float h) {
    float oy = RG + h;
    float ds = sphereFar(oy, sy, RT) / 14.0;
    vec3 od = vec3(0.0);
    float minH = 1e9;
    for (int i = 0; i < 14; i++) {
      float t = (float(i) + 0.5) * ds;
      // Difference form keeps 32-bit precision at planetary scale
      float hh = h + (t * t + 2.0 * oy * t * sy) / (sqrt(oy * oy + t * t + 2.0 * oy * t * sy) + oy);
      minH = min(minH, hh);
      od += densities(hh) * ds;
    }
    return exp(-(BR * od.x + BM * 1.1 * od.y + BO * od.z)) * smoothstep(-2600.0, 0.0, minH);
  }
  vec3 scatterSky(vec3 rd, vec3 sd) {
    float oy = RG + ${EYE_ALT.toFixed(1)};
    rd.y = max(rd.y, 0.002);
    float far = sphereFar(oy, rd.y, RT);
    float mu = dot(rd, sd);
    const float g = ${MIE_G.toFixed(2)};
    float pR = 0.0596831 * (1.0 + mu * mu);
    float pM = 0.1193662 * ((1.0 - g * g) * (1.0 + mu * mu)) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
    vec3 od = vec3(0.0);
    vec3 sum = vec3(0.0);
    float tPrev = 0.0;
    for (int i = 0; i < 28; i++) {
      float q = float(i + 1) / 28.0;
      float tNext = far * q * q;
      float ds = tNext - tPrev;
      float t = 0.5 * (tNext + tPrev);
      tPrev = tNext;
      float len = sqrt(oy * oy + t * t + 2.0 * oy * t * rd.y);
      float h = ${EYE_ALT.toFixed(1)} + (t * t + 2.0 * oy * t * rd.y) / (len + oy);
      vec3 d = densities(h) * ds;
      od += d;
      float sy = (dot(rd, sd) * t + oy * sd.y) / len;
      vec3 T = sunT(sy, max(h, 0.0));
      vec3 V = exp(-(BR * od.x + BM * 1.1 * od.y + BO * od.z));
      sum += V * (T * (BR * d.x * pR + BM * d.y * pM) + pow(T, vec3(0.55)) * ${MULTI_SCATTER.toFixed(3)} * (BR * d.x + BM * d.y));
    }
    float w = (1.0 - smoothstep(0.05, 0.27, sd.y)) * exp(-rd.y * 4.5);
    return sum * mix(vec3(1.0), vec3(1.20, 0.85, 1.24), w) * ${SUN_IRRADIANCE.toFixed(1)};
  }
`;

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/* -------------------------------------------------------------------------- */
/*  3D cloud noise, generated on the GPU slice by slice                        */
/* -------------------------------------------------------------------------- */

function createCloudNoise(renderer, size) {
  const rt = new THREE.WebGL3DRenderTarget(size, size, size, { depthBuffer: false });
  rt.texture.format = THREE.RGBAFormat;
  rt.texture.type = THREE.UnsignedByteType;
  rt.texture.wrapS = rt.texture.wrapT = rt.texture.wrapR = THREE.RepeatWrapping;
  rt.texture.minFilter = THREE.LinearFilter;
  rt.texture.magFilter = THREE.LinearFilter;

  const mat = new THREE.ShaderMaterial({
    uniforms: { uZ: { value: 0 } },
    vertexShader: QUAD_VERT,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uZ;

      uvec3 pcg(uvec3 v) {
        v = v * 1664525u + 1013904223u;
        v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
        v ^= v >> 16u;
        v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
        return v;
      }
      vec3 h3(ivec3 c, int p, int s) {
        ivec3 w = ((c % p) + p) % p;
        return vec3(pcg(uvec3(w + s * 131))) / 4294967295.0;
      }
      float perlin(vec3 x, int p, int s) {
        ivec3 i = ivec3(floor(x));
        vec3 f = fract(x);
        vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        float r[8];
        for (int k = 0; k < 8; k++) {
          ivec3 o = ivec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
          r[k] = dot(h3(i + o, p, s) * 2.0 - 1.0, f - vec3(o));
        }
        return mix(mix(mix(r[0], r[1], u.x), mix(r[2], r[3], u.x), u.y),
                   mix(mix(r[4], r[5], u.x), mix(r[6], r[7], u.x), u.y), u.z);
      }
      float worley(vec3 x, int p, int s) {
        ivec3 i = ivec3(floor(x));
        vec3 f = fract(x);
        float d = 1.0;
        for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) for (int c = -1; c <= 1; c++) {
          ivec3 o = ivec3(a, b, c);
          vec3 r = vec3(o) + h3(i + o, p, s) - f;
          d = min(d, dot(r, r));
        }
        return 1.0 - sqrt(d);
      }
      void main() {
        vec3 q = vec3(vUv, uZ);
        float pf = 0.0, a = 0.6;
        for (int o = 0; o < 4; o++) {
          int p = 4 << o;
          pf += a * perlin(q * float(p), p, 3 + o);
          a *= 0.5;
        }
        pf = clamp(pf * 1.1 + 0.5, 0.0, 1.0);
        float w1 = worley(q * 5.0, 5, 11) * 0.625 + worley(q * 10.0, 10, 12) * 0.25 + worley(q * 20.0, 20, 13) * 0.125;
        float w2 = worley(q * 8.0, 8, 21) * 0.6 + worley(q * 16.0, 16, 22) * 0.27 + worley(q * 32.0, 32, 23) * 0.13;
        // Perlin billowed by Worley gives the cauliflower look of cumulus
        float shape = clamp((pf - (w1 * 0.75 - 0.75)) / (1.0 - (w1 * 0.75 - 0.75)), 0.0, 1.0);
        gl_FragColor = vec4(shape, w2, pf, w1);
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new FullScreenQuad(mat);
  for (let z = 0; z < size; z++) {
    mat.uniforms.uZ.value = (z + 0.5) / size;
    renderer.setRenderTarget(rt, z);
    quad.render(renderer);
  }
  renderer.setRenderTarget(null);
  quad.dispose();
  mat.dispose();
  return rt.texture;
}

/**
 * Low clouds, marched in long strides through clear air and short ones through cloud, so the light
 * and shade on them is properly resolved instead of being guessed from one or two samples.
 */
export const CLOUD_FRAG = /* glsl */ `
  precision highp sampler3D;
  varying vec2 vUv;
  uniform sampler3D uNoise;
  uniform vec3 uSunDir;
  uniform vec2 uEye;
  uniform float uTime;
  uniform float uSeed;
  uniform float uCoverage;
  ${PANO_GLSL}

  const float H0 = 1200.0;
  const float H1 = 4300.0;
  const float EXT = 0.0125;

  float shell(float y, float h) {
    const float R = 6371000.0;
    return (2.0 * h * R) / (R * y + sqrt(R * R * y * y + 2.0 * R * h));
  }
  float remap(float v, float a, float b) { return clamp((v - a) / (b - a), 0.0, 1.0); }

  // x: how much cloud belongs over this spot, y: how far its base hangs down or is drawn up
  vec2 weather(vec2 w) {
    float big = texture(uNoise, vec3(w / 61000.0, 0.31)).b;
    float mid = texture(uNoise, vec3(w / 23000.0, 0.73)).r;
    float cov = smoothstep(0.30, 0.82, big * 0.75 + mid * 0.42 + (uCoverage - 0.5));
    float sag = cov > 0.0 ? texture(uNoise, vec3(w / 7400.0, 0.57)).b : 0.5;
    return vec2(cov, clamp((sag - 0.36) * 0.42, 0.0, 0.16));
  }

  // Broad mass of the cloud, without its billows
  float mass(vec3 q, float hf, vec2 wx) {
    float h = (hf - wx.y) / (1.0 - wx.y);
    if (h <= 0.0 || h >= 1.0 || wx.x < 0.01) return 0.0;
    float top = mix(0.28, 1.0, wx.x);
    float prof = smoothstep(0.0, 0.13, h) * (1.0 - smoothstep(top * 0.45, top, h));
    if (prof < 0.01) return 0.0;
    float s = texture(uNoise, vec3(q.x, q.y * 1.25, q.z) / 8200.0).r;
    return remap(s * prof, 1.0 - wx.x * 0.86, 1.0);
  }

  // Billows eaten into it; any too small for the sampling distance "px" settle to their average
  float carve(float d, vec3 q, float hf, float px) {
    float ka = 1.0 - smoothstep(70.0, 260.0, px), kb = 1.0 - smoothstep(24.0, 100.0, px);
    float e = 0.52, e2 = 0.52;
    if (ka > 0.0) e = mix(e, texture(uNoise, vec3(q.x + uTime * 5.0, q.y * 1.4, q.z) / 1900.0).g, ka);
    if (kb > 0.0) e2 = mix(e2, texture(uNoise, vec3(q.x, q.y * 1.4 - uTime * 3.0, q.z) / 730.0).g, kb);
    float er = e * 0.68 + e2 * 0.32;
    er = mix(1.0 - er, er, smoothstep(0.0, 0.22, hf));
    d = remap(d, er * 0.60 * (1.0 - d * 0.5), 1.0);
    return min(1.0, d * 1.5);
  }

  float hg(float mu, float g) {
    float g2 = g * g;
    return (1.0 - g2) / pow(max(1e-3, 1.0 + g2 - 2.0 * g * mu), 1.5);
  }

  void main() {
    vec3 rd = panoToDir(vUv);
    float ry = max(rd.y, 0.0005);
    float t0 = shell(ry, H0);
    float t1 = min(shell(ry, H1), t0 + 30000.0);
    float mu = dot(rd, uSunDir);
    float hor = 1.0 - ry * ry;
    vec2 wind = vec2(uTime * 11.0, uTime * 4.0);

    // Light that has been scattered 1, 2, 3 ... times: ever deeper reaching, ever less directional
    float ph[4];
    { float c = 1.0; for (int o = 0; o < 4; o++) { ph[o] = mix(hg(mu, 0.78 * c), hg(mu, -0.22 * c), 0.35); c *= 0.5; } }

    vec4 acc = vec4(0.0);
    float T = 1.0;
    float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uSeed * 5.588, vec2(0.06711056, 0.00583715))));
    float stride = max(130.0, (t1 - t0) / 110.0);
    float t = t0 + jit * stride;
    bool inside = false;
    int clear = 0;

    for (int i = 0; i < 230; i++) {
      if (t > t1 || T < 0.012) break;
      float h = ry * t + t * t * hor / 12742000.0;
      vec3 p = vec3(uEye.x + rd.x * t, h, uEye.y + rd.z * t);
      vec3 q = p; q.xz += wind;
      float hf = (h - H0) / (H1 - H0);
      vec2 wx = weather(q.xz);
      float d = mass(q, hf, wx);
      float step_ = clamp(t * 0.0021, 24.0, 90.0);
      if (!inside) {
        if (d <= 0.0) { t += stride; continue; }
        // Back up to the near face and go in slowly
        inside = true; clear = 0;
        t = max(t0, t - stride + step_ * jit);
        continue;
      }
      if (d > 0.0) d = carve(d, q, hf, step_);
      if (d < 0.003) {
        t += step_;
        if (++clear > 7) { inside = false; t += stride * 0.5; }
        continue;
      }
      clear = 0;

      // How much cloud stands between here and the sun
      float od = 0.0, lt = 0.0, dl = 45.0;
      for (int j = 0; j < 6; j++) {
        vec3 s = q + uSunDir * (lt + dl * 0.5);
        float sh = (s.y - H0) / (H1 - H0);
        float m = mass(s, sh, j < 3 ? wx : weather(s.xz));
        if (m > 0.0 && j < 3) m = carve(m, s, sh, dl);
        od += m * dl;
        lt += dl;
        dl *= 2.0;
      }
      od *= EXT;
      // ... and between here and the open sky above
      float up = mass(q + vec3(0.0, 130.0, 0.0), hf + 130.0 / (H1 - H0), wx) * 260.0
               + mass(q + vec3(0.0, 480.0, 0.0), hf + 480.0 / (H1 - H0), wx) * 440.0;

      float L = 0.0, a = 1.0, b = 1.0;
      for (int o = 0; o < 4; o++) { L += b * exp(-od * a) * ph[o]; a *= 0.30; b *= 0.56; }
      L *= mix(1.0, 1.0 - exp(-d * 6.0), 0.3);
      // Skylight filters down from above; the sea and the bright horizon lift the undersides a little
      float sky = 0.72 * exp(-up * EXT * 0.30) + 0.20 + 0.16 * exp(-max(hf - wx.y, 0.0) * 9.0);

      float stepT = exp(-d * 1.5 * EXT * step_);
      float w = T * (1.0 - stepT) * exp(-t / 52000.0);
      acc.r += w * L * 0.25;
      acc.g += w * sky;
      acc.a += w;
      T *= stepT;
      t += step_;
    }

    // High wispy cirrus, streaked by the jet stream
    float tc = shell(ry, 8600.0);
    vec2 cx = uEye + rd.xz * tc + vec2(uTime * 22.0, uTime * 6.0);
    cx = mat2(0.86, 0.5, -0.5, 0.86) * cx;
    float warp = texture(uNoise, vec3(cx / 47000.0, 0.11)).b;
    float ci = texture(uNoise, vec3(cx.x / 88000.0 + warp * 0.22, cx.y / 21000.0 + warp * 0.35, 0.52)).b * 0.62
             + texture(uNoise, vec3(cx.x / 30000.0, cx.y / 5200.0 + warp * 0.6, 0.27)).g * 0.38;
    float patchy = smoothstep(0.38, 0.72, texture(uNoise, vec3(cx / 120000.0, 0.88)).b);
    float cir = pow(smoothstep(0.42, 0.86, ci), 1.4) * patchy * 0.6 * T * exp(-tc / 110000.0);
    acc.b = cir * (0.55 + 0.45 * mix(hg(mu, 0.55), 1.0, 0.4));
    acc.a += cir;

    gl_FragColor = acc;
  }
`;

/* -------------------------------------------------------------------------- */
/*  Sky system                                                                 */
/* -------------------------------------------------------------------------- */

const TILES_X = 12;
const TILES_Y = 12;
const TILE_COUNT = TILES_X * TILES_Y;

export class SkySystem {
  constructor(renderer, { width = 6144, height = 1536 } = {}) {
    this.renderer = renderer;
    this.sunDir = new THREE.Vector3(0, 0.1, 1);
    this.nightFactor = 0;
    this.sunColor = new THREE.Color();
    this.ambientColor = new THREE.Color();

    const panoOpts = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
    };
    this.lutRT = new THREE.WebGLRenderTarget(512, 256, panoOpts);
    this.cloudRTs = [0, 1].map(() => new THREE.WebGLRenderTarget(width, height, panoOpts));
    this.envRT = new THREE.WebGLRenderTarget(1024, 512, {
      ...panoOpts,
      minFilter: THREE.LinearMipmapLinearFilter,
      generateMipmaps: true,
    });

    const noise = createCloudNoise(renderer, 128);
    this.noise = noise;

    // Uniforms shared by every material that shows or reflects the sky
    this.shared = {
      uSkyLut: { value: this.lutRT.texture },
      uCloudA: { value: this.cloudRTs[0].texture },
      uCloudB: { value: this.cloudRTs[1].texture },
      uCloudMix: { value: 0 },
      uCloudSun: { value: new THREE.Color() },
      uCirrusSun: { value: new THREE.Color() },
      uCloudAmb: { value: new THREE.Color() },
      uSunDir: { value: this.sunDir },
      uSunDisc: { value: new THREE.Color() },
      uNoise: { value: noise },
    };

    this.lutMat = new THREE.ShaderMaterial({
      uniforms: { uSunDir: { value: this.sunDir }, uNight: { value: 0 } },
      vertexShader: QUAD_VERT,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uniform vec3 uSunDir;
        uniform float uNight;
        ${PANO_GLSL}
        ${SCATTER_GLSL}
        void main() {
          vec3 rd = panoToDir(vUv);
          vec3 c = scatterSky(rd, uSunDir);
          float up = sqrt(clamp(rd.y, 0.0, 1.0));
          c += mix(vec3(0.0165, 0.0310, 0.0560), vec3(0.0045, 0.0100, 0.0250), up) * uNight;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
    });

    this.cloudMat = new THREE.ShaderMaterial({
      uniforms: {
        uNoise: { value: noise },
        uSunDir: { value: this.sunDir },
        uEye: { value: new THREE.Vector2() },
        uTime: { value: 0 },
        uSeed: { value: 0 },
        uCoverage: { value: 0.33 },
      },
      vertexShader: QUAD_VERT,
      fragmentShader: CLOUD_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    const cloudSampleGLSL = /* glsl */ `
      uniform sampler2D uSkyLut;
      uniform sampler2D uCloudA;
      uniform sampler2D uCloudB;
      uniform float uCloudMix;
      uniform vec3 uCloudSun;
      uniform vec3 uCirrusSun;
      uniform vec3 uCloudAmb;
      ${PANO_GLSL}
      vec4 shadeClouds(vec4 c) {
        // Thin sunlit edges stay warm, thick shaded cores pick up the cool sky
        return vec4(c.r * uCloudSun + c.g * uCloudAmb + c.b * uCirrusSun, min(c.a, 1.0));
      }
    `;

    this.envMat = new THREE.ShaderMaterial({
      uniforms: this.shared,
      vertexShader: QUAD_VERT,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        ${cloudSampleGLSL}
        void main() {
          vec3 sky = texture2D(uSkyLut, vUv).rgb;
          vec4 c = shadeClouds(mix(texture2D(uCloudA, vUv), texture2D(uCloudB, vUv), uCloudMix));
          gl_FragColor = vec4(sky * (1.0 - c.a) + c.rgb, 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    });

    const domeVert = /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `;
    const domeGeom = new THREE.SphereGeometry(1, 64, 32);

    // Atmosphere + sun disc (drawn first)
    this.sky = new THREE.Mesh(
      domeGeom,
      new THREE.ShaderMaterial({
        uniforms: this.shared,
        vertexShader: domeVert,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          uniform sampler2D uSkyLut;
          uniform vec3 uSunDir;
          uniform vec3 uSunDisc;
          ${PANO_GLSL}
          float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))) - 0.5; }
          void main() {
            vec3 rd = normalize(vDir);
            vec3 col = textureLod(uSkyLut, dirToPano(rd), 0.0).rgb;
            float ang = acos(clamp(dot(rd, uSunDir), -1.0, 1.0));
            float r = ang / 0.0066;
            float limb = sqrt(max(0.0, 1.0 - min(r, 1.0) * min(r, 1.0)));
            float disc = smoothstep(1.0, 0.93, r) * (0.4 + 0.6 * limb);
            col += uSunDisc * disc * smoothstep(-0.004, 0.001, rd.y);
            col *= 1.0 + dither(gl_FragCoord.xy) * 0.012;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      })
    );
    this.sky.scale.setScalar(52000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -2;

    // Clouds are composited over the stars and sun with premultiplied alpha
    this.clouds = new THREE.Mesh(
      domeGeom,
      new THREE.ShaderMaterial({
        uniforms: this.shared,
        vertexShader: domeVert,
        fragmentShader: /* glsl */ `
          precision highp sampler3D;
          varying vec3 vDir;
          uniform sampler3D uNoise;
          ${cloudSampleGLSL}
          // Cauliflower detail finer than the panorama can hold; it shrinks toward the horizon
          float billow(vec3 rd) {
            float lev = log2(clamp(0.9 / (rd.y + 0.05), 1.0, 14.0));
            float l0 = floor(lev), f = lev - l0;
            vec3 q = rd * 1.7 * exp2(l0);
            float a = texture(uNoise, q).g * 0.62 + texture(uNoise, q.yzx * 2.7 + 0.4).g * 0.38;
            float b = texture(uNoise, q * 2.0).g * 0.62 + texture(uNoise, q.yzx * 5.4 + 0.4).g * 0.38;
            return mix(a, b, f);
          }
          vec4 cubic(sampler2D tex, vec2 uv) {
            // 4-tap bicubic keeps magnified clouds soft instead of blocky
            vec2 sz = vec2(textureSize(tex, 0));
            vec2 st = uv * sz - 0.5;
            vec2 i = floor(st), f = fract(st);
            vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
            vec2 w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
            vec2 w3 = f * f * f / 6.0;
            vec2 w2 = 1.0 - w0 - w1 - w3;
            vec2 g0 = w0 + w1, g1 = w2 + w3;
            vec2 h0 = (i - 0.5 + w1 / g0) / sz, h1 = (i + 1.5 + w3 / g1) / sz;
            return g0.y * (g0.x * textureLod(tex, vec2(h0.x, h0.y), 0.0) + g1.x * textureLod(tex, vec2(h1.x, h0.y), 0.0))
                 + g1.y * (g0.x * textureLod(tex, vec2(h0.x, h1.y), 0.0) + g1.x * textureLod(tex, vec2(h1.x, h1.y), 0.0));
          }
          void main() {
            vec3 rd = normalize(vDir);
            if (rd.y < 0.0) discard;
            vec2 uv = dirToPano(rd);
            vec4 c = vec4(0.0);
            if (uCloudMix < 0.999) c += cubic(uCloudA, uv) * (1.0 - uCloudMix);
            if (uCloudMix > 0.001) c += cubic(uCloudB, uv) * uCloudMix;
            float solid = smoothstep(0.02, 0.20, c.r + c.g);
            if (solid > 0.0) {
              float n = (billow(rd) - 0.52) * solid;
              float a = clamp(c.a, 0.0, 1.0);
              float a2 = clamp(a + n * 4.2 * a * (1.0 - a), 0.0, 1.0);
              c *= a2 / max(a, 1e-3);
              // Bumps catch the sun, creases between them stay in shade
              c.r *= 1.0 + n * 1.5;
              c.g *= 1.0 + n * 0.5;
            }
            gl_FragColor = shadeClouds(c);
          }
        `,
        side: THREE.BackSide,
        transparent: true,
        premultipliedAlpha: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        depthWrite: false,
        fog: false,
      })
    );
    this.clouds.scale.setScalar(51000);
    this.clouds.frustumCulled = false;
    this.clouds.renderOrder = -1;

    // Tiny scene that feeds PMREM image-based lighting
    this.iblScene = new THREE.Scene();
    const iblDome = new THREE.Mesh(
      domeGeom,
      new THREE.ShaderMaterial({
        uniforms: { uEnv: { value: this.envRT.texture } },
        vertexShader: domeVert,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          uniform sampler2D uEnv;
          ${PANO_GLSL}
          void main() {
            vec3 rd = normalize(vDir);
            vec3 col = textureLod(uEnv, dirToPano(vec3(rd.x, abs(rd.y), rd.z)), 1.0).rgb;
            if (rd.y < 0.0) {
              float fres = 0.03 + 0.75 * pow(1.0 + rd.y, 6.0);
              col = col * fres + vec3(0.010, 0.035, 0.048) * (0.4 + col);
            }
            gl_FragColor = vec4(col, 1.0);
          }
        `,
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    iblDome.scale.setScalar(50);
    this.iblScene.add(iblDome);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.iblRT = null;

    this.lutQuad = new FullScreenQuad(this.lutMat);
    this.cloudQuad = new FullScreenQuad(this.cloudMat);
    this.envQuad = new FullScreenQuad(this.envMat);

    // Tiled refresh state
    this.front = 0; // index of the panorama currently shown
    this.tile = -1; // next tile of the back panorama, -1 when idle
    this.fade = 1;
    this.fadeTime = 1.5;
    this.rush = false;
    this.wait = 0;
    this.time = 0;
    this.seed = 0;
    this.frame = 0;
    this.iblDirty = true;
  }

  /** Recompute atmosphere, light colours and (optionally at once) the clouds. */
  setSun(dir, nightFactor, immediate = false) {
    this.sunDir.copy(dir);
    this.nightFactor = nightFactor;
    this.lutMat.uniforms.uNight.value = nightFactor;
    this._draw(this.lutQuad, this.lutRT);

    const u = this.shared;
    sunTransmittance(dir.y, 10, this.sunColor);
    u.uSunDisc.value.copy(this.sunColor).multiplyScalar(90);
    sunTransmittance(dir.y, 2600, u.uCloudSun.value).multiplyScalar(SUN_IRRADIANCE * 0.42);
    sunTransmittance(dir.y, 8600, u.uCirrusSun.value).multiplyScalar(SUN_IRRADIANCE * 0.17);

    const d = new THREE.Vector3();
    const c = new THREE.Color();
    this.ambientColor.setRGB(0, 0, 0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const y = i % 2 ? 0.75 : 0.35;
      const h = Math.sqrt(1 - y * y);
      this.ambientColor.add(skyRadiance(d.set(Math.cos(a) * h, y, Math.sin(a) * h), dir, c));
    }
    this.ambientColor.multiplyScalar(1 / 6);
    this.ambientColor.r += 0.0075 * nightFactor;
    this.ambientColor.g += 0.0150 * nightFactor;
    this.ambientColor.b += 0.0300 * nightFactor;
    u.uCloudAmb.value.copy(this.ambientColor).multiplyScalar(1.35);

    this.iblDirty = true;
    if (immediate) {
      this._beginPanorama();
      this._renderTiles(TILE_COUNT);
      this.fade = 1;
      this._applyFade();
      this._draw(this.envQuad, this.envRT);
    } else {
      this.rush = true;
    }
  }

  _draw(quad, rt) {
    const prev = this.renderer.getRenderTarget();
    const ac = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(rt);
    quad.render(this.renderer);
    this.renderer.setRenderTarget(prev);
    this.renderer.autoClear = ac;
  }

  _beginPanorama() {
    this.tile = 0;
    this.seed = (this.seed + 1) % 32;
    const u = this.cloudMat.uniforms;
    u.uTime.value = this.time;
    u.uSeed.value = this.seed;
  }

  _renderTiles(n) {
    const rt = this.cloudRTs[1 - this.front];
    const tw = rt.width / TILES_X;
    const th = rt.height / TILES_Y;
    rt.scissorTest = true;
    while (n-- > 0 && this.tile < TILE_COUNT) {
      rt.scissor.set((this.tile % TILES_X) * tw, Math.floor(this.tile / TILES_X) * th, tw, th);
      this._draw(this.cloudQuad, rt);
      this.tile++;
    }
    if (this.tile >= TILE_COUNT) {
      this.tile = -1;
      this.front = 1 - this.front;
      this.fade = 0;
      this.fadeTime = this.rush ? 0.35 : 2.0;
      this.rush = false;
      this.wait = 0;
    }
  }

  _applyFade() {
    this.shared.uCloudMix.value = this.front === 1 ? this.fade : 1 - this.fade;
  }

  update(dt, time, camera) {
    this.time = time;
    this.frame++;
    this.sky.position.copy(camera.position);
    this.clouds.position.copy(camera.position);
    if (this.tile <= 0) this.cloudMat.uniforms.uEye.value.set(camera.position.x, camera.position.z);

    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeTime);
      this._applyFade();
    } else if (this.tile < 0) {
      // Clouds drift slowly, so a refresh every couple of seconds is plenty
      this.wait += dt;
      if (this.rush || this.wait > 1.0) this._beginPanorama();
    }
    if (this.tile >= 0) this._renderTiles(this.rush ? 16 : 1);
    if (this.frame % 4 === 0) this._draw(this.envQuad, this.envRT);
  }

  /** Filtered environment map for PBR materials. */
  buildIBL() {
    const next = this.pmrem.fromScene(this.iblScene, 0.02);
    if (this.iblRT) this.iblRT.dispose();
    this.iblRT = next;
    this.iblDirty = false;
    return next.texture;
  }
}
