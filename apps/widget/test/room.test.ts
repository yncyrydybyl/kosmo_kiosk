import { describe, expect, it, vi } from "vitest";
import { capabilities } from "../src/net/capabilities";
import { LOCAL_LOG, LOCAL_LOG_MAX, LocalRoom, MatrixRoom, localId, newestState, toEv, type RoomEvent } from "../src/net/room";
import { MemoryStorage, flush } from "./helpers";

/** an in-memory BroadcastChannel: every channel of the bus gets the others' messages */
function bus() {
  const chans: { postMessage(m: unknown): void; onmessage: ((m: MessageEvent) => void) | null }[] = [];
  return () => {
    const c = {
      onmessage: null as ((m: MessageEvent) => void) | null,
      postMessage(m: unknown) {
        for (const o of chans) if (o !== c) queueMicrotask(() => o.onmessage?.({ data: JSON.parse(JSON.stringify(m)) } as MessageEvent));
      },
    };
    chans.push(c);
    return c;
  };
}

describe("LocalRoom (two tabs)", () => {
  it("delivers events to the other tab and the own echo, with ids, sender and names", async () => {
    const storage = new MemoryStorage();
    const channel = bus();
    const a = new LocalRoom(new URLSearchParams("mode=local&name=Mia"), { storage, channel });
    const b = new LocalRoom(new URLSearchParams("mode=local&name=Tom"), { storage, channel });
    expect(a.me).toBe("@mia:local");
    expect(b.me).toBe("@tom:local");
    const gotA: RoomEvent[] = [];
    const gotB: RoomEvent[] = [];
    a.onEvent((e) => gotA.push(e));
    b.onEvent((e) => gotB.push(e));
    const r = await a.send("io.kosmo_kiosk.act", { v: 1, season: 1, cmds: [] });
    await flush();
    expect(r.event_id).toMatch(/^\$local-/);
    expect(gotA.map((e) => e.event_id)).toEqual([r.event_id]);
    expect(gotB.map((e) => e.event_id)).toEqual([r.event_id]);
    expect(gotB[0]!.sender).toBe("@mia:local");
    expect(b.names.get("@mia:local")).toBe("Mia");
  });

  it("keeps the newest state per key, reads the timeline newest first and caps the log", async () => {
    const storage = new MemoryStorage();
    const a = new LocalRoom(new URLSearchParams("name=A"), { storage, channel: () => null });
    await a.sendState("io.kosmo_kiosk.kiosk", a.me, { n: 1 });
    await a.sendState("io.kosmo_kiosk.kiosk", a.me, { n: 2 });
    await a.send("io.kosmo_kiosk.hello", { v: 1, i: 1 });
    await a.send("io.kosmo_kiosk.hello", { v: 1, i: 2 });
    const st = await a.readState("io.kosmo_kiosk.kiosk");
    expect(st.map((e) => e.content.n)).toEqual([2]);
    expect((await a.readTimeline("io.kosmo_kiosk.hello", 10)).map((e) => e.content.i)).toEqual([2, 1]);
    expect(await a.readTimeline("io.kosmo_kiosk.kiosk", 10)).toEqual([]); // state is not timeline
    for (let i = 0; i < LOCAL_LOG_MAX + 20; i++) await a.send("io.kosmo_kiosk.act", { i });
    expect(JSON.parse(storage.getItem(LOCAL_LOG)!).length).toBe(LOCAL_LOG_MAX);
  });

  it("survives a corrupt log and remembers a guest name", () => {
    const storage = new MemoryStorage();
    storage.setItem(LOCAL_LOG, "{nope");
    const a = new LocalRoom(new URLSearchParams(""), { storage, channel: () => null });
    expect(a.myName).toMatch(/^Guest \d{3}$/);
    const b = new LocalRoom(new URLSearchParams(""), { storage, channel: () => null });
    expect(b.me).toBe(a.me);
    expect(localId("  Zork & Zork ")).toBe("@zork-zork:local");
  });

  it("stamps events with the shifted clock (&clock=)", async () => {
    const { initClock } = await import("../src/clock");
    initClock(new URLSearchParams("clock=+72h"));
    const a = new LocalRoom(new URLSearchParams("name=A"), { storage: new MemoryStorage(), channel: () => null });
    const before = Date.now();
    await a.send("x", {});
    const [e] = await a.readTimeline("x", 1);
    expect(e!.ts - before).toBeGreaterThanOrEqual(72 * 3_600_000 - 5);
    initClock(new URLSearchParams(""));
  });
});

/** a stand-in for matrix-widget-api's WidgetApi that records what the room does with it */
function fakeApi() {
  const handlers = new Map<string, ((ev: CustomEvent) => void)[]>();
  const calls: string[] = [];
  const replies: unknown[] = [];
  const api = {
    requested: [] as string[],
    approved: new Set<string>(),
    requestCapability(c: string) {
      calls.push("cap");
      api.requested.push(c);
    },
    on(name: string, f: (ev: CustomEvent) => void) {
      handlers.set(name, [...(handlers.get(name) ?? []), f]);
    },
    once(name: string, f: (ev: CustomEvent) => void) {
      api.on(name, f);
    },
    fire(name: string, data: unknown) {
      const ev = { detail: { data }, preventDefault: vi.fn() } as unknown as CustomEvent;
      for (const f of handlers.get(name) ?? []) f(ev);
      return ev;
    },
    transport: {
      timeoutSeconds: 10,
      reply: (req: unknown, body: unknown) => replies.push([req, body]),
      send: vi.fn().mockResolvedValue({ earned: true }),
    },
    start: () => calls.push("start"),
    sendContentLoaded: () => {
      calls.push("loaded");
      return Promise.resolve();
    },
    readStateEvents: vi.fn().mockResolvedValue([
      { type: "m.room.member", sender: "@a:x", state_key: "@a:x", content: { displayname: "Ann" }, event_id: "$m", origin_server_ts: 1 },
    ]),
    readRoomEvents: vi.fn().mockResolvedValue([
      { type: "io.kosmo_kiosk.act", sender: "@a:x", content: { v: 1 }, event_id: "$1", origin_server_ts: 5 },
      { type: "io.kosmo_kiosk.kiosk", sender: "@a:x", state_key: "@a:x", content: {}, event_id: "$2", origin_server_ts: 6 },
    ]),
    sendStateEvent: vi.fn().mockResolvedValue({}),
    sendRoomEvent: vi.fn().mockResolvedValue({ event_id: "$sent" }),
    hasCapability: (c: string) => api.approved.has(c),
    requestCapabilities: vi.fn(),
    updateRequestedCapabilities: vi.fn().mockResolvedValue(undefined),
  };
  return { api, calls, replies };
}

const q = (s: string) => new URLSearchParams(s);

describe("MatrixRoom", () => {
  it("asks for every capability synchronously, before start (Element asks once, on iframe load)", () => {
    const { api, calls } = fakeApi();
    const r = new MatrixRoom(api as never, q("widgetId=w&userId=@me:x&roomId=!r:x&clientId=io.element.android.x"));
    expect(api.requested).toEqual(capabilities("io.element.android.x"));
    expect(r.requested).toEqual(api.requested);
    expect(calls.indexOf("start")).toBe(api.requested.length);
    expect(calls).toContain("loaded");
    expect(r.me).toBe("@me:x");
    expect(r.roomId).toBe("!r:x");
  });

  it("acks every to-widget action and buffers events until the store listens", async () => {
    const { api, replies } = fakeApi();
    const r = new MatrixRoom(api as never, q("widgetId=w&userId=@me:x"));
    const ev1 = api.fire("action:send_event", { type: "io.kosmo_kiosk.act", sender: "@b:x", content: { v: 1 }, event_id: "$e1", origin_server_ts: 10 });
    api.fire("action:update_state", { state: [{ type: "m.room.member", sender: "@b:x", state_key: "@b:x", content: { displayname: "Bea", membership: "join" }, event_id: "$m2", origin_server_ts: 2 }] });
    const th = api.fire("action:theme_change", { name: "dark" });
    expect((ev1.preventDefault as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
    expect((th.preventDefault as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
    expect(replies.length).toBe(3);
    expect(r.names.get("@b:x")).toBe("Bea");
    const got: string[] = [];
    r.onEvent((e) => got.push(e.event_id));
    expect(got).toEqual(["$e1", "$m2"]);
    api.fire("action:send_event", { type: "io.kosmo_kiosk.news", sender: "@b:x", content: {}, event_id: "$e3", origin_server_ts: 11 });
    expect(got).toEqual(["$e1", "$m2", "$e3"]);
    await flush();
  });

  it("is ready on the ready event, loads names, and drops state events from timeline reads", async () => {
    const { api } = fakeApi();
    const r = new MatrixRoom(api as never, q("widgetId=w&userId=@me:x&displayName=Me"));
    api.fire("ready", {});
    expect(await r.ready).toBe(true);
    await flush();
    expect(r.names.get("@a:x")).toBe("Ann");
    const tl = await r.readTimeline("io.kosmo_kiosk.act", 10);
    expect(tl.map((e) => e.event_id)).toEqual(["$1"]);
    expect(api.readStateEvents.mock.calls[0]!.length).toBeLessThanOrEqual(3); // never a room id (cross-room access)
    expect((await r.send("io.kosmo_kiosk.act", { v: 1 })).event_id).toBe("$sent");
  });

  it("passes Marcade actions to the host and asks for more capabilities later", async () => {
    const { api } = fakeApi();
    const r = new MatrixRoom(api as never, q("widgetId=w&userId=@me:x"));
    await r.marcade("io.marcade.medal", { id: "happy_crowd" });
    expect(api.transport.send).toHaveBeenCalledWith("io.marcade.medal", { id: "happy_crowd" });
    api.approved.add("cap.x");
    expect(await r.requestMore(["cap.x"])).toBe(true);
    expect(api.requestCapabilities).toHaveBeenCalledWith(["cap.x"]);
  });

  it("keeps only the newest state per key, whatever order the host answers in (MP setup problem 1)", async () => {
    // the Marcade Player's rust-sdk driver answers read_events with a state key from /messages, newest first
    const { api } = fakeApi();
    api.readStateEvents.mockResolvedValue([
      { type: "m.room.power_levels", sender: "@a:x", state_key: "", content: { users_default: 0, events: { "io.kosmo_kiosk.kiosk": 0 } }, event_id: "$new", origin_server_ts: 300 },
      { type: "m.room.power_levels", sender: "@a:x", state_key: "", content: { users_default: 0 }, event_id: "$mid", origin_server_ts: 200 },
      { type: "m.room.power_levels", sender: "@a:x", state_key: "", content: {}, event_id: "$old", origin_server_ts: 100 },
    ]);
    const r = new MatrixRoom(api as never, q("widgetId=w&userId=@me:x"));
    expect((await r.readState("m.room.power_levels", "")).map((e) => e.event_id)).toEqual(["$new"]);
    // oldest first works the same
    api.readStateEvents.mockResolvedValue([
      { type: "m.room.member", sender: "@b:x", state_key: "@b:x", content: { displayname: "Old Bea" }, event_id: "$m1", origin_server_ts: 1 },
      { type: "m.room.member", sender: "@c:x", state_key: "@c:x", content: { displayname: "Cy" }, event_id: "$m3", origin_server_ts: 3 },
      { type: "m.room.member", sender: "@b:x", state_key: "@b:x", content: { displayname: "Bea" }, event_id: "$m2", origin_server_ts: 2 },
    ]);
    expect((await r.readState("m.room.member")).map((e) => e.event_id).sort()).toEqual(["$m2", "$m3"]);
    // a live name never goes back to an older one
    api.fire("action:update_state", { state: [{ type: "m.room.member", sender: "@b:x", state_key: "@b:x", content: { displayname: "Bea 2" }, event_id: "$m4", origin_server_ts: 10 }] });
    api.fire("action:update_state", { state: [{ type: "m.room.member", sender: "@b:x", state_key: "@b:x", content: { displayname: "Bea 0" }, event_id: "$m0", origin_server_ts: 5 }] });
    expect(r.names.get("@b:x")).toBe("Bea 2");
    const e = (id: string, key: string, ts: number): RoomEvent => ({ type: "t", sender: "@a:x", content: {}, event_id: id, ts, state_key: key });
    expect(newestState([e("$1", "a", 5), e("$2", "a", 9), e("$3", "b", 1), e("$4", "a", 9)]).map((x) => x.event_id)).toEqual(["$2", "$3"]);
    await flush();
  });

  it("normalises raw events", () => {
    expect(toEv({ type: "t", sender: "@a:x", content: [1], origin_server_ts: 3, event_id: "$x" })).toEqual({ type: "t", sender: "@a:x", content: {}, event_id: "$x", ts: 3, state_key: undefined });
    expect(toEv({ sender: "@a:x" })).toBeNull();
  });
});
