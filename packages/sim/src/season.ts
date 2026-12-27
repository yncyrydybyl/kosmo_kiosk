/** Season: seed, founding race, map (moons, home positions), travel times, day numbers. */
import { C } from "./content";
import { fnv1a } from "./hash";
import { idiv, imod, isqrt } from "./math";
import { rngAt } from "./rng";
import type { ResId, SeasonInfo } from "./types";

export interface SeasonEv {
  id: string;
  sender: string;
  ts: number;
  n: number;
}

export const seasonSeed = (eventId: string) => fnv1a(eventId);
export const seasonEnd = (s: SeasonInfo) => s.start + C.SEASON_MS;
export const dayOf = (s: SeasonInfo, t: number) => (t <= s.start ? 0 : idiv(t - s.start, C.DAY));
export const utcDay = (t: number) => idiv(t, C.DAY);

const before = (a: { ts: number; id: string }, b: { ts: number; id: string }) => a.ts < b.ts || (a.ts === b.ts && a.id < b.id);

/**
 * The founded seasons, in order. Season 1 = the first valid event with n = 1 by (ts, event id);
 * season n+1 = the first event with n+1 whose ts is at or after the end of season n. Independent of
 * the order the events arrived in.
 */
export function foundSeasons(evs: SeasonEv[]): SeasonInfo[] {
  const sorted = evs.filter((e) => Number.isInteger(e.n) && e.n >= 1 && e.n <= 9999).slice().sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
  const out: SeasonInfo[] = [];
  let want = 1;
  let notBefore = -Infinity;
  for (const e of sorted) {
    if (e.n !== want || e.ts < notBefore) continue;
    const s = { n: e.n, id: e.id, seed: seasonSeed(e.id), start: e.ts };
    out.push(s);
    want += 1;
    notBefore = seasonEnd(s);
  }
  return out;
}

/** The season shown at `now`: the newest founded one that has started (it may have ended). */
export function currentSeason(evs: SeasonEv[], now: number): SeasonInfo | null {
  const all = foundSeasons(evs).filter((s) => s.start <= now + C.HOLD_FUTURE);
  return all.length ? all[all.length - 1]! : null;
}

export interface Pos {
  x: number;
  y: number;
}

export interface Moon {
  i: number;
  pos: Pos;
  /** order moons cannot be claimed; Big Orders fly there */
  order: boolean;
  bonus: ResId;
  /** 0..5 look variant */
  look: number;
}

const BONUS: ResId[] = ["fizz", "crumbs", "jam"];

/** 12 moons per season, positions on the 1000 x 1000 map from S; order moons sit on the rim */
export function moons(seed: number): Moon[] {
  const out: Moon[] = [];
  for (let i = 0; i < C.MOONS; i++) {
    const order = C.ORDER_MOONS.includes(i);
    const r = rngAt(seed, "moon", i);
    let pos: Pos;
    if (order) {
      // the four corners, jittered
      const cx = (i & 1) === 0 ? 60 : 940;
      const cy = (i & 2) === 0 ? 60 : 940;
      pos = { x: cx + imod(r, 41) - 20, y: cy + imod(r >>> 8, 41) - 20 };
    } else {
      pos = { x: 150 + imod(r, 701), y: 150 + imod(r >>> 10, 701) };
    }
    out.push({ i, pos, order, bonus: BONUS[imod(rngAt(seed, "bonus", i), 3)]!, look: imod(r >>> 20, 6) });
  }
  return out;
}

export const DEPOT: Pos = { x: 500, y: 500 };

/** a player's pocket planet: a ring around the depot, angle and radius from hash(S, mxid) */
export function homePos(seed: number, mxid: string): Pos {
  const r = rngAt(seed, "home", mxid);
  return { x: 200 + imod(r, 601), y: 200 + imod(r >>> 12, 601) };
}

export function dist(a: Pos, b: Pos): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return isqrt(dx * dx + dy * dy);
}

/** travel time (ms) at speed bonus `speedPct` (100 = base); at least 30 s */
export function travelMs(a: Pos, b: Pos, speedPct: number): number {
  const t = idiv(dist(a, b) * C.TRAVEL_PER_UNIT * 100, speedPct);
  return t < 30 * C.SEC ? 30 * C.SEC : t;
}
