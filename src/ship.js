import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mergeStaticMeshes } from './batch.js';
import { createPassengers } from './passengers.js';
import { boatGeometry, DAVIT, davitTip } from './lifeboats.js';
import * as fit from './fittings.js';
import {
  makeHullTextures,
  makePlatingNormal,
  makeDeckTextures,
  makeFunnelTextures,
  makePortholeTextures,
  makeWeatherTexture,
  makeWindowTextures,
  makeNameplateTexture,
  makeNoticeTexture,
  makeFlagTexture,
} from './textures.js';
import {
  HALF_L,
  FORECASTLE_X,
  POOP_X,
  HOUSE_FWD_X,
  HOUSE_AFT_X,
  sheerY,
  deckY,
  shellTopY,
  keelY,
  sternX,
  hullHalfWidth,
  COUNTER_TOP,
} from './hullform.js';

export const BREAK_X = -22.0;

/**
 * Build smooth hull shell and teak deck geometry, split seamlessly at BREAK_X = -22.
 */
function createHullGeometries() {
  const numStations = 150;
  const xs = [];
  for (let i = 0; i <= numStations; i++) {
    const u = (i / numStations) * 2 - 1;
    // Stations bunch up toward the ends, where the lines curve hardest
    xs.push((1.3 * u - 0.3 * u * u * u) * HALF_L);
  }
  // Paired stations give crisp vertical breaks at the forecastle, poop and well-deck bulwarks
  for (const bx of [FORECASTLE_X, POOP_X, HOUSE_FWD_X, HOUSE_AFT_X]) {
    xs.push(bx - 0.01, bx + 0.01);
  }
  xs.push(BREAK_X);
  xs.sort((a, b) => a - b);
  // Right aft the shell is laid out along its waterlines instead (see the counter below)
  const TAIL_X = -100;
  xs.push(TAIL_X);
  xs.splice(0, xs.length, ...xs.filter((x) => x >= TAIL_X).sort((a, b) => a - b));
  const breakIdx = xs.indexOf(BREAK_X);
  const last = xs.length - 1;

  const heights = [0, 0.012, 0.035, 0.075, 0.135, 0.21, 0.3, 0.4, 0.5, 0.59, 0.68, 0.76, 0.84, 0.92, 1.0].flatMap((h, i, all) => (i ? [(all[i - 1] + h) / 2, h] : [h]));
  const sideCount = heights.length;
  const ringCount = sideCount * 2 + 1;

  // Stations of the counter run from TAIL_X to wherever each level closes on the centreline, drawn
  // together toward the end so that the curve round the stern stays smooth
  const TAIL = 52;
  const reach = (i) => 1 - (1 - i / TAIL) ** 2;
  const tailTop = shellTopY(TAIL_X);
  const tailPoint = (i, k) => {
    let y = -10.5 + (tailTop + 10.5) * heights[k];
    const end = sternX(y);
    const x = TAIL_X + (end - TAIL_X) * reach(i);
    if (y > COUNTER_TOP) y = COUNTER_TOP + ((y - COUNTER_TOP) / (tailTop - COUNTER_TOP)) * (shellTopY(x) - COUNTER_TOP);
    return { x, y, z: i === TAIL ? 0 : hullHalfWidth(x, y) };
  };

  const stations = xs.map((x) => {
    const ky = keelY(x);
    const top = shellTopY(x);
    const ring = [];
    for (let k = sideCount - 1; k >= 0; k--) {
      const y = ky + (top - ky) * heights[k];
      ring.push({ x, y, z: -hullHalfWidth(x, y) });
    }
    ring.push({ x, y: ky, z: 0 });
    for (let k = 0; k < sideCount; k++) {
      const y = ky + (top - ky) * heights[k];
      ring.push({ x, y, z: hullHalfWidth(x, y) });
    }
    return { x, ring };
  });

  const finish = (pos, uv, idx) => {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (idx) geom.setIndex(idx);
    geom.computeVertexNormals();
    return geom;
  };

  const buildShellSection = (i0, i1, counter = false) => {
    const pos = [];
    const uvs = [];
    const idx = [];
    for (let i = i0; i <= i1; i++) {
      for (const p of stations[i].ring) {
        pos.push(p.x, p.y, p.z);
        uvs.push(p.x / 18.0, (p.y + 10.5) / 9.0);
      }
    }
    for (let k = 0; k < i1 - i0; k++) {
      for (let j = 0; j < ringCount - 1; j++) {
        const a = k * ringCount + j;
        const b = (k + 1) * ringCount + j;
        idx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    if (counter) {
      // Continue aft from the first ring; both sides share the vertices down the centreline
      const base = pos.length / 3;
      const at = (i, j) => (i === 0 ? j : base + (i - 1) * ringCount + (i === TAIL && j < sideCount ? ringCount - 1 - j : j));
      const run = new Array(sideCount).fill(0);
      for (let i = 1; i <= TAIL; i++) {
        const row = heights.map((_, k) => {
          const p = tailPoint(i, k);
          const q = tailPoint(i - 1, k);
          run[k] += Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z);
          return { ...p, u: (TAIL_X - run[k]) / 18.0 };
        });
        for (let j = 0; j < ringCount; j++) {
          const p = row[j < sideCount ? sideCount - 1 - j : j === sideCount ? 0 : j - sideCount - 1];
          pos.push(p.x, p.y, j < sideCount ? -p.z : j === sideCount ? 0 : p.z);
          uvs.push(p.u, (p.y + 10.5) / 9.0);
        }
        for (let j = 0; j < ringCount - 1; j++) {
          const [a, b, c, d] = [at(i, j), at(i - 1, j), at(i - 1, j + 1), at(i, j + 1)];
          idx.push(a, b, c, a, c, d);
        }
      }
    }
    return finish(pos, uvs, idx);
  };

  const buildDeckSection = (i0, i1, counter = false) => {
    const pos = [];
    const uvs = [];
    const idx = [];
    const line = xs.slice(i0, i1 + 1);
    if (counter) for (let i = 1; i <= TAIL; i++) line.unshift(tailPoint(i, sideCount - 1).x);
    for (const x of line) {
      const y = deckY(x);
      const z = Math.max(0.05, hullHalfWidth(x, y) - 0.04);
      pos.push(x, y, -z, x, y, z);
      uvs.push(x / 12.0, -z / 6.0, x / 12.0, z / 6.0);
    }
    for (let k = 0; k < line.length - 1; k++) {
      const p0 = k * 2;
      idx.push(p0, p0 + 1, p0 + 3, p0, p0 + 3, p0 + 2);
    }
    return finish(pos, uvs, idx);
  };

  const buildEndCap = (station, isBow) => {
    const pos = [];
    const uvs = [];
    const tri = (a, b, c) => {
      for (const p of isBow ? [a, b, c] : [a, c, b]) {
        pos.push(p.x, p.y, p.z);
        uvs.push(p.z / 18.0, (p.y + 10.5) / 9.0);
      }
    };
    const r = station.ring;
    for (let j = 0; j < sideCount - 1; j++) {
      const l0 = r[j];
      const l1 = r[j + 1];
      const r0 = r[ringCount - 1 - j];
      const r1 = r[ringCount - 2 - j];
      tri(l0, r0, r1);
      tri(l0, r1, l1);
    }
    return finish(pos, uvs, null);
  };

  return {
    sternHullGeom: buildShellSection(0, breakIdx, true),
    bowHullGeom: buildShellSection(breakIdx, last),
    sternDeckGeom: buildDeckSection(0, breakIdx, true),
    bowDeckGeom: buildDeckSection(breakIdx, last),
    bowCapGeom: buildEndCap(stations[last], true),
  };
}

/**
 * Torn steel fracture bulkhead shown only once the hull breaks apart at BREAK_X.
 */
function createFractureBulkhead(isBowSide) {
  const grp = new THREE.Group();
  grp.visible = false;

  const tornMat = new THREE.MeshStandardMaterial({
    color: 0x15181d,
    roughness: 0.88,
    metalness: 0.55,
  });
  const rustBulkMat = new THREE.MeshStandardMaterial({
    color: 0x3b241c,
    roughness: 0.9,
    metalness: 0.35,
  });
  const emberMat = new THREE.MeshStandardMaterial({
    color: 0x26120a,
    emissive: new THREE.Color(0xff420e),
    emissiveIntensity: 0.0,
    roughness: 0.78,
    metalness: 0.35,
  });
  const cableMat = new THREE.LineBasicMaterial({ color: 0x16181c });

  const sign = isBowSide ? 1 : -1;
  const bx = BREAK_X + sign * 0.12;

  // Hull-contour cross-section plate matching hullHalfWidth(BREAK_X, y)
  const hullShape = new THREE.Shape();
  const yPts = [-10.2, -7.2, -4.0, 0.0, 4.5, 8.5, 11.2];
  hullShape.moveTo(0, -10.2);
  for (let i = 1; i < yPts.length; i++) {
    hullShape.lineTo(hullHalfWidth(BREAK_X, yPts[i]), yPts[i]);
  }
  for (let i = yPts.length - 1; i >= 1; i--) {
    hullShape.lineTo(-hullHalfWidth(BREAK_X, yPts[i]), yPts[i]);
  }
  hullShape.closePath();

  const hullSectionGeom = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.45,
    bevelEnabled: false,
  });
  hullSectionGeom.translate(0, 0, -0.225);
  hullSectionGeom.rotateY(Math.PI / 2);
  const mainPlate = new THREE.Mesh(hullSectionGeom, tornMat);
  mainPlate.position.set(bx, 0, 0);
  grp.add(mainPlate);

  // Superstructure broken decks & interior steel deck shelves
  const superPlate = new THREE.Mesh(new THREE.BoxGeometry(0.55, 5.8, 24.0), rustBulkMat);
  superPlate.position.set(bx, 13.8, 0);
  grp.add(superPlate);

  for (const dy of [-5.8, -2.6, 0.6, 4.0, 7.6, 11.1, 13.6, 16.0]) {
    const hw = dy < 11.5 ? hullHalfWidth(BREAK_X, dy) * 0.94 : 11.6;
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.26, hw * 2), tornMat);
    shelf.position.set(bx - sign * 0.55, dy, 0);
    shelf.rotation.z = -sign * 0.1;
    grp.add(shelf);
  }

  // Jagged torn steel ribs, ripped hull plating & glowing dying boiler embers
  for (let k = -4; k <= 4; k++) {
    const isEmber = Math.abs(k) <= 2;
    const shard = new THREE.Mesh(
      new THREE.BoxGeometry(1.8 + (Math.abs(k) % 2) * 0.9, 3.6 + (Math.abs(k * 3) % 4) * 1.6, 2.2),
      isEmber && k % 2 === 0 ? emberMat : k % 2 === 0 ? tornMat : rustBulkMat
    );
    shard.position.set(bx - sign * (0.55 + (Math.abs(k) % 2) * 0.35), -1.5 + ((k + 4) % 4) * 4.2, k * 2.75);
    shard.rotation.z = (k % 2 === 0 ? 1 : -1) * 0.26;
    grp.add(shard);
  }
  const keelSnag = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 5.4), tornMat);
  keelSnag.position.set(bx - sign * 0.75, -8.4, 0);
  keelSnag.rotation.z = -sign * 0.24;
  grp.add(keelSnag);

  // Broken dangling vertical steel cables & piping
  const cablePts = [];
  for (let k = -3; k <= 3; k++) {
    const cz = k * 3.4;
    const topY = 12.5 + (Math.abs(k) % 2) * 3.5;
    cablePts.push(bx - sign * 0.55, topY, cz, bx - sign * 1.15, topY - 4.5 - Math.abs(k) * 0.8, cz + 0.4);
  }
  const cGeom = new THREE.BufferGeometry();
  cGeom.setAttribute('position', new THREE.Float32BufferAttribute(cablePts, 3));
  grp.add(new THREE.LineSegments(cGeom, cableMat));

  grp.userData.emberMat = emberMat;
  return grp;
}

function cloneTexRepeat(tex, rx, ry) {
  const cloned = tex.clone();
  cloned.repeat.set(rx, ry);
  cloned.needsUpdate = true;
  return cloned;
}

function makeScaledDeckMaterial(deckTex, length, width) {
  const rx = Math.max(0.5, length / 12.0);
  const ry = Math.max(0.5, width / 6.0);
  return new THREE.MeshStandardMaterial({
    map: cloneTexRepeat(deckTex.map, rx, ry),
    normalMap: cloneTexRepeat(deckTex.normalMap, rx, ry),
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: cloneTexRepeat(deckTex.roughnessMap, rx, ry),
    roughness: 1.0,
    metalness: 0.02,
  });
}

/**
 * Years of salt, rain and coal smoke on white paint: broad staining, vertical runs and rust specks,
 * laid out from ship coordinates so nothing repeats from one deckhouse to the next.
 */
function weatherize(material, weatherTex) {
  material.userData.batchable = true;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWeather = { value: weatherTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPaintPos;\nvarying vec3 vPaintN;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPaintPos = position;
        vPaintN = normal;
        #ifdef USE_INSTANCING
          vPaintPos = (instanceMatrix * vec4(position, 1.0)).xyz;
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vPaintPos;\nvarying vec3 vPaintN;\nuniform sampler2D uWeather;\nfloat paintStain;'
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float flat_ = smoothstep(0.5, 0.8, abs(vPaintN.y));
          vec2 wall = vec2(vPaintPos.x + vPaintPos.z * 0.83, vPaintPos.y);
          vec2 suv = mix(wall, vPaintPos.xz, step(0.5, flat_));
          vec3 near_ = texture2D(uWeather, suv / 7.0).rgb;
          vec3 far_ = texture2D(uWeather, suv / 31.0 + 0.37).rgb;
          paintStain = clamp(far_.g * 1.5 + near_.g * 0.7, 0.0, 1.0);
          float run = near_.r * (1.0 - flat_) * (0.45 + far_.g);
          float rust = smoothstep(0.55, 0.95, near_.b * (0.4 + far_.r * 1.6)) + run * smoothstep(0.32, 0.6, far_.r) * 0.8;
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.80, 0.765, 0.70), paintStain * 0.75);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.60, 0.55, 0.47), clamp(run, 0.0, 1.0) * 0.55);
          diffuseColor.rgb *= mix(vec3(1.0), vec3(0.62, 0.36, 0.19), clamp(rust, 0.0, 1.0) * 0.42);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = min(1.0, roughnessFactor + paintStain * 0.16);'
      );
  };
  material.customProgramCacheKey = () => 'titanic-weathered-paint';
  return material;
}

function createDeckhouseBox(
  length,
  height,
  width,
  x,
  baseY,
  whiteMat,
  winTex,
  platingNormal,
  registerEmissive,
  topMat = null
) {
  const geom = new THREE.BoxGeometry(length, height, width);
  const windowMat = (span) => {
    const rep = Math.max(1, Math.round(span / 15));
    const mat = new THREE.MeshStandardMaterial({
      map: cloneTexRepeat(winTex.map, rep, 1),
      normalMap: cloneTexRepeat(winTex.normalMap, rep, 1),
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: cloneTexRepeat(winTex.roughnessMap, rep, 1),
      emissive: new THREE.Color(0xffc27a),
      emissiveMap: cloneTexRepeat(winTex.emissiveMap, rep, 1),
      emissiveIntensity: 1.5,
      roughness: 1.0,
      metalness: 0.0,
    });
    mat.map.offset.x = mat.normalMap.offset.x = mat.roughnessMap.offset.x = mat.emissiveMap.offset.x =
      Math.abs(Math.sin(x * 3.7 + baseY)) % 1;
    registerEmissive(mat, 1.15, false, x, baseY + height * 0.5);
    return weatherize(mat, winTex.weather);
  };
  const sideMat = windowMat(length);
  const endMat = windowMat(width);

  const mesh = new THREE.Mesh(geom, [
    endMat,
    endMat,
    topMat || whiteMat,
    whiteMat,
    sideMat,
    sideMat,
  ]);
  mesh.position.set(x, baseY + height / 2, 0);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createAnimatedFlag(texture, width, height, phaseOffset) {
  const geom = new THREE.PlaneGeometry(width, height, 16, 4);
  geom.translate(-width * 0.5, 0, 0);

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: texture },
      uTime: { value: 0 },
      uPhase: { value: phaseOffset },
      uBlow: { value: 1 }, // how hard it is being blown: 0 hangs limp, 1 stands straight out
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPhase;
      uniform float uBlow;
      varying vec2 vUv;
      varying float vWave;
      void main() {
        vUv = uv;
        float fly = 1.0 - uv.x;
        float wave = sin(fly * 10.5 - uTime * 7.8 + uPhase) * 0.65
                   + sin(fly * 18.0 - uTime * 11.2 + uPhase * 1.7) * 0.35;
        vec3 pos = position;
        pos.z += wave * fly * 0.42 * (0.55 + 0.45 * uBlow);
        pos.y += cos(fly * 7.0 - uTime * 5.2 + uPhase) * fly * 0.09;
        // With little wind the fly drops and the cloth folds in toward the staff
        float hang = 1.0 - smoothstep(0.12, 0.75, uBlow);
        float reach_ = -position.x;
        pos.y -= hang * reach_ * (0.35 + 0.55 * fly);
        pos.x += hang * reach_ * (0.20 + 0.42 * fly);
        pos.z += hang * sin(fly * 7.0 + uv.y * 2.0) * 0.14 * fly;
        vWave = wave * fly * (0.6 + 0.4 * uBlow) + hang * sin(fly * 9.0) * 0.6;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vWave;
      void main() {
        vec4 tex = texture2D(uMap, vec2(1.0 - vUv.x, vUv.y));
        if (tex.a < 0.15) discard;
        float shade = clamp(0.84 + vWave * 0.22, 0.58, 1.12);
        gl_FragColor = vec4(tex.rgb * shade, tex.a);
      }
    `,
  });

  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = true;
  return { mesh, material: mat };
}

/**
 * Build the RMS Titanic replica split cleanly at BREAK_X = -22 for intact sailing + dramatic break-up.
 */
export function createTitanic(anisotropy = 8) {
  const group = new THREE.Group();

  const bowPivot = new THREE.Group();
  bowPivot.position.set(BREAK_X, 0, 0);
  group.add(bowPivot);

  const bowRoot = new THREE.Group();
  bowRoot.position.set(-BREAK_X, 0, 0);
  bowPivot.add(bowRoot);

  const sternPivot = new THREE.Group();
  sternPivot.position.set(BREAK_X, 0, 0);
  group.add(sternPivot);

  const sternRoot = new THREE.Group();
  sternRoot.position.set(-BREAK_X, 0, 0);
  sternPivot.add(sternRoot);

  const addPart = (obj, x) => {
    if (x >= BREAK_X) bowRoot.add(obj);
    else sternRoot.add(obj);
  };

  const emissiveMaterials = [];
  const emissiveRecords = [];
  const dyingOrange = new THREE.Color(0xff3d0c);
  const registerEmissive = (mat, scale = 1.0, isNav = false, zoneX = 0, zoneY = 12.0) => {
    emissiveMaterials.push(mat);
    emissiveRecords.push({
      mat,
      baseColor: mat.emissive.clone(),
      scale,
      isNav,
      zoneX,
      zoneY,
      baseIntensity: mat.emissiveIntensity,
    });
  };

  const flagMaterials = [];
  const flagMeshes = [];
  let flagAway = null;
  let flagTime = 0;

  // Procedural textures
  const hullTex = makeHullTextures(anisotropy);
  const platingNormal = makePlatingNormal(anisotropy);
  const deckTex = makeDeckTextures(anisotropy);
  const funnelTex = makeFunnelTextures(anisotropy);
  const winTex = makeWindowTextures(anisotropy);
  winTex.weather = makeWeatherTexture(anisotropy);
  const portTex = makePortholeTextures();

  // 1. Smooth Hull with waterline wetness modulation, split cleanly at BREAK_X
  const {
    sternHullGeom,
    bowHullGeom,
    sternDeckGeom,
    bowDeckGeom,
    bowCapGeom,
  } = createHullGeometries();

  const nameTex = makeNameplateTexture('TITANIC', anisotropy);
  const sternNameTex = makeNameplateTexture('TITANIC', anisotropy, 'LIVERPOOL');
  const hullUniforms = {
    uNameTex: { value: nameTex },
    uSternNameTex: { value: sternNameTex },
    uHullTime: { value: 0 },
    uWetTex: { value: null },
    uDrench: { value: new THREE.Vector4(0, 0, 0, 0) }, // water level at the stem and 40 m aft, height of the splash, strength
    uGlint: { value: new THREE.Color(0, 0, 0) },
  };
  const hullMat = new THREE.MeshStandardMaterial({
    map: hullTex.map,
    normalMap: hullTex.normalMap,
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughnessMap: hullTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });

  // The paint scheme is evaluated per pixel from hull coordinates, so every line stays razor sharp
  hullMat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, hullUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHull;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHull = position;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vHull;
        uniform sampler2D uNameTex;
        uniform sampler2D uSternNameTex;
        uniform float uHullTime;
        uniform vec3 uGlint;
        uniform sampler2D uWetTex;
        uniform vec4 uDrench;
        float hullWet;
        float hullGold;
        float hullWhite;`
      )
      .replace(
        '#include <color_fragment>',
        `
        {
          float x = vHull.x, y = vHull.y;
          float aa = max(fwidth(y), 0.004);
          float sb = max(0.0, (x - 40.0) / 94.5), ss = max(0.0, (-40.0 - x) / 94.5);
          float sheer = 11.0 + 3.0 * sb * sb + 1.5 * ss * ss;
          vec3 weather = diffuseColor.rgb;
          float grime = dot(weather, vec3(0.333));

          vec3 paint = mix(vec3(0.200, 0.034, 0.024), vec3(0.0125, 0.0135, 0.0155), smoothstep(-aa, aa, y + 0.25));
          hullWhite = smoothstep(-aa, aa, y - (sheer - 0.28));
          paint = mix(paint, vec3(0.80, 0.785, 0.735), hullWhite);
          float gd = abs(y - (sheer - 0.82));
          hullGold = 1.0 - smoothstep(0.10, 0.10 + aa, gd);
          paint = mix(paint, vec3(0.86, 0.56, 0.16), hullGold);

          // Name on both bows and across the counter
          vec2 nuv = vec2((vHull.z > 0.0 ? x - 109.5 : 121.5 - x) / 12.0, (y - (sheer - 2.72)) / 1.5);
          if (nuv.x > 0.0 && nuv.x < 1.0 && nuv.y > 0.0 && nuv.y < 1.0) {
            // Facing starboard the bow points right, so the text runs aft to forward; mirrored to port
            float n = texture2D(uNameTex, nuv).a;
            paint = mix(paint, vec3(0.86, 0.56, 0.16), n);
            hullGold = max(hullGold, n);
          }
          if (x < -127.0) {
            // Laid along the curve of the plating, not projected through it
            float bend = vHull.z / 5.06;
            float along = 2.53 * (bend * sqrt(1.0 + bend * bend) + asinh(bend));
            vec2 suv = vec2((along + 5.2) / 10.4, (y - (sheer - 3.6)) / 2.6);
            if (suv.x > 0.0 && suv.x < 1.0 && suv.y > 0.0 && suv.y < 1.0) {
              float n = texture2D(uSternNameTex, suv).a;
              paint = mix(paint, vec3(0.86, 0.56, 0.16), n);
              hullGold = max(hullGold, n);
            }
          }
          diffuseColor.rgb = paint * weather;

          // Dried salt just above the waterline and faint streaks beneath scuppers
          float salt = exp(-pow((y - 1.5) / 1.1, 2.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.21, 0.215), salt * 0.10 * (1.4 - grime));
          float streakId = floor(x / 3.1);
          float sr = fract(sin(streakId * 91.7 + step(0.0, vHull.z) * 17.0) * 4375.5);
          float sx = abs(fract(x / 3.1) - 0.5) * 3.1;
          float streak = step(0.62, sr) * smoothstep(0.16, 0.0, sx) * smoothstep(sheer - 1.4, sheer - 1.6, y) * smoothstep(sheer - 3.0 - 6.0 * sr, sheer - 1.6, y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.060, 0.045), streak * 0.30 * (1.0 - hullGold));
          diffuseColor.rgb *= mix(0.62, 1.0, smoothstep(0.2, 2.2, y));

          // Plating drenched by the bow wave: dark and glossy, with water still streaming off it
          hullWet = 0.0;
          float aft = 134.5 - x;
          if (uDrench.w > 0.01 && aft < 70.0) {
            float level = mix(uDrench.x, uDrench.y, clamp(aft / 40.0, 0.0, 1.0));
            float up = y - level;
            float ragged = texture2D(uWetTex, vec2(x / 23.0, 0.31)).b * 0.5 + texture2D(uWetTex, vec2(x / 4.3, y / 16.0)).b * 0.3 + texture2D(uWetTex, vec2(x / 1.7, y / 5.0)).r * 0.35;
            float top = 0.7 + (0.6 + 1.25 * uDrench.z * exp(-max(aft - 7.0, 0.0) / 13.0)) * (0.35 + 1.3 * ragged) * smoothstep(-0.5, 3.0, aft);
            hullWet = (1.0 - smoothstep(top * 0.86, top, up)) * (0.65 + 0.35 * (1.0 - smoothstep(0.0, top, up))) * smoothstep(70.0, 45.0, aft) * uDrench.w;
            diffuseColor.rgb *= mix(1.0, 0.72, hullWet);
            // Rivulets run down and are swept aft
            vec2 run = vec2((x + up * 0.35) / 2.9, up / 13.0 + uHullTime * 0.11);
            float rill = texture2D(uWetTex, run).b * 0.55 + texture2D(uWetTex, run * vec2(2.7, 1.6) + 0.4).b * 0.45;
            rill = smoothstep(0.545, 0.70, rill) * (1.0 - smoothstep(top * 0.25, top * 0.95, up));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.40, 0.43, 0.44), rill * hullWet * 0.50);
          }
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.26 + 0.30 * roughnessFactor, 0.55, hullWhite);
        roughnessFactor = mix(roughnessFactor, 0.13, 1.0 - smoothstep(0.7, 2.6, vHull.y));
        roughnessFactor = mix(roughnessFactor, 0.30, hullGold);
        roughnessFactor = mix(roughnessFactor, 0.24, hullWet * 0.65);`
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.75, hullGold);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // Sunlight thrown back up off the waves, dancing over the lower plating
          vec2 c = vHull.xy * vec2(0.55, 0.95);
          float t = uHullTime;
          vec2 q = c + vec2(sin(c.y * 1.3 + t * 1.1), cos(c.x * 0.9 - t * 0.9)) * 0.55;
          vec2 r = c * 1.7 + vec2(cos(c.y * 0.8 - t * 1.4), sin(c.x * 1.2 + t * 1.2)) * 0.6;
          float web = 1.0 - min(abs(sin(q.x) + sin(q.y * 1.4 + t * 0.6)), abs(sin(r.x * 0.9 + 1.0) + cos(r.y)));
          web = pow(clamp(web, 0.0, 1.0), 7.0);
          float up = smoothstep(0.3, 1.2, vHull.y) * exp(-max(0.0, vHull.y - 1.0) / 3.6);
          totalEmissiveRadiance += 0.45 * uGlint * web * up * (0.02 + diffuseColor.rgb);
        }`
      );
  };
  hullMat.customProgramCacheKey = () => 'titanic-painted-hull';

  for (const [geom, target] of [
    [bowHullGeom, bowRoot],
    [bowCapGeom, bowRoot],
    [sternHullGeom, sternRoot],
  ]) {
    const m = new THREE.Mesh(geom, hullMat);
    m.castShadow = true;
    m.receiveShadow = true;
    target.add(m);
  }

  const hullDeckMat = new THREE.MeshStandardMaterial({
    map: deckTex.map,
    normalMap: deckTex.normalMap,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: deckTex.roughnessMap,
    roughness: 1.0,
    metalness: 0.02,
  });
  for (const [geom, target] of [
    [bowDeckGeom, bowRoot],
    [sternDeckGeom, sternRoot],
  ]) {
    const m = new THREE.Mesh(geom, hullDeckMat);
    m.castShadow = true;
    m.receiveShadow = true;
    target.add(m);
  }

  // Torn fracture bulkheads at x = BREAK_X (hidden during normal sailing)
  const bowFracture = createFractureBulkhead(true);
  const sternFracture = createFractureBulkhead(false);
  bowRoot.add(bowFracture);
  sternRoot.add(sternFracture);

  // Common materials
  const whiteMat = new THREE.MeshStandardMaterial({
    color: 0xe9e5db,
    normalMap: platingNormal,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.6,
    metalness: 0.0,
  });
  weatherize(whiteMat, winTex.weather);
  const woodDoorMat = new THREE.MeshStandardMaterial({ color: 0x4d2f1b, roughness: 0.6 });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1d1f22,
    roughness: 0.5,
    metalness: 0.15,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd6ae4a,
    roughness: 0.28,
    metalness: 0.85,
  });
  const bezelMat = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.45, metalness: 0.2 });
  // Painted iron, timber, rope and canvas of the deck fittings (see fittings.js), coloured by vertex
  const fitMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.04 });
  const addFit = (geom, x, y, z, ry = 0, mat = fitMat) => {
    const m = new THREE.Mesh(geom, mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true;
    addPart(m, x);
    return m;
  };

  // 3. Brass-bezeled Multi-tone Portholes split by BREAK_X and flood zone (fwd bow / mid bow / stern)
  const bowBezels = [];
  const sternBezels = [];
  const fwdBowBuckets = [[], [], [], []];
  const midBowBuckets = [[], [], [], []];
  const sternBuckets = [[], [], [], []];
  const dummy = new THREE.Object3D();
  let pSeed = 4242;
  const pRand = () => {
    pSeed = (pSeed * 16807) % 2147483647;
    return (pSeed - 1) / 2147483646;
  };

  for (let x = -126; x <= 126; x += 1.55) {
    const dy = sheerY(x);
    const raised = x > FORECASTLE_X + 1 || x < POOP_X - 1;
    for (const off of raised ? [-1.35, 3.0, 5.5, 8.0] : [3.0, 5.5, 8.0]) {
      const y = dy - off;
      if (y < 2.2) continue;
      // Real plating carried ports in uneven pairs with long gaps at bunkers and boiler casings
      const cell = Math.floor((x + 200) / 6.2);
      const slot = ((Math.floor((x + 200) / 1.55) % 4) + 4) % 4;
      const gap = Math.abs(Math.sin(cell * 12.9898 + off * 78.233) * 43758.5453) % 1;
      if (slot === 3 || (gap < 0.3 && slot !== 0) || gap < 0.1) continue;
      if (off === 3.0 && x > 107 && x < 124) continue;

      for (const side of [-1, 1]) {
        const z = hullHalfWidth(x, y);
        const eps = 0.4;
        const dzdx = (hullHalfWidth(x + eps, y) - hullHalfWidth(x - eps, y)) / (2 * eps);
        const dzdy = (hullHalfWidth(x, y + eps) - hullHalfWidth(x, y - eps)) / (2 * eps);
        const normal = new THREE.Vector3(-side * dzdx, -side * dzdy, side).normalize();

        dummy.position.set(x, y, side * z).addScaledVector(normal, 0.04);
        dummy.lookAt(dummy.position.clone().add(normal));
        dummy.updateMatrix();
        const mat4 = dummy.matrix.clone();

        const r = pRand();
        const b = r < 0.52 ? 0 : r < 0.70 ? 1 : r < 0.88 ? 2 : 3;
        if (x >= BREAK_X) {
          bowBezels.push(mat4);
          if (x >= 38) fwdBowBuckets[b].push(mat4);
          else midBowBuckets[b].push(mat4);
        } else {
          sternBezels.push(mat4);
          sternBuckets[b].push(mat4);
        }
      }
    }
  }

  // Glass, a proud brass-and-iron rim, and the curved 'eyebrow' that sheds water above it
  const portholeGeom = new THREE.CircleGeometry(0.2, 16);
  const bezelGeom = mergeGeometries([
    new THREE.TorusGeometry(0.222, 0.036, 6, 18),
    new THREE.TorusGeometry(0.33, 0.024, 5, 10, Math.PI * 0.8).rotateZ(Math.PI * 0.1).translate(0, 0.02, 0.01),
  ]);

  for (const [arr, target] of [
    [bowBezels, bowRoot],
    [sternBezels, sternRoot],
  ]) {
    const im = new THREE.InstancedMesh(bezelGeom, bezelMat, arr.length);
    for (let i = 0; i < arr.length; i++) im.setMatrixAt(i, arr[i]);
    im.instanceMatrix.needsUpdate = true;
    target.add(im);
  }

  const portholeDarkMat = new THREE.MeshStandardMaterial({ map: portTex.map, roughness: 0.05, metalness: 0.0 });
  const bucketDefs = [
    { hex: 0xff9a44, scale: 0.55 },
    { hex: 0xffb866, scale: 0.95 },
    { hex: 0xffd59a, scale: 1.4 },
  ];
  const makePortholeZoneMats = (zoneX, zoneY) => [
    portholeDarkMat,
    ...bucketDefs.map(({ hex, scale }) => {
      const m = new THREE.MeshStandardMaterial({
        map: portTex.map,
        emissive: new THREE.Color(hex),
        emissiveMap: portTex.emissiveMap,
        emissiveIntensity: 1.5,
        roughness: 0.08,
      });
      registerEmissive(m, scale, false, zoneX, zoneY);
      return m;
    }),
  ];

  for (const [buckets, target, zoneX, zoneY] of [
    [fwdBowBuckets, bowRoot, 82, 6.5],
    [midBowBuckets, bowRoot, 8, 6.5],
    [sternBuckets, sternRoot, -75, 6.5],
  ]) {
    const matsZone = makePortholeZoneMats(zoneX, zoneY);
    for (let b = 0; b < 4; b++) {
      const arr = buckets[b];
      if (arr.length === 0) continue;
      const im = new THREE.InstancedMesh(portholeGeom, matsZone[b], arr.length);
      for (let k = 0; k < arr.length; k++) im.setMatrixAt(k, arr[k]);
      im.instanceMatrix.needsUpdate = true;
      target.add(im);
    }
  }

  // 4. Superstructure split cleanly at BREAK_X = -22
  // B deck: stern [-80..-22] (len 58, cx -51), bow [-22..75] (len 97, cx 26.5)
  sternRoot.add(
    createDeckhouseBox(58, 2.8, 27, -51, 11.0, whiteMat, winTex, platingNormal, registerEmissive, makeScaledDeckMaterial(deckTex, 58, 27))
  );
  bowRoot.add(
    createDeckhouseBox(97, 2.8, 27, 26.5, 11.0, whiteMat, winTex, platingNormal, registerEmissive, makeScaledDeckMaterial(deckTex, 97, 27))
  );

  // A deck teak floor slab: stern [-70..-22] (len 48, cx -46), bow [-22..62] (len 84, cx 20)
  for (const [len, cx, target] of [
    [48, -46, sternRoot],
    [84, 20, bowRoot],
  ]) {
    const floorMat = makeScaledDeckMaterial(deckTex, len, 25);
    const slab = new THREE.Mesh(new THREE.BoxGeometry(len, 0.14, 25), [
      whiteMat,
      whiteMat,
      floorMat,
      whiteMat,
      whiteMat,
      whiteMat,
    ]);
    slab.position.set(cx, 13.82 + 0.07, 0);
    slab.castShadow = true;
    slab.receiveShadow = true;
    target.add(slab);
  }

  // Inner A-deck cabin bulkhead: stern [-68..-22] (len 46, cx -45), bow [-22..60] (len 82, cx 19)
  sternRoot.add(
    createDeckhouseBox(46, 2.75, 20.6, -45, 13.86, whiteMat, winTex, platingNormal, registerEmissive)
  );
  bowRoot.add(
    createDeckhouseBox(82, 2.75, 20.6, 19, 13.86, whiteMat, winTex, platingNormal, registerEmissive)
  );

  // Outer 3D A-deck promenade walls, pillars, forward glass & soffit glow
  const bowPillars = [];
  const sternPillars = [];
  const pDummy = new THREE.Object3D();

  const promGlassMat = new THREE.MeshStandardMaterial({
    color: 0x16222c,
    emissive: new THREE.Color(0xffb870),
    emissiveIntensity: 0.25,
    transparent: true,
    opacity: 0.52,
    roughness: 0.12,
    metalness: 0.65,
  });
  registerEmissive(promGlassMat, 0.22, false, 36.5, 15.5);

  const bowSoffitMat = new THREE.MeshStandardMaterial({
    color: 0xf4ead8,
    emissive: new THREE.Color(0xffb860),
    emissiveIntensity: 0.9,
    roughness: 0.7,
  });
  registerEmissive(bowSoffitMat, 0.85, false, 20.0, 15.2);

  const sternSoffitMat = bowSoffitMat.clone();
  registerEmissive(sternSoffitMat, 0.85, false, -46.0, 15.2);

  for (const side of [-1, 1]) {
    for (const [len, cx, innerLen, innerCx, target, soffitMat] of [
      [48, -46, 46, -45, sternRoot, sternSoffitMat],
      [84, 20, 82, 19, bowRoot, bowSoffitMat],
    ]) {
      const coaming = new THREE.Mesh(new THREE.BoxGeometry(len, 0.95, 0.22), whiteMat);
      coaming.position.set(cx, 13.82 + 0.475, side * 12.45);
      coaming.castShadow = true;
      coaming.receiveShadow = true;
      target.add(coaming);

      const header = new THREE.Mesh(new THREE.BoxGeometry(len, 0.42, 0.24), whiteMat);
      header.position.set(cx, 16.62 - 0.21, side * 12.45);
      header.castShadow = true;
      header.receiveShadow = true;
      target.add(header);

      const soffit = new THREE.Mesh(new THREE.BoxGeometry(innerLen, 0.06, 1.4), soffitMat);
      soffit.position.set(innerCx, 16.56, side * 11.35);
      target.add(soffit);

      // Warm Edwardian B-deck promenade soffit glow under A-deck overhang
      const bSoffit = new THREE.Mesh(new THREE.BoxGeometry(innerLen, 0.06, 1.15), soffitMat);
      bSoffit.position.set(innerCx, 13.78, side * 12.6);
      target.add(bSoffit);
    }

    // Forward enclosed promenade glass (x = 12..61) in bowRoot
    const encGlass = new THREE.Mesh(new THREE.BoxGeometry(49, 1.42, 0.06), promGlassMat);
    encGlass.position.set(36.5, 15.48, side * 12.42);
    bowRoot.add(encGlass);

    for (let px = -69; px <= 61; px += 2.4) {
      pDummy.position.set(px, 15.48, side * 12.45);
      pDummy.updateMatrix();
      if (px >= BREAK_X) bowPillars.push(pDummy.matrix.clone());
      else sternPillars.push(pDummy.matrix.clone());
    }
  }

  const pillarGeom = new THREE.BoxGeometry(0.22, 1.45, 0.22);
  for (const [arr, target] of [
    [bowPillars, bowRoot],
    [sternPillars, sternRoot],
  ]) {
    const pm = new THREE.InstancedMesh(pillarGeom, whiteMat, arr.length);
    pm.castShadow = true;
    pm.receiveShadow = true;
    for (let i = 0; i < arr.length; i++) pm.setMatrixAt(i, arr[i]);
    pm.instanceMatrix.needsUpdate = true;
    target.add(pm);
  }

  // Boat deck plate split at BREAK_X: stern [-76..-22] (len 54, cx -49), bow [-22..66] (len 88, cx 22)
  for (const [len, cx, target] of [
    [54, -49, sternRoot],
    [88, 22, bowRoot],
  ]) {
    const bdMat = makeScaledDeckMaterial(deckTex, len, 27);
    const bdMesh = new THREE.Mesh(new THREE.BoxGeometry(len, 0.3, 27), [
      whiteMat,
      whiteMat,
      bdMat,
      whiteMat,
      whiteMat,
      whiteMat,
    ]);
    bdMesh.position.set(cx, 16.62 + 0.15, 0);
    bdMesh.castShadow = true;
    bdMesh.receiveShadow = true;
    target.add(bdMesh);
  }

  const boatDeckTopY = 16.92;

  // Bridge / officers' house + wheelhouse (bowRoot)
  const bridgeTopMat = makeScaledDeckMaterial(deckTex, 13, 18);
  bowRoot.add(
    createDeckhouseBox(
      13,
      2.6,
      18,
      56.5,
      boatDeckTopY + 0.02,
      whiteMat,
      winTex,
      platingNormal,
      registerEmissive,
      bridgeTopMat
    )
  );
  bowRoot.add(
    createDeckhouseBox(
      5.5,
      2.1,
      8.5,
      59.5,
      boatDeckTopY + 2.64,
      whiteMat,
      winTex,
      platingNormal,
      registerEmissive
    )
  );

  const bridgeGlassMat = new THREE.MeshStandardMaterial({
    color: 0x0b1014,
    emissive: new THREE.Color(0xffc27a),
    emissiveIntensity: 0.2,
    roughness: 0.05,
    metalness: 0.0,
  });
  registerEmissive(bridgeGlassMat, 0.12, false, 62.8, 19.5);

  const bridgeFrontStep = new THREE.Mesh(new THREE.BoxGeometry(0.8, 2.6, 15.8), whiteMat);
  bridgeFrontStep.position.set(63.1, boatDeckTopY + 1.32, 0);
  bridgeFrontStep.castShadow = true;
  bowRoot.add(bridgeFrontStep);

  for (let wz = -6.6; wz <= 6.6; wz += 1.2) {
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.85, 0.72), bridgeGlassMat);
    pane.position.set(63.52, boatDeckTopY + 1.48, wz);
    bowRoot.add(pane);
  }
  for (let wz = -3.2; wz <= 3.2; wz += 1.05) {
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.78, 0.64), bridgeGlassMat);
    pane.position.set(62.28, boatDeckTopY + 3.85, wz);
    bowRoot.add(pane);
  }

  const bridgeWings = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.15, 29), whiteMat);
  bridgeWings.position.set(62, boatDeckTopY + 2.0, 0);
  bridgeWings.castShadow = true;
  bridgeWings.receiveShadow = true;
  bowRoot.add(bridgeWings);

  // Twin brass engine-order telegraphs on bridge wings & helm wheel on wheelhouse
  const teleGeom = fit.telegraph();
  const wheelGeom = fit.wheel();
  for (const side of [-1, 1]) {
    addFit(teleGeom.brass, 62.1, boatDeckTopY + 2.55, side * 13.2, 0, brassMat);
    addFit(teleGeom.dial, 62.1, boatDeckTopY + 2.55, side * 13.2);
  }
  addFit(wheelGeom, 61.8, boatDeckTopY + 2.6, 0, Math.PI);

  // Port (red) & Starboard (green) navigation sidelights
  const portNavMat = new THREE.MeshStandardMaterial({
    color: 0xff2211,
    emissive: new THREE.Color(0xff2211),
    emissiveIntensity: 3.2,
  });
  const stbdNavMat = new THREE.MeshStandardMaterial({
    color: 0x16e85a,
    emissive: new THREE.Color(0x16e85a),
    emissiveIntensity: 3.2,
  });
  registerEmissive(portNavMat, 3.2, true, 62.6, 19.6);
  registerEmissive(stbdNavMat, 3.2, true, 62.6, 19.6);

  for (const side of [-1, 1]) {
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.6, 0.5), darkMetalMat);
    hood.position.set(62.2, boatDeckTopY + 2.75, side * 14.55);
    bowRoot.add(hood);

    const lens = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 10, 10),
      side < 0 ? portNavMat : stbdNavMat
    );
    lens.position.set(62.65, boatDeckTopY + 2.75, side * 14.62);
    bowRoot.add(lens);
  }

  // Deckhouses between funnels & aft (x = -30 sits cleanly in sternRoot behind BREAK_X = -22)
  const midHouses = [
    { x: 35, len: 18, w: 11, h: 2.4 },
    { x: 5, len: 18, w: 11, h: 2.4 },
    { x: -30, len: 13, w: 10, h: 2.4 },
    { x: -56, len: 14, w: 9.5, h: 2.2 },
  ];
  for (const mh of midHouses) {
    addPart(
      createDeckhouseBox(
        mh.len,
        mh.h,
        mh.w,
        mh.x,
        boatDeckTopY + 0.02,
        whiteMat,
        winTex,
        platingNormal,
        registerEmissive,
        makeScaledDeckMaterial(deckTex, mh.len, mh.w)
      ),
      mh.x
    );
  }

  // Grand Staircase Glass Domes (x = 35 bow [shatterable], x = -30 stern)
  const forwardDomeMat = new THREE.MeshStandardMaterial({
    map: fit.domeTexture(false),
    emissive: new THREE.Color(0xffb968),
    emissiveMap: fit.domeTexture(true),
    emissiveIntensity: 0.6,
    roughness: 0.16,
    metalness: 0.0,
  });
  registerEmissive(forwardDomeMat, 0.42, false, 35, 20.5);

  const aftDomeMat = forwardDomeMat.clone();
  registerEmissive(aftDomeMat, 0.42, false, -30, 20.5);

  let forwardDomeMesh = null;
  for (const [dx, dMat, isFwd] of [
    [35, forwardDomeMat, true],
    [-30, aftDomeMat, false],
  ]) {
    const domeBaseY = boatDeckTopY + 2.42;
    const dome = fit.glassDome(4.0, 1.75, 2.9);
    const domeMesh = addFit(dome.glass, dx, domeBaseY, 0, 0, dMat);
    addFit(dome.frame, dx, domeBaseY, 0); // the ribs stand even when the glass has gone
    if (isFwd) forwardDomeMesh = domeMesh;
  }

  // Compass Platform (x = 5, bowRoot)
  const compY = 20.8;
  for (const [sx, sz] of [
    [1.4, 1.4],
    [1.4, -1.4],
    [-1.4, 1.4],
    [-1.4, -1.4],
  ]) {
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, compY - (boatDeckTopY + 2.4), 8), whiteMat);
    strut.position.set(5 + sx, (compY + boatDeckTopY + 2.4) * 0.5, sz);
    bowRoot.add(strut);
  }
  const compPlat = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 0.25, 16), whiteMat);
  compPlat.position.set(5, compY, 0);
  compPlat.castShadow = true;
  bowRoot.add(compPlat);
  const compRail = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.04, 6, 20), whiteMat);
  compRail.rotation.x = Math.PI / 2;
  compRail.position.set(5, compY + 0.9, 0);
  bowRoot.add(compRail);
  addFit(fit.binnacle(), 5, compY + 0.12, 0);

  // Well-deck bulkheads, hatches & cargo cranes
  for (const wx of [76, -81]) {
    const bulkhead = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.8, 25), whiteMat);
    bulkhead.position.set(wx, deckY(wx) + 0.9, 0);
    bulkhead.castShadow = true;
    bulkhead.receiveShadow = true;
    addPart(bulkhead, wx);
  }

  // White bulkheads with doors at the forecastle and poop breaks
  for (const [bx, face] of [
    [FORECASTLE_X - 0.08, -1],
    [POOP_X + 0.08, 1],
  ]) {
    const y0 = sheerY(bx);
    const hw = hullHalfWidth(bx, y0 + 1.2) - 0.1;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.6, hw * 2), whiteMat);
    wall.position.set(bx, y0 + 1.3, 0);
    wall.castShadow = true;
    wall.receiveShadow = true;
    addPart(wall, bx);
    for (const dz of [-0.62, -0.3, 0.3, 0.62]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.9, 0.85), woodDoorMat);
      door.position.set(bx + face * 0.09, y0 + 0.98, dz * hw);
      addPart(door, bx);
    }
  }

  const craneBuffMat = new THREE.MeshStandardMaterial({
    color: 0xcfa05a,
    roughness: 0.55,
    metalness: 0.15,
  });
  const cargoHookGeom = fit.cargoHook();
  const darkCableMat = new THREE.LineBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: 0.8 });
  for (const cx of [86, -89]) {
    const baseY = deckY(cx);

    for (const side of [-1, 1]) {
      const craneGroup = new THREE.Group();
      craneGroup.position.set(cx + (cx > 0 ? -5 : 5), baseY, side * 5.2);

      const dir = cx > 0 ? 1 : -1;
      const addCrane = (geom, mat, x, y, z = 0) => {
        const m = new THREE.Mesh(geom, mat);
        m.position.set(x, y, z);
        m.castShadow = true;
        m.receiveShadow = true;
        craneGroup.add(m);
      };
      addCrane(new THREE.CylinderGeometry(0.62, 0.8, 1.5, 16), whiteMat, 0, 0.75);
      addCrane(new THREE.CylinderGeometry(0.86, 0.86, 0.16, 18), darkMetalMat, 0, 1.56);
      addCrane(new THREE.BoxGeometry(1.7, 1.15, 1.25), craneBuffMat, -dir * 0.35, 2.2);
      addCrane(new THREE.BoxGeometry(0.5, 0.5, 1.0), darkMetalMat, -dir * 1.2, 1.95);
      // Twin side frames tapering to the head sheave, laced with diagonals
      const strut = (a, b, r) => {
        const d = new THREE.Vector3().subVectors(b, a);
        const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 6), craneBuffMat);
        m.position.addVectors(a, b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
        m.castShadow = true;
        craneGroup.add(m);
      };
      const lower = (t, s) => new THREE.Vector3(dir * (0.55 + 3.85 * t), 2.1 + 6.1 * t, s * 0.5 * (1 - 0.78 * t));
      const upper = (t, s) =>
        new THREE.Vector3(dir * (-0.25 + 4.65 * t), 2.75 + 5.45 * t + 0.55 * Math.sin(Math.PI * t), s * 0.5 * (1 - 0.78 * t));
      const bays = 6;
      for (const s of [-1, 1]) {
        for (let b = 0; b < bays; b++) {
          strut(lower(b / bays, s), lower((b + 1) / bays, s), 0.055);
          strut(upper(b / bays, s), upper((b + 1) / bays, s), 0.055);
          strut(b % 2 ? upper(b / bays, s) : lower(b / bays, s), b % 2 ? lower((b + 1) / bays, s) : upper((b + 1) / bays, s), 0.03);
        }
      }
      for (let b = 1; b < bays; b++) strut(lower(b / bays, -1), lower(b / bays, 1), 0.03);
      addCrane(new THREE.CylinderGeometry(0.2, 0.2, 0.16, 12).rotateX(Math.PI / 2), darkMetalMat, dir * 4.4, 8.2);
      addCrane(cargoHookGeom, fitMat, dir * 4.4, 3.2);
      // Winding drums, gear wheels and the driver's grating
      for (const s of [-1, 1]) {
        addCrane(new THREE.CylinderGeometry(0.44, 0.44, 0.07, 26).rotateX(Math.PI / 2), darkMetalMat, -dir * 0.15, 2.2, s * 0.68);
        addCrane(new THREE.CylinderGeometry(0.2, 0.2, 0.09, 18).rotateX(Math.PI / 2), darkMetalMat, -dir * 0.72, 2.42, s * 0.69);
        addCrane(new THREE.TorusGeometry(0.36, 0.03, 6, 26), craneBuffMat, -dir * 0.15, 2.2, s * 0.72);
      }
      addCrane(new THREE.CylinderGeometry(1.25, 1.25, 0.05, 22), darkMetalMat, 0, 1.62);
      for (let k = 0; k < 7; k++) {
        const a = Math.PI + (dir > 0 ? 0 : Math.PI) + (k / 6 - 0.5) * 3.4;
        addCrane(new THREE.CylinderGeometry(0.018, 0.018, 0.95, 5), whiteMat, Math.cos(a) * 1.2, 2.1, Math.sin(a) * 1.2);
      }
      addCrane(new THREE.TorusGeometry(1.2, 0.02, 5, 26, 3.4).rotateX(Math.PI / 2).rotateY(dir > 0 ? -(Math.PI - 1.7) : -(2 * Math.PI - 1.7)), whiteMat, 0, 2.58);

      const cablePts = new Float32Array([
        cx > 0 ? 4.4 : -4.4, 8.2, 0,
        cx > 0 ? 4.4 : -4.4, 3.2, 0,
      ]);
      const cableGeom = new THREE.BufferGeometry();
      cableGeom.setAttribute('position', new THREE.BufferAttribute(cablePts, 3));
      craneGroup.add(new THREE.LineSegments(cableGeom, darkCableMat));

      addPart(craneGroup, cx);
    }
  }

  // Forecastle: breakwater, cable gear and capstans, with the spare anchor and its crane right forward
  const bottleGeom = fit.capstan();
  const bottleCapGeom = fit.capstanCap();
  for (const [cx, cz] of [[113.6, 4.9], [113.6, -4.9], [120.2, 0], [-122.5, 3.4], [-122.5, -3.4], [-106.5, 0]]) {
    addFit(bottleGeom, cx, deckY(cx) - 0.02, cz, cx);
    addFit(bottleCapGeom, cx, deckY(cx) - 0.02, cz, 0, brassMat);
  }
  const holderGeom = fit.cableHolder();
  const deckPipeGeom = fit.deckPipe();
  const linkMats = [];
  for (const side of [-1, 1]) {
    // V-shaped breakwater, stiffened on its after face
    const run = new THREE.Vector2(2.7, 6.5);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(run.length(), 0.95, 0.07), whiteMat);
    plate.position.set(112.2 - run.x / 2, deckY(110.8) + 0.46, (side * run.y) / 2);
    plate.rotation.y = side * Math.atan2(run.y, run.x);
    plate.castShadow = plate.receiveShadow = true;
    bowRoot.add(plate);
    for (let k = 0; k < 6; k++) {
      const f = (k + 0.5) / 6;
      const web = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(-0.6, 0), new THREE.Vector2(0, 0.86)]);
      const bracket = new THREE.Mesh(new THREE.ExtrudeGeometry(web, { depth: 0.04, bevelEnabled: false }), whiteMat);
      bracket.position.set(112.2 - run.x * f, deckY(112.2 - run.x * f), side * run.y * f);
      bracket.castShadow = true;
      bowRoot.add(bracket);
    }
    const at = (x, up, z) => new THREE.Vector3(x, deckY(x) + up, side * z);
    addFit(holderGeom, 116.6, deckY(116.6) - 0.02, side * 2.0, side > 0 ? 0 : Math.PI);
    addFit(deckPipeGeom, 124.2, deckY(124.2), side * 2.35);
    addFit(deckPipeGeom, 114.3, deckY(114.3), side * 1.2);
    // Cable up out of the hawse, round the holder and down to the chain locker
    linkMats.push(
      ...fit.chainAlong([at(124.25, 0.16, 2.35), at(123.6, 0.3, 2.4), at(122.8, 0.12, 2.45), at(120.6, 0.11, 2.6), at(118.4, 0.14, 2.7), at(117.2, 0.36, 2.72), at(116.6, 0.42, 2.72), at(116.09, 0.42, 2.51), at(115.88, 0.42, 2.0), at(115.6, 0.38, 1.6), at(114.9, 0.3, 1.32), at(114.45, 0.27, 1.22), at(114.3, 0.12, 1.2)])
    );
  }
  const chainMat = new THREE.MeshStandardMaterial({ color: 0x3a3430, roughness: 0.66, metalness: 0.45 });
  const chain = new THREE.InstancedMesh(fit.chainLink(), chainMat, linkMats.length);
  linkMats.forEach((m, i) => chain.setMatrixAt(i, m));
  chain.castShadow = chain.receiveShadow = true;
  bowRoot.add(chain);

  const post = deckY(126.3);
  const anchorCranePts = [[126.3, 0], [126.3, 1.8], [126.5, 3.1], [127.4, 3.95], [128.6, 4.05], [129.3, 3.8]].map(([x, y]) => new THREE.Vector3(x, post + y, 0));
  const anchorCrane = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(anchorCranePts), 26, 0.13, 10, false), whiteMat);
  anchorCrane.castShadow = true;
  bowRoot.add(anchorCrane);
  const cranePost = new THREE.Mesh(new THREE.LatheGeometry([[0.55, 0], [0.55, 0.08], [0.32, 0.16], [0.26, 0.9], [0.3, 0.96], [0.3, 1.1], [0.15, 1.16]].map(([a, b]) => new THREE.Vector2(a, b)), 18), whiteMat);
  cranePost.position.set(126.3, post, 0);
  cranePost.castShadow = true;
  bowRoot.add(cranePost);
  const craneHook = addFit(cargoHookGeom, 129.3, post + 3.0, 0);
  craneHook.scale.setScalar(0.8);
  bowRoot.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(129.3, post + 3.8, 0), new THREE.Vector3(129.3, post + 2.9, 0)]), darkCableMat));

  // Aft docking bridge on poop deck (sternRoot) with stanchions, railing & twin telegraphs
  const poopY = deckY(-117);
  const dockDeck = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.25, 18), [whiteMat, whiteMat, makeScaledDeckMaterial(deckTex, 2.6, 18), whiteMat, whiteMat, whiteMat]);
  dockDeck.position.set(-117, poopY + 2.4, 0);
  dockDeck.castShadow = true;
  sternRoot.add(dockDeck);

  for (const pz of [-8.4, -3.5, 3.5, 8.4]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 2.4, 10), whiteMat);
    post.position.set(-117 + 0.95, poopY + 1.2, pz);
    post.castShadow = true;
    sternRoot.add(post);
  }
  for (const tz of [-4.5, 4.5]) {
    addFit(teleGeom.brass, -117, poopY + 2.52, tz, 0, brassMat);
    addFit(teleGeom.dial, -117, poopY + 2.52, tz);
  }
  addFit(wheelGeom, -117.2, poopY + 2.52, 0, Math.PI);
  addFit(fit.binnacle(), -116.2, poopY + 2.52, 0);
  // Edge girders and cross beams under the bridge, and its ladder
  for (const bx of [-118.2, -115.8]) addFit(new THREE.BoxGeometry(0.12, 0.34, 18), bx, poopY + 2.12, 0, 0, whiteMat);
  for (const bz of [-8.8, -5.2, -1.7, 1.7, 5.2, 8.8]) addFit(new THREE.BoxGeometry(2.4, 0.2, 0.1), -117, poopY + 2.18, bz, 0, whiteMat);
  addFit(fit.stair(2.1, 2.5, 0.85), -120.3, poopY, 5.25);

  // Mooring gear at the rail, a companion skylight, ventilators and the propeller warnings
  const leadGeom = fit.fairlead();
  const { frame: poopLight, panes: poopPanes } = fit.skylight(3.0, 2.0);
  addFit(poopLight, -111.6, deckY(-111.6), 0);
  addFit(poopPanes, -111.6, deckY(-111.6), 0, 0, new THREE.MeshStandardMaterial({ color: 0x2b3a40, roughness: 0.12, metalness: 0.1 }));
  const poopVent = fit.cowlVent();
  const warning = new THREE.MeshStandardMaterial({ map: makeNoticeTexture(['NOTICE', 'THIS VESSEL HAS', 'TRIPLE SCREWS', 'KEEP CLEAR OF BLADES'], anisotropy), roughness: 0.6 });
  for (const side of [-1, 1]) {
    for (const lx of [-103.4, -115, -125.2, -131.4]) {
      const inset = 0.52;
      const slope = (hullHalfWidth(lx + 0.1, 14) - hullHalfWidth(lx - 0.1, 14)) / 0.2;
      addFit(leadGeom, lx + (inset * slope) / Math.hypot(1, slope), deckY(lx), side * (hullHalfWidth(lx, 14) - inset / Math.hypot(1, slope)), -side * Math.atan(slope) + (side < 0 ? Math.PI : 0));
    }
    addFit(poopVent, -101.6, deckY(-101.6), side * 4.4, side * 0.5).scale.setScalar(0.85);
    addFit(fit.locker(), -129.6, deckY(-129.6), side * 2.6, side > 0 ? Math.PI : 0);
    const nx = -124.4;
    const slope = (hullHalfWidth(nx + 0.1, 14) - hullHalfWidth(nx - 0.1, 14)) / 0.2;
    const board = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.78, 0.04), [whiteMat, whiteMat, whiteMat, whiteMat, warning, whiteMat]);
    board.position.set(nx, deckY(nx) + 0.62, side * (hullHalfWidth(nx, 14) - 0.06));
    board.rotation.y = side > 0 ? -Math.atan(slope) : Math.PI + Math.atan(slope);
    sternRoot.add(board);
  }
  // Hawsers flaked down ready for the next port
  for (const [cx, cz, ca] of [[-114.2, 8.3, 0.6], [-113.9, -8.4, 2.9], [-126.9, 0.2, 1.1]]) addFit(fit.ropeCoil(0.5, 5), cx, deckY(cx), cz, ca);
  for (const dz of [-7.8, -2.6, 2.6, 7.8]) {
    const pPost = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 2.4, 8), whiteMat);
    pPost.position.set(-117 - 0.95, poopY + 1.2, dz);
    sternRoot.add(pPost);
  }
  // 5. Funnels (4) + Fidley Casings + Ladders + Guy Wires + Whistles + Dynamic Smoke/Steam Anchors
  const funnelXs = [50, 20, -10, -40];
  const buffMat = new THREE.MeshStandardMaterial({
    map: funnelTex.map,
    normalMap: funnelTex.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.62,
    metalness: 0.0,
  });
  const blackFunnelMat = new THREE.MeshStandardMaterial({
    color: 0x121112,
    normalMap: cloneTexRepeat(funnelTex.normalMap, 1, 0.25),
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.72,
    metalness: 0.0,
  });
  const steamPipeMat = new THREE.MeshStandardMaterial({
    color: 0x3b3d40,
    roughness: 0.5,
    metalness: 0.6,
  });

  const buffGeom = new THREE.CylinderGeometry(1, 1, 17.5, 72);
  const topGeom = new THREE.CylinderGeometry(1, 1, 4.5, 72);
  const rimGeom = new THREE.CylinderGeometry(1, 1, 0.45, 72);
  const capDiskGeom = new THREE.CylinderGeometry(0.95, 0.95, 0.2, 32);
  const pipeGeom = new THREE.CylinderGeometry(0.15, 0.15, 20.5, 10);
  const wireMat = new THREE.LineBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: 0.5 });

  const funnelTopsLocal = [];
  const steamVentLocals = [];
  const funnelSmokeAnchors = [];
  const steamVentAnchors = [];
  const funnelTopAnchors = [];
  const funnelCasingAnchors = [];
  const whistleAnchors = [];
  const funnelGroups = [];
  const funnelGuys = [];
  let funnel1Group = null;
  let funnel1Guys = null;
  const shaftOpenMat = new THREE.MeshStandardMaterial({ color: 0x090a0c, roughness: 0.92, metalness: 0.2 });

  funnelXs.forEach((fx, idx) => {
    const casing = new THREE.Mesh(new THREE.BoxGeometry(10.0, 1.45, 8.4), whiteMat);
    casing.position.set(fx, boatDeckTopY + 0.72, 0);
    casing.castShadow = true;
    casing.receiveShadow = true;
    addPart(casing, fx);

    const casingTop = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.2, 7.6), darkMetalMat);
    casingTop.position.set(fx, boatDeckTopY + 1.48, 0);
    addPart(casingTop, fx);

    const shaftHole = new THREE.Mesh(new THREE.CylinderGeometry(2.65, 2.65, 0.24, 18), shaftOpenMat);
    shaftHole.scale.set(1.28, 1.0, 1.0);
    shaftHole.position.set(fx, boatDeckTopY + 1.54, 0);
    addPart(shaftHole, fx);

    const casingAnchor = new THREE.Object3D();
    casingAnchor.position.set(fx, boatDeckTopY + 1.65, 0);
    addPart(casingAnchor, fx);
    funnelCasingAnchors.push(casingAnchor);

    const fGroup = new THREE.Group();
    fGroup.position.set(fx, boatDeckTopY + 0.2, 0);
    fGroup.rotation.z = 0.12;
    if (idx === 0) funnel1Group = fGroup;

    const buffBody = new THREE.Mesh(buffGeom, buffMat);
    buffBody.scale.set(3.65, 1, 2.8);
    buffBody.position.y = 17.5 / 2;
    buffBody.castShadow = true;
    buffBody.receiveShadow = true;
    fGroup.add(buffBody);

    const blackTop = new THREE.Mesh(topGeom, blackFunnelMat);
    blackTop.scale.set(3.66, 1, 2.81);
    blackTop.position.y = 17.5 + 4.5 / 2;
    blackTop.castShadow = true;
    blackTop.receiveShadow = true;
    fGroup.add(blackTop);

    for (const ry of [17.4, 21.8]) {
      const rim = new THREE.Mesh(rimGeom, blackFunnelMat);
      rim.scale.set(3.75, 1, 2.9);
      rim.position.y = ry;
      rim.castShadow = true;
      fGroup.add(rim);
    }

    const innerCap = new THREE.Mesh(capDiskGeom, blackFunnelMat);
    innerCap.scale.set(3.4, 1, 2.55);
    innerCap.position.y = 21.95;
    fGroup.add(innerCap);

    for (const pz of [-0.35, 0.35]) {
      const pipe = new THREE.Mesh(pipeGeom, steamPipeMat);
      pipe.position.set(3.72, 10.6, pz);
      pipe.castShadow = true;
      fGroup.add(pipe);
    }

    if (idx < 3) {
      const whistle = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.16, 1.35, 12), brassMat);
      whistle.position.set(3.85, 16.5, 0);
      whistle.castShadow = true;
      fGroup.add(whistle);
      if (idx < 2) {
        const wAnchor = new THREE.Object3D();
        wAnchor.position.set(3.85, 17.35, 0);
        fGroup.add(wAnchor);
        whistleAnchors.push(wAnchor);
      }
    }

    const topAnchorAll = new THREE.Object3D();
    topAnchorAll.position.set(0, 22.0, 0);
    fGroup.add(topAnchorAll);
    funnelTopAnchors.push(topAnchorAll);

    // Aft ladder in funnel-local coordinates so it falls with the funnel
    const lPts = [
      -3.75, 1.4, -0.35, -3.75, 21.4, -0.35,
      -3.75, 1.4, 0.35, -3.75, 21.4, 0.35,
    ];
    for (let ry = 2.0; ry <= 21.0; ry += 0.9) {
      lPts.push(-3.75, ry, -0.35, -3.75, ry, 0.35);
    }
    const fLadderGeom = new THREE.BufferGeometry();
    fLadderGeom.setAttribute('position', new THREE.Float32BufferAttribute(lPts, 3));
    fGroup.add(new THREE.LineSegments(fLadderGeom, wireMat));

    fGroup.updateMatrix();
    if (idx < 3) {
      funnelTopsLocal.push(new THREE.Vector3(0, 22.1, 0).applyMatrix4(fGroup.matrix));
      steamVentLocals.push(new THREE.Vector3(3.8, 20.6, 0).applyMatrix4(fGroup.matrix));

      const sAnchor = new THREE.Object3D();
      sAnchor.position.set(0, 22.1, 0);
      fGroup.add(sAnchor);
      funnelSmokeAnchors.push(sAnchor);

      const vAnchor = new THREE.Object3D();
      vAnchor.position.set(3.8, 20.6, 0);
      fGroup.add(vAnchor);
      steamVentAnchors.push(vAnchor);
    }

    // Separate guy wires per funnel so any collapsed funnel snaps its own stays cleanly
    const attachY = 15.4;
    const fPts = [];
    for (const side of [-1, 1]) {
      for (const [fAngle, deckDx] of [
        [0.45, 9.5],
        [0.0, 0.0],
        [-0.45, -10.5],
      ]) {
        const ax = Math.sin(fAngle) * 2.2;
        const az = side * Math.cos(fAngle) * 2.8;
        const topW = new THREE.Vector3(ax, attachY, az).applyMatrix4(fGroup.matrix);
        const deckW = new THREE.Vector3(fx + deckDx, boatDeckTopY, side * 12.6);
        fPts.push(topW.x, topW.y, topW.z, deckW.x, deckW.y, deckW.z);
      }
    }
    const fGuyGeom = new THREE.BufferGeometry();
    fGuyGeom.setAttribute('position', new THREE.Float32BufferAttribute(fPts, 3));
    const fGuyLines = new THREE.LineSegments(fGuyGeom, wireMat);
    addPart(fGuyLines, fx);
    funnelGuys.push(fGuyLines);
    funnelGroups.push(fGroup);
    if (idx === 0) funnel1Guys = fGuyLines;

    addPart(fGroup, fx);
  });

  // 6. Masts
  const mastMat = new THREE.MeshStandardMaterial({
    color: 0x6b4a2b,
    roughness: 0.65,
    metalness: 0.05,
  });

  const buildMast = (x, topY, hasCrowsNest) => {
    const baseY = deckY(x) - 0.5;
    const h = topY - baseY;
    const mastGroup = new THREE.Group();
    mastGroup.position.set(x, baseY, 0);
    mastGroup.rotation.z = 0.08;

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.45, h, 14), mastMat);
    pole.position.y = h / 2;
    pole.castShadow = true;
    pole.receiveShadow = true;
    mastGroup.add(pole);

    const spreader = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 7.5, 8), mastMat);
    spreader.rotation.x = Math.PI / 2;
    spreader.position.y = h * 0.84;
    spreader.castShadow = true;
    mastGroup.add(spreader);

    if (hasCrowsNest) {
      const nestY = 40 - baseY;
      const nest = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.75, 1.5, 16), whiteMat);
      nest.position.set(0.55, nestY, 0);
      nest.castShadow = true;
      mastGroup.add(nest);

      // Iconic brass lookout bell on forward rim of crow's nest
      const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.24, 0.34, 10), brassMat);
      bell.position.set(1.52, nestY + 0.65, 0);
      mastGroup.add(bell);
    }

    const mastLightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff1cc),
      emissiveIntensity: 1.8,
    });
    registerEmissive(mastLightMat, 1.8, true, x, hasCrowsNest ? 58 : 54);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), mastLightMat);
    bulb.position.y = h + 0.15;
    mastGroup.add(bulb);

    if (hasCrowsNest) {
      const steamBulb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 10, 10), mastLightMat);
      steamBulb.position.set(0.55, 44 - baseY, 0);
      mastGroup.add(steamBulb);
    }

    mastGroup.updateMatrix();
    const topLocal = new THREE.Vector3(0, h, 0).applyMatrix4(mastGroup.matrix);
    const spreaderL = new THREE.Vector3(0, h * 0.94, -2.4).applyMatrix4(mastGroup.matrix);
    const spreaderR = new THREE.Vector3(0, h * 0.94, 2.4).applyMatrix4(mastGroup.matrix);

    addPart(mastGroup, x);
    return { topLocal, spreaderL, spreaderR };
  };

  const foremast = buildMast(100, 62, true);
  const mainmast = buildMast(-100, 58, false);

  // 7. Rigging (bow stays on bowRoot, stern stays on sternRoot, spanning wireless on group)
  const bowLocal = new THREE.Vector3(HALF_L - 0.3, deckY(HALF_L - 0.3), 0);
  const sternLocal = new THREE.Vector3(-HALF_L + 0.3, deckY(-HALF_L + 0.3), 0);

  const bowRigPts = [];
  const sternRigPts = [];
  const spanRigPts = [];
  const pushLine = (arr, a, b) => arr.push(a.x, a.y, a.z, b.x, b.y, b.z);

  pushLine(bowRigPts, bowLocal, foremast.topLocal);
  pushLine(sternRigPts, mainmast.topLocal, sternLocal);

  for (let w = 0; w < 4; w++) {
    const f = w / 3;
    const p1 = new THREE.Vector3().lerpVectors(foremast.spreaderL, foremast.spreaderR, f);
    const p2 = new THREE.Vector3().lerpVectors(mainmast.spreaderL, mainmast.spreaderR, f);
    // Marconi aerial hangs in a shallow catenary
    let prev = p1;
    for (let k = 1; k <= 24; k++) {
      const u = k / 24;
      const p = new THREE.Vector3().lerpVectors(p1, p2, u);
      p.y -= 4 * u * (1 - u) * 3.4;
      pushLine(spanRigPts, prev, p);
      prev = p;
    }
  }

  for (const [mastX, mastTop, arr] of [
    [100, foremast.topLocal, bowRigPts],
    [-100, mainmast.topLocal, sternRigPts],
  ]) {
    for (const side of [-1, 1]) {
      for (const offset of [-5, -11]) {
        const rx = mastX + offset;
        const ry = deckY(rx);
        const rz = side * Math.min(13.5, hullHalfWidth(rx, ry));
        pushLine(arr, mastTop, new THREE.Vector3(rx, ry, rz));
      }
    }
  }

  const rigLineMat = new THREE.LineBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: 0.5 });
  const aerialMat = new THREE.LineBasicMaterial({ color: 0x1a1a1a, transparent: true, opacity: 0.28 });
  for (const [pts, target] of [
    [bowRigPts, bowRoot],
    [sternRigPts, sternRoot],
  ]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    target.add(new THREE.LineSegments(g, rigLineMat));
  }

  const spanGeom = new THREE.BufferGeometry();
  spanGeom.setAttribute('position', new THREE.Float32BufferAttribute(spanRigPts, 3));
  const spanningRigging = new THREE.LineSegments(spanGeom, aerialMat);
  group.add(spanningRigging);

  // 7b. Animated Cloth Flags
  const bowStaff = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 6.2, 8), mastMat);
  bowStaff.position.set(133.5, deckY(133.5) + 3.1, 0);
  bowRoot.add(bowStaff);

  const sternStaff = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 6.5, 8), mastMat);
  sternStaff.position.set(-133.5, deckY(-133.5) + 3.25, 0);
  sternStaff.rotation.z = 0.14;
  sternRoot.add(sternStaff);

  const unionFlag = createAnimatedFlag(makeFlagTexture('union', anisotropy), 3.4, 1.8, 0.0);
  unionFlag.mesh.position.set(133.4, deckY(133.5) + 5.1, 0);
  bowRoot.add(unionFlag.mesh);
  flagMaterials.push(unionFlag.material);

  const whiteStarFlag = createAnimatedFlag(makeFlagTexture('whitestar', anisotropy), 4.6, 2.2, 1.7);
  whiteStarFlag.mesh.position.copy(mainmast.topLocal).add(new THREE.Vector3(-0.2, -1.3, 0));
  sternRoot.add(whiteStarFlag.mesh);
  flagMaterials.push(whiteStarFlag.material);

  const ensignFlag = createAnimatedFlag(makeFlagTexture('ensign', anisotropy), 4.0, 2.1, 3.1);
  ensignFlag.mesh.position.set(-134.3, deckY(-133.5) + 5.3, 0);
  sternRoot.add(ensignFlag.mesh);
  flagMaterials.push(ensignFlag.material);
  flagMeshes.push(unionFlag.mesh, whiteStarFlag.mesh, ensignFlag.mesh);

  // 8. Complete 20-Lifeboat Fleet (16 Sculpted Whaleboats on Curved Welin Davits + 4 Engelhardt Collapsibles)
  const openBoatGeom = boatGeometry({ open: true });
  const coveredBoatGeom = boatGeometry({ open: false });

  const boatMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.02,
  });
  const woodTrimMat = new THREE.MeshStandardMaterial({
    color: 0x5c3e24,
    roughness: 0.72,
  });
  // Welin quadrant davits: a toothed foot on the deck and a swan-necked arm that rolls outboard about it
  const armGeom = (() => {
    const R = DAVIT.reach;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.12, 0),
      new THREE.Vector3(0, R * 0.32, -0.2),
      new THREE.Vector3(0, R * 0.68, -0.26),
      new THREE.Vector3(0, R * 0.9, -0.16),
      new THREE.Vector3(0, R, 0),
    ]);
    const tubeG = new THREE.TubeGeometry(curve, 14, 0.085, 8, false);
    // Heavier at the heel than at the head
    const p = tubeG.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const k = 1.45 - 0.75 * THREE.MathUtils.clamp(y / R, 0, 1);
      const mid = curve.getPoint(THREE.MathUtils.clamp((y + 0.12) / (R + 0.12), 0, 1));
      p.setX(i, p.getX(i) * k);
      p.setZ(i, mid.z + (p.getZ(i) - mid.z) * k);
    }
    tubeG.computeVertexNormals();
    const quadrant = new THREE.CylinderGeometry(0.42, 0.42, 0.12, 18, 1, false, Math.PI * 0.6, Math.PI * 0.95).rotateZ(Math.PI / 2);
    const block = new THREE.BoxGeometry(0.17, 0.3, 0.2).translate(0, R - 0.12, 0);
    const sheave = new THREE.CylinderGeometry(0.11, 0.11, 0.2, 12).rotateZ(Math.PI / 2).translate(0, R, 0);
    return mergeGeometries([tubeG, quadrant, block, sheave].map((g) => (g.index ? g.toNonIndexed() : g)));
  })();
  const davitFootGeom = mergeGeometries(
    [
      new THREE.BoxGeometry(0.42, 0.14, 1.5).translate(0, -DAVIT.footY + boatDeckTopY + 0.07, -0.1),
      new THREE.BoxGeometry(0.1, 0.42, 1.1).translate(0.13, -0.2, -0.1),
      new THREE.BoxGeometry(0.1, 0.42, 1.1).translate(-0.13, -0.2, -0.1),
      new THREE.BoxGeometry(0.3, 0.1, 1.3).translate(0, -0.02, -0.1),
    ].map((g) => g.toNonIndexed())
  );
  // Falls are cleated off and coiled down beside each davit
  const fallCoilGeom = mergeGeometries([0, 1, 2].map((k) => new THREE.TorusGeometry(0.2 - k * 0.022, 0.026, 5, 16).rotateX(Math.PI / 2).translate(0, 0.03 + k * 0.045, 0)));
  const manilaMat = new THREE.MeshStandardMaterial({ color: 0xa8946c, roughness: 0.95 });

  const boatXs = [58, 51, 44, 37, -46, -53, -60, -67];
  const launchableXs = new Set([58, 44, -46, -60]);
  const launchableBoats = [];
  const bowFallPts = [];
  const sternFallPts = [];
  const tip = new THREE.Vector3();

  for (const bx of boatXs) {
    const isEmergency = bx === 58;
    const isLaunchable = launchableXs.has(bx);
    const scaleX = isEmergency ? 0.84 : 1.0;

    for (const side of [1, -1]) {
      davitTip(DAVIT.inAngle, side, tip);
      const outZ = tip.z;
      const boat = new THREE.Mesh(isEmergency ? openBoatGeom : coveredBoatGeom, boatMat);
      boat.position.set(bx, 18.22, outZ);
      boat.scale.set(scaleX, 1, 1);
      boat.castShadow = boat.receiveShadow = true;
      addPart(boat, bx);
      // Chocks that carry the boat's weight at sea
      for (const dx of [-1.7, 1.7]) {
        const chock = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.34, 1.5), woodTrimMat);
        chock.position.set(bx + dx * scaleX, boatDeckTopY + 0.17, outZ);
        chock.castShadow = true;
        addPart(chock, bx);
      }

      const arms = [];
      const falls = new THREE.Group();
      for (const dx of [-2.55 * scaleX, 2.55 * scaleX]) {
        const foot = new THREE.Mesh(davitFootGeom, whiteMat);
        foot.position.set(bx + dx, DAVIT.footY, side * DAVIT.footZ);
        foot.rotation.y = side > 0 ? 0 : Math.PI;
        foot.castShadow = foot.receiveShadow = true;
        addPart(foot, bx);

        const arm = new THREE.Mesh(armGeom, whiteMat);
        arm.position.set(bx + dx, DAVIT.footY, side * DAVIT.footZ);
        arm.rotation.set(side * DAVIT.inAngle, side < 0 ? Math.PI : 0, 0);
        arm.castShadow = true;
        addPart(arm, bx);
        arms.push(arm);

        const coil = new THREE.Mesh(fallCoilGeom, manilaMat);
        coil.position.set(bx + dx * 1.16, boatDeckTopY, side * 11.3);
        addPart(coil, bx);

        for (const o of [-0.06, 0.06]) {
          const pts = [bx + dx + o, tip.y - 0.25, outZ, bx + dx, 18.64, outZ, bx + dx + o, tip.y - 0.1, outZ, bx + dx * 1.16, boatDeckTopY + 0.1, side * 11.4];
          if (isLaunchable) {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
            falls.add(new THREE.LineSegments(g, wireMat));
          } else (bx >= BREAK_X ? bowFallPts : sternFallPts).push(...pts);
        }
      }
      if (isLaunchable) {
        addPart(falls, bx);
        launchableBoats.push({ mesh: boat, arms, falls, bx, side, scaleX });
      }
    }
  }

  // 4 Engelhardt collapsibles: C & D inboard of the forward boats, A & B upturned on the officers' house
  const collapsibleGeom = fit.collapsibleBoat().translate(0, -0.27, 0);
  for (const [cx, cy, cz, inverted] of [
    [58.0, boatDeckTopY + 0.05, 10.2, false],
    [58.0, boatDeckTopY + 0.05, -10.2, false],
    [53.2, boatDeckTopY + 2.62, 5.8, true],
    [53.2, boatDeckTopY + 2.62, -5.8, true],
  ]) {
    const col = addFit(collapsibleGeom, cx, cy + (inverted ? 0.37 : 0.27), cz, 0, boatMat);
    if (inverted) col.rotation.x = Math.PI;
  }

  for (const [pts, target] of [
    [bowFallPts, bowRoot],
    [sternFallPts, sternRoot],
  ]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    target.add(new THREE.LineSegments(g, wireMat));
  }

  // 9. Instanced stanchions + rails split at BREAK_X
  const bowStanchions = [];
  const sternStanchions = [];
  const bowRailPts = [];
  const sternRailPts = [];
  const sDummy = new THREE.Object3D();

  // A run of rail that follows a curve: stanchions evenly spaced, bars in short straight lengths
  const addRailPath = (path) => {
    let travelled = 0;
    let next = 0;
    let from = path[0];
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      const d = a.distanceTo(b);
      while (next <= travelled + d) {
        sDummy.position.lerpVectors(a, b, (next - travelled) / Math.max(d, 1e-6));
        sDummy.position.y += 0.55;
        sDummy.updateMatrix();
        (sDummy.position.x >= BREAK_X ? bowStanchions : sternStanchions).push(sDummy.matrix.clone());
        next += 1.45;
      }
      travelled += d;
      if (from.distanceTo(b) < 0.55 && i < path.length - 1) continue;
      const target = (from.x + b.x) * 0.5 >= BREAK_X ? bowRailPts : sternRailPts;
      for (const rh of [0.38, 0.73, 1.08]) target.push(from.x, from.y + rh, from.z, b.x, b.y + rh, b.z);
      from = b;
    }
  };

  const addRailingSegment = (p0, p1) => {
    const dist = p0.distanceTo(p1);
    const count = Math.max(2, Math.floor(dist / 1.5));
    for (let i = 0; i <= count; i++) {
      const pt = new THREE.Vector3().lerpVectors(p0, p1, i / count);
      sDummy.position.set(pt.x, pt.y + 0.55, pt.z);
      sDummy.updateMatrix();
      if (pt.x >= BREAK_X) bowStanchions.push(sDummy.matrix.clone());
      else sternStanchions.push(sDummy.matrix.clone());
    }
    const targetPts = (p0.x + p1.x) * 0.5 >= BREAK_X ? bowRailPts : sternRailPts;
    for (const rh of [0.38, 0.73, 1.08]) {
      targetPts.push(p0.x, p0.y + rh, p0.z, p1.x, p1.y + rh, p1.z);
    }
  };

  for (const side of [-1, 1]) {
    addRailingSegment(
      new THREE.Vector3(-75.5, boatDeckTopY, side * 13.35),
      new THREE.Vector3(BREAK_X, boatDeckTopY, side * 13.35)
    );
    addRailingSegment(
      new THREE.Vector3(BREAK_X, boatDeckTopY, side * 13.35),
      new THREE.Vector3(65.5, boatDeckTopY, side * 13.35)
    );
    addRailingSegment(
      new THREE.Vector3(-69.5, 13.84, side * 12.42),
      new THREE.Vector3(BREAK_X, 13.84, side * 12.42)
    );
    addRailingSegment(
      new THREE.Vector3(BREAK_X, 13.84, side * 12.42),
      new THREE.Vector3(61.5, 13.84, side * 12.42)
    );
  }

  // Docking bridge and compass platform
  for (const dx of [-1.25, 1.25]) {
    // The after rail opens where the ladder comes up
    const runs = dx < 0 ? [[-8.9, 4.75], [5.75, 8.9]] : [[-8.9, 8.9]];
    for (const [z0, z1] of runs) addRailingSegment(new THREE.Vector3(-117 + dx, poopY + 2.52, z0), new THREE.Vector3(-117 + dx, poopY + 2.52, z1));
  }
  for (const z of [-8.9, 8.9]) addRailingSegment(new THREE.Vector3(-118.25, poopY + 2.52, z), new THREE.Vector3(-115.75, poopY + 2.52, z));
  {
    // One run from the break of the poop, round the stern and back, close-spaced where it turns
    const path = [];
    const fore = POOP_X - 0.25;
    for (let i = -80; i <= 80; i++) {
      const x = -HALF_L + (fore + HALF_L) * (i / 80) ** 2;
      const half = i ? hullHalfWidth(x, deckY(x)) : 0;
      // Set in from the plating along its own normal
      const slope = i ? (hullHalfWidth(x + 0.02, 14) - hullHalfWidth(x - 0.02, 14)) / 0.04 : 1e4;
      const l = Math.hypot(1, slope);
      path.push(new THREE.Vector3(x + (0.17 * slope) / l, deckY(x), Math.sign(i) * (half - 0.17 / l)));
    }
    addRailPath(path);
  }
  for (let k = 0; k < 10; k++) {
    const [a0, a1] = [k, k + 1].map((v) => (v / 10) * Math.PI * 2);
    addRailingSegment(
      new THREE.Vector3(5 + Math.cos(a0) * 2.12, compY + 0.12, Math.sin(a0) * 2.12),
      new THREE.Vector3(5 + Math.cos(a1) * 2.12, compY + 0.12, Math.sin(a1) * 2.12)
    );
  }

  // Rails across the forward and after ends of each deck
  for (const [rx, ry, rz] of [
    [FORECASTLE_X + 0.25, deckY(FORECASTLE_X + 0.25), 12.2],
    [POOP_X - 0.25, deckY(POOP_X - 0.25), 12.6],
    [74.7, 13.8, 13.3],
    [-79.7, 13.8, 13.3],
    [-75.6, boatDeckTopY, 13.35],
  ]) {
    addRailingSegment(new THREE.Vector3(rx, ry, -rz), new THREE.Vector3(rx, ry, rz));
  }
  for (const side of [-1, 1]) {
    addRailingSegment(new THREE.Vector3(62, 13.8, side * 13.3), new THREE.Vector3(74.7, 13.8, side * 13.3));
    addRailingSegment(new THREE.Vector3(-79.7, 13.8, side * 13.3), new THREE.Vector3(-70, 13.8, side * 13.3));
  }

  for (const [xStart, xEnd] of [
    [FORECASTLE_X + 0.25, HALF_L - 0.3],
  ]) {
    const segs = 28;
    for (const side of [-1, 1]) {
      for (let i = 0; i < segs; i++) {
        const x0 = THREE.MathUtils.lerp(xStart, xEnd, i / segs);
        const x1 = THREE.MathUtils.lerp(xStart, xEnd, (i + 1) / segs);
        const y0 = deckY(x0);
        const y1 = deckY(x1);
        const z0 = side * (hullHalfWidth(x0, y0) - 0.15);
        const z1 = side * (hullHalfWidth(x1, y1) - 0.15);
        const p0 = new THREE.Vector3(x0, y0, z0);
        const p1 = new THREE.Vector3(x1, y1, z1);

        const d = p0.distanceTo(p1);
        const steps = Math.max(1, Math.round(d / 1.5));
        for (let s = 0; s < steps; s++) {
          const sp = new THREE.Vector3().lerpVectors(p0, p1, s / steps);
          sDummy.position.set(sp.x, sp.y + 0.55, sp.z);
          sDummy.updateMatrix();
          if (sp.x >= BREAK_X) bowStanchions.push(sDummy.matrix.clone());
          else sternStanchions.push(sDummy.matrix.clone());
        }
        const targetPts = (x0 + x1) * 0.5 >= BREAK_X ? bowRailPts : sternRailPts;
        for (const rh of [0.38, 0.73, 1.08]) {
          targetPts.push(x0, y0 + rh, z0, x1, y1 + rh, z1);
        }
      }
    }
  }

  const stanchionGeom = new THREE.CylinderGeometry(0.04, 0.04, 1.1, 6);
  const stanchionMat = new THREE.MeshStandardMaterial({
    color: 0xebe6dc,
    roughness: 0.6,
    metalness: 0.15,
  });
  for (const [arr, target] of [
    [bowStanchions, bowRoot],
    [sternStanchions, sternRoot],
  ]) {
    const sm = new THREE.InstancedMesh(stanchionGeom, stanchionMat, arr.length);
    for (let i = 0; i < arr.length; i++) sm.setMatrixAt(i, arr[i]);
    sm.instanceMatrix.needsUpdate = true;
    target.add(sm);
  }

  const railMat = new THREE.LineBasicMaterial({ color: 0xf0ebe0, transparent: true, opacity: 0.7 });
  for (const [pts, target] of [
    [bowRailPts, bowRoot],
    [sternRailPts, sternRoot],
  ]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    target.add(new THREE.LineSegments(g, railMat));
    // Up close they are real bars; the hairlines keep them readable from a distance
    const bars = new THREE.Mesh(fit.railBars(pts), stanchionMat);
    bars.castShadow = true;
    target.add(bars);
  }

  // 10. Cowl ventilators (with authentic red inner throats), ventilation fan houses & raised skylights
  const cowlPositions = [
    [43, 6.5], [43, -6.5],
    [28, 7.0], [28, -7.0],
    [13, 7.0], [13, -7.0],
    [-2, 7.0], [-2, -7.0],
    [-18, 6.5], [-18, -6.5],
    [-38, 6.5], [-38, -6.5],
  ];
  const cowlGeom = fit.cowlVent();
  cowlPositions.forEach(([vx, vz], i) => addFit(cowlGeom, vx, boatDeckTopY, vz, Math.sin(i * 2.7) * 0.3));
  // Smaller ones on the deckhouse roofs, trimmed every way
  [[31, 5.2], [31, -5.2], [-1, 5.2], [-1, -5.2], [-52, 4.4], [-52, -4.4]].forEach(([vx, vz], i) => {
    addFit(cowlGeom, vx, boatDeckTopY + 2.4, vz, Math.sin(i * 4.1) * 0.7).scale.setScalar(0.72);
  });

  // Fan houses with slatted intakes
  for (const [fx, fz, fl, fw] of [
    [-19.5, 0, 3.4, 4.2],
    [-47.0, 0, 2.8, 3.6],
    [45.0, 6.2, 2.0, 1.8],
    [45.0, -6.2, 2.0, 1.8],
    [15.0, 6.2, 2.0, 1.8],
    [15.0, -6.2, 2.0, 1.8],
  ]) addFit(fit.fanHouse(fl, 1.45, fw), fx, boatDeckTopY, fz);
  const lockerGeom = fit.locker();
  for (const side of [-1, 1]) for (const lx of [20.5, -9, -45]) addFit(lockerGeom, lx, boatDeckTopY, side * 5.1, side > 0 ? 0 : Math.PI);

  // Raised amber-lit First-Class deckhouse skylights (blackout on sinking via registerEmissive)
  const skylightGlassMat = new THREE.MeshStandardMaterial({
    color: 0x3b2a1a,
    emissive: new THREE.Color(0xffb862),
    emissiveIntensity: 1.15,
    roughness: 0.16,
    metalness: 0.3,
  });
  registerEmissive(skylightGlassMat, 0.75, false, 0, 19.8);

  for (const [sx, sy, len, wid] of [
    [28.5, boatDeckTopY + 2.42, 3.6, 4.4],
    [10.8, boatDeckTopY + 2.42, 3.4, 4.2],
    [-34.2, boatDeckTopY + 2.42, 3.2, 4.0],
    [-53.0, boatDeckTopY + 2.22, 3.6, 4.2],
    [-59.2, boatDeckTopY + 2.22, 3.6, 4.2],
  ]) {
    const sky = fit.skylight(len, wid);
    addFit(sky.frame, sx, sy, 0);
    addFit(sky.panes, sx, sy, 0, 0, skylightGlassMat);
  }

  // 11. Bow anchors + hawsepipe collars (bowRoot)
  const bowTangentAngle = -Math.atan2(hullHalfWidth(124, 8) - hullHalfWidth(122, 8), 2.0);
  // Hall's stockless pattern: shank drawn up into the hawse, crown and two broad flukes below
  const fluke = (sx) => {
    const g = new THREE.ConeGeometry(0.34, 1.75, 4, 1).rotateY(Math.PI / 4).scale(1, 1, 0.42);
    return g.rotateZ(-sx * 0.16).translate(sx * 0.72, 0.62, 0.16);
  };
  const anchorGeom = mergeGeometries([
    new THREE.CylinderGeometry(0.17, 0.24, 2.3, 8).translate(0, 1.1, 0.02),
    new THREE.BoxGeometry(1.95, 0.42, 0.5).translate(0, -0.12, 0.08),
    new THREE.CylinderGeometry(0.3, 0.3, 0.62, 10).rotateX(Math.PI / 2).translate(0, -0.05, 0.08),
    fluke(-1),
    fluke(1),
  ].map((g) => g.toNonIndexed()));
  const hawseCollarGeom = new THREE.TorusGeometry(0.66, 0.15, 8, 22);
  const hawseMouthGeom = new THREE.CircleGeometry(0.62, 20);
  for (const side of [-1, 1]) {
    const ax = 123;
    const ay = 8.0;
    const skinY = -Math.atan2(hullHalfWidth(ax, ay + 1) - hullHalfWidth(ax, ay - 1), 2.0);
    const az = side * (hullHalfWidth(ax, ay - 0.6) + 0.22);

    const anchor = new THREE.Mesh(anchorGeom, darkMetalMat);
    anchor.position.set(ax, ay - 0.9, az);
    anchor.rotation.order = 'YXZ';
    anchor.rotation.y = side > 0 ? bowTangentAngle : Math.PI - bowTangentAngle;
    anchor.rotation.x = -skinY;
    anchor.castShadow = true;
    bowRoot.add(anchor);

    const collar = new THREE.Mesh(hawseCollarGeom, darkMetalMat);
    collar.position.set(ax, ay + 1.3, side * (hullHalfWidth(ax, ay + 1.3) + 0.05));
    collar.rotation.copy(anchor.rotation);
    bowRoot.add(collar);
    const mouth = new THREE.Mesh(hawseMouthGeom, shaftOpenMat);
    mouth.position.copy(collar.position);
    mouth.rotation.copy(anchor.rotation);
    bowRoot.add(mouth);
  }

  // 12. Triple Bronze Propellers & Tall Counter-Stern Rudder (sternRoot)
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0xb88642,
    roughness: 0.28,
    metalness: 0.82,
  });
  const rudderRedMat = new THREE.MeshStandardMaterial({
    color: 0x621618,
    roughness: 0.62,
    metalness: 0.18,
  });

  const createPropeller = (bladeCount, radius, hubR) => {
    const pGrp = new THREE.Group();
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(hubR * 0.65, hubR, hubR * 2.2, 12), bronzeMat);
    hub.rotation.z = Math.PI / 2;
    pGrp.add(hub);

    const bladeGeom = new THREE.SphereGeometry(radius * 0.48, 8, 6);
    bladeGeom.scale(0.14, 1.0, 0.44);
    for (let b = 0; b < bladeCount; b++) {
      const piv = new THREE.Group();
      piv.rotation.x = (b / bladeCount) * Math.PI * 2;
      const blade = new THREE.Mesh(bladeGeom, bronzeMat);
      blade.position.y = radius * 0.54;
      blade.rotation.x = 0.44;
      blade.castShadow = true;
      piv.add(blade);
      pGrp.add(piv);
    }
    return pGrp;
  };

  const propellers = [];
  const bossingGeom = new THREE.CylinderGeometry(0.65, 1.15, 10.5, 10);
  bossingGeom.rotateZ(Math.PI / 2);

  // Port & Starboard 3-bladed wing propellers + shaft bossings
  for (const side of [-1, 1]) {
    const bossing = new THREE.Mesh(bossingGeom, rudderRedMat);
    bossing.position.set(-116.1, -5.2, side * 4.75);
    bossing.castShadow = true;
    sternRoot.add(bossing);

    const wingProp = createPropeller(3, 3.35, 0.65);
    wingProp.position.set(-121.5, -5.2, side * 4.75);
    sternRoot.add(wingProp);
    propellers.push({ mesh: wingProp, dir: side });
  }

  // Central 4-bladed turbine propeller inside stern aperture
  const centerProp = createPropeller(4, 2.45, 0.52);
  centerProp.position.set(-125.5, -5.5, 0);
  sternRoot.add(centerProp);
  propellers.push({ mesh: centerProp, dir: 1 });

  // Tall sculpted counter-stern rudder & rudder post inside rotating rudderPivot
  const rudderPivot = new THREE.Group();
  rudderPivot.position.set(-128.1, -4.9, 0);
  sternRoot.add(rudderPivot);

  const rudderPost = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 11.6, 12).translate(0, 0.5, 0), darkMetalMat);
  rudderPivot.add(rudderPost);

  // Stern frame: sole piece under the aperture, sternpost with its gudgeons, and the shaft boss
  const frameParts = [];
  const casting = (w, h, d, x, y) => frameParts.push(new THREE.BoxGeometry(w, h, d).toNonIndexed().translate(x, y, 0));
  casting(9.6, 0.5, 0.52, -123.4, -10.2);
  casting(0.6, 10.9, 0.42, -127.45, -4.9);
  for (const y of [-9.4, -7.4, -5.4, -3.4, -1.4]) casting(0.95, 0.34, 0.6, -127.8, y);
  frameParts.push(new THREE.CylinderGeometry(0.5, 0.86, 3.6, 18).toNonIndexed().rotateZ(Math.PI / 2).translate(-123.1, -5.5, 0));
  for (const side of [-1, 1]) {
    // Plated web carrying each wing shaft out from the hull
    const web = new THREE.BoxGeometry(9.4, 0.62, 3.4, 6, 1, 1).toNonIndexed();
    const p = web.attributes.position;
    for (let k = 0; k < p.count; k++) if (p.getZ(k) * side < 0) p.setY(k, p.getY(k) * 1.7 + 0.35);
    web.computeVertexNormals();
    frameParts.push(web.translate(-116.4, -5.15, side * 3.2));
  }
  const sternFrame = new THREE.Mesh(mergeGeometries(frameParts), rudderRedMat);
  sternFrame.castShadow = sternFrame.receiveShadow = true;
  sternRoot.add(sternFrame);

  // Tall narrow blade with a swept trailing edge, cast in sections bolted flange to flange
  const rudderShape = new THREE.Shape();
  rudderShape.moveTo(0.1, -4.9);
  rudderShape.lineTo(-1.5, -4.75);
  rudderShape.bezierCurveTo(-3.6, -4.2, -4.3, -1.6, -3.9, 0.6);
  rudderShape.bezierCurveTo(-3.6, 2.6, -2.2, 4.0, -1.0, 5.0);
  rudderShape.lineTo(0.1, 5.3);
  rudderShape.closePath();
  const rudderParts = [
    new THREE.ExtrudeGeometry(rudderShape, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.12, bevelSegments: 2, curveSegments: 14 }).translate(0, 0, -0.15),
  ];
  for (const [y, w] of [[-3.3, 3.2], [-1.6, 3.8], [0.1, 3.9], [1.8, 3.2], [3.4, 1.9]]) rudderParts.push(new THREE.BoxGeometry(w, 0.16, 0.66).translate(-w / 2, y, 0));
  const rudderBlade = new THREE.Mesh(mergeGeometries(rudderParts.map((g) => (g.index ? g.toNonIndexed() : g))), rudderRedMat);
  rudderBlade.castShadow = true;
  rudderPivot.add(rudderBlade);

  // 13. Progressive starboard iceberg scrape gash along bow waterline (bowRoot, ordered bow -> aft)
  const hullGash = new THREE.Group();
  hullGash.visible = false;
  const gashPlates = [];
  const gashMat = new THREE.MeshStandardMaterial({
    color: 0x0e1014,
    roughness: 0.92,
    metalness: 0.45,
  });
  for (let gx = 122; gx >= 74; gx -= 6) {
    const gy = 0.6 + ((gx * 7) % 5) * 0.25;
    const gz = hullHalfWidth(gx, gy) + 0.08;
    const plate = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.5, 0.22), gashMat);
    plate.position.set(gx, gy, gz);
    const dw = hullHalfWidth(gx + 2, gy) - hullHalfWidth(gx - 2, gy);
    plate.rotation.y = -Math.atan2(dw, 4);
    hullGash.add(plate);
    gashPlates.push(plate);
  }
  bowRoot.add(hullGash);

  // 14. Cargo hatches, the spare anchor and hawsers coiled down on deck
  // Forward (bowRoot) & aft (sternRoot) well-deck cargo hatches with white coamings & canvas tarps
  for (const [hx, len, wid] of [
    [105.8, 3.6, 4.4],
    [93, 5.8, 5.0],
    [84, 6.4, 5.4],
    [-89, 6.4, 5.4],
  ]) {
    const hy = deckY(hx);
    const coaming = new THREE.Mesh(new THREE.BoxGeometry(len, 0.72, wid), whiteMat);
    coaming.position.set(hx, hy + 0.36, 0);
    coaming.castShadow = true;
    coaming.receiveShadow = true;
    addPart(coaming, hx);

    addFit(fit.hatchCover(len, wid), hx, hy + 0.72, 0);
  }
  const spare = new THREE.Mesh(anchorGeom, darkMetalMat);
  spare.position.set(129.2, deckY(128.4) + 0.27, 0);
  spare.rotation.set(-Math.PI / 2, Math.PI / 2, 0, 'YXZ');
  spare.castShadow = spare.receiveShadow = true;
  bowRoot.add(spare);
  const coilGeom = fit.ropeCoil();
  for (const [kx, kz, ka] of [[121.6, 4.0, 1], [121.8, -3.9, 2.4], [109.2, 7.6, 0.4], [109.4, -7.5, 3], [102.6, 8.6, 1.8], [90, 9.4, 2.2], [90.5, -9.3, 0.7], [-92, 9.4, 1.4], [-91.5, -9.5, 2.8], [-104.8, 8.6, 0.2], [-127.4, 3.6, 2.2], [-127.2, -3.9, 5]]) {
    addFit(coilGeom, kx, deckY(kx), kz, ka);
  }

  // 15. Instanced Edwardian Steamer Deck Chairs (teak frame + cream-striped canvas sling, split at BREAK_X)
  // Chair built facing +X (reclined backrest toward -X, footrest toward +X)
  const { frame: chairFrameGeom, cane: chairSlingGeom } = fit.steamerChair();
  const teakChairMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.03 });
  const canvasSlingMat = new THREE.MeshStandardMaterial({ map: fit.caneTexture(), roughness: 0.8, metalness: 0 });

  const bowChairs = [];
  const sternChairs = [];
  const looseChairSpecs = [];
  const cDummy = new THREE.Object3D();
  const pushChair = (x, y, z, side, jitterIdx, isLooseDeck = false) => {
    const rotY = (side > 0 ? -Math.PI / 2 : Math.PI / 2) + Math.sin(jitterIdx * 3.1) * 0.07;
    if (isLooseDeck) {
      looseChairSpecs.push({ x, y, z, rotY });
      return;
    }
    cDummy.position.set(x, y, z);
    cDummy.rotation.set(0, rotY, 0);
    cDummy.scale.set(1, 1, 1);
    cDummy.updateMatrix();
    if (x >= BREAK_X) bowChairs.push(cDummy.matrix.clone());
    else sternChairs.push(cDummy.matrix.clone());
  };

  let cj = 0;
  for (const side of [-1, 1]) {
    // Boat Deck promenade rows facing outward (every 2nd chair loose & slides down steepening deck)
    for (let x = 42; x >= 24; x -= 1.9) pushChair(x, boatDeckTopY, side * 9.8, side, cj, cj++ % 2 === 0);
    for (let x = 16; x >= -18; x -= 1.9) pushChair(x, boatDeckTopY, side * 9.8, side, cj, cj++ % 2 === 0);
    for (let x = -25; x >= -41; x -= 2.0) pushChair(x, boatDeckTopY, side * 9.8, side, cj, cj++ % 2 === 0);

    // A-Deck sheltered promenade rows beneath glowing soffits
    for (let x = 56; x >= 22; x -= 3.4) pushChair(x, 13.96, side * 11.42, side, cj++, false);
    for (let x = 16; x >= -18; x -= 3.4) pushChair(x, 13.96, side * 11.42, side, cj++, false);
    for (let x = -25; x >= -63; x -= 3.4) pushChair(x, 13.96, side * 11.42, side, cj++, false);
  }

  const rugGeom = fit.steamerRug();
  const rugMat = new THREE.MeshStandardMaterial({ map: fit.tartanTexture(), roughness: 0.95, side: THREE.DoubleSide });
  const rugColor = new THREE.Color();
  for (const [arr, target] of [
    [bowChairs, bowRoot],
    [sternChairs, sternRoot],
  ]) {
    const fm = new THREE.InstancedMesh(chairFrameGeom, teakChairMat, arr.length);
    const sm = new THREE.InstancedMesh(chairSlingGeom, canvasSlingMat, arr.length);
    fm.castShadow = true;
    sm.castShadow = true;
    for (let i = 0; i < arr.length; i++) {
      fm.setMatrixAt(i, arr[i]);
      sm.setMatrixAt(i, arr[i]);
    }
    fm.instanceMatrix.needsUpdate = true;
    sm.instanceMatrix.needsUpdate = true;
    target.add(fm, sm);

    // Rugs left ready by the deck stewards
    const with_ = arr.filter((_, i) => i % 5 === 1 || i % 7 === 3);
    const rugs = new THREE.InstancedMesh(rugGeom, rugMat, with_.length);
    with_.forEach((m, i) => {
      rugs.setMatrixAt(i, m);
      rugs.setColorAt(i, rugColor.setHex([0x7c2f2a, 0x2f4a63, 0x3f5a3c, 0x8a6a3a, 0x54425e][(i * 7) % 5]));
    });
    rugs.castShadow = rugs.receiveShadow = true;
    target.add(rugs);
  }

  // Chairs nobody has lashed down. At sea they sit in the ship's frame; once she founders their matrices
  // are written by the sinking, see loose.js
  const looseChairs = new THREE.Group();
  const looseMeshes = [
    new THREE.InstancedMesh(chairFrameGeom, teakChairMat, looseChairSpecs.length),
    new THREE.InstancedMesh(chairSlingGeom, canvasSlingMat, looseChairSpecs.length),
  ];
  for (const m of looseMeshes) {
    m.castShadow = true;
    m.frustumCulled = false;
    looseChairs.add(m);
  }
  const setLooseChair = (i, matrix) => {
    for (const m of looseMeshes) m.setMatrixAt(i, matrix);
  };
  const flushLooseChairs = () => {
    for (const m of looseMeshes) m.instanceMatrix.needsUpdate = true;
  };
  const restLooseChairs = () => {
    looseChairSpecs.forEach((c, i) => {
      cDummy.position.set(c.x, c.y, c.z);
      cDummy.rotation.set(0, c.rotY, 0);
      cDummy.scale.set(1, 1, 1);
      cDummy.updateMatrix();
      setLooseChair(i, cDummy.matrix);
    });
    flushLooseChairs();
  };
  restLooseChairs();
  group.add(looseChairs);

  // 16. Instanced Slatted Teak & Wrought-Iron Deck Benches (split at BREAK_X)
  const { wood: benchWoodGeom, iron: benchIronGeom } = fit.bench();

  const bowBenches = [];
  const sternBenches = [];
  const pushBench = (x, y, z, rotY) => {
    cDummy.position.set(x, y, z);
    cDummy.rotation.set(0, rotY, 0);
    cDummy.updateMatrix();
    if (x >= BREAK_X) bowBenches.push(cDummy.matrix.clone());
    else sternBenches.push(cDummy.matrix.clone());
  };

  for (const side of [-1, 1]) {
    const faceOut = side > 0 ? 0 : Math.PI;
    // Boat deck alongside deckhouses & compass platform
    for (const bx of [38, 32, 8, 2, -27, -33, -53, -59]) {
      pushBench(bx, boatDeckTopY, side * 6.55, faceOut);
    }
    // Forward & aft well decks
    pushBench(80, deckY(80), side * 8.5, faceOut);
    pushBench(-84, deckY(-84), side * 8.5, faceOut);
    // Poop / 3rd-class stern promenade
    pushBench(-104, deckY(-104), side * 6.5, faceOut);
    pushBench(-110, deckY(-110), side * 6.5, faceOut);
    pushBench(-121.2, deckY(-121.2), side * 6.4, faceOut);
    pushBench(-124.6, deckY(-124.6), side * 5.8, faceOut);
  }

  for (const [arr, target] of [
    [bowBenches, bowRoot],
    [sternBenches, sternRoot],
  ]) {
    const wm = new THREE.InstancedMesh(benchWoodGeom, teakChairMat, arr.length);
    const im = new THREE.InstancedMesh(benchIronGeom, fitMat, arr.length);
    wm.castShadow = true;
    im.castShadow = true;
    for (let i = 0; i < arr.length; i++) {
      wm.setMatrixAt(i, arr[i]);
      im.setMatrixAt(i, arr[i]);
    }
    wm.instanceMatrix.needsUpdate = true;
    im.instanceMatrix.needsUpdate = true;
    target.add(wm, im);
  }

  // 17. Instanced Red-and-White Hanging Lifebuoys (~32 along exterior railings, split at BREAK_X)
  const makeShipBuoyTex = () => {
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
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const buoyRingGeom = new THREE.TorusGeometry(0.29, 0.085, 10, 28);
  const buoyLineGeom = fit.buoyLine();
  const buoyRingMat = new THREE.MeshStandardMaterial({
    map: makeShipBuoyTex(),
    roughness: 0.55,
    metalness: 0.04,
  });

  const bowBuoys = [];
  const sternBuoys = [];
  const pushBuoy = (x, y, z) => {
    cDummy.position.set(x, y, z);
    cDummy.rotation.set(0, 0, 0);
    cDummy.updateMatrix();
    if (x >= BREAK_X) bowBuoys.push(cDummy.matrix.clone());
    else sternBuoys.push(cDummy.matrix.clone());
  };

  for (const side of [-1, 1]) {
    for (const bx of [62, 32, 16, 0, -16, -28, -42, -72]) {
      pushBuoy(bx, boatDeckTopY + 0.65, side * 13.46);
    }
    for (const ax of [52, 20, -10, -40, -66]) {
      pushBuoy(ax, 14.55, side * 12.54);
    }
    for (const wx of [104, 88, -90, -112]) {
      const wy = deckY(wx);
      pushBuoy(wx, wy + 0.65, side * (hullHalfWidth(wx, wy) - 0.04));
    }
  }

  for (const [arr, target] of [
    [bowBuoys, bowRoot],
    [sternBuoys, sternRoot],
  ]) {
    const bm = new THREE.InstancedMesh(buoyRingGeom, buoyRingMat, arr.length);
    bm.castShadow = true;
    const line = new THREE.InstancedMesh(buoyLineGeom, fitMat, arr.length);
    for (let i = 0; i < arr.length; i++) {
      bm.setMatrixAt(i, arr[i]);
      line.setMatrixAt(i, arr[i]);
    }
    target.add(bm, line);
  }

  // 18. Companionway Stairs & Instanced Mooring Bollards (Twin Bitts)
  const addCompanionStair = (xTop, yTop, xBot, yBot, zPos) => addFit(fit.stair(xBot - xTop, yBot - yTop), xTop, yTop, zPos);

  for (const side of [-1, 1]) {
    // Boat deck -> A-deck aft companionway
    addCompanionStair(-70.5, boatDeckTopY, -75.0, 13.84, side * 11.2);
    // Forecastle & Poop well-deck stairways
    addCompanionStair(99.5, deckY(99.5), 94.0, deckY(94.0), side * 8.2);
    addCompanionStair(-101.0, deckY(-101.0), -95.5, deckY(-95.5), side * 8.2);
  }

  const bittGeoms = [fit.bitts(true), fit.bitts(false)];
  const bowBitts = [];
  const sternBitts = [];
  const pushBitt = (x, z, rotY = 0) => {
    const y = deckY(x);
    cDummy.position.set(x, y, z);
    cDummy.rotation.set(0, rotY, 0);
    cDummy.updateMatrix();
    if (x >= BREAK_X) bowBitts.push(cDummy.matrix.clone());
    else sternBitts.push(cDummy.matrix.clone());
  };

  for (const side of [-1, 1]) {
    for (const fx of [126, 118, 108, 101, 90, 80]) {
      const fz = side * Math.max(3.5, hullHalfWidth(fx, deckY(fx)) - 1.4);
      pushBitt(fx, fz, side * 0.12);
    }
    for (const sx of [-84, -93, -103, -112, -122, -128]) {
      const sz = side * Math.max(3.2, hullHalfWidth(sx, deckY(sx)) - 1.4);
      pushBitt(sx, sz, -side * 0.12);
    }
  }

  for (const [arr, target] of [
    [bowBitts, bowRoot],
    [sternBitts, sternRoot],
  ]) {
    bittGeoms.forEach((g, k) => {
      const own = arr.filter((_, i) => (i % 3 === 0) === (k === 1));
      const bMesh = new THREE.InstancedMesh(g, fitMat, own.length);
      bMesh.castShadow = bMesh.receiveShadow = true;
      own.forEach((m, i) => bMesh.setMatrixAt(i, m));
      target.add(bMesh);
    });
  }

  // 19. Passengers and crew out on deck
  const spots = [];
  {
    let seed = 1912;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    // Nobody stands inside a ventilator or a hatch: step clear of whatever is in the way
    const things = [
      ...cowlPositions.map(([x, z]) => [x, z, 0.5]),
      ...[38, 32, 8, 2, -27, -33, -53, -59].flatMap((x) => [[x, 6.55, 1.05], [x, -6.55, 1.05]]),
      ...[[45, 6.2], [45, -6.2], [15, 6.2], [15, -6.2]].map(([x, z]) => [x, z, 1.4]),
      ...[54.6, 56, 57.4, 58.8, 60.2, 61.6].flatMap((x) => [[x, 10.2, 1.4], [x, -10.2, 1.4]]),
      ...[81, -84].flatMap((x) => [[x, 5.2, 1.35], [x, -5.2, 1.35]]),
      ...[80, -84, -104, -110].flatMap((x) => [[x, x < -100 ? 6.5 : 8.5, 1.1], [x, x < -100 ? -6.5 : -8.5, 1.1]]),
      ...[-116.05, -117.95].flatMap((x) => [-8.4, -7.8, -3.5, -2.6, 2.6, 3.5, 7.8, 8.4].map((z) => [x, z, 0.25])),
      [-104.8, 8.6, 0.7], [-106.5, 0, 1], [-122.5, 3.4, 1], [-122.5, -3.4, 1], [-127.4, 3.6, 0.7], [-127.2, -3.9, 0.7], [-121.2, 6.4, 1.1], [-121.2, -6.4, 1.1], [-124.6, 5.8, 1.1], [-124.6, -5.8, 1.1], [-111.6, 0, 1.8], [-101.6, 4.4, 0.5], [-101.6, -4.4, 0.5], [-129.6, 2.6, 0.9], [-129.6, -2.6, 0.9], [-119.6, 5.25, 1.1], [-114.2, 8.3, 0.7], [-113.9, -8.4, 0.7], [-126.9, 0.2, 0.7], [-92, 9.4, 0.7], [-91.5, -9.5, 0.7], [90, 9.4, 0.7], [90.5, -9.3, 0.7],
    ];
    const stand = (x, y, z, opt = {}) => {
      if (!opt.stroll)
        for (const [tx, tz, tr] of things) {
          const d = Math.hypot(x - tx, z - tz);
          const need = tr + 0.3;
          if (d < need) {
            x = tx + ((x - tx) / (d || 1)) * need;
            z = tz + ((z - tz) / (d || 1)) * need;
          }
        }
      spots.push({ x, y, z, ...opt });
    };
    // Small knots of people talking, some at the rail, some walking for the exercise
    const crowd = (count, x0, x1, y, z0, z1, deck, { watchSea = 0.4, walking = 0.3, rail = null } = {}) => {
      for (let i = 0; i < count; ) {
        const side = rnd() < 0.5 ? -1 : 1;
        const x = x0 + rnd() * (x1 - x0);
        const at = (px) => (typeof y === 'function' ? y(px) : y);
        const name = (px) => (typeof deck === 'function' ? deck(px) : deck);
        if (rnd() < walking) {
          // Alone or as a couple, up and down a stretch of deck
          const lane = z0 + rnd() * Math.max(0, z1 - z0 - 0.7);
          const a = Math.max(x0, x - 8 - rnd() * 16);
          const b = Math.min(x1, x + 8 + rnd() * 16);
          const start = rnd() * 80;
          const pair = rnd() < 0.6 ? 2 : 1;
          for (let k = 0; k < pair && i < count; k++, i++) {
            stand(x, at(x), side * (lane + k * 0.62), { deck: name(x), stance: 'ease', stroll: { x0: a, x1: b, start }, pace: k ? 'same' : undefined });
          }
          continue;
        }
        if (rail && rnd() < watchSea) {
          const px = x;
          stand(px, at(px), side * rail(px), { deck: name(px), face: side > 0 ? (rnd() - 0.5) * 0.5 : Math.PI + (rnd() - 0.5) * 0.5, stance: 'rail' });
          i++;
          continue;
        }
        // A group stands in a loose ring, facing inward
        const n = Math.min(count - i, 2 + Math.floor(rnd() * 2.6));
        const z = side * (z0 + 0.5 + rnd() * Math.max(0, z1 - z0 - 1));
        const turn = rnd() * Math.PI * 2;
        const r = 0.42 + n * 0.09;
        for (let k = 0; k < n; k++, i++) {
          const a = turn + (k / n) * Math.PI * 2;
          const px = THREE.MathUtils.clamp(x + Math.cos(a) * r, x0, x1);
          const pz = z + Math.sin(a) * r;
          stand(px, at(px), pz, { deck: name(px), face: Math.atan2(x - px, z - pz) + (rnd() - 0.5) * 0.5 });
        }
      }
    };
    const railAt = (x) => hullHalfWidth(x, deckY(x)) - 0.62;
    const boatDeck = (x) => (x >= BREAK_X ? 'boatFwd' : 'boatAft');
    crowd(58, -34, 46, boatDeckTopY, 7.65, 8.95, boatDeck, { walking: 0.42 });
    crowd(18, -74, -64, boatDeckTopY, 6.0, 10.6, 'boatAft', { walking: 0.15 });
    crowd(14, 28, 60, boatDeckTopY, 9.8, 10.9, 'boatFwd', { walking: 0.2 });
    crowd(38, -66, 8, 13.96, 11.0, 12.0, (x) => (x >= BREAK_X ? 'aFwd' : 'aAft'), { walking: 0.35, rail: () => 11.95, watchSea: 0.7 });
    crowd(12, 64, 73, 13.8, 2, 11.6, 'terrace', { walking: 0.2 });
    crowd(44, -128, -104, deckY, 2.6, 7.2, 'poop', { rail: railAt, watchSea: 0.5, walking: 0.18 });
    crowd(16, -96, -83, deckY, 5.6, 10.4, 'aftWell', { walking: 0.2 });
    crowd(14, 79, 96, deckY, 5.8, 10.0, 'foreWell', { walking: 0.2 });
    // Officers on the bridge wings, lookouts forward, hands on the forecastle
    for (const side of [-1, 1]) {
      stand(61.7, boatDeckTopY + 2.57, side * 11.4, { crew: 'officer', face: Math.PI / 2, stance: side > 0 ? 'behind' : 'point' });
      stand(61.4, boatDeckTopY + 2.57, side * 8.8, { crew: 'seaman', face: Math.PI / 2 + side * 0.5, stance: 'behind' });
      stand(106.6, deckY(106.6), side * 5.6, { crew: 'seaman', deck: 'fore', face: side * 1.2, stance: 'talk' });
      stand(118.5, deckY(118.5), side * 4.6, { crew: 'seaman', deck: 'fore', stance: 'ease' });
    }
    stand(-117.3, deckY(-117) + 2.53, 5.2, { crew: 'officer', face: -Math.PI / 2, stance: 'behind' });
  }
  const passengers = createPassengers(spots);
  group.add(passengers.group);

  let currentPowerLevel = 1.0;
  let currentSunEmissive = 1.5;
  let propAngle = 0;
  let lastShipUpdateTime = null;
  const tmpBoatWorld = new THREE.Vector3();

  const applyPower = (floodState = null) => {
    for (const rec of emissiveRecords) {
      let submergeVis = 1.0;
      if (floodState) {
        const half = rec.zoneX >= BREAK_X ? floodState.bow : floodState.stern;
        const wy = half.y + rec.zoneY * Math.cos(half.th) + rec.zoneX * Math.sin(half.th);
        submergeVis = THREE.MathUtils.smoothstep(wy, -1.5, 1.8);
      }

      if (rec.isNav) {
        rec.mat.emissiveIntensity = rec.scale * currentPowerLevel * submergeVis;
      } else {
        rec.mat.emissiveIntensity = currentSunEmissive * rec.scale * currentPowerLevel * submergeVis;
      }
      if (currentPowerLevel < 0.65 && currentPowerLevel > 0) {
        const warmT = 1 - currentPowerLevel / 0.65;
        rec.mat.emissive.copy(rec.baseColor).lerp(dyingOrange, warmT * 0.85);
      } else {
        rec.mat.emissive.copy(rec.baseColor);
      }
    }
  };

  const setHullGashProgress = (frac) => {
    if (frac <= 0.001) {
      hullGash.visible = false;
      return;
    }
    hullGash.visible = true;
    const count = gashPlates.length;
    const revealCount = Math.ceil(THREE.MathUtils.clamp(frac, 0, 1) * count);
    for (let i = 0; i < count; i++) {
      gashPlates[i].visible = i < revealCount;
    }
  };

  // Everything that never moves on its own is baked together; moving parts are batched within themselves
  const movingParts = [
    ...funnelGroups,
    ...funnelGuys,
    ...propellers.map((p) => p.mesh),
    ...launchableBoats.flatMap((lb) => [lb.mesh, lb.falls, ...lb.arms]),
    rudderPivot,
    hullGash,
    bowFracture,
    sternFracture,
  ];
  const keep = new Set([...movingParts, forwardDomeMesh]);
  mergeStaticMeshes(bowRoot, keep);
  mergeStaticMeshes(sternRoot, keep);
  for (const part of [...funnelGroups, ...propellers.map((p) => p.mesh)]) {
    mergeStaticMeshes(part, keep);
  }

  /** Roll a pair of davit arms outboard, and hand the boat itself over to the sinking once it swings. */
  const setDavit = (idx, angle, gone) => {
    const lb = launchableBoats[idx];
    if (!lb) return;
    for (const arm of lb.arms) arm.rotation.x = lb.side * angle;
    lb.mesh.visible = lb.falls.visible = !gone;
  };
  const funnelHomes = funnelGroups.map((g) => g.parent);

  return {
    group,
    BREAK_X,
    bowPivot,
    sternPivot,
    bowFracture,
    sternFracture,
    hullGash,
    funnelGroups,
    funnelGuys,
    funnel1Group,
    funnel1Guys,
    spanningRigging,
    funnelTopsLocal,
    steamVentLocals,
    funnelSmokeAnchors,
    steamVentAnchors,
    funnelTopAnchors,
    funnelCasingAnchors,
    whistleAnchors,
    launchableBoats,
    sternLocal,
    bowLocal,
    emissiveMaterials,
    hullUniforms,
    railMat,
    chairFrameGeom,
    chairSlingGeom,
    teakChairMat,
    canvasSlingMat,
    collapsibleGeom,
    collapsibleMat: boatMat,
    boatMat,
    looseChairs,
    looseChairSpecs,
    setLooseChair,
    flushLooseChairs,
    passengers,
    setDavit,
    /** Flags stream down the wind the ship feels, and droop when there is little of it. */
    setWind(wind, dt) {
      const v = Math.hypot(wind.x, wind.z);
      const c = Math.cos(group.rotation.y);
      const s = Math.sin(group.rotation.y);
      const away = Math.atan2(wind.x * s + wind.z * c, -(wind.x * c - wind.z * s));
      const blow = Math.min(1.15, v / 9);
      if (flagAway === null) flagAway = away;
      let turn = away - flagAway;
      turn -= Math.round(turn / (Math.PI * 2)) * Math.PI * 2;
      flagAway += turn * (1 - Math.exp((-dt * (0.4 + v)) / 5));
      flagTime += dt * (0.35 + 0.65 * blow);
      flagMeshes.forEach((m, i) => {
        m.rotation.y = flagAway + Math.sin(flagTime * 0.9 + i * 2) * 0.10;
      });
      for (const fm of flagMaterials) {
        fm.uniforms.uTime.value = flagTime;
        fm.uniforms.uBlow.value += (blow - fm.uniforms.uBlow.value) * (1 - Math.exp(-dt / 1.5));
      }
    },
    setRudderAngle(rad) {
      rudderPivot.rotation.y = rad;
    },
    setHullGashProgress,
    setForwardDomeIntact(intact) {
      if (forwardDomeMesh) forwardDomeMesh.visible = Boolean(intact);
    },
    setFractureGlow(level) {
      const inten = Math.max(0, level) * 3.8;
      if (bowFracture.userData.emberMat) bowFracture.userData.emberMat.emissiveIntensity = inten;
      if (sternFracture.userData.emberMat) sternFracture.userData.emberMat.emissiveIntensity = inten;
    },
    setPowerLevel(powerLevel, sunEmissiveScale = currentSunEmissive, floodState = null) {
      currentPowerLevel = THREE.MathUtils.clamp(powerLevel, 0, 1);
      currentSunEmissive = sunEmissiveScale;
      applyPower(floodState);
    },
    setSunEmissive(sunEmissiveScale) {
      currentSunEmissive = sunEmissiveScale;
      applyPower(null);
    },
    resetStructure() {
      bowPivot.position.set(BREAK_X, 0, 0);
      bowPivot.rotation.set(0, 0, 0);
      sternPivot.position.set(BREAK_X, 0, 0);
      sternPivot.rotation.set(0, 0, 0);
      bowFracture.visible = false;
      sternFracture.visible = false;
      setHullGashProgress(0);
      rudderPivot.rotation.y = 0;
      if (forwardDomeMesh) forwardDomeMesh.visible = true;
      for (let i = 0; i < launchableBoats.length; i++) setDavit(i, DAVIT.inAngle, false);
      group.add(looseChairs, passengers.group);
      restLooseChairs();
      passengers.settle();
      passengers.atSea(0);
      if (bowFracture.userData.emberMat) bowFracture.userData.emberMat.emissiveIntensity = 0;
      if (sternFracture.userData.emberMat) sternFracture.userData.emberMat.emissiveIntensity = 0;

      for (let i = 0; i < funnelGroups.length; i++) {
        funnelHomes[i].add(funnelGroups[i]);
        funnelGroups[i].position.set(funnelXs[i], boatDeckTopY + 0.2, 0);
        funnelGroups[i].rotation.set(0, 0, 0.12);
        funnelGroups[i].visible = true;
      }
      for (let i = 0; i < funnelGuys.length; i++) {
        funnelGuys[i].visible = true;
      }
      spanningRigging.visible = true;
      currentPowerLevel = 1.0;
      applyPower(null);
    },
    /** `night` is true while the sinking is moving the people itself. */
    update(time, propSpeed = 1.0, night = false) {
      if (!night) passengers.atSea(time);
      hullUniforms.uHullTime.value = time;
      const dtApprox = lastShipUpdateTime === null ? 0.016 : THREE.MathUtils.clamp(time - lastShipUpdateTime, 0, 0.1);
      lastShipUpdateTime = time;
      propAngle += dtApprox * propSpeed * 5.2;
      for (const p of propellers) {
        p.mesh.rotation.x = propAngle * p.dir;
      }
    },
  };
}
