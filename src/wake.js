import * as THREE from 'three';

/**
 * The wake as a record of where the ship has been.
 *
 * As she goes, she drops marks on the sea: where she was, how fast, how hard the screws were
 * turning. From those marks the whole wake is drawn afresh every frame, seen from straight above,
 * into a picture the ocean reads: the white road from the screws stays where it was laid, however
 * she has steered since, and her waves are placed by how such waves really travel. Those that make
 * the arms run out at 35 degrees from her track at the speed of their group, the ones astern
 * follow at half her speed, and both are longer the faster she went when she made them.
 */

const SIZE = 2048;
export const WAKE_SPAN = 1800; // metres of sea across the picture
const LIFE = 95;
const MAX_MARKS = 420;
const G = 9.81;
const CUSP = (35.264 * Math.PI) / 180;
const COS = Math.cos(CUSP);
const COS2 = COS ** 2;

const STRIPS = 4; // screw race, port arm, starboard arm, following waves
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Wake {
  constructor(renderer, foamTexture) {
    this.renderer = renderer;
    this.marks = [];
    this.lastX = null;
    this.travel = 0;
    this.strength = 1;
    this.speed = 0;
    this.churn = 0;
    this.back = 0; // 1 when the screws are driving astern

    this.rt = new THREE.WebGLRenderTarget(SIZE, SIZE, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    /** x, z of the middle of the picture, and its width */
    this.frame = new THREE.Vector3(0, 0, WAKE_SPAN);

    const verts = (MAX_MARKS + 1) * 2 * STRIPS + 4;
    this.geom = new THREE.BufferGeometry();
    const attr = (name, n) => {
      const a = new THREE.BufferAttribute(new Float32Array(verts * n), n).setUsage(THREE.DynamicDrawUsage);
      this.geom.setAttribute(name, a);
      return a;
    };
    this.pos = attr('position', 3); // x, z from the middle of the picture, and which strip
    this.a = attr('aA', 4);
    this.b = attr('aB', 2);
    this.index = new THREE.BufferAttribute(new Uint16Array((MAX_MARKS * STRIPS + 1) * 6), 1).setUsage(THREE.DynamicDrawUsage);
    this.geom.setIndex(this.index);

    this.uniforms = {
      uFoamTex: { value: foamTexture },
      uMid: { value: new THREE.Vector2() },
      uTime: { value: 0 },
    };
    const mesh = new THREE.Mesh(
      this.geom,
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        side: THREE.DoubleSide,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        // Where the wake crosses itself, foam lies over foam but waves add up
        blending: THREE.CustomBlending,
        blendEquation: THREE.MaxEquation,
        blendEquationAlpha: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneFactor,
        blendSrcAlpha: THREE.OneFactor,
        blendDstAlpha: THREE.OneFactor,
        vertexShader: /* glsl */ `
          attribute vec4 aA;
          attribute vec2 aB;
          varying vec4 vA;
          varying vec2 vB;
          varying vec2 vAt;
          varying float vStrip;
          void main() {
            vA = aA; vB = aB; vAt = position.xy; vStrip = position.z;
            gl_Position = vec4(position.xy / ${(WAKE_SPAN / 2).toFixed(1)}, 0.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uFoamTex;
          uniform vec2 uMid;
          uniform float uTime;
          varying vec4 vA;
          varying vec2 vB;
          varying vec2 vAt;
          varying float vStrip;

          // Water waves are peaked on top and long in the hollow
          float wave(float a) { return cos(a) + 0.24 * cos(2.0 * a) - 0.10; }
          float fbm(vec2 p) { return clamp((texture2D(uFoamTex, p * 0.125).b - 0.5) * 1.35 + 0.5, 0.0, 1.0); }

          void main() {
            vec2 xz = vAt + uMid;
            gl_FragColor = vec4(0.0);
            if (vStrip < 0.5) {
              // The race: metres off its middle, age in seconds, metres logged, how hard the screws drove
              float lat = vA.x, age = vA.y, drive = vA.w, halfW = vB.x, fresh = vB.y;
              float n1 = fbm(xz * 0.11), n2 = fbm(xz * 0.034 + 4.2);
              float off = abs(lat) + (n2 - 0.5) * halfW * 0.9;
              float lane = 1.0 - smoothstep(halfW * 0.55, halfW * 1.12, off);
              float d = (abs(lat) - halfW * 0.48) / (halfW * 0.26);
              float band = exp(-d * d); // two brighter bands from the wing propellers
              vec2 s = vec2(vA.z * 0.0105, lat * 0.052) + (vec2(n1, n2) - 0.5) * 0.16;
              float strands = smoothstep(0.30, 0.72, texture2D(uFoamTex, s).b * 0.62 + texture2D(uFoamTex, s * 2.3 + 0.3).a * 0.38);
              float boil = smoothstep(0.45, 0.80, fbm(xz * 0.055 + vec2(0.0, 7.7)));
              float race = lane * (0.06 + 0.26 * band + 0.42 * strands + 0.24 * boil) * exp(-age / 30.0);
              race += lane * exp(-age / 2.7) * 0.32;
              float end = 1.0 - smoothstep(${(LIFE * 0.7).toFixed(1)}, ${LIFE.toFixed(1)}, age);
              race *= min(drive, 1.28) * fresh;
              float churned = lane * (0.25 * exp(-age / 64.0) + 0.75 * exp(-age / 19.0)) * min(drive, 1.2) * fresh;
              // Long after the foam is gone the band stays smoother than the sea about it
              float slick = (1.0 - smoothstep(halfW * 0.7, halfW * 1.35, off)) * smoothstep(3.0, 14.0, age) * end * min(1.0, drive * 1.3);
              gl_FragColor = vec4(max(race, 0.0), churned, slick, 0.0);
            } else if (vStrip < 2.5) {
              // An arm: place across it, phase of the wave there, its height
              float u = vA.x;
              float h = exp(-u * u * 3.4) * wave(vA.y) * vA.z;
              float n = fbm(xz * 0.11);
              float tip = exp(-u * u * 9.0) * smoothstep(0.30, 0.92, cos(vA.y)) * vA.w * smoothstep(0.34, 0.62, n);
              gl_FragColor = vec4(tip * 1.1, tip * 0.9, 0.0, h);
            } else if (vStrip < 3.5) {
              float u = vA.x;
              gl_FragColor = vec4(0.0, 0.0, 0.0, exp(-u * u * 3.0) * wave(vA.y) * vA.z);
            } else {
              // Water torn up round the stern when the screws and the ship disagree
              vec2 p = vA.xy;
              float r = length(p);
              float roll = fbm(xz * 0.10 + vec2(uTime * 0.16, -uTime * 0.11)) * 0.6 + fbm(xz * 0.26 - vec2(uTime * 0.31, uTime * 0.23)) * 0.4;
              float f = (1.0 - smoothstep(0.25, 1.0, r + (roll - 0.5) * 0.7)) * vA.z;
              gl_FragColor = vec4(f * (0.35 + 0.95 * smoothstep(0.36, 0.66, roll)), f, 0.0, f * (roll - 0.42) * 0.9);
            }
          }
        `,
      })
    );
    mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(mesh);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  get texture() {
    return this.rt.texture;
  }

  clear() {
    this.marks.length = 0;
    this.lastX = null;
  }

  shiftX(dx) {
    for (const m of this.marks) {
      m.x += dx;
      m.bx += dx;
    }
    if (this.lastX !== null) this.lastX += dx;
  }

  _mark(x, z, yaw, vx, vz, drive, strength, age) {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const v = Math.hypot(vx, vz);
    const ahead = vx * c - vz * s;
    return {
      x: x - 126 * c, // the screws
      z: z + 126 * s,
      bx: x + 112 * c, // the shoulder of the bow
      bz: z - 112 * s,
      c,
      s,
      // Her track, which is not quite her heading in a turn
      dx: v > 0.3 ? vx / v : c,
      dz: v > 0.3 ? vz / v : -s,
      v: Math.max(0, ahead),
      drive,
      strength,
      spread: 10 * this.back, // backing screws throw their wash up both sides of the hull
      log: this.travel,
      age,
    };
  }

  /**
   * @param drive how hard the screws work the water (about 1 at cruising speed)
   * @param churn 0 to 1, water thrown about when the engines are fighting the ship's way
   * @param push which way the screws drive it: 1 astern, -1 forward along the hull
   */
  update(dt, time, shipPos, yaw, { drive = 1, churn = 0, push = 1, strength = 1 } = {}) {
    let vx = 0;
    let vz = 0;
    if (this.lastX !== null && dt > 0) {
      vx = (shipPos.x - this.lastX) / dt;
      vz = (shipPos.z - this.lastZ) / dt;
      if (Math.hypot(vx, vz) > 60) this.clear(); // she was put somewhere else
    }
    if (this.lastX === null) {
      // The wake she would already be trailing
      const v = Math.max(0, this.speed);
      vx = Math.cos(yaw) * v;
      vz = -Math.sin(yaw) * v;
      const step = Math.max(0.6, 6 / Math.max(v, 0.1));
      if (v > 0.5) {
        this.travel += v * LIFE;
        for (let age = LIFE; age > 0; age -= step) {
          const m = this._mark(shipPos.x - vx * age, shipPos.z - vz * age, yaw, vx, vz, drive, strength, age);
          m.log = this.travel - v * age;
          this.marks.push(m);
        }
      }
    }
    this.lastX = shipPos.x;
    this.lastZ = shipPos.z;
    this.travel += Math.hypot(vx, vz) * dt;
    this.back += ((push < 0 ? 1 : 0) - this.back) * (1 - Math.exp(-dt / 2));
    this.churn += (churn - this.churn) * (1 - Math.exp(-dt / 0.9));

    for (const m of this.marks) m.age += dt;
    while (this.marks.length && this.marks[0].age > LIFE) this.marks.shift();
    const live = this._mark(shipPos.x, shipPos.z, yaw, vx, vz, drive, strength, 0);
    const last = this.marks[this.marks.length - 1];
    if (!last || Math.hypot(live.x - last.x, live.z - last.z) > 5.5 || last.age > 0.7) {
      this.marks.push({ ...live });
      if (this.marks.length > MAX_MARKS) this.marks.shift();
    }

    this._draw(live, time, push);
  }

  _draw(live, time, push) {
    const all = [...this.marks, live];
    // Look at the ship and as much of the last minute as fits
    let x0 = live.bx;
    let x1 = live.bx;
    let z0 = live.bz;
    let z1 = live.bz;
    for (const m of all) {
      if (m.age > 70) continue;
      x0 = Math.min(x0, m.x); x1 = Math.max(x1, m.x);
      z0 = Math.min(z0, m.z); z1 = Math.max(z1, m.z);
    }
    const hold = WAKE_SPAN / 2 - 260;
    const texel = WAKE_SPAN / SIZE;
    const mx = Math.round(clamp((x0 + x1) / 2, live.x - hold, live.x + hold) / texel) * texel;
    const mz = Math.round(clamp((z0 + z1) / 2, live.z - hold, live.z + hold) / texel) * texel;
    this.frame.set(mx, mz, WAKE_SPAN);
    // The foam pattern is fixed to the sea; far from the origin the numbers are kept small
    this.uniforms.uMid.value.set(mx % 8000, mz % 8000);
    this.uniforms.uTime.value = time;

    const P = this.pos.array;
    const A = this.a.array;
    const B = this.b.array;
    const I = this.index.array;
    let v = 0;
    let q = 0;
    const put = (x, z, strip, a, b, c, d, e = 0, f = 0) => {
      P[v * 3] = x - mx; P[v * 3 + 1] = z - mz; P[v * 3 + 2] = strip;
      A[v * 4] = a; A[v * 4 + 1] = b; A[v * 4 + 2] = c; A[v * 4 + 3] = d;
      B[v * 2] = e; B[v * 2 + 1] = f;
      v++;
    };
    const join = (first) => {
      if (first) return;
      I[q++] = v - 4; I[q++] = v - 3; I[q++] = v - 2;
      I[q++] = v - 3; I[q++] = v - 1; I[q++] = v - 2;
    };

    // The race, wider as it ages
    all.forEach((m, i) => {
      const half = 9.5 + 17 * (1 - Math.exp(-m.age / 15.5)) + 0.13 * m.age + m.spread;
      const w = half * 1.75;
      const fresh = clamp(m.age / 0.5 + 0.15, 0, 1) * m.strength;
      put(m.x + m.s * w, m.z + m.c * w, 0, w, m.age, m.log, m.drive, half, fresh);
      put(m.x - m.s * w, m.z - m.c * w, 0, -w, m.age, m.log, m.drive, half, fresh);
      join(i === 0);
    });

    // Her waves, each stretch of them wherever it has got to since she made it
    for (const side of [-1, 1]) {
      const line = all.map((m) => {
        const c = Math.cos(CUSP);
        const s = Math.sin(CUSP) * side;
        // Direction these waves run: her track turned outward
        const wx = m.dx * c - m.dz * s;
        const wz = m.dz * c + m.dx * s;
        const run = 0.5 * m.v * c * m.age;
        // Away from her side first
        return { m, wx, wz, x: m.bx + wx * run - m.dz * side * 9, z: m.bz + wz * run + m.dx * side * 9 };
      });
      line.forEach((l, i) => {
        const { m } = l;
        const a = line[Math.max(0, i - 1)];
        const b = line[Math.min(line.length - 1, i + 1)];
        let tx = b.x - a.x;
        let tz = b.z - a.z;
        const vv = Math.max(m.v, 2.2);
        // The way this stretch would lie on a steady course. Where she has turned in or changed speed
        // stretches crowd together or fold back over each other, and there the waves break up
        const ex = m.dx - 0.5 * COS * l.wx;
        const ez = m.dz - 0.5 * COS * l.wz;
        const el = Math.hypot(ex, ez);
        const room = clamp((tx * ex + tz * ez) / (el * el * vv * Math.max(0.05, a.m.age - b.m.age)), 0, 1) ** 1.5;
        const len = Math.hypot(tx, tz) || 1;
        tx /= len; tz /= len;
        // On the inside of a bend, no wider than the bend itself
        const bend = Math.atan2((l.x - a.x) * (b.z - l.z) - (l.z - a.z) * (b.x - l.x), (l.x - a.x) * (b.x - l.x) + (l.z - a.z) * (b.z - l.z));
        const inner = Math.abs(bend) > 1e-4 ? (0.45 * len) / Math.abs(bend) : 1e6;
        const k = G / (vv * vv * COS2);
        const w = (7 + 0.072 * vv * m.age) * 1.7;
        const base = -0.5 * Math.sqrt(G * k) * m.age;
        const aft = vv * m.age;
        const made = clamp((m.v - 1.5) / 4, 0, 1) * m.strength;
        const high = 1.45 * Math.min(1.9, (m.v / 11) ** 1.4) * smooth(10, 60, aft) * Math.exp(-m.age / 40) * made * room;
        const tip = smooth(25, 70, aft) * Math.exp(-m.age / 21) * made * room * Math.min(1.3, m.v / 11);
        const slope = k * (l.wx * -tz + l.wz * tx) * w;
        const w1 = bend > 0 ? Math.min(w, inner) : w;
        const w2 = bend < 0 ? Math.min(w, inner) : w;
        put(l.x - tz * w1, l.z + tx * w1, side < 0 ? 1 : 2, (1.7 * w1) / w, base + (slope * w1) / w, high, tip);
        put(l.x + tz * w2, l.z - tx * w2, side < 0 ? 1 : 2, (-1.7 * w2) / w, base - (slope * w2) / w, high, tip);
        join(i === 0);
      });
    }
    const follow = all.map((m) => [m.x + m.dx * 0.5 * m.v * m.age, m.z + m.dz * 0.5 * m.v * m.age]);
    all.forEach((m, i) => {
      const vv = Math.max(m.v, 2.2);
      const p0 = Math.max(0, i - 1);
      const p1 = Math.min(all.length - 1, i + 1);
      const gap = (follow[p1][0] - follow[p0][0]) * m.dx + (follow[p1][1] - follow[p0][1]) * m.dz;
      const room = clamp(gap / (0.5 * vv * Math.max(0.05, all[p0].age - all[p1].age)), 0, 1) ** 1.5;
      const run = 0.5 * m.v * m.age;
      const w = (15 + 0.26 * run) * 1.6;
      const made = clamp((m.v - 1.5) / 4, 0, 1) * m.strength;
      const high = 0.60 * Math.min(1.9, (m.v / 11) ** 1.4) * smooth(4, 26, run) * Math.exp(-m.age / 40) * made * room;
      const x = m.x + m.dx * run;
      const z = m.z + m.dz * run;
      const phase = -0.5 * (G / vv) * m.age + 2.4;
      put(x - m.dz * w, z + m.dx * w, 3, 1.6, phase, high, 0);
      put(x + m.dz * w, z - m.dx * w, 3, -1.6, phase, high, 0);
      join(i === 0);
    });

    // Boil at the stern
    if (this.churn > 0.01) {
      const m = live;
      const long = 24 + 34 * this.churn;
      const wide = 17 + 9 * this.churn;
      const cx = m.x - m.c * push * long * 0.55;
      const cz = m.z + m.s * push * long * 0.55;
      for (const [i, j] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        put(cx + m.c * i * long * 1.3 + m.s * j * wide * 1.3, cz - m.s * i * long * 1.3 + m.c * j * wide * 1.3, 4, i * 1.3, j * 1.3, this.churn, 0);
      }
      join(false);
    }

    for (const [attr, n] of [[this.pos, v * 3], [this.a, v * 4], [this.b, v * 2], [this.index, q]]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, n);
      attr.needsUpdate = true;
    }
    this.geom.setDrawRange(0, q);

    const r = this.renderer;
    const prev = r.getRenderTarget();
    const alpha = r.getClearAlpha();
    r.getClearColor(_c);
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.rt);
    r.clear();
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
    r.setClearColor(_c, alpha);
  }
}

function smooth(a, b, v) {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}
const _c = new THREE.Color();
