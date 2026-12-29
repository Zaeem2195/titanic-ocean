import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/**
 * Renders the scene with depth, then adds the two things that ground a miniature-looking model in
 * the real world: ambient occlusion in the nooks of the decks, and sun shafts cut by the ship.
 */
export class ScenePass extends Pass {
  constructor(scene, camera, width, height) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.needsSwap = true;

    this.sceneRT = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples: 4,
      depthTexture: new THREE.DepthTexture(width, height, THREE.UnsignedIntType),
    });
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.aoRT = new THREE.WebGLRenderTarget(width >> 1, height >> 1, half);
    this.blurRT = new THREE.WebGLRenderTarget(width >> 1, height >> 1, half);

    this.sunScreen = new THREE.Vector2(-9, -9);
    this.shaftColor = new THREE.Color(0, 0, 0);
    this.plume = null;
    this.light = { dir: new THREE.Vector3(0, 1, 0), sun: new THREE.Color(), ambient: new THREE.Color() };

    const shared = {
      tDepth: { value: this.sceneRT.depthTexture },
      uProj: { value: camera.projectionMatrix },
      uProjInv: { value: camera.projectionMatrixInverse },
      uSun: { value: this.sunScreen },
      uShaft: { value: 0 },
      uAspect: { value: width / height },
      uTexel: { value: new THREE.Vector2(1 / width, 1 / height) },
    };
    this.shared = shared;

    this.aoQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: shared,
        vertexShader: VERT,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          uniform sampler2D tDepth;
          uniform mat4 uProj;
          uniform mat4 uProjInv;
          uniform vec2 uSun;
          uniform float uShaft;
          uniform float uAspect;
          uniform vec2 uTexel;

          vec3 viewPos(vec2 uv) {
            float d = texture2D(tDepth, uv).r;
            vec4 p = uProjInv * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0);
            return p.xyz / p.w;
          }
          float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

          void main() {
            float depth = texture2D(tDepth, vUv).r;
            float n = ign(gl_FragCoord.xy);
            float ao = 1.0;
            float z = 65000.0;

            if (depth < 0.9999999) {
              vec3 P = viewPos(vUv);
              z = -P.z;
              if (z < 900.0) {
                // Pick the flatter neighbour on each axis so normals stay clean at silhouettes
                vec2 e = uTexel * 1.5;
                vec3 r = viewPos(vUv + vec2(e.x, 0.0)) - P, l = P - viewPos(vUv - vec2(e.x, 0.0));
                vec3 t = viewPos(vUv + vec2(0.0, e.y)) - P, b = P - viewPos(vUv - vec2(0.0, e.y));
                vec3 N = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(t.z) < abs(b.z) ? t : b));
                float R = 4.5;
                float px = R * uProj[1][1] * 0.5 / z;
                px = clamp(px, uTexel.y * 5.0, 0.16);
                R = px * z * 2.0 / uProj[1][1];
                float occ = 0.0;
                const int S = 14;
                for (int i = 0; i < S; i++) {
                  float a = (float(i) + n) / float(S);
                  float th = a * 6.2831853 * 5.0 + n * 6.2831853;
                  vec2 o = vec2(cos(th) / uAspect, sin(th)) * px * a;
                  vec3 v = viewPos(vUv + o) - P;
                  float vv = dot(v, v);
                  float vn = dot(v, N) - 0.0016 * z;
                  occ += max(0.0, vn) / (vv + 0.05) * smoothstep(R * R, R * R * 0.15, vv) * (0.35 + a);
                }
                ao = clamp(1.0 - occ * 2.1 / float(S), 0.0, 1.0);
                ao = mix(ao, 1.0, smoothstep(450.0, 900.0, z));
              }
            }

            float shaft = 0.0;
            if (uShaft > 0.001) {
              vec2 d = uSun - vUv;
              float len = length(d * vec2(uAspect, 1.0));
              vec2 st = d * min(1.0, 0.75 / max(len, 1e-3)) / 26.0;
              vec2 q = vUv + st * n;
              for (int i = 0; i < 26; i++) {
                vec2 c = step(vec2(0.0), q) * step(q, vec2(1.0));
                shaft += c.x * c.y * step(0.9999999, texture2D(tDepth, q).r);
                q += st;
              }
              shaft = shaft / 26.0 * exp(-len * 2.6) * uShaft;
            }
            gl_FragColor = vec4(ao, shaft, z, 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
      })
    );

    this.blurQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tAO: { value: null }, uDir: { value: new THREE.Vector2() } },
        vertexShader: VERT,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          uniform sampler2D tAO;
          uniform vec2 uDir;
          void main() {
            vec4 c = texture2D(tAO, vUv);
            vec2 sum = c.rg;
            float wA = 1.0, wS = 1.0;
            for (int i = -3; i <= 3; i++) {
              if (i == 0) continue;
              vec4 s = texture2D(tAO, vUv + uDir * float(i));
              float g = exp(-float(i * i) * 0.14);
              float w = g * exp(-abs(s.b - c.b) / (0.004 * c.b + 0.05));
              sum += vec2(s.r * w, s.g * g);
              wA += w; wS += g;
            }
            gl_FragColor = vec4(sum.r / wA, sum.g / wS, c.b, 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
      })
    );

    this.mixQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: {
          tScene: { value: this.sceneRT.texture },
          tAO: { value: this.aoRT.texture },
          uShaftColor: { value: this.shaftColor },
          tSmoke: { value: null },
          tDepth: shared.tDepth,
          uProjInv: shared.uProjInv,
        },
        vertexShader: VERT,
        fragmentShader: /* glsl */ `
          varying vec2 vUv;
          uniform sampler2D tScene;
          uniform sampler2D tAO;
          uniform vec3 uShaftColor;
          uniform sampler2D tSmoke;
          uniform sampler2D tDepth;
          uniform mat4 uProjInv;
          float viewZ(vec2 uv) {
            vec4 p = uProjInv * vec4(0.0, 0.0, textureLod(tDepth, uv, 0.0).r * 2.0 - 1.0, 1.0);
            return p.z / p.w;
          }
          // Depth-aware upsample so half-resolution smoke never bleeds over masts and rigging
          vec4 smokeAt(vec2 uv) {
            vec2 sz = vec2(textureSize(tSmoke, 0));
            vec2 st = uv * sz - 0.5, i = floor(st), f = st - i;
            float z = viewZ(uv);
            vec4 sum = vec4(0.0);
            float ws = 0.0;
            for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
              vec2 o = vec2(x, y);
              vec2 c = (i + o + 0.5) / sz;
              vec2 d = o - f;
              float w = exp(-dot(d, d) * 0.75) / (1.0 + 60.0 * abs(viewZ(c) - z) / (1.0 - z * 0.05));
              sum += textureLod(tSmoke, c, 0.0) * w;
              ws += w;
            }
            return sum / max(ws, 1e-5);
          }
          void main() {
            vec3 c = min(texture2D(tScene, vUv).rgb, vec3(120.0));
            vec4 a = texture2D(tAO, vUv);
            // Light sources and glitter are not dimmed by occlusion
            float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
            c *= mix(a.r, 1.0, smoothstep(0.9, 3.0, lum));
            vec4 smoke = smokeAt(vUv);
            c = c * (1.0 - smoke.a) + smoke.rgb;
            c += uShaftColor * a.g;
            gl_FragColor = vec4(c, 1.0);
          }
        `,
        depthTest: false,
        depthWrite: false,
      })
    );
  }

  get depthTexture() {
    return this.sceneRT.depthTexture;
  }

  setSize(width, height) {
    this.sceneRT.setSize(width, height);
    this.aoRT.setSize(width >> 1, height >> 1);
    this.blurRT.setSize(width >> 1, height >> 1);
    if (this.plume) this.plume.setSize(width >> 1, height >> 1);
    this.shared.uAspect.value = width / height;
    this.shared.uTexel.value.set(1 / width, 1 / height);
  }

  render(renderer, writeBuffer) {
    renderer.setRenderTarget(this.sceneRT);
    renderer.clear();
    renderer.render(this.scene, this.camera);

    if (this.plume) {
      const l = this.light;
      this.plume.render(renderer, this.camera, this.sceneRT.depthTexture, l.dir, l.sun, l.ambient);
      this.mixQuad.material.uniforms.tSmoke.value = this.plume.rt.texture;
    }

    renderer.setRenderTarget(this.aoRT);
    this.aoQuad.render(renderer);

    const blur = this.blurQuad.material.uniforms;
    blur.tAO.value = this.aoRT.texture;
    blur.uDir.value.set(1 / this.aoRT.width, 0);
    renderer.setRenderTarget(this.blurRT);
    this.blurQuad.render(renderer);
    blur.tAO.value = this.blurRT.texture;
    blur.uDir.value.set(0, 1 / this.aoRT.height);
    renderer.setRenderTarget(this.aoRT);
    this.blurQuad.render(renderer);

    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.mixQuad.render(renderer);
  }
}
