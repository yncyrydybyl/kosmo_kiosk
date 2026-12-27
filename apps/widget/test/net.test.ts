import { describe, expect, it, vi } from "vitest";
import { parseShift } from "../src/clock";
import { CidSource } from "../src/net/ids";
import { reportMedal, reportProgress, resetReported } from "../src/net/marcade";
import { canSendState, openStateFor } from "../src/net/power";
import { answerDelay, responderRank } from "../src/net/sync";
import { MemoryStorage } from "./helpers";

describe("hello election", () => {
  const peers = ["@a:x", "@b:x", "@c:x", "@d:x", "@e:x", "@f:x", "@g:x"];
  it("gives every peer its own rank for a hello, the same on every client", () => {
    const ranks = peers.map((m) => responderRank("$hello1", m, peers));
    expect([...ranks].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(responderRank("$hello1", "@c:x", [...peers].reverse())).toBe(ranks[2]);
  });
  it("lets a different peer go first for different hellos", () => {
    const firsts = new Set<string>();
    for (let i = 0; i < 40; i++) firsts.add(peers.find((m) => responderRank("$h" + i, m, peers) === 0)!);
    expect(firsts.size).toBeGreaterThan(3);
  });
  it("answers in ranked delays, and not at all from rank 5 on", () => {
    const by = peers.map((m) => [responderRank("$h", m, peers), answerDelay("$h", m, peers, 699)] as const).sort((a, b) => a[0] - b[0]);
    for (const [rank, d] of by) {
      if (rank > 4) expect(d).toBeNull();
      else expect(d).toBe(500 + rank * 2500 + 699);
    }
  });
});

describe("command ids", () => {
  it("are <device8>:<counter>, unique and persisted", () => {
    const st = new MemoryStorage();
    const a = new CidSource(st, () => 0.1);
    const ids = [a.next(), a.next(), a.next()];
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]{8}:[a-z0-9]+$/);
      expect(id.length).toBeLessThanOrEqual(24);
    }
    const b = new CidSource(st, () => 0.9);
    expect(b.next().split(":")[0]).toBe(ids[0]!.split(":")[0]);
    expect(ids).not.toContain(b.next());
  });
  it("work without storage", () => {
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } as unknown as Storage;
    const a = new CidSource(broken);
    expect(a.next()).not.toBe(a.next());
  });
});

describe("clock shift", () => {
  it("parses &clock=", () => {
    expect(parseShift("+72h")).toBe(72 * 3_600_000);
    expect(parseShift("-30m")).toBe(-30 * 60_000);
    expect(parseShift("2d")).toBe(2 * 86_400_000);
    expect(parseShift("90s")).toBe(90_000);
    expect(parseShift("5")).toBe(5 * 3_600_000);
    expect(parseShift("soon")).toBe(0);
    expect(parseShift(null)).toBe(0);
  });
});

describe("power levels", () => {
  const pl = { users: { "@admin:x": 100 }, users_default: 0, state_default: 50, events: { "m.room.power_levels": 100 } };
  it("decides state or timeline for checkpoints up front", () => {
    expect(canSendState(null, "@a:x", "io.kosmo_kiosk.kiosk")).toBeNull();
    expect(canSendState(pl, "@a:x", "io.kosmo_kiosk.kiosk")).toBe(false);
    expect(canSendState(pl, "@admin:x", "io.kosmo_kiosk.kiosk")).toBe(true);
  });
  it("opens the kiosk type to level 0 without touching anything else", () => {
    const next = openStateFor(pl, "io.kosmo_kiosk.kiosk")!;
    expect(next.events).toEqual({ "m.room.power_levels": 100, "io.kosmo_kiosk.kiosk": 0 });
    expect(next.users).toEqual(pl.users);
    expect(openStateFor(next, "io.kosmo_kiosk.kiosk")).toBeNull();
  });
});

describe("Marcade medals and progress", () => {
  it("reports a medal once, with a localised name and the emoji, and ignores a refusing host", () => {
    resetReported();
    const marcade = vi.fn().mockRejectedValue(new Error("unknown action"));
    reportMedal({ marcade }, "happy_crowd");
    reportMedal({ marcade }, "happy_crowd");
    expect(marcade).toHaveBeenCalledTimes(1);
    expect(marcade.mock.calls[0]).toEqual(["io.marcade.medal", { id: "happy_crowd", name: "Happy Crowd", icon: "🥳" }]);
  });
  it("keeps stars in 0..3 and the level in 1..9999", () => {
    const marcade = vi.fn().mockResolvedValue({});
    reportProgress({ marcade }, 7, 0);
    expect(marcade.mock.calls[0]).toEqual(["io.marcade.progress", { stars: 3, level: 1 }]);
  });
  it("does nothing without a Marcade host", () => {
    expect(() => reportMedal({}, "moon_flags")).not.toThrow();
    expect(() => reportProgress({}, 1, 2)).not.toThrow();
  });
});
