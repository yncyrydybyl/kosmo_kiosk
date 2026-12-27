/** The Galaxy's Biggest Vending Machine: stage costs, points (GAME.md §3.10). */
import { C } from "./content";
import { idiv } from "./math";
import type { Res } from "./types";

export const STAGES = 5;

/** points of a contribution: 1 per 10 Fizz or Crumbs, 1 per Star Jam (whole units) */
export const contribPoints = (cargo: Res) => idiv(cargo.fizz + cargo.crumbs, 10 * C.UNIT) + idiv(cargo.jam, C.UNIT);

export function activeIn(lastAct: Record<string, number>, t: number, window: number): number {
  let n = 0;
  for (const m in lastAct) if (lastAct[m]! > t - window && lastAct[m]! <= t) n++;
  return n;
}

/** cost of stage s (0-based) at time t: grows with every player active in the last 3 days */
export function stageCost(s: number, lastAct: Record<string, number>, t: number): number {
  const a = activeIn(lastAct, t, C.STAGE_ACTIVE_WINDOW);
  const extra = a > 1 ? a - 1 : 0;
  return idiv((C.STAGE_COST[s] ?? 0) * (100 + C.STAGE_PER_PLAYER_PCT * extra), 100);
}
