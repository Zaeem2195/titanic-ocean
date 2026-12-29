/**
 * Plays back the calculated sinking (see foundering.js) with everything that hangs on it: ice, boats,
 * people, falling funnels, wreckage, white water, light, sound and cameras. Nothing here decides how the
 * ship moves; it only shows where the calculation says she is, and lets loose things obey the same gravity.
 */
import * as THREE from 'three';
import { getWaveHeight } from './waves.js';
import { simulateFoundering, heightOf, ICE, T_IMPACT } from './foundering.js';
import { hullHalfWidth, keelY, deckY, HALF_L, BREAK_X_LINE } from './hullform.js';
import { createIceberg, createImpactIceChunks, createDebrisField } from './iceberg.js';
import { createLifeboats } from './lifeboats.js';
import { DECKS } from './decks.js';
import { ShipFrames, makeBody, stepBody, bodyMatrix, ABOARD } from './loose.js';

const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smoothstep = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);

// Eight of the boats are seen going away, forward ones first as on the night
const BOAT_START = [19.5, 21, 24.5, 26.5, 29.5, 31.5, 34.5, 36.5];
const BOARDING = 10.4; // from swinging out to the last person stepping in
const ROCKETS = [25.5, 32.5, 39.5, 46];
const STEP = 1 / 45;
const CATCH_UP = 1 / 20;

const Q = new THREE.Quaternion();
const Q2 = new THREE.Quaternion();
const E = new THREE.Euler();
const M1 = new THREE.Matrix4();
const M2 = new THREE.Matrix4();
const ONE = new THREE.Vector3(1, 1, 1);
const V = new THREE.Vector3();
const V2 = new THREE.Vector3();
const V3 = new THREE.Vector3();

/** Side view of the after half, used to find where the sea cuts across it. */
const STERN_OUTLINE = (() => {
  const pts = [];
  for (let x = BREAK_X_LINE; x >= -HALF_L; x -= 4) pts.push([x, keelY(x)]);
  pts.push([-HALF_L, keelY(-HALF_L)]);
  for (let x = -HALF_L; x <= BREAK_X_LINE; x += 4) pts.push([x, x > -76 ? 17 : deckY(x)]);
  pts.push([BREAK_X_LINE, 17]);
  return pts;
})();

export class SinkingController {
  constructor({ scene, shipData, effects, flareLight, lifeboatLight, audio = null, anisotropy = 8, onSunAuto }) {
    this.scene = scene;
    this.shipData = shipData;
    this.effects = effects;
    this.flareLight = flareLight;
    this.lifeboatLight = lifeboatLight;
    this.audio = audio;
    this.onSunAuto = onSunAuto;

    // Everything loose lives in one frame pinned to the sea where the berg was sighted
    this.field = new THREE.Group();
    this.field.visible = false;
    scene.add(this.field);
    this.iceberg = createIceberg(anisotropy);
    this.ice = createImpactIceChunks(this.iceberg.iceMat);
    const stations = shipData.launchableBoats.map((lb) => ({ bx: lb.bx, side: lb.side, scaleX: lb.scaleX }));
    this.boats = createLifeboats(stations, shipData.boatMat);
    this.debris = createDebrisField(shipData);
    this.field.add(this.iceberg.group, this.ice.group, this.boats.group, this.debris.group);
    this.funnelHolder = new THREE.Group();
    this.field.add(this.funnelHolder);
    this.chairs = shipData.looseChairSpecs.map((c, i) =>
      makeBody({ hold: 0.3 + ((i * 0.618) % 1) * 0.36, slide: 0.2 + ((i * 0.381) % 1) * 0.14, bounce: 0.2, size: 0.4, lift: 1.5, spin: ((i % 3) - 1) * 1.4, phase: i * 1.7, wander: 0.22, spec: c })
    );

    this.env = new ShipFrames();
    this.env.splash = (p, size, speed) => this._splash(p, Math.min(4, 0.05 * speed * speed * Math.max(0.3, size)), size, size);
    this.simTime = 0;
    this.seaState = 1;
    this.env.wave = (x, z) => (this.env.quiet ? 0 : getWaveHeight(this.originX + x, this.originZ + z, this.simTime, this.seaState));

    this.active = false;
    this.t = 0;
    this.originX = 0;
    this.originZ = 0;
    this.shake = 0;
    this.snapCamNext = false;
    this.savedSunDeg = 2.5;
    this.userOverrodeSun = false;
    this._lastAutoSunDeg = null;
    this.caption = '';
    this.phaseName = 'Idle';
    this.pose = { x: 0, z: 0, yaw: 0, bow: {}, stern: {} };
    this.foam = { x: 0, z: 0, sx: 14, sz: 14, churn: 0, push: 0 };
    this._sinkCenter = new THREE.Vector2();
    this._sinkSize = new THREE.Vector2();
    this._icebergPos2 = new THREE.Vector2();
    this._lamp = new THREE.Vector3();
    this._bowMark = new THREE.Vector3();
    this._shot = -1;
    this._done = new Set();
    this._drip = {};

    // The calculation takes about a second, so it runs off to one side while the scene loads
    this.rec = null;
    try {
      this.worker = new Worker(new URL('./founderingWorker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => {
        if (!this.rec) this._accept(e.data);
        this.worker.terminate();
        this.worker = null;
      };
      this.worker.onerror = () => {
        this.worker = null;
      };
      this.worker.postMessage(0);
    } catch {
      this.worker = null;
    }
  }

  // --- The recording -------------------------------------------------------------------------------------

  _accept(rec) {
    this.rec = rec;
    const when = (half, x, y, level = 0) => {
      for (let i = 0; i < rec.n; i++) if (heightOf({ y: rec[half].y[i], th: rec[half].th[i] }, x, y) < level) return i * rec.dt;
      return Infinity;
    };
    let scrapeEnd = T_IMPACT;
    for (let i = 0; i < rec.n; i++) if (rec.track.bite[i] > 0) scrapeEnd = i * rec.dt;
    this.ev = {
      ...rec.events,
      scrapeEnd,
      fore: when('bow', 116, deckY(116)),
      well: when('bow', 88, deckY(88) + 1),
      bridge: when('bow', 60, 17),
      dome: when('bow', 35, 20.4),
    };
  }

  get recording() {
    if (!this.rec) this._accept(simulateFoundering());
    return this.rec;
  }

  /** How far the eye has got used to the dark once the ship's own lamps are out, 0 to 1. */
  get darkness() {
    return this.active && this.rec ? smoothstep(this.ev.break - 1, this.ev.break + 5, this.t) : 0;
  }

  /** True once the stern stands clear of the sea on its own. */
  get sternUp() {
    return this.active && this.rec && this.t > this.ev.slam;
  }

  _read(t) {
    const r = this.recording;
    const f = clamp(t / r.dt, 0, r.n - 1.001);
    const i = Math.floor(f);
    const k = f - i;
    const at = (a) => a[i] + (a[i + 1] - a[i]) * k;
    const p = this.pose;
    const tr = r.track;
    p.i = i;
    p.x = at(tr.x) - at(tr.driftX);
    p.z = at(tr.z) - at(tr.driftZ);
    p.dx = at(tr.driftX);
    p.dz = at(tr.driftZ);
    p.yaw = at(tr.yaw);
    p.helm = at(tr.helm);
    p.prop = at(tr.prop);
    p.speed = at(tr.speed);
    p.bite = at(tr.bite);
    p.biteX = tr.biteX[i];
    p.inflow = at(r.inflow);
    p.whole = t < r.events.break;
    for (const h of ['bow', 'stern']) {
      const o = p[h];
      const s = r[h];
      o.x = at(s.x);
      o.y = at(s.y);
      o.th = at(s.th);
      o.roll = at(s.roll);
      o.vy = at(s.vy);
      o.yaw = s.yaw ? at(s.yaw) : 0;
    }
    const e = this.env;
    e.driftX = -(tr.driftX[i + 1] - tr.driftX[i]) / r.dt;
    e.driftZ = -(tr.driftZ[i + 1] - tr.driftZ[i]) / r.dt;
    e.whole = p.whole;
    return p;
  }

  /** Move both halves of the ship to where the recording has them at time t. */
  _place(t, dt) {
    const p = this._read(t);
    const e = this.env;
    e.dt = dt;
    // She still feels the swell, less and less as she fills
    const lively = 0.42 * (1 - 0.75 * smoothstep(20, 60, t));
    const lift = e.wave(p.x, p.z) * lively;
    const heel = (e.wave(p.x, p.z - 14) - e.wave(p.x, p.z + 14)) * 0.02 * lively;
    const groan = p.whole && t > this.ev.strain ? Math.sin(t * 31) * 0.0011 * Math.min(1, t - this.ev.strain) : 0;
    for (const h of ['bow', 'stern']) {
      const o = p[h];
      const f = e[h];
      f.was.copy(f.m);
      Q.setFromEuler(E.set(0, p.yaw, 0));
      V.set(o.x, 0, 0).applyQuaternion(Q);
      f.q.setFromEuler(E.set(o.roll + heel, p.yaw + o.yaw, o.th + groan, 'YZX'));
      f.m.compose(V.set(p.x + V.x, o.y + lift, p.z + V.z), f.q, ONE);
    }
    return p;
  }

  _applyToShip() {
    const s = this.shipData;
    const e = this.env;
    s.group.position.setFromMatrixPosition(e.stern.m);
    s.group.position.x += this.originX;
    s.group.position.z += this.originZ;
    s.group.quaternion.copy(e.stern.q);
    s.sternPivot.position.set(BREAK_X_LINE, 0, 0);
    s.sternPivot.quaternion.identity();
    M1.copy(e.stern.m).invert().multiply(e.bow.m).multiply(M2.makeTranslation(BREAK_X_LINE, 0, 0));
    M1.decompose(s.bowPivot.position, s.bowPivot.quaternion, V);
  }

  // --- Starting, stopping, jumping about -------------------------------------------------------------------

  start(shipPos, currentSunDeg = 2.5) {
    void this.recording;
    this.active = true;
    this.originX = shipPos.x;
    this.originZ = shipPos.z;
    this.savedSunDeg = currentSunDeg;
    this.userOverrodeSun = false;
    this._lastAutoSunDeg = null;
    this.shipData.resetStructure();
    this._rewind();
    this.snapCamNext = true;
    if (this.audio) this.audio.start();
  }

  /** Back to the moment the berg is sighted. */
  _rewind() {
    const s = this.shipData;
    this.t = 0;
    this.shake = 0;
    this._shot = -1;
    this._done.clear();
    this._drip = {};
    Object.assign(this.foam, { x: 0, z: 0, sx: 14, sz: 14, churn: 0, push: 0 });
    this.effects.resetSinkingEffects(this.flareLight);
    if (this.lifeboatLight) this.lifeboatLight.intensity = 0;
    this.field.visible = true;
    this.field.position.set(this.originX, 0, this.originZ);
    this.iceberg.group.visible = true;
    this.iceberg.group.position.set(ICE.x, 0, ICE.z);
    this.ice.reset();
    this.debris.reset();
    this.boats.reset(BOAT_START);
    s.passengers.muster(
      s.launchableBoats.map((lb, i) => ({ x: lb.bx, side: lb.side, board: BOAT_START[i] + BOARDING })),
      this.ev
    );
    this.field.add(s.passengers.group, s.looseChairs);
    for (const c of this.chairs) {
      c.mode = ABOARD;
      c.half = c.spec.x >= BREAK_X_LINE ? 'bow' : 'stern';
      c.deck = c.half === 'bow' ? DECKS.boatFwd : DECKS.boatAft;
      c.p.set(c.spec.x, c.spec.y, c.spec.z);
      c.v.set(0, 0, 0);
      c.w.set(0, 0, 0);
      c.yaw = c.spec.rotY;
    }
    s.funnelGroups.forEach((g) => (g.visible = true));
    for (let k = 0; k < 2; k++) this._place(0, STEP);
  }

  reset(sunEmissiveScale = 1.5) {
    this.active = false;
    this.t = 0;
    this.shake = 0;
    this.caption = '';
    this.phaseName = 'Idle';
    this.field.visible = false;
    this.ice.reset();
    this.debris.reset();
    this.boats.reset(null);
    if (this.lifeboatLight) this.lifeboatLight.intensity = 0;
    if (this.audio) {
      this.audio.setSteamVentLevel(0);
      this.audio.stop();
    }
    this.shipData.group.rotation.set(0, 0, 0);
    this.shipData.resetStructure();
    this.shipData.setPowerLevel(1.0, sunEmissiveScale, null);
    this.effects.resetSinkingEffects(this.flareLight);
    if (this.onSunAuto) this.onSunAuto(this.savedSunDeg, true);
  }

  shiftWorld(dx) {
    this.originX += dx;
    this.field.position.x += dx;
  }

  markUserSunOverride() {
    if (this.active) this.userOverrodeSun = true;
  }

  /** Jump to any moment. Everything loose is run through again from the start, unseen, to get there. */
  seek(targetTime) {
    if (!this.active) this.start(this.shipData.group.position, this.savedSunDeg);
    const goal = clamp(targetTime, 0, this.recording.duration + 60);
    this.shipData.resetStructure();
    this._rewind();
    this.env.quiet = true;
    while (this.t < goal - 1e-6) this._step(Math.min(CATCH_UP, goal - this.t));
    this.env.quiet = false;
    this.boats.settle(this.env);
    this.snapCamNext = true;
    this.shake = 0;
    for (const [key, time] of this._cues()) if (time <= goal) this._done.add(key);
    if (!this.userOverrodeSun && this.onSunAuto) {
      this._lastAutoSunDeg = lerp(this.savedSunDeg, -5.5, smoothstep(0, 11, goal));
      this.onSunAuto(this._lastAutoSunDeg, true);
    }
  }

  // --- One step of everything that moves ---------------------------------------------------------------------

  _step(dt) {
    this.t += dt;
    const { t, env } = this;
    const p = this._place(t, dt);
    this.iceberg.group.position.x = ICE.x - p.dx;
    this.iceberg.group.position.z = ICE.z - p.dz;

    if (p.bite > 0) this._shedIce(p, dt);
    this.ice.step(dt, env, t);
    this.boats.step(dt, env, t, p.yaw, (kind, pos) => this._splash(pos, 1.1, 4, 1.4, p.yaw));
    for (const c of this.chairs) stepBody(c, dt, env, t);
    this.shipData.passengers.step(dt, env, t);
    this._foamStep(p, dt);
    this.debris.step(dt, env, t, this.ev, this.foam);
  }

  _shedIce(p, dt) {
    this._drip.ice = (this._drip.ice || 0) + dt * (7 + 7 * Math.min(2, p.bite)) * (p.biteX > 60 ? 1 : 0.5);
    while (this._drip.ice >= 1) {
      this._drip.ice -= 1;
      const x = p.biteX + (Math.random() - 0.35) * 14;
      if (x > 131) continue;
      const deck = deckY(x);
      const high = x > 64 && Math.random() < 0.62;
      const y = high ? deck + 0.6 + Math.random() * 5.5 : 0.5 + Math.random() * 7;
      V.set(x, y, hullHalfWidth(x, Math.min(y, deck)) + (high ? -0.6 + Math.random() * 1.6 : 0.5 + Math.random())).applyMatrix4(this.env.bow.m);
      V2.set(0, 0, high ? -1 : 0.35).applyQuaternion(this.env.bow.q);
      this.ice.shed(V, V2, this.env.driftX, this.env.driftZ, high ? 0.8 : 1);
    }
  }

  /** Where the sea closes round the sinking hull, and how violently. */
  _foamStep(p, dt) {
    const f = this.foam;
    const { t, ev } = this;
    f.push = 0;
    if (t < ev.break) return;
    let lo = Infinity;
    let hi = -Infinity;
    let lx = 0;
    let n = 0;
    const s = p.stern;
    const c = Math.cos(s.th);
    const w = Math.sin(s.th);
    for (let k = 0; k < STERN_OUTLINE.length; k++) {
      const a = STERN_OUTLINE[k];
      const b = STERN_OUTLINE[(k + 1) % STERN_OUTLINE.length];
      const ya = s.y + a[0] * w + a[1] * c;
      const yb = s.y + b[0] * w + b[1] * c;
      if (ya > 0 === yb > 0) continue;
      const u = ya / (ya - yb);
      const ox = a[0] + (b[0] - a[0]) * u;
      const oy = a[1] + (b[1] - a[1]) * u;
      const x = s.x + ox * c - oy * w;
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
      lx += ox;
      n++;
    }
    const wide = n ? hullHalfWidth(lx / n, 3) : 6;
    let cx = n ? (lo + hi) / 2 : f.along;
    let sx = n ? Math.max(3, (hi - lo) / 2) : f.sx;
    let sz = n ? wide : f.sz;
    let strength = clamp(Math.abs(s.vy) * 0.15 + Math.min(1, p.inflow / 2600) * 0.45, 0.15, 1);
    if (t < ev.bowGone + 2) {
      // First the wound itself boils, where both halves stand open to the sea
      const k = 1 - smoothstep(ev.bowGone - 1.5, ev.bowGone + 2, t);
      const x = p.bow.x + BREAK_X_LINE * Math.cos(p.bow.th);
      cx = lerp(cx, x, k);
      sx = lerp(sx, 13, k);
      sz = lerp(sz, 14, k);
      strength = Math.max(strength, 0.85 * k * smoothstep(ev.break, ev.break + 2.5, t));
    }
    if (t > ev.gone) {
      strength = 0.8 * Math.exp(-(t - ev.gone) / 9) + 0.12 * Math.exp(-(t - ev.gone) / 60);
      sx = 8 + (t - ev.gone) * 0.9;
      sz = sx;
      f.push = Math.exp(-(t - ev.gone) / 6);
    }
    const fresh = f.along === undefined || t - dt < ev.break;
    const k = fresh ? 1 : 1 - Math.exp(-dt * 2.2);
    f.along = fresh ? cx : lerp(f.along, cx, k);
    f.sx = lerp(f.sx, sx, k);
    f.sz = lerp(f.sz, sz, k);
    f.churn += (strength - f.churn) * (1 - Math.exp(-dt * (strength > f.churn ? 1.6 : 0.5)));
    f.x = p.x + f.along * Math.cos(p.yaw);
    f.z = p.z - f.along * Math.sin(p.yaw);
  }

  // --- Moments that make a noise ---------------------------------------------------------------------------------

  _cues() {
    if (this._cueList && this._cueList.for === this.rec) return this._cueList;
    const { ev } = this;
    const list = [
      ['bell', 1.4, () => this.audio?.playTelegraphBell()],
      ['whistle', 2.2, () => this._whistle()],
      ['whistle2', 4.6, () => this._whistle()],
      ['impact', T_IMPACT, () => {
        this.shake = 0.9;
        this.audio?.playIceImpact();
      }],
      ['groan0', T_IMPACT + 2.5, () => this.audio?.playHullGroan(0.6)],
      ...ROCKETS.map((time, i) => [`rocket${i}`, time, () => {
        this._world(V.set(54, 21, i % 2 ? 11 : -11), 'bow', V2);
        this.effects.launchDistressRocket(V2, this.flareLight);
        this.audio?.playRocketLaunch();
      }]),
      ['dome', ev.dome, () => {
        this._world(V.set(35, 20, 0), 'bow', V2);
        V2.y = 0.2;
        this.effects.spawnBoil(V2, 4, 3, this.pose.yaw, 90, 2.2);
        this.audio?.playAirGeyser();
      }],
      ['groan', ev.strain, () => this.audio?.playHullGroan(1)],
      ['rivet1', ev.strain + 1.4, () => this.audio?.playRivetSnap()],
      ['rivet2', ev.strain + 3.2, () => {
        this.audio?.playRivetSnap();
        this.audio?.playHullGroan(1.1);
      }],
      ['break', ev.break, () => {
        this.shake = 1.4;
        this._world(V.set(BREAK_X_LINE, 10, 0), 'bow', V2);
        this.effects.spawnBreakSparks(V2);
        this.audio?.playHullBreak();
      }],
      ['slam', ev.slam, () => {
        this.shake = Math.max(this.shake, 1.0);
        // The stern has just dropped back level: water is thrown out all along both sides
        for (const x of [-40, -65, -90, -115]) {
          this._world(V.set(x, 0, 0), 'stern', V2);
          V2.y = 0.1;
          this.effects.spawnSplash(V2, 7, 13, hullHalfWidth(x, 1) + 1, this.pose.yaw);
        }
        this.audio?.playFunnelCollapse();
      }],
      ['plunge', ev.upright + 1, () => this.audio?.playFinalPlunge()],
      ['gone', ev.gone, () => this.audio?.playAirGeyser()],
      ...this.rec.funnels.flatMap((fu, i) =>
        fu
          ? [
              [`funnel${i}`, fu.start, () => {
                this._world(V.set(this.rec.funnel.x[i], 21, 0), i < 3 ? 'bow' : 'stern', V2);
                this.effects.spawnFunnelSootBurst(V2);
                this.effects.spawnGuyWireSnap(V2);
                this.audio?.playFunnelCollapse();
              }],
              [`funnelHit${i}`, fu.hit, () => this._funnelSplash(fu)],
            ]
          : []
      ),
    ];
    list.for = this.rec;
    this._cueList = list;
    return list;
  }

  _world(local, half, out) {
    out.copy(local).applyMatrix4(this.env[half].m);
    out.x += this.originX;
    out.z += this.originZ;
    return out;
  }

  _splash(p, height, rx, rz, yaw = 0) {
    if (this.env.quiet || height < 0.15) return;
    V3.set(p.x + this.originX, 0.05, p.z + this.originZ);
    this.effects.spawnSplash(V3, height, rx, rz, yaw);
  }

  _whistle() {
    this.audio?.playSteamWhistle();
    this.shipData.group.updateMatrixWorld(true);
    for (const wa of this.shipData.whistleAnchors || []) this.effects.spawnWhistleSteam(wa.getWorldPosition(V));
  }

  _funnelSplash(fu) {
    const i = Math.min(this.rec.n - 1, Math.round(fu.hit / this.rec.dt)) * 3;
    const L = this.rec.funnel.length;
    const reach = [fu.base[i] + (fu.axis[i] * L) / 2, fu.base[i + 2] + (fu.axis[i + 2] * L) / 2];
    const { yaw, x, z } = this.pose;
    V.set(x + reach[0] * Math.cos(yaw) + reach[1] * Math.sin(yaw), 0, z - reach[0] * Math.sin(yaw) + reach[1] * Math.cos(yaw));
    this._splash(V, clamp((fu.hitSpeed * fu.hitSpeed) / 28, 2.5, 13), L * 0.45, 3.4, yaw - Math.atan2(fu.axis[i + 2], fu.axis[i]));
    this.shake = Math.max(this.shake, 0.6);
  }

  _placeFunnels(t) {
    const s = this.shipData;
    const { rec, pose } = this;
    rec.funnels.forEach((fu, i) => {
      const g = s.funnelGroups[i];
      if (!fu || t < fu.start) return;
      s.funnelGuys[i].visible = false;
      if (g.parent !== this.funnelHolder) this.funnelHolder.add(g);
      const k = Math.min(rec.n - 1, Math.round(t / rec.dt));
      const k0 = Math.round(fu.start / rec.dt);
      const h = i < 3 ? rec.bow : rec.stern;
      const at = (a, j) => V.fromArray(a, j * 3);
      // Turn it by the least rotation that carries its axis from where it stood to where it points now
      const a0 = V2.copy(at(fu.axis, k0)).normalize();
      const a1 = at(fu.axis, k).normalize();
      Q.setFromUnitVectors(a0, a1);
      Q2.setFromEuler(E.set(h.roll[k0], h.yaw ? h.yaw[k0] : 0, h.th[k0] + rec.funnel.rake, 'YZX'));
      Q.multiply(Q2);
      Q2.setFromEuler(E.set(0, pose.yaw, 0));
      g.quaternion.copy(Q2).multiply(Q);
      at(fu.base, k).applyQuaternion(Q2);
      g.position.set(pose.x + V.x, V.y, pose.z + V.z);
      g.visible = t < fu.hide;
    });
  }

  _powerAt(t) {
    const out = this.ev.break - 0.9;
    const dim = out - 4.2;
    if (t < dim) return 1;
    if (t >= out) return 0;
    // Dynamos slow as the steam goes: the lamps redden, surge, and fail
    const f = (t - dim) / (out - dim);
    const pulse = Math.sin(t * 23) * 0.5 + 0.5;
    const drop = Math.sin(t * 9.7) * 0.5 + 0.5;
    const surge = f > 0.72 && f < 0.84 ? 0.5 : 0;
    return clamp((1 - f * 0.85) * (0.15 + 0.85 * pulse * drop) + surge * (1 - f), 0, 1);
  }

  /** Ship-relative x where the sea crosses the open deck, or null when no deck is awash. */
  _deckEdge(p) {
    let last = null;
    for (let x = 132; x >= -22; x -= 2) {
      const y = x > 76 ? deckY(x) : x > 66 ? 13.8 : 16.9;
      const h = heightOf(p.bow, x, y);
      if (h > 0) {
        if (last === null) return null;
        const at = x + 2 * (h / Math.max(0.01, h - last.h));
        return p.bow.x + at * Math.cos(p.bow.th) - y * Math.sin(p.bow.th);
      }
      last = { h };
    }
    return last ? -24 : null;
  }

  /**
   * Advance the sinking and return caption, camera, sea state and propeller speed for this frame.
   */
  update(dt, simTime, seaState, sunEmissiveScale, nightFactor = 0.0) {
    if (!this.active) return null;
    this.simTime = simTime;
    this.seaState = seaState;
    const s = this.shipData;
    const { ev, env } = this;

    const steps = Math.max(1, Math.ceil(dt / STEP));
    for (let k = 0; k < steps; k++) this._step(dt / steps);
    const t = this.t;
    const p = this.pose;
    this.shake = Math.max(0, this.shake - dt * 1.1);

    // Night falls quickly for the camera: 11:40 on a moonless evening
    if (!this.userOverrodeSun && this.onSunAuto && t <= 11.5) {
      const deg = lerp(this.savedSunDeg, -5.5, smoothstep(0, 11.0, t));
      if (this._lastAutoSunDeg === null || Math.abs(deg - this._lastAutoSunDeg) >= 0.25 || (t >= 11.0 && this._lastAutoSunDeg > -5.48)) {
        this._lastAutoSunDeg = deg;
        this.onSunAuto(deg, false);
      }
    }

    // The ship herself
    this._applyToShip();
    s.setRudderAngle(-p.helm * 0.6);
    s.setHullGashProgress(t < T_IMPACT ? 0 : smoothstep(T_IMPACT, T_IMPACT + 6, t));
    s.setForwardDomeIntact(t < ev.dome);
    this._placeFunnels(t);
    const broken = !p.whole;
    s.spanningRigging.visible = t < Math.min(ev.break, ev.funnels[0]);
    s.bowFracture.visible = s.sternFracture.visible = broken;
    if (broken) s.setFractureGlow(Math.max(0, 1 - smoothstep(ev.break, ev.break + 3, t)));
    s.setPowerLevel(this._powerAt(t), sunEmissiveScale, { bow: p.bow, stern: p.stern });
    const night = this.boats.boats;
    s.launchableBoats.forEach((lb, i) => s.setDavit(i, night[i].angle, night[i].state !== 'stowed'));
    s.group.updateMatrixWorld(true);

    for (const [key, time, run] of this._cues()) {
      if (t >= time && !this._done.has(key)) {
        this._done.add(key);
        run();
      }
    }

    // Everything loose
    this.iceberg.update(simTime, env.wave);
    this.ice.show(env);
    this.debris.show(env);
    this.boats.show(env, t);
    s.passengers.show(env, simTime);
    this.chairs.forEach((c, i) => s.setLooseChair(i, bodyMatrix(c, env, M1)));
    s.flushLooseChairs();

    if (this.lifeboatLight && this.boats.nearestLamp(this._lamp, V.set(p.x, 0, p.z))) {
      this.lifeboatLight.position.set(this._lamp.x + this.originX, this._lamp.y + 0.4, this._lamp.z + this.originZ);
      this.lifeboatLight.intensity = 14 * (0.35 + 0.65 * nightFactor);
    }

    const sea = this._whiteWater(p, dt, t);
    const steam = t >= 12 && t <= 30 ? smoothstep(12, 14, t) * (1 - smoothstep(25, 30, t)) : 0;
    this.audio?.setSteamVentLevel(steam);
    const lit = (i) => t < ev.funnels[i];
    this.effects.setEffectRates({
      foamRate: sea.wake * Math.min(1, Math.abs(p.prop) + 0.1),
      smokeIntensity: 1 - 0.75 * smoothstep(12, 40, t) - 0.25 * smoothstep(48, 58, t),
      steamBoost: 1 + steam * 8,
      funnel1Active: lit(0),
      funnelActive: [lit(0), lit(1), lit(2)],
      brokenShafts: [0, 1, 2, 3].map((i) => t >= ev.funnels[i] && t < ev.funnels[i] + 5),
      bowSmokeActive: t < ev.break,
      nightFactor,
      shipSpeed: p.speed,
      shipYaw: p.yaw,
      shipCourse: null,
      blowOff: 0,
      whistle: 0,
      wash: null,
      churnOrigin: V.set(this._sinkCenter.x, 0, this._sinkCenter.y).clone(),
      churnRX: this._sinkSize.x,
      churnRZ: this._sinkSize.y,
      churnYaw: p.yaw,
      churnRate: this.foam.churn,
    });

    const actionCam = this._camera(t, p);
    actionCam.shake = this.shake;
    actionCam.snap = this.snapCamNext || actionCam.snap;
    this.snapCamNext = false;
    const flare = this.effects.getFlareState();
    this._icebergPos2.set(this.originX + this.iceberg.group.position.x, this.originZ + this.iceberg.group.position.z);

    return {
      caption: this.caption,
      phaseName: this.phaseName,
      propSpeed: p.prop,
      actionCam,
      oceanState: {
        wakeStrength: sea.wake,
        hullMaskStrength: 1 - smoothstep(ev.break - 0.5, ev.break + 3.5, t),
        sinkCenter: this._sinkCenter,
        sinkSize: this._sinkSize,
        sinkChurn: this.foam.churn,
        sinkBoil: smoothstep(ev.gone - 0.5, ev.gone + 3, t),
        icebergPos: this._icebergPos2,
        icebergActive: 1.0,
        nightFactor,
        boats: this.boats.afloat(this.originX, this.originZ),
        flarePos: flare.pos,
        flareIntensity: flare.intensity,
        shipYaw: p.yaw,
        floodActive: sea.flood,
        waterlineX: sea.edge,
        floodWidth: 6,
        plungeRingTime: t >= ev.gone ? t - ev.gone : -1.0,
      },
    };
  }

  /** Spray and froth, all of it driven by what the hull is doing to the water. */
  _whiteWater(p, dt, t) {
    const { ev, env, effects, foam } = this;
    const out = { wake: 0, flood: 0, edge: 135 };
    out.wake = clamp((p.speed / 11) ** 1.5, 0, 1) * (1 - smoothstep(18, 26, t));
    const drip = (name, rate, run) => {
      this._drip[name] = (this._drip[name] || 0) + rate * dt;
      for (let k = 0; this._drip[name] >= 1 && k < 12; k++) {
        this._drip[name] -= 1;
        run();
      }
    };

    if (p.bite > 0) {
      this.shake = Math.max(this.shake, 0.28 * smoothstep(0, 1, p.bite));
      drip('scrape', 9, () => {
        this._world(V.set(p.biteX + (Math.random() - 0.5) * 10, 1.4, hullHalfWidth(p.biteX, 1) + 0.4), 'bow', V2);
        effects.spawnScrapeSpray(V2, 1);
      });
    }

    // The line where the sea climbs the deck: busy only while it is moving
    const edge = p.whole || t < ev.bowGone ? this._deckEdge(p) : null;
    if (edge !== null) {
      const pace = this._edgeWas === undefined || this._edgeWas === null ? 0 : Math.abs(edge - this._edgeWas) / Math.max(dt, 1e-3);
      this._edgePace = lerp(this._edgePace || 0, Math.min(6, pace), 1 - Math.exp(-dt * 1.5));
      const busy = smoothstep(0.15, 3, this._edgePace);
      out.edge = edge - p.stern.x;
      out.flood = (0.3 + 0.7 * busy) * (1 - smoothstep(ev.break, ev.break + 2.5, t));
      drip('awash', 4 + 16 * busy, () => {
        const half = Math.max(2, hullHalfWidth(clamp(edge, -20, 130), 5));
        const lx = edge + (Math.random() - 0.5) * 5;
        const lz = (Math.random() - 0.5) * 2 * half;
        V2.set(this.originX + p.x + lx * Math.cos(p.yaw) + lz * Math.sin(p.yaw), 0.15, this.originZ + p.z - lx * Math.sin(p.yaw) + lz * Math.cos(p.yaw));
        effects.spawnBoil(V2, 2.5, 2, p.yaw, 3, 0.25 + 0.5 * busy);
      });
    }
    this._edgeWas = edge;

    if (t > ev.break) {
      const yaw = p.yaw;
      // Air bellowing out of the torn ends and hatches as they fill
      // Trunks and wells going under, one after another, blow off as fast as she drops
      const gale = clamp(Math.max(p.inflow / 1800, t > ev.slam + 6 ? Math.abs(p.stern.vy) * 0.17 : 0), 0, 1.4);
      const live = t < ev.gone + 1 ? 1 : Math.exp(-(t - ev.gone - 1) / 5);
      drip('boil', (4 + 34 * gale) * live, () => {
        V.set(this.originX + foam.x, env.wave(foam.x, foam.z), this.originZ + foam.z);
        effects.spawnBoil(V, foam.sx * 1.05, foam.sz * 1.1, yaw, 4, 0.4 + 0.9 * gale);
      });
      // The bow, already out of sight, keeps sending up its air a little ahead of the stern
      if (t < ev.bowGone) this._bowMark.set(p.x + (p.bow.x + 10) * Math.cos(yaw), 0, p.z - (p.bow.x + 10) * Math.sin(yaw));
      else if (t < ev.bowGone + 9) {
        const fade = 1 - (t - ev.bowGone) / 9;
        drip('bowAir', 12 * fade, () => {
          V.set(this.originX + this._bowMark.x, 0.1, this.originZ + this._bowMark.z);
          effects.spawnBoil(V, 14, 8, yaw, 3, 0.5 + fade * 0.8);
        });
      }
      this._sinkCenter.set(this.originX + foam.x, this.originZ + foam.z);
      this._sinkSize.set(foam.sx, foam.sz);
    }
    return out;
  }

  // --- Cameras ------------------------------------------------------------------------------------------------------

  /**
   * Shots are cut to what the ship is doing, not to a clock, and follow the calculated position of
   * whichever part matters.
   */
  _camera(t, p) {
    const { ev } = this;
    const cy = Math.cos(p.yaw);
    const sy = Math.sin(p.yaw);
    // Points relative to the ship's place on the water, ignoring how she is leaning
    const at = (lx, y, lz) => new THREE.Vector3(this.originX + p.x + lx * cy + lz * sy, y, this.originZ + p.z - lx * sy + lz * cy);
    const on = (half, x, y, z) => this._world(V.set(x, y, z), half, new THREE.Vector3());
    const berg = this.iceberg.group.position;
    const shots = [
      [0, 'Iceberg Sighted', '11:40 PM · ICEBERG RIGHT AHEAD'],
      [8.0, 'Collision', '11:40 PM · STRUCK ON THE STARBOARD BOW'],
      [12.2, 'Ice on Deck', '11:40 PM · ICE ON THE FORWARD DECKS'],
      [16.6, 'Falling Astern', '11:50 PM · ENGINES STOPPED · STEAM BLOWING OFF'],
      [23, 'Lifeboats', '12:45 AM · FIRST BOATS LOWERED'],
      [32.2, 'Distress Rockets', '1:15 AM · DISTRESS ROCKETS · FORECASTLE AWASH'],
      [40.5, 'Boat Deck', '1:50 AM · THE LAST BOATS AWAY'],
      [ev.funnels[0] - 3.5, 'Forward Funnel', '2:15 AM · THE BRIDGE GOES UNDER'],
      [ev.break - 6.2, 'Break-Up', t < ev.break ? '2:17 AM · THE LIGHTS FAIL' : '2:18 AM · THE HULL BREAKS'],
      [ev.slam + 4.2, 'The Stern Rises', '2:19 AM · THE STERN STANDS ON END'],
      [ev.upright - 1.2, 'Final Plunge', '2:20 AM · FINAL PLUNGE'],
      [ev.gone + 3.5, 'Aftermath', '15 APRIL 1912 · R.M.S. TITANIC'],
    ];
    let k = 0;
    while (k < shots.length - 1 && t >= shots[k + 1][0]) k++;
    const cut = k !== this._shot;
    this._shot = k;
    this.phaseName = shots[k][1];
    this.caption = shots[k][2];
    const from = shots[k][0];
    const to = k < shots.length - 1 ? shots[k + 1][0] : from + 18;
    const f = clamp((t - from) / (to - from), 0, 1);
    const ease = f * f * (3 - 2 * f);
    let cam;
    switch (k) {
      case 0: // low off the port bow, ship and berg closing
        cam = { pos: at(lerp(176, 196, f), lerp(15, 12, f), lerp(-70, -52, f)), lookAt: at(118, 11, 0).lerp(new THREE.Vector3(this.originX + berg.x - 8, 13, this.originZ + berg.z - 6), lerp(0.3, 0.42, f)), fov: 43 };
        break;
      case 1: // the bow rides along the ice
        cam = { pos: at(lerp(184, 168, f), lerp(14, 18, f), lerp(-44, -38, f)), lookAt: at(lerp(112, 100, f), 9, 8), fov: 38 };
        break;
      case 2: // standing on the forecastle
        cam = { pos: on('bow', lerp(101.5, 103, f), deckY(102) + 2.1, -7.4), lookAt: on('bow', lerp(120, 104, ease), deckY(110) + 1.8, 9.5), fov: 56 };
        break;
      case 3: // from high on the port quarter, the berg sliding away
        cam = { pos: at(lerp(-60, -92, f), lerp(42, 34, f), lerp(-128, -110, f)), lookAt: at(18, 12, 6), fov: 44 };
        break;
      case 4: // close under the port side as the boats come down
        cam = { pos: at(lerp(78, 66, f), lerp(8, 6, f), lerp(-46, -52, f)), lookAt: at(lerp(50, 46, f), lerp(15, 8, ease), -14), fov: 46 };
        break;
      case 5: // wide on the port bow
        cam = { pos: at(lerp(176, 150, f), lerp(16, 20, f), lerp(-112, -128, f)), lookAt: at(28, lerp(17, 22, f), 0), fov: 44 };
        break;
      case 6: // among the people on the boat deck, looking down the slope to the sea
        cam = { pos: on('bow', lerp(-14, -11, f), 16.92 + 2.6, -10.4), lookAt: on('bow', 40, 16.92 + 0.8, -8.2), fov: 54 };
        break;
      case 7: // the forward funnel, seen from the side it falls to
        cam = { pos: at(lerp(112, 100, f), lerp(13, 16, f), lerp(-92, -100, f)), lookAt: at(38, 11, -6), fov: 43 };
        break;
      case 8: { // broadside for the break
        const wound = on('stern', BREAK_X_LINE, 8, 0);
        cam = { pos: at(lerp(-62, -50, f), lerp(17, 12, f), lerp(-168, -150, f)), lookAt: at(-34, 11, 0).lerp(wound.setY(clamp(wound.y, 4, 16)), 0.4), fov: 44 };
        break;
      }
      case 9: { // close to the water on the port quarter, screws clear overhead
        const mid = on('stern', -88, 4, 0);
        cam = { pos: at(p.stern.x + lerp(-168, -142, f), lerp(6, 5, f), lerp(-104, -92, f)), lookAt: mid.setY(clamp(mid.y, 8, 40)), fov: lerp(44, 48, f) };
        break;
      }
      case 10: { // she stands, then goes
        const x = this.foam.along ?? -60;
        const top = clamp(heightOf(p.stern, -HALF_L, 6), 0, 70);
        cam = { pos: at(x + lerp(-62, -58, f), lerp(6, 10, f), lerp(-92, -76, f)), lookAt: at(x, lerp(1.5, top * 0.5, smoothstep(0, 20, top)), 0), fov: 41 };
        break;
      }
      default: {
        const x = this.foam.along ?? -60;
        cam = { pos: at(x - 58 + ease * 14, lerp(10, 34, ease), -78 - ease * 40), lookAt: at(x + 4, 1, lerp(0, -8, ease)), fov: 44 };
      }
    }
    cam.snap = cut;
    return cam;
  }
}
