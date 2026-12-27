import { describe, expect, it } from "vitest";
import { C, Folder, fold, parseCheckpoint, simulateSeason, stateHash, type Checkpoint } from "../src";
import { shuffle } from "./helpers";

const run = (seed: number, players = 3, days = 4) => simulateSeason({ players, rhythm: 3, seed, days, keepActs: true });

describe("determinism", () => {
  it("same seed and commands give the same state hash, another seed another hash", () => {
    const a = run(7);
    const b = run(7);
    const c = run(8);
    expect(a.acts.length).toBeGreaterThan(20);
    expect(stateHash(a.room)).toBe(stateHash(b.room));
    expect(stateHash(a.room)).not.toBe(stateHash(c.room));
  });

  it("a fold from scratch equals the incremental fold the bots played on", () => {
    const r = run(11);
    const end = r.season.start + 4 * C.DAY;
    expect(stateHash(fold(r.season, r.acts, end))).toBe(stateHash(r.room));
  });

  it("gives the same state for any arrival order (500 permutations)", () => {
    const r = run(3, 3, 2);
    const end = r.season.start + 2 * C.DAY;
    const want = stateHash(fold(r.season, r.acts, end));
    for (let i = 0; i < 500; i++) expect(stateHash(fold(r.season, shuffle(r.acts, i + 1), end))).toBe(want);
  });

  it("a late event with an earlier ts is folded into its place (recompute)", () => {
    const r = run(5);
    const end = r.season.start + 4 * C.DAY;
    const want = stateHash(fold(r.season, r.acts, end));
    const late = r.acts[Math.floor(r.acts.length / 2)]!;
    const without = r.acts.filter((a) => a !== late);
    const f = new Folder(r.season);
    for (const a of without) f.push(a);
    f.runTo(end);
    expect(f.push(late)).toBe(false); // the folder asks for a recompute
    expect(stateHash(fold(r.season, [...without, late], end))).toBe(want);
  });

  it("replay from the full log equals replay from checkpoints (same cut) + tail", () => {
    const r = run(9, 3, 5);
    const end = r.season.start + 5 * C.DAY;
    const want = stateHash(fold(r.season, r.acts, end));
    for (const cutH of [20, 49, 77, 101]) {
      const cut = r.season.start + cutH * C.HOUR + 1234;
      const f = new Folder(r.season);
      for (const a of r.acts) if (a.ts <= cut) f.push(a);
      f.runTo(cut);
      const cps: Record<string, Checkpoint> = {};
      for (const m of Object.keys(f.room.players)) cps[m] = JSON.parse(JSON.stringify(f.checkpoint(m, cut)));
      const tail = r.acts.filter((a) => a.ts > cut);
      expect(stateHash(fold(r.season, tail, end, { checkpoints: cps })), `cut ${cutH}h`).toBe(want);
      // with the whole log present as well
      expect(stateHash(fold(r.season, r.acts, end, { checkpoints: cps })), `cut ${cutH}h full`).toBe(want);
    }
  });

  it("replay from staggered checkpoints (one per player, different times) with the log equals the full replay", () => {
    const r = run(13, 3, 5);
    const end = r.season.start + 5 * C.DAY;
    const want = stateHash(fold(r.season, r.acts, end));
    const names = Object.keys(r.room.players).sort();
    const cps: Record<string, Checkpoint> = {};
    names.forEach((m, i) => {
      const cut = r.season.start + (30 + i * 17) * C.HOUR + 777;
      const f = new Folder(r.season);
      for (const a of r.acts) if (a.ts <= cut) f.push(a);
      f.runTo(cut);
      cps[m] = f.checkpoint(m, cut)!;
    });
    expect(stateHash(fold(r.season, r.acts, end, { checkpoints: cps }))).toBe(want);
  });

  it("checkpoint restarts match the full replay over many seeds, room sizes and rhythms", () => {
    for (let seed = 1; seed <= 24; seed++) {
      const players = 2 + (seed % 5);
      const r = simulateSeason({ players, rhythm: [1, 2, 4], seed, days: 8, keepActs: true });
      const end = r.season.start + 8 * C.DAY;
      const want = stateHash(fold(r.season, r.acts, end));
      for (const mode of ["cut", "staggered"] as const) {
        const cps: Record<string, Checkpoint> = {};
        Object.keys(r.room.players).sort().forEach((m, i) => {
          const cut = r.season.start + (mode === "cut" ? 70 : 30 + i * 13 + seed) * C.HOUR + 777;
          const f = new Folder(r.season);
          for (const a of r.acts) if (a.ts <= cut) f.push(a);
          f.runTo(cut);
          const cp = f.checkpoint(m, cut);
          if (cp) cps[m] = JSON.parse(JSON.stringify(cp));
        });
        expect(stateHash(fold(r.season, r.acts, end, { checkpoints: cps })), `seed ${seed} ${mode}`).toBe(want);
      }
    }
  });

  it("checkpoints survive JSON and are rejected when tampered with", () => {
    const r = run(21, 2, 2);
    const f = new Folder(r.season);
    for (const a of r.acts) f.push(a);
    f.runTo(r.season.start + 2 * C.DAY);
    const m = Object.keys(f.room.players)[0]!;
    const cp = JSON.parse(JSON.stringify(f.checkpoint(m, 1)));
    expect(parseCheckpoint(cp, 1)).not.toBeNull();
    expect(parseCheckpoint(cp, 2)).toBeNull();
    const bad = JSON.parse(JSON.stringify(cp));
    bad.player.res.jam += 1000;
    expect(parseCheckpoint(bad)).toBeNull();
    expect(parseCheckpoint({ ...cp, player: { ...cp.player, bld: { ...cp.player.bld, well: 99 } } })).toBeNull();
    expect(parseCheckpoint({ ...cp, pad: "x".repeat(30_000) })).toBeNull();
    expect(parseCheckpoint(null)).toBeNull();
    expect(parseCheckpoint([])).toBeNull();
  });

  it("folds a 21-day season of 8 players with 30 acts a day fast", () => {
    const r = simulateSeason({ players: 8, rhythm: 4, seed: 2, keepActs: true });
    const t0 = performance.now();
    fold(r.season, r.acts, r.season.start + C.SEASON_MS);
    const ms = performance.now() - t0;
    expect(r.acts.length).toBeGreaterThan(600);
    expect(ms).toBeLessThan(1500); // the phone target (< 50 ms) is reached with memoised checkpoints
  });
});
