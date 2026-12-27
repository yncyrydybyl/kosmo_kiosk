/** The daily Shift Card: three small tasks per player and UTC day (GAME.md §4.1). */
import { SHIFT_POOL } from "./content";
import { imod } from "./math";
import { rngAt } from "./rng";
import type { CmdKind, Player } from "./types";

/**
 * Tasks for one day. The first is always "queue a build"; two more come from the pool of what the
 * player can do at its kiosk level. Help and gift tasks need somebody else in the room.
 */
export function shiftTasks(seed: number, mxid: string, day: number, level: number, others: boolean): CmdKind[] {
  const pool = SHIFT_POOL.filter((x) => x.level <= level && (others || (x.k !== "help" && x.k !== "gift"))).map((x) => x.k as CmdKind);
  const out: CmdKind[] = ["build"];
  for (let i = 0; out.length < 3 && pool.length; i++) {
    const j = imod(rngAt(seed, "shift", mxid, day, i), pool.length);
    out.push(pool.splice(j, 1)[0]!);
  }
  return out;
}

/** stars of today (0..3) */
export function shiftStars(p: Player, day: number): number {
  if (p.shift.day !== day) return 0;
  let n = 0;
  for (let i = 0; i < 3; i++) if (p.shift.done & (1 << i)) n++;
  return n;
}
