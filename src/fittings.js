/**
 * Deck fittings, built to life size: ventilators, benches, steamer chairs, mooring gear, anchor cable,
 * hatches, skylights, telegraphs, stairs. Each function returns one geometry with its paint in vertex
 * colours, standing on y = 0, so a handful of materials covers the lot.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const PAINT = { white: 0xe6e1d5, buff: 0xc09a62, black: 0x1b1d20, iron: 0x2b2e32, teak: 0x8a5a31, darkTeak: 0x5a3820, manila: 0xa8946c, canvas: 0x8b8468, red: 0x8c241d, cane: 0xc9a869 };

const c = new THREE.Color();
const v = (x, y, z) => new THREE.Vector3(x, y, z);

export function tint(g, hex) {
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  c.setHex(hex);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

export function join(parts) {
  const g = mergeGeometries(
    parts.flat(Infinity).map((p) => {
      const q = p.index ? p.toNonIndexed() : p;
      for (const k of Object.keys(q.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) q.deleteAttribute(k);
      if (!q.attributes.uv) q.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(q.attributes.position.count * 2), 2));
      return q;
    }),
    false
  );
  g.computeBoundingSphere();
  return g;
}

const box = (w, h, d, x, y, z, hex, rz = 0, ry = 0) => tint(new THREE.BoxGeometry(w, h, d).rotateZ(rz).rotateY(ry).translate(x, y, z), hex);
const rod = (a, b, r, hex, sides = 7) => {
  const d = v(0, 0, 0).subVectors(b, a);
  const q = new THREE.Quaternion().setFromUnitVectors(v(0, 1, 0), d.clone().normalize());
  return tint(new THREE.CylinderGeometry(r, r, d.length(), sides).applyQuaternion(q).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), hex);
};
/** Rectangular bar in the x-y plane at depth z. */
const bar = (x0, y0, x1, y1, z, w, d, hex) => box(Math.hypot(x1 - x0, y1 - y0), w, d, (x0 + x1) / 2, (y0 + y1) / 2, z, hex, Math.atan2(y1 - y0, x1 - x0));
const pipe = (pts, r, hex, n = 16, sides = 6, closed = false) => tint(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed), n, r, sides, closed), hex);
const turned = (profile, hex, seg = 18) => tint(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg), hex);

/** Cowl ventilator, mouth toward +x: flanged trunk, swept elbow, flared bell with a rolled lip, red inside. */
export function cowlVent() {
  const SEG = 20;
  const rings = []; // { x, y, tilt, r, hex }
  const put = (x, y, tilt, r, hex) => rings.push({ x, y, tilt, r, hex });
  const B = PAINT.buff;
  put(0, 0, 0, 0.42, B);
  put(0, 0.05, 0, 0.42, B);
  put(0, 0.05, 0, 0.3, B);
  put(0, 0.62, 0, 0.29, B);
  put(0, 0.64, 0, 0.32, B);
  put(0, 0.7, 0, 0.32, B);
  put(0, 0.72, 0, 0.29, B);
  put(0, 1.12, 0, 0.29, B);
  // Rings hinge about the throat, just ahead of the trunk, so the elbow never folds through itself
  const bend = (f, inner) => {
    const a = (f * Math.PI) / 2;
    const r = 0.29 + 0.25 * Math.pow(f, 1.5);
    const arm = 0.05 + r;
    return [0.34 + 0.12 * f * f - arm * Math.cos(a), 1.12 + arm * Math.sin(a) - 0.05 * f * f, a * (1 - 0.05 * f), r - (inner ? 0.02 : 0)];
  };
  for (let i = 1; i <= 9; i++) put(...bend(i / 9), B);
  const [lx, ly, lt, lr] = bend(1);
  put(lx + 0.03, ly, lt, lr + 0.03, B);
  put(lx + 0.06, ly, lt, lr + 0.015, B);
  put(lx + 0.05, ly, lt, lr - 0.02, B);
  put(lx + 0.05, ly, lt, lr - 0.02, PAINT.red);
  for (let i = 8; i >= 2; i--) put(...bend(i / 9, true), PAINT.red);
  put(0.0, 1.0, 0, 0.26, 0x2a0d0a);
  put(0.0, 1.0, 0, 0.001, 0x120605);
  const pos = [];
  const col = [];
  const idx = [];
  for (const q of rings) {
    c.setHex(q.hex);
    for (let k = 0; k <= SEG; k++) {
      const a = (k / SEG) * Math.PI * 2;
      const n = Math.cos(a) * q.r;
      pos.push(q.x + n * Math.cos(q.tilt), q.y - n * Math.sin(q.tilt), Math.sin(a) * q.r);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < rings.length - 1; i++)
    for (let k = 0; k < SEG; k++) {
      const a = i * (SEG + 1) + k;
      const b = a + SEG + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const parts = [g];
  // Handles for trimming the cowl to the wind, and bolts round the foot
  for (const s of [1, -1]) parts.push(pipe([v(0.02, 0.86, s * 0.28), v(0.02, 0.88, s * 0.4), v(0.02, 1.02, s * 0.4), v(0.02, 1.04, s * 0.28)], 0.016, PAINT.buff, 8, 5));
  for (let i = 0; i < 8; i++) parts.push(tint(new THREE.CylinderGeometry(0.022, 0.022, 0.03, 6).translate(Math.cos(i * 0.785) * 0.36, 0.065, Math.sin(i * 0.785) * 0.36), PAINT.buff));
  return join(parts);
}

/** Slatted seat on scrolled iron ends, facing +z. Returns the wood and the ironwork apart. */
export function bench() {
  const wood = [];
  const L = 1.95;
  const slat = (y, z, tilt, d, shade) => wood.push(tint(new THREE.BoxGeometry(L, 0.028, d).rotateX(tilt).translate(0, y, z), shade));
  const seat = [[0.425, -0.17, 0.12], [0.43, -0.085, 0.05], [0.435, 0, 0], [0.435, 0.085, -0.03], [0.425, 0.17, -0.16]];
  seat.forEach(([y, z, t], i) => slat(y, z, t, 0.068, i % 2 ? 0x855530 : 0x8f5e36));
  [[0.55, -0.235, 1.35], [0.65, -0.262, 1.33], [0.75, -0.29, 1.3], [0.86, -0.322, 1.28]].forEach(([y, z, t], i) => slat(y, z, t, i === 3 ? 0.1 : 0.07, i % 2 ? 0x8f5e36 : 0x855530));
  const iron = [];
  const I = PAINT.iron;
  for (const x of [-0.84, 0, 0.84]) {
    iron.push(pipe([v(x, 0, -0.32), v(x, 0.12, -0.24), v(x, 0.4, -0.2), v(x, 0.6, -0.265), v(x, 0.93, -0.36)], 0.02, I, 14, 5));
    iron.push(pipe([v(x, 0, 0.27), v(x, 0.12, 0.2), v(x, 0.3, 0.19), v(x, 0.405, 0.2)], 0.02, I, 10, 5));
    iron.push(pipe([v(x, 0.405, 0.2), v(x, 0.4, 0), v(x, 0.4, -0.2)], 0.018, I, 6, 5));
    iron.push(pipe([v(x, 0.13, -0.24), v(x, 0.24, -0.02), v(x, 0.13, 0.2)], 0.014, I, 10, 5));
    if (x) iron.push(pipe([v(x, 0.66, -0.29), v(x, 0.7, -0.1), v(x, 0.69, 0.12), v(x, 0.62, 0.24), v(x, 0.55, 0.2), v(x, 0.58, 0.14)], 0.019, I, 18, 5), pipe([v(x, 0.41, 0.19), v(x, 0.52, 0.15), v(x, 0.68, 0.1)], 0.015, I, 8, 5));
  }
  for (const z of [-0.32, 0.27]) for (const x of [-0.84, 0, 0.84]) iron.push(box(0.07, 0.02, 0.1, x, 0.01, z, I));
  return { wood: join(wood), iron: join(iron) };
}

/** Folding steamer chair facing +x: crossed side frames, broad arms, slatted leg rest, cane back and seat. */
export function steamerChair() {
  const f = [];
  const T = 0x7d4e2a;
  const D = 0x6d4224;
  for (const s of [-1, 1]) {
    const z = s * 0.27;
    f.push(
      bar(0.3, 0.01, -0.7, 1.0, z, 0.05, 0.032, T), // back post runs down to the front foot
      bar(-0.46, 0.01, 0.3, 0.57, s * 0.302, 0.045, 0.03, D),
      bar(-0.17, 0.4, 0.44, 0.35, s * 0.245, 0.05, 0.03, T),
      bar(0.44, 0.35, 1.08, 0.19, s * 0.235, 0.042, 0.028, T),
      bar(0.98, 0.0, 0.94, 0.23, s * 0.262, 0.036, 0.026, D),
      box(0.86, 0.026, 0.085, -0.07, 0.6, s * 0.29, 0x8a5930, -0.02),
      tint(new THREE.CylinderGeometry(0.05, 0.05, 0.026, 12).translate(0.36, 0.592, s * 0.29), 0x8a5930)
    );
    f.push(tint(new THREE.CylinderGeometry(0.018, 0.018, 0.05, 8).rotateX(Math.PI / 2).translate(-0.045, 0.342, s * 0.29), 0xa98744));
  }
  // Crosspieces, a rounded head rail, and the leg-rest slats
  f.push(rod(v(0.3, 0.02, -0.27), v(0.3, 0.02, 0.27), 0.017, D), rod(v(-0.46, 0.02, -0.3), v(-0.46, 0.02, 0.3), 0.017, D), rod(v(0.96, 0.07, -0.25), v(0.96, 0.07, 0.25), 0.014, D));
  f.push(tint(new THREE.CylinderGeometry(0.034, 0.034, 0.58, 10).rotateX(Math.PI / 2).translate(-0.7, 1.0, 0), T));
  f.push(bar(-0.13, 0.425, -0.18, 0.475, 0, 0.03, 0.5, T), bar(0.4, 0.365, 0.45, 0.36, 0, 0.03, 0.46, T));
  for (let i = 0; i < 7; i++) {
    const k = (i + 0.7) / 7.4;
    f.push(box(0.05, 0.014, 0.47, 0.46 + 0.6 * k, 0.362 - 0.15 * k, 0, i % 2 ? 0x84532d : 0x7d4e2a, -0.245));
  }
  for (const z of [-0.09, 0.09]) f.push(bar(-0.17, 0.485, -0.68, 0.985, z, 0.012, 0.035, T));
  const panel = (x0, y0, x1, y1, w) => {
    const g = new THREE.BoxGeometry(Math.hypot(x1 - x0, y1 - y0), 0.012, w);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 9, uv.getY(i) * 7);
    return tint(g.rotateZ(Math.atan2(y1 - y0, x1 - x0)).translate((x0 + x1) / 2, (y0 + y1) / 2, 0), 0xffffff);
  };
  return { frame: join(f), cane: join([panel(-0.15, 0.455, -0.69, 0.985, 0.5), panel(-0.15, 0.408, 0.43, 0.362, 0.46)]) };
}

/** Travelling rug thrown over the seat and leg rest of a chair. */
export function steamerRug() {
  const NX = 16;
  const NZ = 10;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= NX; i++) {
    const a = i / NX;
    const x = -0.02 + a * 1.02;
    const y0 = x < 0.44 ? 0.425 - x * 0.09 : 0.385 - (x - 0.44) * 0.25;
    for (let j = 0; j <= NZ; j++) {
      const b = (j / NZ) * 2 - 1;
      const w = 0.4 + 0.02 * Math.sin(a * 9);
      const over = Math.max(0, Math.abs(b) * w - 0.25);
      const fold = 0.012 * Math.sin(b * 7 + a * 11) + 0.01 * Math.sin(a * 21 + b * 3);
      pos.push(x + 0.02 * Math.sin(b * 5), y0 + 0.02 + fold - over * 1.15, Math.sign(b) * Math.min(Math.abs(b) * w, 0.27 + over * 0.12));
      uv.push(a * 2, (b * 0.5 + 0.5) * 1.6);
    }
  }
  for (let i = 0; i < NX; i++)
    for (let j = 0; j < NZ; j++) {
      const p = i * (NZ + 1) + j;
      idx.push(p, p + 1, p + NZ + 1, p + 1, p + NZ + 2, p + NZ + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const canvasTexture = (w, h, draw) => {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
};

export const caneTexture = () =>
  canvasTexture(64, 64, (x) => {
    x.fillStyle = '#5d4522';
    x.fillRect(0, 0, 64, 64);
    x.lineCap = 'round';
    const line = (w, s, ...p) => {
      x.lineWidth = w;
      x.strokeStyle = s;
      x.beginPath();
      x.moveTo(p[0], p[1]);
      x.lineTo(p[2], p[3]);
      x.stroke();
    };
    for (const o of [-64, 0, 64]) {
      line(8, '#c39d5c', o - 4, -4, o + 68, 68);
      line(8, '#cfae70', o + 68, -4, o - 4, 68);
    }
    for (const o of [16, 48]) {
      line(6, '#d9bb80', -2, o, 66, o);
      line(6, '#d3b375', o, -2, o, 66);
    }
  });

export const tartanTexture = () =>
  canvasTexture(128, 128, (x) => {
    x.fillStyle = '#d8d3c8';
    x.fillRect(0, 0, 128, 128);
    for (const vertical of [0, 1])
      for (const [p, w, s] of [[8, 34, 'rgba(40,40,44,0.42)'], [22, 5, 'rgba(230,205,120,0.6)'], [70, 20, 'rgba(60,50,46,0.32)'], [104, 5, 'rgba(250,245,235,0.5)']]) {
        x.fillStyle = s;
        if (vertical) x.fillRect(p, 0, w, 128);
        else x.fillRect(0, p, 128, w);
      }
  });

/** Twin mooring bitts on a bolted bed, with or without a hawser made fast in figures of eight. */
export function bitts(roped) {
  const parts = [box(1.25, 0.09, 0.5, 0, 0.045, 0, PAINT.black), box(1.1, 0.05, 0.38, 0, 0.115, 0, PAINT.black)];
  for (const s of [-1, 1]) {
    const post = turned([[0.2, 0.1], [0.165, 0.16], [0.15, 0.3], [0.15, 0.62], [0.17, 0.68], [0.205, 0.71], [0.205, 0.76], [0.17, 0.79], [0.001, 0.8]], PAINT.black, 16);
    parts.push(post.translate(s * 0.33, 0, 0));
    for (const z of [-0.19, 0.19]) for (const x of [0.12, 0.52]) parts.push(tint(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 6).translate(s * x, 0.1, z), PAINT.iron));
  }
  if (roped)
    for (let k = 0; k < 4; k++) {
      const pts = [];
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        const x = 0.535 * Math.sin(a);
        pts.push(v(x, 0.24 + k * 0.072 + 0.03 * Math.cos(a), 0.205 * Math.sin(2 * a)));
      }
      parts.push(pipe(pts, 0.038, k % 2 ? 0xa8946c : 0x9c8860, 44, 6, true));
    }
  return join(parts);
}

/** Steam capstan: pawl ring, ribbed barrel, drumhead with pigeonholes for the bars. */
export function capstan() {
  const K = PAINT.black;
  const parts = [
    turned([[0.95, 0], [0.95, 0.1], [0.88, 0.14], [0.78, 0.16], [0.76, 0.26], [0.62, 0.3], [0.47, 0.42], [0.42, 0.62], [0.45, 0.82], [0.58, 0.94], [0.66, 0.97], [0.68, 1.02], [0.68, 1.2], [0.64, 1.25], [0.5, 1.27], [0.001, 1.28]], K, 26),
  ];
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    parts.push(tint(new THREE.BoxGeometry(0.11, 0.56, 0.1).translate(0.47, 0.6, 0).rotateY(a), 0x24272b));
  }
  for (let i = 0; i < 12; i++) parts.push(tint(new THREE.BoxGeometry(0.03, 0.09, 0.1).translate(0.675, 1.11, 0).rotateY((i / 12) * Math.PI * 2), 0x060607));
  for (let i = 0; i < 16; i++) parts.push(tint(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 6).translate(0.88, 0.13, 0).rotateY((i / 16) * Math.PI * 2), PAINT.iron));
  return join(parts);
}
export const capstanCap = () => turned([[0.44, 1.26], [0.44, 1.3], [0.36, 1.325], [0.12, 1.335], [0.1, 1.37], [0.001, 1.375]], 0xffffff, 24);

/** Cable holder: the ribbed wheel that grips the anchor cable link by link. */
export function cableHolder() {
  const K = PAINT.black;
  const parts = [turned([[1.05, 0], [1.05, 0.08], [0.9, 0.12], [0.86, 0.2], [0.7, 0.28], [0.66, 0.4], [0.72, 0.52], [0.86, 0.6], [0.88, 0.68], [0.7, 0.74], [0.4, 0.78], [0.38, 0.92], [0.001, 0.95]], K, 28)];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    parts.push(tint(new THREE.BoxGeometry(0.16, 0.2, 0.07).translate(0.76, 0.4, 0).rotateY(a), 0x26292d));
    parts.push(tint(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 6).translate(0.97, 0.1, 0).rotateY(a), PAINT.iron));
  }
  // Brake wheel
  parts.push(rod(v(0, 0, -1.25), v(0, 0.95, -1.25), 0.045, K), tint(new THREE.TorusGeometry(0.26, 0.022, 6, 20).rotateX(Math.PI / 2).translate(0, 0.96, -1.25), PAINT.iron));
  for (let i = 0; i < 3; i++) parts.push(tint(new THREE.BoxGeometry(0.5, 0.02, 0.03).rotateY((i / 3) * Math.PI).translate(0, 0.96, -1.25), PAINT.iron));
  return join(parts);
}

/** Lip where the cable drops through the deck. */
export const deckPipe = () => join([turned([[0.52, 0], [0.5, 0.1], [0.42, 0.2], [0.31, 0.22], [0.26, 0.16], [0.24, 0.02]], PAINT.black, 20), tint(new THREE.CircleGeometry(0.26, 18).rotateX(-Math.PI / 2).translate(0, 0.05, 0), 0x030303)]);

export const LINK_PITCH = 0.35;
/** One stud link of 3⅜-inch anchor cable, lying along x. */
export function chainLink() {
  const pts = [];
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const x = Math.cos(a);
    pts.push(v(Math.sign(x) * 0.09 + x * 0.115, 0, Math.sin(a) * 0.105));
  }
  return join([pipe(pts, 0.043, 0xffffff, 26, 6, true), tint(new THREE.CylinderGeometry(0.026, 0.026, 0.2, 6).rotateX(Math.PI / 2), 0xffffff)]);
}

/** Matrices that lay links end to end along a run of points. */
export function chainAlong(points) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const n = Math.floor(curve.getLength() / LINK_PITCH);
  const out = [];
  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const p = v(0, 0, 0);
  const x = v(0, 0, 0);
  const y = v(0, 0, 0);
  const z = v(0, 0, 0);
  const m = new THREE.Matrix4();
  for (let i = 0; i <= n; i++) {
    const u = Math.min(1, (i * LINK_PITCH) / curve.getLength());
    curve.getPointAt(u, p);
    curve.getTangentAt(u, x).normalize();
    z.crossVectors(x, v(0, 1, 0)).normalize();
    y.crossVectors(z, x);
    q.setFromRotationMatrix(m.makeBasis(x, y, z));
    q.multiply(roll.setFromAxisAngle(v(1, 0, 0), (i % 2 ? 1 : -1) * 0.785 + Math.sin(i * 2.3) * 0.12));
    out.push(new THREE.Matrix4().compose(p, q, v(1, 1, 1)));
  }
  return out;
}

/** Tarpaulin drawn down over hatch boards, wedged under battens and lashed. Sits on a coaming len × wid. */
export function hatchCover(len, wid) {
  const NX = Math.round(len * 7);
  const NZ = Math.round(wid * 5);
  const pos = [];
  const col = [];
  const idx = [];
  const H = 0.34;
  c.setHex(PAINT.canvas);
  for (let i = 0; i <= NX; i++)
    for (let j = 0; j <= NZ; j++) {
      const a = (i / NX) * 2 - 1;
      const b = (j / NZ) * 2 - 1;
      // The outer few per cent of the sheet hang down the side of the coaming
      const ax = Math.min(1, Math.abs(a) * 1.1);
      const bz = Math.min(1, Math.abs(b) * 1.1);
      const dropX = Math.max(0, Math.abs(a) * 1.1 - 1) * 10;
      const dropZ = Math.max(0, Math.abs(b) * 1.1 - 1) * 10;
      const x = Math.sign(a) * ax * (len / 2 + 0.05);
      const z = Math.sign(b) * bz * (wid / 2 + 0.05);
      const boards = 0.018 * Math.pow(Math.abs(Math.sin((x / 0.62) * Math.PI)), 0.35);
      const wrinkle = 0.016 * Math.sin(x * 2.7 + z * 4.1) + 0.012 * Math.sin(x * 7.3 - z * 3.3) + 0.01 * Math.sin(z * 11 + x);
      const drop = Math.max(dropX, dropZ);
      const flap = drop * 0.03 * Math.sin((dropX > dropZ ? z : x) * 9);
      const crown = 0.1 * (1 - bz * bz);
      pos.push(x + (dropX ? Math.sign(a) * flap : 0), 0.05 + (1 - drop) * (boards + wrinkle + crown) - drop * H, z + (dropZ ? Math.sign(b) * flap : 0));
      const s = 0.9 + wrinkle * 5 - 0.12 * drop + 0.06 * Math.sin(x * 1.3 + z * 2.1);
      col.push(c.r * s, c.g * s, c.b * s);
    }
  for (let i = 0; i < NX; i++)
    for (let j = 0; j < NZ; j++) {
      const p = i * (NZ + 1) + j;
      idx.push(p, p + 1, p + NZ + 1, p + 1, p + NZ + 2, p + NZ + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const parts = [g];
  for (const s of [-1, 1]) {
    parts.push(box(len, 0.08, 0.025, 0, -0.12, s * (wid / 2 + 0.095), PAINT.iron), box(0.025, 0.08, wid, s * (len / 2 + 0.095), -0.12, 0, PAINT.iron));
    for (let x = -len / 2 + 0.4; x < len / 2; x += 0.62) parts.push(box(0.07, 0.16, 0.1, x, -0.13, s * (wid / 2 + 0.1), PAINT.white), box(0.12, 0.035, 0.06, x + 0.02, -0.08, s * (wid / 2 + 0.135), PAINT.teak, 0.12));
    for (let z = -wid / 2 + 0.4; z < wid / 2; z += 0.62) parts.push(box(0.1, 0.16, 0.07, s * (len / 2 + 0.1), -0.13, z, PAINT.white));
  }
  for (const f of [-0.3, 0, 0.3]) {
    const x = f * len;
    parts.push(pipe([v(x, -0.3, -wid / 2 - 0.12), v(x, 0.08, -wid / 2 - 0.07), v(x + 0.05, 0.19, 0), v(x, 0.08, wid / 2 + 0.07), v(x, -0.3, wid / 2 + 0.12)], 0.018, PAINT.manila, 22, 5));
  }
  return join(parts);
}

/** Pitched skylight: teak frame and glazing bars, brass guard rods, and the panes on their own. */
export function skylight(len, wid) {
  const h = wid * 0.24;
  const sill = 0.42;
  const slope = Math.atan2(h, wid / 2);
  const run = Math.hypot(h, wid / 2);
  const W = 0x6b4527;
  const frame = [box(len, sill, 0.07, 0, sill / 2, wid / 2, PAINT.white), box(len, sill, 0.07, 0, sill / 2, -wid / 2, PAINT.white), box(0.07, sill, wid, len / 2, sill / 2, 0, PAINT.white), box(0.07, sill, wid, -len / 2, sill / 2, 0, PAINT.white), box(len + 0.14, 0.07, 0.16, 0, sill + h, 0, W)];
  const panes = [];
  const bars = Math.max(4, Math.round(len / 0.55));
  for (const s of [-1, 1]) {
    const lay = (g, along, off) => g.translate(0, off, along).rotateX(s * slope).translate(0, sill + h, 0);
    for (let i = 0; i <= bars; i++) {
      const x = -len / 2 + (i / bars) * len;
      frame.push(lay(tint(new THREE.BoxGeometry(0.055, 0.06, run + 0.06), W), (s * run) / 2, 0).translate(x, 0, 0));
    }
    frame.push(lay(tint(new THREE.BoxGeometry(len + 0.1, 0.07, 0.1), W), s * run, 0));
    for (const k of [0.3, 0.55, 0.8]) frame.push(lay(tint(new THREE.CylinderGeometry(0.012, 0.012, len, 5).rotateZ(Math.PI / 2), 0xa98744), s * run * k, 0.07));
    panes.push(lay(new THREE.BoxGeometry(len, 0.02, run), (s * run) / 2, -0.012));
    // Gable
    const tri = new THREE.Shape([new THREE.Vector2(-wid / 2, 0), new THREE.Vector2(wid / 2, 0), new THREE.Vector2(0, h)]);
    frame.push(tint(new THREE.ExtrudeGeometry(tri, { depth: 0.05, bevelEnabled: false }).rotateY(Math.PI / 2).translate(s * (len / 2) - 0.025, sill, 0), W));
  }
  return { frame: join(frame), panes: join(panes.map((p) => tint(p, 0xffffff))) };
}

/** Engine-order telegraph: turned pillar, drum with an enamelled dial each side, and its lever. */
export function telegraph() {
  const brass = [
    turned([[0.24, 0], [0.24, 0.04], [0.17, 0.08], [0.1, 0.16], [0.075, 0.3], [0.07, 0.62], [0.1, 0.72], [0.085, 0.78], [0.12, 0.84]], 0xffffff, 18),
    tint(new THREE.CylinderGeometry(0.25, 0.25, 0.2, 28).rotateX(Math.PI / 2).translate(0, 1.04, 0), 0xffffff),
  ];
  const dial = [];
  for (const s of [-1, 1]) {
    brass.push(tint(new THREE.TorusGeometry(0.24, 0.018, 6, 28).translate(0, 1.04, s * 0.105), 0xffffff));
    dial.push(tint(new THREE.CylinderGeometry(0.222, 0.222, 0.008, 28).rotateX(Math.PI / 2).translate(0, 1.04, s * 0.104), 0xefeadb));
    for (let i = 0; i < 9; i++) dial.push(tint(new THREE.BoxGeometry(0.008, 0.13, 0.004).translate(0, 0.14, s * 0.11).rotateZ(((i - 4) / 4) * 2.1).translate(0, 1.04, 0), 0x17181a));
    dial.push(tint(new THREE.CylinderGeometry(0.06, 0.06, 0.012, 16).rotateX(Math.PI / 2).translate(0, 1.04, s * 0.11), 0x17181a));
    dial.push(tint(new THREE.BoxGeometry(0.02, 0.17, 0.006).translate(0, 0.1, s * 0.116).rotateZ(0.95).translate(0, 1.04, 0), 0xa81f1a));
    const lever = [tint(new THREE.CylinderGeometry(0.012, 0.016, 0.34, 7).translate(0, 0.2, s * 0.135), 0xffffff), tint(new THREE.CylinderGeometry(0.024, 0.024, 0.12, 8).translate(0, 0.41, s * 0.135), 0xffffff)];
    brass.push(...lever.map((g) => g.rotateZ(0.6).translate(0, 1.04, 0)));
  }
  return { brass: join(brass), dial: join(dial) };
}

/** Ship's wheel on its pedestal, axis along x. */
export function wheel(r = 0.5, hub = 1.05) {
  const W = PAINT.teak;
  const parts = [
    tint(new THREE.TorusGeometry(r, 0.032, 8, 32).rotateY(Math.PI / 2).translate(0, hub, 0), W),
    tint(new THREE.TorusGeometry(r * 0.9, 0.01, 5, 32).rotateY(Math.PI / 2).translate(0.03, hub, 0), 0xa98744),
    tint(new THREE.CylinderGeometry(0.085, 0.085, 0.14, 16).rotateZ(Math.PI / 2).translate(0, hub, 0), W),
    tint(new THREE.CylinderGeometry(0.05, 0.05, 0.17, 12).rotateZ(Math.PI / 2).translate(0, hub, 0), 0xa98744),
  ];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const spoke = turned([[0.016, 0.06], [0.026, 0.2], [0.018, r - 0.06], [0.024, r], [0.016, r + 0.05], [0.026, r + 0.11], [0.018, r + 0.17], [0.001, r + 0.18]], W, 7);
    parts.push(spoke.rotateX(a).translate(0, hub, 0));
  }
  parts.push(turned([[0.26, 0], [0.26, 0.05], [0.16, 0.12], [0.13, 0.5], [0.17, hub - 0.1], [0.001, hub - 0.02]], PAINT.darkTeak, 14).translate(0.22, 0, 0));
  return join(parts);
}

/** Companion stair falling by `dy` over a run `dx` (signed), top step at the origin. */
export function stair(dx, dy, width = 0.9) {
  const parts = [];
  const steps = Math.max(3, Math.round(Math.abs(dy) / 0.21));
  const s = Math.sign(dx);
  for (let i = 1; i < steps; i++) {
    const k = i / steps;
    parts.push(box(0.27, 0.035, width, dx * k, dy * k, 0, PAINT.teak), box(0.03, 0.02, width * 0.96, dx * k + s * 0.13, dy * k + 0.02, 0, 0xa98744));
  }
  for (const z of [-1, 1]) {
    parts.push(bar(0, -0.02, dx, dy - 0.02, (z * width) / 2, 0.22, 0.045, PAINT.white));
    const rail = [];
    for (const k of [0.02, 0.5, 0.98]) parts.push(rod(v(dx * k, dy * k, (z * width) / 2), v(dx * k, dy * k + 0.92, (z * width) / 2), 0.02, PAINT.white, 6));
    rail.push(v(-s * 0.1, 0.9, (z * width) / 2), v(dx * 0.5, dy * 0.5 + 0.93, (z * width) / 2), v(dx + s * 0.08, dy + 0.9, (z * width) / 2));
    parts.push(pipe(rail, 0.026, PAINT.darkTeak, 10, 6));
  }
  return join(parts);
}

/** Hawser coiled down on deck. */
export function ropeCoil(r = 0.42, layers = 4) {
  const parts = [];
  for (let k = 0; k < layers; k++)
    for (const o of [0, 1]) {
      const q = r - o * 0.085 + (k % 2) * 0.012;
      parts.push(tint(new THREE.TorusGeometry(q, 0.04, 6, 26).rotateX(Math.PI / 2).translate(Math.sin(k * 2.1) * 0.012, 0.04 + k * 0.072, Math.cos(k * 1.7) * 0.012), (k + o) % 2 ? 0x9c8860 : 0xa8946c));
    }
  parts.push(pipe([v(r, 0.04 + layers * 0.07, 0), v(r + 0.18, 0.12, 0.2), v(r + 0.5, 0.04, 0.32), v(r + 0.8, 0.04, 0.2)], 0.04, 0xa8946c, 12, 6));
  return join(parts);
}

/** Ventilation-fan casing with slatted air intakes and a plated door. */
export function fanHouse(l, h, w) {
  const W = PAINT.white;
  const parts = [box(l, h, w, 0, h / 2, 0, W), box(l + 0.16, 0.07, w + 0.16, 0, h + 0.03, 0, W), box(l + 0.1, 0.1, w + 0.1, 0, 0.05, 0, W)];
  for (const s of [-1, 1]) {
    parts.push(box(l * 0.62, h * 0.52, 0.02, 0, h * 0.56, s * (w / 2 + 0.005), 0x16171a));
    for (let i = 0; i < 8; i++) parts.push(tint(new THREE.BoxGeometry(l * 0.62, 0.012, 0.09).rotateX(s * 0.65).translate(0, h * 0.33 + (i / 7) * h * 0.46, s * (w / 2 + 0.03)), 0xcfcabd));
    for (const x of [-1, 1]) parts.push(box(0.05, h * 0.58, 0.07, x * l * 0.325, h * 0.56, s * (w / 2 + 0.03), W));
  }
  parts.push(box(0.03, h * 0.75, 0.62, l / 2 + 0.015, h * 0.46, 0, 0xd8d3c6), box(0.05, 0.05, 0.14, l / 2 + 0.04, h * 0.5, 0.2, PAINT.iron));
  for (const y of [0.25, 0.68]) parts.push(box(0.04, 0.05, 0.12, l / 2 + 0.03, h * y, -0.3, PAINT.iron));
  return join(parts);
}

/** Locker for lifebelts and deck gear. */
export function locker() {
  const parts = [box(1.7, 0.08, 0.62, 0, 0.04, 0, PAINT.darkTeak), box(1.66, 0.62, 0.58, 0, 0.39, 0, PAINT.white), tint(new THREE.BoxGeometry(1.76, 0.05, 0.68).rotateX(0.09).translate(0, 0.73, 0.01), PAINT.teak)];
  for (const x of [-0.55, 0.55]) parts.push(box(0.05, 0.3, 0.02, x, 0.56, 0.3, 0xa98744), box(0.05, 0.02, 0.5, x, 0.765, 0.02, 0xa98744));
  for (const x of [-0.42, 0, 0.42]) parts.push(box(0.012, 0.56, 0.012, x, 0.4, 0.292, 0xb8b3a6));
  return join(parts);
}

/** Lashings of a lifebuoy: the ring's grab line in four bights. */
export function buoyLine(r = 0.29) {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const a0 = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const pts = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const a = a0 + (f * Math.PI) / 2;
      const q = r + 0.09 + 0.07 * Math.sin(f * Math.PI);
      return v(Math.cos(a) * q, Math.sin(a) * q - 0.02 * Math.sin(f * Math.PI), 0);
    });
    parts.push(pipe(pts, 0.011, 0xb8a47c, 10, 5));
    parts.push(tint(new THREE.TorusGeometry(0.095, 0.014, 5, 12).rotateX(Math.PI / 2).translate(r, 0, 0).rotateZ(a0), 0xcabf9f));
  }
  return join(parts);
}

/** Cargo-hook block and swivel hook hanging below y = 0. */
export function cargoHook() {
  const K = PAINT.black;
  const hook = [v(0, -0.5, 0), v(0, -0.62, 0), v(0.13, -0.74, 0), v(0.12, -0.92, 0), v(-0.03, -1.0, 0), v(-0.16, -0.9, 0), v(-0.17, -0.78, 0)];
  return join([box(0.24, 0.42, 0.05, 0, -0.18, 0.08, K), box(0.24, 0.42, 0.05, 0, -0.18, -0.08, K), tint(new THREE.CylinderGeometry(0.15, 0.15, 0.09, 14).rotateX(Math.PI / 2).translate(0, -0.12, 0), 0x3b3e42), tint(new THREE.SphereGeometry(0.1, 10, 8).translate(0, -0.46, 0), K), pipe(hook, 0.034, K, 20, 7)]);
}

/** Engelhardt collapsible: a shallow wooden float with canvas sides folded down along the gunwale. */
export function collapsibleBoat() {
  const NX = 24;
  const NV = 8;
  const pos = [];
  const col = [];
  const idx = [];
  const beam = (u) => 1.2 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 2.6)), 0.7) + 0.03;
  for (let i = 0; i <= NX; i++) {
    const u = (i / NX) * 2 - 1;
    for (let j = 0; j <= NV; j++) {
      const b = (j / NV) * 2 - 1;
      const a = Math.abs(b);
      const keel = 0.02 + 0.3 * Math.pow(Math.abs(u), 4);
      pos.push(u * 4.1, keel + (0.5 - keel) * Math.pow(a, 2.6), Math.sign(b) * beam(u) * Math.pow(a, 0.55));
      c.setHex(a > 0.93 ? PAINT.darkTeak : 0xd9d2c2);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let i = 0; i < NX; i++)
    for (let j = 0; j < NV; j++) {
      const p = i * (NV + 1) + j;
      idx.push(p, p + NV + 1, p + 1, p + 1, p + NV + 1, p + NV + 2);
    }
  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  hull.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  hull.setIndex(idx);
  hull.computeVertexNormals();
  const parts = [hull];
  // Boarded deck
  for (let k = -4; k <= 4; k++) {
    const z = k * 0.25;
    const half = 4.0 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(z) / 1.24, 1.45)), 0.4);
    parts.push(box(half * 2, 0.04, 0.23, 0, 0.47, z, k % 2 ? 0x9a764c : 0x8f6b43));
  }
  for (const s of [-1, 1]) {
    const edge = (n, y, out, wob) => Array.from({ length: n }, (_, i) => {
      const u = (i / (n - 1)) * 2 - 1;
      return v(u * 4.08, y + wob * Math.sin(i * 2.4), s * (beam(u) + out));
    });
    parts.push(pipe(edge(22, 0.54, -0.07, 0.014), 0.085, 0xcfc6ae, 44, 7));
    parts.push(pipe(edge(18, 0.42, 0.02, 0), 0.05, 0x4a3524, 34, 6));
    parts.push(pipe(edge(26, 0.3, 0.035, 0.05), 0.013, PAINT.manila, 50, 4));
    parts.push(rod(v(-2.1, 0.55, s * 0.35), v(2.0, 0.55, s * 0.42), 0.032, 0xa57c4c));
    parts.push(box(0.7, 0.03, 0.15, 2.3, 0.55, s * 0.43, 0xa57c4c));
  }
  return join(parts);
}

/** Wrought-iron and glass dome over a staircase, half-axes a × h × b, on a low curb. */
export function glassDome(a, h, b) {
  const at = (th, ph, k = 1) => v(a * k * Math.cos(th) * Math.sin(ph), h * k * Math.cos(ph), b * k * Math.sin(th) * Math.sin(ph));
  const W = PAINT.white;
  const frame = [];
  const RIBS = 24;
  for (let i = 0; i < RIBS; i++) {
    const th = (i / RIBS) * Math.PI * 2;
    const main = i % 3 === 0;
    const from = main ? 0.17 : 0.42;
    frame.push(pipe(Array.from({ length: 8 }, (_, k) => at(th, from + ((Math.PI / 2 - from) * k) / 7, 1.004)), main ? 0.05 : 0.026, W, 14, 5));
  }
  for (const [ph, r] of [[0.17, 0.06], [0.42, 0.04], [0.76, 0.028], [1.1, 0.028]]) frame.push(pipe(Array.from({ length: 28 }, (_, k) => at((k / 28) * Math.PI * 2, ph, 1.004)), r, W, 56, 5, true));
  // Curb with a rolled cap, and a finial over the crown
  const ring = (k, y) => Array.from({ length: 36 }, (_, i) => v(a * k * Math.cos((i / 36) * Math.PI * 2), y, b * k * Math.sin((i / 36) * Math.PI * 2)));
  frame.push(tint(new THREE.CylinderGeometry(1, 1, 0.3, 48, 1, true).scale(a * 1.035, 1, b * 1.045).translate(0, 0.15, 0), W), pipe(ring(1.04, 0.3), 0.06, W, 72, 6, true));
  frame.push(turned([[0.62, h * 0.965], [0.6, h + 0.06], [0.3, h + 0.13], [0.09, h + 0.18], [0.07, h + 0.3], [0.13, h + 0.4], [0.08, h + 0.5], [0.001, h + 0.62]], W, 18));
  return { glass: new THREE.SphereGeometry(1, 48, 14, 0, Math.PI * 2, 0, Math.PI / 2).scale(a, h, b), frame: join(frame) };
}

/** Leaded panes of the dome: `lit` for the glow through them, otherwise the glass as seen by day. */
export const domeTexture = (lit) =>
  canvasTexture(1024, 512, (x, w, h) => {
    x.fillStyle = lit ? '#1a1208' : '#26292a';
    x.fillRect(0, 0, w, h);
    const N = 48;
    const rows = 10;
    for (let i = 0; i < N; i++)
      for (let j = 0; j < rows; j++) {
        const n = Math.abs(Math.sin(i * 12.9 + j * 78.2) * 43758.5) % 1;
        const pw = w / N;
        const ph = h / rows;
        if (lit) x.fillStyle = `rgb(${225 + 30 * n},${170 + 45 * n},${95 + 60 * n})`;
        else x.fillStyle = j % 5 === 0 && i % 2 ? `rgb(${128 + 30 * n},${118 + 25 * n},${84 + 20 * n})` : `rgb(${132 + 34 * n},${146 + 32 * n},${146 + 30 * n})`;
        x.fillRect(i * pw + 1, j * ph + 1, pw - 2, ph - 2);
      }
  });

/** Compass binnacle: teak pillar, brass hood, and the two soft-iron correcting spheres. */
export function binnacle() {
  const parts = [turned([[0.3, 0], [0.3, 0.06], [0.2, 0.12], [0.17, 0.75], [0.22, 0.85], [0.001, 0.86]], PAINT.darkTeak, 16), turned([[0.21, 0.85], [0.21, 0.98], [0.19, 1.1], [0.11, 1.22], [0.05, 1.25], [0.05, 1.32], [0.001, 1.33]], 0xb8933f, 18)];
  for (const s of [-1, 1]) parts.push(tint(new THREE.SphereGeometry(0.1, 12, 10).translate(0, 0.92, s * 0.34), PAINT.black), rod(v(0, 0.86, s * 0.18), v(0, 0.86, s * 0.36), 0.02, 0xb8933f));
  return join(parts);
}

/** Roller fairlead at the ship's side, its length along x: bedplate, upright rollers and horned ends. */
export function fairlead() {
  const K = PAINT.black;
  const parts = [box(1.7, 0.09, 0.44, 0, 0.045, 0, K), box(1.5, 0.05, 0.36, 0, 0.47, 0, K)];
  for (const x of [-0.5, 0, 0.5]) parts.push(turned([[0.15, 0.09], [0.15, 0.12], [0.1, 0.17], [0.095, 0.36], [0.15, 0.41], [0.15, 0.445], [0.001, 0.445]], 0x54575b, 16).translate(x, 0, 0));
  for (const s of [-1, 1]) parts.push(pipe([v(s * 0.8, 0.05, 0), v(s * 0.82, 0.3, 0), v(s * 0.74, 0.5, 0), v(s * 0.52, 0.54, 0)], 0.055, K, 12, 8));
  return join(parts);
}

/** Round bars along pairs of points [x0,y0,z0,x1,y1,z1, ...]. */
export function railBars(pts, r = 0.021) {
  const SIDES = 6;
  const count = pts.length / 6;
  const pos = new Float32Array(count * SIDES * 2 * 3);
  const nor = new Float32Array(count * SIDES * 2 * 3);
  const idx = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const d = new THREE.Vector3();
  const u = new THREE.Vector3();
  const w = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    a.fromArray(pts, i * 6);
    b.fromArray(pts, i * 6 + 3);
    d.subVectors(b, a).normalize();
    u.set(0, 1, 0).addScaledVector(d, -d.y).normalize();
    w.crossVectors(d, u);
    for (let k = 0; k < SIDES; k++) {
      const t = (k / SIDES) * Math.PI * 2;
      for (const [e, p] of [[0, a], [1, b]]) {
        const o = (i * SIDES * 2 + k * 2 + e) * 3;
        for (const [n, c] of [[0, 'x'], [1, 'y'], [2, 'z']]) {
          nor[o + n] = u[c] * Math.cos(t) + w[c] * Math.sin(t);
          pos[o + n] = p[c] + nor[o + n] * r;
        }
      }
      const q = i * SIDES * 2;
      const [p0, p1] = [q + k * 2, q + ((k + 1) % SIDES) * 2];
      idx.push(p0, p1, p0 + 1, p1, p1 + 1, p0 + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
