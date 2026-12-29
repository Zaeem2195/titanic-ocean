/**
 * Titanic's lifeboats: the boats themselves, how they hang from the davits, and how they are swung out,
 * loaded, lowered on their falls and rowed away. A boat on its falls hangs plumb whatever the ship does,
 * fetches up against the plating when she lists, and only floats once it meets the real water.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeFigure, createFigureMaterial, dress, enliven, makePose, modelsOf, STANCES } from './figures.js';
import { hullHalfWidth } from './hullform.js';

const FLOAT_Y = 0.38; // height of the boat's origin above the water when laden
const HOOK_Y = 0.42; // lifting hooks above the boat's origin
const HOOK_X = 2.55;

/** Welin quadrant davit: the arm rolls outboard about its foot. */
export const DAVIT = { footY: 17.36, footZ: 12.35, reach: 3.57, inAngle: 0.2, outAngle: 1.1 };

export function davitTip(angle, side, out) {
  out.y = DAVIT.footY + Math.cos(angle) * DAVIT.reach;
  out.z = side * (DAVIT.footZ + Math.sin(angle) * DAVIT.reach);
  return out;
}

const paint = (g, hex, vary = 0) => {
  const n = g.attributes.position.count;
  const c = new THREE.Color(hex);
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = 1 + (vary ? vary * (Math.sin(i * 12.9898) * 0.5) : 0);
    a.set([c.r * v, c.g * v, c.b * v], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
};

const plain = (g) => {
  const out = g.index ? g : g.clone().setIndex([...Array(g.attributes.position.count).keys()]);
  for (const k of Object.keys(out.attributes)) if (!['position', 'normal', 'color'].includes(k)) out.deleteAttribute(k);
  return out;
};

const beamAt = (u) => 1.36 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.4)), 0.75) + 0.03;
const topAt = (u) => 0.2 + 0.42 * Math.pow(Math.abs(u), 2.6);
const keelAt = (u) => -1.02 + 0.5 * Math.pow(Math.abs(u), 5);
const LEN = 4.35;

/** Clinker shell: each strake overlaps the one below, so the planking catches the light. */
function shellGeometry(inset = 0, flip = false) {
  const NX = 30;
  const STRAKES = 9;
  const pos = [];
  const idx = [];
  for (const side of [1, -1]) {
    for (let k = 0; k < STRAKES; k++) {
      const base = pos.length / 3;
      for (let i = 0; i <= NX; i++) {
        const u = (i / NX) * 2 - 1;
        const beam = beamAt(u) - inset;
        const top = topAt(u);
        const keel = keelAt(u) + inset;
        for (const e of [0, 1]) {
          const a = (k + e) / STRAKES;
          const lap = inset ? 0 : (1 - e) * 0.026;
          pos.push(u * (LEN - inset), keel + (top - keel) * Math.pow(a, 2.1), side * Math.max(0.01, beam * Math.pow(a, 0.62) + lap));
        }
      }
      for (let i = 0; i < NX; i++) {
        const p = base + i * 2;
        if (side > 0 !== flip) idx.push(p, p + 2, p + 1, p + 1, p + 2, p + 3);
        else idx.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function railAlong(fn, r, n = 26, sides = 5) {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(new THREE.Vector3(...fn((i / n) * 2 - 1)));
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), n * 2, r, sides, false);
}

/** Flat sheet just under the gunwale, following its sheer. */
function lidGeometry() {
  const NX = 24;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= NX; i++) {
    const u = (i / NX) * 2 - 1;
    for (const s of [-1, 1]) pos.push(u * LEN * 0.985, topAt(u) - 0.03, s * (beamAt(u) - 0.03));
    if (i) idx.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2, i * 2 - 1, i * 2 + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Open boat with thwarts, side benches, gunwale, grab lines, rudder and a stowed mast. */
export function boatGeometry({ open = true } = {}) {
  const WHITE = 0xece6d8;
  const WOOD = 0x8a5f38;
  const DARK = 0x5a3b22;
  const parts = [paint(shellGeometry(), WHITE, 0.03)];
  for (const s of [1, -1]) {
    parts.push(paint(railAlong((u) => [u * LEN, topAt(u) + 0.01, s * beamAt(u)], 0.042), WOOD));
    parts.push(paint(railAlong((u) => [u * LEN * 0.985, topAt(u) - 0.17, s * (beamAt(u) * 0.985 + 0.02)], 0.026), DARK));
    // Grab line looped along the side
    parts.push(paint(railAlong((u) => [u * 3.7, topAt(u) - 0.2 - 0.11 * Math.abs(Math.sin(u * Math.PI * 4)), s * (beamAt(u) + 0.035)], 0.012, 40, 4), 0xb9a988));
  }
  const box = (w, h, d, x, y, z, hex, ry = 0) => parts.push(paint(new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y, z), hex));
  // Keel, stem and sternpost
  box(7.4, 0.09, 0.09, 0, -1.05, 0, DARK);
  for (const s of [1, -1]) parts.push(paint(new THREE.BoxGeometry(0.1, 1.28, 0.08).rotateZ(-s * 0.16).translate(s * 4.33, 0.02, 0), DARK));
  // Rudder and tiller
  box(0.42, 1.0, 0.05, -4.62, -0.25, 0, WOOD);
  box(0.95, 0.05, 0.06, -4.05, 0.66, 0, DARK);
  // Lifting hooks
  for (const s of [1, -1]) parts.push(paint(new THREE.TorusGeometry(0.075, 0.02, 5, 10).translate(s * HOOK_X, HOOK_Y, 0), 0x2b2c2f), paint(new THREE.CylinderGeometry(0.022, 0.022, 0.75, 5).translate(s * HOOK_X, 0.0, 0), 0x2b2c2f));
  if (open) {
    parts.push(paint(shellGeometry(0.035, true), 0xa88a66, 0.05));
    box(6.0, 0.04, 1.2, 0, -0.72, 0, DARK);
    for (const x of [-2.7, -1.35, 0, 1.35, 2.7]) box(0.27, 0.05, beamAt(x / LEN) * 1.94, x, -0.12, 0, WOOD);
    for (const s of [1, -1]) box(5.6, 0.045, 0.3, 0, -0.1, s * 1.05, WOOD);
    parts.push(paint(new THREE.CylinderGeometry(0.05, 0.065, 5.6, 7).rotateZ(Math.PI / 2).translate(0.1, 0.02, 0.62), 0x9a7448));
    parts.push(paint(new THREE.CylinderGeometry(0.19, 0.19, 0.42, 10).translate(-3.35, -0.32, 0), 0x6b4a2c));
  } else {
    // Canvas cover over a ridge pole, laced down under the rubbing strake
    const NX = 30;
    const NZ = 8;
    const pos = [];
    const idx = [];
    for (let i = 0; i <= NX; i++) {
      const u = (i / NX) * 2 - 1;
      const top = topAt(u);
      const ridge = 0.42 * Math.sqrt(Math.max(0, 1 - u * u));
      for (let j = 0; j <= NZ; j++) {
        const v = (j / NZ) * 2 - 1;
        const a = Math.abs(v);
        const sag = 0.05 * Math.sin(a * Math.PI) * (1 + 0.6 * Math.cos(u * 26));
        const skirt = a > 0.99 ? -0.14 - 0.03 * Math.cos(u * 44) : 0;
        pos.push(u * (LEN + 0.03), top + 0.05 + ridge * (1 - a) - sag + skirt, v * (beamAt(u) + 0.05));
      }
    }
    for (let i = 0; i < NX; i++)
      for (let j = 0; j < NZ; j++) {
        const p = i * (NZ + 1) + j;
        idx.push(p, p + 1, p + NZ + 1, p + 1, p + NZ + 2, p + NZ + 1);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    parts.push(paint(g, 0xd9cfb8, 0.05));
    for (let k = -4; k <= 4; k++) {
      const u = k * 0.205;
      for (const s of [1, -1]) box(0.018, 0.34, 0.018, u * LEN, topAt(u) - 0.18, s * (beamAt(u) + 0.075), 0x6a5c44);
    }
  }
  const g = mergeGeometries(parts.map(plain), false);
  g.computeBoundingSphere();
  return g;
}

/** Six people at a time, wrapped up and wearing lifebelts, seated on the thwarts; `level` is how finely drawn. */
function boatloads(level) {
  let s = 90210;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const loads = [[], [], [], []];
  let n = 0;
  const turn = {};
  const seat = (x, z, kind, face, opt = {}) => {
    const cast = modelsOf(kind);
    turn[kind] = (turn[kind] ?? Math.floor(rnd() * cast.length)) + 1;
    const model = cast[turn[kind] % cast.length];
    const st = STANCES[opt.stance || (rnd() < 0.45 ? 'lap' : rnd() < 0.6 ? 'hug' : 'clasp')];
    const pose = makePose();
    const seed = rnd();
    enliven({ seed }, pose, seed * 60, { calm: 0.8 });
    Object.assign(pose, { l: st.l.slice(), r: st.r.slice(), sit: 1, bow: (st.bow || 0) + 0.04 + rnd() * 0.14, turn: (rnd() - 0.5) * 1.1, time: seed * 50, shift: 0 });
    const g = bakeFigure(model, { pose, colours: dress(model, rnd), belt: rnd() < 0.8, full: rnd(), level });
    g.rotateY(face + (rnd() - 0.5) * 0.3);
    g.translate(x, 0.02 - model.rig.J[0][1], z);
    // Nothing below the thwarts can be seen from outside the boat
    const p = g.attributes.position;
    const keep = [];
    const ix = g.index.array;
    for (let i = 0; i < ix.length; i += 3) if (Math.max(p.getY(ix[i]), p.getY(ix[i + 1]), p.getY(ix[i + 2])) > -0.2) keep.push(ix[i], ix[i + 1], ix[i + 2]);
    g.setIndex(keep);
    loads[n++ % 4].push(g);
  };
  const AFT = -Math.PI / 2;
  for (const x of [-2.45, -1.1, 0.25, 1.6, 2.9]) {
    const w = beamAt(x / LEN);
    const rowing = x > -1.5 && x < 2;
    for (const z of w > 1.2 ? [-0.92, -0.3, 0.32, 0.93] : w > 1.1 ? [-0.6, 0.0, 0.6] : [-0.5, 0.5]) {
      const outer = Math.abs(z) > 0.7;
      const kind = rowing && outer ? (rnd() < 0.6 ? 'seaman' : 'cap') : ['lady', 'maid', 'shawl', 'maid', 'lady', 'gent', 'girl', 'shawl', 'boy'][Math.floor(rnd() * 9)];
      seat(x, z + (rnd() - 0.5) * 0.06, kind, AFT, { stance: rowing && outer ? 'row' : undefined });
    }
  }
  seat(-3.45, 0.28, 'officer', Math.PI / 2, { stance: 'brace' });
  seat(-3.1, -0.42, 'lady', Math.PI / 2);
  seat(3.55, 0.0, 'seaman', AFT);
  return loads.map((l) => {
    const g = mergeGeometries(l, false);
    g.computeBoundingSphere();
    return g;
  });
}

/** Closer than this, in metres, the people in a boat are drawn with their faces and hands. */
const NEAR = 32;

const v0 = new THREE.Vector3();
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const e0 = new THREE.Euler();
const q0 = new THREE.Quaternion();
const m0 = new THREE.Matrix4();
const m1 = new THREE.Matrix4();
const UP = new THREE.Vector3(0, 1, 0);

/** `stations` lists { bx, side, scaleX } in the order the boats go away. */
export function createLifeboats(stations, boatMat) {
  const group = new THREE.Group();
  group.visible = false;
  const N = stations.length;
  const cloth = createFigureMaterial({ baked: true });
  const inst = (g, m, n) => {
    const mesh = new THREE.InstancedMesh(g, m, n);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    return mesh;
  };
  const hulls = inst(boatGeometry({ open: true }), boatMat, N);
  // Unseen lid across the gunwales: it only marks depth, so the sea is never drawn inside a boat
  const lids = inst(lidGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide }), N);
  lids.castShadow = lids.receiveShadow = false;
  lids.renderOrder = 0.9;
  const far = boatloads(2).map((g) => inst(g, cloth, N));
  const near = boatloads(1).map((g) => inst(g, cloth, N));
  const loads = [...far, ...near];
  let eye = null;
  const OARS = 6;
  const oarGeom = mergeGeometries(
    [
      paint(new THREE.CylinderGeometry(0.028, 0.034, 3.9, 6).rotateX(Math.PI / 2).translate(0, 0, 1.05), 0xa57c4c),
      paint(new THREE.BoxGeometry(0.17, 0.025, 0.85).translate(0, 0, 3.3), 0xa57c4c),
    ].map(plain),
    false
  );
  const oars = inst(oarGeom, boatMat, N * OARS);
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0x8d7c5e, roughness: 0.95 });
  const ropes = inst(new THREE.CylinderGeometry(0.024, 0.024, 1, 5).translate(0, -0.5, 0), ropeMat, N * 6);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff0cc, emissive: new THREE.Color(0xffb855), emissiveIntensity: 4.5 });
  const lamps = inst(new THREE.SphereGeometry(0.085, 8, 8), lampMat, N);
  lamps.castShadow = false;

  const boats = stations.map((st, i) => ({
    ...st,
    i,
    c: new THREE.Vector3(),
    v: new THREE.Vector3(),
    sway: new THREE.Vector2(),
    swayV: new THREE.Vector2(),
    rope: 0,
    pay: 0,
    angle: DAVIT.inAngle,
    state: 'stowed',
    yaw: 0,
    pitch: 0,
    roll: 0,
    rollV: 0,
    stroke: 0,
    wetFor: 0,
    start: 0,
  }));

  const reset = (times) => {
    group.visible = Boolean(times);
    boats.forEach((b, i) => {
      b.state = 'stowed';
      b.angle = DAVIT.inAngle;
      b.rope = 0;
      b.pay = 0;
      b.sway.set(0, 0);
      b.swayV.set(0, 0);
      b.v.set(0, 0, 0);
      b.pitch = b.roll = b.rollV = 0;
      b.stroke = i * 1.1;
      b.wetFor = 0;
      b.freed = 0;
      if (times) b.start = times[i];
    });
  };

  const tips = (b, frame, a, c) => {
    davitTip(b.angle, b.side, a);
    a.x = b.bx - HOOK_X * b.scaleX;
    c.copy(a);
    c.x = b.bx + HOOK_X * b.scaleX;
    a.applyMatrix4(frame.m);
    c.applyMatrix4(frame.m);
  };

  /** One step for every boat. `onEvent(kind, position)` reports splashes. */
  const step = (dt, env, t, shipYaw, onEvent) => {
    for (const b of boats) {
      const frame = env[b.bx >= -22 ? 'bow' : 'stern'];
      const s = t - b.start;
      if (s < 0) continue;
      const out = THREE.MathUtils.smoothstep(s, 0, 3.4);
      if (b.state !== 'free') b.angle = THREE.MathUtils.lerp(DAVIT.inAngle, DAVIT.outAngle, out);
      if (b.state === 'stowed') {
        b.state = 'hanging';
        b.yaw = shipYaw;
      }
      if (b.state === 'hanging') {
        tips(b, frame, v0, v1);
        v2.addVectors(v0, v1).multiplyScalar(0.5);
        // Falls are shortened a little as the arms go out, then paid off hand over hand
        const held = THREE.MathUtils.lerp(20.86 - 18.22 - HOOK_Y, 18.98 - 17.12 - HOOK_Y, out);
        let len = held + b.rope;
        const sea = env.wave(b.c.x, b.c.z);
        if (s > 11) {
          const clear = b.c.y - FLOAT_Y - sea;
          const want = clear < 2 ? 0.9 : 2.3;
          b.pay += THREE.MathUtils.clamp(want - b.pay, -2.5 * dt, 0.9 * dt);
          b.rope += b.pay * dt;
          len = held + b.rope;
        }
        // A pendulum on two falls
        const g = 9.81 / Math.max(1.4, len);
        const push = Math.sin(t * 0.9 + b.i * 2) * 0.05;
        b.swayV.x += (-g * b.sway.x - 0.25 * b.swayV.x + push) * dt;
        b.swayV.y += (-g * b.sway.y - 0.25 * b.swayV.y + push * 0.7) * dt;
        b.sway.addScaledVector(b.swayV, dt);
        b.c.set(v2.x + b.sway.x, v2.y - len - HOOK_Y, v2.z + b.sway.y);
        // Never through the ship's side: rub along it instead
        v3.copy(b.c).applyMatrix4(m0.copy(frame.m).invert());
        const gap = b.side * v3.z - (hullHalfWidth(v3.x, Math.min(13, v3.y)) + 1.44);
        if (gap < 0) {
          v3.z -= b.side * gap;
          v3.applyMatrix4(frame.m);
          b.swayV.y += (v3.z - b.c.z) / Math.max(dt, 0.016) * 0.08;
          b.sway.x += v3.x - b.c.x;
          b.sway.y += v3.z - b.c.z;
          b.c.copy(v3);
          b.rollV += b.side * 0.25 * dt;
        }
        b.pitch = Math.sin(t * 1.1 + b.i) * 0.02 * Math.min(1, b.rope);
        b.rollV += (-2.2 * b.roll - 0.8 * b.rollV + b.swayV.y * 0.3) * dt;
        b.roll += b.rollV * dt;
        b.yaw = shipYaw + b.sway.x * 0.02;
        if (b.c.y - FLOAT_Y < sea) {
          b.state = 'wet';
          b.v.set(0, -b.pay, 0);
          b.wetFor = 0;
          if (!env.quiet && onEvent) onEvent('splash', b.c);
        }
      } else {
        // Afloat: held up by the water it displaces, moved by its oars
        b.wetFor += dt;
        const c = Math.cos(b.yaw);
        const n = Math.sin(b.yaw);
        const sea = env.wave(b.c.x, b.c.z);
        const ahead = env.wave(b.c.x + c * 3.2, b.c.z - n * 3.2);
        const astern = env.wave(b.c.x - c * 3.2, b.c.z + n * 3.2);
        b.v.y += (-14 * (b.c.y - FLOAT_Y - sea) - 4.2 * b.v.y) * dt;
        b.pitch += (Math.atan2(ahead - astern, 6.4) - b.pitch) * Math.min(1, dt * 2.5);
        // Lies to the slope of the sea across her as well, a little behind it
        const lean = -Math.atan2(env.wave(b.c.x + n * 1.3, b.c.z + c * 1.3) - env.wave(b.c.x - n * 1.3, b.c.z - c * 1.3), 2.6);
        b.rollV += (9 * (lean - b.roll) - 4.2 * b.rollV + 0.05 * Math.sin(t * 1.7 + b.i)) * dt;
        b.roll += b.rollV * dt;
        if (b.wetFor > 1.6 && b.state === 'wet') {
          b.state = 'free';
          b.freed = t;
        }
        let rx = b.v.x - env.driftX;
        let rz = b.v.z - env.driftZ;
        if (b.state === 'free') {
          const age = t - b.freed;
          b.stroke += dt * 2.15 * Math.min(1, 0.4 + age * 0.15);
          const pull = Math.max(0, Math.sin(b.stroke)) * 1.15 * Math.min(1, age / 3);
          rx += c * pull * dt;
          rz -= n * pull * dt;
          const heading = shipYaw - b.side * (0.95 + 0.12 * (b.i % 3)) * (b.bx > 0 ? 1 : 1.15);
          b.yaw += (heading - b.yaw) * Math.min(1, dt * 0.16) * Math.min(1, age / 4);
          // First shove off from the ship's side
          if (age < 2.5) rz += b.side * 0.34 * dt;
        }
        // Slips easily ahead, not at all easily sideways
        const along = rx * c - rz * n;
        const across = rx * n + rz * c;
        const a2 = along / (1 + (0.12 + 0.3 * Math.abs(along)) * dt);
        const x2 = across / (1 + (0.5 + 1.6 * Math.abs(across)) * dt);
        b.v.x = env.driftX + a2 * c + x2 * n;
        b.v.z = env.driftZ - a2 * n + x2 * c;
        b.c.addScaledVector(b.v, dt);
      }
    }
  };

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const rope = (k, a, b) => {
    v3.subVectors(b, a);
    const l = v3.length();
    q0.setFromUnitVectors(UP, v3.multiplyScalar(-1 / Math.max(1e-4, l)));
    ropes.setMatrixAt(k, m1.compose(a, q0, v3.set(1, l, 1)));
  };

  const show = (env, t) => {
    if (!group.visible) return;
    for (const b of boats) {
      const { i } = b;
      if (b.state === 'stowed') {
        hulls.setMatrixAt(i, zero);
        lids.setMatrixAt(i, zero);
        lamps.setMatrixAt(i, zero);
        for (const l of loads) l.setMatrixAt(i, zero);
        for (let k = 0; k < OARS; k++) oars.setMatrixAt(i * OARS + k, zero);
        for (let k = 0; k < 6; k++) ropes.setMatrixAt(i * 6 + k, zero);
        continue;
      }
      q0.setFromEuler(e0.set(b.roll, b.yaw, b.pitch, 'YZX'));
      m0.compose(b.c, q0, v3.set(b.scaleX, 1, 1));
      hulls.setMatrixAt(i, m0);
      lids.setMatrixAt(i, m0);
      // People step in a few at a time
      const s = t - b.start;
      const close = eye && b.c.distanceTo(v1.setFromMatrixPosition(eye.matrixWorld)) * (eye.fov / 42) < NEAR;
      for (let k = 0; k < 4; k++) {
        const on = s > 4.6 + k * 1.7;
        far[k].setMatrixAt(i, on && !close ? m0 : zero);
        near[k].setMatrixAt(i, on && close ? m0 : zero);
      }
      lamps.setMatrixAt(i, m1.makeTranslation(3.9, 1.0, 0).premultiply(m0));

      for (let k = 0; k < OARS; k++) {
        const side = k % 2 ? -1 : 1;
        const x = -1.1 + Math.floor(k / 2) * 1.35;
        const u = x / LEN;
        const phase = b.stroke + (k % 3) * 0.05;
        const rowing = b.state === 'free' ? Math.min(1, (t - b.freed) / 2) : 0;
        // Blade in the water while it is drawn aft, lifted clear on the way back
        const sweep = -Math.cos(phase) * 0.5 * rowing + (1 - rowing) * 1.45;
        const dip = 0.2 + Math.sin(phase) * 0.13;
        e0.set(side > 0 ? dip * rowing : -dip * rowing, 0, 0);
        const px = x + 0.3;
        const pz = side * beamAt(u);
        m1.makeRotationFromEuler(e0.set(dip * rowing, side > 0 ? sweep : Math.PI - sweep, 0, 'YXZ'));
        m1.setPosition(px, topAt(u) + 0.05, pz);
        oars.setMatrixAt(i * OARS + k, m1.premultiply(m0));
      }

      const frame = env[b.bx >= -22 ? 'bow' : 'stern'];
      tips(b, frame, v0, v1);
      const parts = [v0.clone(), v1.clone()];
      parts.forEach((tip, k) => {
        const hook = v2.set((k ? 1 : -1) * HOOK_X, HOOK_Y, 0).applyMatrix4(m0);
        if (b.state === 'free') {
          // Empty falls hang straight down and trail in the sea
          const sea = env.wave(tip.x, tip.z);
          const len = Math.max(0.3, Math.min(tip.y - sea + 0.6, 1.5 + b.rope));
          for (let j = 0; j < 3; j++) {
            const off = (j - 1) * 0.07;
            rope(i * 6 + k * 3 + j, v2.set(tip.x + off, tip.y, tip.z), v1.set(tip.x + off + Math.sin(t * 0.8 + i + j) * 0.12, tip.y - len, tip.z + Math.cos(t * 0.7 + i + j) * 0.12).clone());
          }
        } else {
          const h = hook.clone();
          for (let j = 0; j < 3; j++) {
            const off = (j - 1) * 0.07;
            rope(i * 6 + k * 3 + j, v2.set(tip.x + off, tip.y, tip.z), v1.set(h.x + off * 0.6, h.y, h.z).clone());
          }
        }
      });
    }
    for (const m of [hulls, lids, ...loads, oars, ropes, lamps]) m.instanceMatrix.needsUpdate = true;
  };

  const floating = boats.map(() => new THREE.Vector3());
  /** Where the boats on the water are, as (x, z, how long afloat up to 1). */
  const afloat = (ox, oz) => {
    let n = 0;
    for (const b of boats) if (b.state === 'wet' || b.state === 'free') floating[n++].set(b.c.x + ox, b.c.z + oz, Math.min(1, b.wetFor));
    return floating.slice(0, n);
  };

  /** After a jump in time, during which the sea was held flat, put every boat on the swell. */
  const settle = (env) => {
    for (const b of boats) {
      if (b.state !== 'wet' && b.state !== 'free') continue;
      const c = Math.cos(b.yaw);
      const n = Math.sin(b.yaw);
      b.c.y = env.wave(b.c.x, b.c.z) + FLOAT_Y;
      b.v.y = b.rollV = 0;
      b.pitch = Math.atan2(env.wave(b.c.x + c * 3.2, b.c.z - n * 3.2) - env.wave(b.c.x - c * 3.2, b.c.z + n * 3.2), 6.4);
      b.roll = -Math.atan2(env.wave(b.c.x + n * 1.3, b.c.z + c * 1.3) - env.wave(b.c.x - n * 1.3, b.c.z - c * 1.3), 2.6);
    }
  };

  return {
    group,
    boats,
    afloat,
    settle,
    seenBy(camera) {
      eye = camera;
    },
    reset,
    step,
    show,
    /** Nearest boat lantern to a point, for the one real light among them. */
    nearestLamp(target, ref) {
      let best = Infinity;
      for (const b of boats) {
        if (b.state === 'stowed') continue;
        const d = b.c.distanceToSquared(ref);
        if (d < best) {
          best = d;
          target.copy(b.c);
          target.y += 1.1;
        }
      }
      return best < Infinity;
    },
  };
}
