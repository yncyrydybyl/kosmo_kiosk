/** Test doubles for the room layer: an in-memory Storage and a Matrix-like room hub. */
import type { Room, RoomEvent } from "../src/net/room";

export class MemoryStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/**
 * One room on a fake homeserver: `send` stamps an event id and `Date.now()` as origin_server_ts and
 * delivers it to every connected client (the sender included, like a remote echo) on a microtask.
 * `pause()` holds deliveries (late events), `release()` sends them in any order.
 */
export class Hub {
  log: RoomEvent[] = [];
  rooms: FakeRoom[] = [];
  private n = 0;
  private paused = false;
  held: RoomEvent[] = [];
  id() {
    return `$ev${String(++this.n).padStart(6, "0")}`;
  }
  post(e: RoomEvent) {
    this.log.push(e);
    if (this.paused) this.held.push(e);
    else queueMicrotask(() => this.deliver(e));
  }
  /** put an event into the log as if the server had it (e.g. from before anybody listened) */
  inject(e: RoomEvent, deliver = true) {
    this.log.push(e);
    if (deliver) queueMicrotask(() => this.deliver(e));
  }
  deliver(e: RoomEvent) {
    for (const r of this.rooms) r.deliver(clone(e));
  }
  pause() {
    this.paused = true;
  }
  release(order?: (evs: RoomEvent[]) => RoomEvent[]) {
    this.paused = false;
    const evs = order ? order(this.held) : this.held;
    this.held = [];
    for (const e of evs) this.deliver(e);
  }
  sent(type: string) {
    return this.log.filter((e) => e.type === type);
  }
}

export interface FakeOpts {
  mode?: "matrix" | "local";
  /** how many recent timeline events the client can read (Element: ~20; E2EE newcomer: 0) */
  readLimit?: number;
  /** sendState throws M_FORBIDDEN */
  forbidState?: boolean;
  marcade?: (action: string, data: object) => Promise<unknown>;
  roomId?: string;
}

export class FakeRoom implements Room {
  readonly mode: "matrix" | "local";
  readonly widgetId = "w1";
  readonly clientId = "io.element.web";
  readonly roomId: string;
  myName: string;
  ready = Promise.resolve(true);
  names = new Map<string, string>();
  marcade?: (action: string, data: object) => Promise<unknown>;
  private subs: ((e: RoomEvent) => void)[] = [];
  connected = true;
  constructor(
    public hub: Hub,
    readonly me: string,
    private o: FakeOpts = {},
  ) {
    this.mode = o.mode ?? "matrix";
    this.roomId = o.roomId ?? "!room:test";
    this.myName = me.slice(1).split(":")[0]!;
    if (o.marcade) this.marcade = o.marcade;
    hub.rooms.push(this);
  }
  deliver(e: RoomEvent) {
    if (this.connected) this.subs.forEach((f) => f(e));
  }
  disconnect() {
    this.connected = false;
    this.hub.rooms = this.hub.rooms.filter((r) => r !== this);
  }
  async readState(type: string, stateKey?: string) {
    const latest = new Map<string, RoomEvent>();
    for (const e of this.hub.log) if (e.type === type && e.state_key !== undefined && (stateKey === undefined || e.state_key === stateKey)) latest.set(e.state_key, e);
    return [...latest.values()].map(clone);
  }
  async readTimeline(type: string, limit: number) {
    const all = this.hub.log.filter((e) => e.state_key === undefined);
    const visible = this.o.readLimit === undefined ? all : this.o.readLimit <= 0 ? [] : all.slice(-this.o.readLimit);
    return visible
      .filter((e) => e.type === type)
      .slice(-limit)
      .reverse()
      .map(clone);
  }
  async sendState(type: string, key: string, content: object) {
    if (this.o.forbidState) throw new Error("M_FORBIDDEN: power level too low");
    this.hub.post({ type, sender: this.me, content: clone(content) as Record<string, unknown>, event_id: this.hub.id(), ts: Date.now(), state_key: key });
  }
  async send(type: string, content: object) {
    const e = { type, sender: this.me, content: clone(content) as Record<string, unknown>, event_id: this.hub.id(), ts: Date.now() };
    this.hub.post(e);
    return { event_id: e.event_id };
  }
  onEvent(cb: (e: RoomEvent) => void) {
    this.subs.push(cb);
  }
}

/** let queued microtasks and resolved promises run */
export async function flush(n = 5) {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

/** a fixed shuffle (mulberry32) */
export function shuffle<T>(xs: T[], seed: number): T[] {
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
