import * as THREE from 'three';

/**
 * Company for the ship. Gulls ride the air she pushes up and wheel over her wake, looking for what
 * the screws turn up. Now and then a pod of dolphins falls in at the bow, where the pressure of the
 * stem carries them along, and leaves again when she slows or outruns them.
 */
const GULLS = 16;
const DOLPHINS = 6;
const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const ONE = new THREE.Vector3(1, 1, 1);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Skins a run of rings: each is [x, y, half width, half height, colour above, colour below]. */
function loft(coarse, sides = 10, between = 3) {
  // Fill in between the rings given, along smooth curves
  const rings = [];
  for (let i = 0; i < coarse.length - 1; i++) {
    const at = (k) => coarse[clamp(k, 0, coarse.length - 1)];
    for (let n = 0; n < between; n++) {
      const t = n / between;
      const curve = [0, 1, 2, 3].map((j) => {
        const [a, b, c, d] = [at(i - 1)[j], at(i)[j], at(i + 1)[j], at(i + 2)[j]];
        const v = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        return j > 1 ? Math.max(0.002, v) : v;
      });
      const mix = (j) => new THREE.Color(at(i)[j]).lerp(new THREE.Color(at(i + 1)[j]), t);
      rings.push([...curve, mix(4), mix(5)]);
    }
  }
  rings.push(coarse[coarse.length - 1]);
  const pos = [];
  const col = [];
  const idx = [];
  const hi = new THREE.Color();
  const lo = new THREE.Color();
  rings.forEach(([x, y, w, h, top, under], i) => {
    hi.set(top);
    lo.set(under);
    for (let k = 0; k < sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      pos.push(x, y + Math.cos(a) * h, Math.sin(a) * w);
      const c = Math.cos(a) > -0.15 ? hi : lo;
      col.push(c.r, c.g, c.b);
      if (i) {
        const p = (i - 1) * sides;
        const q = i * sides;
        const n = (k + 1) % sides;
        idx.push(p + k, q + k, p + n, q + k, q + n, p + n);
      }
    }
  });
  return { pos, col, idx };
}

function plate(points, faces, colour) {
  const pos = [];
  const col = [];
  const c = new THREE.Color();
  points.forEach((p, i) => {
    pos.push(...p);
    c.set(Array.isArray(colour) ? colour[i] : colour);
    col.push(c.r, c.g, c.b);
  });
  return { pos, col, idx: faces.flat() };
}

/** `joint` says how far out along a wing, or back along a tail, each point is. */
function build(parts) {
  const pos = [];
  const col = [];
  const idx = [];
  const joint = [];
  for (const { part, at } of parts) {
    const base = pos.length / 3;
    pos.push(...part.pos);
    col.push(...part.col);
    idx.push(...part.idx.map((i) => i + base));
    for (let i = 0; i < part.pos.length; i += 3) joint.push(at(part.pos[i], part.pos[i + 1], part.pos[i + 2]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aJoint', new THREE.Float32BufferAttribute(joint, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function gullGeometry() {
  const W = 0xf1efe9;
  const body = loft([
    [0.33, 0.015, 0.004, 0.004, 0xd9a13a, 0xd9a13a],
    [0.27, 0.02, 0.012, 0.014, 0xe0b04a, 0xd9a13a],
    [0.24, 0.025, 0.034, 0.036, W, W],
    [0.19, 0.03, 0.045, 0.047, W, W],
    [0.13, 0.015, 0.05, 0.052, W, W],
    [0.03, 0, 0.072, 0.07, 0xb9bfc4, W],
    [-0.08, 0, 0.066, 0.06, 0xaeb5bb, W],
    [-0.18, 0.005, 0.04, 0.032, 0xd5d8da, W],
    [-0.25, 0.01, 0.05, 0.010, W, W],
    [-0.36, 0.01, 0.075, 0.004, W, W],
  ]);
  const parts = [{ part: body, at: () => 0 }];
  for (const s of [-1, 1]) {
    // Root to elbow to wrist to tip: narrow, swept, dark at the end
    const span = [[0.03, 0.11, -0.09], [0.30, 0.15, -0.07], [0.47, 0.13, -0.06], [0.62, 0.06, -0.09], [0.71, -0.06, -0.12]];
    const pts = [];
    const colours = [];
    span.forEach(([z, lead, trail], i) => {
      pts.push([lead, 0.03, z * s], [trail, 0.018, z * s]);
      const c = i < 3 ? 0xa9b0b7 : i === 3 ? 0x6d7278 : 0x1d1e20;
      colours.push(i < 2 ? 0xb4babf : c, i < 3 ? 0xd9dcde : c);
    });
    const faces = [];
    for (let i = 0; i < span.length - 1; i++) faces.push([i * 2, i * 2 + 2, i * 2 + 1], [i * 2 + 1, i * 2 + 2, i * 2 + 3]);
    parts.push({ part: plate(pts, faces, colours), at: (x, y, z) => z });
  }
  return build(parts);
}

function dolphinGeometry() {
  // A common dolphin: dark cape, pale belly, long beak
  const D = 0x27313b;
  const M_ = 0x4d5b66;
  const B = 0xc9cdc8;
  const body = loft([
    [1.18, -0.05, 0.012, 0.012, D, M_], [1.08, -0.05, 0.035, 0.028, D, B], [0.96, -0.04, 0.048, 0.042, D, B],
    [0.88, 0.0, 0.10, 0.105, D, B], [0.70, 0.02, 0.165, 0.175, D, B], [0.42, 0.02, 0.215, 0.225, D, B],
    [0.10, 0.02, 0.225, 0.24, D, B], [-0.25, 0.02, 0.185, 0.205, D, B], [-0.58, 0.02, 0.115, 0.145, D, M_],
    [-0.86, 0.02, 0.055, 0.085, D, M_], [-1.05, 0.02, 0.028, 0.045, D, D], [-1.12, 0.02, 0.02, 0.02, D, D],
  ], 18, 4);
  const two = (f) => [...f, ...f.map(([a, b, c]) => [a, c, b])];
  const fin = plate([[0.06, 0.23, 0], [-0.24, 0.20, 0], [-0.20, 0.46, 0], [-0.10, 0.40, 0]], two([[0, 1, 3], [1, 2, 3]]), D);
  const parts = [{ part: body, at: (x) => x }, { part: fin, at: (x) => x }];
  for (const s of [-1, 1]) {
    parts.push({ part: plate([[-1.0, 0.02, 0], [-1.13, 0.02, 0.03 * s], [-1.30, 0.02, 0.30 * s], [-1.16, 0.02, 0.21 * s]], two([[0, 1, 3], [1, 2, 3]]), D), at: (x) => x });
    parts.push({ part: plate([[0.52, -0.10, 0.17 * s], [0.34, -0.12, 0.17 * s], [0.20, -0.26, 0.40 * s], [0.34, -0.22, 0.35 * s]], two([[0, 1, 3], [1, 2, 3]]), D), at: (x) => x });
  }
  return build(parts);
}

function crowd(geometry, count, material, bend) {
  const pose = new THREE.InstancedBufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aPose', pose);
  const patch = (shader) => {
    shader.vertexShader = `attribute float aJoint;\nattribute vec2 aPose;\n${shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${bend}`)}`;
  };
  material.onBeforeCompile = patch;
  // Both animals patch the same kind of material, so tell three.js the shaders differ
  material.customProgramCacheKey = () => bend;
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.userData.pose = pose;
  return mesh;
}

export class Wildlife {
  constructor(scene) {
    this.gulls = crowd(
      gullGeometry(),
      GULLS,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }),
      /* glsl */ `
        // The arm beats from the shoulder and the hand follows late, bending at the wrist
        float out_ = abs(aJoint);
        float arm = min(out_, 0.36), hand = max(out_ - 0.36, 0.0);
        float a1 = aPose.x, a2 = aPose.y;
        float lift = sin(a1) * arm + sin(a2) * hand;
        float wide = cos(a1) * arm + cos(a2) * hand;
        if (out_ > 0.0) { transformed.y += lift; transformed.z = sign(aJoint) * wide; }`
    );
    this.dolphins = crowd(
      dolphinGeometry(),
      DOLPHINS,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.16, metalness: 0.0, side: THREE.DoubleSide, envMapIntensity: 1.2 }),
      /* glsl */ `
        // The back arches through the leap, and the tail beats up and down
        float b_ = aJoint;
        transformed.y -= aPose.x * b_ * b_ * 0.17;
        transformed.y += aPose.y * smoothstep(0.1, 1.3, -b_) * 0.22;`
    );
    scene.add(this.gulls, this.dolphins);
    this.dolphins.visible = false;
    this.birds = Array.from({ length: GULLS }, (_, i) => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      a: i * 2.399,
      beat: Math.random() * 6,
      flap: 0,
      bank: 0,
      size: 0.95 + 0.25 * Math.random(),
      own: Math.random(),
      placed: false,
    }));
    this.pod = Array.from({ length: DOLPHINS }, (_, i) => ({
      side: i % 2 ? 1 : -1,
      ahead: 5 + (i >> 1) * 6.5 + Math.random() * 3,
      out: 5.5 + (i >> 1) * 2.4 + Math.random() * 2,
      wait: i * 0.9 + Math.random(),
      t: -1,
      long: 1.1,
      wet: false,
      size: 0.95 + 0.2 * Math.random(),
      from: new THREE.Vector3(),
    }));
    this.steady = 0;
    this.podHere = 0;
  }

  shiftX(dx) {
    for (const b of this.birds) b.p.x += dx;
    for (const d of this.pod) d.from.x += dx;
  }

  /** `splash(x, y, z, vx, vz, size)` is called where a dolphin breaks the surface. */
  update(dt, time, shipPos, yaw, shipVel, wind, night, sailing, seaAt, splash) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const world = (out, x, y, z) => out.set(shipPos.x + x * c + z * s, y, shipPos.z - x * s + z * c);
    const day = night < 0.45;
    this.gulls.visible = day;
    if (day) this._fly(dt, time, world, shipVel, wind);
    this._leap(dt, world, c, s, shipVel, day && sailing, seaAt, splash);
  }

  _fly(dt, time, world, shipVel, wind) {
    const pose = this.gulls.userData.pose.array;
    this.birds.forEach((b, i) => {
      // Each has a beat of its own over the quarter and the wake, wandering slowly
      const w = time * (0.16 + 0.10 * b.own) * (i % 2 ? 1 : -1) + b.a;
      const wide = 26 + 34 * b.own + 12 * Math.sin(time * 0.11 + i);
      const aft = -118 - 46 * ((i * 0.37) % 1) - 22 * Math.sin(time * 0.07 + i * 1.9);
      const goal = world(V1, aft + Math.cos(w) * wide * 1.2, 15 + 24 * b.own + 6 * Math.sin(time * 0.23 + i * 2.7), Math.sin(w) * wide);
      if (!b.placed || b.p.distanceToSquared(goal) > 90000) {
        b.p.copy(goal);
        b.v.copy(shipVel);
        b.placed = true;
      }
      // Steer for it through moving air: a gull has to keep flying even beside a ship at rest
      const air = V2.copy(b.v).sub(wind);
      const want = goal.sub(b.p).multiplyScalar(0.55).add(shipVel);
      const pull = want.sub(b.v).multiplyScalar(0.9);
      if (pull.length() > 9) pull.setLength(9);
      const px = pull.x;
      const pz = pull.z;
      const climb = pull.y;
      b.v.addScaledVector(pull, dt);
      const sp = Math.max(0.1, Math.hypot(air.x, air.z));
      if (sp < 6.5) {
        b.v.x += (air.x / sp) * (6.5 - sp) * dt * 2;
        b.v.z += (air.z / sp) * (6.5 - sp) * dt * 2;
      }
      b.p.addScaledVector(b.v, dt);
      // Banks into the turn, beats its wings to climb and holds them still to glide
      const side = (px * -air.z + pz * air.x) / sp;
      b.bank += (clamp(Math.atan2(side, 9.8) * 1.3, -1.0, 1.0) - b.bank) * (1 - Math.exp(-dt * 3));
      const work = clamp(0.25 + climb * 0.22 + (Math.sin(time * 0.31 + i * 2.2) > 0.35 ? 0.7 : 0), 0, 1);
      b.flap += (work - b.flap) * (1 - Math.exp(-dt * 2.5));
      b.beat += dt * (15 + 5 * b.own);
      pose[i * 2] = 0.14 + Math.sin(b.beat) * 0.62 * b.flap;
      pose[i * 2 + 1] = -0.10 + Math.sin(b.beat - 0.9) * 0.85 * b.flap;
      E.set(b.bank, Math.atan2(-air.z, air.x), clamp(b.v.y / 14, -0.5, 0.5), 'YZX');
      this.gulls.setMatrixAt(i, M.compose(b.p, Q.setFromEuler(E), V2.setScalar(b.size)));
    });
    this.gulls.instanceMatrix.needsUpdate = true;
    this.gulls.userData.pose.needsUpdate = true;
  }

  _leap(dt, world, c, s, shipVel, able, seaAt, splash) {
    const ahead = shipVel.x * c - shipVel.z * s;
    // They like a ship going well but not flat out, and take a while to find her
    const good = able && ahead > 6 && ahead < 16.5;
    this.steady = good ? this.steady + dt : Math.max(0, this.steady - dt * 4);
    const cycle = this.steady % 150;
    this.podHere = good && cycle > 18 && cycle < 95 ? 1 : 0;
    let any = false;
    const pose = this.dolphins.userData.pose.array;
    this.pod.forEach((d, i) => {
      if (d.t < 0) {
        d.wait -= dt;
        if (this.podHere && d.wait <= 0) {
          d.t = 0;
          d.wet = false;
          d.long = 0.95 + 0.35 * Math.random();
          d.v = ahead + 0.6 + Math.random();
          d.c = c; d.s = s;
          d.drift = d.side * (0.3 + 0.5 * Math.random());
          world(d.from, 134 + d.ahead + (Math.random() - 0.5) * 3, 0, d.side * d.out);
          splash(d.from.x, seaAt(d.from.x, d.from.z), d.from.z, d.v * c * 0.35, -d.v * s * 0.35, 0.6);
        }
      }
      if (d.t < 0) {
        this.dolphins.setMatrixAt(i, M.makeScale(0, 0, 0));
        return;
      }
      any = true;
      d.t += dt;
      const u = d.t / d.long;
      const vy = 4.905 * d.long;
      const x = d.v * d.t;
      const z = d.drift * d.t;
      const px = d.from.x + x * d.c + z * d.s;
      const pz = d.from.z - x * d.s + z * d.c;
      const y = vy * d.t - 4.905 * d.t * d.t - 0.35;
      const sea = seaAt(px, pz);
      const pitch = Math.atan2(vy - 9.81 * d.t, d.v);
      E.set(d.side * 0.25 * Math.sin(u * 3), Math.atan2(d.s, d.c), pitch * 1.25, 'YZX');
      this.dolphins.setMatrixAt(i, M.compose(V1.set(px, sea + y, pz), Q.setFromEuler(E), V2.setScalar(d.size)));
      pose[i * 2] = 0.55 * Math.sin(Math.min(1, u) * Math.PI);
      pose[i * 2 + 1] = Math.sin(u * 9 + i) * 0.7;
      if (!d.wet && u > 0.96) {
        d.wet = true;
        splash(px + d.c * 0.8, sea, pz - d.s * 0.8, d.v * d.c * 0.4, -d.v * d.s * 0.4, 1);
      }
      if (u > 1.32) {
        d.t = -1;
        d.wait = 0.9 + Math.random() * 2.6;
      }
    });
    this.dolphins.visible = any;
    if (any) {
      this.dolphins.instanceMatrix.needsUpdate = true;
      this.dolphins.userData.pose.needsUpdate = true;
    }
  }
}
