/** Nomling swarms: schedule, target, size and the resolution formula (GAME.md §3.6). */
import { C } from "./content";
import { idiv, imod, pct } from "./math";
import { rngAt } from "./rng";
import { dayOf } from "./season";
import type { SeasonInfo } from "./types";

const cache = new Map<string, number[]>();

/** arrival times T_1..T_K of all swarms of the season (index 0 unused = season start) */
export function swarmTimes(s: SeasonInfo): number[] {
  const key = s.seed + ":" + s.start;
  const hit = cache.get(key);
  if (hit) return hit;
  const out = [s.start];
  const end = s.start + C.SEASON_MS;
  let t = s.start;
  for (let i = 1; ; i++) {
    t += C.SWARM_GAP_MIN + imod(rngAt(s.seed, i), C.SWARM_GAP_SPREAD);
    if (t >= end) break;
    out.push(t);
  }
  if (cache.size > 32) cache.clear();
  cache.set(key, out);
  return out;
}

export const decideTime = (T: number) => T - C.SWARM_DECIDE;
export const announceTime = (T: number, stage: number) => T - (stage >= 3 ? C.SWARM_ANNOUNCE_GLASS : C.SWARM_ANNOUNCE);

/** candidates: players with a valid act in the 48 h before the decision, sorted by mxid */
export function candidates(lastAct: Record<string, number>, at: number): string[] {
  return Object.keys(lastAct)
    .filter((m) => lastAct[m]! > at - C.ACTIVE_WINDOW && lastAct[m]! <= at)
    .sort();
}

export function pickTarget(seed: number, k: number, cands: string[], prev: string | null): string | null {
  if (!cands.length) return null;
  const pool = cands.length > 1 && prev ? cands.filter((c) => c !== prev) : cands;
  return pool[imod(rngAt(seed, k, "target"), pool.length)]!;
}

export function swarmSize(s: SeasonInfo, T: number, active: number, targetLevel: number): number {
  const day = dayOf(s, T);
  const n = idiv((10 + 3 * day) * (100 + 15 * (active - 1)), 100);
  const cap = 8 * targetLevel + 10;
  return n < cap ? n : cap;
}

/** neighbour kiosks help a solo player now and then */
export function botZips(seed: number, k: number, active: number): number {
  if (active !== 1) return 0;
  if (imod(rngAt(seed, k, "bot"), 3) !== 0) return 0;
  return 1 + imod(rngAt(seed, k, "botn"), C.BOT_MAX_ZIPS);
}

export interface Resolution {
  calmed: number;
  served: number;
  unserved: number;
  useFizz: number;
  useCrumbs: number;
  nibbleFizz: number;
  nibbleCrumbs: number;
}

/** the resolution at T_k, pure integer math (stock in milli) */
export function resolve(n: number, drones: number, jingle: number, zips: number, fizz: number, crumbs: number, nibble: boolean): Resolution {
  const calmedRaw = drones * (C.DRONE_CALMS + jingle);
  const calmed = calmedRaw < n ? calmedRaw : n;
  const capacity = C.ZIP_SERVES * zips;
  const stockServes = Math.min(idiv(fizz, 1000), idiv(crumbs, 2000));
  const served = Math.min(n - calmed, capacity, stockServes);
  const unserved = n - calmed - served;
  const useFizz = served * 1000;
  const useCrumbs = served * 2000;
  const leftF = fizz - useFizz;
  const leftC = crumbs - useCrumbs;
  const bite = unserved * C.NIBBLE_PER;
  const nibbleFizz = nibble ? Math.min(bite, pct(leftF, C.NIBBLE_MAX_PCT)) : 0;
  const nibbleCrumbs = nibble ? Math.min(bite, pct(leftC, C.NIBBLE_MAX_PCT)) : 0;
  return { calmed, served, unserved, useFizz, useCrumbs, nibbleFizz, nibbleCrumbs };
}
