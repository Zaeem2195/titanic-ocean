/**
 * Loose things on a foundering ship: deck chairs, ice, wreckage. Each one rests until the deck slopes more
 * than friction can hold, then slides, hits what is in its way, drops off the edge, splashes in and floats.
 *
 * Positions are in "field" metres: a frame fixed to the spot where the berg was sighted. While something is
 * still aboard its position is kept in the frame of the half of the ship that carries it.
 */
import * as THREE from 'three';

const G = 9.81;
export const ABOARD = 0;
export const AIRBORNE = 1;
export const AFLOAT = 2;
export const GONE = 3;

const tmpV = new THREE.Vector3();
const tmpW = new THREE.Vector3();
const tmpE = new THREE.Euler();
const tmpQ = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();
const tmpS = new THREE.Vector3();

/** Position of the two halves of the ship at one instant, and how they were moving to get there. */
export class ShipFrames {
  constructor() {
    this.bow = { m: new THREE.Matrix4(), was: new THREE.Matrix4(), q: new THREE.Quaternion() };
    this.stern = { m: new THREE.Matrix4(), was: new THREE.Matrix4(), q: new THREE.Quaternion() };
    this.dt = 1 / 60;
    this.driftX = 0; // the current that carries berg, boats and wreckage astern
    this.driftZ = 0;
    this.wave = () => 0;
    this.whole = true; // hull still in one piece
    this.quiet = false; // true while catching up to a moment nobody watched
    this.splash = () => {};
  }

  /** Speed of a point fixed to one half of the ship. */
  velocityOf(half, p, out) {
    const f = this[half];
    out.copy(p).applyMatrix4(f.m);
    tmpW.copy(p).applyMatrix4(f.was);
    return out.sub(tmpW).divideScalar(Math.max(1e-4, this.dt));
  }
}

export function makeBody(o) {
  return {
    mode: ABOARD,
    half: 'bow',
    p: new THREE.Vector3(),
    v: new THREE.Vector3(),
    q: new THREE.Quaternion(),
    w: new THREE.Vector3(), // tumbling, rad/s
    yaw: 0,
    spin: 0,
    size: 0.5, // height of the thing when afloat
    lift: 1.6, // buoyancy when fully under, as a multiple of weight
    hold: 0.45, // friction at rest
    slide: 0.32, // friction once moving
    bounce: 0.25,
    drag: 1.2,
    deck: null, // one of DECKS
    slips: false, // small enough to go out under the rails
    scale: 1,
    phase: 0,
    idle: 0,
    ...o,
  };
}

export function letGo(b, env, keepSpin) {
  const f = env[b.half];
  env.velocityOf(b.half, b.p, tmpV);
  const lv = tmpS.copy(b.v).applyQuaternion(f.q);
  b.v.copy(lv).add(tmpV);
  b.p.applyMatrix4(f.m);
  if (b.aboardQ) b.q.copy(b.aboardQ);
  else b.q.setFromEuler(tmpE.set(0, b.yaw, 0));
  b.q.premultiply(f.q);
  if (!keepSpin) b.w.set(Math.sin(b.phase * 3) * 1.6, b.spin, Math.cos(b.phase * 5) * 1.6);
  b.mode = AIRBORNE;
}

function stepAboard(b, dt, env) {
  const f = env[b.half];
  const e = f.m.elements;
  const d = b.deck;
  // Gravity as felt in the ship's own frame
  const ax = -G * e[1];
  const az = -G * e[9];
  const N = G * e[5];
  const worldY = e[1] * b.p.x + e[5] * b.p.y + e[9] * b.p.z + e[13];
  const worldX = e[0] * b.p.x + e[4] * b.p.y + e[8] * b.p.z + e[12];
  const worldZ = e[2] * b.p.x + e[6] * b.p.y + e[10] * b.p.z + e[14];
  const sea = env.wave(worldX, worldZ);
  if (worldY < sea - 0.12) {
    if (b.lift <= 1) {
      b.mode = GONE;
      return;
    }
    letGo(b, env);
    b.w.multiplyScalar(0.4);
    b.mode = AFLOAT;
    return;
  }
  if (N <= 0.4) {
    letGo(b, env);
    return;
  }
  const speed = Math.hypot(b.v.x, b.v.z);
  if (speed < 0.03 && Math.hypot(ax, az) <= b.hold * N) {
    b.v.set(0, 0, 0);
    b.idle += dt;
    return;
  }
  b.idle = 0;
  b.v.x += ax * dt;
  b.v.z += az * dt;
  const now = Math.hypot(b.v.x, b.v.z);
  const slow = Math.min(now, b.slide * N * dt);
  if (now > 1e-4) {
    b.v.x -= (b.v.x / now) * slow;
    b.v.z -= (b.v.z / now) * slow;
  }
  b.p.x += b.v.x * dt;
  b.p.z += b.v.z * dt;
  b.yaw += b.spin * Math.min(1, now * 0.35) * dt;

  // Deckhouses and bulkheads stop it, open deck edges do not
  if (b.p.x > d.x1) {
    if (env.whole && d.join1) {
      b.deck = d.join1;
      b.half = d.join1.half_;
    } else if (d.wall1) {
      b.p.x = d.x1;
      b.v.x = -Math.abs(b.v.x) * b.bounce;
      b.v.z += Math.sin(b.phase * 9) * 0.3 * Math.abs(b.v.x);
    } else letGo(b, env);
  } else if (b.p.x < d.x0) {
    if (env.whole && d.join0) {
      b.deck = d.join0;
      b.half = d.join0.half_;
    } else if (d.wall0) {
      b.p.x = d.x0;
      b.v.x = Math.abs(b.v.x) * b.bounce;
    } else letGo(b, env);
  }
  if (b.mode !== ABOARD) return;
  const edge = d.half(b.p.x);
  const side = Math.sign(b.p.z) || 1;
  if (Math.abs(b.p.z) > edge) {
    if (d.rail && !b.slips) {
      b.p.z = side * edge;
      b.v.z = -side * Math.abs(b.v.z) * b.bounce;
    } else {
      letGo(b, env);
      return;
    }
  } else if (d.inner) {
    const w = d.inner(b.p.x);
    if (Math.abs(b.p.z) < w) {
      // Ran into the end of a deckhouse, or along its side
      if (Math.abs(b.p.z) < w - 0.5 && Math.abs(b.v.x) > Math.abs(b.v.z)) {
        b.p.x -= b.v.x * dt * 1.5;
        b.v.x *= -b.bounce;
        b.v.z += side * 0.4;
      } else {
        b.p.z = side * w;
        b.v.z = side * Math.abs(b.v.z) * b.bounce;
      }
    }
  }
  b.p.y = d.y(b.p.x);
}

function stepAir(b, dt, env) {
  b.v.y -= G * dt;
  b.p.addScaledVector(b.v, dt);
  spinBy(b, dt);
  // Things falling from a height can land back on a deck below
  if (b.landing) {
    const l = b.landing(b, env);
    if (l) return;
  }
  const sea = env.wave(b.p.x, b.p.z);
  if (b.p.y < sea) {
    if (!env.quiet && b.v.y < -2.5) env.splash(b.p, b.size * b.scale, -b.v.y);
    b.v.y *= 0.35;
    b.v.x *= 0.6;
    b.v.z *= 0.6;
    b.w.multiplyScalar(0.3);
    b.mode = b.lift > 1 ? AFLOAT : GONE;
  }
}

function spinBy(b, dt) {
  const a = b.w.length() * dt;
  if (a > 1e-5) b.q.premultiply(tmpQ.setFromAxisAngle(tmpV.copy(b.w).normalize(), a));
}

function stepSea(b, dt, env, time) {
  const sea = env.wave(b.p.x, b.p.z);
  const h = b.size * b.scale;
  const sub = Math.max(0, Math.min(1, 0.5 - (b.p.y - sea) / h));
  b.v.y += G * (sub * b.lift - 1) * dt;
  // Water drag, against water that is itself carried along by the current
  const rx = b.v.x - env.driftX;
  const rz = b.v.z - env.driftZ;
  const k = (b.drag * sub) / Math.max(0.25, h);
  const damp = (v) => v / (1 + k * (0.35 + Math.abs(v)) * dt);
  b.v.x = env.driftX + damp(rx);
  b.v.z = env.driftZ + damp(rz);
  b.v.y = damp(b.v.y) * (1 - Math.min(0.5, 1.4 * sub * dt));
  if (b.wander) {
    // Every small eddy takes things its own way
    b.v.x += Math.sin(time * 0.31 + b.phase * 2.3) * b.wander * dt;
    b.v.z += Math.cos(time * 0.27 + b.phase * 3.1) * b.wander * dt;
  }
  b.p.addScaledVector(b.v, dt);
  b.w.multiplyScalar(1 - Math.min(0.9, 1.6 * sub * dt));
  spinBy(b, dt);
  // Settles on its flat side and rocks there
  const calm = Math.min(1, 0.9 * sub * dt);
  tmpE.set(Math.sin(time * 1.25 + b.phase) * 0.1 + (b.trimX || 0), b.yaw + time * 0.03 * Math.sin(b.phase * 7), Math.cos(time * 1.05 + b.phase * 1.7) * 0.1 + (b.trimZ || 0), 'YXZ');
  b.q.slerp(tmpQ.setFromEuler(tmpE), calm);
}

export function stepBody(b, dt, env, time) {
  if (b.mode === ABOARD) stepAboard(b, dt, env);
  else if (b.mode === AIRBORNE) stepAir(b, dt, env);
  else if (b.mode === AFLOAT) stepSea(b, dt, env, time);
}

/** Matrix of a body in field space, ready for an instanced mesh. */
export function bodyMatrix(b, env, out) {
  if (b.mode === GONE) return out.makeScale(0, 0, 0);
  tmpS.setScalar(b.scale);
  if (b.stretch) tmpS.multiply(b.stretch);
  if (b.mode === ABOARD) {
    tmpM.compose(b.p, b.aboardQ || tmpQ.setFromEuler(tmpE.set(0, b.yaw, 0)), tmpS);
    return out.multiplyMatrices(env[b.half].m, tmpM);
  }
  return out.compose(b.p, b.q, tmpS);
}
