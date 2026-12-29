/**
 * The bones of the people on board. Every person is posed from a handful of numbers: where each hand is,
 * how they are walking, how the deck slopes under them, where they are looking. Hands and feet are placed
 * first and the elbows, knees, hips and spine follow, so hands really meet the rail and feet stay planted.
 *
 * Figure space: metres, feet at the origin, +y up, +z the way they face, +x their left.
 */
export const BONES = [
  'pelvis', 'spine', 'chest', 'neck', 'head', 'jaw', 'eyeL', 'eyeR', 'lids',
  'claL', 'armL', 'foreL', 'handL', 'fin1L', 'fin2L', 'thumbL',
  'claR', 'armR', 'foreR', 'handR', 'fin1R', 'fin2R', 'thumbR',
  'thiL', 'shinL', 'footL', 'thiR', 'shinR', 'footR',
  'skThL', 'skShL', 'skThR', 'skShR',
];
export const BONE_COUNT = BONES.length;
const B = Object.fromEntries(BONES.map((n, i) => [n, i]));
const REF = 1.74; // height the stances are written for

/** Metres covered by two steps; long skirts and short legs take shorter ones. */
export const strideOf = (rig) => (rig.skirt ? 0.98 : 1.42) * (rig.top / (rig.skirt ? 1.62 : 1.74));

/**
 * Where a hand is and how it is held, written for the left side (the right mirrors it):
 * wrist x y z, the way the elbow points x y z, the way the fingers point x y z, the way the palm faces x y z,
 * how far the fingers are closed, and how much of the pose is kept while walking.
 */
const hang = [0.252, 0.915, 0.035, 0.25, 0, -1, -0.02, -1, 0.14, -0.9, 0, -0.35, 0.34, 0];
const hangB = [0.246, 0.918, 0.055, 0.35, 0, -1, -0.06, -1, 0.2, -0.86, 0.02, -0.45, 0.42, 0];
export const STANCES = {
  ease: { l: hang, r: hangB },
  behind: { l: [0.03, 0.985, -0.185, 1, 0, -0.45, -0.8, -0.55, -0.05, 0.05, 0.1, -1, 0.55, 1], r: [0.055, 0.965, -0.215, 1, 0, -0.45, -0.72, -0.62, 0, 0.05, 0.1, -1, 0.5, 1] },
  pockets: { l: [0.222, 0.955, 0.085, 0.7, 0, -1, -0.28, -1, 0.1, -1, 0.1, -0.1, 0.25, 0.9], r: [0.218, 0.95, 0.09, 0.7, 0, -1, -0.25, -1, 0.14, -1, 0.1, -0.1, 0.25, 0.9] },
  rail: { l: [0.2, 1.165, 0.33, 0.8, -0.7, -0.3, -0.12, -0.3, 1, 0, -1, -0.3, 0.8, 0], r: [0.24, 1.165, 0.31, 0.8, -0.7, -0.3, -0.18, -0.3, 1, 0, -1, -0.3, 0.8, 0], bow: 0.14 },
  clasp: { l: [0.075, 1.005, 0.235, 1, -0.35, -0.5, -0.9, -0.32, 0.22, -0.12, -0.1, -1, 0.5, 0.75], r: [0.055, 1.03, 0.262, 1, -0.35, -0.5, -0.88, -0.38, 0.2, -0.12, -0.1, -1, 0.42, 0.75] },
  talk: { l: hang, r: [0.2, 1.14, 0.29, 0.8, -0.6, -0.5, -0.12, 0.22, 1, -0.55, 0.8, 0.1, 0.32, 0.3], gesture: 1 },
  hat: { l: hang, r: [0.17, 1.625, 0.15, 1, -0.1, 0.1, -0.35, 0.95, 0.12, -0.75, -0.1, -0.7, 0.45, 0.8] },
  point: { l: hangB, r: [0.24, 1.45, 0.62, 0.7, -0.7, 0, -0.06, 0.05, 1, -0.7, -0.7, 0, 0.35, 0.6] },
  cling: { l: [0.18, 1.34, 0.4, 0.7, -0.8, 0, -0.1, 0.3, 1, 0, -0.9, 0.3, 0.9, 0], r: [0.2, 1.24, 0.38, 0.7, -0.8, 0, -0.1, 0.2, 1, 0, -0.9, 0.3, 0.9, 0], bow: 0.12 },
  hang: { l: [0.15, 1.16, 0.37, 0.8, -0.6, -0.2, -0.15, -0.1, 1, 0, -1, -0.1, 0.95, 0], r: [0.24, 1.15, 0.33, 0.8, -0.6, -0.2, -0.15, -0.1, 1, 0, -1, -0.1, 0.95, 0], bow: 0.12 },
  brace: { l: [0.52, 1.12, 0.16, 0.2, -0.6, -1, 0.7, -0.25, 0.5, 0, -1, 0, 0.12, 0], r: [0.4, 1.1, 0.34, 0.4, -0.7, -0.6, 0.3, -0.1, 1, 0, -1, 0, 0.15, 0], bow: 0.05 },
  sway: { l: [0.42, 1.06, 0.3, 0.4, -0.6, -0.8, 0.3, 0, 1, 0, -1, 0.1, 0.2, 0], r: [0.5, 1.02, 0.1, 0.2, -0.5, -1, 0.7, -0.5, 0.2, -0.2, -1, 0, 0.2, 0], bow: 0.03 },
  wave: { l: hang, r: [0.36, 1.88, 0.06, 1, -0.2, -0.2, 0.05, 1, 0.05, -0.1, 0, 1, 0.06, 0.8] },
  hug: { l: [-0.02, 1.12, 0.225, 1, -0.7, 0, -1, 0.12, -0.1, 0, 0, -1, 0.35, 0.8], r: [-0.04, 1.17, 0.25, 1, -0.7, 0, -1, 0.12, -0.12, 0, 0, -1, 0.35, 0.8] },
  row: { l: [0.17, 1.1, 0.42, 0.8, -0.6, -0.2, -0.1, -0.1, 1, 0, -1, 0, 0.95, 0], r: [0.17, 1.1, 0.42, 0.8, -0.6, -0.2, -0.1, -0.1, 1, 0, -1, 0, 0.95, 0], bow: 0.2 },
  lap: { l: [0.09, 1.0, 0.3, 1, -0.2, -0.6, -0.6, -0.3, 0.8, -0.2, -1, 0, 0.4, 0], r: [0.07, 1.02, 0.32, 1, -0.2, -0.6, -0.6, -0.3, 0.8, -0.2, -1, 0, 0.4, 0] },
};

const { sin, cos, abs, min, max, sqrt, atan2, PI } = Math;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// 3 × 3 matrices, row by row
const mul = (a, b, o) => {
  const a0 = a[0], a1 = a[1], a2 = a[2], a3 = a[3], a4 = a[4], a5 = a[5], a6 = a[6], a7 = a[7], a8 = a[8];
  const b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3], b4 = b[4], b5 = b[5], b6 = b[6], b7 = b[7], b8 = b[8];
  o[0] = a0 * b0 + a1 * b3 + a2 * b6; o[1] = a0 * b1 + a1 * b4 + a2 * b7; o[2] = a0 * b2 + a1 * b5 + a2 * b8;
  o[3] = a3 * b0 + a4 * b3 + a5 * b6; o[4] = a3 * b1 + a4 * b4 + a5 * b7; o[5] = a3 * b2 + a4 * b5 + a5 * b8;
  o[6] = a6 * b0 + a7 * b3 + a8 * b6; o[7] = a6 * b1 + a7 * b4 + a8 * b7; o[8] = a6 * b2 + a7 * b5 + a8 * b8;
  return o;
};
/** Turn by z, then x, then y (yaw last). */
const euler = (x, y, z, o) => {
  const cx = cos(x), sx = sin(x), cy = cos(y), sy = sin(y), cz = cos(z), sz = sin(z);
  o[0] = cy * cz + sy * sx * sz; o[1] = -cy * sz + sy * sx * cz; o[2] = sy * cx;
  o[3] = cx * sz; o[4] = cx * cz; o[5] = -sx;
  o[6] = -sy * cz + cy * sx * sz; o[7] = sy * sz + cy * sx * cz; o[8] = cy * cx;
  return o;
};
const about = (x, y, z, a, o) => {
  const c = cos(a), s = sin(a), t = 1 - c;
  o[0] = t * x * x + c; o[1] = t * x * y - s * z; o[2] = t * x * z + s * y;
  o[3] = t * x * y + s * z; o[4] = t * y * y + c; o[5] = t * y * z - s * x;
  o[6] = t * x * z - s * y; o[7] = t * y * z + s * x; o[8] = t * z * z + c;
  return o;
};
/** Rotation carrying one direction and the side it bends toward onto another. */
const F1 = new Float64Array(9), F2 = new Float64Array(9);
const frame = (ux, uy, uz, px, py, pz, o) => {
  let l = 1 / (sqrt(ux * ux + uy * uy + uz * uz) || 1);
  ux *= l; uy *= l; uz *= l;
  const d = px * ux + py * uy + pz * uz;
  px -= ux * d; py -= uy * d; pz -= uz * d;
  l = sqrt(px * px + py * py + pz * pz);
  if (l < 1e-5) { px = uy; py = uz; pz = ux; l = 1; }
  l = 1 / l; px *= l; py *= l; pz *= l;
  o[0] = ux; o[1] = px; o[2] = uy * pz - uz * py;
  o[3] = uy; o[4] = py; o[5] = uz * px - ux * pz;
  o[6] = uz; o[7] = pz; o[8] = ux * py - uy * px;
  return o;
};
const carry = (rest, ux, uy, uz, px, py, pz, o) => {
  frame(ux, uy, uz, px, py, pz, F1);
  F2[0] = rest[0]; F2[1] = rest[3]; F2[2] = rest[6]; F2[3] = rest[1]; F2[4] = rest[4]; F2[5] = rest[7]; F2[6] = rest[2]; F2[7] = rest[5]; F2[8] = rest[8];
  return mul(F1, F2, o);
};

const m9 = () => new Float64Array(9);
const v3 = () => new Float64Array(3);
const Rp = m9(), Rs = m9(), Rc = m9(), Rn = m9(), Rh = m9(), Rt = m9(), Ru = m9(), Rf = m9(), Rw = m9(), Rg = m9(), Rq = m9(), Rcl = m9(), Rm = m9();
const P = v3(), Q = v3(), S = v3(), E = v3(), W = v3(), T = v3();

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** What the solver needs to know about one figure's proportions. */
export function makeRig(meta) {
  const j = meta.joints;
  const x = meta.extra;
  const flip = (p, s) => [p[0] * s, p[1], p[2]];
  const rig = { J: BONES.map((n) => j[n]), scale: meta.top / REF, top: meta.top, skirt: meta.sex === 'female' };
  const side = (q) => {
    const s = q === 'L' ? 1 : -1; // the right side is solved as a left side in a mirror
    const [cla, arm, fore, hand, fin1, fin2, thumb] = ['cla', 'arm', 'fore', 'hand', 'fin1', 'fin2', 'thumb'].map((n) => flip(j[n + q], s));
    const [index, little, tip] = ['index', 'little', 'tip'].map((n) => flip(x[n + q], s));
    const u = sub(fore, arm), f = sub(hand, fore);
    // The elbow points away from the fold of the arm
    const mid = [0, 1, 2].map((k) => arm[k] + (hand[k] - arm[k]) * (len(u) / (len(u) + len(f))));
    const pole = sub(fore, mid);
    const fd = unit(sub(fin1, hand));
    const palm = unit(cross(fd, unit(sub(index, little))));
    const bend = unit(cross(fd, palm));
    return {
      s, q, cla, arm, fore, hand, fin1, fin2, thumb, a: len(u), b: len(f), palm, bend, fd,
      ru: frame(...u, ...pole, m9()), rf: frame(...f, ...pole, m9()), rh: frame(...fd, ...palm, m9()), tip,
      i: ['cla', 'arm', 'fore', 'hand', 'fin1', 'fin2', 'thumb'].map((n) => B[n + q]),
    };
  };
  const leg = (q) => {
    const thi = j['thi' + q], shin = j['shin' + q], foot = j['foot' + q], ball = x['ball' + q];
    const u = sub(shin, thi), f = sub(foot, shin), d = sub(ball, foot);
    return {
      s: q === 'L' ? 1 : -1, thi, shin, foot, a: len(u), b: len(f), h: foot[1], ball: Math.hypot(d[0], d[2]), ballH: ball[1], yaw: atan2(d[0], d[2]),
      ru: frame(...u, 0, 0, 1, m9()), rf: frame(...f, 0, 0, 1, m9()), i: [B['thi' + q], B['shin' + q], B['foot' + q], B['skTh' + q], B['skSh' + q]],
    };
  };
  rig.arms = [side('L'), side('R')];
  rig.legs = [leg('L'), leg('R')];
  // Standing straight with the feet together the hips are a little higher than in the modelling pose
  const l = rig.legs[0];
  rig.reach = l.a + l.b;
  rig.hipDrop = j.pelvis[1] - l.thi[1];
  rig.hipY = min(l.h + rig.reach * 0.995, j.pelvis[1] + 0.05);
  return rig;
}

/** Everything that decides a pose. Keep one per person and change it as they move. */
export function makePose() {
  return {
    l: STANCES.ease.l.slice(), r: STANCES.ease.r.slice(),
    walk: 0, phase: 0, bow: 0, turn: 0, nod: 0, tilt: 0, jaw: 0, blink: 0, lookX: 0, lookY: 0,
    sit: 0, gx: 0, gz: 0, breath: 0, shift: 0, seed: 0, gesture: 0, time: 0, tumble: 0,
  };
}

let M = null, o0 = 0, J = null;
/** Bone b turns by R about its joint, which has been carried to p. `s` mirrors the right arm back. */
const put = (b, R, r, p, s = 1) => {
  const k = o0 + b * 12;
  if (s > 0) {
    M[k] = R[0]; M[k + 1] = R[1]; M[k + 2] = R[2]; M[k + 3] = p[0] - (R[0] * r[0] + R[1] * r[1] + R[2] * r[2]);
    M[k + 4] = R[3]; M[k + 5] = R[4]; M[k + 6] = R[5]; M[k + 7] = p[1] - (R[3] * r[0] + R[4] * r[1] + R[5] * r[2]);
    M[k + 8] = R[6]; M[k + 9] = R[7]; M[k + 10] = R[8]; M[k + 11] = p[2] - (R[6] * r[0] + R[7] * r[1] + R[8] * r[2]);
  } else {
    M[k] = R[0]; M[k + 1] = -R[1]; M[k + 2] = -R[2]; M[k + 3] = -(p[0] - (R[0] * r[0] + R[1] * r[1] + R[2] * r[2]));
    M[k + 4] = -R[3]; M[k + 5] = R[4]; M[k + 6] = R[5]; M[k + 7] = p[1] - (R[3] * r[0] + R[4] * r[1] + R[5] * r[2]);
    M[k + 8] = -R[6]; M[k + 9] = R[7]; M[k + 10] = R[8]; M[k + 11] = p[2] - (R[6] * r[0] + R[7] * r[1] + R[8] * r[2]);
  }
};
const at = (b, r, o) => {
  const k = o0 + b * 12;
  o[0] = M[k] * r[0] + M[k + 1] * r[1] + M[k + 2] * r[2] + M[k + 3];
  o[1] = M[k + 4] * r[0] + M[k + 5] * r[1] + M[k + 6] * r[2] + M[k + 7];
  o[2] = M[k + 8] * r[0] + M[k + 9] * r[1] + M[k + 10] * r[2] + M[k + 11];
  return o;
};
/** Knee or elbow for a limb from s to t: sets E and pulls t in to what can be reached. */
const twoBone = (s, t, a, b, px, py, pz) => {
  let dx = t[0] - s[0], dy = t[1] - s[1], dz = t[2] - s[2];
  let d = sqrt(dx * dx + dy * dy + dz * dz) || 1e-4;
  const most = (a + b) * 0.9985, least = abs(a - b) + 0.03;
  const c = clamp(d, least, most);
  dx /= d; dy /= d; dz /= d;
  if (c !== d) { t[0] = s[0] + dx * c; t[1] = s[1] + dy * c; t[2] = s[2] + dz * c; d = c; }
  const k = (a * a - b * b + d * d) / (2 * d);
  const h = sqrt(max(0, a * a - k * k));
  const e = px * dx + py * dy + pz * dz;
  px -= dx * e; py -= dy * e; pz -= dz * e;
  const l = h / (sqrt(px * px + py * py + pz * pz) || 1);
  E[0] = s[0] + dx * k + px * l; E[1] = s[1] + dy * k + py * l; E[2] = s[2] + dz * k + pz * l;
};

/**
 * One foot through a step. `u` runs 0..1 from heel strike to the next: the foot is on the deck for the first
 * 62 %, sliding back exactly as fast as the body goes forward, rolls up over the ball and swings through.
 * Gives fore-and-aft place and height of the ankle, and the tilt of the foot (toes down positive).
 */
const F = { z: 0, y: 0, tip: 0 };
const footAt = (u, L, leg) => {
  const ON = 0.62;
  const front = L * 0.27;
  const roll = (tip, zc) => {
    // Ankle above a heel or ball that stays put
    const pivotFwd = tip > 0 ? leg.ball : -0.05;
    const r = Math.hypot(pivotFwd, leg.h), a = atan2(leg.h, -pivotFwd);
    F.z = zc + pivotFwd + cos(a - tip) * r; F.y = sin(a - tip) * r; F.tip = tip;
  };
  if (u < ON) {
    const z = front - L * u;
    const tip = -0.3 * (1 - ease(0, 0.1, u)) + 0.78 * ease(0.36, ON, u) ** 1.4;
    roll(tip, z);
  } else {
    const t = (u - ON) / (1 - ON);
    roll(0.78, front - L * ON);
    const z0 = F.z, y0 = F.y;
    roll(-0.3, front);
    const z1 = F.z, y1 = F.y;
    const e = t * t * (3 - 2 * t);
    F.z = mix(z0, z1, 0.75 * e + 0.25 * t);
    F.y = mix(y0, y1, e) + 0.055 * sin(PI * t) * (1 - 0.35 * t);
    F.tip = mix(0.78, -0.3, ease(0, 0.85, t));
  }
};

const FEET = [v3(), v3()], TIP = [0, 0];

/** Works out all the bones for one person and writes them as 3 × 4 matrices, row by row. */
export function solve(rig, p, out, offset = 0, detail = 2) {
  M = out; o0 = offset; J = rig.J;
  const k = rig.scale;
  const w = p.walk, idle = 1 - w, sit = p.sit;
  const ph = p.phase / (2 * PI);
  const t = p.time, sd = p.seed * 40;
  const L = strideOf(rig);

  // --- Feet, then hips -------------------------------------------------------------------------------
  const lean = p.shift; // weight on the left (+) or right (−) leg
  let low = 0;
  for (let i = 0; i < 2; i++) {
    const leg = rig.legs[i], f = FEET[i], s = leg.s;
    let u = ph + (i ? 0.5 : 0);
    u -= Math.floor(u);
    footAt(u, L, leg);
    const rest = s * lean < 0 ? abs(lean) : 0; // the easy leg stands out and forward
    const sx = s * (0.088 + 0.035 * rest) * k;
    const sz = (0.075 * rest - 0.02 * (1 - rest) + 0.02 * s * sin(sd)) * k;
    f[0] = mix(sx, s * 0.062 * k, w);
    f[1] = mix(leg.h, F.y, w);
    f[2] = mix(sz, F.z, w);
    TIP[i] = F.tip * w;
    if (p.tumble) {
      const q = p.tumble;
      f[0] += s * q * (0.10 + 0.06 * sin(t * 3.1 + sd + i * 2));
      f[1] += q * (0.24 + 0.14 * sin(t * 4.3 + sd * 1.3 + i * 3));
      f[2] += q * (0.10 + 0.24 * sin(t * 3.7 + sd + i * 2.6));
      TIP[i] += q * 0.5;
    }
    const g = -(p.gx * f[0] + p.gz * f[2]);
    f[1] += clamp(g, -0.3, 0.35);
    low = min(low, clamp(g, -0.3, 0.35));
  }
  const step = 2 * PI * ph * 2;
  let hx = lean * 0.034 * k * idle + sin(2 * PI * (ph - 0.06)) * 0.022 * k * w;
  let hy = rig.hipY - 0.006 * k + low * 0.85 - w * 0.022 * k + cos(step - 1.2 * PI) * 0.017 * k * w - abs(lean) * 0.006;
  const hz = (0.012 * sin(t * 0.37 + sd) * idle * 0.4 - 0.01) * k;
  if (sit) hy = mix(hy, J[0][1], sit);
  P[0] = hx; P[1] = hy; P[2] = hz + J[0][2] * 0.5;
  euler(-0.02 + 0.03 * w, cos(2 * PI * ph) * -0.085 * w, lean * 0.045 * idle + cos(2 * PI * (ph - 0.12)) * -0.035 * w, Rp);
  put(0, Rp, J[0], P);

  // --- Spine, neck and head ----------------------------------------------------------------------------
  const br = sin(t * (1.25 + 0.3 * sin(sd)) + sd);
  const wag = sin(t * 0.41 + sd * 1.7) * 0.5 + sin(t * 0.23 + sd) * 0.5;
  euler(0.02 + p.bow * 0.55 + 0.03 * w, p.turn * 0.12 + cos(2 * PI * ph) * 0.05 * w + wag * 0.02 * idle, -lean * 0.05 * idle + cos(2 * PI * (ph - 0.12)) * 0.03 * w, Rt);
  mul(Rp, Rt, Rs); put(1, Rs, J[1], at(0, J[1], Q));
  euler(-0.015 + p.bow * 0.45 + br * 0.008, p.turn * 0.16 + cos(2 * PI * ph) * 0.11 * w + wag * 0.025 * idle, -lean * 0.02 * idle, Rt);
  mul(Rs, Rt, Rc); put(2, Rc, J[2], at(1, J[2], Q));
  // The head stays level and looks where it is told while the body moves under it
  const steady = cos(2 * PI * ph) * -0.07 * w;
  euler(0.03 - p.bow * 0.35 + p.nod * 0.4, p.turn * 0.3 + steady * 0.5, p.tilt * 0.4, Rt);
  mul(Rc, Rt, Rn); put(3, Rn, J[3], at(2, J[3], Q));
  euler(-0.03 - p.bow * 0.35 + p.nod * 0.6 - 0.012 * cos(step) * w, p.turn * 0.42 + steady * 0.5, p.tilt * 0.6 + wag * 0.02, Rt);
  mul(Rn, Rt, Rh); put(4, Rh, J[4], at(3, J[4], Q));
  if (detail > 1) {
    euler(p.jaw, 0, 0, Rt); mul(Rh, Rt, Rq); put(5, Rq, J[5], at(4, J[5], Q));
    euler(-p.lookY, p.lookX, 0, Rt); mul(Rh, Rt, Rq); put(6, Rq, J[6], at(4, J[6], Q)); put(7, Rq, J[7], at(4, J[7], Q));
    euler(p.blink * 0.62 + max(0, -p.lookY) * 0.4, 0, 0, Rt); mul(Rh, Rt, Rq); put(8, Rq, J[8], at(4, J[8], Q));
  } else for (let b = 5; b < 9; b++) put(b, Rh, J[b], at(4, J[b], Q));

  // --- Arms -----------------------------------------------------------------------------------------------
  for (let i = 0; i < 2; i++) {
    const a = rig.arms[i], s = a.s, h = i ? p.r : p.l;
    // Everything below is on the left; the right arm is worked out in a mirror
    if (s > 0) Rm.set(Rc);
    else { Rm[0] = Rc[0]; Rm[1] = -Rc[1]; Rm[2] = -Rc[2]; Rm[3] = -Rc[3]; Rm[4] = Rc[4]; Rm[5] = Rc[5]; Rm[6] = -Rc[6]; Rm[7] = Rc[7]; Rm[8] = Rc[8]; }
    const high = ease(1.3, 1.85, h[1]);
    euler(0, -0.10 * ease(0.25, 0.5, h[2]), 0.42 * high + br * 0.006 - 0.05, Rt);
    mul(Rm, Rt, Rcl);
    at(2, J[a.i[0]], Q); Q[0] *= s;
    put(a.i[0], Rcl, a.cla, Q, s);
    S[0] = Q[0] + Rcl[0] * (a.arm[0] - a.cla[0]) + Rcl[1] * (a.arm[1] - a.cla[1]) + Rcl[2] * (a.arm[2] - a.cla[2]);
    S[1] = Q[1] + Rcl[3] * (a.arm[0] - a.cla[0]) + Rcl[4] * (a.arm[1] - a.cla[1]) + Rcl[5] * (a.arm[2] - a.cla[2]);
    S[2] = Q[2] + Rcl[6] * (a.arm[0] - a.cla[0]) + Rcl[7] * (a.arm[1] - a.cla[1]) + Rcl[8] * (a.arm[2] - a.cla[2]);
    // The hand's place goes with the chest, less so the further the body bows toward a rail
    const keep = mix(1, h[13], w);
    let x = h[0] * k, y = h[1] * k, z = h[2] * k;
    let fx = h[6], fy = h[7], fz = h[8], nx = h[9], ny = h[10], nz = h[11], ex = h[3], ey = h[4], ez = h[5];
    if (p.gesture && i) {
      const g = p.gesture;
      x += g * 0.035 * sin(t * 2.3 + sd); y += g * 0.05 * sin(t * 3.1 + sd * 2); z += g * 0.03 * sin(t * 1.9 + sd);
      ny += g * 0.4 * sin(t * 2.7 + sd); fy += g * 0.25 * sin(t * 3.3 + sd);
    }
    const drift = 0.006 * k * idle;
    x += drift * sin(t * 0.71 + sd + i * 2); z += drift * sin(t * 0.53 + sd + i);
    y += br * 0.004;
    x += s * P[0]; y += (hy - rig.hipY) * (1 - ease(0.14, 0.3, h[2]) * 0.8);
    if (keep < 1) {
      // Free arms swing against the legs from the shoulder, elbow bending as they come forward
      const sw = -s * cos(2 * PI * ph + 0.25);
      const th = 0.05 + 0.36 * sw, el = 0.24 + 0.2 * max(0, sw);
      const wx = S[0] + 0.045 * k - 0.02 * k * max(0, sw);
      const wy = S[1] - a.a * cos(th) - a.b * cos(th + el), wz = S[2] + a.a * sin(th) + a.b * sin(th + el);
      x = mix(wx, x, keep); y = mix(wy, y, keep); z = mix(wz, z, keep);
      fx = mix(-0.05, fx, keep); fy = mix(-cos(th + el + 0.1), fy, keep); fz = mix(sin(th + el + 0.1), fz, keep);
      nx = mix(-0.92, nx, keep); ny = mix(0, ny, keep); nz = mix(-0.35, nz, keep);
      ex = mix(0.2, ex, keep); ey = mix(0, ey, keep); ez = mix(-1, ez, keep);
    }
    if (p.tumble) {
      const q = p.tumble;
      x += q * (0.16 + 0.14 * sin(t * 4.1 + sd + i * 2.2)); y += q * 0.2 * sin(t * 4.7 + sd * 1.4 + i * 1.3); z += q * 0.16 * sin(t * 3.6 + sd + i * 4);
    }
    T[0] = x; T[1] = y; T[2] = z;
    twoBone(S, T, a.a, a.b, ex, ey, ez);
    carry(a.ru, E[0] - S[0], E[1] - S[1], E[2] - S[2], ex, ey, ez, Ru);
    put(a.i[1], Ru, a.arm, S, s);
    const lx = T[0] - E[0], ly = T[1] - E[1], lz = T[2] - E[2];
    carry(a.rf, lx, ly, lz, ex, ey, ez, Rf);
    carry(a.rh, fx, fy, fz, nx, ny, nz, Rw);
    // Half of the turn of the wrist happens along the forearm, as the two bones there cross
    const il = 1 / a.b, dx = lx * il, dy = ly * il, dz = lz * il;
    let ax = Rf[0] * a.palm[0] + Rf[1] * a.palm[1] + Rf[2] * a.palm[2], ay = Rf[3] * a.palm[0] + Rf[4] * a.palm[1] + Rf[5] * a.palm[2], az = Rf[6] * a.palm[0] + Rf[7] * a.palm[1] + Rf[8] * a.palm[2];
    let bx = Rw[0] * a.palm[0] + Rw[1] * a.palm[1] + Rw[2] * a.palm[2], by = Rw[3] * a.palm[0] + Rw[4] * a.palm[1] + Rw[5] * a.palm[2], bz = Rw[6] * a.palm[0] + Rw[7] * a.palm[1] + Rw[8] * a.palm[2];
    const sn = dx * (ay * bz - az * by) + dy * (az * bx - ax * bz) + dz * (ax * by - ay * bx);
    const ad = ax * dx + ay * dy + az * dz, bd = bx * dx + by * dy + bz * dz;
    const tw = atan2(sn, ax * bx + ay * by + az * bz - ad * bd);
    about(dx, dy, dz, tw * 0.5, Rt); mul(Rt, Rf, Rg);
    put(a.i[2], Rg, a.fore, E, s);
    put(a.i[3], Rw, a.hand, T, s);
    const curl = h[12];
    const hop = (R, from, rest, o) => {
      const vx = rest[0] - from[0], vy = rest[1] - from[1], vz = rest[2] - from[2];
      o[0] += R[0] * vx + R[1] * vy + R[2] * vz; o[1] += R[3] * vx + R[4] * vy + R[5] * vz; o[2] += R[6] * vx + R[7] * vy + R[8] * vz;
      return o;
    };
    if (detail > 0) {
      W.set(T); hop(Rw, a.hand, a.fin1, W);
      about(a.bend[0], a.bend[1], a.bend[2], curl * 1.15 - 0.1, Rt); mul(Rw, Rt, Rq); put(a.i[4], Rq, a.fin1, W, s);
      hop(Rq, a.fin1, a.fin2, W);
      about(a.bend[0], a.bend[1], a.bend[2], curl * 1.5 - 0.08, Rt); mul(Rq, Rt, Rg); put(a.i[5], Rg, a.fin2, W, s);
      W.set(T); hop(Rw, a.hand, a.thumb, W);
      about(a.bend[0], a.bend[1], a.bend[2], curl * 0.5, Rt); mul(Rw, Rt, Rq); put(a.i[6], Rq, a.thumb, W, s);
    } else for (let f = 4; f < 7; f++) { W.set(T); hop(Rw, a.hand, [a.fin1, a.fin2, a.thumb][f - 4], W); put(a.i[f], Rw, [a.fin1, a.fin2, a.thumb][f - 4], W, s); }
  }

  // --- Legs, and the skirts and coat tails that follow them ---------------------------------------------------
  for (let i = 0; i < 2; i++) {
    const leg = rig.legs[i], s = leg.s, f = FEET[i];
    at(0, leg.thi, S);
    T[0] = f[0]; T[1] = f[1]; T[2] = f[2];
    if (sit) {
      const g = leg.a * 0.99;
      T[0] = mix(T[0], S[0] + s * 0.01, sit); T[1] = mix(T[1], S[1] - leg.b * 0.97, sit); T[2] = mix(T[2], S[2] + g + 0.03, sit);
    }
    const out_ = 0.14 + 0.08 * (s * lean < 0 ? abs(lean) : 0) * idle;
    twoBone(S, T, leg.a, leg.b, s * out_ * 0.8, sit * 0.6, 1);
    carry(leg.ru, E[0] - S[0], E[1] - S[1], E[2] - S[2], s * out_ * 0.8, sit * 0.6, 1, Ru);
    put(leg.i[0], Ru, leg.thi, S);
    carry(leg.rf, T[0] - E[0], T[1] - E[1], T[2] - E[2], s * out_ * 0.8, sit * 0.6, 1, Rf);
    put(leg.i[1], Rf, leg.shin, E);
    euler(TIP[i], s * out_ * mix(1, 0.6, w) - leg.yaw, 0, Rt);
    if (p.gx || p.gz) { const gl = sqrt(p.gx * p.gx + p.gz * p.gz); about(p.gz / (gl || 1), 0, -p.gx / (gl || 1), min(0.7, atan2(gl, 1)) * (1 - p.tumble), Rq); mul(Rq, Rt, Rg); put(leg.i[2], Rg, leg.foot, T); } else put(leg.i[2], Rt, leg.foot, T);
    const flex = atan2(E[2] - S[2], S[1] - E[1]), knee = atan2(T[2] - E[2], E[1] - T[1]);
    const soft = mix(rig.skirt ? 0.86 : 0.62, 1, sit);
    euler(-flex * soft, 0, clamp((E[0] - S[0] - (s * 0.01)) * 0.8, -0.3, 0.3) * 0.5, Rt);
    put(leg.i[3], Rt, leg.thi, S);
    at(leg.i[3], leg.shin, W);
    euler(-(sit ? mix(knee * 0.5, knee, sit) : clamp(rig.skirt ? knee * 0.8 : knee * 0.42 + flex * 0.12, -0.6, 0.6)), 0, 0, Rq);
    put(leg.i[4], Rq, leg.shin, W);
  }
  return out;
}
