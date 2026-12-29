import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Volumetric funnel smoke.
 *
 * Each funnel lays down a chain of smoke parcels that drift on the wind, rise, spread and thin out.
 * Every frame the chains are resampled into a small texture of plume centres and radii, and the
 * shader raymarches that shape through real 3D noise with sunlight filtering through it.
 */

const FUNNELS = 3;
const COLS = 256; // samples along the plume
const NODES = 128;
const NODE_DT = 0.45;
const MAX_AGE = NODES * NODE_DT;
const WIND = new THREE.Vector3(-2.4, 0.0, 2.1);
const R0 = 2.5;

export class FunnelPlume {
  constructor(noiseTexture, width, height) {
    this.chains = Array.from({ length: FUNNELS }, () => []);
    this.time = 0;
    this.accum = 0;
    this.ready = false;

    this.data = new Float32Array(COLS * FUNNELS * 2 * 4);
    this.tex = new THREE.DataTexture(this.data, COLS, FUNNELS * 2, THREE.RGBAFormat, THREE.FloatType);
    this.tex.minFilter = this.tex.magFilter = THREE.NearestFilter;

    this.origin = new THREE.Vector3();
    this.lastOrigin = null;
    this.drift = new THREE.Vector3();
    this.axisA = new THREE.Vector3(-1, 0, 0);
    this.axisB = new THREE.Vector3(0, 1, 0);
    this.axisC = new THREE.Vector3(0, 0, 1);
    this.boxMin = new THREE.Vector3();
    this.boxMax = new THREE.Vector3();

    this.rt = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false });

    this.uniforms = {
      uNoise: { value: noiseTexture },
      uPlume: { value: this.tex },
      tDepth: { value: null },
      uProjInv: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uOrigin: { value: this.origin },
      uAxisA: { value: this.axisA },
      uAxisB: { value: this.axisB },
      uAxisC: { value: this.axisC },
      uBoxMin: { value: this.boxMin },
      uBoxMax: { value: this.boxMax },
      uLength: { value: 1 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSun: { value: new THREE.Color() },
      uAmb: { value: new THREE.Color() },
      uDrift: { value: new THREE.Vector3() },
      uFrame: { value: 0 },
    };

    this.quad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        depthTest: false,
        depthWrite: false,
        blending: THREE.NoBlending,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
        `,
        fragmentShader: /* glsl */ `
          precision highp sampler3D;
          varying vec2 vUv;
          uniform sampler3D uNoise;
          uniform sampler2D uPlume;
          uniform sampler2D tDepth;
          uniform mat4 uProjInv, uCamWorld;
          uniform vec3 uEye, uOrigin, uAxisA, uAxisB, uAxisC, uBoxMin, uBoxMax, uSunDir, uSun, uAmb, uDrift;
          uniform float uLength, uFrame;

          float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

          struct Shape { float near; float r; float sigma; float body; float rise; float age; float size; float gap; };

          // Union of the three plumes at p (plume space: along, up, across)
          Shape shapeAt(vec3 p) {
            Shape s;
            s.near = 1e3; s.r = 3.0; s.sigma = 0.0; s.body = 0.0; s.rise = 0.0; s.age = 0.0; s.size = 0.0; s.gap = 1e3;
            float u = p.x / uLength * ${(COLS - 1).toFixed(1)};
            float wsum = 0.0;
            for (int f = 0; f < ${FUNNELS}; f++) {
              float uc = clamp(u, 0.0, ${(COLS - 1).toFixed(1)});
              int i = min(int(uc), ${COLS - 2});
              float k = uc - float(i);
              vec4 a = mix(texelFetch(uPlume, ivec2(i, f * 2), 0), texelFetch(uPlume, ivec2(i + 1, f * 2), 0), k);
              if (a.w <= 0.0001) {
                // Still report a distance so the march can step toward the plume
                vec4 e = texelFetch(uPlume, ivec2(0, f * 2 + 1), 0);
                float gap = max(e.x - p.x, p.x - e.y);
                if (e.y > e.x) { s.near = min(s.near, 1.0 + max(gap, 1.0) / 3.0); s.gap = min(s.gap, max(gap, 1.0)); }
                continue;
              }
              vec4 b = mix(texelFetch(uPlume, ivec2(i, f * 2 + 1), 0), texelFetch(uPlume, ivec2(i + 1, f * 2 + 1), 0), k);
              float d = length(vec2((p.y - a.x) * b.z, p.z - a.y)) / a.z;
              if (d < s.near) { s.near = d; s.r = a.z; }
              s.gap = min(s.gap, (d - 1.0) * a.z); // metres of clear air, whichever plume comes first
              // Height and size of the eddies follow the plume as a whole, never the point sampled:
              // otherwise the noise would be drawn out into columns between one plume and the next
              float g = a.w * (0.01 + smoothstep(0.0, 7.0, b.w));
              s.rise += g * a.x;
              s.size += g * a.z;
              s.age += g * b.w;
              wsum += g;
              float body = 1.0 - d * d;
              if (body > 0.0) {
                float w = body * a.w;
                s.sigma += w;
                s.body = 1.0 - (1.0 - s.body) * (1.0 - body);
              }
            }
            s.rise /= max(wsum, 1e-5);
            s.age /= max(wsum, 1e-5);
            s.size /= max(wsum, 1e-5);
            return s;
          }

          // Eddies grow with the plume: cross-fade between noise octaves as the radius increases
          float billow(vec3 q, float r, bool fine) {
            float lev = log2(max(r, 1.0) / 2.0);
            float l0 = floor(lev), f = lev - l0;
            float s0 = 7.0 * exp2(l0), s1 = s0 * 2.0;
            float n = mix(texture(uNoise, q / s0).a, texture(uNoise, q / s1).a, f);
            if (fine) {
              float m = mix(texture(uNoise, q.zxy / (s0 * 0.40) + 0.31).g, texture(uNoise, q.zxy / (s1 * 0.40) + 0.31).g, f);
              n = n * 0.66 + m * 0.44 - 0.045;
            }
            return n;
          }

          // Old smoke, drawn out along the wind: ridges of the noise stand as thin folded sheets
          float strands(vec3 q, float r) {
            float lev = log2(max(r, 1.0) / 2.0);
            float l0 = floor(lev), f = lev - l0;
            float s0 = 11.0 * exp2(l0);
            vec3 k = vec3(0.42, 1.0, 1.0);
            vec2 a = abs(texture(uNoise, q * k / s0 + 0.13).ba * 2.0 - vec2(1.0, 1.25));
            vec2 b = abs(texture(uNoise, q * k / (s0 * 2.0) + 0.13).ba * 2.0 - vec2(1.0, 1.25));
            vec2 m = mix(a, b, f);
            return 1.0 - 1.9 * m.x - 0.35 * m.y;
          }

          float extinction(vec3 p, Shape s, bool fine) {
            if (s.sigma <= 0.0) return 0.0;
            vec3 q = vec3(p.x, p.y - s.rise, p.z) + uDrift;
            float n = billow(q, s.size, fine);
            float old = smoothstep(9.0, 34.0, s.age);
            float end = smoothstep(${(MAX_AGE * 0.42).toFixed(1)}, ${(MAX_AGE * 0.96).toFixed(1)}, s.age);
            if (old > 0.0) n = mix(n, 0.5 * n + 0.42 * strands(q, s.size), old);
            // Clean air eats in from the edges as it ages, so it parts into wisps rather than fogging out
            float d = s.body * (1.25 - 0.25 * old) + (n - 0.62) * (2.1 + 1.3 * old) - 0.12 - 0.10 * old - 0.75 * end;
            d = smoothstep(0.0, 0.62 - 0.14 * old, d);
            return d * s.sigma / max(s.body, 0.12);
          }

          vec3 toPlume(vec3 v) { return vec3(dot(v, uAxisA), dot(v, uAxisB), dot(v, uAxisC)); }

          void main() {
            gl_FragColor = vec4(0.0);
            float depth = textureLod(tDepth, vUv, 0.0).r;
            vec4 vp = uProjInv * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
            vec3 vpos = vp.xyz / vp.w;
            float maxT = depth > 0.9999999 ? 1e6 : length(vpos);
            vec3 rdW = normalize(mat3(uCamWorld) * normalize(vpos));
            vec3 ro = toPlume(uEye - uOrigin), rd = toPlume(rdW);

            vec3 inv = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-6);
            vec3 ta = (uBoxMin - ro) * inv, tb = (uBoxMax - ro) * inv;
            vec3 lo = min(ta, tb), hi = max(ta, tb);
            float t = max(max(lo.x, max(lo.y, lo.z)), 0.0);
            float tEnd = min(min(hi.x, min(hi.y, hi.z)), maxT);
            if (tEnd <= t) return;

            vec3 sd = toPlume(uSunDir);
            float mu = dot(rd, sd);
            // Fine soot scatters strongly forward, which rims the plume when the sun is behind it
            float ph = 0.55 + 2.6 * pow(max(mu, 0.0), 6.0) + 0.25 * mu * mu;
            const vec3 ALBEDO = vec3(0.47, 0.405, 0.35);

            float T = 1.0;
            vec3 L = vec3(0.0);
            float jit = ign(gl_FragCoord.xy);
            bool first = true;
            float deep = 0.0;

            for (int i = 0; i < 110; i++) {
              vec3 p = ro + rd * t;
              Shape s = shapeAt(p);
              float ds;
              if (s.near > 1.0) {
                ds = max(s.gap * 0.75, min(s.r * 0.16, 1.0 + 0.004 * t));
                if (first) { ds *= 0.55 + 0.9 * jit; }
                t += ds;
                if (t > tEnd) break;
                continue;
              }
              // Strides lengthen with depth, so a view straight down the plume still reaches its far side
              ds = min(s.r * (0.17 - 0.06 * smoothstep(8.0, 26.0, s.age)) * (1.0 + 0.045 * deep), tEnd - t + 0.01);
              deep += 1.0;
              if (first) { t += ds * jit; first = false; p = ro + rd * t; s = shapeAt(p); }
              float sig = extinction(p, s, true);
              if (sig > 0.002) {
                float od = 0.0, l = s.r * 0.14, prev = 0.0;
                for (int j = 0; j < 4; j++) {
                  vec3 q = p + sd * l;
                  Shape qs = shapeAt(q);
                  od += extinction(q, qs, false) * (l - prev);
                  prev = l;
                  l *= 2.1;
                }
                float up = clamp((p.y - s.rise) / s.size * 0.5 + 0.5, 0.0, 1.0);
                vec3 sun = uSun * ph * (0.115 * exp(-od) + 0.045 * exp(-od * 0.24));
                vec3 amb = uAmb * mix(0.34, 1.0, up) * (0.42 + 0.58 * exp(-sig * s.r * 0.5));
                float a = 1.0 - exp(-sig * ds);
                L += T * a * ALBEDO * (sun + amb);
                T *= 1.0 - a;
                if (T < 0.012) { T = 0.0; break; }
              }
              t += ds;
              if (t > tEnd) break;
            }
            gl_FragColor = vec4(L, 1.0 - T);
          }
        `,
      })
    );
  }

  _node(anchor, strength) {
    const j = () => Math.random() - 0.5;
    return {
      p: anchor.clone(),
      // Hot gas leaves the funnel with some speed of its own, then settles onto the wind
      v: new THREE.Vector3(j() * 1.2, 6.4 + j() * 2.4, j() * 1.8),
      age: 0,
      s: strength,
      k: 0.85 + Math.random() * 0.3,
      seed: Math.random() * 100,
    };
  }

  _step(n, dt) {
    n.age += dt;
    const relax = 1 - Math.exp(-dt * 0.55);
    const gust = 0.5 + Math.min(1, n.age / 14);
    const w = this.time - n.age; // parcels released together wander together
    n.v.x += (WIND.x - n.v.x) * relax;
    n.v.y += (0.55 + 1.9 * Math.exp(-n.age / 9) + Math.sin(w * 0.83 + 1.3) * 0.55 * gust - n.v.y) * relax;
    n.v.z += (WIND.z + (Math.sin(w * 0.61) + Math.sin(w * 1.37 + 2.0) * 0.6) * 0.8 * gust - n.v.z) * relax;
    n.p.addScaledVector(n.v, dt);
  }

  /** Lay the plume the ship would already be trailing, so the scene never opens on a bare funnel. */
  prewarm(anchors, shipVelocity, strength = [1.0, 0.9, 0.72]) {
    for (let f = 0; f < FUNNELS; f++) {
      const chain = (this.chains[f] = []);
      if (!anchors[f] || !(strength[f] > 0)) continue;
      for (let i = NODES - 1; i >= 0; i--) {
        const age = i * NODE_DT;
        const n = this._node(anchors[f], strength[f]);
        n.p.x -= shipVelocity * age;
        const keep = this.time;
        for (let a = 0; a < age; a += 0.225) {
          this.time = keep - age + a + 0.225;
          this._step(n, 0.225);
        }
        this.time = keep;
        n.age = age;
        chain.push(n);
      }
    }
    this.accum = 0;
    this.ready = true;
  }

  clear() {
    for (const c of this.chains) c.length = 0;
    this.ready = false;
  }

  shiftX(dx) {
    for (const c of this.chains) for (const n of c) n.p.x += dx;
    if (this.lastOrigin) this.lastOrigin.x += dx;
  }

  /** `anchors[f]` is the funnel mouth in world space, `strength[f]` its smoke output (0 = none). */
  update(dt, anchors, strength) {
    this.time += dt;
    this.accum += dt;
    const emit = this.accum >= NODE_DT;
    if (emit) this.accum %= NODE_DT;
    for (let f = 0; f < FUNNELS; f++) {
      const chain = this.chains[f];
      for (const n of chain) this._step(n, dt);
      while (chain.length && chain[0].age > MAX_AGE) chain.shift();
      if (emit && anchors[f]) chain.push(this._node(anchors[f], strength[f] || 0));
    }
    this._bake(anchors, strength);
    if (!this.active) return;
    // Noise rides with the wind so eddies are carried along rather than sliding through the smoke
    if (!this.lastOrigin) this.lastOrigin = this.origin.clone();
    _v1.copy(this.origin).sub(this.lastOrigin).addScaledVector(WIND, -dt);
    this.drift.x += _v1.dot(this.axisA);
    this.drift.y -= dt * 0.35;
    this.drift.z += _v1.dot(this.axisC);
    this.lastOrigin.copy(this.origin);
  }

  _bake(anchors, strength) {
    // Frame: origin at the funnels, first axis down the plume
    const o = this.origin;
    let count = 0;
    o.set(0, 0, 0);
    const tail = _v1.set(0, 0, 0);
    let tw = 0;
    for (let f = 0; f < FUNNELS; f++) {
      for (const n of this.chains[f]) {
        if (n.age < 3) { o.add(n.p); count++; }
        if (n.age > 8 && n.age < 26) { tail.add(n.p); tw++; }
      }
    }
    if (!count) {
      const c0 = this.chains.find((c) => c.length);
      if (c0) { o.copy(c0[c0.length - 1].p); count = 1; }
    } else o.multiplyScalar(1 / count);
    this.active = count > 0;
    if (!this.active) return;
    if (tw) tail.multiplyScalar(1 / tw).sub(o);
    if (!tw || tail.lengthSq() < 25) tail.set(-1, 0.4, 0.2);
    this.axisA.copy(tail).normalize();
    this.axisC.set(0, 1, 0).cross(this.axisA).normalize().negate();
    this.axisB.copy(this.axisC).cross(this.axisA).normalize();
    if (this.axisB.y < 0) this.axisB.negate();

    const local = [];
    let minA = Infinity;
    let maxA = -Infinity;
    const min = this.boxMin.setScalar(Infinity);
    const max = this.boxMax.setScalar(-Infinity);
    for (let f = 0; f < FUNNELS; f++) {
      const list = [];
      const add = (p, age, s, k) => {
        _v2.subVectors(p, o);
        const a = _v2.dot(this.axisA);
        const b = _v2.dot(this.axisB);
        const c = _v2.dot(this.axisC);
        const r = R0 + 1.28 * k * Math.pow(age, 0.80);
        list.push({ a, b, c, r, age, s });
        minA = Math.min(minA, a);
        maxA = Math.max(maxA, a);
        const pad = r * 1.02;
        min.x = Math.min(min.x, a - 1); max.x = Math.max(max.x, a + 1);
        min.y = Math.min(min.y, b - pad); max.y = Math.max(max.y, b + pad);
        min.z = Math.min(min.z, c - pad); max.z = Math.max(max.z, c + pad);
      };
      if (anchors[f] && (strength[f] || 0) > 0) add(anchors[f], 0, strength[f], 1);
      const chain = this.chains[f];
      for (let i = chain.length - 1; i >= 0; i--) add(chain[i].p, chain[i].age, chain[i].s, chain[i].k);
      // Keep the chain strictly advancing along the axis
      list.sort((x, y) => x.a - y.a);
      // Neighbouring parcels mix: bulges stay as long as the plume is wide, instead of ribbing it
      for (let pass = 0; pass < 22; pass++) {
        let pr = list.length ? list[0].r : 0;
        let pb = list.length ? list[0].b : 0;
        for (let i = 1; i < list.length - 1; i++) {
          const n = list[i];
          const [r0, b0] = [n.r, n.b];
          if (n.age > 1 + pass * 1.3) {
            n.r = (pr + 2 * r0 + list[i + 1].r) / 4;
            n.b = (pb + 2 * b0 + list[i + 1].b) / 4;
          }
          pr = r0;
          pb = b0;
        }
      }
      local.push(list);
    }

    // Shift so the plume starts at 0 along the axis
    o.addScaledVector(this.axisA, minA);
    min.x -= minA;
    max.x -= minA;
    const len = Math.max(1, maxA - minA);
    this.uniforms.uLength.value = len;

    const D = this.data;
    for (let f = 0; f < FUNNELS; f++) {
      const list = local[f];
      const row0 = f * 2 * COLS * 4;
      const row1 = (f * 2 + 1) * COLS * 4;
      let j = 0;
      const a0 = list.length ? list[0].a - minA : 0;
      const a1 = list.length ? list[list.length - 1].a - minA : -1;
      for (let i = 0; i < COLS; i++) {
        const a = (i / (COLS - 1)) * len;
        const q0 = row0 + i * 4;
        const q1 = row1 + i * 4;
        D[q1] = a0;
        D[q1 + 1] = a1;
        if (list.length < 2 || a < a0 - len / COLS || a > a1) {
          D[q0 + 3] = 0;
          // Carry neighbouring geometry so interpolation at the ends stays sane
          const e = list.length ? (a > a1 ? list[list.length - 1] : list[0]) : null;
          D[q0] = e ? e.b : 0; D[q0 + 1] = e ? e.c : 0; D[q0 + 2] = e ? e.r : 1;
          D[q1 + 2] = 1; D[q1 + 3] = 0;
          continue;
        }
        while (j < list.length - 2 && list[j + 1].a - minA < a) j++;
        const A = list[j];
        const B = list[j + 1];
        const span = Math.max(1e-3, B.a - A.a);
        const t = THREE.MathUtils.clamp((a + minA - A.a) / span, 0, 1);
        const r = A.r + (B.r - A.r) * t;
        const age = A.age + (B.age - A.age) * t;
        const s = A.s + (B.s - A.s) * t;
        const slope = (B.b - A.b) / Math.max(span, Math.abs(B.age - A.age) * 2);
        D[q0] = A.b + (B.b - A.b) * t;
        D[q0 + 1] = A.c + (B.c - A.c) * t;
        D[q0 + 2] = r;
        // Same soot in an ever larger cross-section, lost to the air by the end of its life
        const fade = 1 - THREE.MathUtils.smoothstep(age, MAX_AGE * 0.55, MAX_AGE * 0.99);
        D[q0 + 3] = s * 1.15 * Math.pow(R0 / r, 1.38) * fade;
        D[q1 + 2] = 1 / Math.sqrt(1 + slope * slope);
        D[q1 + 3] = age;
      }
    }
    this.tex.needsUpdate = true;
  }

  setSize(w, h) {
    this.rt.setSize(Math.max(2, w), Math.max(2, h));
  }

  render(renderer, camera, depthTexture, sunDir, sunIrradiance, ambient) {
    const u = this.uniforms;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    if (!this.active) {
      renderer.getClearColor(_c1);
      const alpha = renderer.getClearAlpha();
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.setClearColor(_c1, alpha);
      renderer.setRenderTarget(prev);
      return;
    }
    u.tDepth.value = depthTexture;
    u.uProjInv.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uEye.value.setFromMatrixPosition(camera.matrixWorld);
    u.uSunDir.value.copy(sunDir);
    u.uSun.value.copy(sunIrradiance);
    u.uAmb.value.copy(ambient);
    u.uDrift.value.copy(this.drift);
    this.quad.render(renderer);
    renderer.setRenderTarget(prev);
  }
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _c1 = new THREE.Color();
