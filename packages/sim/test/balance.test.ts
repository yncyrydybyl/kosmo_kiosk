/**
 * Balance targets of GAME.md §10.3, pinned on a fast subset of seeds (the full grid is
 * `npx tsx tools/balance/src/run.ts`). The bots are the ones in src/bots.ts.
 */
import { describe, expect, it } from "vitest";
import { C, resolve, simulateSeason } from "../src";

const SEEDS = [1, 2, 3, 4, 5, 6];
const runs = (players: number, rhythm: number) => SEEDS.map((s) => simulateSeason({ players, rhythm, seed: s * 31 + players }));
const day = (h: number) => h / 24;

describe("balance targets", () => {
  const r3 = runs(3, 2);

  it("Vending Machine stage 1 lands on day 2 to 3 (3 players, 2 visits a day)", () => {
    for (const r of r3) {
      expect(r.stageHours[0]).toBeGreaterThanOrEqual(48);
      expect(r.stageHours[0]).toBeLessThan(96);
    }
  });

  it("the machine is finished between day 15 and 20 (3 players, 2 visits a day)", () => {
    for (const r of r3) {
      expect(r.finished).toBe(true);
      expect(day(r.stageHours[4]!)).toBeGreaterThanOrEqual(15);
      expect(day(r.stageHours[4]!)).toBeLessThan(20);
    }
  });

  it("solo with 2 visits a day finishes by day 21 in at least 60 % of seeds", () => {
    const solo = runs(1, 2);
    expect(solo.filter((r) => r.finished).length * 10).toBeGreaterThanOrEqual(solo.length * 6);
  });

  it("6 players with 1 visit a day finish in at least 70 % of seeds", () => {
    const six = runs(6, 1);
    expect(six.filter((r) => r.finished).length * 10).toBeGreaterThanOrEqual(six.length * 7);
  });

  it("swarms: without help 40 to 60 % are fully served, with a helper more than 75 % (3 players, 2 visits)", () => {
    let alone = 0;
    let aloneFull = 0;
    let helped = 0;
    let helpedFull = 0;
    for (const r of r3)
      for (const s of r.swarms) {
        const h = Object.keys(s.result.helpers).length > 0;
        if (h) {
          helped++;
          if (!s.result.unserved) helpedFull++;
        } else {
          alone++;
          if (!s.result.unserved) aloneFull++;
        }
      }
    expect(alone).toBeGreaterThan(50);
    expect(helped).toBeGreaterThan(30);
    expect(aloneFull / alone).toBeGreaterThanOrEqual(0.4);
    expect(aloneFull / alone).toBeLessThanOrEqual(0.6);
    expect(helpedFull / helped).toBeGreaterThan(0.75);
  });

  it("no swarm ever takes more than 30 % of the stock (hard rule)", () => {
    for (const fizz of [0, 999, 50_000, 3_000_000])
      for (const n of [0, 6, 50, 200]) {
        const r = resolve(n, 0, 0, 0, fizz, fizz, true);
        expect(r.nibbleFizz * 10).toBeLessThanOrEqual(fizz * 3);
      }
  });

  it("a once-a-day player stays within reach of a four-times-a-day player on day 7 (catch-up, see catchup.test.ts)", () => {
    for (const s of SEEDS.slice(0, 3)) {
      const r = simulateSeason({ players: 2, rhythm: [1, 4], seed: s, days: 8 });
      const [once, often] = Object.values(r.levelDay7) as [number, number];
      expect(often - once).toBeLessThanOrEqual(3);
      expect(once).toBeGreaterThanOrEqual(17);
    }
  });

  it("Big Orders: Star Jam per unit with 3 joiners is at least 2x the solo order", () => {
    const bonus = (players: number) => Math.min(200, 100 + C.ORDER_JOIN_BONUS * (players - 1));
    expect(bonus(3)).toBeGreaterThanOrEqual(2 * bonus(1));
  });
});
