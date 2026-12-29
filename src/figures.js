/**
 * The people on board: scanned-looking faces and hands, 1912 clothes, and the skin, hair and cloth they are
 * drawn with. The figures themselves are in models/people.bin (see README for where they come from).
 *
 * A crowd is drawn as one instanced mesh per model and level of detail. Every person's bones are worked out
 * on the processor (skeleton.js) and handed to the graphics card in one small texture, a row per person.
 */
import * as THREE from 'three';
import { BONE_COUNT, STANCES, makeRig, makePose, solve } from './skeleton.js';

export { STANCES };

const url = (name) => new URL(`../models/${name}`, import.meta.url).href;
const [meta, bin] = await Promise.all([
  fetch(url('people.json')).then((r) => r.json()),
  fetch(url('people.bin')).then((r) => r.arrayBuffer()),
]);
const sheets = (() => {
  const load = (name, srgb) => {
    const t = new THREE.TextureLoader().load(url(name));
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { colour: { value: load('people.jpg', true) }, detail: { value: load('people-detail.jpg', false) } };
})();

// --- The cast --------------------------------------------------------------------------------------------

const VERTEX = 32; // bytes
export const MODELS = meta.map((m) => {
  const n = m.n;
  const u16 = new Uint16Array(bin, m.at, (n * VERTEX) / 2);
  const u8 = new Uint8Array(bin, m.at, n * VERTEX);
  const i8 = new Int8Array(bin, m.at, n * VERTEX);
  const position = new Float32Array(n * 3);
  const shade = new Uint16Array(n);
  const uv = new Uint16Array(n * 2);
  const take = (from, size) => {
    const out = new (from === i8 ? Int8Array : Uint8Array)(n * 4);
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) out[i * 4 + k] = from[i * VERTEX + size + k];
    return out;
  };
  for (let i = 0; i < n; i++) {
    const o = i * 16;
    for (let k = 0; k < 3; k++) position[i * 3 + k] = m.lo[k] + (u16[o + k] / 65535) * (m.hi[k] - m.lo[k]);
    shade[i] = u16[o + 3];
    uv[i * 2] = u16[o + 6];
    uv[i * 2 + 1] = u16[o + 7];
  }
  const attributes = {
    position: new THREE.BufferAttribute(position, 3),
    normal: new THREE.BufferAttribute(take(i8, 8), 4, true),
    uv: new THREE.BufferAttribute(uv, 2, true),
    aBone: new THREE.BufferAttribute(take(u8, 16), 4),
    aWeight: new THREE.BufferAttribute(take(u8, 20), 4, true),
    aInfo: new THREE.BufferAttribute(take(u8, 24), 4),
    aMorph: new THREE.BufferAttribute(take(i8, 28), 4, true),
    aShade: new THREE.BufferAttribute(shade, 1, true),
  };
  let at = m.at + n * VERTEX;
  const lods = m.lods.map((count) => {
    const index = new Uint16Array(bin, at, count);
    at += count * 2;
    return new THREE.BufferAttribute(index, 1);
  });
  return { ...m, rig: makeRig(m), attributes, lods, child: m.kind === 'boy' || m.kind === 'girl', woman: m.sex === 'female' };
});
export const modelsOf = (kind) => MODELS.filter((m) => m.kind === kind);

/** Cloth of the time: worsted, serge and tweed for coats; quieter colours than we remember. */
export const COATS = [0x26272c, 0x2f3440, 0x3f362f, 0x4a4139, 0x1f2024, 0x575046, 0x333c4c, 0x5d4a39, 0x5f5b50, 0x3d4140];
export const TROUSERS = [0x2b2b2f, 0x3a3835, 0x45403a, 0x24262c, 0x4c4a47];
export const DRESSES = [0x5c4a58, 0x8d8371, 0x36445a, 0x74594b, 0xa39782, 0x5a323b, 0x4d5846, 0x33303d, 0x6e3d39, 0x3a5254, 0x5f6772];
export const HATS = [0x26221f, 0x343a46, 0x6a5f4e, 0x4c3c2f, 0x1e1d20, 0x59543f, 0x4a2f36, 0x857a66];
export const SHAWLS = [0x6b5a4a, 0x7c3d34, 0x49505a, 0x8a7f6c, 0x3e3a35, 0x5a5f4b, 0x6a4a5a];
export const LINENS = [0xd9d3c4, 0xb9b2a2, 0xc7c3ba, 0x9aa3ab, 0xcfc3ac];
export const HAIRS = [0x17110d, 0x2a1c12, 0x43301e, 0x0f0c0b, 0x6b5030, 0x36261a, 0x4c2716, 0x8a6b43];
export const GREYS = [0x8d8780, 0xb3aea6, 0x6e6a66];
export const SKINS = [[1, 1, 1], [0.95, 0.92, 0.9], [1.02, 1.0, 0.99], [0.9, 0.85, 0.81], [0.98, 0.94, 0.93], [0.84, 0.77, 0.71]];

// Colour slots a vertex can ask for: 0 as photographed, then these
const COAT = 1, LEGS = 2, TRIM = 3, HAIR = 4, LINEN = 5;

/** Colours for one person, picked to suit the model. */
export function dress(model, rnd) {
  const pick = (l) => l[Math.floor(rnd() * l.length)];
  const c = { [COAT]: pick(COATS), [LEGS]: pick(TROUSERS), [TRIM]: pick(HATS), [HAIR]: pick(HAIRS), [LINEN]: pick(LINENS), skin: pick(SKINS) };
  const old = ['gent2', 'officer2', 'shawl2'].includes(model.id);
  if (old) c[HAIR] = pick(GREYS);
  if (model.woman) {
    c[COAT] = pick(DRESSES);
    c[LEGS] = model.kind === 'lady' || rnd() < 0.4 ? c[COAT] : pick(DRESSES);
    c[LINEN] = pick(rnd() < 0.7 ? LINENS : DRESSES);
    if (model.kind === 'shawl' || model.id === 'maid1') c[TRIM] = pick(SHAWLS);
  } else if (rnd() < 0.55) c[LEGS] = c[COAT];
  if (model.id === 'gent1' || model.id === 'gent2') c[TRIM] = pick([0x1d1b1a, 0x221e1b, 0x3a2a20, 0x2c2c2e, 0x3d3a34]);
  if (model.kind === 'swell') { c[COAT] = 0x17171a; c[LEGS] = 0x46464a; }
  if (model.kind === 'officer') { c[COAT] = c[LEGS] = 0x161b2b; c[TRIM] = 0x161b2b; }
  if (model.kind === 'seaman') { c[COAT] = 0x1c2338; c[LEGS] = 0x1b2030; c[TRIM] = 0x1a2034; c[LINEN] = 0x26304a; }
  return c;
}

// --- Drawing them -------------------------------------------------------------------------------------------

const TEXELS = BONE_COUNT * 3 + 8;
const DYES = BONE_COUNT * 3 - 1; // slot 1 comes first
const SKIN_AT = BONE_COUNT * 3 + 5;
const SELF_AT = BONE_COUNT * 3 + 6;

const VERTEX_PARS = /* glsl */ `
  attribute vec4 aInfo; // what it is made of, colour slot, gloss, how loosely it hangs
  attribute float aShade;
  varying vec3 vFigP;
  varying vec3 vFigDye;
  varying vec4 vFigInfo;
  varying float vFigShade;
  varying vec2 vFigUv;
  #ifdef FIG_BAKED
    attribute vec3 aDye;
    attribute vec3 aRest;
    void poseFigure(inout vec3 p, inout vec3 n) { vFigDye = aDye; vFigP = aRest; }
  #else
    attribute vec4 aBone;
    attribute vec4 aWeight;
    attribute vec4 aMorph;
    attribute float iId;
    uniform highp sampler2D uPeople;
    uniform float uFigTime;
    vec4 figT(int i) { return texelFetch(uPeople, ivec2(i, int(iId + 0.5)), 0); }
    void poseFigure(inout vec3 p, inout vec3 n) {
      vec4 self = figT(${SELF_AT}); // lifebelt, fullness of face and figure, seed
      vFigP = p + self.z * 3.0;
      int slot = int(aInfo.y + 0.5);
      vFigDye = aInfo.x < 0.5 ? figT(${SKIN_AT}).rgb : slot == 0 ? vec3(1.0) : figT(${DYES} + slot).rgb;
      if (aInfo.x > 4.5 && aInfo.x < 5.5 && self.x < 0.5) { p = vec3(0.0, 1.1, 0.0); return; }
      p += aMorph.xyz * self.y;
      vec4 r0 = vec4(0.0), r1 = vec4(0.0), r2 = vec4(0.0);
      for (int k = 0; k < 4; k++) {
        float w = aWeight[k];
        if (w < 0.004) continue;
        int b = int(aBone[k] + 0.5) * 3;
        r0 += w * figT(b); r1 += w * figT(b + 1); r2 += w * figT(b + 2);
      }
      float loose = aInfo.w / 255.0;
      vec4 q = vec4(p, 1.0);
      p = vec3(dot(r0, q), dot(r1, q), dot(r2, q));
      n = normalize(vec3(dot(r0.xyz, n), dot(r1.xyz, n), dot(r2.xyz, n)));
      if (loose > 0.0) {
        // Hems stir in the wind, a little out of step with each other
        float s = self.z * 40.0, a = atan(p.x, p.z);
        float g = 0.55 + 0.45 * sin(uFigTime * 0.8 + s);
        float e = loose * loose * 0.02 * g;
        p.xz += normalize(p.xz + 1e-4) * e * sin(uFigTime * 3.1 + a * 3.0 + s + p.y * 5.0);
        p.x += e * 0.8 * sin(uFigTime * 1.9 + s * 1.7);
      }
    }
  #endif
`;

const FRAGMENT_PARS = /* glsl */ `
  uniform sampler2D uFigColour, uFigDetail;
  varying vec3 vFigP;
  varying vec3 vFigDye;
  varying vec4 vFigInfo;
  varying float vFigShade;
  varying vec2 vFigUv;
  vec3 figWrap = vec3(0.0);
  float figHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float figNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(figHash(i), figHash(i + vec3(1,0,0)), f.x), mix(figHash(i + vec3(0,1,0)), figHash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(figHash(i + vec3(0,0,1)), figHash(i + vec3(1,0,1)), f.x), mix(figHash(i + vec3(0,1,1)), figHash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  // Creases and drape that the photographs do not have, as a height in metres
  float figCloth(vec3 p, float loose) {
    float hang = figNoise(vec3(p.x * 13.0, p.y * 3.2, p.z * 13.0)) - 0.5;
    float crease = figNoise(vec3(p.x * 21.0 + p.y * 9.0, p.y * 26.0, p.z * 21.0)) - 0.5;
    return mix(crease * 0.0035, hang * 0.021 + crease * 0.0018, clamp(loose * 4.0, 0.0, 1.0));
  }
  float figFur(vec3 p) { return figNoise(vec3(p.x * 340.0 + p.y * 60.0, p.y * 120.0, p.z * 340.0)) * 0.6 + figNoise(p * vec3(90.0, 40.0, 90.0)) * 0.6; }
  vec3 figBump(vec3 n, vec3 pos, float h, float hx, float hy, float face) {
    vec3 sx = dFdx(pos), sy = dFdy(pos);
    vec3 r1 = cross(sy, n), r2 = cross(n, sx);
    float det = dot(sx, r1) * face;
    return normalize(abs(det) * n - sign(det) * ((hx - h) * r1 + (hy - h) * r2));
  }
`;

const MAP = /* glsl */ `
  int fig = int(vFigInfo.x + 0.5);
  vec3 figTex = texture2D(uFigColour, vFigUv).rgb;
  vec3 figDet = texture2D(uFigDetail, vFigUv).rgb;
  float figGloss = vFigInfo.z / 255.0, figLoose = vFigInfo.w / 255.0;
  float figRough = 0.86, figMetal = 0.0;
  vec3 figDx = dFdx(vFigP), figDy = dFdy(vFigP);
  float figPix = length(figDx) + length(figDy);
  vec3 figC = figTex;
  float figAlpha = 1.0;
  if (fig == 0) {
    // Skin: the photograph, warmed by the blood under it
    figC = figTex * vFigDye;
    figRough = mix(0.56, 0.36, figDet.b);
    figWrap = vec3(0.34, 0.11, 0.05);
  } else if (fig == 2) {
    float a = figDet.b;
    if (figGloss > 0.3) {
      // Brows, lashes and moustaches: single hairs with skin showing between them
      figAlpha = clamp(a * (0.35 + 0.75 * figGloss), 0.0, 1.0);
      if (figAlpha < 0.1) discard;
    } else {
      figAlpha = clamp((a - 0.42) / max(fwidth(a), 0.02) + 0.5, 0.0, 1.0);
      if (figAlpha < 0.02) discard;
    }
    figC = vFigInfo.y < 0.5 ? vec3(0.02, 0.016, 0.013) : figTex * 2.0 * vFigDye;
    if (figGloss > 0.3) figC = figC * 0.85 + vec3(0.012, 0.007, 0.004);
    figRough = 0.55;
    figWrap = vec3(0.12);
  } else if (fig == 3) {
    figC = figTex * vec3(0.86, 0.85, 0.85);
    figRough = 0.07;
  } else if (fig == 4) {
    float gold = step(figTex.b * 1.7, figTex.r) * step(0.3, figTex.r);
    figMetal = gold * 0.6;
    figC = mix(figTex, vec3(1.0, 0.72, 0.32), gold * 0.6);
    figRough = mix(0.34, 0.3, gold);
  } else if (fig == 5) {
    figC = figTex * (0.86 + 0.2 * figNoise(vFigP * 30.0));
    figRough = 0.92;
  } else if (fig == 6) {
    float f = figFur(vFigP);
    figC = figTex * mix(1.0, 0.35 + 1.1 * f, 1.0 - smoothstep(0.004, 0.02, figPix));
    figRough = 0.95;
    figWrap = vec3(0.3);
  } else {
    figC = mix(figTex, figTex * 2.0 * vFigDye, figDet.b);
    figRough = fig == 7 ? mix(0.88, 0.3, figGloss) : 0.9;
    figWrap = vec3(0.08);
    // The weave, the nap and the wear of real cloth, near enough to see it
    float weave = 1.0 - smoothstep(0.0009, 0.004, figPix);
    if (weave > 0.0) figC *= 1.0 + (figNoise(vFigP * vec3(900.0, 520.0, 900.0)) - 0.5) * 0.30 * weave;
    figC *= 0.93 + 0.14 * figNoise(vFigP * 6.0);
  }
  diffuseColor.rgb = figC;
  diffuseColor.a = figAlpha;
`;

const NORMAL = /* glsl */ `
  {
    vec3 pos = -vViewPosition;
    if (fig != 3 && fig != 5) {
      vec2 dn = figDet.xy * 2.0 - 1.0;
      dn *= fig == 2 ? 0.9 : 1.0;
      if (dot(dn, dn) > 0.0006) {
        vec3 q0 = dFdx(pos), q1 = dFdy(pos);
        vec2 st0 = dFdx(vFigUv), st1 = dFdy(vFigUv);
        vec3 q1p = cross(q1, normal), q0p = cross(normal, q0);
        vec3 tg = q1p * st0.x + q0p * st1.x, bt = q1p * st0.y + q0p * st1.y;
        float det = max(dot(tg, tg), dot(bt, bt));
        float sc = det == 0.0 ? 0.0 : inversesqrt(det);
        normal = normalize(normal * sqrt(max(0.0, 1.0 - dot(dn, dn))) + (tg * dn.x + bt * dn.y) * sc * faceDirection);
      }
    }
    if ((fig == 1 || fig == 7) && figPix < 0.02) {
      float near = 1.0 - smoothstep(0.006, 0.02, figPix);
      float amt = near * (fig == 7 ? 0.25 : 1.0);
      float h = figCloth(vFigP, figLoose);
      normal = figBump(normal, pos, 0.0, (figCloth(vFigP + figDx, figLoose) - h) * amt, (figCloth(vFigP + figDy, figLoose) - h) * amt, faceDirection);
    } else if (fig == 6 && figPix < 0.012) {
      float h = figFur(vFigP);
      float amt = 0.007 * (1.0 - smoothstep(0.004, 0.012, figPix));
      normal = figBump(normal, pos, 0.0, (figFur(vFigP + figDx) - h) * amt, (figFur(vFigP + figDy) - h) * amt, faceDirection);
    }
  }
`;

/** Light creeps round the edge of skin, hair and fur instead of stopping dead. */
const LIGHTS = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
  'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
  `vec3 figDiffuse = clamp((dot(geometryNormal, directLight.direction) + figWrap) / (1.0 + figWrap), 0.0, 1.0);
   reflectedLight.directDiffuse += (figDiffuse * figDiffuse * figWrap * 2.0 + figDiffuse * (1.0 - figWrap * 2.0) * step(figWrap, vec3(0.4))) * 0.0 * directLight.color;
   reflectedLight.directDiffuse += figDiffuse * directLight.color * BRDF_Lambert( material.diffuseColor );`
).replace(/reflectedLight\.directDiffuse \+= \(figDiffuse \* figDiffuse.*\n/, '');

const POSE = {
  common: (s) => s.replace('#include <common>', `#include <common>\n${VERTEX_PARS}`),
  begin: 'vec3 transformed = figP;\n vFigInfo = aInfo;\n vFigShade = aShade;\n vFigUv = uv;',
};

export function createFigureMaterial({ people = null, baked = false } = {}) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.86, metalness: 0, side: THREE.DoubleSide, alphaToCoverage: true });
  const time = { value: 0 };
  mat.userData.time = time;
  if (baked) mat.defines = { ...mat.defines, FIG_BAKED: 1 };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uFigTime: time, uPeople: people, uFigColour: sheets.colour, uFigDetail: sheets.detail });
    if (!people) delete shader.uniforms.uPeople;
    shader.vertexShader = POSE.common(shader.vertexShader)
      .replace('#include <beginnormal_vertex>', 'vec3 figP = position; vec3 objectNormal = normal.xyz; poseFigure(figP, objectNormal);')
      .replace('#include <begin_vertex>', POSE.begin);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAGMENT_PARS}`)
      .replace('#include <lights_physical_pars_fragment>', LIGHTS)
      .replace('#include <map_fragment>', MAP)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = figRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = figMetal;')
      .replace('#include <normal_fragment_maps>', NORMAL)
      .replace(
        '#include <aomap_fragment>',
        `float figAO = clamp(vFigShade * 1.12, 0.0, 1.0);
         vec3 figTint = fig == 0 ? pow(vec3(figAO), vec3(0.7, 1.0, 1.1)) : vec3(figAO);
         reflectedLight.indirectDiffuse *= figTint;
         reflectedLight.indirectSpecular *= figAO * figAO;
         reflectedLight.directDiffuse *= mix(vec3(1.0), figTint, fig == 3 ? 0.8 : 0.45);
         reflectedLight.directSpecular *= mix(1.0, figAO, 0.7);
         if (fig == 2) { reflectedLight.directSpecular *= 0.6; reflectedLight.indirectSpecular *= 0.45; }
         if (fig == 1 || fig == 6) {
           // Fibres standing off the cloth catch the light along the edge
           float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
           reflectedLight.indirectDiffuse *= 1.0 + rim * (fig == 6 ? 1.6 : 0.7);
         }`
      );
  };
  mat.customProgramCacheKey = () => `people-1912-${baked}`;
  return mat;
}

function createDepthMaterial(people, time) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uFigTime: time, uPeople: people });
    shader.vertexShader = POSE.common(shader.vertexShader).replace('#include <begin_vertex>', 'vec3 figP = position; vec3 figN = vec3(0.0, 1.0, 0.0); poseFigure(figP, figN);\n' + POSE.begin);
  };
  mat.customProgramCacheKey = () => 'people-1912-depth';
  return mat;
}

const srgb = new THREE.Color();
const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
const vC = new THREE.Vector3();
const frustum = new THREE.Frustum();
const mV = new THREE.Matrix4();
const ball = new THREE.Sphere();

/** Distance, in metres for an ordinary lens, at which each level of detail gives way to the next. */
const NEAR = [7.5, 27];

/** `list` holds { model, colours, seed, full } for everyone; `pose` and `matrix` are then set as they move. */
export class Crowd {
  constructor(list) {
    this.group = new THREE.Group();
    this.list = list;
    const n = (this.count = list.length);
    this.data = new Float32Array(TEXELS * n * 4);
    this.texture = new THREE.DataTexture(this.data, TEXELS, n, THREE.RGBAFormat, THREE.FloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
    this.texture.needsUpdate = true;
    const people = { value: this.texture };
    this.material = createFigureMaterial({ people });
    const depth = createDepthMaterial(people, this.material.userData.time);
    this.tick = 0;
    this.camera = null;
    this.meshes = new Map();
    const by = new Map();
    list.forEach((p, i) => {
      p.row = i;
      p.pose = p.pose || makePose();
      p.matrix = p.matrix || new THREE.Matrix4();
      p.shown = true;
      p.stale = true;
      p.solved = -1;
      const at = i * TEXELS * 4;
      for (const slot of [COAT, LEGS, TRIM, HAIR, LINEN]) srgb.setHex(p.colours[slot]).toArray(this.data, at + (DYES + slot) * 4);
      this.data.set(p.colours.skin, at + SKIN_AT * 4);
      this.data.set([0, (p.full || 0) * p.model.mo, p.seed, 0], at + SELF_AT * 4);
      if (!by.has(p.model)) by.set(p.model, 0);
      by.set(p.model, by.get(p.model) + 1);
    });
    for (const [model, many] of by) {
      this.meshes.set(
        model,
        model.lods.map((index) => {
          const g = new THREE.BufferGeometry();
          for (const name in model.attributes) g.setAttribute(name, model.attributes[name]);
          g.setIndex(index);
          const id = new THREE.InstancedBufferAttribute(new Float32Array(many), 1);
          id.setUsage(THREE.DynamicDrawUsage);
          g.setAttribute('iId', id);
          const mesh = new THREE.InstancedMesh(g, this.material, many);
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.customDepthMaterial = depth;
          mesh.castShadow = mesh.receiveShadow = true;
          mesh.frustumCulled = false;
          mesh.count = 0;
          this.group.add(mesh);
          return { mesh, id, n: 0 };
        })
      );
    }
  }

  belt(p, on) {
    this.data[(p.row * TEXELS + SELF_AT) * 4] = on ? 1 : 0;
  }

  /** Work out everybody's bones and share them out between the levels of detail. */
  update(time) {
    this.tick++;
    const cam = this.camera;
    let zoom = 1;
    if (cam) {
      cam.updateMatrixWorld();
      zoom = Math.tan(((cam.fov || 42) * Math.PI) / 360) / 0.384;
      vC.setFromMatrixPosition(cam.matrixWorld);
      frustum.setFromProjectionMatrix(mV.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    }
    for (const levels of this.meshes.values()) for (const l of levels) l.n = 0;
    this.group.updateWorldMatrix(true, false);
    const world = this.group.matrixWorld;
    for (const p of this.list) {
      if (!p.shown) continue;
      ball.center.setFromMatrixPosition(p.matrix).applyMatrix4(world);
      ball.center.y += 0.9;
      const d = cam ? ball.center.distanceTo(vC) : 20;
      // Those out of sight still throw shadows into it, but only from close by
      ball.radius = d < 60 ? 9 : 2;
      if (cam && d > 12 && !frustum.intersectsSphere(ball)) continue;
      const e = d * zoom;
      const level = e < NEAR[0] ? 0 : e < NEAR[1] ? 1 : 2;
      // Far off, a third of the crowd moves each frame
      if (level < 2 || p.stale || (this.tick + p.row) % 3 === 0 || Math.abs(time - p.solved) > 0.2) {
        p.pose.time = time;
        solve(p.model.rig, p.pose, this.data, p.row * TEXELS * 4, 2 - level);
        p.solved = time;
        p.stale = false;
      }
      const l = this.meshes.get(p.model)[level];
      l.id.array[l.n] = p.row;
      l.mesh.setMatrixAt(l.n++, p.matrix);
    }
    for (const levels of this.meshes.values()) {
      for (const l of levels) {
        l.mesh.count = l.n;
        l.mesh.visible = l.n > 0;
        if (l.n) {
          l.id.needsUpdate = true;
          l.mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
    this.texture.needsUpdate = true;
    this.material.userData.time.value = time;
  }
}

/** The small movements of somebody alive: weight from foot to foot, a glance, a blink, a word. */
export function enliven(p, pose, time, { talking = false, calm = 1 } = {}) {
  const s = p.seed;
  const h = (k) => { const v = Math.sin(k * 127.1 + s * 311.7) * 43758.5453; return v - Math.floor(v); };
  const T = 2.6 + s * 3.4;
  const u = (time + s * 50) % T;
  pose.seed = s;
  pose.blink = u < 0.17 ? Math.sin((Math.PI * u) / 0.17) : 0;
  const every = 1.1 + s * 1.3;
  const n = Math.floor(time / every + s * 9);
  const k = Math.min(1, ((time / every + s * 9) % 1) * every * 14);
  pose.lookX = THREE.MathUtils.lerp((h(n - 1) - 0.5) * 0.55, (h(n) - 0.5) * 0.55, k);
  pose.lookY = THREE.MathUtils.lerp((h(n + 49) - 0.55) * 0.22, (h(n + 50) - 0.55) * 0.22, k);
  const idle = 1 - pose.walk;
  const slow = Math.sin(time * 0.27 + s * 31) + 0.6 * Math.sin(time * 0.71 + s * 17);
  pose.turn = slow * (0.1 + 0.26 * idle) * calm;
  pose.nod = 0.04 * Math.sin(time * 0.47 + s * 23) * calm;
  pose.tilt = 0.05 * Math.sin(time * 0.31 + s * 13) * calm;
  pose.shift = Math.tanh(3 * Math.sin(time * 0.13 + s * 30)) * calm;
  const speaking = talking && Math.sin(time * 0.42 + s * 6.28) > 0.1;
  const word = speaking ? Math.max(0, Math.sin(time * 8.7 + s * 40) * Math.sin(time * 3.1 + s * 11) + 0.25) : 0;
  pose.jaw += (0.012 + 0.11 * word - pose.jaw) * 0.4;
  if (speaking) pose.nod += 0.05 * Math.sin(time * 4.3 + s * 9);
  pose.gesture = talking ? (speaking ? 1 : 0.15) : 0;
}

// --- People who sit still ---------------------------------------------------------------------------------------

const V = new THREE.Vector3();
const bones = new Float32Array(BONE_COUNT * 12);

/** One person posed once and for all, for the boatloads. Heights are measured from the soles as if standing. */
export function bakeFigure(model, { pose, colours, belt = true, full = 0, level = 2 }) {
  const a = model.attributes;
  const from = model.lods[level].array;
  solve(model.rig, pose, bones, 0, level < 2 ? 1 : 0);
  const map = new Map();
  const index = [];
  for (let t = 0; t < from.length; t += 3) {
    if (!belt && a.aInfo.array[from[t] * 4] === 5) continue;
    for (let k = 0; k < 3; k++) {
      const i = from[t + k];
      if (!map.has(i)) map.set(i, map.size);
      index.push(map.get(i));
    }
  }
  const n = map.size;
  const out = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), uv: new Float32Array(n * 2), aInfo: new Float32Array(n * 4), aShade: new Float32Array(n), aDye: new Float32Array(n * 3), aRest: new Float32Array(n * 3) };
  const dye = {};
  for (const s of [COAT, LEGS, TRIM, HAIR, LINEN]) dye[s] = new THREE.Color(colours[s]).toArray();
  for (const [i, o] of map) {
    const p = a.position.array, m = a.aMorph.array, nr = a.normal.array;
    const x = p[i * 3] + (m[i * 4] / 127) * full * model.mo, y = p[i * 3 + 1] + (m[i * 4 + 1] / 127) * full * model.mo, z = p[i * 3 + 2] + (m[i * 4 + 2] / 127) * full * model.mo;
    const nx = nr[i * 4], ny = nr[i * 4 + 1], nz = nr[i * 4 + 2];
    for (let r = 0; r < 3; r++) {
      let q = 0, u = 0;
      for (let k = 0; k < 4; k++) {
        const w = a.aWeight.array[i * 4 + k] / 255;
        if (!w) continue;
        const b = a.aBone.array[i * 4 + k] * 12 + r * 4;
        q += w * (bones[b] * x + bones[b + 1] * y + bones[b + 2] * z + bones[b + 3]);
        u += w * (bones[b] * nx + bones[b + 1] * ny + bones[b + 2] * nz);
      }
      out.position[o * 3 + r] = q;
      out.normal[o * 3 + r] = u;
    }
    V.fromArray(out.normal, o * 3).normalize().toArray(out.normal, o * 3);
    out.uv[o * 2] = a.uv.array[i * 2] / 65535;
    out.uv[o * 2 + 1] = a.uv.array[i * 2 + 1] / 65535;
    out.aInfo.set(a.aInfo.array.subarray(i * 4, i * 4 + 4), o * 4);
    out.aShade[o] = a.aShade.array[i] / 65535;
    out.aRest.set([x, y, z], o * 3);
    const slot = a.aInfo.array[i * 4 + 1];
    out.aDye.set(a.aInfo.array[i * 4] === 0 ? colours.skin : slot ? dye[slot] : [1, 1, 1], o * 3);
  }
  const g = new THREE.BufferGeometry();
  const size = { position: 3, normal: 3, uv: 2, aInfo: 4, aShade: 1, aDye: 3, aRest: 3 };
  for (const name in out) g.setAttribute(name, new THREE.BufferAttribute(out[name], size[name]));
  g.setIndex(index);
  return g;
}

export { makePose, hidden };
