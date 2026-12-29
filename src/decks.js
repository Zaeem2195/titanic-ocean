/** The open decks as places to stand, slide and fall off. Ship-local metres. */
import { BREAK_X_LINE, deckY, hullHalfWidth, HALF_L, FORECASTLE_X, POOP_X } from './hullform.js';

export const BOAT_DECK_Y = 16.92;
export const A_DECK_Y = 13.96;

const inBoats = (x) => (x > 32 && x < 63) || (x < -41 && x > -72);
// Deckhouses, funnel casings and the bridge standing on the boat deck
const HOUSES = [
  [50, 63, 9.3],
  [45, 55, 4.5],
  [26, 44, 5.8],
  [15, 25, 4.5],
  [-4, 14, 5.8],
  [-15, -5, 4.5],
  [-36.5, -23.5, 5.3],
  [-45, -35, 4.5],
  [-63, -49, 5.1],
];
const houseAt = (x) => {
  let w = 0;
  for (const [a, b, h] of HOUSES) if (x > a && x < b) w = Math.max(w, h);
  return w;
};
const shell = (x) => hullHalfWidth(x, deckY(x)) - 0.45;

const boatY = () => BOAT_DECK_Y;
const aY = () => A_DECK_Y;
const boatEdge = (x) => (inBoats(x) ? 11.7 : 13.1);

export const DECKS = {
  boatFwd: { half_: 'bow', y: boatY, x0: BREAK_X_LINE, x1: 65.7, half: boatEdge, inner: houseAt, rail: true },
  boatAft: { half_: 'stern', y: boatY, x0: -75.3, x1: BREAK_X_LINE, wall0: true, half: boatEdge, inner: houseAt, rail: true },
  aFwd: { half_: 'bow', y: aY, x0: BREAK_X_LINE, x1: 61.4, half: () => 12.15, inner: () => 10.6, rail: true },
  aAft: { half_: 'stern', y: aY, x0: -69.4, x1: BREAK_X_LINE, wall0: true, half: () => 12.15, inner: () => 10.6, rail: true },
  terrace: { half_: 'bow', y: () => 13.8, x0: 62.6, x1: 74.4, wall0: true, wall1: true, half: () => 13, inner: null, rail: true },
  foreWell: { half_: 'bow', y: deckY, x0: 77, x1: FORECASTLE_X - 0.4, wall0: true, wall1: true, half: shell, inner: null, rail: true },
  fore: { half_: 'bow', y: deckY, x0: FORECASTLE_X + 0.4, x1: HALF_L - 1.5, wall1: true, half: shell, inner: null, rail: true },
  aftWell: { half_: 'stern', y: deckY, x0: POOP_X + 0.4, x1: -82, wall0: true, wall1: true, half: shell, inner: null, rail: true },
  poop: { half_: 'stern', y: deckY, x0: -HALF_L + 1.5, x1: POOP_X - 0.4, wall0: true, half: shell, inner: null, rail: true },
};
// Until the hull breaks, the long decks run straight through
DECKS.boatFwd.join0 = DECKS.boatAft;
DECKS.boatAft.join1 = DECKS.boatFwd;
DECKS.aFwd.join0 = DECKS.aAft;
DECKS.aAft.join1 = DECKS.aFwd;
