/**
 * Everyone out on deck: strolling, talking and leaning on the rail at sea, then making for the boats and
 * climbing aft as the bow goes under. People keep their feet by leaning against the slope until it is
 * steeper than shoes and a handhold can manage.
 */
import * as THREE from 'three';
import { Crowd, MODELS, modelsOf, dress, enliven, STANCES } from './figures.js';
import { strideOf } from './skeleton.js';
import { DECKS } from './decks.js';
import { makeBody, stepBody, letGo, ABOARD, AIRBORNE, AFLOAT, GONE } from './loose.js';

const UP = new THREE.Vector3(0, 1, 0);
const mBasis = new THREE.Matrix4();
const vX = new THREE.Vector3();
const vY = new THREE.Vector3();
const vZ = new THREE.Vector3();
const vP = new THREE.Vector3();
const vN = new THREE.Vector3();
const vS = new THREE.Vector3();
const vD = new THREE.Vector3();
const qB = new THREE.Quaternion();
const outM = new THREE.Matrix4();

const turnTo = (from, to, by) => {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + THREE.MathUtils.clamp(d, -by, by);
};

/** `spots` lists { x, y, z, face?, crew?, deck, stroll? } in ship-local metres. */
export function createPassengers(spots) {
  const rnd = (() => {
    let s = 41220;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
  })();
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const group = new THREE.Group();
  group.name = 'people';

  const kindFor = (s) => {
    if (s.crew) return s.crew === 'officer' ? 'officer' : 'seaman';
    const steerage = s.deck === 'poop' || s.deck === 'aftWell' || s.deck === 'foreWell';
    const man = rnd() < 0.55;
    if (steerage) return man ? (rnd() < 0.8 ? 'cap' : 'gent') : rnd() < 0.6 ? 'shawl' : 'maid';
    return man ? (rnd() < 0.68 ? 'gent' : rnd() < 0.55 ? 'swell' : 'cap') : rnd() < 0.66 ? 'lady' : 'maid';
  };

  // Neighbours are never twins: the same model comes round again as late as possible
  const used = new Map(MODELS.map((m) => [m, 0]));
  const modelFor = (kind) => {
    const all = modelsOf(kind);
    const least = Math.min(...all.map((m) => used.get(m)));
    const m = pick(all.filter((q) => used.get(q) === least));
    used.set(m, least + 1);
    return m;
  };

  let pace = 1;
  const people = spots.map((s, id) => {
    if (s.pace !== 'same') pace = 0.95 + rnd() * 0.35;
    const kind = kindFor(s);
    const woman = kind === 'lady' || kind === 'maid' || kind === 'shawl';
    const seed = rnd();
    let stance = s.stance;
    if (!stance) {
      const r = rnd();
      stance = woman ? (r < 0.45 ? 'clasp' : r < 0.75 ? 'ease' : 'talk') : r < 0.3 ? 'behind' : r < 0.55 ? 'pockets' : r < 0.8 ? 'ease' : 'talk';
      if (kind === 'lady' && r > 0.93) stance = 'hat';
    }
    const child = !s.crew && !s.stroll && (kind === 'cap' || kind === 'maid') && rnd() < 0.2;
    const model = modelFor(child ? (woman ? 'girl' : 'boy') : kind);
    if (child && (stance === 'behind' || stance === 'talk')) stance = 'ease';
    return {
      id,
      kind,
      model,
      colours: dress(model, rnd),
      full: rnd(),
      woman,
      seed,
      stance,
      home: s,
      face0: s.face ?? rnd() * Math.PI * 2,
      child,
      height: 0.965 + rnd() * 0.07,
      girth: 0.98 + rnd() * 0.05,
      pace,
      stroll: s.stroll || null, // { x0, x1, start }
      body: makeBody({ hold: 0.6, slide: 0.42, bounce: 0.1, size: 1.2, lift: 0.9 }),
      face: 0,
      walk: 0,
      phase: rnd() * 6,
      grip: 0.62 + rnd() * 0.42 + (rnd() < 0.2 ? 0.5 : 0), // slope, rad, at which hands and feet give way
      plan: null,
      belt: 0,
      stride: strideOf(model.rig),
      up: new THREE.Vector3(0, 1, 0),
    };
  });

  const crowd = new Crowd(people);
  const material = crowd.material;
  group.add(crowd.group);

  /** Hands, elbows and back move toward a stance by the fraction k. */
  const setPose = (p, st, k) => {
    const { l, r } = p.pose;
    for (let j = 0; j < l.length; j++) {
      l[j] += (st.l[j] - l[j]) * k;
      r[j] += (st.r[j] - r[j]) * k;
    }
    p.pose.bow += ((st.bow || 0) - p.pose.bow) * k;
    p.talking = Boolean(st.gesture);
  };

  /** Where somebody is and how they hold themselves this frame. `away` hides them. */
  const store = (p, matrix, time, tumble = 0) => {
    p.shown = true;
    p.matrix.copy(matrix);
    const o = p.pose;
    o.walk = p.walk;
    o.phase = p.phase;
    o.tumble = tumble;
    enliven(p, o, time, { talking: p.talking && p.walk < 0.4, calm: p.belt ? 0.7 : 1 });
    if (p.belt !== p.beltShown) crowd.belt(p, (p.beltShown = p.belt));
  };
  const tilt = (p, x, z) => {
    p.pose.gx = x;
    p.pose.gz = z;
  };

  /** Upright figure at p facing `face`, with its spine along `up`. */
  const stand = (pos, up, faceDir, p, out) => {
    vY.copy(up);
    vZ.copy(faceDir).addScaledVector(vY, -faceDir.dot(vY)).normalize();
    vX.crossVectors(vY, vZ);
    mBasis.makeBasis(vX, vY, vZ);
    qB.setFromRotationMatrix(mBasis);
    vS.set(p.height * p.girth, p.height, p.height * p.girth);
    return out.compose(pos, qB, vS);
  };

  // --- At sea -----------------------------------------------------------------------------------------
  const settle = () => {
    for (const p of people) {
      const s = p.home;
      const b = p.body;
      b.mode = ABOARD;
      b.deck = DECKS[s.deck] || null;
      b.half = s.x >= DECKS.boatFwd.x0 ? 'bow' : 'stern';
      b.p.set(s.x, s.y, s.z);
      b.v.set(0, 0, 0);
      b.aboardQ = null;
      b.phase = p.seed * 20;
      b.spin = 0;
      p.face = p.face0;
      p.walk = 0;
      p.belt = 0;
      p.plan = null;
      p.slipping = false;
      p.hold = undefined;
      p.aboardBoat = false;
      p.up.set(0, 1, 0);
      setPose(p, STANCES[p.stance], 1);
    }
  };

  const strollAt = (p, time) => {
    const { x0, x1, start } = p.stroll;
    const len = x1 - x0;
    const u = ((((time * p.pace + start) / len) % 2) + 2) % 2; // out and back
    const back = u >= 1;
    const f = back ? 2 - u : u;
    p.body.p.x = x0 + f * len;
    // Slow down and turn about at each end
    const edge = Math.min(f, 1 - f) * len;
    p.walk = THREE.MathUtils.smoothstep(edge, 0.0, 0.5);
    const near = THREE.MathUtils.clamp(edge / 0.8, 0, 1);
    const ahead = back ? -Math.PI / 2 : Math.PI / 2;
    const out = f < 0.5 ? Math.PI / 2 : -Math.PI / 2;
    p.face = near >= 1 ? ahead : ahead + ((out === ahead ? -1 : 1) * (1 - near) * Math.PI) / 2;
    p.phase = (((time * p.pace + start) / p.stride) % 1) * Math.PI * 2;
  };

  const atSea = (time) => {
    for (const p of people) {
      if (p.stroll) strollAt(p, time);
      vZ.set(Math.sin(p.face), 0, Math.cos(p.face));
      tilt(p, 0, 0);
      store(p, stand(p.body.p, UP, vN.copy(vZ), p, outM), time);
    }
  };

  // --- The night of the 14th ------------------------------------------------------------------------------
  /** `boats` lists { x, side, board } : where each boat hangs and when it is lowered away. */
  const muster = (boats, times) => {
    settle();
    const rng = (() => {
      let s = 7717;
      return () => (s = (s * 48271) % 2147483647) / 2147483647;
    })();
    const left = new Set(people.filter((p) => p.home.deck === 'boatFwd' || p.home.deck === 'boatAft'));
    for (const boat of boats) {
      const near = [...left]
        .filter((p) => !p.home.crew && Math.sign(p.home.z) === boat.side)
        .sort((a, b) => Math.abs(a.home.x - boat.x) - (a.woman || a.child ? 14 : 0) - Math.abs(b.home.x - boat.x) + (b.woman || b.child ? 14 : 0));
      for (const p of near.slice(0, 7)) {
        left.delete(p);
        p.plan = { x: boat.x + (rng() - 0.5) * 4.6, z: boat.side * (11.35 + rng() * 0.3), at: Math.max(12, boat.board - 11 - rng() * 6), board: boat.board - rng() * 3.2, face: boat.side > 0 ? 0 : Math.PI };
      }
    }
    for (const p of people) {
      p.beltAt = p.home.crew ? 1e9 : 13 + rng() * 9;
      if (p.plan) continue;
      const d = p.home.deck;
      if (d === 'foreWell' || d === 'fore') p.plan = { x: d === 'fore' ? 98.6 : 77.3, z: p.home.z * 0.7, at: 13 + rng() * 5, leave: true, pace: 2 };
      else if (d === 'terrace') p.plan = { x: 62.8, z: Math.sign(p.home.z) * 4.5, at: 15 + rng() * 6, leave: true };
      else if (d === 'aftWell') p.plan = { x: -97.4, z: Math.sign(p.home.z) * (5 + rng() * 1.6), at: 26 + rng() * 14, climb: { x: -103 - rng() * 24, z: (rng() - 0.5) * 11 } };
      else if (d === 'aFwd' || d === 'aAft') p.plan = { x: Math.min(p.home.x, -30 - rng() * 36), z: p.home.z, at: 30 + rng() * 14 };
      else if (d === 'boatFwd' || d === 'boatAft') p.plan = { x: -62 - rng() * 12.5, z: Math.sign(p.home.z || 1) * (6 + rng() * 6), at: 34 + rng() * 14, pace: 1.7 };
      else if (d === 'poop') p.plan = { x: Math.max(-131, p.home.x - rng() * 14), z: p.home.z * (1 + rng() * 0.4), at: times.strain - 8 + rng() * 14 };
      else p.plan = { x: p.home.x, z: p.home.z * 0.72, at: 30 + rng() * 12, leave: true };
      // The poop narrows toward the taffrail: nobody makes for a spot out over the water
      const to = p.plan.climb || p.plan;
      const deck = p.plan.climb ? DECKS.poop : DECKS[d];
      if (deck) to.z = THREE.MathUtils.clamp(to.z, 0.35 - deck.half(to.x), deck.half(to.x) - 0.35);
    }
    holds.length = 0;
  };

  // Places along the rail already taken by somebody hanging on
  const holds = [];
  const findHold = (p) => {
    const b = p.body;
    const d = b.deck;
    if (!d || !d.rail) return null;
    const side = Math.sign(b.p.z) || (p.id % 2 ? 1 : -1);
    for (let k = 0; k < 14; k++) {
      const x = b.p.x + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.62;
      if (x < d.x0 + 0.4 || x > d.x1 - 0.4) continue;
      const z = side * (d.half(x) - 0.2);
      if (Math.abs(z - b.p.z) > 6 || holds.some((h) => h.d === d && Math.abs(h.x - x) < 0.6 && h.side === side)) continue;
      const hold = { d, x, z, side, tight: false };
      holds.push(hold);
      return hold;
    }
    return null;
  };

  const goes = (p, dt, tx, tz, pace) => {
    const b = p.body;
    const dx = tx - b.p.x;
    const dz = tz - b.p.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.12) {
      p.walk = Math.max(0, p.walk - dt * 4);
      return true;
    }
    const inner = b.deck && b.deck.inner ? b.deck.inner(b.p.x + Math.sign(dx) * 0.6) + 0.35 : 0;
    const v = Math.min(pace, d / dt);
    let nx = b.p.x + (dx / d) * v * dt;
    let nz = b.p.z + (dz / d) * v * dt;
    if (inner && Math.abs(nz) < inner && Math.abs(dx) > 0.5) {
      // Round the end of a deckhouse rather than through it
      nz = b.p.z + Math.sign(b.p.z || 1) * v * dt * 0.8;
      if (Math.abs(b.p.z) < inner - 0.3) nx = b.p.x;
    }
    if (b.deck && b.deck.rail) {
      const edge = b.deck.half(nx) - 0.15;
      nz = THREE.MathUtils.clamp(nz, -edge, edge);
    }
    p.face = turnTo(p.face, Math.atan2(nx - b.p.x, nz - b.p.z), dt * 5);
    b.p.x = nx;
    b.p.z = nz;
    p.phase += ((v * dt) / p.stride) * Math.PI * 2;
    p.walk = Math.min(1, p.walk + dt * 4);
    return false;
  };

  const step = (dt, env, t) => {
    for (const p of people) {
      const b = p.body;
      if (b.mode === GONE) continue;
      const f = env[b.half];
      const e = f.m.elements;
      if (b.mode !== ABOARD || p.slipping) {
        const was = b.mode;
        stepBody(b, dt, env, t);
        p.walk = 0;
        if (b.mode === AFLOAT) b.mode = GONE;
        if (was === ABOARD && b.mode === AIRBORNE) b.w.multiplyScalar(0.45);
        setPose(p, STANCES.cling, Math.min(1, dt * 5));
        continue;
      }
      if (t > p.beltAt) p.belt = 1;
      const plan = p.plan;
      const slope = Math.acos(THREE.MathUtils.clamp(e[5], -1, 1));
      let busy = false;
      if (plan && t > plan.at && !plan.done) {
        // Uphill is slower going
        const pace = (plan.pace || 1.35 + p.seed * 0.5) * (1 - Math.min(0.75, slope * 1.1));
        busy = true;
        if (goes(p, dt, plan.x, plan.z, pace)) {
          busy = false;
          if (plan.leave) {
            b.mode = GONE;
            continue;
          }
          if (plan.climb) {
            // Up the ladder from the well deck to the poop
            const top = DECKS.poop.y(-98.4);
            b.p.y += dt * 1.1;
            p.phase += dt * 5;
            p.walk = 0.6;
            p.face = turnTo(p.face, -Math.PI / 2, dt * 6);
            if (b.p.y >= top) {
              b.p.set(-98.6, top, b.p.z);
              b.deck = DECKS.poop;
              plan.x = plan.climb.x;
              plan.z = plan.climb.z;
              plan.climb = null;
            }
            busy = true;
          } else if (plan.board !== undefined) {
            p.face = turnTo(p.face, plan.face, dt * 3);
            if (t > plan.board) {
              b.mode = GONE;
              p.aboardBoat = true;
              continue;
            }
          } else plan.done = true;
        }
        if (b.deck && !(plan.climb && b.p.y > b.deck.y(b.p.x) + 0.05)) b.p.y = b.deck.y(b.p.x);
        if (b.p.x < DECKS.boatFwd.x0 && b.half === 'bow' && env.whole) {
          b.half = 'stern';
          if (b.deck && b.deck.join0) b.deck = b.deck.join0;
        }
      } else if (p.stroll && t < 12) {
        // Still out for an evening walk when the bell rings
        busy = !goes(p, dt, p.stroll.start % 2 > 1 ? p.stroll.x0 : p.stroll.x1, b.p.z, p.pace);
      } else p.walk = Math.max(0, p.walk - dt * 4);

      // Shoe leather on wet planks lets go at about thirty degrees; two hands on a rail last much longer
      const grip = p.hold && p.hold.tight ? p.grip + 0.5 : Math.min(p.grip, 0.48 + p.seed * 0.24);
      if (slope > grip && b.deck) {
        p.slipping = true;
        b.v.set(0, 0, 0);
        b.hold = 0.2;
        b.yaw = p.face;
        continue;
      }
      if (slope > 0.17 && !busy) {
        // Make for the rail while it can still be reached, and hang on to it; the rest brace themselves
        if (p.hold === undefined) p.hold = slope < 0.5 && t > 40 ? findHold(p) : null;
        const uphill = Math.atan2(e[1], e[9]);
        if (p.hold && !p.hold.tight) {
          p.hold.tight = goes(p, dt, p.hold.x, p.hold.z, 1.5 * (1 - Math.min(0.7, slope)));
          setPose(p, STANCES.brace, Math.min(1, dt * 3));
        } else if (p.hold) {
          const out = p.hold.side > 0 ? 0 : Math.PI;
          p.face = turnTo(p.face, turnTo(out, uphill, 0.35 + p.seed * 0.6), dt * 2.5);
          setPose(p, STANCES.hang, Math.min(1, dt * 3));
        } else {
          p.face = turnTo(p.face, uphill + (p.seed - 0.5) * 1.1, dt * 2);
          const st = p.seed > 0.5 ? STANCES.brace : STANCES.sway;
          setPose(p, st, Math.min(1, dt * 2.5 * THREE.MathUtils.smoothstep(slope, 0.15, 0.4)));
        }
      } else {
        const st = busy ? STANCES.ease : STANCES[p.stance];
        setPose(p, st, Math.min(1, dt * 4));
      }
    }
  };

  const showNight = (env, time) => {
    for (const p of people) {
      const b = p.body;
      if (b.mode === GONE) {
        p.shown = false;
        continue;
      }
      if (b.mode !== ABOARD) {
        vS.set(p.height * p.girth, p.height, p.height * p.girth);
        tilt(p, 0, 0);
        store(p, outM.compose(b.p, b.q, vS), time, 1);
        continue;
      }
      const f = env[b.half];
      vP.copy(b.p).applyMatrix4(f.m);
      vN.set(0, 1, 0).applyQuaternion(f.q);
      if (p.slipping) {
        // Sits back against the slope, feet first
        vZ.set(0, -1, 0).addScaledVector(vN, vN.y).normalize();
        p.up.copy(vN).multiplyScalar(0.45).addScaledVector(vZ, -0.9).normalize();
        tilt(p, 0, 0);
        store(p, stand(vP, p.up, vN.copy(vZ), p, outM), time, 0.55);
        continue;
      }
      // Leaning into the slope: spine stays near the true vertical, feet stay on the planks
      p.up.copy(vN).multiplyScalar(0.18).add(UP).normalize();
      vZ.set(Math.sin(p.face), 0, Math.cos(p.face)).applyQuaternion(f.q);
      vD.copy(vN); // the deck, before vN is used again
      stand(vP, p.up, vN.copy(vZ), p, outM);
      // Each foot finds the planks under it however they slope
      vD.applyQuaternion(qB.invert());
      tilt(p, THREE.MathUtils.clamp(vD.x / vD.y, -1.2, 1.2), THREE.MathUtils.clamp(vD.z / vD.y, -1.2, 1.2));
      store(p, outM, time);
    }
  };

  settle();
  atSea(0);

  return {
    group,
    people,
    material,
    atSea,
    /** Whose eyes the crowd is seen through: decides who is drawn and how finely. */
    seenBy(camera) {
      crowd.camera = camera;
    },
    /** Once a frame, after the camera has moved. */
    draw(time) {
      crowd.update(time);
    },
    muster,
    settle,
    step,
    show: showNight,
    letGo,
  };
}
