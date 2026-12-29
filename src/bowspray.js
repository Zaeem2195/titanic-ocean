import * as THREE from 'three';
import { getWaveHeight, bowSurge } from './waves.js';
import { halfBeam } from './hullform.js';
import { SEA_HEIGHT_GLSL } from './Ocean.js';

/**
 * Water thrown up where the stem cuts into the sea.
 *
 * The stem peels a thin sheet of water off either bow. Every parcel of it is on a free ballistic
 * path, so the sheet arcs out, thins, tears into strings and falls back as drops, with a little
 * mist left hanging behind. How hard it is thrown is recorded in a small "field" (metres of reach
 * by distance aft and moment of launch) that the sheet replays and the drops are launched from,
 * so both belong to the same splash.
 */
const STEM_X = 134.3;
const BINS = 26; // one per metre aft of the stem
const SLOTS = 128;
const SLOT_DT = 1 / 60;
const MAX_DROPS = 36864;
const G = 9.81;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const hash = (n) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const noise1 = (x) => {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
};
const noise2 = (x, y) => {
  const i = Math.floor(y);
  const f = y - i;
  const u = f * f * (3 - 2 * f);
  return noise1(x + i * 57.31) * (1 - u) + noise1(x + (i + 1) * 57.31) * u;
};

// Launch point outboard of the plating, and how the throw is split between up and out
const launchOffset = (a) => 0.03 + 0.30 * smooth(0.5, 4, a) + 0.12 * a;
// Near the stem it climbs the plating before it lets go; further aft it is flung clear
const outward = (a, vy) => (2.5 + 0.30 * vy) * (0.40 + 0.60 * smooth(0, 5.5, a));
// Shoved bodily ahead right at the stem, merely dragged along by the plating further aft
const forward = (a) => 2.4 + 6.0 * Math.exp(-a / 1.3);

const LIGHT_GLSL = /* glsl */ `
  uniform vec3 uSunDirection;
  uniform vec3 uSunRadiance;
  uniform vec3 uSkyAmbient;
  uniform float uNightFactor;

  // Sunlight reaching a point beside the ship: the hull shades its lee side
  float hullShade(vec2 local, float y, vec3 sun) {
    float reach = -local.y / (abs(sun.z) < 1e-3 ? 1e-3 : sun.z);
    if (reach <= 0.0) return 1.0;
    float hitX = local.x + sun.x * reach;
    float inside = smoothstep(134.6, 133.4, hitX) * smoothstep(-134.0, -131.0, hitX);
    return mix(1.0, smoothstep(12.0, 17.0, y + reach * sun.y), inside);
  }

  vec3 skyOnWhite() {
    return mix(uSkyAmbient, vec3(dot(uSkyAmbient, vec3(0.2126, 0.7152, 0.0722))), 0.45);
  }
`;

const SHEET_VERTEX = /* glsl */ `
  uniform sampler2D uField;
  uniform float uClock;
  uniform float uShipSpeed;
  uniform vec3 uWind;

  varying vec3 vP;
  varying vec2 vLocal;
  varying vec2 vLaunch;   // metres aft, moment of launch
  varying float vSide;
  varying float vAge;     // 0 fresh .. 1 torn apart
  varying float vReach;

  ${SEA_HEIGHT_GLSL}

  vec2 field(float a, float side, float te) {
    float s = te / ${SLOT_DT.toFixed(8)};
    float s0 = floor(s);
    float b = clamp(a, 0.0, ${(BINS - 1.001).toFixed(3)});
    float b0 = floor(b);
    int y0 = int(mod(s0, ${SLOTS}.0)), y1 = int(mod(s0 + 1.0, ${SLOTS}.0));
    int x0 = int(b0) + (side > 0.0 ? ${BINS} : 0);
    vec2 p = mix(texelFetch(uField, ivec2(x0, y0), 0).rg, texelFetch(uField, ivec2(x0 + 1, y0), 0).rg, b - b0);
    vec2 q = mix(texelFetch(uField, ivec2(x0, y1), 0).rg, texelFetch(uField, ivec2(x0 + 1, y1), 0).rg, b - b0);
    return mix(p, q, s - s0);
  }

  void main() {
    float a = position.x;
    float side = position.z;
    // Starts a moment before it leaves the sea, so its foot is always under water
    float path = position.y * 1.53 - 0.08;
    float tau = max(path, 0.0);
    float te = uClock - tau;
    vec2 f = field(a, side, te);
    // Neighbouring threads of water leave at different speeds, which is what tears the sheet up
    vec2 rough = vec2(
      textureLod(uFoamTex, vec2(a / 7.0 + side * 0.23, te * 0.31), 2.0).b,
      textureLod(uFoamTex, vec2(a / 3.1 + side * 0.41 + 0.5, te * 0.62), 2.0).b
    );
    rough = clamp((rough - 0.5) * 2.2 + 0.5, 0.0, 1.0);
    float vy = sqrt(max(0.0, 2.0 * ${G.toFixed(2)} * f.x)) * (0.70 + 0.34 * rough.x + 0.30 * rough.y);

    float lx = ${STEM_X.toFixed(1)} - a;
    float lz = shipHalfBeam(lx) + 0.03 + 0.30 * smoothstep(0.5, 4.0, a) + 0.12 * a;
    vec2 base = fromShip(vec2(lx, lz * side));
    float y0 = seaHeight(base) - 0.22;

    // Same flight as the drops: gravity plus a little drag
    float k = 0.35;
    float e = (1.0 - exp(-k * tau)) / k;
    vec3 fall = uWind + vec3(0.0, -${G.toFixed(2)} / k, 0.0);
    vec3 v0 = vec3(2.4 + 6.0 * exp(-a / 1.3) + (rough.y - 0.5) * 3.0, vy, side * (2.5 + 0.30 * vy) * (0.40 + 0.60 * smoothstep(0.0, 5.5, a)) * (0.76 + 0.50 * rough.x));
    vec3 d = fall * tau + (v0 - fall) * e;
    float under = min(path, 0.0);
    d.xy += vec2(v0.x, v0.y + 1.5) * under;
    vec2 local = vec2(lx - uShipSpeed * path + d.x, lz * side + d.z);

    vec2 xz = fromShip(local);
    vP = vec3(xz.x, y0 + d.y, xz.y);
    vLocal = local;
    vLaunch = vec2(a, uClock - path);
    vSide = side;
    vReach = f.x * f.y;
    vAge = tau / (0.20 + 0.115 * vy);
    gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
  }
`;

const SHEET_FRAGMENT = /* glsl */ `
  uniform sampler2D uFoamTex;
  uniform vec3 uEye;

  varying vec3 vP;
  varying vec2 vLocal;
  varying vec2 vLaunch;
  varying float vSide;
  varying float vAge;
  varying float vReach;

  ${LIGHT_GLSL}

  void main() {
    if (vAge > 1.25 || vReach < 0.05) discard;

    // The pattern belongs to the water itself: it is set at launch and flies with it, drawn out into strings
    float s = vSide * 0.31;
    vec2 q = vec2(vLaunch.x / 3.4 + s, vLaunch.y * 0.40);
    float soft = texture2D(uFoamTex, q).b;
    q += (soft - 0.5) * vec2(0.10, 0.05);
    float strings = texture2D(uFoamTex, q * vec2(2.1, 1.0) + 0.37).b;
    float web = texture2D(uFoamTex, q * vec2(1.7, 2.2) + 0.11).r;
    float fizz = texture2D(uFoamTex, q * vec2(3.1, 5.5)).g;
    float body = (soft - 0.5) * 1.1 + (strings - 0.5) * 1.6 + web * 0.95 + (fizz - 0.4) * 0.7 + 0.38;

    // Leading edge comes away from the stem ragged, not cut with a knife
    float lead = smoothstep(0.0, 0.45, vLaunch.x + (body - 0.25) * 0.6);
    float th = mix(0.02, 1.12, pow(clamp(vAge, 0.0, 1.0), 0.66)) + (1.0 - lead) * 0.6;
    float cover = smoothstep(th, th + 0.13, body);
    // Thinnest where it first comes off the stem: glassy film between white strings
    float film = 1.0 - smoothstep(0.3, 2.6, vLaunch.x + vAge * 2.0);
    float alpha = cover * mix(0.94, 0.42, smoothstep(0.1, 1.0, vAge)) * smoothstep(0.05, 0.4, vReach);
    alpha *= mix(1.0, 0.16 + 0.84 * smoothstep(0.45, 0.88, body), film);
    if (alpha < 0.01) discard;

    vec3 V = normalize(uEye - vP);
    vec3 N = normalize(cross(dFdx(vP), dFdy(vP)));
    if (dot(N, V) < 0.0) N = -N;
    N = normalize(N + vec3(strings - 0.5, web - 0.3, soft - 0.5) * 1.9);

    float shade = hullShade(vLocal, vP.y, uSunDirection);
    float wrap = max(0.0, (dot(N, uSunDirection) + 0.25) / 1.25);
    // Thin water glows when the sun is behind it
    float through = pow(max(dot(-V, uSunDirection), 0.0), 3.0) * 0.55;
    float open = clamp(0.14 + 1.20 * body, 0.22, 1.20);

    vec3 light = skyOnWhite() * 2.2 * open * (0.62 + 0.38 * N.y)
               + uSunRadiance * (0.05 + 0.36 * wrap + through) * shade * mix(0.45, 1.0, open);
    vec3 col = vec3(0.80, 0.83, 0.84) * light * 0.70 + vec3(0.016, 0.022, 0.030) * uNightFactor * open;
    // Unbroken water at the foot is clear and green
    float clear_ = (1.0 - smoothstep(0.02, 0.32, vAge)) * (1.0 - smoothstep(0.35, 0.75, body));
    col = mix(col, vec3(0.030, 0.105, 0.105) * light, clear_ * 0.7);

    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

const DROP_VERTEX = /* glsl */ `
  attribute vec4 aOrigin; // position, moment of launch
  attribute vec4 aFlight; // velocity, lifetime
  attribute vec4 aLook;   // size, drag, kind (0 drop, 1 torn clot, 2 mist), seed

  uniform float uClock;
  uniform float uPixel;   // metres per pixel at one metre
  uniform vec3 uWind;
  uniform vec3 uEye;
  uniform vec3 uEyeVel;
  uniform vec2 uShipPos;
  uniform float uShipYaw;

  varying vec2 vUv;
  varying vec4 vLook;     // kind, seed, age, alpha
  varying vec3 vCol;
  varying vec3 vP;
  varying float vBaseY;

  ${LIGHT_GLSL}

  void main() {
    float age = uClock - aOrigin.w;
    float t = age / aFlight.w;
    vUv = position.xy;
    vLook = vec4(aLook.z, aLook.w, t, 0.0);
    vCol = vec3(0.0);
    vP = vec3(0.0);
    vBaseY = aOrigin.y;
    if (age < 0.0 || t >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }

    float kind = aLook.z, k = aLook.y;
    float pull = kind > 1.5 ? 0.45 * k : ${G.toFixed(2)};
    vec3 fall = uWind + vec3(0.0, -pull / k, 0.0);
    float e = exp(-k * age);
    vec3 p = aOrigin.xyz + fall * age + (aFlight.xyz - fall) * (1.0 - e) / k;
    vec3 v = fall + (aFlight.xyz - fall) * e;

    vec4 c = viewMatrix * vec4(p, 1.0);
    float depth = max(0.1, -c.z);
    float px = depth * uPixel;
    vec2 along = (mat3(viewMatrix) * (v - uEyeVel)).xy;
    float speed = length(along);
    vec2 ax = speed > 0.05 ? along / speed : vec2(1.0, 0.0);

    float alpha = 1.0;
    if (kind < 0.5) {
      // A drop smears along its path while the shutter is open; never thinner than a pixel, only fainter
      float r = aLook.x * mix(1.0, 0.7, t);
      float halfW = max(r, 0.62 * px);
      float halfL = max(halfW, r + speed * 0.0068);
      alpha = pow(r / halfW, 0.5) * smoothstep(0.06, 0.26, age) * (1.0 - smoothstep(0.82, 1.0, t));
      c.xy += ax * position.x * halfL + vec2(-ax.y, ax.x) * position.y * halfW;
    } else {
      float s = aLook.x * (kind > 1.5 ? 1.0 + 2.8 * pow(t, 0.7) : 1.0 + 0.9 * t);
      float ang = aLook.w * 6.2832 + (aLook.w - 0.5) * age * 0.8;
      vec2 r = kind > 1.5 ? vec2(cos(ang), sin(ang)) : ax;
      float longer = kind > 1.5 ? 1.0 : 1.35;
      c.xy += r * position.x * s * longer + vec2(-r.y, r.x) * position.y * s;
      alpha = kind > 1.5
        ? smoothstep(0.0, 0.22, t) * pow(1.0 - t, 1.4)
        : smoothstep(0.08, 0.34, t);
    }
    alpha *= smoothstep(0.4, 2.5, depth);

    vec2 rel = p.xz - uShipPos;
    float cy = cos(uShipYaw), sy = sin(uShipYaw);
    vec2 local = vec2(rel.x * cy - rel.y * sy, rel.x * sy + rel.y * cy);
    float shade = hullShade(local, p.y, uSunDirection);
    // Looking toward the sun, spray lights up
    float ahead = max(dot(normalize(p - uEye), uSunDirection), 0.0);
    float glow = kind > 1.5 ? 0.10 + 0.42 * pow(ahead, 4.0) : 0.17 + 0.55 * pow(ahead, 5.0);
    float glint = kind < 0.5 ? mix(0.65, 1.7, pow(fract(aLook.w * 37.7), 3.0)) : 1.0;
    vCol = vec3(0.82, 0.85, 0.86) * (skyOnWhite() * 1.12 + uSunRadiance * glow * shade) * glint
         + vec3(0.013, 0.018, 0.025) * uNightFactor;

    vP = p + (inverse(mat3(viewMatrix)) * vec3(c.xy - (viewMatrix * vec4(p, 1.0)).xy, 0.0));
    vLook.w = alpha;
    gl_Position = projectionMatrix * c;
  }
`;

const DROP_FRAGMENT = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform sampler2D uFoamTex;
  uniform vec2 uShipPos;
  uniform float uShipYaw;

  varying vec2 vUv;
  varying vec4 vLook;
  varying vec3 vCol;
  varying vec3 vP;
  varying float vBaseY;

  void main() {
    float kind = vLook.x, seed = vLook.y, t = vLook.z;
    float a;
    vec3 col = vCol;
    if (kind < 0.5) {
      a = (1.0 - smoothstep(0.45, 1.0, abs(vUv.y))) * (1.0 - smoothstep(0.35, 1.0, abs(vUv.x))) * 0.9;
    } else if (kind < 1.5) {
      // Torn water: the thin parts go first, leaving beads
      vec2 cell = vec2(step(0.5, fract(seed * 7.13)), step(0.5, fract(seed * 13.7)));
      vec2 uv = (cell + clamp(vUv * 0.5 + 0.5, 0.02, 0.98)) * 0.5;
      float m = texture2D(uAtlas, uv).a;
      float th = mix(0.10, 0.92, t);
      a = smoothstep(th, th + 0.25, m) * 0.85 * (1.0 - smoothstep(0.75, 1.0, t));
    } else {
      float r2 = dot(vUv, vUv);
      if (r2 > 1.0) discard;
      vec2 q = vUv * 0.10 + vec2(seed * 7.7, seed * 3.1);
      float n = texture2D(uFoamTex, q).b * 0.65 + texture2D(uFoamTex, q * 2.7 + 0.4).b * 0.35;
      a = smoothstep(0.36 + 0.14 * t, 0.72, n) * (1.0 - r2) * (1.0 - r2) * 0.30;
      // Never sliced off by the plating or the sea
      vec2 rel = vP.xz - uShipPos;
      float cy = cos(uShipYaw), sy = sin(uShipYaw);
      vec2 l = vec2(rel.x * cy - rel.y * sy, rel.x * sy + rel.y * cy);
      float aft = max(0.0, 133.8 - l.x);
      float hull = 0.15 + aft * (0.135 + 0.028 * max(vP.y, 0.0));
      a *= l.x > 134.4 ? 1.0 : smoothstep(0.0, 1.1, abs(l.y) - hull);
      a *= smoothstep(-0.1, 1.3, vP.y - vBaseY);
    }
    a *= vLook.w;
    if (a < 0.003) discard;
    gl_FragColor = vec4(col * a, a);
  }
`;

function createSheetGeometry(na = 44, nt = 46) {
  const positions = [];
  const indices = [];
  for (const side of [-1, 1]) {
    const start = positions.length / 3;
    for (let i = 0; i <= na; i++) {
      const a = 15 * Math.pow(i / na, 1.35);
      for (let j = 0; j <= nt; j++) positions.push(a, j / nt, side);
    }
    for (let i = 0; i < na; i++) {
      for (let j = 0; j < nt; j++) {
        const p = start + i * (nt + 1) + j;
        const q = p + nt + 1;
        indices.push(p, q, p + 1, q, q + 1, p + 1);
      }
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  return geom;
}

const premultiplied = {
  transparent: true,
  depthWrite: false,
  premultipliedAlpha: true,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
};

export class BowSpray {
  /** @param ocean its live uniforms (waves, light, ship position) are shared, so nothing can drift apart */
  constructor(ocean, atlas) {
    const shared = ocean.material.uniforms;
    this.clock = { value: 0 };
    this.wind = { value: new THREE.Vector3(-1.4, 0, 0.9) };
    this.eyeVel = { value: new THREE.Vector3() };
    this.pixel = { value: 0.001 };
    this.shipSpeed = { value: 11 };

    this.field = new Float32Array(BINS * 2 * SLOTS * 4);
    this.fieldTex = new THREE.DataTexture(this.field, BINS * 2, SLOTS, THREE.RGBAFormat, THREE.FloatType);
    this.fieldTex.minFilter = this.fieldTex.magFilter = THREE.NearestFilter;
    this.fieldTex.needsUpdate = true;
    this.lastSlot = -1;

    const light = {
      uSunDirection: shared.uSunDirection,
      uSunRadiance: shared.uSunRadiance,
      uSkyAmbient: shared.uSkyAmbient,
      uNightFactor: shared.uNightFactor,
      uFoamTex: shared.uFoamTex,
      uShipPos: shared.uShipPos,
      uShipYaw: shared.uShipYaw,
      uEye: shared.uEye,
      uClock: this.clock,
      uWind: this.wind,
    };

    this.sheet = new THREE.Mesh(
      createSheetGeometry(),
      new THREE.ShaderMaterial({
        ...premultiplied,
        side: THREE.DoubleSide,
        uniforms: {
          ...light,
          uTime: shared.uTime,
          uSeaState: shared.uSeaState,
          uDisp0: shared.uDisp0,
          uDisp1: shared.uDisp1,
          uWakeStrength: shared.uWakeStrength,
          uBowSurge: shared.uBowSurge,
          uWakeMap: shared.uWakeMap,
          uWakeFrame: shared.uWakeFrame,
          uWay: shared.uWay,
          uField: { value: this.fieldTex },
          uShipSpeed: this.shipSpeed,
        },
        vertexShader: SHEET_VERTEX,
        fragmentShader: SHEET_FRAGMENT,
      })
    );
    this.sheet.renderOrder = 3.8;
    this.sheet.frustumCulled = false;

    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DROPS * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      quad.setAttribute(name, a);
      return a;
    };
    this.origin = attr('aOrigin');
    this.flight = attr('aFlight');
    this.look = attr('aLook');
    quad.instanceCount = MAX_DROPS;
    for (let i = 0; i < MAX_DROPS; i++) this.origin.array[i * 4 + 3] = -1e4;

    this.drops = new THREE.Mesh(
      quad,
      new THREE.ShaderMaterial({
        ...premultiplied,
        uniforms: { ...light, uAtlas: { value: atlas }, uPixel: this.pixel, uEyeVel: this.eyeVel },
        vertexShader: DROP_VERTEX,
        fragmentShader: DROP_FRAGMENT,
      })
    );
    this.drops.renderOrder = 4;
    this.drops.frustumCulled = false;

    this.objects = [this.sheet, this.drops];
    this.cursor = 0;
    this.owed = 0;
    this.travelled = 0; // the ship is moved back now and then; the noise must not notice
    this.lastX = null;
    this.lastEye = null;
    this.lastOn = -1e9;
    /** Running measure of how high the plating is being drenched, for the wet hull */
    this.drench = 0;
  }

  /** How hard each side is being hit: a steady feather, with slaps as the stem meets each wave. */
  _throw(side, x, surge, sea) {
    const big = noise1(x / 11.0 + side * 37.3 + 100);
    const small = noise1(x / 4.1 + side * 91.7 + 300);
    const slap = smooth(0.42, 0.95, big) + smooth(0.5, 1, small) * 0.4;
    return Math.min(4.2, Math.pow(surge, 1.7) * (0.62 + slap * (0.25 + 0.80 * sea + 0.22 * sea * sea)));
  }

  _record(slot, x, power, rate) {
    const row = ((slot % SLOTS) + SLOTS) % SLOTS;
    for (let s = 0; s < 2; s++) {
      for (let b = 0; b < BINS; b++) {
        const env = (0.58 + 0.42 * smooth(0, 2.4, b)) * Math.exp(-Math.max(b - 3.5, 0) / 6.5) + 0.05;
        const finger = 0.55 + 0.95 * noise2(b * 0.83 + s * 41, x / 1.9);
        const i = (row * BINS * 2 + s * BINS + b) * 4;
        this.field[i] = 1.5 * power[s] * env * finger * rate;
        this.field[i + 1] = rate;
      }
    }
  }

  _launch(x, y, z, vx, vy, vz, born, life, size, drag, kind) {
    const i = this.cursor * 4;
    this.cursor = (this.cursor + 1) % MAX_DROPS;
    const o = this.origin.array;
    const f = this.flight.array;
    const l = this.look.array;
    o[i] = x; o[i + 1] = y; o[i + 2] = z; o[i + 3] = born;
    f[i] = vx; f[i + 1] = vy; f[i + 2] = vz; f[i + 3] = life;
    l[i] = size; l[i + 1] = drag; l[i + 2] = kind; l[i + 3] = Math.random();
  }

  update(dt, time, ship, yaw, seaState, camera, pixelHeight, rate) {
    const on = rate > 0.02;
    this.sheet.visible = on;
    this.drops.visible = on || time - this.lastOn < 4;
    this.clock.value = time;
    if (on) this.lastOn = time;

    this.pixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5))) / pixelHeight;
    if (this.lastEye && dt > 0) {
      const v = this.eyeVel.value.copy(camera.position).sub(this.lastEye).divideScalar(dt);
      if (v.length() > 45) v.set(11, 0, 0); // a cut, not a move
    }
    this.lastEye = (this.lastEye || new THREE.Vector3()).copy(camera.position);

    // Way made along her own heading
    const step = this.lastX === null ? 0 : (ship.position.x - this.lastX) * Math.cos(yaw) - (ship.position.z - this.lastZ) * Math.sin(yaw);
    this.lastX = ship.position.x;
    this.lastZ = ship.position.z;
    if (Math.abs(step) < 50) {
      this.travelled += step;
      if (dt > 0) this.shipSpeed.value += (step / dt - this.shipSpeed.value) * Math.min(1, dt * 4);
    }
    if (!on) return;

    const speed = this.shipSpeed.value;
    const surge = bowSurge(ship.position.x, ship.position.z, time, seaState, speed, yaw);

    // Record the throw for every moment since the last frame, plus one to interpolate toward
    const slot = Math.floor(time / SLOT_DT) + 1;
    const from = Math.max(this.lastSlot + 1, slot - SLOTS + 1);
    let power = [1, 1];
    for (let s = from; s <= slot; s++) {
      const x = this.travelled + (s * SLOT_DT - time) * speed;
      power = [this._throw(0, x, surge, seaState), this._throw(1, x, surge, seaState)];
      this._record(s, x, power, rate);
    }
    if (from <= slot) {
      this.lastSlot = slot;
      this.fieldTex.needsUpdate = true;
      const wet = 1.5 * Math.max(power[0], power[1]) * rate;
      this.drench += (wet - this.drench) * (wet > this.drench ? 0.35 : 1 - Math.exp(-dt * 0.5));
    }

    // Drops leave the sheet with the speed it had where they tore free
    this.owed += dt * 17000 * rate * (0.35 + 0.33 * (power[0] + power[1]));
    const n = Math.min(1300, Math.floor(this.owed));
    this.owed = Math.min(this.owed - n, 900);
    const first = this.cursor;
    const row = (((slot - 1) % SLOTS) + SLOTS) % SLOTS;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const heights = [0, 6, 14, 26].map((a) => {
      const lx = STEM_X - a;
      return getWaveHeight(ship.position.x + lx * cy, ship.position.z - lx * sy, time, seaState);
    });
    const heightAt = (a) => {
      const i = a < 6 ? 0 : a < 14 ? 1 : 2;
      const edge = [0, 6, 14, 26];
      const t = clamp((a - edge[i]) / (edge[i + 1] - edge[i]), 0, 1);
      return heights[i] * (1 - t) + heights[i + 1] * t;
    };

    let spawned = 0;
    for (let i = 0; i < n; i++) {
      const s = Math.random() * (power[0] + power[1]) < power[0] ? 0 : 1;
      const side = s ? 1 : -1;
      const a = Math.random() < 0.74 ? Math.pow(Math.random(), 1.4) * 9 : 7 + Math.random() * 18;
      const reach = this.field[(row * BINS * 2 + s * BINS + Math.min(BINS - 1, Math.round(a))) * 4];
      if (reach < 0.04) continue;

      const roll = Math.random();
      const kind = roll < 0.885 ? 0 : roll < 0.978 ? 1 : 2;
      const vy0 = Math.sqrt(2 * G * reach);
      // Most stay with the sheet; a few fly well clear of it
      const wild = Math.pow(Math.random(), 2.4);
      const vy = vy0 * (0.66 + 0.48 * Math.random() + 0.72 * wild) + Math.random() * 0.7;
      const vz = side * (outward(a, vy0) * (0.70 + 0.55 * Math.random() + 0.60 * wild) + 0.4 * Math.random());
      const vx = forward(a) * (0.75 + 0.4 * Math.random()) + (Math.random() - 0.5) * 2.2 + (Math.random() - 0.5) * 2.4 * wild;

      const lx = STEM_X - a;
      const lz = side * (halfBeam(lx) + launchOffset(a) + (Math.random() - 0.5) * 0.18);
      const crest = 1.75 * surge * rate * (1 - Math.exp(-(a + 0.4) / 4.6)) * Math.exp(-a / 29);
      const born = time - Math.random() * dt;
      const back = (time - born) * speed;
      const x = ship.position.x + lx * cy + lz * sy - back * cy;
      const z = ship.position.z - lx * sy + lz * cy + back * sy;
      const y = heightAt(a) + crest - 0.25;
      const wvx = vx * cy + vz * sy;
      const wvz = -vx * sy + vz * cy;
      const air = (2 * vy) / G;

      if (kind === 0) {
        const r = 0.006 + 0.025 * Math.pow(Math.random(), 3.5);
        this._launch(x, y, z, wvx, vy, wvz, born, air * 1.12 + 0.3, r, 0.30 + 0.0048 / r, 0);
      } else if (kind === 1) {
        this._launch(x, y, z, wvx * 0.95, vy * 0.92, wvz * 0.95, born, air * 0.95 + 0.2, 0.22 + Math.random() * 0.34, 0.42, 1);
      } else {
        this._launch(x, y + reach * 0.3, z, wvx * 0.8, vy * 0.85, wvz * 0.8, born, 1.5 + Math.random() * 1.5, 0.45 + 0.35 * Math.random() + reach * 0.12, 2.1, 2);
      }
      spawned++;
    }
    if (spawned > 0) this._upload(first, spawned);
  }

  _upload(first, count) {
    for (const a of [this.origin, this.flight, this.look]) {
      a.clearUpdateRanges();
      const head = Math.min(count, MAX_DROPS - first);
      a.addUpdateRange(first * 4, head * 4);
      if (count > head) a.addUpdateRange(0, (count - head) * 4);
      a.needsUpdate = true;
    }
  }

  shiftX(dx) {
    const o = this.origin.array;
    for (let i = 0; i < MAX_DROPS; i++) o[i * 4] += dx;
    this.origin.clearUpdateRanges();
    this.origin.needsUpdate = true;
    if (this.lastX !== null) this.lastX += dx;
    if (this.lastEye) this.lastEye.x += dx;
  }
}
