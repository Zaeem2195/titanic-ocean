import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Wind sea as three seamlessly tiling patches. Each patch sums 64 random waves whose steepness
 * follows the equilibrium range of a fully developed sea, so no crest line ever repeats visibly.
 * Every patch stores displacement + surface compression, and slopes, with mipmaps for filtering.
 */
export const WAVE_COUNT = 64;
const SIZE = 256;
const WIND_ANGLE = Math.atan2(0.35, 1.0);

// size (m), shortest / longest wave (m), directional spread (rad), domain rotation (rad)
export const CASCADES = [
  { size: 229, min: 9.0, max: 58, spread: 0.85, rot: 0.51 },
  { size: 53, min: 1.6, max: 9.0, spread: 1.25, rot: -0.83 },
  { size: 11.7, min: 0.3, max: 1.6, spread: 1.7, rot: 1.27 },
];
const SLOPE_VARIANCE_PER_OCTAVE = 0.0043;
export const CASCADE_MSS = CASCADES.map((c) => SLOPE_VARIANCE_PER_OCTAVE * Math.log2(c.max / c.min));

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildWaves(c, seed) {
  const r = rng(seed);
  for (let i = 0; i < 8; i++) r();
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(Math.PI * 2 * r());
  const kA = Math.sqrt((2 * SLOPE_VARIANCE_PER_OCTAVE * Math.log2(c.max / c.min)) / WAVE_COUNT);
  const out = [];
  for (let i = 0; i < WAVE_COUNT; i++) {
    const lambda = c.min * Math.pow(c.max / c.min, (i + r()) / WAVE_COUNT);
    const ang = WIND_ANGLE + c.rot + gauss() * c.spread * 0.6;
    const n = c.size / lambda;
    // Integer wave numbers make the patch tile perfectly
    let nx = Math.round(Math.cos(ang) * n);
    let nz = Math.round(Math.sin(ang) * n);
    if (nx === 0 && nz === 0) nx = 1;
    const k = (Math.PI * 2 * Math.hypot(nx, nz)) / c.size;
    out.push(new THREE.Vector4(nx, nz, (kA * (0.6 + 0.8 * r())) / k, r() * Math.PI * 2));
  }
  return out;
}

export class WaveSpectrum {
  constructor(renderer, anisotropy = 8) {
    this.renderer = renderer;
    this.targets = CASCADES.map(
      () =>
        new THREE.WebGLRenderTarget(SIZE, SIZE, {
          count: 2,
          type: THREE.HalfFloatType,
          wrapS: THREE.RepeatWrapping,
          wrapT: THREE.RepeatWrapping,
          minFilter: THREE.LinearMipmapLinearFilter,
          magFilter: THREE.LinearFilter,
          generateMipmaps: true,
          anisotropy: Math.min(4, anisotropy),
          depthBuffer: false,
        })
    );
    this.quads = CASCADES.map((c, i) => {
      const mat = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms: {
          uWaves: { value: buildWaves(c, 1912 + i * 415) },
          uSize: { value: c.size },
          uTime: { value: 0 },
        },
        vertexShader: /* glsl */ `
          in vec3 position;
          in vec2 uv;
          out vec2 vUv;
          void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
        `,
        fragmentShader: /* glsl */ `
          precision highp float;
          in vec2 vUv;
          uniform vec4 uWaves[${WAVE_COUNT}];
          uniform float uSize;
          uniform float uTime;
          layout(location = 0) out vec4 oDisp;   // dx, height, dz, compression
          layout(location = 1) out vec4 oSlope;  // dh/dx, dh/dz, compression, height
          void main() {
            vec3 disp = vec3(0.0);
            vec2 slope = vec2(0.0);
            float comp = 0.0;
            for (int i = 0; i < ${WAVE_COUNT}; i++) {
              vec4 w = uWaves[i];
              float n = length(w.xy);
              float k = 6.2831853 * n / uSize;
              vec2 dir = w.xy / n;
              float ph = 6.2831853 * dot(w.xy, vUv) - sqrt(9.81 * k) * uTime + w.w;
              float s = sin(ph), c = cos(ph);
              disp += vec3(dir.x * c, s, dir.y * c) * w.z;
              slope += dir * (k * w.z * c);
              comp -= k * w.z * s;
            }
            oDisp = vec4(disp, comp);
            oSlope = vec4(slope, comp, disp.y);
          }
        `,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
      });
      return new FullScreenQuad(mat);
    });
  }

  update(time) {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    const ac = r.autoClear;
    r.autoClear = false;
    for (let i = 0; i < this.quads.length; i++) {
      this.quads[i].material.uniforms.uTime.value = time;
      r.setRenderTarget(this.targets[i]);
      this.quads[i].render(r);
    }
    r.setRenderTarget(prev);
    r.autoClear = ac;
  }
}

/** Tiling foam: R = bubbly lace, G = fine froth, B = soft noise, A = large lace. */
export function createFoamTexture(renderer, anisotropy = 8) {
  const rt = new THREE.WebGLRenderTarget(1024, 1024, {
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    anisotropy,
    depthBuffer: false,
  });
  const quad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        uvec2 pcg(uvec2 v) {
          v = v * 1664525u + 1013904223u;
          v.x += v.y * 1664525u; v.y += v.x * 1664525u;
          v ^= v >> 16u;
          v.x += v.y * 1664525u; v.y += v.x * 1664525u;
          v ^= v >> 16u;
          return v;
        }
        vec2 h2(ivec2 c, int p, int s) {
          ivec2 w = ((c % p) + p) % p;
          return vec2(pcg(uvec2(w + s * 977))) / 4294967295.0;
        }
        float vn(vec2 x, int p, int s) {
          ivec2 i = ivec2(floor(x)); vec2 f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h2(i, p, s).x, h2(i + ivec2(1, 0), p, s).x, f.x),
                     mix(h2(i + ivec2(0, 1), p, s).x, h2(i + ivec2(1, 1), p, s).x, f.x), f.y);
        }
        float fbm(vec2 q, int p, int s) {
          float v = 0.0, a = 0.5;
          for (int o = 0; o < 4; o++) { v += a * vn(q * float(p), p, s + o); a *= 0.5; p *= 2; }
          return v / 0.9375;
        }
        // Thin membranes between bubbles: distance to the nearest cell border
        float cells(vec2 x, int p, int s) {
          ivec2 i = ivec2(floor(x)); vec2 f = fract(x);
          vec2 d = vec2(9.0);
          for (int a = -1; a <= 1; a++) for (int b = -1; b <= 1; b++) {
            ivec2 o = ivec2(a, b);
            vec2 r = vec2(o) + h2(i + o, p, s) - f;
            float l = length(r);
            if (l < d.x) d = vec2(l, d.x); else if (l < d.y) d.y = l;
          }
          return 1.0 - smoothstep(0.0, 0.42, d.y - d.x);
        }
        void main() {
          vec2 w = vec2(fbm(vUv, 6, 3), fbm(vUv, 6, 9)) - 0.5;
          vec2 q = vUv + w * 0.10;
          float soft = fbm(vUv, 8, 21);
          float l1 = cells(q * 9.0, 9, 31), l2 = cells(q * 21.0, 21, 37), l3 = cells(q * 52.0, 52, 41);
          float lace = l1 * 0.45 + l2 * 0.35 + l3 * 0.2;
          lace = clamp(lace * (0.35 + 1.1 * fbm(vUv, 5, 51)), 0.0, 1.0);
          float froth = cells(vUv * 90.0, 90, 61) * 0.5 + fbm(vUv, 64, 67) * 0.5;
          gl_FragColor = vec4(lace, froth, soft, l1 * 0.7 + l2 * 0.3);
        }
      `,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
    })
  );
  renderer.setRenderTarget(rt);
  quad.render(renderer);
  renderer.setRenderTarget(null);
  quad.material.dispose();
  quad.dispose();
  return rt.texture;
}
