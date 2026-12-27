/**
 * The deterministic fold (GAME.md §6). Every client folds the same `act` events into the same room
 * state. All events are sorted by (effective ts, event id); between them, happenings that follow
 * from earlier commands (builds done, trips landing, swarms, order departures) are computed in closed
 * form and run in a fixed order: (time, rank, id). Nothing ticks, `Date.now()` only picks the time to
 * fold up to.
 *
 * Partial history: a player with a checkpoint is "frozen" until its `at`; then the checkpoint
 * becomes its state. Before that, its acts only count for their effects on others, and only the
 * commands its own fold applied (their cid is in the checkpoint's ring). Effects aimed at a frozen
 * player are kept and applied at activation unless its `credited` ring already has them.
 */
import { applyCmd, type Ctx } from "./apply";
import { CHECKPOINT_SWARMS } from "./checkpoint";
import { C, SHIFT_JAM } from "./content";
import { advance, caps, home, kioskLevel, pay, speedPct, store } from "./economy";
import { hashOf } from "./hash";
import { STAGES, contribPoints, stageCost } from "./machine";
import { idiv, pct, splitLargestRemainder } from "./math";
import { rngAt } from "./rng";
import { homePos, moons, seasonEnd, travelMs, utcDay } from "./season";
import { shiftTasks } from "./shift";
import { botZips, candidates, decideTime, pickTarget, resolve, swarmSize, swarmTimes } from "./swarm";
import {
  BUILDINGS, RECIPES, type ActEv, type BuildingId, type Checkpoint, type Cmd, type Job, type Machine, type Order, type Player,
  type RecipeId, type Res, type Room, type SeasonInfo, type Swarm, type SwarmLog, type Trip,
} from "./types";

export const ZERO: Res = { fizz: 0, crumbs: 0, jam: 0 };
const BOT = "~bot";

export function newPlayer(season: SeasonInfo, id: string, t: number): Player {
  const bld = { well: 0, quarry: 0, press: 0, wheel: 0, shelves: 1, garage: 1, kitchen: 0 } as Record<BuildingId, number>;
  const rcp = { fizzier: 0, shelves: 0, warp: 0, jingle: 0, loyalty: 0 } as Record<RecipeId, number>;
  return {
    id,
    joined: t,
    t,
    name: "",
    look: { sign: 0, awning: 0 },
    res: { ...C.START_RES },
    frac: { ...ZERO },
    bld,
    rcp,
    veh: { ...C.START_FLEET },
    builds: [],
    research: null,
    make: null,
    trips: [],
    regulars: 0,
    moons: [],
    contrib: 0,
    stats: {
      served: 0, swarmsHit: 0, fullServes: 0, helpsAtOthers: 0, justInTime: 0, giftsSent: 0, giftsLanded: 0, giftsReceived: 0,
      ordersBig: 0, ordersDone: 0, recipeLevels: 0, regularsTotal: 0, jingleCalm: 0, stickers: 0, nibbled: 0, lastStage: 0, giftTimes: [],
    },
    shift: { day: utcDay(t), tasks: shiftTasks(season.seed, id, utcDay(t), 1, false), done: 0 },
    practiceAt: 0,
    practiceDone: false,
    lastAct: 0,
    lastId: "",
    warpAt: [],
    swLog: [],
  };
}

export function emptyRoom(season: SeasonInfo): Room {
  return {
    season,
    t: season.start,
    players: {},
    orders: {},
    moonOwner: Array.from({ length: C.MOONS }, () => null),
    machine: { stage: 0, progress: 0, stageAt: [] },
    swarms: [],
    lastAct: {},
    rejected: [],
    ended: false,
  };
}

interface Ghost extends Trip {
  owner: string;
}

interface Happening {
  t: number;
  rank: number;
  id: string;
  run: () => void;
}

const R_ACTIVATE = -1;
const R_JOB = 0;
const R_ARRIVE = 1;
const R_DEPART = 2;
const R_DECIDE = 3;
const R_RESOLVE = 4;
const R_BACK = 5;
const R_END = 9;

const earlier = (a: Happening, b: Happening) =>
  a.t !== b.t ? a.t < b.t : a.rank !== b.rank ? a.rank < b.rank : a.id < b.id;

const actBefore = (a: ActEv, b: ActEv) => a.ts < b.ts || (a.ts === b.ts && a.id < b.id);
export const sortActs = (acts: ActEv[]) => acts.slice().sort((a, b) => (actBefore(a, b) ? -1 : actBefore(b, a) ? 1 : 0));

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export interface FoldOptions {
  checkpoints?: Record<string, Checkpoint>;
}

/**
 * Incremental folder. Feed acts in (ts, id) order with `push`, move time with `runTo`. A late act
 * (ts before the folded time) cannot be applied incrementally: `push` returns false and the caller
 * folds again from scratch (`fold()` does that by sorting first).
 */
export class Folder implements Ctx {
  room: Room;
  readonly seed: number;
  readonly end: number;
  private times: number[];
  /** next swarm index to decide */
  private nextK = 1;
  /** restart base time (season start without checkpoints) */
  base: number;
  private pending: ActEv[] = [];
  private cps = new Map<string, Checkpoint>();
  /** frozen players (checkpoint not yet active) */
  private frozen = new Map<string, Checkpoint>();
  private trusted = new Map<string, Set<string>>();
  private ghosts: Ghost[] = [];
  private late = new Map<string, { id: string; run: (p: Player) => void }[]>();
  private recorded = new Map<number, Swarm>();
  private cpMoons = new Map<number, { who: string; t: number }>();
  /** applied cids per sender (all of the season) and the ordered ring for checkpoints */
  cids = new Map<string, Set<string>>();
  cidRing = new Map<string, string[]>();
  credited = new Map<string, string[]>();
  private actTimes = new Map<string, number[]>();
  readonly moonList;

  constructor(readonly season: SeasonInfo, opts: FoldOptions = {}) {
    this.room = emptyRoom(season);
    this.seed = season.seed;
    this.end = seasonEnd(season);
    this.times = swarmTimes(season);
    this.moonList = moons(season.seed);
    this.base = season.start;
    const cps = Object.entries(opts.checkpoints ?? {})
      .filter(([, cp]) => cp.season === season.n && cp.at >= season.start)
      .sort((a, b) => (a[0] < b[0] ? -1 : 1));
    if (cps.length) this.restore(cps);
  }

  // ---------------------------------------------------------------- restart from checkpoints

  private restore(cps: [string, Checkpoint][]) {
    let base = cps[0]!;
    for (const e of cps) if (e[1].at < base[1].at) base = e;
    const sh = clone(base[1].shared);
    const r = this.room;
    r.t = base[1].at;
    this.base = r.t;
    r.machine = sh.machine;
    r.swarms = sh.swarms;
    for (const o of sh.orders) r.orders[o.id] = o;
    r.lastAct = { ...sh.lastAct };
    for (const [m, cp] of cps) {
      this.cps.set(m, cp);
      this.frozen.set(m, cp);
      this.trusted.set(m, new Set(cp.cids));
      for (const s of cp.shared.swarms) {
        const have = this.recorded.get(s.k);
        if (!have || (!have.result && s.result)) this.recorded.set(s.k, clone(s));
      }
      for (const mm of cp.player.moons) {
        const have = this.cpMoons.get(mm.m);
        if (!have || mm.t < have.t || (mm.t === have.t && m < have.who)) this.cpMoons.set(mm.m, { who: m, t: mm.t });
      }
    }
    for (const [m, c] of this.cpMoons) if (c.t <= r.t) r.moonOwner[m] = c.who;
    // swarms already decided at the base time
    let k = 1;
    while (k < this.times.length && decideTime(this.times[k]!) <= r.t) k++;
    this.nextK = k;
  }

  private activate(m: string) {
    const cp = this.frozen.get(m)!;
    this.frozen.delete(m);
    const p: Player = { ...clone(cp.player), id: m };
    p.t = cp.at;
    this.room.players[m] = p;
    const la = this.room.lastAct[m] ?? 0;
    if (cp.player.lastAct > la) this.room.lastAct[m] = cp.player.lastAct;
    this.cids.set(m, new Set(cp.cids));
    this.cidRing.set(m, cp.cids.slice());
    this.credited.set(m, cp.credited.slice());
    this.ghosts = this.ghosts.filter((g) => g.owner !== m);
    for (const mm of p.moons) if (this.room.moonOwner[mm.m] === null) this.room.moonOwner[mm.m] = m;
    const got = new Set(cp.credited);
    for (const e of this.late.get(m) ?? []) {
      if (got.has(e.id)) continue;
      e.run(p);
      this.credit(m, e.id);
    }
    this.late.delete(m);
    for (const id of Object.keys(this.room.orders)) this.sweepOrder(id);
  }

  // ---------------------------------------------------------------- Ctx for apply.ts

  stage() {
    return this.room.machine.stage;
  }
  player(m: string): Player | undefined {
    return this.room.players[m];
  }
  isPlayer(m: string): boolean {
    return !!this.room.players[m] || this.frozen.has(m);
  }
  posOf(m: string) {
    return homePos(this.seed, m);
  }
  speedOf(m: string): number {
    const p = this.room.players[m];
    if (p) return speedPct(p, this.room.machine.stage);
    const cp = this.frozen.get(m);
    if (!cp) return 100;
    // the frozen player's Warp level at the current time, from its checkpoint's history
    const t = this.room.t;
    const warp = cp.player.warpAt.filter((x) => x <= t).length;
    return speedPct({ ...(cp.player as Player), rcp: { ...cp.player.rcp, warp } }, this.room.machine.stage);
  }
  addTrip(owner: string, tr: Trip) {
    const p = this.room.players[owner];
    if (p) p.trips.push(tr);
    else this.ghosts.push({ ...tr, owner });
  }
  swarm(k: number): Swarm | undefined {
    return this.room.swarms.find((s) => s.k === k);
  }
  moonOwner(m: number): string | null {
    return this.room.moonOwner[m] ?? null;
  }

  /** a trip of a frozen owner: take the times from its checkpoint when it is still listed there */
  ghostTimes(owner: string, id: string): Trip | undefined {
    return this.frozen.get(owner)?.player.trips.find((t) => t.id === id);
  }

  // ---------------------------------------------------------------- feeding

  /** an act from before the restart base: only its trusted effects of frozen senders matter */
  early(ev: ActEv) {
    if (ev.season !== this.season.n || !this.frozen.has(ev.sender)) return;
    const ok = this.trusted.get(ev.sender)!;
    ev.cmds.slice(0, C.MAX_CMDS).forEach((cmd, i) => {
      // orders open at the base are in the checkpoint's shared part; finished ones must not come back
      if (cmd.k === "order.open" || cmd.k === "order.join") return;
      if (ok.has(cmd.cid)) applyCmd(this, null, ev.sender, cmd, ev.ts, ev.id + "#" + i);
    });
  }

  /** queue an act; false = it is earlier than the folded time (fold again from scratch) */
  push(ev: ActEv): boolean {
    if (ev.season !== this.season.n) return true;
    if (ev.ts < this.room.t) return false;
    const last = this.pending[this.pending.length - 1];
    if (!last || !actBefore(ev, last)) this.pending.push(ev);
    else {
      this.pending.push(ev);
      this.pending = sortActs(this.pending);
    }
    return true;
  }

  /** Fold everything up to t (inclusive). */
  runTo(t: number): Room {
    const until = t < this.end ? t : this.end;
    for (;;) {
      const h = this.nextHappening(until);
      const a = this.pending[0];
      if (a && a.ts <= until && (!h || a.ts < h.t || (a.ts === h.t && h.rank > R_BACK))) {
        this.pending.shift();
        this.applyAct(a);
        continue;
      }
      if (!h) break;
      if (h.t > this.room.t) this.room.t = h.t;
      h.run();
    }
    if (until > this.room.t) this.room.t = until;
    for (const m of Object.keys(this.room.players)) this.adv(this.room.players[m]!, this.room.t);
    if (t >= this.end && !this.room.ended) this.room.ended = true;
    return this.room;
  }

  // ---------------------------------------------------------------- happenings

  private adv(p: Player, t: number) {
    advance(p, t, this.seed, this.room.machine.stage);
  }
  private advAll(t: number) {
    for (const m of Object.keys(this.room.players)) this.adv(this.room.players[m]!, t);
  }

  private nextHappening(until: number): Happening | null {
    let best: Happening | null = null;
    const consider = (h: Happening) => {
      if (h.t > until) return;
      if (!best || earlier(h, best)) best = h;
    };
    const r = this.room;
    for (const [m, cp] of this.frozen) consider({ t: cp.at, rank: R_ACTIVATE, id: m, run: () => this.activate(m) });
    for (const m of Object.keys(r.players)) {
      const p = r.players[m]!;
      for (const j of p.builds) consider({ t: j.end, rank: R_JOB, id: m + "|b|" + j.id + "|" + String(j.L).padStart(2, "0"), run: () => this.buildDone(p, j) });
      if (p.research) {
        const j = p.research;
        consider({ t: j.end, rank: R_JOB, id: m + "|r|" + j.id, run: () => this.researchDone(p) });
      }
      if (p.make) {
        const mk = p.make;
        consider({ t: mk.start + (mk.done + 1) * mk.each, rank: R_JOB, id: m + "|m", run: () => this.vehicleDone(p) });
      }
      for (const tr of p.trips) this.tripHappenings(tr, m, consider);
      if (p.practiceAt && !p.practiceDone) consider({ t: p.practiceAt, rank: R_RESOLVE, id: "p|" + m, run: () => this.practice(p) });
    }
    for (const g of this.ghosts) this.tripHappenings(g, g.owner, consider);
    for (const id of Object.keys(r.orders)) {
      const o = r.orders[id]!;
      if (!o.shares) consider({ t: o.depart, rank: R_DEPART, id, run: () => this.depart(o) });
    }
    if (this.nextK < this.times.length) {
      const k = this.nextK;
      consider({ t: decideTime(this.times[k]!), rank: R_DECIDE, id: String(k).padStart(4, "0"), run: () => this.decide(k) });
    }
    for (const s of r.swarms)
      if (!s.result) consider({ t: s.at, rank: R_RESOLVE, id: "s|" + String(s.k).padStart(4, "0"), run: () => this.resolveSwarm(s) });
    return best;
  }

  private tripHappenings(tr: Trip, owner: string, consider: (h: Happening) => void) {
    if (!tr.landed) consider({ t: tr.arrive, rank: R_ARRIVE, id: tr.id, run: () => this.arrive(tr, owner) });
    else consider({ t: tr.back, rank: R_BACK, id: tr.id, run: () => this.back(tr, owner) });
  }

  private buildDone(p: Player, j: Job) {
    this.adv(p, this.room.t);
    p.builds = p.builds.filter((x) => x !== j);
    const b = j.id as BuildingId;
    if (j.L > p.bld[b]) p.bld[b] = j.L;
  }
  private researchDone(p: Player) {
    this.adv(p, this.room.t);
    const id = p.research!.id as RecipeId;
    p.research = null;
    p.rcp[id] += 1;
    p.stats.recipeLevels += 1;
    if (id === "warp") p.warpAt.push(this.room.t);
  }
  private vehicleDone(p: Player) {
    const mk = p.make!;
    p.veh[mk.veh] += 1;
    mk.done += 1;
    if (mk.done >= mk.n) p.make = null;
  }

  /** credit an incoming effect to a live player once, or keep it for a frozen one */
  private incoming(m: string, id: string, run: (p: Player) => void) {
    const p = this.room.players[m];
    if (p) {
      if ((this.credited.get(m) ?? []).includes(id)) return;
      this.adv(p, this.room.t);
      run(p);
      this.credit(m, id);
      return;
    }
    if (this.frozen.has(m)) {
      const l = this.late.get(m) ?? [];
      l.push({ id, run });
      this.late.set(m, l);
    }
  }
  private credit(m: string, id: string) {
    const ring = this.credited.get(m) ?? [];
    ring.push(id);
    if (ring.length > C.CREDITED_RING) ring.splice(0, ring.length - C.CREDITED_RING);
    this.credited.set(m, ring);
  }

  private arrive(tr: Trip, owner: string) {
    tr.landed = true;
    const t = this.room.t;
    const own = this.room.players[owner];
    if (tr.kind === "gift" && tr.to && tr.cargo && (own || tr.arrive > this.base)) {
      const cargo = tr.cargo;
      if (own) own.stats.giftsLanded += 1;
      this.incoming(tr.to, tr.id, (p) => {
        store(p, cargo, this.room.machine.stage);
        p.stats.giftsReceived += 1;
      });
    } else if (tr.kind === "help") {
      const s = tr.swarm !== undefined ? this.swarm(tr.swarm) : undefined;
      if (own && s && s.at - tr.arrive < 10 * C.MIN) own.stats.justInTime += 1;
    } else if (tr.kind === "claim" && tr.moon !== undefined) {
      const m = tr.moon;
      if (tr.arrive <= this.base) return;
      const cpWin = this.cpMoons.get(m);
      let win: boolean;
      if (cpWin && cpWin.t <= t) win = cpWin.who === owner && cpWin.t === t;
      else {
        const owned = this.room.moonOwner.filter((o) => o === owner).length;
        win = this.room.moonOwner[m] === null && owned < C.MAX_MOONS;
      }
      if (win) {
        this.room.moonOwner[m] = owner;
        if (own) {
          this.adv(own, t);
          own.moons.push({ m, t });
          tr.refund = undefined;
        }
      }
    } else if (tr.kind === "contrib" && tr.cargo && tr.arrive > this.base) {
      const pts = contribPoints(tr.cargo);
      if (own) {
        own.contrib += pts;
        const st = this.room.machine.stage + 1;
        if (st <= STAGES && st > own.stats.lastStage) own.stats.lastStage = st;
      }
      this.addPoints(pts);
    }
  }

  private back(tr: Trip, owner: string) {
    const own = this.room.players[owner];
    if (!own) {
      this.ghosts = this.ghosts.filter((g) => g !== tr);
    } else {
      this.adv(own, this.room.t);
      own.trips = own.trips.filter((x) => x.id !== tr.id);
      if (tr.kind === "claim" && tr.refund) store(own, tr.refund, this.room.machine.stage);
      if (tr.kind === "order" && tr.order) {
        const o = this.room.orders[tr.order];
        const share = o?.shares?.[owner] ?? 0;
        if (share > 0) store(own, { fizz: 0, crumbs: 0, jam: share }, this.room.machine.stage);
        own.stats.ordersDone += 1;
        if (o && Object.keys(o.joins).length >= 2) own.stats.ordersBig += 1;
        if (o?.sticker) own.stats.stickers += 1;
      }
    }
    if (tr.kind === "order" && tr.order) this.sweepOrder(tr.order);
  }

  /** a departed order disappears once every vehicle of it is home */
  private sweepOrder(id: string) {
    const o = this.room.orders[id];
    if (!o || !o.shares) return;
    const t = this.room.t;
    const busy = Object.keys(o.joins).some((m) => {
      const p = this.room.players[m];
      if (p) return p.trips.some((x) => x.order === id);
      if (this.ghosts.some((g) => g.owner === m && g.order === id)) return true;
      return !!this.frozen.get(m)?.player.trips.some((x) => x.order === id && x.back > t);
    });
    if (!busy) delete this.room.orders[id];
  }

  private depart(o: Order) {
    let units = 0;
    const w: Record<string, number> = {};
    for (const m of Object.keys(o.joins).sort()) {
      const j = o.joins[m]!;
      const u = j.barges * 3 + j.zips;
      w[m] = u;
      units += u;
    }
    const players = Object.keys(o.joins).length;
    const per = C.ORDER_JAM_BASE + (rngAt(this.seed, o.id, "order") % C.ORDER_JAM_SPREAD);
    const bonus = 100 + C.ORDER_JOIN_BONUS * (players - 1);
    const total = idiv(units * per * (bonus > 200 ? 200 : bonus), 100);
    o.shares = splitLargestRemainder(total, w);
    o.sticker = rngAt(this.seed, o.id, "sticker") % 10 === 0;
  }

  private addPoints(pts: number) {
    const mc: Machine = this.room.machine;
    if (mc.stage >= STAGES) return;
    mc.progress += pts;
    const t = this.room.t;
    for (;;) {
      if (mc.stage >= STAGES) {
        mc.progress = 0;
        break;
      }
      const cost = stageCost(mc.stage, this.room.lastAct, t);
      if (mc.progress < cost) break;
      this.advAll(t);
      mc.progress -= cost;
      mc.stage += 1;
      mc.stageAt.push(t);
    }
  }

  private decide(k: number) {
    this.nextK = k + 1;
    const T = this.times[k]!;
    const at = decideTime(T);
    const rec = this.recorded.get(k);
    const cands = candidates(this.room.lastAct, at);
    let s: Swarm | null = null;
    if (rec) s = { k, at: rec.at, target: rec.target, n: rec.n, active: rec.active };
    else {
      const prevSw = this.room.swarms.filter((x) => x.k < k).pop();
      const prev = prevSw && prevSw.k === k - 1 ? prevSw.target : null;
      const target = pickTarget(this.seed, k, cands, prev);
      if (target) {
        const tp = this.room.players[target] ?? (this.frozen.get(target)?.player as Player | undefined);
        const lvl = tp ? kioskLevel(tp) : 1;
        s = { k, at: T, target, n: swarmSize(this.season, T, cands.length, lvl), active: cands.length };
      }
    }
    if (!s) return;
    this.room.swarms.push(s);
  }

  private resolveSwarm(s: Swarm) {
    const t = this.room.t;
    const target = this.room.players[s.target];
    const helpers: Record<string, number> = {};
    let helperZips = 0;
    const count = (owner: string, tr: Trip) => {
      if (tr.kind !== "help" || tr.swarm !== s.k || !tr.landed) return;
      const z = tr.veh.zip ?? 0;
      helpers[owner] = (helpers[owner] ?? 0) + z;
      helperZips += z;
    };
    for (const m of Object.keys(this.room.players).sort()) for (const tr of this.room.players[m]!.trips) count(m, tr);
    for (const g of this.ghosts) count(g.owner, g);
    const bz = botZips(this.seed, s.k, s.active);
    if (bz) {
      helpers[BOT] = bz;
      helperZips += bz;
    }

    let log: SwarmLog | undefined;
    if (target) {
      this.adv(target, t);
      const r = resolve(s.n, target.veh.drone, target.rcp.jingle, home(target, "zip") + helperZips, target.res.fizz, target.res.crumbs, true);
      // the target's own zips serve first; helpers count only for the part the target could not serve
      pay(target, { fizz: r.useFizz + r.nibbleFizz, crumbs: r.useCrumbs + r.nibbleCrumbs, jam: 0 });
      log = { k: s.k, n: s.n, calmed: r.calmed, served: r.served, unserved: r.unserved, helpers };
      target.stats.swarmsHit += 1;
      target.stats.served += r.served;
      target.stats.nibbled += idiv(r.nibbleFizz + r.nibbleCrumbs, C.UNIT);
      if (r.unserved === 0 && s.n > 0) target.stats.fullServes += 1;
      if (r.calmed === s.n && s.n > 0) target.stats.jingleCalm += 1;
      const newRegs = idiv(r.served * target.rcp.loyalty * 5, 100);
      target.regulars += newRegs;
      target.stats.regularsTotal += newRegs;
      target.swLog.push(log);
      if (target.swLog.length > 8) target.swLog.shift();
    } else {
      // frozen target: its checkpoint knows the outcome
      const cp = this.frozen.get(s.target);
      log = cp?.player.swLog.find((l) => l.k === s.k) ?? this.recorded.get(s.k)?.result;
    }
    if (!log) {
      s.result = { k: s.k, n: s.n, calmed: 0, served: 0, unserved: s.n, helpers: {} };
      this.pruneSwarms();
      return;
    }
    s.result = log;
    const total = log.served * C.SERVE_JAM;
    const helperSum = Object.values(log.helpers).reduce((a, b) => a + b, 0);
    const tJam = helperSum > 0 ? pct(total, C.TARGET_SHARE_PCT) : total;
    const tPts = helperSum > 0 ? pct(log.served, C.TARGET_SHARE_PCT) : log.served;
    if (target) {
      store(target, { fizz: 0, crumbs: 0, jam: tJam }, this.room.machine.stage);
      target.contrib += tPts;
    }
    if (helperSum > 0) {
      const jam = splitLargestRemainder(total - tJam, log.helpers);
      const pts = splitLargestRemainder(log.served - tPts, log.helpers);
      for (const h of Object.keys(log.helpers).sort()) {
        if (h === BOT) continue;
        const j = jam[h] ?? 0;
        const pp = pts[h] ?? 0;
        this.incoming(h, "sw:" + s.k, (p) => {
          store(p, { fizz: 0, crumbs: 0, jam: j }, this.room.machine.stage);
          p.contrib += pp;
          p.stats.helpsAtOthers += 1;
        });
      }
    }
    this.addPoints(log.served);
    this.pruneSwarms();
  }

  private pruneSwarms() {
    const sw = this.room.swarms;
    if (sw.length > CHECKPOINT_SWARMS) {
      const keep = sw.filter((s, i) => !s.result || i >= sw.length - CHECKPOINT_SWARMS);
      this.room.swarms = keep;
    }
  }

  private practice(p: Player) {
    this.adv(p, this.room.t);
    p.practiceDone = true;
    const r = resolve(C.PRACTICE_N, p.veh.drone, p.rcp.jingle, home(p, "zip"), p.res.fizz, p.res.crumbs, false);
    pay(p, { fizz: r.useFizz, crumbs: r.useCrumbs, jam: 0 });
    store(p, { fizz: 0, crumbs: 0, jam: r.served * C.SERVE_JAM }, this.room.machine.stage);
    p.practice = { k: 0, n: C.PRACTICE_N, calmed: r.calmed, served: r.served, unserved: r.unserved, helpers: {} };
    p.stats.served += r.served;
    if (r.unserved === 0) p.stats.fullServes += 1;
  }

  // ---------------------------------------------------------------- acts

  private reject(cmd: Cmd, sender: string, reason: string) {
    const r = this.room.rejected;
    r.push({ cid: cmd.cid, sender, reason, at: this.room.t });
    if (r.length > C.REJECT_RING) r.splice(0, r.length - C.REJECT_RING);
  }

  private applyAct(ev: ActEv) {
    const t = ev.ts;
    if (t > this.room.t) this.room.t = t;
    if (t >= this.end) return;
    const m = ev.sender;
    const cmds = ev.cmds.slice(0, C.MAX_CMDS);

    if (this.frozen.has(m)) {
      // acts before the sender's checkpoint: only their effects on others, only trusted commands
      const ok = this.trusted.get(m)!;
      let any = false;
      cmds.forEach((cmd, i) => {
        if (!ok.has(cmd.cid)) return;
        any = true;
        applyCmd(this, null, m, cmd, t, ev.id + "#" + i);
      });
      if (any && (this.room.lastAct[m] ?? 0) < t) this.room.lastAct[m] = t;
      return;
    }

    // rate cap: 12 acts per sender per 10 min
    const times = (this.actTimes.get(m) ?? []).filter((x) => x > t - C.RATE_WINDOW);
    if (times.length >= C.RATE_ACTS) {
      for (const c of cmds) this.reject(c, m, "too fast");
      this.actTimes.set(m, times);
      return;
    }
    times.push(t);
    this.actTimes.set(m, times);

    let p = this.room.players[m];
    if (!p) {
      p = newPlayer(this.season, m, t);
      this.room.players[m] = p;
    }
    this.adv(p, t);
    this.rollShift(p, t);
    const seen = this.cids.get(m) ?? new Set<string>();
    this.cids.set(m, seen);
    let any = false;
    cmds.forEach((cmd, i) => {
      if (seen.has(cmd.cid)) return; // exactly once
      const why = applyCmd(this, p!, m, cmd, t, ev.id + "#" + i);
      if (why) {
        this.reject(cmd, m, why);
        return;
      }
      any = true;
      seen.add(cmd.cid);
      const ring = this.cidRing.get(m) ?? [];
      ring.push(cmd.cid);
      if (ring.length > C.CID_RING) ring.splice(0, ring.length - C.CID_RING);
      this.cidRing.set(m, ring);
      this.markShift(p!, cmd);
    });
    p.lastId = ev.id;
    if (any) {
      p.lastAct = t;
      this.room.lastAct[m] = t;
      if (!p.practiceAt && !p.practiceDone) p.practiceAt = t + C.PRACTICE_DELAY;
    }
  }

  private rollShift(p: Player, t: number) {
    const d = utcDay(t);
    if (p.shift.day === d) return;
    const others = Object.keys(this.room.players).length + this.frozen.size > 1;
    p.shift = { day: d, tasks: shiftTasks(this.seed, p.id, d, kioskLevel(p), others), done: 0 };
  }

  private markShift(p: Player, cmd: Cmd) {
    const k = cmd.k === "order.join" ? "order.open" : cmd.k === "cancel" || cmd.k === "look" ? null : cmd.k;
    if (!k) return;
    p.shift.tasks.forEach((task, i) => {
      if (task !== k || p.shift.done & (1 << i)) return;
      p.shift.done |= 1 << i;
      store(p, { fizz: 0, crumbs: 0, jam: SHIFT_JAM }, this.room.machine.stage);
    });
  }

  // ---------------------------------------------------------------- checkpoints

  /** Checkpoint of one player at the folded time (call after runTo). */
  checkpoint(m: string, ts: number): Checkpoint | null {
    const p = this.room.players[m];
    if (!p) return null;
    const { id: _id, ...player } = clone(p);
    const shared = {
      machine: clone(this.room.machine),
      swarms: clone(this.room.swarms),
      orders: clone(Object.values(this.room.orders)),
      lastAct: { ...this.room.lastAct },
    };
    const cp: Checkpoint = {
      v: 1,
      season: this.season.n,
      at: this.room.t,
      lastId: p.lastId,
      player,
      shared,
      credited: (this.credited.get(m) ?? []).slice(),
      cids: (this.cidRing.get(m) ?? []).slice(),
      hash: 0,
      ts,
    };
    cp.hash = checkpointHash(cp);
    return cp;
  }
}

export function checkpointHash(cp: Checkpoint): number {
  const { hash: _h, ts: _t, ...rest } = cp;
  return hashOf(rest);
}

/** hash of everything that every client must agree on (the rejection list is UI only) */
export function stateHash(room: Room): number {
  const { rejected: _r, ...rest } = room;
  return hashOf(rest);
}

/** Fold a season: acts in any order, optional checkpoints, up to `now`. */
export function fold(season: SeasonInfo, acts: ActEv[], now: number, opts: FoldOptions = {}): Room {
  const f = new Folder(season, opts);
  for (const a of sortActs(acts)) {
    if (a.ts > now + C.HOLD_FUTURE) break; // held until the local clock passes them
    if (a.ts < f.room.t) {
      // acts before the restart base matter only for the effects of frozen players (ghosts)
      f.early(a);
      continue;
    }
    f.push(a);
  }
  let last = now;
  for (const a of acts) if (a.ts > last && a.ts <= now + C.HOLD_FUTURE) last = a.ts;
  return f.runTo(last);
}

export { caps, travelMs, BUILDINGS, RECIPES };
