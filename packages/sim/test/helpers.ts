import { C, Folder, fold, labSeason, type ActEv, type Checkpoint, type Cmd, type Player, type Room, type SeasonInfo } from "../src";

type DistOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type C0 = DistOmit<Cmd, "cid">;

export const A = "@ana:test";
export const B = "@ben:test";
export const D = "@dia:test";

export const S: SeasonInfo = labSeason(42);
export const T0 = S.start;

let n = 0;
/** an act with fresh cids */
export function act(sender: string, ts: number, cmds: C0[], id?: string): ActEv {
  n++;
  return {
    id: id ?? "$" + String(ts - T0).padStart(12, "0") + "-" + String(n).padStart(5, "0"),
    sender,
    ts,
    season: S.n,
    cmds: cmds.map((c, i) => ({ ...c, cid: (c as { cid?: string }).cid ?? "c" + n + "." + i }) as Cmd),
  };
}

export const look = (name: string): C0 => ({ k: "look", sign: 1, awning: 2, name });

/**
 * A room where the given players already exist with a rich, levelled kiosk (built by poking a
 * Folder, then turned into checkpoints at `at`). Folding acts after `at` from these checkpoints is a
 * pure fold, so permutation tests stay honest.
 */
export function richStart(players: string[], at = T0 + 10 * C.MIN, poke?: (p: Player) => void): { cps: Record<string, Checkpoint>; at: number } {
  const f = new Folder(S);
  players.forEach((m, i) => f.push(act(m, T0 + 60_000 + i * 1000, [look(m.slice(1, 4))])));
  f.runTo(T0 + 5 * C.MIN);
  for (const m of players) {
    const p = f.room.players[m]!;
    p.bld = { well: 8, quarry: 8, press: 4, wheel: 9, shelves: 8, garage: 6, kitchen: 3 };
    p.res = { fizz: 5000_000, crumbs: 5000_000, jam: 400_000 };
    p.veh = { zip: 20, truck: 2, barge: 4, drone: 0 };
    p.practiceDone = true;
    poke?.(p);
  }
  const r = f.runTo(at);
  const cps: Record<string, Checkpoint> = {};
  for (const m of players) cps[m] = f.checkpoint(m, at)!;
  void r;
  return { cps, at };
}

export function foldFrom(cps: Record<string, Checkpoint>, acts: ActEv[], now: number): Room {
  return fold(S, acts, now, { checkpoints: cps });
}

export function shuffle<T>(arr: T[], seed: number): T[] {
  const a = arr.slice();
  let s = seed >>> 0;
  for (let i = a.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
