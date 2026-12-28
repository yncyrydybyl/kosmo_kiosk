/**
 * Catch-up for quiet players (GAME.md §5): the catch-up crew (queue slots, build discount for a kiosk
 * behind PACE) and the backroom (stock above the shelves after a long absence). Both read only the
 * player's own state and the time, so every fold agrees on them.
 */
import { describe, expect, it } from "vitest";
import {
  C, PACE, advance, buildCost, buildCostFor, buildTime, buildTimeFor, caps, catchUpPct, fold, levelsBehind, newPlayer, queueMax,
  simulateSeason, type Player,
} from "../src";
import { A, B, S, T0, act, look } from "./helpers";

const lvl1 = () => newPlayer(S, A, T0);
const withBld = (sum: number): Player => {
  const p = lvl1();
  p.bld = { well: sum, quarry: 0, press: 0, wheel: 0, shelves: 0, garage: 0, kitchen: 0 };
  return p;
};

describe("catch-up crew", () => {
  it("counts levels behind PACE of the season day; the leader gets nothing", () => {
    const day5 = T0 + 5 * C.DAY + C.HOUR;
    expect(levelsBehind(S, lvl1(), T0 + C.HOUR)).toBe(0);
    expect(levelsBehind(S, lvl1(), day5)).toBe(PACE[5]! - 1);
    expect(levelsBehind(S, withBld(3 * PACE[5]!), day5)).toBe(0);
    expect(levelsBehind(S, withBld(3 * (PACE[5]! + 4)), day5)).toBe(0);
    // after the last PACE day the last value holds
    expect(levelsBehind(S, lvl1(), T0 + 40 * C.DAY)).toBe(PACE[PACE.length - 1]! - 1);
  });

  it("one more queue slot and 10 % off per level behind, both capped", () => {
    const day5 = T0 + 5 * C.DAY;
    const one = withBld(3 * (PACE[5]! - 1));
    expect(queueMax(S, one, day5)).toBe(C.BUILD_QUEUE + 1);
    expect(catchUpPct(S, one, day5)).toBe(C.CATCHUP_PCT);
    expect(queueMax(S, lvl1(), day5)).toBe(C.BUILD_QUEUE + C.CATCHUP_SLOTS);
    expect(catchUpPct(S, lvl1(), day5)).toBe(C.CATCHUP_MAX_PCT);
    const full = buildCost("well", 5);
    const cut = buildCostFor(S, lvl1(), "well", 5, day5);
    expect(cut.fizz).toBe(Math.floor((full.fizz * (100 - C.CATCHUP_MAX_PCT)) / 100));
    expect(buildTimeFor(S, lvl1(), "well", 5, day5)).toBe(Math.floor((buildTime("well", 5) * (100 - C.CATCHUP_MAX_PCT)) / 100));
    expect(buildCostFor(S, lvl1(), "well", 5, T0 + 1000)).toEqual(full);
  });

  it("a late joiner on day 5 queues the catch-up slots and pays the discounted price", () => {
    const t = T0 + 5 * C.DAY + C.HOUR;
    const cmds = [look("Lia"), { k: "build" as const, b: "well" as const }, { k: "build" as const, b: "quarry" as const }];
    const r = fold(S, [act(B, t, cmds)], t + 1000);
    const p = r.players[B]!;
    expect(p.builds.map((j) => j.id)).toEqual(["well", "quarry"]);
    expect(p.builds[0]!.paid).toEqual(buildCostFor(S, newPlayer(S, B, t), "well", 1, t));
    expect(p.builds[0]!.paid.fizz).toBeLessThan(buildCost("well", 1).fizz);
    expect(p.builds[0]!.end - p.builds[0]!.start).toBeLessThan(buildTime("well", 1));
  });
});

describe("backroom", () => {
  const fresh = (lastAct: number): Player => {
    const p = withBld(0);
    p.bld = { ...p.bld, well: 6, quarry: 6, wheel: 6, shelves: 1 };
    p.res = { fizz: 0, crumbs: 0, jam: 0 };
    p.lastAct = lastAct;
    p.t = lastAct;
    return p;
  };

  it("a short absence stops at the shelves, a long one stacks up to one more shelf-load", () => {
    const cap = caps(fresh(T0), 0);
    const short = fresh(T0);
    advance(short, T0 + C.BACKROOM_AFTER - C.MIN, S.seed, 0);
    expect(short.res.fizz).toBe(cap.fizz);
    const long = fresh(T0);
    advance(long, T0 + 3 * C.DAY, S.seed, 0);
    expect(long.res.fizz).toBe(Math.floor((cap.fizz * (100 + C.BACKROOM_PCT)) / 100));
    // nothing for a player who never acted (lastAct 0)
    const never = fresh(0);
    never.t = T0;
    advance(never, T0 + 3 * C.DAY, S.seed, 0);
    expect(never.res.fizz).toBe(cap.fizz);
  });

  it("is closed form: one step or many steps across the backroom start give the same stock", () => {
    const end = T0 + C.BACKROOM_AFTER + 9 * C.HOUR + 12_345;
    const one = fresh(T0);
    advance(one, end, S.seed, 0);
    for (const cuts of [[C.BACKROOM_AFTER - 1], [C.BACKROOM_AFTER], [C.BACKROOM_AFTER + 1], [3 * C.HOUR, C.BACKROOM_AFTER + 7, 25 * C.HOUR]]) {
      const many = fresh(T0);
      for (const c of cuts) advance(many, T0 + c, S.seed, 0);
      advance(many, end, S.seed, 0);
      expect({ res: many.res, frac: many.frac }).toEqual({ res: one.res, frac: one.frac });
    }
  });
});

describe("balance: a once-a-day player keeps up (GAME.md §10.3 soft target, about 2 levels)", () => {
  it("is at most 3 and on average at most 2.5 kiosk levels behind a four-times-a-day player on day 7", () => {
    const gaps: number[] = [];
    for (let s = 1; s <= 12; s++) {
      const r = simulateSeason({ players: 2, rhythm: [1, 4], seed: s, days: 8 });
      const [once, often] = Object.values(r.levelDay7) as [number, number];
      gaps.push(often - once);
    }
    expect(Math.max(...gaps)).toBeLessThanOrEqual(3);
    expect(gaps.reduce((a, b) => a + b, 0) / gaps.length).toBeLessThanOrEqual(2.5);
  });
});
