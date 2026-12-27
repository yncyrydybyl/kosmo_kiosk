import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { C } from "@kosmo/sim";
import { resetReported } from "../src/net/marcade";
import { BATCH_MS, Store } from "../src/state";
import { emptySeen, giftsToMe, incomingForMe, readyRows, recap, seasonDay, vehHome, zipsHome } from "../src/ui/derive";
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
    await step(BATCH_MS + 3 * 3600_000);
    b.tick();
    const g = giftsToMe(b.view!, "@b:x");
    expect(g.length).toBe(1);
    expect(g[0]!.from).toBe("@a:x");
    expect(recap(b.view!).gifts).toBeGreaterThanOrEqual(1);
  });

  it("writes long times in days", () => {
    expect(dur(50 * 3600_000)).toBe("2 d 2 h");
    expect(dur(2 * 3600_000 + 5 * 60_000)).toBe("2 h 05 min");
  });
});
