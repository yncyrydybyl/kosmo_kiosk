import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { C, seasonEnd } from "@kosmo/sim";
import { resetReported } from "../src/net/marcade";
import { BATCH_MS, Store } from "../src/state";
import { emptySeen, giftsComing, giftsToMe, unseenCrowd, incomingForMe, readyRows, recap, seasonDay, vehHome, zipsHome } from "../src/ui/derive";
import { dur } from "../src/i18n";
import { FakeRoom, Hub, MemoryStorage } from "./helpers";

const T0 = Date.UTC(2026, 11, 27, 9, 0, 0);
const step = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function player(hub: Hub, me: string) {
  const s = new Store(new FakeRoom(hub, me), { storage: new MemoryStorage(), random: () => 0.5 });
  await s.load();
  return s;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  resetReported();
});
afterEach(() => vi.useRealTimers());

describe("screens derived from the room", () => {
  it("shows the practice crowd, a finished build once, gifts and the recap", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    const p = a.foundSeason();
    await step(4100);
    await p;
    const b = await player(hub, "@b:x");
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    a.command({ k: "build", b: "well" });
    b.command({ k: "look", sign: 3, awning: 4, name: "Ben" });
    await step(BATCH_MS + 500);
    a.tick();
    const r = a.view!;
    const now = Date.now();
    const inc = incomingForMe(r, "@a:x", now)!;
    expect(inc.practice).toBe(true);
    expect(inc.n).toBe(C.PRACTICE_N);
    expect(seasonDay(r, now)).toBe(1);
    const rows = readyRows(r, "@a:x", now, emptySeen(), () => false);
    expect(rows[0]!.k).toBe("practice");
    expect(rows.length).toBeLessThanOrEqual(4);

    // the well finishes: "built" shows until it is acknowledged
    await step(5 * 60_000);
    a.tick();
    const seen = emptySeen();
    const r2 = a.view!;
    expect(readyRows(r2, "@a:x", Date.now(), seen, () => false).some((x) => x.k === "built")).toBe(true);
    seen.bld.well = r2.players["@a:x"]!.bld.well;
    expect(readyRows(r2, "@a:x", Date.now(), seen, () => false).some((x) => x.k === "built")).toBe(false);

    // a gift from Ann lands at Ben's
    const zips = zipsHome(a.mine()!);
    expect(a.command({ k: "gift", to: "@b:x", fizz: 20, crumbs: 0, jam: 0, by: "zip" })).toBeNull();
    expect(zipsHome(a.mine()!)).toBe(zips - 1);
    expect(vehHome(a.mine()!, "zip")).toBe(zips - 1);
    await step(BATCH_MS + 500);
    b.tick();
    // Ben sees the gift on its way before it lands
    const coming = giftsComing(b.view!, "@b:x", Date.now());
    expect(coming.length).toBe(1);
    expect(readyRows(b.view!, "@b:x", Date.now(), emptySeen(), () => false).some((x) => x.k === "giftComing")).toBe(true);
    await step(BATCH_MS + 3 * 3600_000);
    b.tick();
    const g = giftsToMe(b.view!, "@b:x");
    expect(g.length).toBe(1);
    expect(g[0]!.from).toBe("@a:x");
    expect(recap(b.view!).gifts).toBeGreaterThanOrEqual(1);
  });

  it("shows a crowd result that came while away until it is acknowledged, and only looks back once the season is over", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    const p = a.foundSeason();
    await step(4100);
    await p;
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(BATCH_MS + 500);
    a.tick();
    const r = structuredClone(a.view!);
    const me = r.players["@a:x"]!;
    me.swLog.push({ k: 6, n: 13, calmed: 0, served: 12, unserved: 1, helpers: {} });
    const seen = emptySeen();
    const now = Date.now();
    expect(unseenCrowd(r, "@a:x", seen)?.k).toBe(6);
    const row = readyRows(r, "@a:x", now, seen, () => false).find((x) => x.k === "crowd");
    expect(row).toMatchObject({ k: "crowd", swarm: 6, n: 13, served: 12, unserved: 1 });
    seen.crowd = 6;
    expect(readyRows(r, "@a:x", now, seen, () => false).some((x) => x.k === "crowd")).toBe(false);

    // season over: no build or shift prompts, only the "over" row
    const end = seasonEnd(r.season) + 1000;
    const over = readyRows(r, "@a:x", end, seen, () => false);
    expect(over.map((x) => x.k)).toEqual(["over"]);
  });

  it("writes long times in days", () => {
    expect(dur(50 * 3600_000)).toBe("2 d 2 h");
    expect(dur(2 * 3600_000 + 5 * 60_000)).toBe("2 h 05 min");
  });
});
