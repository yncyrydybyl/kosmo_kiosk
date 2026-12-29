import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { C, Folder, actContent, fold, labName, parseAct, parseCheckpoint, simulateSeason, stateHash, type ActEv } from "@kosmo/sim";
import { CREATE, ENCRYPTION, EV, POWER } from "../src/net/capabilities";
import { resetReported } from "../src/net/marcade";
import type { RoomEvent } from "../src/net/room";
import { BATCH_MS, CHECKPOINT_EVERY, CHECKPOINT_SAFE, CUT_LAG, E2EE_FOUND_WAIT, FIRST_CHECKPOINT_DELAY, NEWS_EVERY, Store, type StoreFx } from "../src/state";
import { FakeRoom, Hub, MemoryStorage, flush, shuffle, type FakeOpts } from "./helpers";

const T0 = Date.UTC(2026, 11, 27, 9, 0, 0);

async function player(hub: Hub, me: string, opts: FakeOpts = {}, storage = new MemoryStorage()) {
  const s = new Store(new FakeRoom(hub, me, opts), { storage, random: () => 0.5 });
  await s.load();
  return s;
}
const step = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** found season 1 with the first store and let everybody see it */
async function found(first: Store) {
  const p = first.foundSeason();
  await step(4100); // the hello sent at load waits up to 4 s for a digest
  await p;
  await step(200);
}

const seasonRaw = (r: ReturnType<typeof simulateSeason>): RoomEvent => ({ type: EV.season, sender: labName(0), event_id: r.season.id, ts: r.season.start, content: { v: 1, n: 1 } });
const actRaw = (a: ActEv): RoomEvent => ({ type: EV.act, sender: a.sender, event_id: a.id, ts: a.ts, content: actContent(1, a.cmds) as unknown as Record<string, unknown> });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  resetReported();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("store: seasons and commands", () => {
  it("founds one season when two players press at the same time", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    const b = await player(hub, "@b:x");
    const p = Promise.all([a.foundSeason(), b.foundSeason()]);
    await step(4100);
    await p;
    await step(200);
    const sent = hub.sent(EV.season);
    expect(sent.length).toBe(2);
    expect(a.season!.id).toBe(b.season!.id);
    expect(a.season!.id).toBe(sent[0]!.event_id); // same ts: the lower event id wins
    expect(a.nextSeasonNumber()).toBeNull();
  });

  it("shows commands at once, batches them into one act and drops them from pending on the echo", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    expect(a.command({ k: "look", sign: 2, awning: 3, name: "Ann" })).toBeNull();
    expect(a.command({ k: "build", b: "well" })).toBeNull();
    expect(hub.sent(EV.act).length).toBe(0);
    expect(a.pending.length).toBe(2);
    expect(a.mine()!.res.fizz).toBe(C.START_RES.fizz - 40_000); // preview of the pending build
    expect(a.sim!.players["@a:x"]).toBeUndefined();
    await step(BATCH_MS + 100);
    const acts = hub.sent(EV.act);
    expect(acts.length).toBe(1);
    const act = parseAct({ ...acts[0]!, origin_server_ts: acts[0]!.ts })!;
    expect(act.cmds.map((c) => c.k)).toEqual(["look", "build"]);
    expect(new Set(act.cmds.map((c) => c.cid)).size).toBe(2);
    for (const c of act.cmds) expect(c.cid).toMatch(/^[a-z0-9]{8}:[a-z0-9]+$/);
    expect(a.pending.length).toBe(0);
    expect(a.sim!.players["@a:x"]!.builds.length).toBe(1);
    expect(a.name("@a:x")).toBe("Ann");
  });

  it("refuses what would not go through and sends nothing", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    expect(a.command({ k: "build", b: "well" })).toBe("no season");
    await found(a);
    expect(a.command({ k: "build", b: "press" })).toBe("locked");
    expect(a.command({ k: "gift", to: "@nobody:x", fizz: 1, crumbs: 0, jam: 0, by: "zip" })).toBe("unknown player");
    // pending ones count: alone the Hamster Wheel 2 is affordable, after these five it is not
    expect(a.check({ k: "build", b: "wheel" })).toBeNull();
    for (const b of ["well", "wheel", "quarry", "shelves", "well"] as const) expect(a.command({ k: "build", b })).toBeNull();
    expect(a.command({ k: "build", b: "wheel" })).toBe("not enough");
    await step(BATCH_MS + 100);
    expect(a.pending.length).toBe(0);
    expect(hub.sent(EV.act).length).toBe(1);
  });

  it("keeps command ids unique across a reload on the same device", async () => {
    const hub = new Hub();
    const storage = new MemoryStorage();
    const a = await player(hub, "@a:x", {}, storage);
    await found(a);
    a.command({ k: "look", sign: 1, awning: 1, name: "A" });
    await step(BATCH_MS + 100);
    const a2 = await player(hub, "@a:x", {}, storage);
    a2.command({ k: "build", b: "well" });
    await step(BATCH_MS + 100);
    const cids = hub.sent(EV.act).flatMap((e) => (e.content.cmds as { cid: string }[]).map((c) => c.cid));
    expect(cids.length).toBe(2);
    expect(new Set(cids).size).toBe(2);
  });

  it("respects the act rate cap: the 12th act waits for the window", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    for (let i = 0; i < 13; i++) {
      a.command({ k: "look", sign: i % 8, awning: 0, name: "A" + i });
      await step(BATCH_MS + 100);
    }
    expect(hub.sent(EV.act).length).toBe(C.RATE_ACTS - 1);
    expect(a.pending.length).toBe(2);
    await step(C.RATE_WINDOW);
    expect(hub.sent(EV.act).length).toBeGreaterThanOrEqual(C.RATE_ACTS);
    expect(a.sim!.rejected.filter((r) => r.sender === "@a:x").length).toBe(0);
  });
});

describe("store: the fold", () => {
  it("gives the same state for any arrival order", async () => {
    const r = simulateSeason({ players: 3, rhythm: 3, seed: 5, days: 2, keepActs: true });
    const end = r.season.start + 2 * C.DAY;
    vi.setSystemTime(end);
    const evs = [seasonRaw(r), ...r.acts.map(actRaw)];
    for (let i = 1; i <= 6; i++) {
      const hub = new Hub();
      const w = await player(hub, "@watch:x");
      vi.setSystemTime(end);
      for (const e of shuffle(evs, i)) hub.deliver(e);
      await step(100);
      w.tick();
      expect(w.season!.id).toBe(r.season.id);
      expect(stateHash(w.sim!), `order ${i}`).toBe(stateHash(fold(r.season, r.acts, Date.now())));
    }
  });

  it("reads the history at load and folds it like the full replay", async () => {
    const r = simulateSeason({ players: 2, rhythm: 2, seed: 8, days: 2, keepActs: true });
    const end = r.season.start + 2 * C.DAY;
    vi.setSystemTime(end);
    const hub = new Hub();
    hub.inject(seasonRaw(r), false);
    for (const a of r.acts) hub.inject(actRaw(a), false);
    const w = await player(hub, "@watch:x");
    expect(stateHash(w.sim!)).toBe(stateHash(fold(r.season, r.acts, Date.now())));
  });

  it("refolds late events from its local cut exactly like a full replay", async () => {
    const r = simulateSeason({ players: 3, rhythm: 4, seed: 9, days: 3, keepActs: true });
    const end = r.season.start + 3 * C.DAY;
    vi.setSystemTime(r.season.start);
    const hub = new Hub();
    const w = await player(hub, "@watch:x");
    hub.deliver(seasonRaw(r));
    await step(100);
    const veryLate = r.acts[Math.floor(r.acts.length / 3)]!;
    let cutsUsed = 0;
    for (const a of r.acts) {
      if (a === veryLate) continue;
      // every act arrives two minutes late: the fold has passed its time and must refold
      vi.setSystemTime(a.ts + 2 * C.MIN);
      w.tick();
      const before = w.stats.refolds;
      if (w.cutAt() !== null && w.cutAt()! < a.ts) cutsUsed++;
      hub.deliver(actRaw(a));
      await step(100);
      w.tick();
      expect(w.stats.refolds).toBeGreaterThan(before);
    }
    expect(cutsUsed).toBeGreaterThan(10);
    vi.setSystemTime(end);
    w.tick();
    expect(stateHash(w.sim!)).toBe(stateHash(fold(r.season, r.acts.filter((a) => a !== veryLate), end)));
    // a very late act (before the cut) drops the cut and still ends in the full replay
    hub.deliver(actRaw(veryLate));
    await step(100);
    w.tick();
    expect(stateHash(w.sim!)).toBe(stateHash(fold(r.season, r.acts, Date.now())));
    expect(w.cutAt()).toBeGreaterThanOrEqual(end - CUT_LAG - C.MIN);
  });

  it("holds acts from the future until the clock reaches them", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    const ts = Date.now() + 10 * C.MIN;
    hub.inject({ type: EV.act, sender: "@b:x", event_id: "$future", ts, content: actContent(1, [{ k: "look", cid: "b:1", sign: 1, awning: 1, name: "Bee" }]) as unknown as Record<string, unknown> });
    await step(100);
    a.tick();
    expect(a.sim!.players["@b:x"]).toBeUndefined();
    await step(6 * C.MIN);
    a.tick();
    expect(a.sim!.players["@b:x"]!.name).toBe("Bee");
  });

  it("restores the room from its cache after a reload, with nothing readable in the room", async () => {
    const hub = new Hub();
    const storage = new MemoryStorage();
    const a = await player(hub, "@a:x", {}, storage);
    await found(a);
    a.command({ k: "look", sign: 3, awning: 4, name: "Ann" });
    a.command({ k: "build", b: "well" });
    await step(BATCH_MS + 100);
    await step(2 * C.MIN);
    a.tick();
    a.saveCache();
    const empty = new Hub();
    const again = await player(empty, "@a:x", { readLimit: 0 }, storage);
    a.tick();
    expect(stateHash(again.sim!)).toBe(stateHash(a.sim!));
    expect(again.sim!.players["@a:x"]!.bld.well).toBe(1);
  });
});

describe("store: late joiners, checkpoints, digests", () => {
  it("a late joiner who can read no history catches up through hello + one digest", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    const b = await player(hub, "@b:x");
    const d = await player(hub, "@d:x");
    await found(a);
    for (const [s, name] of [[a, "Ann"], [b, "Bob"], [d, "Dee"]] as const) {
      s.command({ k: "look", sign: 1, awning: 2, name });
      s.command({ k: "build", b: "well" });
    }
    await step(BATCH_MS + 100);
    await step(FIRST_CHECKPOINT_DELAY + 100);
    a.command({ k: "gift", to: "@b:x", fizz: 20, crumbs: 0, jam: 0, by: "zip" });
    await step(BATCH_MS + 100);
    await step(3 * C.HOUR);
    for (const s of [a, b, d]) s.tick();
    b.command({ k: "build", b: "wheel" });
    await step(BATCH_MS + 100);
    expect(hub.sent(EV.kiosk).length).toBeGreaterThanOrEqual(3);

    const digestsBefore = hub.sent(EV.digest).length;
    const c = await player(hub, "@c:x", { readLimit: 0 }); // an E2EE newcomer: no readable timeline
    expect(c.season).toBeNull();
    expect(hub.sent(EV.hello).filter((e) => e.sender === "@c:x").length).toBe(1);
    await step(12_000);
    expect(hub.sent(EV.digest).length - digestsBefore).toBe(1); // one peer answered, the others backed off
    for (const s of [a, b, c, d]) s.tick();
    expect(c.season!.id).toBe(a.season!.id);
    expect(Object.keys(c.sim!.players).sort()).toEqual(["@a:x", "@b:x", "@d:x"]);
    expect(stateHash(c.sim!)).toBe(stateHash(a.sim!));
    expect(stateHash(b.sim!)).toBe(stateHash(a.sim!));
    expect(c.name("@b:x")).toBe("Bob");
  });

  it("answers a new member with a digest only after its own start-up", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(10_000);
    const before = hub.sent(EV.digest).length;
    hub.inject({ type: "m.room.member", sender: "@n:x", state_key: "@n:x", event_id: "$join", ts: Date.now(), content: { membership: "join" } });
    await step(5_000);
    expect(hub.sent(EV.digest).length).toBe(before + 1);
  });

  it("never loses a player whose act is older than someone's checkpoint that misses it", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    const b = await player(hub, "@b:x");
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(BATCH_MS + 200);
    b.command({ k: "look", sign: 3, awning: 4, name: "Ben" });
    await step(BATCH_MS + 200);
    // a checkpoint of Ann taken "now" by a client that has not seen Ben's act yet
    const f = new Folder(a.season!);
    for (const ev of a.seasonActs()) if (ev.sender === "@a:x") f.push(ev);
    f.runTo(Date.now());
    const cp = f.checkpoint("@a:x", Date.now())!;
    expect(cp.at).toBeGreaterThan(a.seasonActs().find((x) => x.sender === "@b:x")!.ts);
    hub.inject({ type: EV.kiosk, sender: "@a:x", state_key: "@a:x", event_id: "$cp-early", ts: Date.now(), content: cp as unknown as Record<string, unknown> });
    await step(200);
    for (const w of [a, b]) {
      w.refold();
      expect(Object.keys(w.sim!.players).sort()).toEqual(["@a:x", "@b:x"]);
    }
    // my own checkpoints are never later than now - CHECKPOINT_SAFE
    expect(a.checkpointAt(Date.now() - CHECKPOINT_SAFE)).toBeNull();
  });

  it("writes its checkpoint as state, and to the timeline where state is not allowed", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(BATCH_MS + FIRST_CHECKPOINT_DELAY + 500);
    const st = hub.sent(EV.kiosk).filter((e) => e.state_key === "@a:x");
    expect(st.length).toBe(1);
    expect(parseCheckpoint(st[0]!.content, 1)!.player.name).toBe("Ann");

    // power levels say members may not send state: straight to the timeline
    const hub2 = new Hub();
    hub2.inject({ type: POWER, sender: "@admin:x", state_key: "", event_id: "$pl", ts: 1, content: { users: { "@admin:x": 100 }, users_default: 0, state_default: 50, events: {} } }, false);
    const b = await player(hub2, "@b:x");
    await found(b);
    expect(b.canSaveState()).toBe(false);
    b.command({ k: "look", sign: 1, awning: 2, name: "Bob" });
    await step(BATCH_MS + FIRST_CHECKPOINT_DELAY + 500);
    const tl = hub2.sent(EV.kiosk);
    expect(tl.length).toBe(1);
    expect(tl[0]!.state_key).toBeUndefined();

    // unknown power levels, but the server refuses: falls back and remembers
    const hub3 = new Hub();
    const c = await player(hub3, "@c:x", { forbidState: true });
    const watcher = await player(hub3, "@w:x");
    await found(c);
    c.command({ k: "look", sign: 1, awning: 2, name: "Cee" });
    await step(BATCH_MS + FIRST_CHECKPOINT_DELAY + 500);
    expect(c.stateBlocked).toBe(true);
    expect(hub3.sent(EV.kiosk).length).toBe(1);
    expect(watcher.kiosks["@c:x"]!.player.name).toBe("Cee");
  });
});

describe("store: medals, rejections, news", () => {
  it("reports medals once per session and progress when it changes", async () => {
    const hub = new Hub();
    const marcade = vi.fn().mockResolvedValue({});
    const a = await player(hub, "@a:x", { marcade });
    const fx: StoreFx[] = [];
    a.onFx((f) => fx.push(...f));
    await found(a);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    a.command({ k: "build", b: "well" });
    a.command({ k: "build", b: "wheel" });
    await step(BATCH_MS + 100);
    for (let i = 0; i < 12; i++) {
      await step(10_000);
      a.tick();
    }
    const medals = marcade.mock.calls.filter((c) => c[0] === "io.marcade.medal");
    expect(medals.map((c) => (c[1] as { id: string }).id)).toEqual(["open_all_night"]);
    expect(medals[0]![1]).toMatchObject({ name: "Open All Night", icon: "🏪" });
    expect(fx.some((f) => f.k === "medal" && f.id === "open_all_night")).toBe(true);
    const progress = marcade.mock.calls.filter((c) => c[0] === "io.marcade.progress").map((c) => c[1] as { stars: number; level: number });
    expect(progress.length).toBeGreaterThanOrEqual(1);
    for (const p of progress) {
      expect(p.stars).toBeGreaterThanOrEqual(0);
      expect(p.stars).toBeLessThanOrEqual(3);
    }
    expect(progress.at(-1)!.stars).toBeGreaterThanOrEqual(1); // "queue a build" is always on the Shift Card
  });

  it("shows a rejected command of mine once, even after a refold", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    const fx: StoreFx[] = [];
    a.onFx((f) => fx.push(...f));
    await found(a);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(BATCH_MS + 100);
    // a command the UI would have refused (another device, an old tab)
    await a.room.send(EV.act, actContent(1, [{ k: "build", cid: "zz:1", b: "press" }]));
    await step(100);
    a.tick();
    hub.inject({ type: EV.act, sender: "@b:x", event_id: "$late", ts: Date.now() - 30_000, content: actContent(1, [{ k: "look", cid: "b:1", sign: 1, awning: 1, name: "Bee" }]) as unknown as Record<string, unknown> });
    await step(100);
    a.tick();
    const mine = fx.filter((f) => f.k === "mine-rejected");
    expect(mine.length).toBe(1);
    expect(mine[0]).toMatchObject({ cid: "zz:1", reason: "locked" });
  });

  it("posts news at most once per 30 minutes", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    expect(await a.postNews("rush", 3)).toBe(true);
    expect(await a.postNews("thanks", "$x")).toBe(false);
    expect(a.newsBlockedFor()).toBeGreaterThan(0);
    await step(NEWS_EVERY + 1000);
    expect(await a.postNews("order", "$o#0")).toBe(true);
    await flush();
    expect(hub.sent(EV.news).map((e) => e.content.k)).toEqual(["rush", "order"]);
    expect(a.news.length).toBe(2);
  });
});

describe("store: multiplayer test fixes", () => {
  const encrypt = (hub: Hub) =>
    hub.inject({ type: ENCRYPTION, sender: "@a:x", state_key: "", event_id: "$enc", ts: 1, content: { algorithm: "m.megolm.v1.aes-sha2" } }, false);

  /** a and b play season 1 in an e2ee room where members may not save state (checkpoints go to the encrypted timeline) */
  async function e2eeGame(hub: Hub) {
    encrypt(hub);
    const sa = new MemoryStorage();
    const a = await player(hub, "@a:x", { forbidState: true }, sa);
    const b = await player(hub, "@b:x", { forbidState: true });
    await step(E2EE_FOUND_WAIT + 1000); // a fresh encrypted room: "found" waits for answers first
    const p = a.foundSeason();
    await step(200);
    expect(await p).toBe(true);
    await step(200);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    b.command({ k: "look", sign: 3, awning: 4, name: "Bob" });
    await step(BATCH_MS + FIRST_CHECKPOINT_DELAY + 500);
    for (const s of [a, b]) s.leave();
    await step(2000);
    (a.room as FakeRoom).disconnect();
    (b.room as FakeRoom).disconnect();
    return { a, b, sa };
  }

  it("bug 1: an e2ee newcomer alone in the game keeps asking until somebody opens it, and does not found blind", async () => {
    const hub = new Hub();
    const { a, sa } = await e2eeGame(hub);
    // dora on a new device: nothing readable, nobody has the game open
    const d = await player(hub, "@d:x", { readLimit: 0 });
    expect(d.season).toBeNull();
    expect(d.encrypted).toBe(true);
    const hellos = () => hub.sent(EV.hello).filter((e) => e.sender === "@d:x").length;
    expect(hellos()).toBe(1);
    expect(d.foundBlocked()).toBe("syncing");
    await step(5_000);
    expect(d.foundBlocked()).toBe("asking"); // no "Start the Late Shift" yet in an encrypted room
    expect(await d.foundSeason()).toBe(false);
    expect(hub.sent(EV.season).length).toBe(1);
    await step(16_000);
    expect(hellos()).toBe(2); // asked again after HELLO_EVERY
    // Ann opens the game again; her client cannot read dora's old hellos (only her cache)
    const a2 = await player(hub, "@a:x", { readLimit: 0 }, sa);
    expect(a2.season!.id).toBe(a.season!.id);
    await step(40_000 + 12_000); // dora's next hello (backoff 40 s) and Ann's digest
    expect(hellos()).toBe(3);
    d.tick();
    a2.tick();
    expect(d.season!.id).toBe(a.season!.id);
    expect(Object.keys(d.sim!.players).sort()).toEqual(["@a:x", "@b:x"]);
    expect(stateHash(d.sim!)).toBe(stateHash(a2.sim!));
    expect(d.foundBlocked()).toBeNull();
    // caught up: no more hellos
    await step(10 * 60_000);
    expect(hellos()).toBe(3);
  });

  it("bug 1: a player who opens the game answers a hello sent shortly before", async () => {
    const hub = new Hub();
    const { a, sa } = await e2eeGame(hub);
    const d = await player(hub, "@d:x", { readLimit: 0 });
    await step(8_000);
    const a2 = await player(hub, "@a:x", {}, sa); // can read the room (and dora's hello)
    await step(6_000);
    expect(hub.sent(EV.hello).filter((e) => e.sender === "@d:x").length).toBe(1);
    d.tick();
    expect(d.season!.id).toBe(a.season!.id);
    expect(a2.season!.id).toBe(a.season!.id);
  });

  it("bug 1: a fresh encrypted room can still found a season, after the others had time to answer", async () => {
    const hub = new Hub();
    encrypt(hub);
    const a = await player(hub, "@a:x");
    expect(a.foundBlocked()).toBe("syncing");
    await step(E2EE_FOUND_WAIT - 1000);
    expect(a.foundBlocked()).toBe("asking");
    await step(1500);
    expect(a.foundBlocked()).toBeNull();
    const p = a.foundSeason();
    await step(200);
    expect(await p).toBe(true);
    await step(200);
    expect(a.season).not.toBeNull();
    // a plain room is not held back
    const hub2 = new Hub();
    const b = await player(hub2, "@b:x");
    await step(4100);
    expect(b.foundBlocked()).toBeNull();
  });

  it("bug 1: does not offer a new season while checkpoints show one it cannot see", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(BATCH_MS + FIRST_CHECKPOINT_DELAY + 500);
    expect(hub.sent(EV.kiosk).filter((e) => e.state_key === "@a:x").length).toBe(1);
    (a.room as FakeRoom).disconnect();
    // the kiosk state is readable, the season event is not
    const c = await player(hub, "@c:x", { readLimit: 0 });
    await step(5_000);
    expect(c.season).toBeNull();
    expect(c.foundBlocked()).toBe("waiting");
    expect(await c.foundSeason()).toBe(false);
    expect(hub.sent(EV.season).length).toBe(1);
  });

  it("bug 2: the creator of a room version 12 room may save state and open it for everyone", async () => {
    const hub = new Hub();
    hub.inject({ type: CREATE, sender: "@a:x", state_key: "", event_id: "$create", ts: 1, content: { room_version: "12" } }, false);
    hub.inject({ type: POWER, sender: "@a:x", state_key: "", event_id: "$pl", ts: 2, content: { users: {}, users_default: 0, state_default: 50, events: {} } }, false);
    const a = await player(hub, "@a:x");
    const b = await player(hub, "@b:x");
    expect(a.creators).toEqual(["@a:x"]);
    expect(a.canSaveState()).toBe(true);
    expect(b.canSaveState()).toBe(false);
    await found(a);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(BATCH_MS + FIRST_CHECKPOINT_DELAY + 500);
    expect(hub.sent(EV.kiosk).filter((e) => e.state_key === "@a:x").length).toBe(1);
    // not in a v11 room
    const hub2 = new Hub();
    hub2.inject({ type: CREATE, sender: "@a:x", state_key: "", event_id: "$create", ts: 1, content: { room_version: "11" } }, false);
    hub2.inject({ type: POWER, sender: "@a:x", state_key: "", event_id: "$pl", ts: 2, content: { users: {}, users_default: 0, state_default: 50, events: {} } }, false);
    expect((await player(hub2, "@a:x")).canSaveState()).toBe(false);
  });

  it("bug 3: moves made after the checkpoint's cut-off are saved by the next checkpoint", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    await found(a);
    a.command({ k: "look", sign: 1, awning: 2, name: "Ann" });
    await step(BATCH_MS + FIRST_CHECKPOINT_DELAY + 500);
    const cps = () => hub.sent(EV.kiosk).filter((e) => e.state_key === "@a:x").map((e) => parseCheckpoint(e.content, 1)!);
    expect(cps().length).toBe(1);
    await step(CHECKPOINT_EVERY - 60_000);
    a.command({ k: "build", b: "well" });
    await step(BATCH_MS + 60_000);
    a.maybeCheckpoint(); // 10 min after the first one: valid at now - 3 min, before the build
    await flush();
    expect(cps().length).toBe(2);
    const built = (cp: { player: { builds: unknown[]; bld: Record<string, number> } }) => cp.player.builds.length > 0 || cp.player.bld.well > cps()[0]!.player.bld.well;
    expect(built(cps()[1]!)).toBe(false);
    await step(CHECKPOINT_EVERY);
    a.maybeCheckpoint(); // the build is still unsaved: written now
    await flush();
    expect(cps().length).toBe(3);
    expect(built(cps()[2]!)).toBe(true);
    await step(CHECKPOINT_EVERY);
    a.maybeCheckpoint(); // nothing new
    await flush();
    expect(cps().length).toBe(3);
  });

  it("keeps the newest power levels whatever order they arrive in", async () => {
    const hub = new Hub();
    const a = await player(hub, "@a:x");
    const pl = (id: string, ts: number, kiosk: number): RoomEvent => ({ type: POWER, sender: "@x:x", state_key: "", event_id: id, ts, content: { users_default: 0, events: { [EV.kiosk]: kiosk } } });
    hub.inject(pl("$new", Date.now(), 0));
    hub.inject(pl("$old", Date.now() - 60_000, 50));
    await flush();
    expect(a.canSaveState()).toBe(true);
  });
});
