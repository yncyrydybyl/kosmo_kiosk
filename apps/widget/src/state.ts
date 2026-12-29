/**
 * The store: everything the widget knows about the room, folded into one game state.
 *
 *   seasonEvs  io.kosmo_kiosk.season events (the founding race is decided by the sim)
 *   acts       io.kosmo_kiosk.act events by id (raw, so they can go into digests unchanged)
 *   kiosks     the newest checkpoint per player (state, timeline fallback, digests, cache)
 *   pending    my commands that are queued or sent but not echoed yet ("sending..."); they are
 *              shown by applying them to a copy of the folded room (`view`) and never go into
 *              checkpoints or digests
 *
 * Folding: one incremental `Folder` runs up to now. An act that is not later than the folded time
 * (a late event, or simply network delay) refolds. To keep that cheap the store keeps a local
 * consistent cut: checkpoints of every player taken by its own fold a few minutes in the past
 * (GAME.md §10.2 "recompute from the nearest checkpoint before it"). With the full log, a fold
 * from a cut equals the full replay (tested in test/store.test.ts).
 *
 * Saved per user and room (localStorage `kosmo.room.<user>|<room>`): season events, checkpoints,
 * acts and news, so reopening is instant even when Element can read only ~20 events.
 */
import {
  C, Folder, MEDALS, actContent, applyCmd, buildDigest, currentSeason, diff, homePos, medalsEarned, mergeInto, moons, newPlayer,
  newerCheckpoint, parseAct, parseCheckpoint, parseDigest, parseSeasonEv, progressOf, seasonEnd, sortActs, speedPct,
  type ActEv, type BotCmd, type Checkpoint, type Cmd, type Ctx, type Digest, type Fx, type MedalId, type Moon, type Player,
  type RawEv, type Room as SimRoom, type SeasonInfo, type Swarm, type Trip,
} from "@kosmo/sim";
import { now } from "./clock";
import { CREATE, ENCRYPTION, EV, MEMBER, POWER, POWER_SEND } from "./net/capabilities";
import { CidSource } from "./net/ids";
import { reportMedal, reportProgress } from "./net/marcade";
import { canSendState, creatorsOf, openStateFor, type PowerLevels } from "./net/power";
import type { Room, RoomEvent } from "./net/room";
import { DIGEST_EVERY, HELLO_EVERY, JOIN_GRACE, PEER_WINDOW, answerDelay } from "./net/sync";

export const CHECKPOINT_EVERY = 10 * 60_000;
/** checkpoints are taken this far in the past, so a slightly late act rarely makes them stale */
export const CHECKPOINT_SAFE = 3 * 60_000;
const ACT_PAGE = 400;
/** the first checkpoint waits until "now - CHECKPOINT_SAFE" is past my first act */
export const FIRST_CHECKPOINT_DELAY = 3 * 60_000 + 4_000;
export const BATCH_MS = 1_200;
/** the local cut sits this far behind now and is renewed when it gets older than CUT_EVERY */
export const CUT_LAG = 5 * 60_000;
export const CUT_EVERY = 15 * 60_000;
export const NEWS_EVERY = 30 * 60_000;
export const PENDING_TIMEOUT = 3 * 60_000;
export const CACHE_ACTS = 4_000;
/** hello retries on a timer while something is still missing: gaps 20 s, 40 s, 80 s, ... up to HELLO_MAX */
export const HELLO_RETRIES = 5;
export const HELLO_MAX = 5 * 60_000;
/** a hello read at load this young, that no digest answered yet, gets an answer */
export const HELLO_FRESH = 10 * 60_000;
/** encrypted room, no season known: "found" waits this long after the first hello (and a second hello) */
export const E2EE_FOUND_WAIT = 25_000;
export type FoundBlock = "syncing" | "asking" | "waiting";
export const NEWS_KINDS = ["rush", "stage", "order", "thanks"] as const;
export type NewsKind = (typeof NEWS_KINDS)[number];

export type Why = "load" | "fold" | "pending" | "news" | "names" | "power" | "sync" | "season" | "sendFailed";

export interface Pending {
  cid: string;
  cmd: Cmd;
  at: number;
  sent: boolean;
  eventId?: string;
}

/** what the UI gets besides the sim's fx */
export type StoreFx = Fx | { k: "medal"; id: MedalId; icon: string } | { k: "mine-rejected"; cid: string; reason: string };

interface Cut {
  at: number;
  cps: Record<string, Checkpoint>;
}

interface Cache {
  v: 1;
  seasons: RawEv[];
  kiosks: Record<string, Checkpoint>;
  acts: RawEv[];
  news: RoomEvent[];
}

const isMxid = (s: string) => /^@[^:]+:.+/.test(s);
const localpart = (uid: string) => uid.replace(/^@/, "").split(":")[0]!;
const clone = <T>(v: T): T => structuredClone(v);
const toRaw = (e: RoomEvent): RawEv => ({ event_id: e.event_id, sender: e.sender, origin_server_ts: e.ts, content: e.content });

export interface StoreDeps {
  storage?: Storage;
  random?: () => number;
}

/** applyCmd context over a copy of the folded room: previews pending commands */
class PreviewCtx implements Ctx {
  readonly seed: number;
  readonly moonList: Moon[];
  constructor(
    public room: SimRoom,
    private known: (m: string) => boolean,
  ) {
    this.seed = room.season.seed;
    this.moonList = moons(this.seed);
  }
  stage() {
    return this.room.machine.stage;
  }
  isPlayer(m: string) {
    return !!this.room.players[m] || this.known(m);
  }
  posOf(m: string) {
    return homePos(this.seed, m);
  }
  speedOf(m: string) {
    const p = this.room.players[m];
    return p ? speedPct(p, this.room.machine.stage) : 100;
  }
  addTrip(owner: string, tr: Trip) {
    this.room.players[owner]?.trips.push(tr);
  }
  swarm(k: number): Swarm | undefined {
    return this.room.swarms.find((s) => s.k === k);
  }
  ghostTimes(): Trip | undefined {
    return undefined;
  }
}

export class Store {
  readonly me: string;
  seasonEvs = new Map<string, RawEv>();
  acts = new Map<string, RawEv>();
  kiosks: Record<string, Checkpoint> = {};
  news: RoomEvent[] = [];
  power: PowerLevels | null = null;
  /** room version 12: the creators (highest power, not in power_levels.users) */
  creators: string[] = [];
  /** m.room.encryption is set: newcomers and new devices cannot read the history */
  encrypted = false;
  season: SeasonInfo | null = null;
  /** the confirmed fold (no pending commands) */
  sim: SimRoom | null = null;
  /** what the UI shows: `sim`, plus my pending commands applied to a copy */
  view: SimRoom | null = null;
  pending: Pending[] = [];
  loaded = false;
  stateBlocked = false;
  /** members that joined (m.room.member) */
  joined = new Set<string>();
  /** debug: folds and refolds since start */
  stats = { folds: 0, refolds: 0, lastFoldMs: 0 };

  private parsed = new Map<string, ActEv | null>();
  private folder: Folder | null = null;
  private held: ActEv[] = [];
  /** the latest act ts folded so far (acts up to now + 5 min are applied, like fold()) */
  private foldTo = 0;
  private cut: Cut | null = null;
  private lastSnap: SimRoom | null = null;
  private subs = new Set<(why: Why) => void>();
  private fxSubs = new Set<(fx: StoreFx[]) => void>();
  private cids: CidSource;
  private storage: Storage;
  private random: () => number;
  private readonly cacheKey: string;
  private readonly medalKey: string;
  private readonly newsKey: string;
  private readyAt = 0;
  private refoldTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private flushTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private cacheTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private cpTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private digestTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private lastDigestAt = 0;
  private lastHelloAt = 0;
  private gotDigestSinceHello = false;
  private firstHelloAt = 0;
  private helloTries = 0;
  private helloTimer: ReturnType<typeof setTimeout> | 0 = 0;
  private peerTimer: ReturnType<typeof setTimeout> | 0 = 0;
  /** origin_server_ts of the newest state event per (type, state_key): an older one never wins */
  private stateTs = new Map<string, number>();
  private syncWaiters: (() => void)[] = [];
  private lastCpAt = 0;
  private lastCpHash = -1;
  private actedSinceCp = false;
  private medalsKnown: Set<string>;
  private medalsPrimed = false;
  private lastProgress = "";
  private shownRejects = new Set<string>();
  private inflight = 0;
  /** I have every act of the room (not only the newest page) */
  fullHistory = false;

  constructor(
    public room: Room,
    deps: StoreDeps = {},
  ) {
    this.me = room.me;
    this.storage = deps.storage ?? localStorage;
    this.random = deps.random ?? Math.random;
    this.cids = new CidSource(this.storage, this.random);
    const scope = `${room.me}|${room.roomId}`;
    this.cacheKey = `kosmo.room.${scope}`;
    this.medalKey = `kosmo.medals.${scope}`;
    this.newsKey = `kosmo.newsAt.${scope}`;
    this.medalsKnown = new Set(this.read<string[]>(this.medalKey, []));
  }

  // ------------------------------------------------------------ storage helpers

  private read<T>(k: string, d: T): T {
    try {
      const v = this.storage.getItem(k);
      return v ? (JSON.parse(v) as T) : d;
    } catch {
      return d;
    }
  }
  private save(k: string, v: unknown) {
    try {
      this.storage.setItem(k, JSON.stringify(v));
    } catch {
      /* full or blocked */
    }
  }

  // ------------------------------------------------------------ events out

  on(f: (why: Why) => void) {
    this.subs.add(f);
    return () => this.subs.delete(f);
  }
  onFx(f: (fx: StoreFx[]) => void) {
    this.fxSubs.add(f);
    return () => this.fxSubs.delete(f);
  }
  private emit(why: Why) {
    this.subs.forEach((f) => f(why));
  }
  private emitFx(fx: StoreFx[]) {
    if (fx.length) this.fxSubs.forEach((f) => f(fx));
  }

  // ------------------------------------------------------------ names

  name(uid: string): string {
    const look = this.sim?.players[uid]?.name || this.kiosks[uid]?.player.name;
    if (look) return look;
    const n = this.room.names.get(uid);
    if (n && !isMxid(n)) return n;
    if (uid === this.me && this.room.myName && !isMxid(this.room.myName)) return this.room.myName;
    return localpart(uid);
  }

  /** my player in the shown state (null before my first act) */
  mine(): Player | null {
    return this.view?.players[this.me] ?? null;
  }

  // ------------------------------------------------------------ loading

  async load() {
    // listen first: the room buffers what arrived before (Element's one update_state push)
    this.room.onEvent((e) => this.ingest(e, !this.loaded));
    this.restoreCache();
    const ok = await this.room.ready;
    const safe = <T>(p: Promise<T[]>) => p.catch(() => [] as T[]);
    if (ok) {
      const [cps, pl, members, seasons, acts, cpTl, news, digests, create, enc, hellos] = await Promise.all([
        safe(this.room.readState(EV.kiosk)),
        safe(this.room.readState(POWER, "")),
        safe(this.room.readState(MEMBER)),
        safe(this.room.readTimeline(EV.season, 20)),
        safe(this.room.readTimeline(EV.act, ACT_PAGE)),
        safe(this.room.readTimeline(EV.kiosk, 100)),
        safe(this.room.readTimeline(EV.news, 40)),
        safe(this.room.readTimeline(EV.digest, 5)),
        safe(this.room.readState(CREATE, "")),
        safe(this.room.readState(ENCRYPTION, "")),
        safe(this.room.readTimeline(EV.hello, 5)),
      ]);
      for (const e of [...create, ...enc, ...pl, ...members, ...seasons, ...digests, ...cps, ...cpTl, ...acts, ...news]) this.ingest(e, true);
      // fewer acts than asked for: this is the whole history (else only checkpoints + recent acts)
      this.fullHistory = acts.length < ACT_PAGE;
      this.loaded = true;
      this.readyAt = Date.now();
      this.refold();
      this.answerRecentHello(hellos, digests);
    } else {
      this.loaded = true;
      this.readyAt = Date.now();
      this.refold();
    }
    this.emit("load");
    this.saveCacheSoon();
    if (ok && this.room.mode === "matrix" && this.needsSync()) this.hello();
  }

  /**
   * Somebody asked for a digest shortly before I opened the game, and nobody answered yet (in an
   * encrypted room that newcomer may see nothing else): answer it like a live hello.
   */
  private answerRecentHello(hellos: RoomEvent[], digests: RoomEvent[]) {
    if (this.room.mode !== "matrix") return;
    const t = Date.now();
    const h = hellos.filter((e) => e.sender !== this.me && t - e.ts < HELLO_FRESH).sort((a, b) => b.ts - a.ts)[0];
    if (!h || digests.some((d) => d.ts >= h.ts)) return;
    this.scheduleDigest(h.event_id);
  }

  /** After loading: is anything missing that only the other players can tell us? */
  needsSync(): boolean {
    if (!this.season) return true;
    const others = new Set<string>();
    for (const m of Object.keys(this.kiosks)) if (m !== this.me) others.add(m);
    for (const a of this.seasonActs()) if (a.sender !== this.me) others.add(a.sender);
    if (others.size === 0) return true;
    // a sender we know only from acts that start long after the season began: its early history is missing
    const first = new Map<string, number>();
    for (const a of this.seasonActs()) if (!first.has(a.sender)) first.set(a.sender, a.ts);
    for (const [m, ts] of first) if (!this.kiosks[m] && ts > this.season.start + C.HOUR) return true;
    return false;
  }

  private restoreCache() {
    const c = this.read<Partial<Cache> | null>(this.cacheKey, null);
    if (!c || c.v !== 1) return;
    for (const e of Array.isArray(c.seasons) ? c.seasons : []) if (parseSeasonEv(e)) this.seasonEvs.set(e.event_id, e);
    for (const [m, raw] of Object.entries(c.kiosks && typeof c.kiosks === "object" ? c.kiosks : {})) {
      const cp = parseCheckpoint(raw);
      if (cp && isMxid(m)) this.kiosks[m] = newerCheckpoint(this.kiosks[m], cp)!;
    }
    for (const e of Array.isArray(c.acts) ? c.acts : []) if (e && typeof e === "object" && this.parse(e)) this.acts.set(e.event_id, e);
    for (const n of Array.isArray(c.news) ? c.news.slice(0, 60) : []) if (n && typeof n.event_id === "string" && typeof n.sender === "string") this.news.push(n);
  }

  private saveCacheSoon() {
    if (this.cacheTimer || !this.loaded) return;
    this.cacheTimer = setTimeout(() => {
      this.cacheTimer = 0;
      this.saveCache();
    }, 1500);
  }

  saveCache() {
    const acts = [...this.acts.values()].sort((a, b) => b.origin_server_ts - a.origin_server_ts).slice(0, CACHE_ACTS);
    const seasons = [...this.seasonEvs.values()].sort((a, b) => b.origin_server_ts - a.origin_server_ts).slice(0, 6);
    const cache: Cache = { v: 1, seasons, kiosks: this.kiosks, acts, news: this.news.slice(0, 40) };
    this.save(this.cacheKey, cache);
  }

  // ------------------------------------------------------------ ingest

  private parse(e: RawEv): ActEv | null {
    let a = this.parsed.get(e.event_id);
    if (a === undefined) {
      a = parseAct(e);
      this.parsed.set(e.event_id, a);
    }
    return a;
  }

  /** the acts of the current season, sorted by (ts, id) */
  seasonActs(): ActEv[] {
    const s = this.season;
    if (!s) return [];
    const out: ActEv[] = [];
    for (const e of this.acts.values()) {
      const a = this.parse(e);
      if (a && a.season === s.n) out.push(a);
    }
    return sortActs(out);
  }

  /** state events: an older one (by origin_server_ts) never replaces a newer one, whatever the host's order */
  private freshState(e: RoomEvent): boolean {
    if (e.state_key === undefined) return true;
    const k = `${e.type}\u0000${e.state_key}`;
    const was = this.stateTs.get(k);
    if (was !== undefined && e.ts < was) return false;
    this.stateTs.set(k, e.ts);
    return true;
  }

  ingest(e: RoomEvent, quiet: boolean) {
    // somebody else is playing right now: if I still miss data, this is a good moment to ask again
    if (!quiet && e.sender !== this.me && (e.type === EV.act || e.type === EV.season || e.type === EV.kiosk || e.type === EV.news)) this.peerSoon();
    switch (e.type) {
      case EV.season: {
        if (this.seasonEvs.has(e.event_id) || !parseSeasonEv(toRaw(e))) return;
        this.seasonEvs.set(e.event_id, toRaw(e));
        if (!quiet) {
          this.cut = null;
          this.refoldSoon();
          this.saveCacheSoon();
        }
        return;
      }
      case EV.act: {
        if (!e.event_id || this.acts.has(e.event_id)) return;
        const raw = toRaw(e);
        const a = this.parse(raw);
        if (!a) return;
        this.acts.set(e.event_id, raw);
        if (a.sender === this.me) this.confirm(a);
        if (!quiet) {
          this.onAct(a);
          this.saveCacheSoon();
        }
        return;
      }
      case EV.kiosk: {
        // state: only the own key; timeline fallback: the sender's
        if (e.state_key !== undefined && e.state_key !== e.sender) return;
        const cp = parseCheckpoint(e.content);
        if (cp) this.addCheckpoint(e.sender, cp, quiet);
        return;
      }
      case EV.news: {
        const c = e.content;
        if (c.v !== 1 || !NEWS_KINDS.includes(c.k as NewsKind) || this.news.some((n) => n.event_id === e.event_id)) return;
        this.news.unshift(e);
        this.news.sort((a, b) => b.ts - a.ts);
        this.news = this.news.slice(0, 60);
        if (!quiet) {
          this.emit("news");
          this.saveCacheSoon();
        }
        return;
      }
      case EV.hello:
        if (!quiet && this.loaded && e.sender !== this.me) this.scheduleDigest(e.event_id);
        return;
      case EV.digest: {
        if (!quiet && e.sender === this.me) this.lastDigestAt = Date.now();
        else if (!quiet && this.digestTimer) {
          clearTimeout(this.digestTimer); // somebody answered first
          this.digestTimer = 0;
        }
        const d = parseDigest(e.content);
        if (d) this.mergeDigest(d, quiet);
        if (!quiet && e.sender !== this.me) {
          this.gotDigestSinceHello = true;
          const w = this.syncWaiters;
          this.syncWaiters = [];
          w.forEach((f) => f());
        }
        return;
      }
      case POWER:
        if ((e.state_key ?? "") !== "" || !this.freshState({ ...e, state_key: "" })) return;
        this.power = e.content;
        if (!quiet) this.emit("power");
        return;
      case CREATE:
        if ((e.state_key ?? "") !== "" || !this.freshState({ ...e, state_key: "" })) return;
        this.creators = creatorsOf(e);
        if (!quiet) this.emit("power");
        return;
      case ENCRYPTION:
        if ((e.state_key ?? "") !== "" || !this.freshState({ ...e, state_key: "" })) return;
        this.encrypted = typeof e.content.algorithm === "string" && !!e.content.algorithm;
        return;
      case MEMBER: {
        const uid = e.state_key;
        if (!uid || !this.freshState(e)) return;
        const isJoin = e.content.membership === "join";
        const isNew = isJoin && !this.joined.has(uid);
        if (isJoin) this.joined.add(uid);
        else this.joined.delete(uid);
        if (!quiet) this.emit("names");
        // a new member joined while we play: tell them what is going on (one peer answers)
        if (isNew && !quiet && uid !== this.me && this.loaded && Date.now() - this.readyAt > JOIN_GRACE) this.scheduleDigest(e.event_id || uid);
        return;
      }
    }
  }

  private addCheckpoint(m: string, cp: Checkpoint, quiet: boolean) {
    const was = this.kiosks[m];
    const win = newerCheckpoint(was, cp)!;
    if (win === was) return;
    this.kiosks[m] = win;
    if (this.cut && win.at <= this.cut.at) this.cut = null;
    if (!quiet) {
      this.refoldSoon();
      this.saveCacheSoon();
    }
  }

  private mergeDigest(d: Digest, quiet: boolean) {
    let seasonNew = false;
    if (d.seasonEv && !this.seasonEvs.has(d.seasonEv.event_id)) {
      this.seasonEvs.set(d.seasonEv.event_id, d.seasonEv);
      seasonNew = true;
    }
    const before = { ...this.kiosks };
    const r = mergeInto(this.acts, this.kiosks, d);
    if (!r.newActs && !r.newKiosks && !seasonNew) return;
    // what changed in the past drops the cut
    const cutAt = this.cut?.at ?? Infinity;
    if (seasonNew) this.cut = null;
    for (const a of d.acts) {
      const p = this.parse(a);
      if (p && p.sender === this.me) this.confirm(p);
      if (p && p.ts < cutAt) this.cut = null;
    }
    for (const [m, cp] of Object.entries(this.kiosks)) if (before[m] !== cp && cp.at <= cutAt) this.cut = null;
    if (!quiet) {
      this.refoldSoon();
      this.saveCacheSoon();
      this.emit("sync");
    }
  }

  // ------------------------------------------------------------ folding

  private refoldSoon() {
    if (this.refoldTimer || !this.loaded) return;
    this.refoldTimer = setTimeout(() => this.refold(), 60);
  }

  private onAct(a: ActEv) {
    if (!this.loaded) return;
    if (!this.folder || !this.season || a.season !== this.season.n) {
      // an act of a season we do not know: we miss its founding event
      if (a.season > (this.season?.n ?? 0)) this.hello(true);
      this.refoldSoon();
      return;
    }
    if (this.cut && a.ts < this.cut.at) this.cut = null;
    const t = now();
    if (a.ts > t + C.HOLD_FUTURE) {
      this.held.push(a);
      return;
    }
    if (this.refoldTimer || !this.folder.push(a)) {
      this.refoldSoon();
      return;
    }
    if (a.ts > this.foldTo) this.foldTo = a.ts;
    this.folder.runTo(Math.max(t, this.foldTo));
    this.afterFold();
  }

  /** move the fold to now (called every second by the app, and on visibilitychange) */
  tick() {
    if (!this.loaded) return;
    if (!this.folder) {
      // a season may have started meanwhile (held founding event, clock shift)
      if (!this.season && this.seasonEvs.size) this.refold();
      return;
    }
    const t = now();
    if (this.held.length) {
      const ready = this.held.filter((a) => a.ts <= t + C.HOLD_FUTURE);
      if (ready.length) {
        this.held = this.held.filter((a) => a.ts > t + C.HOLD_FUTURE);
        for (const a of sortActs(ready)) {
          if (!this.folder.push(a)) return this.refold();
          if (a.ts > this.foldTo) this.foldTo = a.ts;
        }
      }
    }
    this.folder.runTo(Math.max(t, this.foldTo));
    this.dropStalePending();
    this.afterFold();
  }

  /** the checkpoints to start from: the local cut where it is newer, the room's where those are */
  private startSet(s: SeasonInfo): Record<string, Checkpoint> {
    const room: Record<string, Checkpoint> = {};
    for (const [m, cp] of Object.entries(this.kiosks)) if (cp.season === s.n && cp.at >= s.start) room[m] = cp;
    let out = room;
    if (this.cut) {
      out = { ...this.cut.cps };
      for (const [m, cp] of Object.entries(room)) if (cp.at > this.cut.at) out[m] = cp;
    }
    // the fold drops acts before the base (the oldest checkpoint) of players without a checkpoint;
    // when I know such an act and have the whole history, fold from the season start instead (the
    // next cut then covers that player)
    if (this.fullHistory && this.uncovered(out)) return this.cut && !this.uncovered(room) ? room : {};
    return out;
  }

  private uncovered(set: Record<string, Checkpoint>): boolean {
    const ats = Object.values(set).map((c) => c.at);
    if (!ats.length) return false;
    const base = Math.min(...ats);
    for (const a of this.seasonActs()) {
      if (a.ts >= base) break;
      if (!set[a.sender]) return true;
    }
    return false;
  }

  /** Fold the current season from scratch (from the cut when it is still valid). */
  refold() {
    if (this.refoldTimer) clearTimeout(this.refoldTimer);
    this.refoldTimer = 0;
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    const t = now();
    const evs = [...this.seasonEvs.values()].map((e) => parseSeasonEv(e)).filter((x): x is NonNullable<typeof x> => !!x);
    const s = currentSeason(evs, t);
    if (!s) {
      this.season = null;
      this.folder = null;
      this.sim = null;
      this.cut = null;
      this.lastSnap = null;
      this.makeView();
      this.emit("fold");
      return;
    }
    if (!this.season || this.season.id !== s.id) {
      const first = !!this.season;
      this.season = s;
      this.cut = null;
      this.lastSnap = null;
      if (first) this.emit("season");
    }
    const start = this.startSet(s);
    const f = new Folder(s, { checkpoints: start });
    const held: ActEv[] = [];
    const cutAt = t - CUT_LAG;
    let makeCut = (!this.cut || this.cut.at < t - CUT_EVERY) && cutAt > s.start;
    let last = t;
    for (const a of this.seasonActs()) {
      if (a.ts > t + C.HOLD_FUTURE) {
        held.push(a);
        continue;
      }
      if (a.ts < f.room.t) {
        f.early(a);
        continue;
      }
      if (makeCut && a.ts > cutAt) {
        if (f.room.t <= cutAt) this.takeCut(f, start, cutAt);
        makeCut = false;
      }
      f.push(a);
      if (a.ts > last) last = a.ts;
    }
    if (makeCut && f.room.t <= cutAt) this.takeCut(f, start, cutAt);
    f.runTo(last);
    this.foldTo = last;
    this.folder = f;
    this.held = held;
    this.stats.refolds++;
    this.stats.lastFoldMs = typeof performance !== "undefined" ? Math.round(performance.now() - t0) : 0;
    this.afterFold();
  }

  private takeCut(f: Folder, start: Record<string, Checkpoint>, at: number) {
    f.runTo(at);
    const cps: Record<string, Checkpoint> = {};
    for (const m of Object.keys(f.room.players)) {
      const cp = f.checkpoint(m, 0);
      if (cp) cps[m] = cp;
    }
    // players still frozen at the cut keep their own (later) checkpoint
    for (const [m, cp] of Object.entries(start)) if (!cps[m] && cp.at > at) cps[m] = cp;
    this.cut = { at: f.room.t, cps };
  }

  private afterFold() {
    this.stats.folds++;
    this.sim = this.folder?.room ?? null;
    this.makeView();
    const fx: StoreFx[] = [];
    if (this.sim) {
      const snap = clone(this.sim);
      for (const f of diff(this.lastSnap, snap)) {
        fx.push(f);
        if (f.k === "rejected" && f.who === this.me && !this.shownRejects.has(f.cid)) {
          this.shownRejects.add(f.cid);
          fx.push({ k: "mine-rejected", cid: f.cid, reason: f.reason });
        }
      }
      if (!this.lastSnap) for (const r of snap.rejected) this.shownRejects.add(r.cid);
      this.lastSnap = snap;
      this.meta(fx);
      if (snap.players[this.me] && !this.kiosks[this.me]?.season) this.checkpointSoon(FIRST_CHECKPOINT_DELAY);
      else if (this.kiosks[this.me] && this.kiosks[this.me]!.season !== this.season?.n && snap.players[this.me]) this.checkpointSoon(FIRST_CHECKPOINT_DELAY);
    }
    this.emitFx(fx);
    this.emit("fold");
  }

  /** medals and progress for the Marcade app (net/marcade.ts) */
  private meta(fx: StoreFx[]) {
    const sim = this.sim;
    if (!sim || !sim.players[this.me]) return;
    const earned = medalsEarned(sim, this.me);
    let changed = false;
    for (const id of earned) {
      reportMedal(this.room, id);
      if (!this.medalsKnown.has(id)) {
        this.medalsKnown.add(id);
        changed = true;
        if (this.medalsPrimed) fx.push({ k: "medal", id, icon: medalIcon(id) });
      }
    }
    this.medalsPrimed = true;
    if (changed) this.save(this.medalKey, [...this.medalsKnown]);
    const p = progressOf(sim, this.me, now());
    const key = `${p.stars}:${p.level}`;
    if (key !== this.lastProgress) {
      this.lastProgress = key;
      reportProgress(this.room, p.stars, p.level);
    }
  }

  /** time of the local cut the next refold starts from (null: none) */
  cutAt(): number | null {
    return this.cut?.at ?? null;
  }

  medals(): MedalId[] {
    return this.sim ? medalsEarned(this.sim, this.me) : [];
  }

  // ------------------------------------------------------------ pending commands

  private known = (m: string) => !!this.kiosks[m];

  private makeView() {
    if (!this.sim || !this.season) {
      this.view = this.sim;
      return;
    }
    const live = this.pending;
    if (!live.length) {
      this.view = this.sim;
      return;
    }
    const r = clone(this.sim);
    this.applyPending(r, live.map((p) => p.cmd));
    this.view = r;
  }

  private applyPending(r: SimRoom, cmds: Cmd[]): (string | null)[] {
    const ctx = new PreviewCtx(r, this.known);
    let p = r.players[this.me];
    if (!p) {
      p = newPlayer(this.season!, this.me, r.t);
      r.players[this.me] = p;
    }
    return cmds.map((c, i) => applyCmd(ctx, p!, this.me, c, r.t, `~pending-${i}`));
  }

  /** a reason why this command would not go through right now, or null */
  check(c: BotCmd): string | null {
    if (!this.season || !this.sim) return "no season";
    if (this.sim.ended || now() >= seasonEnd(this.season)) return "season over";
    // a cheap copy: only my player and the orders can change in a check
    const base = this.view ?? this.sim;
    const r: SimRoom = { ...base, players: { ...base.players }, orders: clone(base.orders), moonOwner: base.moonOwner.slice() };
    if (base.players[this.me]) r.players[this.me] = clone(base.players[this.me]!);
    const cmd = { ...c, cid: "~check" } as Cmd;
    return this.applyPending(r, [cmd])[0] ?? null;
  }

  /**
   * Queue a command. It is checked against what the player has now (pending ones included), shown
   * at once, and sent with the others queued in the next ~1 s as one act. Returns the reason when
   * it would not go through (then nothing is sent).
   */
  command(c: BotCmd): string | null {
    const why = this.check(c);
    if (why) return why;
    const cmd = { ...c, cid: this.cids.next() } as Cmd;
    this.pending.push({ cid: cmd.cid, cmd, at: now(), sent: false });
    this.makeView();
    this.emit("pending");
    const unsent = this.pending.filter((p) => !p.sent).length;
    if (unsent >= C.MAX_CMDS) this.flush();
    else this.flushSoon(BATCH_MS);
    return null;
  }

  private flushSoon(ms: number) {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = 0;
      this.flush();
    }, ms);
  }

  /** my acts the sim counts for the rate cap (12 per 10 min), including the ones in flight */
  private recentActs(t: number): number[] {
    const out: number[] = [];
    for (const e of this.acts.values()) if (e.sender === this.me && e.origin_server_ts > t - C.RATE_WINDOW) out.push(e.origin_server_ts);
    for (let i = 0; i < this.inflight; i++) out.push(t);
    return out.sort((a, b) => a - b);
  }

  /** send the queued commands as one act now */
  flush() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = 0;
    const s = this.season;
    const batch = this.pending.filter((p) => !p.sent).slice(0, C.MAX_CMDS);
    if (!s || !batch.length) return;
    const t = now();
    const recent = this.recentActs(t);
    // keep one act spare for the cap; wait until the oldest one leaves the window
    if (recent.length >= C.RATE_ACTS - 1) {
      this.flushSoon(Math.max(1000, recent[0]! + C.RATE_WINDOW - t + 500));
      return;
    }
    for (const p of batch) p.sent = true;
    const cmds = batch.map((p) => p.cmd);
    const targets: string[] = [];
    for (const c of cmds) if (c.k === "help") {
      const sw = this.sim?.swarms.find((x) => x.k === c.swarm);
      if (sw) targets.push(sw.target);
    }
    this.inflight++;
    this.room
      .send(EV.act, actContent(s.n, cmds, targets))
      .then((r) => {
        for (const p of batch) p.eventId = r.event_id;
        this.actedSinceCp = true;
        // the echo may have come first
        if (r.event_id && this.acts.has(r.event_id)) this.confirm(this.parse(this.acts.get(r.event_id)!)!);
      })
      .catch(() => {
        this.pending = this.pending.filter((p) => !batch.includes(p));
        this.makeView();
        this.emit("sendFailed");
        this.emit("pending");
      })
      .finally(() => {
        this.inflight = Math.max(0, this.inflight - 1);
      });
    if (this.pending.some((p) => !p.sent)) this.flushSoon(300);
  }

  /** my act came back from the room: its commands are no longer pending */
  private confirm(a: ActEv | null) {
    if (!a) return;
    const cids = new Set(a.cmds.map((c) => c.cid));
    const before = this.pending.length;
    this.pending = this.pending.filter((p) => !cids.has(p.cid) && !(p.eventId && p.eventId === a.id));
    if (this.pending.length !== before) {
      this.actedSinceCp = true;
      if (this.loaded) this.emit("pending");
    }
  }

  private dropStalePending() {
    const t = now();
    const before = this.pending.length;
    this.pending = this.pending.filter((p) => !p.sent || t - p.at < PENDING_TIMEOUT);
    if (before !== this.pending.length) this.emit("pending");
  }

  // ------------------------------------------------------------ season

  /** the season number a "found" button would start now (null: one is running) */
  nextSeasonNumber(): number | null {
    const s = this.season;
    if (!s) return 1;
    return now() >= seasonEnd(s) ? s.n + 1 : null;
  }

  /**
   * Why "found a season" must wait (null: it may go ahead):
   *   syncing  our hello was just sent, a digest may come any moment
   *   asking   encrypted room, no season known: the others get time (and a second hello) to answer,
   *            because a newcomer or a new device there cannot read the history
   *   waiting  checkpoints or acts of a season I do not know: one is running, only a digest helps
   */
  foundBlocked(): FoundBlock | null {
    if (!this.loaded || this.nextSeasonNumber() === null) return null;
    if (this.hiddenSeason()) return "waiting";
    if (this.syncing()) return "syncing";
    if (this.encrypted && this.room.mode === "matrix" && !this.season && this.firstHelloAt && (this.helloTries < 2 || Date.now() - this.firstHelloAt < E2EE_FOUND_WAIT)) return "asking";
    return null;
  }

  /** a newer season than the one I know shows in checkpoints or acts (its founding event is missing) */
  private hiddenSeason(): boolean {
    const known = this.season?.n ?? 0;
    const t = now();
    for (const cp of Object.values(this.kiosks)) if (cp.season > known && cp.at > t - C.SEASON_MS) return true;
    for (const e of this.acts.values()) {
      const a = this.parse(e);
      if (a && a.season > known && a.ts > t - C.SEASON_MS) return true;
    }
    return false;
  }

  async foundSeason(): Promise<boolean> {
    await this.syncWait();
    const n = this.nextSeasonNumber();
    if (n === null) return false;
    const b = this.foundBlocked();
    if (b === "asking" || b === "waiting") return false;
    try {
      await this.room.send(EV.season, { v: 1, n });
      return true;
    } catch {
      return false;
    }
  }

  // ------------------------------------------------------------ checkpoints

  /** null = unknown, try state first */
  canSaveState(): boolean | null {
    return canSendState(this.power, this.me, EV.kiosk, this.creators);
  }

  private checkpointSoon(ms: number) {
    if (this.cpTimer || !this.loaded) return;
    this.cpTimer = setTimeout(() => {
      this.cpTimer = 0;
      void this.saveCheckpoint();
    }, ms);
  }

  /** a checkpoint of my kiosk at `t` (a separate fold), or at the folded time */
  checkpointAt(t: number): Checkpoint | null {
    const s = this.season;
    if (!s || !this.folder) return null;
    if (t > s.start && t < this.folder.room.t) {
      const f = new Folder(s, { checkpoints: this.startSet(s) });
      if (t >= f.room.t) {
        for (const a of this.seasonActs()) {
          if (a.ts > t) break;
          if (a.ts < f.room.t) f.early(a);
          else f.push(a);
        }
        f.runTo(t);
        const cp = f.checkpoint(this.me, Date.now());
        if (cp) return cp;
      }
    }
    // never a checkpoint later than t: it would hide acts of others that I have not seen yet
    return this.folder.room.t <= t ? this.folder.checkpoint(this.me, Date.now()) : null;
  }

  /** Write my checkpoint (state, or the timeline where state is not allowed). */
  async saveCheckpoint(force = false): Promise<boolean> {
    if (!this.sim?.players[this.me] || !this.season) return false;
    const fresh = !this.kiosks[this.me] || this.kiosks[this.me]!.season !== this.season.n;
    if (!force && !fresh && !this.actedSinceCp && Date.now() - this.lastCpAt < CHECKPOINT_EVERY * 3) return false;
    const cp = this.checkpointAt(now() - CHECKPOINT_SAFE);
    if (!cp || JSON.stringify(cp).length > 24_000) return false;
    if (cp.hash === this.lastCpHash && !force) return false;
    this.lastCpAt = Date.now();
    this.lastCpHash = cp.hash;
    // the checkpoint is valid at now - CHECKPOINT_SAFE: moves after that are not in it yet
    this.actedSinceCp = this.movesAfter(cp.at);
    this.addCheckpoint(this.me, cp, false);
    if (!this.stateBlocked && this.canSaveState() !== false) {
      try {
        await this.room.sendState(EV.kiosk, this.me, cp);
        return true;
      } catch {
        this.stateBlocked = true;
        this.emit("power");
      }
    }
    try {
      await this.room.send(EV.kiosk, cp);
      return true;
    } catch {
      return false; // offline: kept in the local cache, written again later
    }
  }

  /** do I have moves the checkpoint at `at` does not contain (later acts, or still pending)? */
  movesAfter(at: number): boolean {
    if (this.pending.length) return true;
    const n = this.season?.n;
    for (const e of this.acts.values()) {
      if (e.sender !== this.me || e.origin_server_ts <= at) continue;
      if (this.parse(e)?.season === n) return true;
    }
    return false;
  }

  /** every 10 min while playing (the app calls it from its timer) */
  maybeCheckpoint() {
    if (this.actedSinceCp && Date.now() - this.lastCpAt >= CHECKPOINT_EVERY) void this.saveCheckpoint();
  }

  /** the tab goes to the background: send what is queued, write the checkpoint, save the cache */
  leave() {
    this.flush();
    if (this.actedSinceCp || Date.now() - this.lastCpAt >= CHECKPOINT_EVERY) void this.saveCheckpoint();
    this.saveCache();
  }

  /** Can I let every member save their kiosk as room state (I may change power levels and they may not)? */
  canOpenState(): boolean {
    if (this.room.mode !== "matrix" || !this.power || !this.room.requestMore) return false;
    return canSendState(this.power, this.me, POWER, this.creators) === true && openStateFor(this.power, EV.kiosk) !== null;
  }

  /** Raise nothing, lower io.kosmo_kiosk.kiosk to level 0. Asks for the capability only now. */
  async openState(): Promise<"ok" | "denied" | "failed"> {
    const next = this.power && openStateFor(this.power, EV.kiosk);
    if (!next || !this.room.requestMore) return "failed";
    if (!this.room.has?.(POWER_SEND) && !(await this.room.requestMore([POWER_SEND]))) return "denied";
    try {
      await this.room.sendState(POWER, "", next);
      this.power = next;
      this.stateBlocked = false;
      void this.saveCheckpoint(true);
      this.emit("power");
      return "ok";
    } catch {
      return "failed";
    }
  }

  // ------------------------------------------------------------ hello + digest

  /** the gap before the next hello: HELLO_EVERY, doubling with every unanswered one, at most HELLO_MAX */
  private helloGap() {
    return Math.min(HELLO_EVERY * 2 ** Math.max(0, this.helloTries - 1), HELLO_MAX);
  }

  /**
   * Ask the room for a digest (rate limited: HELLO_EVERY, backing off while nothing helps; `urgent`
   * only waits HELLO_EVERY). While something is still missing it is sent again on a backoff timer,
   * because nobody may have had the game open when the first one went out. Returns whether it went.
   */
  hello(urgent = false): boolean {
    if (this.room.mode !== "matrix") return false;
    const gap = urgent ? HELLO_EVERY : Math.max(HELLO_EVERY, this.helloGap());
    if (this.lastHelloAt && Date.now() - this.lastHelloAt < gap) return false;
    this.lastHelloAt = Date.now();
    if (!this.firstHelloAt) this.firstHelloAt = this.lastHelloAt;
    this.helloTries++;
    this.gotDigestSinceHello = false;
    void this.room.send(EV.hello, { v: 1 }).catch(() => undefined);
    this.scheduleHelloRetry();
    return true;
  }

  private scheduleHelloRetry() {
    if (this.helloTimer) clearTimeout(this.helloTimer);
    this.helloTimer = 0;
    if (this.helloTries > HELLO_RETRIES) return;
    this.helloTimer = setTimeout(() => {
      this.helloTimer = 0;
      this.helloAgain();
    }, this.helloGap());
  }

  /** send another hello if something is still missing; forget the backoff once nothing is */
  private helloAgain() {
    if (!this.loaded || this.room.mode !== "matrix") return;
    if (this.needsSync()) this.hello();
    else this.helloTries = 0;
  }

  private peerSoon() {
    if (this.peerTimer || !this.loaded || this.room.mode !== "matrix" || !this.lastHelloAt) return;
    // after the refold (60 ms), so needsSync() sees what this event brought
    this.peerTimer = setTimeout(() => {
      this.peerTimer = 0;
      this.helloAgain();
    }, 200);
  }

  /** A hello of ours is waiting for its first digest. */
  syncing(ms = 4000) {
    return !!this.lastHelloAt && Date.now() - this.lastHelloAt < ms && !this.gotDigestSinceHello;
  }

  /** Right after our hello: wait (at most `ms`) for the first digest, so we do not found a second season. */
  syncWait(ms = 4000): Promise<void> {
    if (!this.syncing(ms)) return Promise.resolve();
    return new Promise((resolve) => {
      const t = setTimeout(resolve, Math.max(0, ms - (Date.now() - this.lastHelloAt)));
      this.syncWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
    });
  }

  /** peers for the election: players seen acting in the last days */
  private peers(): string[] {
    const t = now();
    const out = new Set<string>();
    for (const [m, ts] of Object.entries(this.sim?.lastAct ?? {})) if (t - ts < PEER_WINDOW) out.add(m);
    for (const [m, cp] of Object.entries(this.kiosks)) if (t - cp.player.lastAct < PEER_WINDOW) out.add(m);
    return [...out];
  }

  /** Answer a hello / a new member with a digest, unless a better placed peer does it first. */
  private scheduleDigest(re: string) {
    if (this.room.mode !== "matrix" || this.digestTimer) return;
    if (Date.now() - this.lastDigestAt < DIGEST_EVERY) return;
    if (!this.season && !this.seasonEvs.size) return; // nothing to tell
    const delay = answerDelay(re, this.me, this.peers(), this.random() * 700);
    if (delay === null) return;
    this.digestTimer = setTimeout(() => {
      this.digestTimer = 0;
      this.lastDigestAt = Date.now();
      void this.room.send(EV.digest, this.digest(re)).catch(() => undefined);
    }, delay);
  }

  /** what we know, under the size limits (GAME.md §6.1) */
  digest(re?: string): Digest {
    const s = this.season;
    const kiosks: Record<string, Checkpoint> = {};
    for (const [m, cp] of Object.entries(this.kiosks)) if (!s || cp.season === s.n) kiosks[m] = cp;
    const mine = this.sim?.players[this.me] ? this.checkpointAt(now() - CHECKPOINT_SAFE) : null;
    if (mine) kiosks[this.me] = newerCheckpoint(kiosks[this.me], mine)!;
    const seasonEv = s ? (this.seasonEvs.get(s.id) ?? null) : null;
    const t = now();
    const prefer = (e: RawEv) => {
      if (e.origin_server_ts < t - 12 * C.HOUR) return false;
      const cmds = (e.content as { cmds?: { k?: string }[] }).cmds ?? [];
      return cmds.some((c) => c.k === "order.open" || c.k === "order.join" || c.k === "claim" || c.k === "help");
    };
    return buildDigest(s?.n ?? 1, seasonEv, kiosks, [...this.acts.values()], re, prefer);
  }

  // ------------------------------------------------------------ news

  /** last time I posted news here (local) */
  newsBlockedFor(): number {
    const t = now();
    let last = this.read<number>(this.newsKey, 0);
    for (const n of this.news) if (n.sender === this.me && n.ts > last) last = n.ts;
    return Math.max(0, last + NEWS_EVERY - t);
  }

  async postNews(k: NewsKind, ref: string | number): Promise<boolean> {
    if (!this.season || this.newsBlockedFor() > 0) return false;
    this.save(this.newsKey, now());
    try {
      await this.room.send(EV.news, { v: 1, season: this.season.n, k, ref: typeof ref === "string" ? ref.slice(0, 300) : ref });
      return true;
    } catch {
      return false;
    }
  }
}

export const medalIcon = (id: string) => MEDALS.find((m) => m.id === id)?.icon ?? "🏅";
