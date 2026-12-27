/**
 * Closed-form economy. Between two happenings a player's stock grows by rate * dt (integer
 * milli-units, remainders carried in `frac`), capped by Shelves and slowed by missing Hum. Nothing
 * ticks: advancing from t0 to t2 in one step or via t1 gives exactly the same result.
 */
import { C, CAP, HUM_GIVE, HUM_NEED, JAM_CAP, PROD } from "./content";
import { idiv } from "./math";
import { moons } from "./season";
import { BUILDINGS, type Player, type Res, type ResId, type VehId } from "./types";

export function kioskLevel(p: Pick<Player, "bld">): number {
  let sum = 0;
  for (const b of BUILDINGS) sum += p.bld[b];
  const l = idiv(sum, 3);
  return l < 1 ? 1 : l;
}

export function humDemand(p: Pick<Player, "bld">): number {
  return HUM_NEED[p.bld.well]! + HUM_NEED[p.bld.quarry]! + HUM_NEED[p.bld.press]!;
}
/** the kiosk itself hums a little, so a first Fizz Well runs before any Hamster Wheel */
export const BASE_HUM = 12;
export const humSupply = (p: Pick<Player, "bld">) => BASE_HUM + HUM_GIVE[p.bld.wheel]!;

/** power factor in per mille */
export function powerPm(p: Pick<Player, "bld">): number {
  const d = humDemand(p);
  if (d <= 0) return 1000;
  const s = humSupply(p);
  return s >= d ? 1000 : idiv(s * 1000, d);
}

/** Stage-dependent bonuses from the Vending Machine (room-wide). */
export const stageProdPm = (stage: number) => (stage >= 1 ? 50 : 0);
export const stageSpeedPct = (stage: number) => (stage >= 2 ? 10 : 0);
export const stageCapPct = (stage: number) => (stage >= 4 ? 20 : 0);

export function moonBonusPm(p: Pick<Player, "moons">, seed: number, r: ResId): number {
  if (!p.moons.length) return 0;
  const ms = moons(seed);
  let n = 0;
  for (const m of p.moons) if (ms[m.m]?.bonus === r) n++;
  return n * C.MOON_BONUS_PM;
}

/** production rates, milli-units per minute */
export function rates(p: Player, seed: number, stage: number): Res {
  const pf = powerPm(p);
  const reg = p.regulars > 100 ? 100 : p.regulars;
  const base = 1000 + 100 * p.rcp.fizzier + 5 * reg + stageProdPm(stage);
  const jamBase = 1000 + stageProdPm(stage);
  return {
    fizz: idiv(PROD.well[p.bld.well]! * pf * (base + moonBonusPm(p, seed, "fizz")), 1_000_000),
    crumbs: idiv(PROD.quarry[p.bld.quarry]! * pf * (base + moonBonusPm(p, seed, "crumbs")), 1_000_000),
    jam: idiv(PROD.press[p.bld.press]! * pf * (jamBase + moonBonusPm(p, seed, "jam")), 1_000_000),
  };
}

/** storage caps in milli-units */
export function caps(p: Pick<Player, "bld" | "rcp">, stage: number): Res {
  const pctUp = 100 + 15 * p.rcp.shelves + stageCapPct(stage);
  const c = idiv(CAP[p.bld.shelves]! * pctUp, 100) * C.UNIT;
  return { fizz: c, crumbs: c, jam: idiv(JAM_CAP[p.bld.shelves]! * pctUp, 100) * C.UNIT };
}

const CHUNK = C.DAY;

/** Grow the stock from p.t to t (no-op when t <= p.t). */
export function advance(p: Player, t: number, seed: number, stage: number): void {
  if (t <= p.t) return;
  const r = rates(p, seed, stage);
  const cap = caps(p, stage);
  for (const k of ["fizz", "crumbs", "jam"] as const) {
    if (p.res[k] >= cap[k]) {
      p.frac[k] = 0;
      continue;
    }
    let from = p.t;
    while (from < t && p.res[k] < cap[k]) {
      const dt = t - from > CHUNK ? CHUNK : t - from;
      const total = r[k] * dt + p.frac[k];
      const gain = idiv(total, 60_000);
      p.frac[k] = total - gain * 60_000;
      p.res[k] += gain;
      from += dt;
      if (p.res[k] >= cap[k]) {
        p.res[k] = cap[k];
        p.frac[k] = 0;
      }
    }
  }
  p.t = t;
}

/** add goods up to the cap; returns what did not fit */
export function store(p: Player, add: Res, stage: number): Res {
  const cap = caps(p, stage);
  const lost: Res = { fizz: 0, crumbs: 0, jam: 0 };
  for (const k of ["fizz", "crumbs", "jam"] as const) {
    const room = cap[k] - p.res[k];
    const fit = add[k] < room ? add[k] : room > 0 ? room : 0;
    p.res[k] += fit;
    lost[k] = add[k] - fit;
    if (p.res[k] >= cap[k]) p.frac[k] = 0;
  }
  return lost;
}

export const canPay = (p: Player, c: Res) => p.res.fizz >= c.fizz && p.res.crumbs >= c.crumbs && p.res.jam >= c.jam;
export function pay(p: Player, c: Res): void {
  p.res.fizz -= c.fizz;
  p.res.crumbs -= c.crumbs;
  p.res.jam -= c.jam;
}
export const half = (c: Res): Res => ({ fizz: idiv(c.fizz, 2), crumbs: idiv(c.crumbs, 2), jam: idiv(c.jam, 2) });
export const scale = (c: Res, n: number): Res => ({ fizz: c.fizz * n, crumbs: c.crumbs * n, jam: c.jam * n });

/** vehicles not on a trip */
export function home(p: Player, v: VehId): number {
  let busy = 0;
  for (const tr of p.trips) busy += tr.veh[v] ?? 0;
  return p.veh[v] - busy;
}

export function fleetMax(p: Player, v: VehId): number {
  if (v === "zip") return C.ZIP_BASE + idiv(C.ZIP_PER_GARAGE_PCT * (p.bld.garage - 1), 100);
  if (v === "drone") return 1 + idiv(p.bld.garage, 4);
  return 2 + p.bld.garage;
}

export const buildSlots = (p: Player) => (p.rcp.warp >= 3 ? 2 : 1);
export const speedPct = (p: Player, stage: number) => 100 + 10 * p.rcp.warp + stageSpeedPct(stage);
