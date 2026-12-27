import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  C, Folder, MEDALS, SHIFT_JAM, buildDigest, diff, fold, medalsEarned, mergeInto, parseDigest, progressOf, responderDelay, shiftTasks, simulateSeason,
  utcDay, type Checkpoint, type RawEv,
} from "../src";
import { A, B, S, T0, act, look } from "./helpers";

const SRC = join(__dirname, "../src");

/** strip comments and string literals so only code is checked */
function code(file: string): string {
  const s = readFileSync(join(SRC, file), "utf8");
  return s
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
}

describe("sim hygiene", () => {
  const files = readdirSync(SRC).filter((f) => f.endsWith(".ts"));
  it("has no Math.random, no Date and no float literals in packages/sim/src", () => {
    for (const f of files) {
      const c = code(f);
      expect(c, f).not.toMatch(/Math\.random/);
      expect(c, f).not.toMatch(/\bDate\b/);
      expect(c, f).not.toMatch(/\b\d+\.\d+/);
      expect(c, f).not.toMatch(/Math\.(sqrt|pow|sin|cos|tan|exp|log|round|ceil|fround|hypot|atan2?)\b/);
      expect(c, f).not.toMatch(/\*\*/);
      expect(c, f).not.toMatch(/performance\.now/);
    }
  });
  it("divides only through idiv (math.ts is the one exception)", () => {
    for (const f of files) {
      if (f === "math.ts") continue;
      // after removing comments and strings, a lone "/" can only be a division or a regex
      expect(code(f).replace(/\/\//g, ""), f).not.toMatch(/[^/*]\/[^/*]/);
    }
  });
});

describe("digest", () => {
  const r = simulateSeason({ players: 3, rhythm: 2, seed: 4, days: 3, keepActs: true });
  const raws: RawEv[] = r.acts.map((a) => ({ event_id: a.id, sender: a.sender, origin_server_ts: a.ts, content: { v: 1, season: 1, cmds: a.cmds } }));
  const f = new Folder(r.season);
  for (const a of r.acts) f.push(a);
  f.runTo(r.season.start + 3 * C.DAY);
  const kiosks: Record<string, Checkpoint> = {};
  for (const m of Object.keys(f.room.players)) kiosks[m] = f.checkpoint(m, 5)!;

  it("round-trips through JSON and stays under the size limit", () => {
    const d = buildDigest(1, null, kiosks, raws, "$hello");
    const back = parseDigest(JSON.parse(JSON.stringify(d)));
    expect(back).not.toBeNull();
    expect(Object.keys(back!.kiosks).sort()).toEqual(Object.keys(kiosks).sort());
    expect(back!.acts.length).toBe(d.acts.length);
    expect(JSON.stringify(d).length).toBeLessThanOrEqual(60_000);
    expect(back!.re).toBe("$hello");
  });

  it("drops bad checkpoints and acts, rejects malformed digests", () => {
    const d = JSON.parse(JSON.stringify(buildDigest(1, null, kiosks, raws)));
    const m = Object.keys(d.kiosks)[0]!;
    d.kiosks[m].player.res.fizz += 1;
    d.acts.push({ event_id: "$bad", sender: "x", origin_server_ts: 1, content: {} });
    const back = parseDigest(d)!;
    expect(back.kiosks[m]).toBeUndefined();
    expect(back.acts.some((a) => a.event_id === "$bad")).toBe(false);
    expect(parseDigest({ v: 2, season: 1, kiosks: {}, acts: [] })).toBeNull();
    expect(parseDigest({ v: 1, season: 1, kiosks: [], acts: [] })).toBeNull();
    expect(parseDigest({ v: 1, season: 1, kiosks: {}, acts: {} })).toBeNull();
    expect(parseDigest("x")).toBeNull();
  });

  it("merging is add-only and keeps the newer checkpoint", () => {
    const acts = new Map<string, RawEv>();
    const ks: Record<string, Checkpoint> = {};
    const d = buildDigest(1, null, kiosks, raws);
    expect(mergeInto(acts, ks, d).newActs).toBe(d.acts.length);
    expect(mergeInto(acts, ks, buildDigest(1, null, {}, raws.slice(0, 3))).newActs).toBe(0);
    const m = Object.keys(kiosks)[0]!;
    const older = { ...kiosks[m]!, at: kiosks[m]!.at - 1000 };
    expect(mergeInto(acts, ks, { v: 1, season: 1, seasonEv: null, kiosks: { [m]: older }, acts: [] }).newKiosks).toBe(0);
    expect(ks[m]!.at).toBe(kiosks[m]!.at);
    expect(acts.size).toBe(d.acts.length);
  });

  it("the digest replays to the same state as the full log (checkpoints + its acts)", () => {
    const d = parseDigest(JSON.parse(JSON.stringify(buildDigest(1, null, kiosks, raws))))!;
    const end = r.season.start + 3 * C.DAY;
    expect(fold(r.season, r.acts, end, { checkpoints: d.kiosks }).machine).toEqual(fold(r.season, r.acts, end).machine);
  });

  it("responder delays are ranked and limited to 5 responders", () => {
    expect(responderDelay(0, 0)).toBe(500);
    expect(responderDelay(4, 0)).toBe(10500);
    expect(responderDelay(5, 0)).toBeNull();
    expect(responderDelay(1, 10_000)! - responderDelay(0, 0)!).toBeLessThan(3200);
  });
});

describe("shift card, medals, progress, fx", () => {
  it("three tasks per day, the first is a build; solo has no help or gift task", () => {
    for (let d = 0; d < 50; d++) {
      const t = shiftTasks(S.seed, A, 20000 + d, 9, true);
      expect(t.length).toBe(3);
      expect(t[0]).toBe("build");
      expect(new Set(t).size).toBe(3);
      expect(shiftTasks(S.seed, A, 20000 + d, 9, true)).toEqual(t);
      const solo = shiftTasks(S.seed, A, 20000 + d, 9, false);
      expect(solo.includes("help") || solo.includes("gift")).toBe(false);
      expect(shiftTasks(S.seed, A, 20000 + d, 1, false).every((k) => k === "build" || k === "make")).toBe(true);
    }
  });

  it("stars count today's tasks and pay a little Star Jam", () => {
    const day = utcDay(T0 + 1000);
    const r0 = fold(S, [act(A, T0 + 1000, [look("a")])], T0 + 2000);
    const r1 = fold(S, [act(A, T0 + 1000, [{ k: "build", b: "well" }])], T0 + 2000);
    expect(r1.players[A]!.shift.day).toBe(day);
    expect(progressOf(r0, A, T0 + 2000).stars).toBe(0);
    expect(progressOf(r1, A, T0 + 2000).stars).toBe(1);
    expect(r1.players[A]!.res.jam).toBe(SHIFT_JAM);
    expect(progressOf(r1, A, T0 + 2 * C.DAY).stars).toBe(0);
    expect(progressOf(r1, A, T0 + 2000).level).toBe(1);
    expect(progressOf(r1, B, T0 + 2000)).toEqual({ stars: 0, level: 1 });
  });

  it("medals follow from the folded state", () => {
    const r = simulateSeason({ players: 3, rhythm: 4, seed: 6, days: 10 });
    const m = medalsEarned(r.room, "@bot01:lab");
    expect(m).toContain("open_all_night");
    expect(m).toContain("happy_crowd");
    expect(MEDALS.map((x) => x.id)).toEqual(expect.arrayContaining(m));
    expect(medalsEarned(r.room, "@nobody:x")).toEqual([]);
  });

  it("diff reports builds, landings and swarms for the renderer", () => {
    const acts = [act(A, T0 + 1000, [{ k: "build", b: "well" }])];
    const a = fold(S, acts, T0 + 2000);
    const b = fold(S, acts, T0 + 5 * C.MIN);
    const fx = diff(a, b);
    expect(fx).toContainEqual({ k: "pop", who: A, what: "well", level: 1 });
    expect(fx.some((x) => x.k === "served" && x.swarm === 0)).toBe(true);
    expect(diff(null, b)).toEqual([]);
  });
});
