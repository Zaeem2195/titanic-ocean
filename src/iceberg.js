import * as THREE from 'three';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createIceTextures } from './textures.js';
import { hullHalfWidth, deckY } from './hullform.js';
import { DECKS } from './decks.js';
import { makeBody, stepBody, bodyMatrix, ABOARD, AIRBORNE, AFLOAT, GONE } from './loose.js';

function pseudoNoise3D(x, y, z) {
  const n1 = Math.sin(x * 2.1 + y * 1.3 + z * 1.7) * Math.cos(y * 2.4 - z * 1.9 + x * 0.8);
  const n2 = Math.sin(x * 4.7 - z * 3.9 + y * 2.9) * 0.5;
  const n3 = Math.cos(z * 7.3 + x * 6.1 - y * 5.2) * 0.25;
  const n4 = Math.sin(x * 13.1 + y * 11.7 - z * 9.3) * 0.12;
  return n1 * 0.6 + n2 * 0.9 + n3 + n4;
}

function makeIceMassGeometry(rx, ry, rz, detail = 4, seed = 1.0, sharpRidge = 0.30, yOffset = 0, isSubmerged = false) {
  const baseGeom = new THREE.IcosahedronGeometry(1, detail);
  baseGeom.deleteAttribute('normal');
  baseGeom.deleteAttribute('uv');
  const geom = mergeVertices(baseGeom, 1e-4);
  const pos = geom.attributes.position;
  const uvArray = new Float32Array(pos.count * 2);
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n = pseudoNoise3D(v.x * 1.55 + seed, v.y * 1.75 - seed * 0.7, v.z * 1.55 + seed * 0.4);
    const ridge = Math.abs(pseudoNoise3D(v.x * 2.8 - seed, v.y * 1.25, v.z * 2.8 + seed));
    let disp = 1.0 + n * 0.24 - ridge * sharpRidge;
    if (detail > 8) {
      // Fracture faces, meltwater gullies running down the walls, and old tide-line ledges
      const c1 = Math.abs(pseudoNoise3D(v.x * 1.9 + seed * 2.0, v.y * 0.8, v.z * 1.9 - seed));
      const c2 = Math.abs(pseudoNoise3D(v.x * 4.3 - seed, v.y * 1.5 + seed, v.z * 4.3));
      const gully = Math.pow(1 - Math.min(1, Math.abs(Math.sin(Math.atan2(v.z, v.x) * 13 + n * 5 + v.y * 1.5)) * 2.2), 2);
      const ledge = Math.sin(v.y * 34 + n * 7) * 0.007;
      disp += (0.5 - c1) * 0.075 + (0.5 - c2) * 0.03 - gully * 0.035 + ledge;
    }

    let x = v.x * rx * disp;
    let y = v.y * ry * (1.0 + n * 0.22);
    let z = v.z * rz * disp;

    // Taper upper ridges into rugged glacial spires & ledges
    if (y > 0) {
      const topT = Math.min(1, y / ry);
      const pinch = 1.0 - topT * 0.38;
      x *= pinch;
      z *= pinch;
      y += ridge * ry * 0.26 * topT;
    }

    // Concave horizontal wave-cut waterline erosion notch around world y = -1.2..+1.8m
    const worldY = y + yOffset;
    const notchDist = (worldY - 0.15) / 1.45;
    const notch = Math.exp(-(notchDist * notchDist));
    x *= 1.0 - 0.15 * notch;
    z *= 1.0 - 0.15 * notch;

    pos.setXYZ(i, x, y, z);
    uvArray[i * 2] = x * 0.032 + z * 0.024 + seed * 0.1;
    uvArray[i * 2 + 1] = worldY * 0.045 + z * 0.014 + 0.5;
  }
  pos.needsUpdate = true;
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvArray, 2));
  geom.computeVertexNormals();

  // Glacial vertex color gradient: deep turquoise keel -> icy waterline notch -> frosted snow slopes
  const norm = geom.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const deepIce = new THREE.Color(0x0d5872);
  const cyanWall = new THREE.Color(0xa3c0cc);
  const snowWhite = new THREE.Color(0xeaf0f3);
  const tmp = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i) + yOffset;
    const ny = norm.getY(i);
    if (isSubmerged || py < -0.5) {
      tmp.copy(deepIce).lerp(cyanWall, THREE.MathUtils.clamp((py + 14) / 14, 0, isSubmerged ? 0.45 : 1));
    } else if (ny < 0.42) {
      tmp.copy(cyanWall).lerp(snowWhite, THREE.MathUtils.clamp(ny * 0.8 + py * 0.018, 0.12, 0.65));
    } else {
      tmp.copy(cyanWall).lerp(snowWhite, THREE.MathUtils.clamp(0.45 + ny * 0.55 + py * 0.015, 0.45, 1));
    }
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geom;
}

/**
 * Create the smooth-shaded textured North Atlantic iceberg, submerged spur, and 18 floating growlers.
 */
export function createIceberg(anisotropy = 8) {
  const group = new THREE.Group();
  group.visible = false;

  const iceTex = createIceTextures(anisotropy);
  const iceMat = new THREE.MeshStandardMaterial({
    map: iceTex.map,
    normalMap: iceTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: iceTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
    vertexColors: true,
    flatShading: false,
    emissive: new THREE.Color(0x0a1c2a),
    emissiveIntensity: 0.08,
  });

  // Main towering Gibraltar-shaped pinnacle (~90m long, ~33m high, keel to -22m)
  const mainMass = new THREE.Mesh(makeIceMassGeometry(42, 28, 24, 52, 1.3, 0.30, 4), iceMat);
  mainMass.position.set(0, 4, 0);
  mainMass.castShadow = true;
  mainMass.receiveShadow = true;
  group.add(mainMass);

  // Secondary craggy shoulder spire
  const peak2 = new THREE.Mesh(makeIceMassGeometry(22, 25, 16, 36, 4.7, 0.34, 6), iceMat);
  peak2.position.set(-18, 6, 4);
  peak2.rotation.y = 0.4;
  peak2.castShadow = true;
  peak2.receiveShadow = true;
  group.add(peak2);

  // Leeward terraced shelf
  const peak3 = new THREE.Mesh(makeIceMassGeometry(21, 15, 16, 36, 8.2, 0.26, 1), iceMat);
  peak3.position.set(21, 1, 2);
  peak3.rotation.y = -0.35;
  peak3.castShadow = true;
  peak3.receiveShadow = true;
  group.add(peak3);

  // Low submerged deep-turquoise starboard ice spur (strictly underwater below y = -3m)
  const spur = new THREE.Mesh(makeIceMassGeometry(22, 2.6, 10.5, 3, 11.5, 0.22, -6.8, true), iceMat);
  spur.position.set(-14, -6.8, -19.5);
  spur.rotation.z = 0.06;
  spur.castShadow = true;
  spur.receiveShadow = true;
  group.add(spur);

  // 18 floating growlers & bergy bits bobbing around the berg & collision wake
  const growlerCount = 18;
  const growlerGeom = makeIceMassGeometry(1.4, 0.85, 1.15, 2, 15.1, 0.25, 0);
  const growlers = new THREE.InstancedMesh(growlerGeom, iceMat, growlerCount);
  growlers.castShadow = true;
  growlers.receiveShadow = true;
  group.add(growlers);

  let seed = 191299;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gItems = [];
  for (let i = 0; i < growlerCount; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = i < 12 ? 30 + rand() * 34 : 25 + rand() * 55;
    gItems.push({
      ox: i < 12 ? Math.cos(ang) * rad * 1.25 : 22 + rand() * 75,
      oz: i < 12 ? Math.sin(ang) * rad * 0.85 : -24 + rand() * 14,
      sx: 0.75 + rand() * 1.65,
      sy: 0.65 + rand() * 1.1,
      sz: 0.7 + rand() * 1.4,
      yaw: rand() * Math.PI * 2,
      phase: rand() * Math.PI * 2,
    });
  }
  const gDummy = new THREE.Object3D();

  return {
    group,
    iceMat,
    /** `wave(x, z)` gives the sea's height in the same frame as the berg's own position. */
    update(time, wave) {
      if (!group.visible) return;
      const x = group.position.x;
      const z = group.position.z;
      const h = wave(x, z);
      const hx = wave(x + 25, z) - wave(x - 25, z);
      const hz = wave(x, z + 20) - wave(x, z - 20);
      // A million tonnes of ice hardly notices the swell
      group.position.y = h * 0.08;
      group.rotation.z = Math.atan2(hx, 50) * 0.05;
      group.rotation.x = Math.atan2(-hz, 40) * 0.05;

      for (let i = 0; i < growlerCount; i++) {
        const g = gItems[i];
        const gw = wave(x + g.ox, z + g.oz);
        gDummy.position.set(g.ox, gw - group.position.y - 0.15, g.oz);
        gDummy.rotation.set(
          Math.sin(time * 1.3 + g.phase) * 0.14,
          g.yaw + time * 0.04,
          Math.cos(time * 1.1 + g.phase) * 0.14
        );
        gDummy.scale.set(g.sx, g.sy, g.sz);
        gDummy.updateMatrix();
        growlers.setMatrixAt(i, gDummy.matrix);
      }
      growlers.instanceMatrix.needsUpdate = true;
    },
  };
}

const rnd = Math.random;
const inv = new THREE.Matrix4();
const loc = new THREE.Vector3();
const rel = new THREE.Vector3();
const nrm = new THREE.Vector3();
const deckV = new THREE.Vector3();
const qi = new THREE.Quaternion();
const mOut = new THREE.Matrix4();

const foreDeckAt = (x) => (x > 98.2 && x < 133 ? DECKS.fore : x > 77 && x < 97.8 ? DECKS.foreWell : x > 62.8 && x < 74.6 ? DECKS.terrace : null);

/** Ice coming down on the forward decks: bounces off the planking, or off the ship's side and into the sea. */
function landOnShip(b, env) {
  const f = env.bow;
  loc.copy(b.p).applyMatrix4(inv.copy(f.m).invert());
  const d = foreDeckAt(loc.x);
  if (!d) return false;
  const y = d.y(loc.x);
  const half = d.half(loc.x);
  const r = 0.22 * b.scale;
  if (loc.y > y + r || loc.y < y - 1.4 || Math.abs(loc.z) > half + 0.4) {
    // Against the plating below deck level
    const w = hullHalfWidth(loc.x, Math.min(loc.y, y)) + r;
    if (loc.y < y && loc.y > -3 && Math.abs(loc.z) < w && Math.abs(loc.z) > w - 2.5) {
      const s = Math.sign(loc.z);
      loc.z = s * w;
      b.p.copy(loc).applyMatrix4(f.m);
      nrm.set(0, 0, s).applyQuaternion(f.q);
      const into = b.v.dot(nrm);
      if (into < 0) b.v.addScaledVector(nrm, -into * 1.25);
    }
    return false;
  }
  loc.y = y + r;
  b.p.copy(loc).applyMatrix4(f.m);
  env.velocityOf('bow', loc, deckV);
  nrm.set(0, 1, 0).applyQuaternion(f.q);
  rel.subVectors(b.v, deckV);
  const into = rel.dot(nrm);
  if (into < -1.4) {
    // Ice is brittle: most of the energy goes into cracking
    rel.addScaledVector(nrm, -into * (1.2 + rnd() * 0.12)).multiplyScalar(0.8);
    b.v.addVectors(rel, deckV);
    b.w.set((rnd() - 0.5) * 7, (rnd() - 0.5) * 7, (rnd() - 0.5) * 7);
    return true;
  }
  rel.addScaledVector(nrm, -into).applyQuaternion(qi.copy(f.q).invert());
  b.v.copy(rel);
  b.v.y = 0;
  b.aboardQ = qi.multiply(b.q).clone();
  b.p.copy(loc);
  b.half = 'bow';
  b.deck = d;
  b.lie = r;
  b.mode = ABOARD;
  return true;
}

/** Ice knocked off the berg's flank as the bow grinds past it. */
export function createImpactIceChunks(iceMat) {
  const COUNT = 260;
  const geoms = [
    makeIceMassGeometry(0.62, 0.44, 0.52, 1, 27.3, 0.32, 0),
    makeIceMassGeometry(0.5, 0.36, 0.66, 1, 41.9, 0.4, 0),
  ];
  const group = new THREE.Group();
  const meshes = geoms.map((g) => {
    const m = new THREE.InstancedMesh(g, iceMat, COUNT / 2);
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
    return m;
  });
  const bodies = [];
  for (let i = 0; i < COUNT; i++) bodies.push(makeBody({ mode: GONE, hold: 0.16, slide: 0.1, bounce: 0.3, lift: 1.12, drag: 1.5, slips: true, landing: landOnShip, phase: i * 2.4 }));
  let next = 0;

  return {
    group,
    bodies,
    reset() {
      next = 0;
      for (const b of bodies) b.mode = GONE;
      group.visible = false;
    },
    /** Break one lump off the ice wall at `p`, moving with the ice (`carry`), falling inboard toward `inward`. */
    shed(p, inward, carryX, carryZ, big = 1) {
      const b = bodies[next];
      next = (next + 1) % COUNT;
      group.visible = true;
      b.mode = AIRBORNE;
      b.aboardQ = null;
      b.scale = (0.22 + Math.pow(rnd(), 2.6) * 1.15) * big;
      b.size = 0.8;
      b.p.copy(p);
      const s = 0.4 + rnd() * 3.4;
      b.v.set(carryX + inward.x * s + (rnd() - 0.5) * 2.4, (rnd() - 0.25) * 3.2, carryZ + inward.z * s + (rnd() - 0.5) * 1.2);
      b.q.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
      b.w.set((rnd() - 0.5) * 5, (rnd() - 0.5) * 5, (rnd() - 0.5) * 5);
      b.yaw = rnd() * 6;
    },
    step(dt, env, t) {
      for (const b of bodies) {
        if (b.mode === GONE) continue;
        stepBody(b, dt, env, t);
        if (b.mode === ABOARD) b.p.y = (b.deck ? b.deck.y(b.p.x) : deckY(b.p.x)) + (b.lie || 0);
      }
    },
    show(env) {
      if (!group.visible) return;
      const half = COUNT / 2;
      for (let i = 0; i < COUNT; i++) meshes[i < half ? 0 : 1].setMatrixAt(i % half, bodyMatrix(bodies[i], env, mOut));
      for (const m of meshes) m.instanceMatrix.needsUpdate = true;
    },
  };
}

/**
 * Create a painted red-and-white canvas lifebuoy texture.
 */
function createLifebuoyTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f2ede4';
  ctx.fillRect(0, 0, 64, 32);
  ctx.fillStyle = '#b42228';
  ctx.fillRect(8, 0, 8, 32);
  ctx.fillRect(24, 0, 8, 32);
  ctx.fillRect(40, 0, 8, 32);
  ctx.fillRect(56, 0, 8, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const woodPaint = (g, hex) => {
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.attributes.position.count;
  const c = new THREE.Color(hex);
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return out;
};

const slab = (w, h, d, x, y, z, hex) => woodPaint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

/**
 * Wreckage: deck planks, panelled doors, crates, barrels, lifebuoys and deck chairs torn loose when the hull
 * opens, or let go by the sinking stern. Each piece leaves the ship where the ship really is, floats up at
 * the speed its own buoyancy gives it, bursts through the surface and drifts apart on the swell.
 */
export function createDebrisField(shipData) {
  const group = new THREE.Group();
  group.visible = false;
  const woodMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 });

  const door = [slab(0.95, 0.055, 2.1, 0, 0, 0, 0x6a4326)];
  for (const [w, d, x, z] of [[0.3, 0.72, -0.2, 0.52], [0.3, 0.72, 0.2, 0.52], [0.3, 0.72, -0.2, -0.45], [0.3, 0.72, 0.2, -0.45]]) door.push(slab(w, 0.075, d, x, 0, z, 0x7d5230));
  const crate = [slab(0.92, 0.72, 0.72, 0, 0, 0, 0x93703f)];
  for (const y of [-0.27, 0, 0.27]) crate.push(slab(0.97, 0.17, 0.77, 0, y, 0, 0xa98350));
  for (const x of [-0.42, 0.42]) crate.push(slab(0.1, 0.74, 0.8, x, 0, 0, 0x8a6638));
  const barrel = [woodPaint(new THREE.CylinderGeometry(0.31, 0.27, 0.45, 14).translate(0, 0.225, 0), 0x6b4a2c), woodPaint(new THREE.CylinderGeometry(0.27, 0.31, 0.45, 14).translate(0, -0.225, 0), 0x6b4a2c)];
  for (const y of [-0.3, 0, 0.3]) barrel.push(woodPaint(new THREE.CylinderGeometry(0.318 - Math.abs(y) * 0.08, 0.318 - Math.abs(y) * 0.08, 0.05, 14).translate(0, y, 0), 0x2e2f33));

  const kinds = [
    { n: 70, geom: slab(1, 0.05, 0.14, 0, 0, 0, 0xa37c50), mat: woodMat, size: 0.16, lift: 1.7, plank: true },
    { n: 12, geom: mergeGeometries(door), mat: woodMat, size: 0.16, lift: 1.65 },
    { n: 14, geom: mergeGeometries(crate), mat: woodMat, size: 0.75, lift: 1.9 },
    { n: 10, geom: mergeGeometries(barrel), mat: woodMat, size: 0.6, lift: 2.3, side: true },
    { n: 16, geom: new THREE.TorusGeometry(0.36, 0.09, 9, 20).rotateX(Math.PI / 2), mat: new THREE.MeshStandardMaterial({ map: createLifebuoyTexture(), roughness: 0.6 }), size: 0.2, lift: 3.2 },
    { n: 18, geom: shipData.chairFrameGeom, mat: shipData.teakChairMat, extra: [shipData.chairSlingGeom, shipData.canvasSlingMat], size: 0.35, lift: 1.5 },
    { n: 1, geom: shipData.collapsibleGeom, mat: shipData.collapsibleMat, size: 0.9, lift: 2.2, capsized: true },
  ];
  let seed = 191245;
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const items = [];
  for (const k of kinds) {
    const make = (g, m) => {
      const mesh = new THREE.InstancedMesh(g, m, k.n);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    };
    k.meshes = [make(k.geom, k.mat)];
    if (k.extra) k.meshes.push(make(...k.extra));
    for (let i = 0; i < k.n; i++) {
      const b = makeBody({ mode: GONE, size: k.size, lift: k.lift, drag: 1.1, wander: 0.16, phase: rand() * 20, yaw: rand() * 6.28 });
      if (k.plank) b.stretch = new THREE.Vector3(1.2 + rand() * 3.4, 1, 0.8 + rand() * 0.9);
      if (k.side) b.trimZ = Math.PI / 2;
      if (k.capsized) b.trimX = Math.PI;
      items.push({ b, k, i, early: rand() < 0.42, wait: rand(), a: rand(), c: rand(), d: rand() });
    }
  }

  return {
    group,
    reset() {
      group.visible = false;
      for (const it of items) {
        it.b.mode = GONE;
        it.out = false;
      }
    },
    /** `ev` holds the times of the break and the end; `stern` where the last of the ship pierces the sea. */
    step(dt, env, t, ev, stern) {
      for (const it of items) {
        const { b } = it;
        if (!it.out) {
          const due = it.early ? ev.break + 0.3 + it.wait * 4.5 : ev.gone - 5 + it.wait * 11;
          if (t < due) continue;
          it.out = true;
          group.visible = true;
          b.mode = AFLOAT;
          b.w.set((it.a - 0.5) * 4, (it.c - 0.5) * 4, (it.d - 0.5) * 4);
          b.q.set(it.a - 0.5, it.c - 0.5, it.d - 0.5, it.wait - 0.5).normalize();
          if (it.early) {
            // Spills from the torn end of whichever half is lower in the water
            loc.set(-22 - it.a * 2, -4 + it.c * 20, (it.d - 0.5) * 24);
            env.velocityOf('stern', loc, deckV);
            b.p.copy(loc).applyMatrix4(env.stern.m);
            b.v.copy(deckV).multiplyScalar(0.4);
            b.v.x += (it.wait - 0.3) * 5;
            b.v.z += (it.d - 0.5) * 6;
            if (b.p.y > 1.5) b.mode = AIRBORNE;
          } else {
            const r = 4 + it.a * 13;
            b.p.set(stern.x + Math.cos(it.c * 6.28) * r, -4 - it.d * 16, stern.z + Math.sin(it.c * 6.28) * r);
            b.v.set(Math.cos(it.c * 6.28) * 0.8, 0, Math.sin(it.c * 6.28) * 0.8);
          }
          if (it.k.capsized) {
            b.p.y = Math.max(b.p.y, -5);
            b.p.z -= 16;
          }
        }
        // The last of the up-rushing air and water spreads the wreckage outward
        if (b.mode === AFLOAT && stern.push > 0) {
          const dx = b.p.x - stern.x;
          const dz = b.p.z - stern.z;
          const d = Math.max(3, Math.hypot(dx, dz));
          const k = (stern.push * 5 * dt) / d;
          b.v.x += dx * k * 0.35;
          b.v.z += dz * k * 0.35;
        }
        stepBody(b, dt, env, t);
      }
    },
    show(env) {
      if (!group.visible) return;
      for (const it of items) {
        bodyMatrix(it.b, env, mOut);
        for (const m of it.k.meshes) m.setMatrixAt(it.i, mOut);
      }
      for (const k of kinds) for (const m of k.meshes) m.instanceMatrix.needsUpdate = true;
    },
  };
}
