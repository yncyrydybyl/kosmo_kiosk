import { describe, expect, it } from "vitest";
import {
  C, CAP, Folder, VEH_COST, advance, buildCost, buildTime, candidates, decideTime, fold, foundSeasons, homePos, kioskLevel, moons,
  newPlayer, parseAct, parseCmd, powerPm, resolve, splitLargestRemainder, stageCost, stateHash, swarmSize, swarmTimes, travelMs,
  type ActEv, type Room,
} from "../src";
import { A, B, D, S, T0, act, foldFrom, look, richStart, shuffle } from "./helpers";

const raw = (content: unknown, extra: Record<string, unknown> = {}) => ({ event_id: "$x1", sender: A, origin_server_ts: T0 + 1000, content, ...extra });

describe("parsing untrusted content", () => {
  it("accepts a good act and drops unknown commands", () => {
    const ev = parseAct(raw({ v: 1, season: 1, cmds: [{ k: "build", cid: "a:1", b: "well" }, { k: "fly", cid: "a:2" }, { k: "build", cid: "a:3", b: "castle" }] }));
    expect(ev?.cmds).toEqual([{ k: "build", cid: "a:1", b: "well" }]);
  });
  it("rejects malformed, wrong version, oversized and empty acts", () => {
    expect(parseAct(raw({ v: 2, season: 1, cmds: [{ k: "build", cid: "a", b: "well" }] }))).toBeNull();
    expect(parseAct(raw({ v: 1, season: 0, cmds: [{ k: "build", cid: "a", b: "well" }] }))).toBeNull();
    expect(parseAct(raw({ v: 1, season: 1, cmds: [] }))).toBeNull();
    expect(parseAct(raw({ v: 1, season: 1, cmds: "x" }))).toBeNull();
    expect(parseAct(raw(null))).toBeNull();
    expect(parseAct(raw({ v: 1, season: 1, cmds: [{ k: "build", cid: "a", b: "well" }], pad: "x".repeat(5000) }))).toBeNull();
    expect(parseAct(raw({ v: 1, season: 1, cmds: [{ k: "build", cid: "a", b: "well" }] }, { sender: "nobody" }))).toBeNull();
    expect(parseAct(raw({ v: 1, season: 1, cmds: [{ k: "build", cid: "a", b: "well" }] }, { origin_server_ts: 1.5 }))).toBeNull();
    expect(parseAct(raw({ v: 1, season: 1, to: 7, cmds: [{ k: "build", cid: "a", b: "well" }] }))).toBeNull();
  });
  it("cuts more than 8 commands to 8", () => {
    const cmds = Array.from({ length: 12 }, (_, i) => ({ k: "build", cid: "c" + i, b: "well" }));
    expect(parseAct(raw({ v: 1, season: 1, cmds }))?.cmds.length).toBe(8);
  });
  it("checks every field range", () => {
    expect(parseCmd({ k: "make", cid: "a", veh: "zip", n: 0 })).toBeNull();
    expect(parseCmd({ k: "make", cid: "a", veh: "zip", n: 21 })).toBeNull();
    expect(parseCmd({ k: "make", cid: "a", veh: "zip", n: 2.5 })).toBeNull();
    expect(parseCmd({ k: "gift", cid: "a", to: B, fizz: 5001, crumbs: 0, jam: 0, by: "zip" })).toBeNull();
    expect(parseCmd({ k: "gift", cid: "a", to: B, fizz: -1, crumbs: 0, jam: 0, by: "zip" })).toBeNull();
    expect(parseCmd({ k: "gift", cid: "a", to: B, fizz: 1, crumbs: 0, jam: 0, by: "rocket" })).toBeNull();
    expect(parseCmd({ k: "order.open", cid: "a", moon: 8, departIn: 599 })).toBeNull();
    expect(parseCmd({ k: "order.open", cid: "a", moon: 8, departIn: 21601 })).toBeNull();
    expect(parseCmd({ k: "claim", cid: "a", moon: 12 })).toBeNull();
    expect(parseCmd({ k: "build", cid: "x".repeat(25), b: "well" })).toBeNull();
    expect(parseCmd({ k: "build", b: "well" })).toBeNull();
    expect(parseCmd({ k: "look", cid: "a", sign: 8, awning: 0, name: "x" })).toBeNull();
    expect(parseCmd({ k: "look", cid: "a", sign: 1, awning: 0, name: "x".repeat(21) })).toBeNull();
    expect(parseCmd({ k: "look", cid: "a", sign: 1, awning: 0, name: "evil\u202eman" })).toBeNull();
    expect(parseCmd({ k: "look", cid: "a", sign: 1, awning: 0, name: "Mia 🌙" })).toEqual({ k: "look", cid: "a", sign: 1, awning: 0, name: "Mia 🌙" });
  });
});

describe("fold rules", () => {
  it("drops unaffordable and forbidden commands everywhere in the same way", () => {
    const acts = [
      act(A, T0 + 1000, [{ k: "build", b: "well" }]),
      act(A, T0 + 2000, [{ k: "build", b: "quarry" }]), // queued behind the well
      act(A, T0 + 3000, [{ k: "build", b: "press" }]), // locked
      act(A, T0 + 4000, [{ k: "make", veh: "zip", n: 20 }]), // garage full
      act(A, T0 + 5000, [{ k: "research", r: "fizzier" }]), // no kitchen
      act(A, T0 + 6000, [{ k: "build", b: "shelves" }, { k: "build", b: "wheel" }, { k: "build", b: "well" }]),
      act(A, T0 + 7000, [{ k: "build", b: "shelves" }]), // not enough
    ];
    const r = fold(S, acts, T0 + 10_000);
    const q = r.players[A]!.builds;
    expect(q.map((b) => b.id + b.L)).toEqual(["well1", "quarry1", "shelves2", "wheel1", "well2"]);
    // one build slot: each job starts when the one before it is done, levels of one building in order
    for (let i = 1; i < q.length; i++) expect(q[i]!.start).toBe(q[i - 1]!.end);
    expect(r.rejected.map((x) => x.reason)).toEqual(["locked", "garage full", "locked", "not enough"]);
    const rich = richStart([B], undefined, (p) => (p.res = { fizz: 90_000_000, crumbs: 90_000_000, jam: 9_000_000 }));
    const many = Array.from({ length: C.BUILD_QUEUE + 1 }, (_, i) => act(B, rich.at + 1000 + i, [{ k: "build", b: "well" }]));
    const rr = foldFrom(rich.cps, many, rich.at + 5000);
    expect(rr.players[B]!.builds.length).toBe(C.BUILD_QUEUE);
    expect(rr.rejected.map((x) => x.reason)).toEqual(["queue full"]);
    const spent = buildCost("well", 1);
    expect(r.players[A]!.res.fizz).toBeLessThanOrEqual(C.START_RES.fizz - spent.fizz + 10_000);
  });

  it("builds finish in closed form and production follows (the kiosk itself hums enough for a first well)", () => {
    const r = fold(S, [act(A, T0 + 1000, [{ k: "build", b: "well" }])], T0 + 1000 + buildTime("well", 1));
    expect(r.players[A]!.bld.well).toBe(1);
    const later = fold(S, [act(A, T0 + 1000, [{ k: "build", b: "well" }])], T0 + 1000 + buildTime("well", 1) + 60 * C.MIN);
    expect(later.players[A]!.res.fizz).toBeGreaterThan(r.players[A]!.res.fizz);
  });

  it("drops a repeated cid (exactly once)", () => {
    const a1 = act(A, T0 + 1000, [{ k: "make", veh: "zip", n: 1, cid: "dev1:1" } as never]);
    const a2 = act(A, T0 + 200_000, [{ k: "make", veh: "zip", n: 1, cid: "dev1:1" } as never]);
    const r = fold(S, [a1, a2], T0 + 400_000);
    expect(r.players[A]!.veh.zip).toBe(C.START_FLEET.zip + 1);
  });

  it("caps acts per sender at 12 per 10 minutes", () => {
    const acts = Array.from({ length: 14 }, (_, i) => act(A, T0 + 1000 + i * 1000, [look("A" + i)]));
    const r = fold(S, acts, T0 + 60_000);
    expect(r.players[A]!.name).toBe("A11");
    expect(r.rejected.filter((x) => x.reason === "too fast").length).toBe(2);
    const spread = Array.from({ length: 14 }, (_, i) => act(B, T0 + 1000 + i * 60_000, [look("B" + i)]));
    expect(fold(S, spread, T0 + 20 * C.MIN).players[B]!.name).toBe("B13");
  });

  it("holds acts from the far future until the clock passes them", () => {
    const fut = act(A, T0 + 20 * C.MIN, [look("future")]);
    expect(fold(S, [fut], T0 + 1000).players[A]).toBeUndefined();
    expect(fold(S, [fut], T0 + 16 * C.MIN).players[A]?.name).toBe("future"); // within 5 min of now
  });

  it("ignores acts of other seasons and after the season end", () => {
    const other = { ...act(A, T0 + 1000, [look("x")]), season: 2 };
    expect(fold(S, [other], T0 + 5000).players[A]).toBeUndefined();
    const late = act(A, T0 + C.SEASON_MS + 1000, [look("late")]);
    const r = fold(S, [late], T0 + C.SEASON_MS + 2000);
    expect(r.players[A]).toBeUndefined();
    expect(r.ended).toBe(true);
  });
});

describe("economy", () => {
  it("advancing in one step or in many gives exactly the same stock", () => {
    const p1 = newPlayer(S, A, T0);
    p1.bld = { well: 5, quarry: 7, press: 3, wheel: 4, shelves: 6, garage: 1, kitchen: 0 };
    p1.res = { fizz: 0, crumbs: 0, jam: 0 };
    const p2 = structuredClone(p1);
    advance(p1, T0 + 37 * C.HOUR + 12_345, S.seed, 1);
    let t = T0;
    let step = 1;
    while (t < T0 + 37 * C.HOUR + 12_345) {
      t = Math.min(t + step * 977, T0 + 37 * C.HOUR + 12_345);
      advance(p2, t, S.seed, 1);
      step = (step * 7 + 3) % 1013;
    }
    expect(p2.res).toEqual(p1.res);
    expect(p2.frac).toEqual(p1.frac);
  });

  it("missing Hum slows the mines, Shelves cap the stock", () => {
    const p = newPlayer(S, A, T0);
    p.bld = { well: 6, quarry: 6, press: 0, wheel: 1, shelves: 1, garage: 1, kitchen: 0 };
    expect(powerPm(p)).toBeLessThan(1000);
    p.bld.wheel = 20;
    expect(powerPm(p)).toBe(1000);
    advance(p, T0 + 5 * C.DAY, S.seed, 0);
    expect(p.res.fizz).toBe(CAP[1]! * C.UNIT);
  });

  it("kiosk level = building levels / 3, at least 1", () => {
    expect(kioskLevel(newPlayer(S, A, T0))).toBe(1);
    expect(kioskLevel({ bld: { well: 3, quarry: 3, press: 0, wheel: 3, shelves: 2, garage: 1, kitchen: 0 } })).toBe(4);
  });
});

describe("swarms", () => {
  it("schedule: gaps of 6 to 8 h, same for the same seed, all inside the season", () => {
    const t = swarmTimes(S);
    expect(swarmTimes({ ...S })).toEqual(t);
    expect(t.length).toBeGreaterThan(60);
    for (let i = 1; i < t.length; i++) {
      expect(t[i]! - t[i - 1]!).toBeGreaterThanOrEqual(6 * C.HOUR);
      expect(t[i]! - t[i - 1]!).toBeLessThan(8 * C.HOUR);
    }
    expect(t[t.length - 1]!).toBeLessThan(S.start + C.SEASON_MS);
    expect(swarmTimes({ ...S, seed: S.seed + 1 })).not.toEqual(t);
  });

  it("targets only players active in the last 48 h; the same target on every client", () => {
    const t = swarmTimes(S);
    const k = 12;
    const at = decideTime(t[k]!);
    const last = { [A]: at - 47 * C.HOUR, [B]: at - 49 * C.HOUR, [D]: at - 1000 };
    expect(candidates(last, at)).toEqual([A, D]);
    // a fold: B only acted on day 0, A and D keep playing
    const acts: ActEv[] = [act(B, T0 + 1000, [look("b")])];
    for (let h = 1; h < 30 * 24; h += 8) {
      acts.push(act(A, T0 + h * C.HOUR, [look("a" + h)]));
      acts.push(act(D, T0 + h * C.HOUR + 5000, [look("d" + h)]));
    }
    const now = T0 + 6 * C.DAY;
    const r1 = fold(S, acts, now);
    const r2 = fold(S, shuffle(acts, 99), now);
    expect(r1.swarms.map((s) => s.target)).toEqual(r2.swarms.map((s) => s.target));
    const late = r1.swarms.filter((s) => decideTime(s.at) > T0 + 1000 + 48 * C.HOUR);
    expect(late.length).toBeGreaterThan(5);
    expect(late.every((s) => s.target !== B)).toBe(true);
    // no repeat target while someone else is there
    for (let i = 1; i < r1.swarms.length; i++) if (r1.swarms[i]!.k === r1.swarms[i - 1]!.k + 1) expect(r1.swarms[i]!.target).not.toBe(r1.swarms[i - 1]!.target);
  });

  it("no candidates: the swarm is skipped", () => {
    const r = fold(S, [act(A, T0 + 1000, [look("a")])], T0 + 6 * C.DAY);
    expect(r.swarms.every((s) => decideTime(s.at) <= T0 + 1000 + 48 * C.HOUR)).toBe(true);
  });

  it("size grows with the day and the room, capped by the target's kiosk level", () => {
    expect(swarmSize(S, S.start + 1000, 1, 9)).toBe(10);
    expect(swarmSize(S, S.start + 10 * C.DAY, 1, 9)).toBe(40);
    expect(swarmSize(S, S.start + 10 * C.DAY, 3, 9)).toBe(52);
    expect(swarmSize(S, S.start + 20 * C.DAY, 8, 2)).toBe(26);
  });

  it("nibble never takes more than 30 % of the stock", () => {
    let s = 12345;
    const rnd = (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) % n);
    for (let i = 0; i < 5000; i++) {
      const fizz = rnd(50_000) * 37;
      const crumbs = rnd(50_000) * 41;
      const r = resolve(rnd(200), rnd(5), rnd(6), rnd(40), fizz, crumbs, true);
      expect(r.nibbleFizz * 100).toBeLessThanOrEqual((fizz - r.useFizz) * 30);
      expect(r.nibbleCrumbs * 100).toBeLessThanOrEqual((crumbs - r.useCrumbs) * 30);
      expect(r.calmed + r.served + r.unserved).toBeGreaterThanOrEqual(0);
      expect(r.served).toBeGreaterThanOrEqual(0);
    }
  });

  it("helper scooters count only when they arrive 2 min before the swarm", () => {
    const { cps, at } = richStart([A, B]);
    const base = fold(S, [], at, { checkpoints: cps });
    const sw = swarmTimes(S);
    // first swarm decided after the start
    const r0 = foldFrom(cps, [act(A, at + 1000, [look("a")]), act(B, at + 2000, [look("b")])], decideTime(sw[2]!) + 1000);
    const s = r0.swarms.find((x) => x.k === 2)!;
    expect(s).toBeTruthy();
    const helper = s.target === A ? B : A;
    const go = travelMs(homePos(S.seed, helper), homePos(S.seed, s.target), 100);
    const ok = act(helper, s.at - C.HELP_LEAD - go - 1000, [{ k: "help", swarm: 2, zips: 5 }]);
    const tooLate = act(helper, s.at - C.HELP_LEAD - go + 1000, [{ k: "help", swarm: 2, zips: 5 }]);
    const acts = [act(A, at + 1000, [look("a")]), act(B, at + 2000, [look("b")])];
    const good = foldFrom(cps, [...acts, ok], s.at + C.MIN);
    expect(good.swarms.find((x) => x.k === 2)!.result!.helpers[helper]).toBe(5);
    const bad = foldFrom(cps, [...acts, tooLate], s.at + C.MIN);
    expect(bad.swarms.find((x) => x.k === 2)!.result!.helpers[helper]).toBeUndefined();
    expect(bad.rejected.some((x) => x.reason === "too late")).toBe(true);
    void base;
  });

  it("a swarm resolves the same way on every client: served, stock used, Star Jam split 60/40", () => {
    const { cps, at } = richStart([A, B], undefined, (p) => (p.veh.zip = 2));
    const sw = swarmTimes(S);
    const acts = [act(A, at + 1000, [look("a")]), act(B, at + 2000, [look("b")])];
    const pre = foldFrom(cps, acts, decideTime(sw[2]!) + 1000);
    const s = pre.swarms.find((x) => x.k === 2)!;
    const helper = s.target === A ? B : A;
    const alone = foldFrom(cps, acts, s.at + C.MIN).swarms.find((x) => x.k === 2)!.result!;
    expect(alone.served).toBe(Math.min(s.n, 4 * 2));
    const help = act(helper, decideTime(s.at) + 2000, [{ k: "help", swarm: 2, zips: 2 }]);
    const r = foldFrom(cps, [...acts, help], s.at + C.MIN);
    const res = r.swarms.find((x) => x.k === 2)!.result!;
    expect(res.served).toBe(Math.min(s.n, 4 * 4));
    expect(res.helpers[helper]).toBe(2);
    expect(res.unserved).toBe(s.n - res.served);
    expect(r.players[helper]!.stats.helpsAtOthers).toBe(1);
    const r2 = foldFrom(cps, shuffle([...acts, help], 5), s.at + C.MIN);
    expect(stateHash(r2)).toBe(stateHash(r));
  });
});

describe("races", () => {
  it("moon claims: the earliest arrival wins whatever order the events come in; the loser gets the cost back", () => {
    const { cps, at } = richStart([A, B]);
    const ms = moons(S.seed).filter((m) => !m.order);
    const moon = ms[0]!;
    const ga = travelMs(homePos(S.seed, A), moon.pos, 100);
    const gb = travelMs(homePos(S.seed, B), moon.pos, 100);
    // B sends later but arrives first when it is closer, and the other way round
    const ca = act(A, at + 1000, [{ k: "claim", moon: moon.i }]);
    const cb = act(B, at + 2000, [{ k: "claim", moon: moon.i }]);
    const now = at + 2 * Math.max(ga, gb) + 10_000;
    const want = at + 1000 + ga < at + 2000 + gb ? A : at + 1000 + ga > at + 2000 + gb ? B : ca.id < cb.id ? A : B;
    for (let i = 0; i < 20; i++) {
      const r = foldFrom(cps, shuffle([ca, cb], i), now);
      expect(r.moonOwner[moon.i]).toBe(want);
      const loser = want === A ? B : A;
      expect(r.players[loser]!.moons.length).toBe(0);
      expect(r.players[loser]!.trips.length).toBe(0);
    }
    const r = foldFrom(cps, [ca, cb], now);
    const loser = want === A ? B : A;
    const lp = r.players[loser]!;
    // the loser's crumbs: spent and refunded, so only production changed them
    const solo = foldFrom(cps, [want === A ? ca : cb], now);
    expect(lp.res.crumbs).toBe(solo.players[loser]!.res.crumbs);
  });

  it("season founding: the lowest (ts, event id) wins; season 2 only after season 1 ended", () => {
    const evs = [
      { id: "$b", sender: A, ts: 1000, n: 1 },
      { id: "$a", sender: B, ts: 1000, n: 1 },
      { id: "$c", sender: B, ts: 900, n: 2 },
      { id: "$d", sender: A, ts: 1000 + C.SEASON_MS - 1, n: 2 },
      { id: "$e", sender: B, ts: 1000 + C.SEASON_MS, n: 2 },
      { id: "$f", sender: A, ts: 1000 + C.SEASON_MS, n: 3 },
    ];
    for (let i = 0; i < 30; i++) {
      const s = foundSeasons(shuffle(evs, i));
      expect(s.map((x) => x.id)).toEqual(["$a", "$e"]);
    }
  });
});

describe("Big Orders and the machine", () => {
  it("largest remainder split is exact and order independent", () => {
    let s = 7;
    const rnd = (n: number) => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) % n);
    for (let i = 0; i < 2000; i++) {
      const w: Record<string, number> = {};
      const n = 1 + rnd(8);
      for (let j = 0; j < n; j++) w["@p" + rnd(20) + ":x"] = rnd(30);
      const total = rnd(100_000);
      const out = splitLargestRemainder(total, w);
      const sum = Object.values(out).reduce((a, b) => a + b, 0);
      if (Object.values(w).some((x) => x > 0)) expect(sum).toBe(total);
      const rev = splitLargestRemainder(total, Object.fromEntries(Object.entries(w).reverse()));
      expect(rev).toEqual(out);
    }
    expect(splitLargestRemainder(10, { "@a": 1, "@b": 1, "@c": 1 })).toEqual({ "@a": 4, "@b": 3, "@c": 3 });
  });

  it("a Big Order flies, pays Star Jam in proportion to the units and more with more joiners", () => {
    const { cps, at } = richStart([A, B, D]);
    const open = act(A, at + 1000, [{ k: "order.open", moon: 8, departIn: 1800 }]);
    const id = open.id + "#0";
    const jb = act(B, at + 5000, [{ k: "order.join", order: id, barges: 2, zips: 4 }]);
    const jd = act(D, at + 6000, [{ k: "order.join", order: id, barges: 0, zips: 1 }]);
    const tooLate = act(D, at + 1801_000, [{ k: "order.join", order: id, barges: 1, zips: 0 }]);
    const mid = foldFrom(cps, [open, jb, jd, tooLate], at + 1900_000);
    const o = mid.orders[id]!;
    expect(o.shares).toBeTruthy();
    const units = 3 + 10 + 1;
    const total = Object.values(o.shares!).reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual((units * C.ORDER_JAM_BASE * 200) / 100 - 1);
    expect(total).toBeLessThan((units * (C.ORDER_JAM_BASE + C.ORDER_JAM_SPREAD) * 200) / 100);
    expect(o.shares).toEqual(splitLargestRemainder(total, { [A]: 3, [B]: 10, [D]: 1 }));
    // everyone back: the order is gone and the jam is paid
    const end = foldFrom(cps, [open, jb, jd], at + 3 * C.DAY);
    expect(end.orders[id]).toBeUndefined();
    expect(end.players[B]!.stats.ordersBig).toBe(1);
    // solo order pays less per unit
    const solo = foldFrom(cps, [open], at + 1900_000).orders[id]!;
    const per = solo.shares![A]! / 3;
    expect(Number.isInteger(per)).toBe(true);
    expect(total).toBe(Math.floor((units * per * 200) / 100));

  });

  it("stage costs scale with the players active in the last 3 days", () => {
    const t = T0 + 5 * C.DAY;
    expect(stageCost(0, {}, t)).toBe(C.STAGE_COST[0]);
    expect(stageCost(0, { [A]: t - 1000 }, t)).toBe(C.STAGE_COST[0]);
    expect(stageCost(1, { [A]: t - 1000, [B]: t - 2 * C.DAY, [D]: t - 4 * C.DAY }, t)).toBe((C.STAGE_COST[1]! * (100 + C.STAGE_PER_PLAYER_PCT)) / 100);
  });

  it("contributions land at the depot and fill the stages", () => {
    const { cps, at } = richStart([A]);
    const c1 = act(A, at + 1000, [{ k: "contribute", fizz: 5000, crumbs: 5000, jam: 300, barges: 4 }]);
    const r = foldFrom(cps, [c1], at + C.DAY);
    expect(r.machine.stage * 1 + r.machine.progress).toBeGreaterThan(0);
    expect(r.players[A]!.contrib).toBeGreaterThanOrEqual(1300);
    expect(r.players[A]!.stats.lastStage).toBeGreaterThanOrEqual(1);
  });
});

describe("gifts", () => {
  it("land on the receiver up to its cap, at most 6 a day", () => {
    const { cps, at } = richStart([A, B], undefined, (p) => (p.res.fizz = 1000_000));
    const gifts = Array.from({ length: 7 }, (_, i) => act(A, at + 1000 + i * 120_000, [{ k: "gift", to: B, fizz: 100, crumbs: 50, jam: 0, by: "zip" }]));
    const r = foldFrom(cps, gifts, at + C.DAY);
    expect(r.players[A]!.stats.giftsSent).toBe(6);
    expect(r.players[A]!.stats.giftsLanded).toBe(6);
    expect(r.players[B]!.stats.giftsReceived).toBe(6);
    expect(r.rejected.some((x) => x.reason === "gift limit")).toBe(true);
    const tooHeavy = foldFrom(cps, [act(A, at + 1000, [{ k: "gift", to: B, fizz: 150, crumbs: 51, jam: 0, by: "zip" }])], at + 5000);
    expect(tooHeavy.rejected[0]?.reason).toBe("too heavy");
    const self = foldFrom(cps, [act(A, at + 1000, [{ k: "gift", to: A, fizz: 1, crumbs: 0, jam: 0, by: "zip" }])], at + 5000);
    expect(self.rejected[0]?.reason).toBe("unknown player");
  });
});

describe("first session", () => {
  it("three builds finish within 5 minutes and the practice swarm can be fully served", () => {
    const acts = [
      act(A, T0 + 1000, [{ k: "build", b: "well" }]),
      act(A, T0 + 1000 + buildTime("well", 1), [{ k: "build", b: "wheel" }]),
      act(A, T0 + 1000 + buildTime("well", 1) + buildTime("wheel", 1), [{ k: "build", b: "quarry" }, { k: "make", veh: "zip", n: 1 }]),
    ];
    const r: Room = fold(S, acts, T0 + 1000 + 5 * C.MIN);
    const p = r.players[A]!;
    expect(p.bld.well + p.bld.wheel + p.bld.quarry).toBe(3);
    expect(p.practice?.n).toBe(C.PRACTICE_N);
    expect(p.practice?.unserved).toBe(0);
    expect(p.stats.fullServes).toBe(1);
    expect(VEH_COST.zip.fizz).toBeGreaterThan(0);
  });
});

describe("Folder", () => {
  it("pushing in order equals folding at once", () => {
    const acts = [act(A, T0 + 1000, [{ k: "build", b: "well" }]), act(B, T0 + 2000, [{ k: "build", b: "well" }]), act(A, T0 + 9 * C.MIN, [{ k: "build", b: "wheel" }])];
    const f = new Folder(S);
    for (const a of acts) {
      f.push(a);
      f.runTo(a.ts);
    }
    f.runTo(T0 + C.HOUR);
    expect(stateHash(f.room)).toBe(stateHash(fold(S, acts, T0 + C.HOUR)));
  });
});
