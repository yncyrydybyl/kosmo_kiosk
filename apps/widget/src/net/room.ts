/**
 * The room: Matrix (widget API) or local (BroadcastChannel + localStorage, for dev, tests and
 * opening the URL outside a Matrix client).
 *
 * Room data model (GAME.md §6.1, all custom types under io.kosmo_kiosk.*):
 *   io.kosmo_kiosk.season   timeline: founds a season {v, n}; the first valid one by (ts, event_id) wins
 *   io.kosmo_kiosk.act      timeline: a batch of commands {v, season, to?, cmds}
 *   io.kosmo_kiosk.kiosk    state, state_key = own mxid (timeline fallback): a player's checkpoint
 *   io.kosmo_kiosk.news     timeline: nudges for the feed and the cabinet notifications
 *   io.kosmo_kiosk.hello    timeline: "I just opened the game and miss data, please send a digest"
 *   io.kosmo_kiosk.digest   timeline: what a client knows (checkpoints + recent acts), for late
 *                           joiners, reloads in busy rooms and new members of E2EE rooms
 *
 * Read only: m.room.member (names, joins), m.room.power_levels (state or timeline for checkpoints),
 * m.room.create (room version 12 creators have the highest power), m.room.encryption (E2EE room).
 * State reads keep only the newest event per (type, state_key) by origin_server_ts: some hosts (the
 * Marcade Player's rust-sdk driver) answer read_events with a state key from the history, newest first.
 * The power-levels SEND capability is only requested later, when an admin presses "Let everyone
 * save" (requestMore). Plus, only in Element Web/Desktop: io.element.widgets.layout (state, key "")
 * to maximise the widget where the browser does not allow the Fullscreen API (ui/fullscreen.ts).
 */
import { WidgetApi, WidgetApiToWidgetAction, type IWidgetApiRequest, type IRoomEvent } from "matrix-widget-api";
import { now } from "../clock";
import { capabilities, clientIdOf, MEMBER } from "./capabilities";

export interface RoomEvent {
  type: string;
  sender: string;
  content: Record<string, unknown>;
  event_id: string;
  ts: number;
  state_key?: string;
}

export interface Room {
  readonly mode: "matrix" | "local";
  readonly me: string;
  /** Widget id in the room (Matrix mode), the key in Element's layout event. */
  readonly widgetId: string;
  /** MSC2873 client id, see clientIdOf. */
  readonly clientId: string;
  /** Room id from the URL ("" if missing; "local" offline). Keys the per-room cache. */
  readonly roomId: string;
  myName: string;
  ready: Promise<boolean>;
  /** stateKey: only that key (needed when the capability is limited to one key). */
  readState(type: string, stateKey?: string): Promise<RoomEvent[]>;
  readTimeline(type: string, limit: number): Promise<RoomEvent[]>;
  sendState(type: string, key: string, content: object): Promise<void>;
  send(type: string, content: object): Promise<{ event_id: string }>;
  onEvent(cb: (e: RoomEvent) => void): void;
  names: Map<string, string>;
  onLanguage?: (cb: (lang?: string) => void) => void;
  /** Matrix only: whether the client approved a capability (false before the handshake). */
  has?: (cap: string) => boolean;
  /** Matrix only: ask the client for more capabilities later (MSC2974). Resolves true when approved. */
  requestMore?: (caps: string[]) => Promise<boolean>;
  /** Matrix only: a Marcade host action such as io.marcade.medal (net/marcade.ts); other hosts refuse it */
  marcade?: (action: string, data: object) => Promise<unknown>;
}

export const toEv = (e: IRoomEvent | Record<string, unknown>): RoomEvent | null => {
  const o = e as Record<string, unknown>;
  if (typeof o.type !== "string" || typeof o.sender !== "string") return null;
  const content = o.content && typeof o.content === "object" && !Array.isArray(o.content) ? (o.content as Record<string, unknown>) : {};
  return {
    type: o.type,
    sender: o.sender,
    content,
    event_id: String(o.event_id ?? ""),
    ts: Number(o.origin_server_ts ?? 0),
    state_key: typeof o.state_key === "string" ? o.state_key : undefined,
  };
};

/**
 * The newest event per (type, state_key) by origin_server_ts, so the result does not depend on the
 * order the host returns state in. On equal timestamps the first one listed wins.
 */
export function newestState(evs: RoomEvent[]): RoomEvent[] {
  const best = new Map<string, RoomEvent>();
  for (const e of evs) {
    if (e.state_key === undefined) continue;
    const k = `${e.type}\u0000${e.state_key}`;
    const was = best.get(k);
    if (!was || e.ts > was.ts) best.set(k, e);
  }
  return [...best.values()];
}

// ---------------------------------------------------------------- Matrix

export class MatrixRoom implements Room {
  readonly mode = "matrix" as const;
  readonly me: string;
  readonly widgetId: string;
  readonly clientId: string;
  readonly roomId: string;
  myName: string;
  ready: Promise<boolean>;
  names = new Map<string, string>();
  /** the capabilities asked for at start (CAPABILITIES.md) */
  readonly requested: string[];
  private subs: ((e: RoomEvent) => void)[] = [];
  /** Events that arrive before anybody listens (Element pushes the room state once, right after
   *  the capabilities are approved, often before the store is up). Flushed to the first listener. */
  private buf: RoomEvent[] | null = [];
  private langSubs: ((l?: string) => void)[] = [];
  /** origin_server_ts of the member event a name came from (an older one never overwrites it) */
  private nameTs = new Map<string, number>();

  /** Must run synchronously at module load: Element sends its capabilities request once, on iframe load. */
  constructor(private api: WidgetApi, q: URLSearchParams) {
    this.me = q.get("userId") ?? "";
    this.myName = q.get("displayName") ?? this.me;
    this.widgetId = q.get("widgetId") ?? q.get("matrix_widget_id") ?? "";
    this.clientId = clientIdOf(q);
    this.roomId = q.get("roomId") ?? q.get("matrix_room_id") ?? "";
    this.requested = capabilities(this.clientId);
    for (const c of this.requested) api.requestCapability(c);
    const ack = (ev: CustomEvent<IWidgetApiRequest>) => {
      ev.preventDefault();
      api.transport.reply(ev.detail, {});
    };
    api.on(`action:${WidgetApiToWidgetAction.SendEvent}`, (ev: CustomEvent<IWidgetApiRequest>) => {
      ack(ev);
      const e = toEv(ev.detail.data as unknown as Record<string, unknown>);
      if (e) this.emit(e);
    });
    api.on(`action:${WidgetApiToWidgetAction.UpdateState}`, (ev: CustomEvent<IWidgetApiRequest>) => {
      ack(ev);
      const st = (ev.detail.data as { state?: unknown[] }).state ?? [];
      for (const raw of st) {
        const e = toEv(raw as Record<string, unknown>);
        if (e) this.emit(e);
      }
    });
    api.on(`action:${WidgetApiToWidgetAction.ThemeChange}`, ack);
    api.on(`action:${WidgetApiToWidgetAction.WidgetConfig}`, ack);
    api.on(`action:${WidgetApiToWidgetAction.LanguageChange}`, (ev: CustomEvent<IWidgetApiRequest>) => {
      ack(ev);
      const l = (ev.detail.data as { lang?: string }).lang;
      this.langSubs.forEach((f) => f(l));
    });
    api.transport.timeoutSeconds = 30;
    api.start();
    api.sendContentLoaded().catch(() => undefined);
    this.ready = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 60_000);
      api.once("ready", () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    void this.ready.then((ok) => (ok ? this.loadNames() : undefined));
  }

  /** A Marcade host action (net/marcade.ts): answered by the Marcade app, refused by other hosts */
  marcade(action: string, data: object): Promise<unknown> {
    return this.api.transport.send(action, data as Record<string, unknown>);
  }

  private emit(e: RoomEvent) {
    if (e.type === MEMBER && e.state_key) this.setName(e);
    if (this.buf) {
      if (this.buf.length < 2000) this.buf.push(e);
      return;
    }
    this.subs.forEach((f) => f(e));
  }

  private setName(e: RoomEvent) {
    const uid = e.state_key;
    if (!uid || e.ts < (this.nameTs.get(uid) ?? -Infinity)) return;
    this.nameTs.set(uid, e.ts);
    const n = e.content.displayname;
    if (typeof n === "string" && n) {
      this.names.set(uid, n);
      if (uid === this.me) this.myName = n;
    }
  }

  private async loadNames() {
    try {
      for (const e of await this.readState(MEMBER)) this.setName(e);
    } catch {
      /* names are cosmetic */
    }
  }

  onLanguage(cb: (l?: string) => void) {
    this.langSubs.push(cb);
  }

  async readState(type: string, stateKey?: string) {
    // never pass a room id: Element would treat it as cross-room access (playbook B2.1)
    const r = await this.api.readStateEvents(type, 200, stateKey);
    return newestState(r.map(toEv).filter((e): e is RoomEvent => !!e && e.type === type));
  }
  async readTimeline(type: string, limit: number) {
    const r = await this.api.readRoomEvents(type, limit);
    return r.map(toEv).filter((e): e is RoomEvent => !!e && e.state_key === undefined);
  }
  async sendState(type: string, key: string, content: object) {
    await this.api.sendStateEvent(type, key, content);
  }
  async send(type: string, content: object) {
    const r = await this.api.sendRoomEvent(type, content);
    return { event_id: r.event_id ?? "" };
  }
  onEvent(cb: (e: RoomEvent) => void) {
    this.subs.push(cb);
    const b = this.buf;
    if (b) {
      this.buf = null;
      for (const e of b) this.subs.forEach((f) => f(e));
    }
  }
  /** Whether the client approved a capability (after the handshake). */
  has(cap: string) {
    return this.api.hasCapability(cap);
  }
  async requestMore(caps: string[]) {
    try {
      this.api.requestCapabilities(caps);
      await this.api.updateRequestedCapabilities();
    } catch {
      return false;
    }
    // the client asks the user, then sends notify_capabilities (handled inside WidgetApi)
    for (let i = 0; i < 240; i++) {
      if (caps.every((c) => this.api.hasCapability(c))) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  }
}

// ---------------------------------------------------------------- local

export const LOCAL_LOG = "kosmo.local.log";
export const LOCAL_LOG_MAX = 1500;
export const LOCAL_CHANNEL = "kosmo_kiosk";

interface Channel {
  postMessage(m: unknown): void;
  onmessage: ((m: MessageEvent) => void) | null;
  close?(): void;
}
export interface LocalDeps {
  storage?: Storage;
  channel?: () => Channel | null;
}

type LocalEv = RoomEvent & { sender_name?: string };

/**
 * Two tabs with `?mode=local&name=A` and `&name=B` share one room: events go to a localStorage log
 * (last 1500) and to a BroadcastChannel. The server timestamp is the (shifted) local clock, so both
 * tabs need the same `&clock=`.
 */
export class LocalRoom implements Room {
  readonly mode = "local" as const;
  readonly me: string;
  readonly widgetId = "";
  readonly roomId = "local";
  readonly clientId: string;
  myName: string;
  ready = Promise.resolve(true);
  names = new Map<string, string>();
  private ch: Channel | null = null;
  private subs: ((e: RoomEvent) => void)[] = [];
  private store: Storage;

  constructor(q: URLSearchParams, deps: LocalDeps = {}) {
    this.store = deps.storage ?? localStorage;
    this.clientId = clientIdOf(q);
    let name = (q.get("name") ?? "").trim().slice(0, 20);
    if (!name) {
      name = this.store.getItem("kosmo.local.name") ?? "";
      if (!name) {
        name = `Guest ${Math.floor(Math.random() * 900 + 100)}`;
        this.store.setItem("kosmo.local.name", name);
      }
    }
    this.myName = name;
    this.me = localId(name);
    this.names.set(this.me, name);
    for (const e of this.log() as LocalEv[]) if (e.sender_name) this.names.set(e.sender, e.sender_name);
    try {
      this.ch = deps.channel ? deps.channel() : new BroadcastChannel(LOCAL_CHANNEL);
      if (this.ch)
        this.ch.onmessage = (m) => {
          const e = m.data as LocalEv;
          if (!e || typeof e.type !== "string") return;
          if (e.sender_name) this.names.set(e.sender, e.sender_name);
          this.subs.forEach((f) => f(e));
        };
    } catch {
      /* single tab */
    }
  }

  private log(): RoomEvent[] {
    try {
      const v = JSON.parse(this.store.getItem(LOCAL_LOG) ?? "[]") as unknown;
      return Array.isArray(v) ? (v as RoomEvent[]) : [];
    } catch {
      return [];
    }
  }
  private append(e: LocalEv) {
    e.sender_name = this.myName;
    const l = this.log();
    l.push(e);
    try {
      this.store.setItem(LOCAL_LOG, JSON.stringify(l.slice(-LOCAL_LOG_MAX)));
    } catch {
      /* full: the channel still delivers */
    }
    this.ch?.postMessage(e);
    // own echo, like a Matrix client delivers the remote echo
    queueMicrotask(() => this.subs.forEach((f) => f(e)));
  }
  async readState(type: string, stateKey?: string) {
    const latest = new Map<string, RoomEvent>();
    for (const e of this.log()) if (e.type === type && e.state_key !== undefined && (stateKey === undefined || e.state_key === stateKey)) latest.set(e.state_key, e);
    return [...latest.values()];
  }
  /** newest first, like Element's read_events */
  async readTimeline(type: string, limit: number) {
    return this.log()
      .filter((e) => e.type === type && e.state_key === undefined)
      .slice(-limit)
      .reverse();
  }
  async sendState(type: string, key: string, content: object) {
    this.append({ type, sender: this.me, content: clone(content), event_id: newId(), ts: now(), state_key: key });
  }
  async send(type: string, content: object) {
    const e = { type, sender: this.me, content: clone(content), event_id: newId(), ts: now() };
    this.append(e);
    return { event_id: e.event_id };
  }
  onEvent(cb: (e: RoomEvent) => void) {
    this.subs.push(cb);
  }
  close() {
    this.ch?.close?.();
  }
}

const clone = (o: object) => JSON.parse(JSON.stringify(o)) as Record<string, unknown>;
export const localId = (name: string) => `@${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "guest"}:local`;

let seq = 0;
const newId = () => `$local-${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

// ---------------------------------------------------------------- boot

export function connectRoom(q: URLSearchParams): Room {
  const widgetId = q.get("widgetId") ?? q.get("matrix_widget_id");
  if (q.get("mode") !== "local" && widgetId && window.parent !== window) {
    let origin: string | null = null;
    try {
      const p = q.get("parentUrl");
      if (p) {
        const o = new URL(p).origin;
        origin = o !== "null" ? o : null;
      }
    } catch {
      /* keep null */
    }
    return new MatrixRoom(new WidgetApi(widgetId, origin), q);
  }
  return new LocalRoom(q);
}
