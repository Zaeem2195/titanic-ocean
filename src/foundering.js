/**
 * How the ship founders, worked out from first principles rather than drawn by hand.
 *
 * The hull is cut into a few hundred blocks taken from the real hull lines. Every step adds up the
 * buoyancy of each block under water, the weight of steel, machinery and flood water, and the drag of the
 * sea, then moves the ship accordingly. Sea water enters through the ice damage, fills sixteen
 * watertight compartments and spills over the top of each bulkhead into the next. When the raised stern
 * bends the hull past its strength it breaks, and from there two separate bodies float, flood and sink.
 *
 * Only the leaking is time-lapsed (two hours forty in under a minute). Every fall, roll, bob and
 * plunge runs at true speed under true gravity.
 *
 * Ship-local metres: +x toward the bow, y above the waterline. Tonnes, metres, seconds, kilonewtons.
 */
import { HALF_L, hullHalfWidth, keelY, sheerY } from './hullform.js';

export const G = 9.81;
const RHO = 1.025;
const BREAK = -22;
const KEEL = -10.5;
const RATE = 60; // stored poses per second
const SUB = 4; // physics steps between them
const DURATION = 116;

export const T_IMPACT = 8.5;

/** Compartment boundaries, bow to stern. The break runs down one of them. */
const WALLS = [HALF_L, 121, 107, 93, 79, 63, 46, 29, 12, -5, BREAK, -42, -60, -78, -97, -115, -HALF_L];
/** Height of each bulkhead above the waterline: the fatal flaw was that these stopped so low. */
const WALL_TOP = [0, 6.2, 6.2, 3.2, 3.2, 3.2, 3.2, 3.2, 3.2, 3.2, 3.2, 5.6, 5.6, 5.6, 6.0, 6.0, 0];
/** Ice damage: opened area (m2) per compartment, all in the first six. */
const BREACH = [0.06, 0.28, 0.32, 0.32, 0.3, 0.11];
const PERMEABILITY = 0.84; // share of the space that water can fill
const HOUSE_LIFT = 0.1; // deckhouses leak almost at once, so give little lift

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

function buildHull() {
  const NX = 66;
  const NY = 11;
  const dx = (2 * HALF_L) / NX;
  const slices = [];
  let displaced = 0;
  let momentX = 0;
  for (let i = 0; i < NX; i++) {
    const x = -HALF_L + (i + 0.5) * dx;
    const k = keelY(x);
    const top = sheerY(x);
    const dy = (top - k) / NY;
    let comp = 0;
    while (comp < WALLS.length - 2 && x < WALLS[comp + 1]) comp++;
    const cells = [];
    let vol0 = 0;
    for (let j = 0; j < NY; j++) {
      const y = k + (j + 0.5) * dy;
      const vol = 2 * hullHalfWidth(x, y) * dx * dy;
      cells.push({ x, y, dx, dy, vol, lift: 1 });
      vol0 += vol * clamp(0.5 - y / dy, 0, 1);
    }
    if (x > -78 && x < 72) cells.push({ x, y: 14, dx, dy: 5.8, vol: 24 * dx * 5.8, lift: HOUSE_LIFT, house: true });
    displaced += vol0;
    momentX += vol0 * x;
    slices.push({ x, comp, cells, vol0, beam: hullHalfWidth(x, -3), dx });
  }

  // Share the weight out: hull steel follows the hull's own fullness, with boilers and engines lumped
  // where they stood, then trimmed so the ship floats level exactly as drawn.
  const total = displaced * RHO;
  const lcb = momentX / displaced;
  let raw = 0;
  for (const s of slices) {
    const machinery = s.x > -62 && s.x < -24 ? 1.75 : s.x > -20 && s.x < 78 ? 1.05 : 0.45;
    s.mass = 0.55 * s.vol0 * RHO + 0.45 * (total / NX) * machinery;
    s.massY = -0.4 - 3.4 * (machinery > 1 ? 0.5 * (machinery - 0.6) : 0);
    raw += s.mass;
  }
  for (const s of slices) s.mass *= total / raw;
  let mx = 0;
  let mxx = 0;
  for (const s of slices) {
    mx += s.mass * s.x;
    mxx += s.mass * s.x * s.x;
  }
  // m' = m (1 + a + b x) keeps the total and moves the centre of weight over the centre of lift
  const M = total;
  const det = M * mxx - mx * mx;
  const b = (M * lcb * M - mx * M) / det;
  const a = (-b * mx) / M;
  for (const s of slices) s.mass *= 1 + a + b * s.x;
  return { slices, total };
}

/** One floating piece of ship: all of it, or either half. */
class Body {
  constructor(slices, comps) {
    this.slices = slices;
    this.comps = comps;
    let m = 0;
    let cx = 0;
    let cy = 0;
    for (const s of slices) {
      m += s.mass;
      cx += s.mass * s.x;
      cy += s.mass * s.massY;
    }
    this.dry = m;
    this.cx = cx / m;
    this.cy = cy / m;
    this.dryI = 0;
    for (const s of slices) this.dryI += s.mass * ((s.x - this.cx) ** 2 + (s.massY - this.cy) ** 2 + 70);
    this.X = this.cx;
    this.Y = this.cy;
    this.th = 0;
    this.vx = 0;
    this.vy = 0;
    this.w = 0;
    this.roll = 0;
    this.rollV = 0;
    this.fx = this.fy = this.tq = 0;
    this.torn = 0; // flat broken face, pushes water ahead of it
  }

  worldY(x, y) {
    return this.Y + (x - this.cx) * Math.sin(this.th) + (y - this.cy) * Math.cos(this.th);
  }

  worldX(x, y) {
    return this.X + (x - this.cx) * Math.cos(this.th) - (y - this.cy) * Math.sin(this.th);
  }

  /** Where the drawn model's own origin sits. */
  origin() {
    return [this.worldX(0, 0), this.worldY(0, 0)];
  }

  velocityAt(x, y) {
    const rx = this.worldX(x, y) - this.X;
    const ry = this.worldY(x, y) - this.Y;
    return [this.vx - this.w * ry, this.vy + this.w * rx];
  }

  addForce(x, y, fx, fy) {
    this.fx += fx;
    this.fy += fy;
    this.tq += (x - this.X) * fy - (y - this.Y) * fx;
  }

  step(dt, comps, bendAt = null) {
    const s = Math.sin(this.th);
    const c = Math.cos(this.th);
    const as = Math.abs(s);
    const ac = Math.abs(c);
    let mass = this.dry;
    let inertia = this.dryI;
    let wetVol = 0;
    let allVol = 0;
    let fx = this.fx;
    let fy = this.fy - this.dry * G;
    let tq = this.tq;
    this.fx = this.fy = this.tq = 0;
    let bend = 0;

    for (const sl of this.slices) {
      const co = comps[sl.comp];
      let wet = 0;
      let vol = 0;
      let sliceF = -sl.mass * G;
      for (const q of sl.cells) {
        const rx = (q.x - this.cx) * c - (q.y - this.cy) * s;
        const wy = this.Y + (q.x - this.cx) * s + (q.y - this.cy) * c;
        const h = q.dy * ac + q.dx * as;
        const sub = clamp(0.5 - wy / h, 0, 1);
        let f = sub * q.vol * q.lift * RHO * G;
        if (!q.house) {
          wet += sub * q.vol;
          vol += q.vol;
          const fill = clamp((co.level - wy) / h + 0.5, 0, 1);
          if (fill > 0 && co.vol > 0) {
            const wm = fill * q.vol * PERMEABILITY * RHO;
            f -= wm * G;
            mass += wm;
            inertia += wm * (rx * rx + (wy - this.Y) * (wy - this.Y));
          }
        }
        fy += f;
        tq += rx * f;
        sliceF += f;
      }
      if (bendAt !== null && sl.x < bendAt) bend += (sl.x - bendAt) * c * sliceF;
      wetVol += wet;
      allVol += vol;

      // Water resists the hull moving sideways through it far more than along its length
      const share = vol > 0 ? wet / vol : 0;
      if (share > 0.001) {
        const rx = (sl.x - this.cx) * c;
        const ry = (sl.x - this.cx) * s;
        const ux = this.vx - this.w * ry;
        const uy = this.vy + this.w * rx;
        const vn = -ux * s + uy * c;
        const va = ux * c + uy * s;
        const nearTop = 1 - smooth(6, 34, -(this.Y + ry));
        const drag = 0.5 * RHO * 1.15 * 2 * sl.beam * sl.dx * share * vn * Math.abs(vn) + 0.62 * nearTop * share * vol * RHO * vn;
        const skin = 0.5 * RHO * 0.012 * (2 * sl.beam + 20) * sl.dx * share * va * Math.abs(va);
        const dfx = drag * s - skin * c;
        const dfy = -drag * c - skin * s;
        fx += dfx;
        fy += dfy;
        tq += rx * dfy - ry * dfx;
      }
    }

    const wetShare = wetVol / allVol;
    const va = this.vx * c + this.vy * s;
    if (this.torn > 0) {
      const face = 0.5 * RHO * 0.85 * this.torn * smooth(0, 0.4, wetShare) * va * Math.abs(va);
      fx -= face * c;
      fy -= face * s;
    }

    // Water dragged along with the hull makes it slower to respond, broadside most of all
    const along = fx * c + fy * s;
    const across = -fx * s + fy * c;
    const pushed = wetVol * RHO;
    const aa = along / (mass + 0.07 * pushed);
    const an = across / (mass + 0.85 * pushed);
    this.vx += (aa * c - an * s) * dt;
    this.vy += (aa * s + an * c) * dt;
    this.w += (tq / (inertia * (1 + 0.7 * wetShare))) * dt;
    this.X += this.vx * dt;
    this.Y += this.vy * dt;
    this.th += this.w * dt;
    this.wetShare = wetShare;
    this.mass = mass;
    this.bend = bend / 1e6;
  }
}

/** Water level inside a compartment, given how much is in it and how the ship is leaning. */
function settleLevel(co, body) {
  if (co.vol <= 0) {
    co.level = -1e4;
    return;
  }
  const s = Math.sin(body.th);
  const c = Math.cos(body.th);
  const as = Math.abs(s);
  const ac = Math.abs(c);
  const cells = co.cells;
  let lo = 1e9;
  let hi = -1e9;
  for (const q of cells) {
    q.wy = body.Y + (q.x - body.cx) * s + (q.y - body.cy) * c;
    q.h = q.dy * ac + q.dx * as;
    lo = Math.min(lo, q.wy - q.h);
    hi = Math.max(hi, q.wy + q.h);
  }
  let level = clamp(co.level, lo, hi);
  for (let k = 0; k < 14; k++) {
    let v = 0;
    let dv = 0;
    for (const q of cells) {
      const f = (level - q.wy) / q.h + 0.5;
      if (f <= 0) continue;
      if (f >= 1) v += q.vol;
      else {
        v += q.vol * f;
        dv += q.vol / q.h;
      }
    }
    const err = v * PERMEABILITY - co.vol;
    if (Math.abs(err) < 0.5) break;
    if (err > 0) hi = level;
    else lo = level;
    const next = dv > 0 ? level - err / (dv * PERMEABILITY) : (lo + hi) / 2;
    level = next > lo && next < hi ? next : (lo + hi) / 2;
  }
  co.level = level;
}

const orifice = (area, head) => 0.6 * area * Math.sqrt(2 * G * Math.abs(head)) * Math.sign(head);

/** The iceberg, relative to where the ship is when it is sighted, and the outline of the side she meets. */
export const ICE = { x: 238.5, z: 14.2 };
const ICE_EDGE = [-11, -10.8, -10.9, -16.5, -18.9, -17.7, -22.1, -22.1, -27.3, -27.8, -27.1, -25.1, -25.7, -17, -13.8, -7.5, 0];

function iceEdge(x) {
  const k = (x + 48) / 6;
  if (k < 0 || k > 16) return 1e6;
  const i = Math.min(15, Math.floor(k));
  return ICE.z + ICE_EDGE[i] + (ICE_EDGE[i + 1] - ICE_EDGE[i]) * (k - i);
}

/** Heading, speed and track of the ship from the first helm order until she lies stopped. */
function steer(n, dt) {
  const track = { x: new Float32Array(n), z: new Float32Array(n), yaw: new Float32Array(n), u: new Float32Array(n), helm: new Float32Array(n), prop: new Float32Array(n), bite: new Float32Array(n), biteX: new Float32Array(n), driftX: new Float32Array(n), driftZ: new Float32Array(n), speed: new Float32Array(n) };
  let x = 0;
  let z = 0;
  let yaw = 0;
  let course = 0;
  let r = 0;
  let u = 11;
  let helm = 0;
  let prop = 1;
  let shove = 0; // sideways speed given to her by the ice
  let driftX = 0;
  let driftZ = 0;
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    // Hard over to swing the bow clear, then back the other way to swing the stern clear
    const order = t < 1.6 ? 0 : t < 8.9 ? 1 : t < 19 ? -1 : 0;
    helm += clamp(order - helm, -dt * 0.9, dt * 0.9);
    // Full astern, then slow ahead for a while to see what she would do, then stopped for good
    const engines = t < 3.4 ? 1 : t < 13 ? -0.75 : t < 16 ? 0 : t < 30 ? 0.5 : 0;
    prop += clamp(engines - prop, -dt * 0.6, dt * 0.6);
    // Rudder force falls with the square of speed
    const bite = (u / 11) * Math.abs(u / 11);
    r += ((helm * 0.024 * bite - r) / 6.5) * dt;
    // Ice against the plating: it cannot be moved, so the ship is
    let push = 0;
    let turn = 0;
    let deepest = 0;
    let where = 0;
    if (t > 6 && t < 60) {
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      for (let lx = -132; lx <= 133; lx += 5) {
        const half = hullHalfWidth(lx, 2);
        const bite_ = z - lx * sy + half * cy - iceEdge(x + lx * cy + half * sy - ICE.x);
        if (bite_ <= 0) continue;
        push += bite_;
        turn += bite_ * lx;
        if (bite_ > deepest) {
          deepest = bite_;
          where = lx;
        }
      }
    }
    shove += (-0.045 * push - shove / 14) * dt;
    r += ((0.045 * turn) / 6500) * dt;
    z += shove * dt;
    track.bite[i] = deepest;
    track.biteX[i] = where;
    const scrape = Math.min(0.25, push * 0.02);
    // Full-ahead thrust just balances drag at sea speed
    const ploughing = 1 + 5 * smooth(28, 50, t); // forecastle under, and no longer a ship's shape to the sea
    u += (0.1 * Math.min(prop, 0) * (0.6 + 0.4 * bite) + 0.052 * (Math.max(prop, 0) - ploughing * (0.6 * bite + 0.4 * (u / 11))) - scrape) * dt;
    // Hours, not seconds, go by from here on: what way she has left dies away with them
    u = Math.max(0, u * (1 - 0.2 * smooth(30, 50, t) * dt));
    yaw += r * dt;
    course += ((yaw - course) / 5.5) * dt;
    x += u * Math.cos(course) * dt;
    z -= u * Math.sin(course) * dt;
    // She soon loses way. From here two hours go by in under a minute, and in that time the current
    // carries the berg off astern: `drift` is that movement, taken out of both ship and ice.
    const lapse = 0.96 * smooth(12.5, 21, t);
    const along = u * lapse;
    driftX += along * Math.cos(course) * dt;
    driftZ += (-along * Math.sin(course) + shove * lapse) * dt;
    track.driftX[i] = driftX;
    track.driftZ[i] = driftZ;
    track.speed[i] = u - along;
    track.x[i] = x;
    track.z[i] = z;
    track.yaw[i] = yaw;
    track.u[i] = u;
    track.helm[i] = helm;
    track.prop[i] = prop;
  }
  return track;
}

const FUNNEL_X = [50, 20, -10, -40];
const FUNNEL_BASE = 17.12;
const FUNNEL_LEN = 21;
const FUNNEL_RAKE = 0.12;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const unit = (a) => mul(a, 1 / Math.max(1e-9, Math.hypot(a[0], a[1], a[2])));

/** Ship axes (forward, up, starboard) for a pose, in a frame that travels along the ship's heading. */
export function axes(th, roll, yaw = 0) {
  const c = Math.cos(th);
  const s = Math.sin(th);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const turn = ([x, y, z]) => [x * Math.cos(yaw) + z * Math.sin(yaw), y, -x * Math.sin(yaw) + z * Math.cos(yaw)];
  return [turn([c, s, 0]), turn([-s * cr, c * cr, sr]), turn([s * sr, -c * sr, cr])];
}

/**
 * A funnel is a 60-tonne tube held up by wires. When they part it topples about its foot like any tall
 * mast, slaps down on deck or sea, then fills and sinks no faster than the water lets it.
 */
function dropFunnel(f, start, poses, n, dt) {
  const L = FUNNEL_LEN;
  const mass = 60;
  const out = { start, base: new Float32Array(n * 3), axis: new Float32Array(n * 3), hit: Infinity, hitSpeed: 0, hide: n * dt };
  const at = (i) => {
    const p = poses(Math.min(i, n - 1));
    const [fw, up, sb] = axes(p.th, p.roll, p.yaw);
    const foot = add([p.x, p.y, 0], add(mul(fw, FUNNEL_X[f]), mul(up, FUNNEL_BASE)));
    return { foot, up, fw, sb };
  };
  const i0 = Math.round(start / dt);
  let ship = at(i0);
  let a = add(mul(ship.up, Math.cos(FUNNEL_RAKE)), mul(ship.fw, -Math.sin(FUNNEL_RAKE)));
  let base = ship.foot;
  // The last wires to hold are on the high side, and give it a tug as they go
  let w = mul(unit(cross([0, 1, 0], [a[0], 0, a[2]])), 0.1);
  let v = [0, 0, 0];
  let heavyWas = mass;
  let free = false;
  let air = 1; // trapped air holds it up for a moment
  const N = 8;
  const k = 8;
  const h = dt / k;
  for (let i = i0; i < n; i++) {
    out.base.set(base, i * 3);
    out.axis.set(a, i * 3);
    const next = at(i + 1);
    const carry = mul(add(next.foot, mul(ship.foot, -1)), 1 / dt);
    for (let j = 0; j < k; j++) {
      // Forces on eight rings of plating
      let F = [0, 0, 0];
      let T = [0, 0, 0];
      let wet = 0;
      const origin = free ? add(base, mul(a, L / 2)) : base;
      if (!free) v = carry;
      for (let r = 0; r < N; r++) {
        const s = ((r + 0.5) / N) * L;
        const pos = add(base, mul(a, s));
        const arm = add(pos, mul(origin, -1));
        const vel = add(v, cross(w, arm));
        const sub = clamp(0.5 - pos[1] / 6.5, 0, 1);
        wet += sub / N;
        let fr = [0, (-mass / N) * G * (1 - sub * (0.13 + 0.95 * air)), 0];
        const vn = add(vel, mul(a, -dot(vel, a)));
        fr = add(fr, mul(vn, -0.5 * RHO * 1.2 * 7 * (L / N) * sub * Math.hypot(...vn)));
        fr = add(fr, mul(a, -0.5 * RHO * 0.25 * 7 * (L / N) * sub * dot(vel, a) * Math.abs(dot(vel, a))));
        F = add(F, fr);
        T = add(T, cross(arm, fr));
      }
      // Slapping into the sea shares its momentum with the water it has to shove aside
      const heavy = mass + 420 * wet;
      if (heavy > heavyWas) {
        w = mul(w, heavyWas / heavy);
        if (free) v = mul(v, heavyWas / heavy);
      }
      heavyWas = heavy;
      const inertia = heavy * L * L * (free ? 1 / 12 : 1 / 3);
      w = mul(add(w, mul(T, h / inertia)), 1 - 0.5 * wet * h);
      w = add(w, mul(a, -dot(w, a)));
      if (free) {
        v = add(v, mul(F, h / heavy));
        const mid = add(add(base, mul(a, L / 2)), mul(v, h));
        a = unit(add(a, mul(cross(w, a), h)));
        base = add(mid, mul(a, -L / 2));
      } else {
        a = unit(add(a, mul(cross(w, a), h)));
        base = add(base, mul(carry, h));
        // Comes down across the deckhouses, if there is still a deck above water to catch it
        const flat = dot(a, next.up);
        if (flat < 0.1) {
          a = unit(add(a, mul(next.up, 0.1 - flat)));
          w = mul(w, -0.12);
        }
      }
      out.hitSpeed = Math.max(out.hitSpeed, out.hit === Infinity ? Math.hypot(...w) * L : 0);
      if (wet > 0.02) air = Math.max(0, air - h / 2.2);
      const top = base[1] + a[1] * L;
      if (out.hit === Infinity && (top < 0.5 || (!free && dot(a, next.up) < 0.101))) {
        out.hit = i * dt;
        out.onDeck = top > 2.5;
      }
      if (!free && (top < 0.8 || base[1] < -3)) free = true;
    }
    ship = next;
    if (base[1] < -16 && base[1] + a[1] * L < -5 && out.hide >= n * dt) out.hide = i * dt;
  }
  return out;
}

/**
 * Runs the whole sinking once and returns it as a recording that can be read at any moment.
 */
export function simulateFoundering(options = {}) {
  const n = DURATION * RATE + 1;
  const dt = 1 / RATE;
  const h = dt / SUB;
  const { slices, total } = buildHull();
  const comps = [];
  for (let k = 0; k < WALLS.length - 1; k++) {
    const own = slices.filter((s) => s.comp === k);
    const cells = own.flatMap((s) => s.cells.filter((q) => !q.house));
    comps.push({
      cells,
      room: cells.reduce((v, q) => v + q.vol, 0) * PERMEABILITY,
      vol: 0,
      level: -1e4,
      fwd: WALLS[k],
      aft: WALLS[k + 1],
      open: 0,
    });
  }

  let whole = new Body(slices, comps);
  let bow = null;
  let stern = null;
  let hinge = false;
  let slip = 1;

  const track = steer(n, dt);
  const rec = (m) => {
    const o = {};
    for (const k of m) o[k] = new Float32Array(n);
    return o;
  };
  const B = rec(['x', 'y', 'th', 'roll', 'vy']);
  const S = rec(['x', 'y', 'th', 'roll', 'yaw', 'vy']);
  const water = new Float32Array(n); // flood water aboard, share of all the room there is
  const inflow = new Float32Array(n); // how fast air is being driven out, m3/s
  const bendLog = new Float32Array(n);
  const ev = { strain: Infinity, break: Infinity, part: Infinity, slam: Infinity, upright: Infinity, gone: Infinity, bowGone: Infinity, funnels: [Infinity, Infinity, Infinity, Infinity] };
  const room = comps.reduce((v, c) => v + c.room, 0);
  // Hull girder: past the first figure plates stretch and rivets part, faster the harder it is bent
  const yieldBend = options.yieldBend ?? 4.25;
  const speedUp = options.speedUp ?? 290;
  let damage = 0;
  let sternYaw = 0;

  for (let i = 0; i < n; i++) {
    const t = i * dt;
    for (let k = 0; k < SUB; k++) {
      // --- Leaks -----------------------------------------------------------------------------------
      const broken = whole === null;
      const lapse = broken ? 1 : speedUp;
      let gained = 0;
      for (let c = 0; c < comps.length; c++) {
        const co = comps[c];
        const body = whole || (co.fwd <= BREAK + 0.1 ? stern : bow);
        settleLevel(co, body);
        const mid = (co.fwd + co.aft) / 2;
        let q = 0;
        if (c < BREACH.length && t > T_IMPACT + c * 1.6) {
          const wy = body.worldY(mid, -6);
          const outside = Math.max(0, -wy);
          const inside = Math.max(0, co.level - wy);
          q += orifice(BREACH[c], outside - inside) * lapse;
        }
        // Hatches, doors and stairways once the deck itself is under
        const deck = body.worldY(mid, sheerY(mid));
        if (deck < 0) {
          const inside = Math.max(0, co.level - deck);
          q += orifice(!broken ? 0.22 : body === bow ? 60 : options.sternDeck ?? 3, Math.max(0.05, -deck - inside)) * lapse * smooth(0, 1.2, -deck);
        }
        // Ripped open where the hull broke
        if (co.open > 0) {
          for (const yy of [-8, -3, 2, 7]) {
            const wy = body.worldY(BREAK, yy);
            if (wy < 0) q += orifice(co.open / 4, -wy - Math.max(0, co.level - wy));
          }
        }
        // Once she is under, the sea crushes the air still trapped aft and the decks that held it,
        // so nothing is left to float her up again
        if (ev.gone < Infinity && body === stern) {
          q += (co.room - co.vol) * 0.3 * smooth(4, 45, -body.worldY(mid, 0));
        }
        const dv = clamp(q * h, -co.vol, Math.max(0, co.room - co.vol));
        co.vol += dv;
        gained += dv;
      }
      // Over the top of each bulkhead into the next compartment
      for (let c = 0; c < comps.length - 1; c++) {
        if (whole === null && WALLS[c + 1] === BREAK) continue;
        const a = comps[c];
        const b = comps[c + 1];
        const body = whole || (a.fwd <= BREAK + 0.1 ? stern : bow);
        const lip = body.worldY(WALLS[c + 1], WALL_TOP[c + 1]);
        const over = Math.max(a.level, b.level) - lip;
        if (over <= 0) continue;
        const diff = a.level - b.level;
        const head = Math.min(over, Math.abs(diff));
        const width = whole ? 0.95 : 9;
        let q = 1.7 * width * Math.pow(head, 1.5) * Math.sign(diff) * (whole ? speedUp / 10 : 1) * (whole ? 1.6 : 1);
        q = clamp(q * h, -b.vol * 0.2, a.vol * 0.2);
        q = q > 0 ? Math.min(q, b.room - b.vol) : -Math.min(-q, a.room - a.vol);
        a.vol -= q;
        b.vol += q;
      }
      inflow[i] += gained / h / SUB / (whole ? speedUp : 1);

      // --- Motion ----------------------------------------------------------------------------------
      if (whole) {
        whole.step(h, comps, BREAK);
        damage += Math.max(0, (whole.bend - yieldBend) / 0.45) * h;
        if (damage > 0 && ev.strain === Infinity) ev.strain = t;
        if (damage > (options.tough ?? 3.2)) {
          ev.break = t;
          bow = new Body(slices.filter((s) => s.x > BREAK), comps);
          stern = new Body(slices.filter((s) => s.x <= BREAK), comps);
          for (const p of [bow, stern]) {
            p.X = whole.worldX(p.cx, p.cy);
            p.Y = whole.worldY(p.cx, p.cy);
            p.th = whole.th;
            [p.vx, p.vy] = whole.velocityAt(p.cx, p.cy);
            p.w = whole.w;
            p.roll = whole.roll;
            p.rollV = whole.rollV;
          }
          bow.torn = stern.torn = 480;
          // The tear wrecks the bulkheads either side of it as well
          const tear = options.tear ?? { 7: 30, 8: 70, 9: 160, 10: 120, 11: 100, 12: 34 };
          for (const k in tear) comps[k].open = tear[k];
          whole = null;
          hinge = true;
        }
      } else {
        if (hinge) {
          // The double bottom holds the halves together at the keel until it tears
          const [ax, ay] = [bow.worldX(BREAK, KEEL), bow.worldY(BREAK, KEEL)];
          const [bx, by] = [stern.worldX(BREAK, KEEL), stern.worldY(BREAK, KEEL)];
          const [avx, avy] = bow.velocityAt(BREAK, KEEL);
          const [bvx, bvy] = stern.velocityAt(BREAK, KEEL);
          const K = 4.5e5;
          const D = 9e4;
          let fx = (bx - ax) * K + (bvx - avx) * D;
          let fy = (by - ay) * K + (bvy - avy) * D;
          const f = Math.hypot(fx, fy);
          const limit = 1.5e5 * slip;
          if (f > limit) {
            fx *= limit / f;
            fy *= limit / f;
          }
          bow.addForce(ax, ay, fx, fy);
          stern.addForce(bx, by, -fx, -fy);
          const angle = stern.th - bow.th;
          if (angle > 0.16) slip = Math.max(0, slip - h / 2.6);
          if (slip <= 0) {
            hinge = false;
            ev.part = t;
          }
        }
        bow.step(h, comps);
        stern.step(h, comps);
      }

      // --- Heel ------------------------------------------------------------------------------------
      // Water first lies on the damaged starboard side, then finds the long open passage to port
      const aboard = comps.reduce((v, c) => v + c.vol, 0);
      if (whole) {
        const lean = 0.075 * smooth(500, 5000, aboard) - 0.235 * smooth(8000, 33000, aboard);
        whole.rollV += ((lean - whole.roll) * 0.14 - whole.rollV * 0.26) * h;
        whole.roll += whole.rollV * h;
      } else {
        // Half a ship has less grip on the water: she rights herself, then twists as she stands up
        const up = smooth(0.5, 1.25, Math.abs(stern.th));
        const lean = -0.03 - 0.34 * up;
        stern.rollV += ((lean - stern.roll) * 0.09 - stern.rollV * 0.22) * h;
        stern.roll += stern.rollV * h;
        bow.rollV += ((-0.3 - bow.roll) * 0.03 - bow.rollV * 0.2) * h;
        bow.roll += bow.rollV * h;
        sternYaw += up * 0.016 * h;
      }
    }

    const p = whole || bow;
    const q = whole || stern;
    const [px, py] = p.origin();
    const [qx, qy] = q.origin();
    B.x[i] = px;
    B.y[i] = py;
    B.th[i] = p.th;
    B.roll[i] = p.roll;
    B.vy[i] = p.vy;
    S.x[i] = qx;
    S.y[i] = qy;
    S.th[i] = q.th;
    S.roll[i] = q.roll;
    S.yaw[i] = sternYaw;
    S.vy[i] = q.vy;
    water[i] = comps.reduce((v, c) => v + c.vol, 0) / room;
    bendLog[i] = whole ? whole.bend : 0;

    // --- Moments worth marking ---------------------------------------------------------------------
    for (let f = 0; f < 4; f++) {
      if (ev.funnels[f] < Infinity) continue;
      const b = FUNNEL_X[f] > BREAK ? p : q;
      const base = b.worldY(FUNNEL_X[f], FUNNEL_BASE);
      const lean = Math.abs(b.th - FUNNEL_RAKE);
      // Goes when the sea reaches its foot, when the hull tears open beside it, or when it leans too far
      if (base < 1.6 || (f === 2 && t > ev.break + 0.5) || lean > 0.52) ev.funnels[f] = t;
    }
    if (!whole) {
      if (ev.slam === Infinity && t > ev.break + 0.8 && stern.vy > -0.25) ev.slam = t;
      if (ev.upright === Infinity && t > ev.break + 3 && stern.th < -1.05) ev.upright = t;
      const tip = stern.worldY(-HALF_L, 9);
      if (ev.gone === Infinity && tip < -0.5 && stern.worldY(BREAK, 0) < -1) ev.gone = t;
      const bowTop = Math.max(bow.worldY(BREAK, 17), bow.worldY(HALF_L, 14));
      if (ev.bowGone === Infinity && bowTop < 0) ev.bowGone = t;
    }
  }
  const last = Math.min(ev.gone, DURATION);
  const pose = (R) => (i) => ({ x: R.x[i], y: R.y[i], th: R.th[i], roll: R.roll[i], yaw: R.yaw ? R.yaw[i] : 0 });
  const funnels = ev.funnels.map((t, f) => (t < Infinity ? dropFunnel(f, t, pose(FUNNEL_X[f] > BREAK ? B : S), n, dt) : null));

  return {
    n,
    dt,
    duration: DURATION,
    total,
    track,
    bow: B,
    stern: S,
    water,
    inflow,
    bend: bendLog,
    events: ev,
    end: last,
    comps: comps.map((c) => ({ fwd: c.fwd, aft: c.aft, room: c.room, vol: c.vol })),
    funnels,
    funnel: { x: FUNNEL_X, base: FUNNEL_BASE, length: FUNNEL_LEN, rake: FUNNEL_RAKE },
  };
}

/** Height above still water of a ship-local point, for a stored pose. */
export function heightOf(pose, x, y) {
  return pose.y + x * Math.sin(pose.th) + y * Math.cos(pose.th);
}
