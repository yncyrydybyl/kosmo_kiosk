/**
 * Player bots: one source of truth for the balance lab, the tests and (later) e2e autopilots. A bot
 * is a pure function of the folded room: it never remembers anything between visits.
 */
import { C, CLAIM_LEVEL, JINGLE_LEVEL, ORDER_LEVEL, UNLOCK, VEH_COST, buildCost, claimCost, researchCost } from "./content";
import { buildCostFor, caps, fleetMax, queueMax, home, humDemand, humSupply, kioskLevel, speedPct } from "./economy";
import { HUM_NEED, HUM_GIVE } from "./content";
import { idiv } from "./math";
import { homePos, moons, travelMs } from "./season";
import { BUILDINGS, RECIPES, type BuildingId, type Cmd, type VehId, type Player, type Res, type Room } from "./types";

type DistOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;
export type BotCmd = DistOmit<Cmd, "cid">;

export interface BotStyle {
  /** helps others' rushes */
  helper: boolean;
  /** opens and joins Big Orders */
  orders: boolean;
  /** share of the cap kept as stock (percent) */
  keepPct: number;
}
export const DEFAULT_STYLE: BotStyle = { helper: true, orders: true, keepPct: 35 };

const afford = (b: Res, c: Res) => b.fizz >= c.fizz && b.crumbs >= c.crumbs && b.jam >= c.jam;
const take = (b: Res, c: Res) => {
  b.fizz -= c.fizz;
  b.crumbs -= c.crumbs;
  b.jam -= c.jam;
};
const ceil = (a: number, b: number) => idiv(a + b - 1, b);
const sum = (c: Res) => c.fizz + c.crumbs + 3 * c.jam;

export function botCmds(room: Room, me: string, t: number, style: BotStyle = DEFAULT_STYLE): BotCmd[] {
  const p = room.players[me];
  const out: BotCmd[] = [];
  const stage = room.machine.stage;
  if (!p) return [{ k: "build", b: "well" }];
  const lvl = kioskLevel(p);
  const cap = caps(p, stage);
  const budget: Res = { ...p.res };
  // keep stock for the next swarm aimed at us
  const mine = room.swarms.find((s) => !s.result && s.target === me);
  const want = mine ? mine.n : 10 + 3 * idiv(t - room.season.start, C.DAY);
  const reserve: Res = { fizz: want * 1000, crumbs: want * 2000, jam: 0 };
  const spendable: Res = {
    fizz: Math.max(0, budget.fizz - reserve.fizz),
    crumbs: Math.max(0, budget.crumbs - reserve.crumbs),
    jam: budget.jam,
  };

  // 1. builds: one level per building first, then a second level when the queue still has room
  //    (a once-a-day player with catch-up slots, §5)
  const v: Player = { ...p, bld: { ...p.bld } };
  const queued = new Map<BuildingId, number>();
  for (const j of p.builds) {
    const b = j.id as BuildingId;
    v.bld[b]++;
    queued.set(b, (queued.get(b) ?? 0) + 1);
  }
  const qMax = queueMax(room.season, p, t);
  for (let slot = p.builds.length; slot < qMax && out.length < 8; slot++) {
    const pick = pickBuild(v, lvl, queued, 1, cap) ?? (slot >= C.BUILD_QUEUE ? pickBuild(v, lvl, queued, 2, cap) : null);
    if (!pick) break;
    const cost = buildCostFor(room.season, p, pick, v.bld[pick] + 1, t);
    if (!afford(spendable, cost)) break;
    take(spendable, cost);
    v.bld[pick]++;
    queued.set(pick, (queued.get(pick) ?? 0) + 1);
    out.push({ k: "build", b: pick });
  }

  // 2. research
  if (!p.research && p.bld.kitchen >= 1) {
    const order = RECIPES.filter((r) => p.rcp[r] < p.bld.kitchen && p.rcp[r] < C.RECIPE_MAX && (r !== "jingle" || lvl >= JINGLE_LEVEL));
    order.sort((a, b) => p.rcp[a] - p.rcp[b] || RECIPES.indexOf(a) - RECIPES.indexOf(b));
    const r = order[0];
    if (r) {
      const cost = researchCost(r, p.rcp[r] + 1);
      if (afford(spendable, cost)) {
        take(spendable, cost);
        out.push({ k: "research", r });
      }
    }
  }

  // 3. vehicles
  if (!p.make) {
    const plan: [VehId, number][] = [];
    const zipRoom = fleetMax(p, "zip") - p.veh.zip;
    if (zipRoom > 0) plan.push(["zip", Math.min(zipRoom, 20)]);
    if (lvl >= ORDER_LEVEL && p.veh.barge < Math.min(4, fleetMax(p, "barge"))) plan.push(["barge", 1]);
    if (lvl >= CLAIM_LEVEL && p.veh.truck < 1) plan.push(["truck", 1]);
    if (p.rcp.jingle >= 1 && p.veh.drone < Math.min(4, fleetMax(p, "drone"))) plan.push(["drone", 1]);
    for (const [veh, nMax] of plan) {
      let n = nMax;
      while (n > 0 && !afford(spendable, { fizz: VEH_COST[veh].fizz * n, crumbs: VEH_COST[veh].crumbs * n, jam: VEH_COST[veh].jam * n })) n--;
      if (n > 0) {
        take(spendable, { fizz: VEH_COST[veh].fizz * n, crumbs: VEH_COST[veh].crumbs * n, jam: VEH_COST[veh].jam * n });
        out.push({ k: "make", veh, n });
        break;
      }
    }
  }

  let zipsFree = home(p, "zip");
  let bargesFree = home(p, "barge");
  let trucksFree = home(p, "truck");
  const from = homePos(room.season.seed, me);
  const spd = speedPct(p, stage);
  // keep own zips when our own rush is close
  const keepZips = mine ? Math.min(zipsFree, ceil(mine.n, C.ZIP_SERVES)) : 0;

  // 4. help others' rushes
  if (style.helper) {
    for (const s of room.swarms) {
      if (out.length >= 8 || s.result || s.target === me || !room.players[s.target]) continue;
      const go = travelMs(from, homePos(room.season.seed, s.target), spd);
      if (t + go > s.at - C.HELP_LEAD) continue;
      const tp = room.players[s.target]!;
      const sent = helpersFor(room, s.k);
      const need = ceil(s.n, C.ZIP_SERVES) - tp.veh.zip - sent;
      const give = Math.min(need, zipsFree - keepZips, 20);
      if (give <= 0) continue;
      zipsFree -= give;
      out.push({ k: "help", swarm: s.k, zips: give });
    }
  }

  // 5. Big Orders
  if (style.orders && lvl >= ORDER_LEVEL) {
    for (const o of Object.values(room.orders)) {
      if (out.length >= 8 || o.shares || o.joins[me] || t >= o.depart - 60_000) continue;
      const b = Math.min(bargesFree - 1, 2);
      const z = Math.min(zipsFree - keepZips, 4);
      if (b + Math.max(z, 0) < 1) continue;
      const barges = Math.max(b, 0);
      const zips = Math.max(z, 0);
      bargesFree -= barges;
      zipsFree -= zips;
      out.push({ k: "order.join", order: o.id, barges, zips });
    }
    const openMine = Object.values(room.orders).some((o) => o.by === me && !o.shares);
    if (!openMine && bargesFree >= 2 && out.length < 8) {
      bargesFree -= 1;
      out.push({ k: "order.open", moon: C.ORDER_MOONS[idiv(t, C.HOUR) % C.ORDER_MOONS.length]!, departIn: 3 * 3600 });
    }
  }

  // 6. moons
  if (lvl >= CLAIM_LEVEL && trucksFree > 0 && out.length < 8) {
    const pending = p.trips.filter((x) => x.kind === "claim" && !x.landed).length;
    if (p.moons.length + pending < C.MAX_MOONS) {
      const cost = claimCost(p.moons.length);
      const free = moons(room.season.seed).filter((m) => !m.order && room.moonOwner[m.i] === null && !p.trips.some((x) => x.moon === m.i));
      free.sort((a, b) => travelMs(from, a.pos, 100) - travelMs(from, b.pos, 100) || a.i - b.i);
      if (free[0] && afford(spendable, cost)) {
        take(spendable, cost);
        trucksFree--;
        out.push({ k: "claim", moon: free[0].i });
      }
    }
  }

  // 7. Vending Machine: everything above the kept stock
  if (lvl >= ORDER_LEVEL && bargesFree > 0 && stage < 5 && out.length < 8) {
    const keep = idiv(cap.fizz * style.keepPct, 100);
    const f = Math.max(0, idiv(Math.min(spendable.fizz, budget.fizz - keep), 1000));
    const c = Math.max(0, idiv(Math.min(spendable.crumbs, budget.crumbs - keep), 1000));
    const j = Math.max(0, idiv(spendable.jam - 40_000, 1000));
    const barges = Math.min(bargesFree, 10);
    const room3 = barges * C.BARGE_CARGO;
    // Star Jam first (it counts the most), then Fizz and Crumbs
    const jj = Math.min(j, room3, 30000);
    const ff = Math.min(f, room3 - jj, 30000);
    const cc = Math.min(c, room3 - jj - ff, 30000);
    if (ff + cc + jj >= 200) {
      const need = Math.max(1, ceil(ff + cc + jj, C.BARGE_CARGO));
      out.push({ k: "contribute", fizz: ff, crumbs: cc, jam: jj, barges: Math.min(need, barges) });
    }
  }

  // 8. a gift to a friend with empty shelves
  if (style.helper && out.length < 8) {
    for (const m of Object.keys(room.players).sort()) {
      if (m === me) continue;
      const q = room.players[m]!;
      if (q.res.fizz > 50_000 || spendable.fizz < 400_000) continue;
      const by = trucksFree > 0 && spendable.fizz >= 1_500_000 ? "truck" : "zip";
      if (by === "zip" && zipsFree - keepZips < 1) continue;
      const recent = p.stats.giftTimes.filter((x) => x > t - C.DAY).length;
      if (recent >= C.GIFTS_PER_DAY) break;
      const amount = by === "truck" ? 1000 : 200;
      out.push({ k: "gift", to: m, fizz: amount, crumbs: 0, jam: 0, by });
      break;
    }
  }
  return out.slice(0, 8);
}

function helpersFor(room: Room, k: number): number {
  let n = 0;
  for (const m of Object.keys(room.players)) for (const tr of room.players[m]!.trips) if (tr.kind === "help" && tr.swarm === k) n += tr.veh.zip ?? 0;
  return n;
}

/** `p.bld` counts queued levels as built; at most `per` queued levels of one building */
function pickBuild(p: Player, lvl: number, queued: Map<BuildingId, number>, per: number, cap: Res): BuildingId | null {
  const ok = (b: BuildingId) => (queued.get(b) ?? 0) < per && lvl >= UNLOCK[b] && p.bld[b] < C.MAX_LEVEL[b];
  // power first
  if (ok("wheel")) {
    const demandNext = humDemand(p) + HUM_NEED[Math.min(p.bld.well + 1, 20)]! - HUM_NEED[p.bld.well]!;
    if (humSupply(p) < demandNext || HUM_GIVE[p.bld.wheel]! < humDemand(p)) return "wheel";
  }
  const order: BuildingId[] = [];
  if (p.bld.well === 0 && ok("well")) return "well";
  if (p.bld.quarry === 0 && ok("quarry")) return "quarry";
  // storage when the next big cost does not fit
  const nextCosts = (["well", "quarry", "garage"] as BuildingId[]).map((b) => buildCost(b, p.bld[b] + 1));
  if (ok("shelves") && nextCosts.some((c) => c.fizz * 5 > cap.fizz * 4 || c.crumbs * 5 > cap.crumbs * 4)) return "shelves";
  for (const b of BUILDINGS) if (ok(b)) order.push(b);
  const score = (b: BuildingId) => {
    const c = buildCost(b, p.bld[b] + 1);
    let w = sum(c);
    if (b === "quarry") w = idiv(w * 3, 4);
    if (b === "garage") w = idiv(w * (p.veh.zip >= fleetMax(p, "zip") ? 1 : 3), 2);
    if (b === "kitchen") w = w * 2;
    if (b === "press") w = idiv(w, 2);
    if (b === "shelves") w = w * 2;
    return w;
  };
  order.sort((a, b) => score(a) - score(b) || BUILDINGS.indexOf(a) - BUILDINGS.indexOf(b));
  return order[0] ?? null;
}
