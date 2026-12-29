/**
 * Hull lines of the Olympic-class liner, shared by the ship model, the ocean shader and the spray.
 * Ship-local metres: +x toward the bow, y above the waterline, z to starboard.
 */
export const HALF_L = 134.5;
export const HALF_B = 14;
export const DRAFT = 10.5;
/** Where the hull parts, just ahead of the third funnel's engine casing. */
export const BREAK_X_LINE = -22;

/** Breaks between the raised forecastle / poop and the well decks. */
export const FORECASTLE_X = 98;
export const POOP_X = -98;
export const HOUSE_FWD_X = 76;
export const HOUSE_AFT_X = -81;
const RAISE = 2.6;
const BULWARK = 1.15;

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/** Continuous sheer line (the painted gold line runs just beneath it). */
export function sheerY(x) {
  const b = Math.max(0, (x - 40) / 94.5);
  const s = Math.max(0, (-40 - x) / 94.5);
  return 11 + 3 * b * b + 1.5 * s * s;
}

/** Walkable deck height, stepping up at the forecastle and poop. */
export function deckY(x) {
  return sheerY(x) + (x >= FORECASTLE_X || x <= POOP_X ? RAISE : 0);
}

/** Top edge of the shell plating (well decks have a solid bulwark). */
export function shellTopY(x) {
  if (x >= FORECASTLE_X || x <= POOP_X) return deckY(x);
  if (x > HOUSE_FWD_X || x < HOUSE_AFT_X) return sheerY(x) + BULWARK;
  return sheerY(x);
}

/** Half-breadth at the waterline: fine entrance, long run aft. */
export function halfBeam(x) {
  if (x > 25) {
    const s = clamp01((x - 25) / 108.7);
    return Math.max(0.15, HALF_B * Math.pow(1 - Math.pow(s, 1.9), 1.12));
  }
  if (x < -65) {
    const s = clamp01((-65 - x) / 63);
    return Math.max(0.15, HALF_B * (1 - Math.pow(s, 2.3)));
  }
  return HALF_B;
}

/** Half-breadth at deck level: fuller, with flare forward and a rounded counter stern. */
export function deckHalfBeam(x) {
  if (x > 45) {
    const s = clamp01((x - 45) / 89.5);
    return Math.max(0.15, HALF_B * Math.pow(1 - Math.pow(s, 2.5), 0.85));
  }
  if (x < -88) {
    const s = clamp01((-88 - x) / 46.5);
    return Math.max(0.15, HALF_B * Math.sqrt(1 - Math.pow(s, 2.4)));
  }
  return HALF_B;
}

/**
 * Centreline profile right aft: the deadwood rises to the sternpost, and above the water the
 * counter sweeps out over the rudder to the taffrail.
 */
const AFT = [[-112, -10.5], [-116, -10.3], [-119.4, -9.3], [-122.0, -6.8], [-124.1, -3.9], [-126.1, -1.6], [-128.0, 0], [-130.5, 2.1], [-132.6, 4.6], [-133.95, 7.2], [-134.5, 9.7]];
export const COUNTER_TOP = 9.7;
const TABLE = 256;
const keelTable = new Float32Array(TABLE + 1);
const endTable = new Float32Array(TABLE + 1);
{
  // Smooth curve through the points, then read off both ways
  const line = [];
  for (let i = 0; i < AFT.length - 1; i++) {
    const [p0, p1, p2, p3] = [AFT[Math.max(0, i - 1)], AFT[i], AFT[i + 1], AFT[Math.min(AFT.length - 1, i + 2)]];
    for (let k = 0; k < 40; k++) {
      const t = k / 40;
      line.push([0, 1].map((c) => 0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t * t + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t * t * t)));
    }
  }
  line.push(AFT[AFT.length - 1]);
  for (let i = 1; i < line.length; i++) {
    line[i][0] = Math.max(-HALF_L, Math.min(line[i][0], line[i - 1][0] - 1e-4));
    line[i][1] = Math.min(COUNTER_TOP, Math.max(line[i][1], line[i - 1][1] + 1e-4));
  }
  const read = (from, to, v) => {
    let i = 1;
    while (i < line.length - 1 && (from ? line[i][1] < v : line[i][0] > v)) i++;
    const [a, b] = [line[i - 1], line[i]];
    return a[to] + (b[to] - a[to]) * clamp01((v - a[from]) / (b[from] - a[from] || 1));
  };
  for (let i = 0; i <= TABLE; i++) {
    keelTable[i] = read(0, 1, -112 - (22.5 * i) / TABLE);
    endTable[i] = read(1, 0, -DRAFT + ((COUNTER_TOP + DRAFT) * i) / TABLE);
  }
}
const lookup = (table, u) => {
  const f = clamp01(u) * TABLE;
  const i = Math.min(TABLE - 1, Math.floor(f));
  return table[i] + (table[i + 1] - table[i]) * (f - i);
};

/** Keel line, sweeping up into the overhanging counter. */
export function keelY(x) {
  return x < -112 ? lookup(keelTable, (-112 - x) / 22.5) : -DRAFT;
}

/** Where the shell closes on the centreline aft, at a given height. */
export function sternX(y) {
  return y >= COUNTER_TOP ? -HALF_L : lookup(endTable, (y + DRAFT) / (COUNTER_TOP + DRAFT));
}

/** Half-width of the shell at any station and height. */
export function hullHalfWidth(x, y) {
  let w;
  if (y > 0) {
    if (x < -65) {
      // Every level aft is its own rounded curve: a fine run at the water filling out to the full counter
      let t = clamp01((y - 0.3) / 8.5);
      t = t * t * (3 - 2 * t);
      const start = -65 - 23 * t;
      if (x >= start) return HALF_B;
      const s = clamp01((start - x) / (start - sternX(y)));
      const u = clamp01(y / 3.4);
      return Math.max(0.12, HALF_B * Math.pow(1 - Math.pow(s, 2.3 + 0.1 * t), 1 - 0.5 * u * u * (3 - 2 * u)));
    }
    w = halfBeam(x);
    if (x > 0) w += (deckHalfBeam(x) - w) * Math.pow(clamp01(y / 13.5), 1.25);
  } else {
    w = halfBeam(x);
    if (y < -6.5) {
      const u = clamp01((-6.5 - y) / 4.0);
      w *= Math.max(0.15, Math.pow(1 - Math.pow(u, 2.6), 1 / 2.6));
    }
    const depth = clamp01(-y / DRAFT);
    if (x < -80) {
      w *= 1 - 0.62 * Math.pow(clamp01((-80 - x) / 48), 1.25) * Math.pow(depth, 0.85);
      // The deadwood fines away to the thickness of the sternpost
      const post = 0.26;
      if (x < -100) w = post + Math.max(0, w - post) * Math.pow(clamp01((x - sternX(y)) / 8), 0.6 * clamp01(-y / 2.5));
    }
    if (x > 60) w *= 1 - 0.45 * Math.pow(clamp01((x - 60) / 74), 1.2) * depth;
  }
  return Math.max(0.12, w);
}

/** Matching waterline outline for GLSL. */
export const HALF_BEAM_GLSL = /* glsl */ `
  float shipHalfBeam(float lx) {
    if (lx > 25.0) {
      float s = clamp((lx - 25.0) / 108.7, 0.0, 1.0);
      return max(0.15, 14.0 * pow(max(1e-5, 1.0 - pow(s, 1.9)), 1.12));
    }
    if (lx < -65.0) {
      float s = clamp((-65.0 - lx) / 63.0, 0.0, 1.0);
      return max(0.15, 14.0 * (1.0 - pow(s, 2.3)));
    }
    return 14.0;
  }
`;
