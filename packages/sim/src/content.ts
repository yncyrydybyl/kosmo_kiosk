/**
 * Content: every number of the game. Tables come from integer recurrences (no floats); the balance
 * lab (tools/balance) and test/balance.test.ts pin what they must achieve (GAME.md §10.3).
 */
import { idiv } from "./math";
import type { BuildingId, Fleet, RecipeId, Res, VehId } from "./types";

const S = 1000; // ms per second
const MIN = 60 * S;
const H = 60 * MIN;
const D = 24 * H;
const U = 1000; // milli-units per unit

export const C = {
  SEASON_DAYS: 21,
  SEASON_MS: 21 * D,
  DAY: D,
  HOUR: H,
  MIN,
  SEC: S,
  UNIT: U,

  START_RES: { fizz: 300 * U, crumbs: 300 * U, jam: 0 } as Res,
  START_FLEET: { zip: 2, truck: 0, barge: 0, drone: 0 } as Fleet,

  // swarms (§3.6)
  SWARM_GAP_MIN: 6 * H,
  SWARM_GAP_SPREAD: 2 * H,
  /** the target is decided this long before T_k (the UI shows it from ANNOUNCE / ANNOUNCE_GLASS) */
  SWARM_DECIDE: 4 * H,
  SWARM_ANNOUNCE: 3 * H,
  SWARM_ANNOUNCE_GLASS: 4 * H,
  ACTIVE_WINDOW: 48 * H,
  HELP_LEAD: 2 * MIN,
  /** a swarm result is final this long after T_k (E2EE delay) */
  FINAL_GRACE: 60 * S,
  ZIP_SERVES: 4,
  DRONE_CALMS: 6,
  /** Star Jam per served Nomling (milli) */
  SERVE_JAM: 400,
  NIBBLE_PER: 3 * U,
  NIBBLE_MAX_PCT: 30,
  TARGET_SHARE_PCT: 60,
  PRACTICE_DELAY: 3 * MIN,
  PRACTICE_N: 6,
  BOT_MAX_ZIPS: 4,

  // trips (§3.7-3.9)
  ZIP_CARGO: 200,
  TRUCK_CARGO: 2000,
  BARGE_CARGO: 3000,
  GIFTS_PER_DAY: 6,
  GIFT_MAX: 5000,
  /** ms per map unit at 100 % speed (map is 1000 x 1000) */
  TRAVEL_PER_UNIT: 12 * S,
  ORDER_MIN: 600,
  ORDER_MAX: 21600,
  ORDER_MAX_BARGES: 6,
  ORDER_MAX_ZIPS: 10,
  /** Star Jam per order unit: base + rng mod spread (milli) */
  ORDER_JAM_BASE: 600,
  ORDER_JAM_SPREAD: 400,
  /** joiner bonus per extra player in percent (capped at 200 %) */
  ORDER_JOIN_BONUS: 50,
  MOONS: 12,
  ORDER_MOONS: [8, 9, 10, 11] as readonly number[],
  MAX_MOONS: 3,
  MOON_BONUS_PM: 80,

  // machine (§3.10): points per stage and active player; 1 point per 10 Fizz/Crumbs, 1 per Star Jam
  STAGE_COST: [400, 2700, 7200, 14000, 25000] as readonly number[],
  STAGE_ACTIVE_WINDOW: 72 * H,
  /** each extra active player adds this share of the base cost (percent) */
  STAGE_PER_PLAYER_PCT: 34,

  // fold rules (§3.11)
  HOLD_FUTURE: 5 * MIN,
  RATE_WINDOW: 10 * MIN,
  RATE_ACTS: 12,
  MAX_CMDS: 8,
  CID_RING: 200,
  CREDITED_RING: 200,
  TRIPS_MAX: 64,
  REJECT_RING: 40,

  MAX_LEVEL: { well: 20, quarry: 20, press: 15, wheel: 20, shelves: 20, garage: 10, kitchen: 5 } as Record<BuildingId, number>,
  RECIPE_MAX: 5,
  BUILD_TIME_CAP: 8 * H,
  /** builds waiting or running at once (they start one after another per build slot) */
  BUILD_QUEUE: 6,
  /** catch-up (§5): one more queue slot per kiosk level behind PACE, up to this many */
  CATCHUP_SLOTS: 4,
  /** catch-up (§5): builds cost this many percent less per kiosk level behind, up to CATCHUP_MAX_PCT */
  CATCHUP_PCT: 10,
  CATCHUP_MAX_PCT: 30,
  /** backroom (§5): after this long without an act, production that no longer fits the shelves goes on... */
  BACKROOM_AFTER: 21 * H,
  /** ...up to this much more than the shelves hold (percent of the cap) */
  BACKROOM_PCT: 100,
  /** fleet limits: zips ZIP_BASE + ZIP_PER_GARAGE per garage level, drones 1 per 3 garage levels + 1, others 2 + garage level */
  ZIP_BASE: 3,
  ZIP_PER_GARAGE_PCT: 70,
} as const;

/** Kiosk level needed to build level 1 / upgrade (unlock table, §5). */
export const UNLOCK: Record<BuildingId, number> = { well: 1, quarry: 1, wheel: 1, shelves: 1, garage: 2, kitchen: 2, press: 4 };
export const VEH_UNLOCK: Record<VehId, number> = { zip: 1, truck: 3, barge: 4, drone: 5 };
export const CLAIM_LEVEL = 3;
export const ORDER_LEVEL = 4;
export const JINGLE_LEVEL = 5;

/**
 * Catch-up pace (§5): kiosk level at the start of season day d (index) of a twice-a-day player in the
 * balance lab, less one. Kiosks below it get catch-up slots and a build discount.
 */
export const PACE: readonly number[] = [1, 6, 10, 14, 16, 18, 19, 20, 21, 22, 23, 24, 25, 25, 26, 27, 28, 28, 28, 29, 30, 30];

export const START_BUILDINGS: Record<BuildingId, number> = { well: 0, quarry: 0, press: 0, wheel: 0, shelves: 1, garage: 1, kitchen: 0 };

/** table[L] for L = 0..max from a recurrence on integers */
function table(max: number, first: number, next: (prev: number, L: number) => number): number[] {
  const t = [0, first];
  for (let L = 2; L <= max; L++) t.push(next(t[L - 1]!, L));
  return t;
}

/** production per minute (milli) per level */
export const PROD: Record<"well" | "quarry" | "press", number[]> = {
  well: table(20, 1000, (p) => idiv(p * 23, 20) + 600),
  quarry: table(20, 1400, (p) => idiv(p * 23, 20) + 900),
  press: table(15, 120, (p) => idiv(p * 23, 20) + 60),
};

/** Hum wanted per mine level, Hum given per Hamster Wheel level */
export const HUM_NEED = table(20, 10, (p) => p + 10 + idiv(p, 10));
export const HUM_GIVE = table(20, 25, (p) => p + 24 + idiv(p, 8));

/** storage cap (units) per Shelves level; Star Jam cap per Shelves level */
export const CAP = table(20, 2000, (p) => idiv(p * 13, 10));
export const JAM_CAP = table(20, 200, (p) => p + 200 + idiv(p, 5));

interface CostSpec {
  fizz: number;
  crumbs: number;
  /** Star Jam from this level on */
  jamFrom: number;
  jam: number;
  time: number;
}
const BCOST: Record<BuildingId, CostSpec> = {
  well: { fizz: 40, crumbs: 20, jamFrom: 9, jam: 6, time: 30 * S },
  wheel: { fizz: 30, crumbs: 30, jamFrom: 9, jam: 5, time: 45 * S },
  quarry: { fizz: 50, crumbs: 20, jamFrom: 9, jam: 6, time: 70 * S },
  shelves: { fizz: 60, crumbs: 60, jamFrom: 8, jam: 6, time: 60 * S },
  garage: { fizz: 80, crumbs: 120, jamFrom: 6, jam: 8, time: 90 * S },
  kitchen: { fizz: 150, crumbs: 150, jamFrom: 3, jam: 10, time: 120 * S },
  press: { fizz: 300, crumbs: 400, jamFrom: 3, jam: 10, time: 300 * S },
};

const grow = (base: number, L: number, num: number, den: number) => {
  let v = base;
  for (let i = 1; i < L; i++) v = idiv(v * num, den);
  return v;
};

/** cost (milli) to reach level L */
export function buildCost(b: BuildingId, L: number): Res {
  const c = BCOST[b];
  return {
    fizz: grow(c.fizz, L, 8, 5) * U,
    crumbs: grow(c.crumbs, L, 8, 5) * U,
    jam: L >= c.jamFrom ? grow(c.jam, L - c.jamFrom + 1, 3, 2) * U : 0,
  };
}

/** build time (ms) to reach level L */
export function buildTime(b: BuildingId, L: number): number {
  const t = grow(BCOST[b].time, L, 3, 2);
  return t > C.BUILD_TIME_CAP ? C.BUILD_TIME_CAP : t;
}

const RCOST: Record<RecipeId, { fizz: number; crumbs: number; jam: number; time: number }> = {
  fizzier: { fizz: 200, crumbs: 200, jam: 10, time: 10 * MIN },
  shelves: { fizz: 250, crumbs: 150, jam: 10, time: 12 * MIN },
  warp: { fizz: 150, crumbs: 250, jam: 15, time: 15 * MIN },
  jingle: { fizz: 300, crumbs: 300, jam: 25, time: 20 * MIN },
  loyalty: { fizz: 200, crumbs: 300, jam: 15, time: 15 * MIN },
};
export function researchCost(r: RecipeId, L: number): Res {
  const c = RCOST[r];
  return { fizz: grow(c.fizz, L, 2, 1) * U, crumbs: grow(c.crumbs, L, 2, 1) * U, jam: grow(c.jam, L, 2, 1) * U };
}
export function researchTime(r: RecipeId, L: number): number {
  return grow(RCOST[r].time, L, 5, 2);
}

export const VEH_COST: Record<VehId, Res> = {
  zip: { fizz: 30 * U, crumbs: 50 * U, jam: 0 },
  truck: { fizz: 200 * U, crumbs: 300 * U, jam: 0 },
  barge: { fizz: 300 * U, crumbs: 200 * U, jam: 4 * U },
  drone: { fizz: 150 * U, crumbs: 150 * U, jam: 6 * U },
};
export const VEH_TIME: Record<VehId, number> = { zip: 60 * S, truck: 10 * MIN, barge: 15 * MIN, drone: 10 * MIN };

/** Crumbs to claim the n-th moon (n = moons owned before, 0..2) */
export const claimCost = (owned: number): Res => ({ fizz: 0, crumbs: (400 + 600 * owned) * U, jam: 0 });

/** Shift Card task pool by kiosk level */
export const SHIFT_POOL: { k: "build" | "research" | "make" | "help" | "gift" | "claim" | "order.open" | "contribute"; level: number }[] = [
  { k: "make", level: 1 },
  { k: "help", level: 1 },
  { k: "gift", level: 1 },
  { k: "research", level: 2 },
  { k: "claim", level: 3 },
  { k: "order.open", level: 4 },
  { k: "contribute", level: 4 },
];
export const SHIFT_JAM = 2 * U;
