/**
 * Commands: validation against the sender's state at the act's effective time, then the change.
 * A command that is not affordable or not allowed returns a reason (English, mapped to i18n keys in
 * the widget) and changes nothing. With `p = null` the sender is frozen behind a checkpoint whose own
 * fold already applied the command: only its effects on others are recreated (GAME.md §6).
 */
import { C, CLAIM_LEVEL, JINGLE_LEVEL, ORDER_LEVEL, UNLOCK, VEH_COST, VEH_TIME, VEH_UNLOCK, buildTime, claimCost, researchCost, researchTime } from "./content";
import { buildCostFor, buildTimeFor, buildSlots, canPay, queueMax, fleetMax, half, home, kioskLevel, pay, scale, store } from "./economy";
import { idiv } from "./math";
import { DEPOT, travelMs, type Moon, type Pos } from "./season";
import type { Cmd, Order, Player, Res, Room, Swarm, Trip } from "./types";

export interface Ctx {
  room: Room;
  readonly seed: number;
  readonly moonList: Moon[];
  stage(): number;
  isPlayer(m: string): boolean;
  posOf(m: string): Pos;
  speedOf(m: string): number;
  addTrip(owner: string, tr: Trip): void;
  swarm(k: number): Swarm | undefined;
  ghostTimes(owner: string, id: string): Trip | undefined;
}

const units = (r: Res) => r.fizz + r.crumbs + r.jam;
const milli = (fizz: number, crumbs: number, jam: number): Res => ({ fizz: fizz * C.UNIT, crumbs: crumbs * C.UNIT, jam: jam * C.UNIT });

function trip(ctx: Ctx, m: string, id: string, base: Omit<Trip, "id" | "landed">, ghost: boolean): Trip {
  const known = ghost ? ctx.ghostTimes(m, id) : undefined;
  // replayed from its launch: only the times come from the checkpoint (they used the speed of then)
  if (known) return { id, ...base, landed: false, launch: known.launch, arrive: known.arrive, back: known.back };
  return { id, landed: false, ...base };
}

export function applyCmd(ctx: Ctx, p: Player | null, m: string, cmd: Cmd, t: number, eff: string): string | null {
  const stage = ctx.stage();
  const ghost = p === null;
  const from = ctx.posOf(m);
  const spd = ctx.speedOf(m);
  const lvl = p ? kioskLevel(p) : 0;
  const tripsFull = () => !!p && p.trips.length >= C.TRIPS_MAX;

  switch (cmd.k) {
    case "build": {
      if (!p) return null;
      const queued = p.builds.filter((j) => j.id === cmd.b);
      const L = p.bld[cmd.b] + queued.length + 1;
      if (L > C.MAX_LEVEL[cmd.b]) return "max level";
      if (lvl < UNLOCK[cmd.b]) return "locked";
      if (p.builds.length >= queueMax(ctx.room.season, p, t)) return "queue full";
      const cost = buildCostFor(ctx.room.season, p, cmd.b, L, t);
      if (!canPay(p, cost)) return "not enough";
      pay(p, cost);
      // lanes = build slots; the job starts when its lane is free and the same building's previous level is done
      const lanes = Array.from({ length: buildSlots(p) }, () => t);
      for (const j of p.builds) {
        let best = 0;
        for (let i = 1; i < lanes.length; i++) if (lanes[i]! < lanes[best]!) best = i;
        if (j.end > lanes[best]!) lanes[best] = j.end;
      }
      let lane = 0;
      for (let i = 1; i < lanes.length; i++) if (lanes[i]! < lanes[lane]!) lane = i;
      let start = lanes[lane]! > t ? lanes[lane]! : t;
      for (const j of queued) if (j.end > start) start = j.end;
      p.builds.push({ id: cmd.b, L, start, end: start + buildTimeFor(ctx.room.season, p, cmd.b, L, t), paid: cost });
      return null;
    }
    case "research": {
      if (!p) return null;
      const L = p.rcp[cmd.r] + 1;
      if (p.bld.kitchen < 1) return "locked";
      if (L > C.RECIPE_MAX || L > p.bld.kitchen) return "max level";
      if (cmd.r === "jingle" && lvl < JINGLE_LEVEL) return "locked";
      if (p.research) return "kitchen busy";
      const cost = researchCost(cmd.r, L);
      if (!canPay(p, cost)) return "not enough";
      pay(p, cost);
      p.research = { id: cmd.r, L, start: t, end: t + researchTime(cmd.r, L), paid: cost };
      return null;
    }
    case "make": {
      if (!p) return null;
      if (lvl < VEH_UNLOCK[cmd.veh] || (cmd.veh === "drone" && p.rcp.jingle < 1)) return "locked";
      if (p.make) return "garage busy";
      if (p.veh[cmd.veh] + cmd.n > fleetMax(p, cmd.veh)) return "garage full";
      const cost = scale(VEH_COST[cmd.veh], cmd.n);
      if (!canPay(p, cost)) return "not enough";
      pay(p, cost);
      p.make = { veh: cmd.veh, n: cmd.n, done: 0, start: t, each: idiv(VEH_TIME[cmd.veh] * 10, 9 + p.bld.garage), unit: VEH_COST[cmd.veh] };
      return null;
    }
    case "cancel": {
      if (!p) return null;
      if (cmd.q === "build") {
        const j = p.builds.pop();
        if (!j) return "nothing to cancel";
        store(p, half(j.paid), stage);
      } else if (cmd.q === "research") {
        if (!p.research) return "nothing to cancel";
        store(p, half(p.research.paid), stage);
        p.research = null;
      } else {
        if (!p.make) return "nothing to cancel";
        store(p, half(scale(p.make.unit, p.make.n - p.make.done)), stage);
        p.make = null;
      }
      return null;
    }
    case "help": {
      const s = ctx.swarm(cmd.swarm);
      if (!s || s.result) return p ? "no rush" : null;
      if (s.target === m) return p ? "own rush" : null;
      const go = travelMs(from, ctx.posOf(s.target), spd);
      const base = { kind: "help" as const, veh: { zip: cmd.zips }, launch: t, arrive: t + go, back: s.at + go, to: s.target, swarm: s.k };
      if (p) {
        if (t >= s.at || t + go > s.at - C.HELP_LEAD) return "too late";
        if (home(p, "zip") < cmd.zips) return "no scooters";
        if (tripsFull()) return "too many trips";
      }
      ctx.addTrip(m, trip(ctx, m, eff, base, ghost));
      return null;
    }
    case "gift": {
      if (cmd.to === m || !ctx.isPlayer(cmd.to)) return p ? "unknown player" : null;
      const cargo = milli(cmd.fizz, cmd.crumbs, cmd.jam);
      const go = travelMs(from, ctx.posOf(cmd.to), spd);
      const base = { kind: "gift" as const, veh: { [cmd.by]: 1 }, launch: t, arrive: t + go, back: t + 2 * go, to: cmd.to, cargo };
      if (p) {
        const total = units(cargo);
        if (total <= 0) return "empty";
        if (total > (cmd.by === "zip" ? C.ZIP_CARGO : C.TRUCK_CARGO) * C.UNIT) return "too heavy";
        if (home(p, cmd.by) < 1) return "no vehicle";
        if (!canPay(p, cargo)) return "not enough";
        const recent = p.stats.giftTimes.filter((x) => x > t - C.DAY);
        if (recent.length >= C.GIFTS_PER_DAY) return "gift limit";
        if (tripsFull()) return "too many trips";
        pay(p, cargo);
        recent.push(t);
        p.stats.giftTimes = recent;
        p.stats.giftsSent += 1;
      }
      ctx.addTrip(m, trip(ctx, m, eff, base, ghost));
      return null;
    }
    case "claim": {
      const moon = ctx.moonList[cmd.moon];
      if (!moon || moon.order) return p ? "not claimable" : null;
      const go = travelMs(from, moon.pos, spd);
      let cost: Res = { fizz: 0, crumbs: 0, jam: 0 };
      if (p) {
        if (lvl < CLAIM_LEVEL) return "locked";
        if (ctx.room.moonOwner[cmd.moon] !== null) return "taken";
        const pendingClaims = p.trips.filter((x) => x.kind === "claim" && !x.landed);
        if (pendingClaims.some((x) => x.moon === cmd.moon)) return "already flying";
        if (p.moons.length + pendingClaims.length >= C.MAX_MOONS) return "moon limit";
        if (home(p, "truck") < 1) return "no vehicle";
        cost = claimCost(p.moons.length);
        if (!canPay(p, cost)) return "not enough";
        if (tripsFull()) return "too many trips";
        pay(p, cost);
      }
      ctx.addTrip(m, trip(ctx, m, eff, { kind: "claim", veh: { truck: 1 }, launch: t, arrive: t + go, back: t + 2 * go, moon: cmd.moon, refund: cost }, ghost));
      return null;
    }
    case "order.open": {
      const moon = ctx.moonList[cmd.moon];
      if (!moon || !moon.order) return p ? "not an order moon" : null;
      const depart = t + cmd.departIn * C.SEC;
      const go = travelMs(from, moon.pos, spd);
      if (p) {
        if (lvl < ORDER_LEVEL) return "locked";
        if (home(p, "barge") < 1) return "no vehicle";
        if (Object.values(ctx.room.orders).some((o) => o.by === m && !o.shares)) return "order open";
        if (tripsFull()) return "too many trips";
      }
      if (!ctx.room.orders[eff]) {
        const o: Order = { id: eff, by: m, moon: cmd.moon, open: t, depart, joins: { [m]: { barges: 1, zips: 0 } } };
        ctx.room.orders[eff] = o;
      }
      ctx.addTrip(m, trip(ctx, m, eff, { kind: "order", veh: { barge: 1 }, launch: t, arrive: depart + go, back: depart + 2 * go, moon: cmd.moon, order: eff, depart }, ghost));
      return null;
    }
    case "order.join": {
      const o = ctx.room.orders[cmd.order];
      if (!o || o.shares || t >= o.depart) return p ? "order gone" : null;
      if (o.joins[m]) return p ? "already joined" : null;
      const moon = ctx.moonList[o.moon]!;
      const go = travelMs(from, moon.pos, spd);
      if (p) {
        if (cmd.barges + cmd.zips < 1) return "empty";
        if (home(p, "barge") < cmd.barges || home(p, "zip") < cmd.zips) return "no vehicle";
        if (tripsFull()) return "too many trips";
      }
      o.joins[m] = { barges: cmd.barges, zips: cmd.zips };
      const veh = { barge: cmd.barges, zip: cmd.zips };
      ctx.addTrip(m, trip(ctx, m, eff, { kind: "order", veh, launch: t, arrive: o.depart + go, back: o.depart + 2 * go, moon: o.moon, order: o.id, depart: o.depart }, ghost));
      return null;
    }
    case "contribute": {
      const cargo = milli(cmd.fizz, cmd.crumbs, cmd.jam);
      const go = travelMs(from, DEPOT, spd);
      if (p) {
        if (ctx.room.machine.stage >= 5) return "machine finished";
        const total = units(cargo);
        if (total <= 0) return "empty";
        if (total > cmd.barges * C.BARGE_CARGO * C.UNIT) return "too heavy";
        if (home(p, "barge") < cmd.barges) return "no vehicle";
        if (!canPay(p, cargo)) return "not enough";
        if (tripsFull()) return "too many trips";
        pay(p, cargo);
      }
      ctx.addTrip(m, trip(ctx, m, eff, { kind: "contrib", veh: { barge: cmd.barges }, launch: t, arrive: t + go, back: t + 2 * go, cargo }, ghost));
      return null;
    }
    case "look": {
      if (!p) return null;
      p.look = { sign: cmd.sign, awning: cmd.awning };
      p.name = cmd.name;
      return null;
    }
  }
}
