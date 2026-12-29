import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Volumetric smoke and steam from the funnels.
 *
 * Every funnel lays down a chain of parcels. A parcel leaves with the ship's own speed plus the
 * push of the hot gas, then the wind takes it over, so the shape of the plume comes out of how the
 * ship has actually been moving: laid flat at full speed, towering when she lies still, blown over
 * the bow when she backs, curved behind her in a turn. Each frame the chains are poured into three
 * nested 3D grids (fine at the funnels, coarse far away), and the shader marches through those.
 * Nothing about the plume has to run in a line, so it may fold, cross itself or stand upright.
 */

export const WIND = new THREE.Vector3(-2.4, 0.0, 2.1);

const FUNNELS = 3;
const NODE_DT = 0.15;
const MAX_AGE = 58;
const STEAM_AGE = 13;
const R0 = 2.5;

const N = 128; // cells along x and z
const NY = 64; // cells up, laid out as 8 x 8 tiles
const CELLS = [1.25, 3.75, 10];
const ATLAS_W = N * 8;
const ATLAS_H = N * 8 * CELLS.length;
const MAX_PUFFS = 3000;
const MAX_SLICES = 60000;

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const sootRadius = (age, k) => R0 + 1.28 * k * Math.pow(age, 0.8);
const steamRadius = (age, k) => 0.55 + 1.75 * k * Math.pow(age, 0.72);

export class FunnelPlume {
  constructor(noiseTexture, width, height) {
    // Chains 0-2 are smoke, 3-5 steam from the pipes beside each funnel
    this.chains = Array.from({ length: FUNNELS * 2 }, () => []);
    this.time = 0;
    this.accum = 0;
    this.tick = 0;
    this.ready = false;
    this.active = false;

    this.origin = new THREE.Vector3();
    this.carried = new THREE.Vector3(); // how far the wind has carried the air, eddies and all
    this.puffs = new Float32Array(MAX_PUFFS * 8); // x y z radius | weight density age steam
    this.puffCount = 0;

    this.rt = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false });
    const plain = { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false };
    this.gridRT = new THREE.WebGLRenderTarget(ATLAS_W, ATLAS_H, { ...plain, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.spanRT = new THREE.WebGLRenderTarget(Math.max(2, width >> 1), Math.max(2, height >> 1), {
      ...plain,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });

    this.box = CELLS.map(() => ({ min: new THREE.Vector3(), mid: new THREE.Vector3() }));
    this._buildSplat();
    this._buildSpan();

    this.uniforms = {
      uNoise: { value: noiseTexture },
      uGrid: { value: this.gridRT.texture },
      uSpan: { value: this.spanRT.texture },
      tDepth: { value: null },
      uProjInv: { value: new THREE.Matrix4() },
      uCamWorld: { value: new THREE.Matrix4() },
      uEye: { value: new THREE.Vector3() },
      uMin: { value: this.box.map((b) => b.min) },
      uMid: { value: this.box.map((b) => b.mid) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSun: { value: new THREE.Color() },
      uAmb: { value: new THREE.Color() },
      uDrift: { value: new THREE.Vector3() },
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
          uniform sampler2D uGrid;
          uniform sampler2D uSpan;
          uniform sampler2D tDepth;
          uniform mat4 uProjInv, uCamWorld;
          uniform vec3 uEye, uSunDir, uSun, uAmb, uDrift;
          uniform vec3 uMin[${CELLS.length}];
          uniform vec3 uMid[${CELLS.length}];
          const vec3 CELL = vec3(${CELLS.map((c) => c.toFixed(3)).join(', ')});

          float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

          vec4 level(int i, vec3 p) {
            vec3 g = (p - uMin[i]) / CELL[i];
            float y = clamp(g.y - 0.5, 0.0, ${(NY - 1.001).toFixed(3)});
            float j = floor(y);
            vec2 xz = clamp(g.xz, 0.5, ${(N - 0.5).toFixed(1)}) + vec2(0.0, float(i) * ${(N * 8).toFixed(1)});
            vec2 a = vec2(mod(j, 8.0), floor(j / 8.0)) * ${N.toFixed(1)} + xz;
            float j1 = j + 1.0;
            vec2 b = vec2(mod(j1, 8.0), floor(j1 / 8.0)) * ${N.toFixed(1)} + xz;
            const vec2 S = 1.0 / vec2(${ATLAS_W.toFixed(1)}, ${ATLAS_H.toFixed(1)});
            return mix(textureLod(uGrid, a * S, 0.0), textureLod(uGrid, b * S, 0.0), y - j);
          }

          float edge(int i, vec3 p) {
            vec3 e = abs(p - uMid[i]) / (CELL[i] * vec3(${(N / 2).toFixed(1)}, ${(NY / 2).toFixed(1)}, ${(N / 2).toFixed(1)}));
            return max(e.x, max(e.y, e.z));
          }

          // Coverage, density, age and steam, all weighted by coverage; finest grid that reaches here
          vec4 field(vec3 p, out float cell) {
            float e = edge(0, p);
            cell = CELL.x;
            if (e < 1.0) {
              vec4 v = level(0, p);
              return e > 0.86 ? mix(v, level(1, p), smoothstep(0.86, 0.99, e)) : v;
            }
            e = edge(1, p);
            cell = CELL.y;
            if (e < 1.0) {
              vec4 v = level(1, p);
              return e > 0.86 ? mix(v, level(2, p), smoothstep(0.86, 0.99, e)) : v;
            }
            e = edge(2, p);
            cell = CELL.z;
            return e < 1.0 ? level(2, p) * (1.0 - smoothstep(0.86, 0.99, e)) : vec4(0.0);
          }

          struct Shape { float body; float dens; float age; float size; float steam; };

          Shape shapeOf(vec4 f) {
            Shape s;
            float g = max(f.x, 1e-5);
            s.body = pow(min(g, 1.0), 0.4); // the kernels add up to (1 - d^2)^2.5 across a plume
            s.dens = f.y / g * sqrt(clamp(g, 1.0, 4.0)) * min(1.0, s.body / 0.12);
            s.age = f.z / g;
            s.steam = clamp(f.w / max(f.y, 1e-5), 0.0, 1.0);
            s.size = ${R0.toFixed(1)} + 1.28 * pow(max(s.age, 0.0), 0.8);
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

          // Old smoke, spread out in layers: ridges of the noise stand as thin folded sheets
          float strands(vec3 q, float r) {
            float lev = log2(max(r, 1.0) / 2.0);
            float l0 = floor(lev), f = lev - l0;
            float s0 = 11.0 * exp2(l0);
            vec3 k = vec3(0.60, 1.0, 0.60);
            vec2 a = abs(texture(uNoise, q * k / s0 + 0.13).ba * 2.0 - vec2(1.0, 1.25));
            vec2 b = abs(texture(uNoise, q * k / (s0 * 2.0) + 0.13).ba * 2.0 - vec2(1.0, 1.25));
            vec2 m = mix(a, b, f);
            return 1.0 - 1.9 * m.x - 0.35 * m.y;
          }

          // The same spot in the air the smoke is riding in, so eddies travel and climb with it
          vec3 inAir(vec3 p, float age) {
            float lift = 17.1 * (1.0 - exp(-age / 9.0)) + 5.7 * (1.0 - exp(-age * 0.9)) - 0.65 * age;
            return p + uDrift - vec3(0.0, lift, 0.0);
          }

          float extinction(vec3 p, Shape s, bool fine) {
            if (s.dens <= 0.0) return 0.0;
            vec3 q = inAir(p, s.age);
            float n = billow(q, s.size * mix(1.0, 0.55, s.steam), fine);
            float old = smoothstep(9.0, 34.0, s.age) * (1.0 - s.steam);
            float end = smoothstep(${(MAX_AGE * 0.42).toFixed(1)}, ${(MAX_AGE * 0.96).toFixed(1)}, s.age);
            if (old > 0.0) n = mix(n, 0.5 * n + 0.42 * strands(q, s.size), old);
            // Clean air eats in from the edges as it ages, so it parts into wisps rather than fogging out
            float d = s.body * (1.25 - 0.25 * old) + (n - 0.62) * (2.1 + 1.3 * old) - 0.12 - 0.10 * old - 0.75 * end;
            return smoothstep(0.0, 0.62 - 0.14 * old, d) * s.dens;
          }

          void main() {
            gl_FragColor = vec4(0.0);
            // Nearest and farthest smoke along this ray, from the outlines of the parcels
            vec2 span = vec2(-6e4, 0.0);
            ivec2 c = ivec2(vUv * vec2(textureSize(uSpan, 0)));
            for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) span = max(span, texelFetch(uSpan, clamp(c + ivec2(x, y), ivec2(0), textureSize(uSpan, 0) - 1), 0).rg);
            if (span.y <= 0.0) return;

            float depth = textureLod(tDepth, vUv, 0.0).r;
            vec4 vp = uProjInv * vec4(vec3(vUv, depth) * 2.0 - 1.0, 1.0);
            vec3 vpos = vp.xyz / vp.w;
            float maxT = depth > 0.9999999 ? 1e6 : length(vpos);
            vec3 rd = normalize(mat3(uCamWorld) * normalize(vpos));
            vec3 ro = uEye;
            float t = max(-span.x - 1.0, 0.0);
            float tEnd = min(span.y + 1.0, maxT);
            if (tEnd <= t) return;

            float mu = dot(rd, uSunDir);
            // Fine soot scatters strongly forward, which rims the plume when the sun is behind it
            float ph = 0.55 + 2.6 * pow(max(mu, 0.0), 6.0) + 0.25 * mu * mu;
            const vec3 SOOT = vec3(0.47, 0.405, 0.35);
            const vec3 STEAM = vec3(0.95, 0.96, 0.97);

            float T = 1.0;
            vec3 L = vec3(0.0);
            float jit = ign(gl_FragCoord.xy);
            float deep = 0.0;
            float cell;
            t += jit * 1.2;

            for (int i = 0; i < 150; i++) {
              if (t > tEnd) break;
              vec3 p = ro + rd * t;
              vec4 f = field(p, cell);
              if (f.x < 0.0004) { t += cell * (1.15 + 0.5 * jit) + 0.0015 * t; continue; }
              Shape s = shapeOf(f);
              // Strides lengthen with depth, so a view straight down the plume still reaches its far side
              float r = s.size * mix(1.0, 0.5, s.steam);
              float ds = min(r * (0.17 - 0.06 * smoothstep(8.0, 26.0, s.age)) * (1.0 + 0.045 * deep), tEnd - t + 0.01);
              deep += 1.0;
              float sig = extinction(p, s, true);
              if (sig > 0.002) {
                float od = 0.0, l = r * 0.14, prev = 0.0, cs;
                for (int j = 0; j < 4; j++) {
                  vec3 q = p + uSunDir * l;
                  vec4 qf = field(q, cs);
                  if (qf.x > 0.0004) od += extinction(q, shapeOf(qf), false) * (l - prev);
                  prev = l;
                  l *= 2.1;
                }
                // How open this spot is to the sky, judged by the smoke standing over it
                float over = field(p + vec3(0.0, r * 0.55, 0.0), cs).x;
                float up = 1.0 - smoothstep(0.05, 0.9, over);
                vec3 albedo = mix(SOOT, STEAM, s.steam);
                float white = 1.0 + 1.1 * s.steam;
                vec3 sun = uSun * ph * (0.115 * exp(-od) + 0.045 * white * exp(-od * 0.24));
                vec3 amb = uAmb * mix(0.34, 1.0, up) * (0.42 + 0.58 * exp(-sig * r * 0.5)) * mix(1.0, 1.25, s.steam);
                float a = 1.0 - exp(-sig * ds);
                L += T * a * albedo * (sun + amb);
                T *= 1.0 - a;
                if (T < 0.012) { T = 0.0; break; }
              }
              t += ds;
            }
            gl_FragColor = vec4(L, 1.0 - T);
          }
        `,
      })
    );
  }

  /** Pours each parcel into the grid: one small disc per height it passes through, all drawn together. */
  _buildSplat() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.sliceA = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SLICES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.sliceB = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SLICES * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.sliceC = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SLICES * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aAt', this.sliceA); // cells: x, z, radius, height off centre
    g.setAttribute('aData', this.sliceB);
    g.setAttribute('aSlot', this.sliceC); // height index, grid
    this.splatGeom = g;
    const mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneFactor,
        vertexShader: /* glsl */ `
          attribute vec4 aAt;
          attribute vec4 aData;
          attribute vec2 aSlot;
          varying vec2 vOff;
          varying vec4 vData;
          varying vec2 vR;
          void main() {
            vec2 at = clamp(aAt.xy + position.xy * aAt.z, 0.0, ${N.toFixed(1)});
            vOff = at - aAt.xy;
            vData = aData;
            vR = vec2(aAt.z, aAt.w);
            vec2 tile = vec2(mod(aSlot.x, 8.0), floor(aSlot.x / 8.0) + aSlot.y * 8.0) * ${N.toFixed(1)};
            gl_Position = vec4((tile + at) / vec2(${ATLAS_W.toFixed(1)}, ${ATLAS_H.toFixed(1)}) * 2.0 - 1.0, 0.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec2 vOff;
          varying vec4 vData;
          varying vec2 vR;
          void main() {
            float q = (dot(vOff, vOff) + vR.y * vR.y) / (vR.x * vR.x);
            if (q >= 1.0) discard;
            float k = (1.0 - q) * (1.0 - q) * vData.x;
            gl_FragColor = vec4(k, k * vData.yzw);
          }
        `,
      })
    );
    mesh.frustumCulled = false;
    this.splatScene = new THREE.Scene();
    this.splatScene.add(mesh);
    this.flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  /** Marks, for every ray, where the first parcel begins and the last one ends. */
  _buildSpan() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.puffAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPuff', this.puffAttr);
    this.spanGeom = g;
    this.spanUniforms = {
      uView: { value: new THREE.Matrix4() },
      uProj: { value: new THREE.Matrix4() },
      uProjInv: { value: new THREE.Matrix4() },
    };
    const mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: this.spanUniforms,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        side: THREE.DoubleSide,
        blending: THREE.CustomBlending,
        blendEquation: THREE.MaxEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        vertexShader: /* glsl */ `
          attribute vec4 aPuff;
          uniform mat4 uView, uProj, uProjInv;
          varying vec3 vRay;
          varying vec4 vC;
          void main() {
            vec3 c = (uView * vec4(aPuff.xyz, 1.0)).xyz;
            float r = aPuff.w * 1.04 + 0.3, d = length(c);
            vC = vec4(c, r);
            if (d < r * 1.05 + 1.0) {
              // Looking out from inside it
              vec4 far_ = uProjInv * vec4(position.xy, 1.0, 1.0);
              vRay = far_.xyz / far_.w;
              gl_Position = vec4(position.xy, 0.0, 1.0);
              return;
            }
            vec3 f = c / d;
            vec3 s = normalize(abs(f.y) < 0.95 ? cross(f, vec3(0.0, 1.0, 0.0)) : cross(f, vec3(1.0, 0.0, 0.0)));
            vec3 u = cross(s, f);
            vRay = c + (s * position.x + u * position.y) * r * d / sqrt(d * d - r * r) * 1.02;
            gl_Position = uProj * vec4(vRay, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vRay;
          varying vec4 vC;
          void main() {
            vec3 rd = normalize(vRay);
            float b = dot(rd, vC.xyz);
            float h = b * b - dot(vC.xyz, vC.xyz) + vC.w * vC.w;
            if (h <= 0.0 || b + sqrt(h) <= 0.0) discard;
            h = sqrt(h);
            gl_FragColor = vec4(-max(b - h, 0.0), b + h, 0.0, 1.0);
          }
        `,
      })
    );
    mesh.frustumCulled = false;
    this.spanScene = new THREE.Scene();
    this.spanScene.add(mesh);
  }

  /** A parcel fresh from the funnel. Everything about it varies smoothly with the moment of release. */
  _node(f, anchor, strength, shipVel, born) {
    const steam = f >= FUNNELS;
    const w = born + f * 17.3;
    const sway = (a, b) => Math.sin(w * a + f * 2.1) * 0.6 + Math.sin(w * b + f * 4.7) * 0.4;
    const push = steam ? 13 + 2 * sway(2.9, 5.3) : 7.4 + 1.3 * sway(1.7, 3.9);
    const apparent = Math.hypot(shipVel.x - WIND.x, shipVel.z - WIND.z);
    return {
      id: this.tick,
      p: anchor.clone(),
      v: new THREE.Vector3(shipVel.x + sway(2.3, 4.1) * 0.7, push, shipVel.z + sway(1.9, 4.6) * 0.7),
      born,
      age: 0,
      s: strength,
      k: 1 + 0.10 * sway(0.9, 2.2),
      steam,
      // Smoke piles up over a ship lying still and is drawn out thin behind a fast one
      thick: Math.min(1.75, Math.max(0.74, Math.pow(13.5 / (apparent + 1.5), 0.55))),
      calm: 1 - smooth(2, 11, apparent),
      fast: smooth(15, 23, apparent),
    };
  }

  _step(n, dt) {
    n.age += dt;
    const rx = n.v.x - WIND.x;
    const rz = n.v.z - WIND.z;
    const slip = Math.hypot(rx, rz);
    // The harder the wind strikes the column, the sooner it is bent over
    const across = 1 - Math.exp(-dt * (0.5 + slip / 11));
    const upward = 1 - Math.exp(-dt * (n.steam ? 1.5 : 0.5 + slip / 26));
    const gust = 0.5 + Math.min(1, n.age / 14);
    const w = n.born; // parcels released together wander together
    const rise = (0.55 + 1.9 * Math.exp(-n.age / 9)) * (1 + 0.75 * n.calm - 0.45 * n.fast);
    n.v.x += (WIND.x + Math.sin(w * 0.47 + 0.6) * 0.5 * gust - n.v.x) * across;
    n.v.y += (rise + Math.sin(w * 0.83 + 1.3) * 0.55 * gust - n.v.y) * upward;
    n.v.z += (WIND.z + (Math.sin(w * 0.61) + Math.sin(w * 1.37 + 2.0) * 0.6) * 0.8 * gust - n.v.z) * across;
    n.p.addScaledVector(n.v, dt);
  }

  /** Lay the plume the ship would already be trailing, so the scene never opens on a bare funnel. */
  prewarm(anchors, shipVel, strength) {
    this.clear();
    const at = new THREE.Vector3();
    for (let f = 0; f < FUNNELS; f++) {
      if (!anchors[f] || !(strength[f] > 0)) continue;
      const chain = this.chains[f];
      for (let age = MAX_AGE - 1; age > 0; age -= age > 15 ? 1.35 : age > 5 ? 0.45 : NODE_DT) {
        const n = this._node(f, at.copy(anchors[f]).addScaledVector(shipVel, -age), strength[f], shipVel, this.time - age);
        n.id = 0;
        for (let a = 0; a < age; ) {
          const h = Math.min(a < 4 ? 0.1 : 0.4, age - a);
          this._step(n, h);
          a += h;
        }
        n.age = age;
        chain.push(n);
      }
    }
    this.ready = true;
  }

  clear() {
    for (const c of this.chains) c.length = 0;
    this.accum = 0;
    this.ready = false;
  }

  shiftX(dx) {
    for (const c of this.chains) for (const n of c) n.p.x += dx;
    this.carried.x += dx;
  }

  /**
   * `anchors[f]` is a funnel mouth in world space and `strength[f]` its smoke (0 = none);
   * the steam pair is the same for the escape pipes. `shipVel` is the ship's velocity.
   */
  update(dt, anchors, strength, steamAnchors, steamStrength, shipVel) {
    this.time += dt;
    this.accum += dt;
    this.carried.addScaledVector(WIND, dt);
    this.carried.y += 1.2 * dt;
    for (const chain of this.chains) for (const n of chain) this._step(n, dt);
    while (this.accum >= NODE_DT) {
      this.accum -= NODE_DT;
      const late = this.accum;
      this.tick++;
      for (let f = 0; f < FUNNELS * 2; f++) {
        const steam = f >= FUNNELS;
        const a = steam ? steamAnchors[f - FUNNELS] : anchors[f];
        const s = steam ? steamStrength[f - FUNNELS] : strength[f];
        const chain = this.chains[f];
        if (!a || (!(s > 0.01) && !(chain.length && chain[chain.length - 1].s > 0.01))) continue;
        const n = this._node(f, _v1.copy(a).addScaledVector(shipVel, -late), s || 0, shipVel, this.time - late);
        this._step(n, late);
        chain.push(n);
      }
      // Older smoke changes slowly and needs fewer parcels to describe it
      for (const chain of this.chains) {
        const life = chain.length && chain[0].steam ? STEAM_AGE : MAX_AGE;
        let kept = 0;
        for (const n of chain) {
          if (n.age > life || (!n.steam && ((n.age > 5 && n.id % 3) || (n.age > 15 && n.id % 9)))) continue;
          chain[kept++] = n;
        }
        chain.length = kept;
      }
    }
    this._gather(anchors, strength, steamAnchors, steamStrength);
  }

  /** Walks each chain and sets down round parcels close enough together to read as one plume. */
  _gather(anchors, strength, steamAnchors, steamStrength) {
    const o = this.origin.set(0, 0, 0);
    let have = 0;
    for (const a of anchors) if (a) { o.add(a); have++; }
    if (have) o.multiplyScalar(1 / have);
    this.uniforms.uDrift.value.subVectors(o, this.carried);

    const P = this.puffs;
    let count = 0;
    const reach = CELLS.map(() => new THREE.Box3());
    for (let f = 0; f < this.chains.length; f++) {
      const chain = this.chains[f];
      if (!chain.length) continue;
      const steam = f >= FUNNELS;
      const radius = steam ? steamRadius : sootRadius;
      const life = steam ? STEAM_AGE : MAX_AGE;
      const mouth = steam ? steamAnchors[f - FUNNELS] : anchors[f];
      const on = steam ? steamStrength[f - FUNNELS] : strength[f];
      const last = chain[chain.length - 1];
      let from = mouth && on > 0.01 ? { p: mouth, age: 0, s: on, k: last.k, thick: last.thick } : null;
      let owed = 0;
      for (let i = chain.length - 1; i >= 0; i--) {
        const to = chain[i];
        if (!from) { from = to; continue; }
        const len = from.p.distanceTo(to.p);
        let done = 0;
        for (;;) {
          const h0 = len > 1e-6 ? done / len : 1;
          const gap = 0.42 * radius(from.age + (to.age - from.age) * h0, from.k);
          if (owed + (len - done) < gap) break;
          done += gap - owed;
          owed = 0;
          const h = Math.min(1, done / Math.max(len, 1e-6));
          const s = from.s + (to.s - from.s) * h;
          if (s < 0.012 || count >= MAX_PUFFS) continue;
          const age = from.age + (to.age - from.age) * h;
          const r = radius(age, from.k + (to.k - from.k) * h);
          const x = from.p.x + (to.p.x - from.p.x) * h - o.x;
          const y = from.p.y + (to.p.y - from.p.y) * h - o.y;
          const z = from.p.z + (to.p.z - from.p.z) * h - o.z;
          // Same soot in an ever larger cross-section, lost to the air by the end of its life
          const fade = 1 - smooth(life * 0.55, life * 0.99, age);
          const dens = steam
            ? s * 2.6 * Math.pow(1 / (1 + 0.55 * age), 1.3) * fade
            : s * 1.15 * Math.pow(R0 / r, 1.38) * fade * (from.thick + (to.thick - from.thick) * h);
          const shown = age * (steam ? 1.9 : 1);
          const j = count++ * 8;
          P[j] = x; P[j + 1] = y; P[j + 2] = z; P[j + 3] = r;
          P[j + 4] = (gap / r) * 0.94 * Math.min(1, s / 0.12);
          P[j + 5] = dens; P[j + 6] = shown; P[j + 7] = steam ? dens : 0;
          _v2.set(x, y, z);
          reach[2].expandByPoint(_v2);
          if (age < 18) reach[1].expandByPoint(_v2);
          if (age < 5) reach[0].expandByPoint(_v2);
        }
        owed += len - done;
        from = to;
      }
    }
    this.puffCount = count;
    this.active = count > 0;
    if (!this.active) return;

    // Each grid sits over its own stretch of the plume but always keeps hold of the funnels
    CELLS.forEach((c, i) => {
      const b = this.box[i];
      const half = _v3.set((N / 2) * c, (NY / 2) * c, (N / 2) * c);
      if (reach[i].isEmpty()) b.mid.set(0, 0, 0);
      else reach[i].getCenter(b.mid);
      for (const k of ['x', 'y', 'z']) {
        const room = Math.max(0, half[k] * 0.8 - (k === 'y' ? 14 : 48));
        const mid = Math.min(room, Math.max(-room, b.mid[k]));
        // Locked to the sea in whole cells, so the smoke does not crawl as the grid follows the ship
        b.min[k] = Math.round((mid - half[k] + o[k]) / c) * c - o[k];
        b.mid[k] = b.min[k] + half[k];
      }
    });

    const A = this.sliceA.array;
    const B = this.sliceB.array;
    const C = this.sliceC.array;
    const Q = this.puffAttr.array;
    let m = 0;
    for (let i = 0; i < count; i++) {
      const j = i * 8;
      const x = P[j];
      const y = P[j + 1];
      const z = P[j + 2];
      let widest = P[j + 3];
      for (let g = 0; g < CELLS.length; g++) {
        const c = CELLS[g];
        const b = this.box[g];
        // Too small for this grid to hold: spread the same smoke over a cell or two
        const r = Math.max(P[j + 3], 1.5 * c);
        const ex = Math.abs(x - b.mid.x) / c;
        const ey = Math.abs(y - b.mid.y) / c;
        const ez = Math.abs(z - b.mid.z) / c;
        const rc = r / c;
        if (ex - rc > N / 2 || ez - rc > N / 2 || ey - rc > NY / 2) continue;
        if (g > 0) {
          // Already carried by the finer grid, clear of where the two are blended
          const f = CELLS[g - 1];
          const n = this.box[g - 1];
          const q = P[j + 3] + 2 * c;
          if (Math.abs(x - n.mid.x) + q < 0.85 * f * (N / 2) && Math.abs(z - n.mid.z) + q < 0.85 * f * (N / 2) && Math.abs(y - n.mid.y) + q < 0.85 * f * (NY / 2)) continue;
        }
        widest = Math.max(widest, Math.min(r, P[j + 3] + c));
        const thin = (P[j + 3] / r) ** 2;
        const cx = (x - b.min.x) / c;
        const cy = (y - b.min.y) / c - 0.5;
        const cz = (z - b.min.z) / c;
        const lo = Math.max(0, Math.ceil(cy - rc));
        const hi = Math.min(NY - 1, Math.floor(cy + rc));
        for (let s = lo; s <= hi && m < MAX_SLICES; s++) {
          const a = m * 4;
          A[a] = cx; A[a + 1] = cz; A[a + 2] = rc; A[a + 3] = s - cy;
          B[a] = P[j + 4] * thin; B[a + 1] = P[j + 5]; B[a + 2] = P[j + 6]; B[a + 3] = P[j + 7];
          C[m * 2] = s; C[m * 2 + 1] = g;
          m++;
        }
      }
      Q[i * 4] = x; Q[i * 4 + 1] = y; Q[i * 4 + 2] = z; Q[i * 4 + 3] = widest;
    }
    this.sliceCount = m;
    for (const [attr, n] of [[this.sliceA, m * 4], [this.sliceB, m * 4], [this.sliceC, m * 2], [this.puffAttr, count * 4]]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, n);
      attr.needsUpdate = true;
    }
    this.splatGeom.instanceCount = m;
    this.spanGeom.instanceCount = count;
    this.stale = true;
  }

  setSize(w, h) {
    this.rt.setSize(Math.max(2, w), Math.max(2, h));
    this.spanRT.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1));
  }

  render(renderer, camera, depthTexture, sunDir, sunIrradiance, ambient) {
    const u = this.uniforms;
    const prev = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(_c1);
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    if (this.active) {
      if (this.stale) {
        renderer.setRenderTarget(this.gridRT);
        renderer.clear();
        renderer.render(this.splatScene, this.flatCam);
        this.stale = false;
      }
      const eye = u.uEye.value.setFromMatrixPosition(camera.matrixWorld).sub(this.origin);
      u.uCamWorld.value.copy(camera.matrixWorld);
      u.uProjInv.value.copy(camera.projectionMatrixInverse);

      const s = this.spanUniforms;
      s.uView.value.copy(camera.matrixWorld).setPosition(eye).invert();
      s.uProj.value.copy(camera.projectionMatrix);
      s.uProjInv.value.copy(camera.projectionMatrixInverse);
      renderer.setRenderTarget(this.spanRT);
      renderer.getContext().clearBufferfv(renderer.getContext().COLOR, 0, [-60000, 0, 0, 0]);
      renderer.render(this.spanScene, this.flatCam);

      u.tDepth.value = depthTexture;
      u.uSunDir.value.copy(sunDir);
      u.uSun.value.copy(sunIrradiance);
      u.uAmb.value.copy(ambient);
      renderer.setRenderTarget(this.rt);
      this.quad.render(renderer);
    }
    renderer.setClearColor(_c1, alpha);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(prev);
  }
}

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _c1 = new THREE.Color();
