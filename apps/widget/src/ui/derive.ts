/**
 * Pure helpers: what the screens show, derived from the folded room. No DOM, no store; tested in
 * test/derive.test.ts.
 */
import {
  BUILDINGS, C, RECIPES, announceTime, homePos, kioskLevel, moons, powerPm, seasonEnd, swarmTimes, travelMs, speedPct,
  type BuildingId, type Order, type Player, type RecipeId, type Room, type Swarm, type SwarmLog, type Trip,
} from "@kosmo/sim";
import type { Incoming } from "../render/scene";

/** what the player has acknowledged in the What's ready list (per room, local) */
export interface Seen {
  bld: Partial<Record<BuildingId, number>>;
  rcp: Partial<Record<RecipeId, number>>;
  /** gift trip ids already shown */
  gifts: string[];
  /** highest crowd (swarm k) at my kiosk whose result was acknowledged */
  crowd: number;
}
export const emptySeen = (): Seen => ({ bld: {}, rcp: {}, gifts: [], crowd: -1 });

export type ReadyRow =
  | { k: "built"; b: BuildingId; n: number }
  | { k: "recipe"; r: RecipeId; n: number }
  | { k: "gift"; id: string; from: string; cargo: { fizz: number; crumbs: number; jam: number } }
  | { k: "crowd"; swarm: number; n: number; served: number; calmed: number; unserved: number }
  | { k: "giftComing"; id: string; from: string; arrive: number }
  | { k: "over" }
  | { k: "rushMine"; swarm: number; n: number; at: number }
  | { k: "rushOther"; swarm: number; n: number; at: number; who: string; canHelp: boolean }
  | { k: "serving"; swarm: number; who: string }
  | { k: "practice"; at: number }
  | { k: "order"; id: string; moon: number; depart: number }
  | { k: "shift"; task: string }
  | { k: "idle" };

/** swarms the room can see now (announced, not resolved), plus resolved ones still in their grace time */
export function visibleSwarms(room: Room, now: number): Swarm[] {
  const stage = room.machine.stage;
  return room.swarms.filter((s) => (s.result ? now < s.at + C.FINAL_GRACE : now >= announceTime(s.at, stage) && now < s.at + C.FINAL_GRACE)).sort((a, b) => a.at - b.at);
}

/** the crowd coming to MY kiosk (a real swarm, or the practice swarm of the first session) */
export function incomingForMe(room: Room, me: string, now: number): Incoming | null {
  const p = room.players[me];
  if (!p) return null;
  if (p.practiceAt && !p.practiceDone && now < p.practiceAt + C.FINAL_GRACE) {
    return { n: C.PRACTICE_N, at: p.practiceAt, from: p.practiceAt - C.PRACTICE_DELAY, practice: true };
  }
  const s = visibleSwarms(room, now).find((x) => x.target === me && !x.result && now < x.at);
  if (!s) return null;
  return { n: s.n, at: s.at, from: announceTime(s.at, room.machine.stage), practice: false };
}

/** can `me` still send a helper scooter that counts (arrives 2 min before T)? */
export function canStillHelp(room: Room, me: string, s: Swarm, now: number): boolean {
  const p = room.players[me];
  if (!p || s.target === me || s.result) return false;
  const go = travelMs(homePos(room.season.seed, me), homePos(room.season.seed, s.target), speedPct(p, room.machine.stage));
  return now < s.at && now + go <= s.at - C.HELP_LEAD;
}

export const zipsHome = (p: Player) => p.veh.zip - p.trips.reduce((n, t) => n + (t.veh.zip ?? 0), 0);
export const vehHome = (p: Player, v: "zip" | "truck" | "barge" | "drone") => p.veh[v] - p.trips.reduce((n, t) => n + (t.veh[v] ?? 0), 0);

/** helper scooters already sent to a swarm, by sender */
export function helpersOf(room: Room, k: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [m, p] of Object.entries(room.players)) for (const t of p.trips) if (t.kind === "help" && t.swarm === k) out[m] = (out[m] ?? 0) + (t.veh.zip ?? 0);
  return out;
}

/** landed gifts aimed at me whose trip is still listed (until the vehicle is back home) */
export function giftsToMe(room: Room, me: string): { id: string; from: string; trip: Trip }[] {
  const out: { id: string; from: string; trip: Trip }[] = [];
  for (const [m, p] of Object.entries(room.players)) for (const t of p.trips) if (t.kind === "gift" && t.to === me && t.landed && t.cargo) out.push({ id: t.id, from: m, trip: t });
  return out.sort((a, b) => b.trip.arrive - a.trip.arrive);
}

/** gifts aimed at me that are still on their way */
export function giftsComing(room: Room, me: string, now: number): { id: string; from: string; trip: Trip }[] {
  const out: { id: string; from: string; trip: Trip }[] = [];
  for (const [m, p] of Object.entries(room.players)) for (const t of p.trips) if (t.kind === "gift" && t.to === me && !t.landed && t.arrive > now) out.push({ id: t.id, from: m, trip: t });
  return out.sort((a, b) => a.trip.arrive - b.trip.arrive);
}

/** the newest crowd result at my kiosk not acknowledged yet (it may have come while I was away) */
export function unseenCrowd(room: Room, me: string, seen: Seen): SwarmLog | null {
  const log = room.players[me]?.swLog ?? [];
  const last = log[log.length - 1];
  return last && last.k > (seen.crowd ?? -1) ? last : null;
}

export const openOrders = (room: Room, now: number): Order[] => Object.values(room.orders).filter((o) => !o.shares && o.depart > now).sort((a, b) => a.depart - b.depart);
export const flyingOrders = (room: Room, me: string, now: number): Order[] =>
  Object.values(room.orders).filter((o) => (o.shares || o.depart <= now) && room.players[me]?.trips.some((t) => t.order === o.id));

/** time until the next swarm arrives anywhere (for "next crowd in about ...") */
export function nextSwarmAt(room: Room, now: number): number | null {
  for (const T of swarmTimes(room.season).slice(1)) if (T > now) return T;
  return null;
}

/** the What's ready list (at most 4 rows), most urgent first */
export function readyRows(room: Room, me: string, now: number, seen: Seen, shiftDone: (i: number) => boolean): ReadyRow[] {
  const p = room.players[me];
  const rows: ReadyRow[] = [];
  if (!p) return rows;
  const crowd = unseenCrowd(room, me, seen);
  // season over: nothing to do any more but look at what happened
  if (room.ended || now >= seasonEnd(room.season)) {
    if (crowd) rows.push({ k: "crowd", swarm: crowd.k, n: crowd.n, served: crowd.served, calmed: crowd.calmed, unserved: crowd.unserved });
    for (const g of giftsToMe(room, me)) if (!seen.gifts.includes(g.id)) rows.push({ k: "gift", id: g.id, from: g.from, cargo: g.trip.cargo! });
    rows.push({ k: "over" });
    return rows.slice(0, 4);
  }
  const inc = incomingForMe(room, me, now);
  if (inc?.practice) rows.push({ k: "practice", at: inc.at });
  if (crowd) rows.push({ k: "crowd", swarm: crowd.k, n: crowd.n, served: crowd.served, calmed: crowd.calmed, unserved: crowd.unserved });
  for (const s of visibleSwarms(room, now)) {
    if (s.result && s.target === me && crowd?.k === s.k) continue; // the result row says it all
    if (s.result || now >= s.at) {
      if (!s.result || now < s.at + C.FINAL_GRACE) rows.push({ k: "serving", swarm: s.k, who: s.target });
      continue;
    }
    if (s.target === me) rows.push({ k: "rushMine", swarm: s.k, n: s.n, at: s.at });
    else rows.push({ k: "rushOther", swarm: s.k, n: s.n, at: s.at, who: s.target, canHelp: canStillHelp(room, me, s, now) && zipsHome(p) > 0 });
  }
  for (const b of BUILDINGS) if (p.bld[b] > (seen.bld[b] ?? startLevel(b))) rows.push({ k: "built", b, n: p.bld[b] });
  for (const r of RECIPES) if (p.rcp[r] > (seen.rcp[r] ?? 0)) rows.push({ k: "recipe", r, n: p.rcp[r] });
  for (const g of giftsToMe(room, me)) if (!seen.gifts.includes(g.id)) rows.push({ k: "gift", id: g.id, from: g.from, cargo: g.trip.cargo! });
  for (const g of giftsComing(room, me, now)) rows.push({ k: "giftComing", id: g.id, from: g.from, arrive: g.trip.arrive });
  for (const o of openOrders(room, now)) if (!o.joins[me] && o.depart - now < C.HOUR && kioskLevel(p) >= 4) rows.push({ k: "order", id: o.id, moon: o.moon, depart: o.depart });
  if (rows.length < 4) {
    const i = p.shift.tasks.findIndex((_, j) => !shiftDone(j));
    if (i >= 0) rows.push({ k: "shift", task: p.shift.tasks[i]! });
  }
  if (rows.length < 4 && p.builds.length === 0) rows.push({ k: "idle" });
  return rows.slice(0, 4);
}

const startLevel = (b: BuildingId) => (b === "shelves" || b === "garage" ? 1 : 0);

/** power: mines run at this percentage */
export const powerPct = (p: Player) => Math.floor(powerPm(p) / 10);

/** the season day 1..21 */
export const seasonDay = (room: Room, now: number) => Math.min(C.SEASON_DAYS, Math.max(1, Math.floor((now - room.season.start) / C.DAY) + 1));

/** 0..1: the Grand Glutton's approach on the map, from day 14 */
export function gluttonNear(room: Room, now: number): number {
  const from = room.season.start + 14 * C.DAY;
  const end = seasonEnd(room.season);
  if (now < from) return 0;
  return Math.min(1, (now - from) / (end - from));
}

export const moonList = (room: Room) => moons(room.season.seed);

/** totals for the season recap */
export function recap(room: Room): { served: number; gifts: number; orders: number; stages: number; helper: string | null } {
  let served = 0, gifts = 0, orders = 0, best = -1;
  let helper: string | null = null;
  for (const [m, p] of Object.entries(room.players)) {
    served += p.stats.served;
    gifts += p.stats.giftsLanded;
    orders += p.stats.ordersDone;
    const h = p.stats.helpsAtOthers;
    if (h > best || (h === best && helper !== null && m < helper)) {
      best = h;
      helper = m;
    }
  }
  return { served, gifts, orders: Math.max(orders, Object.values(room.orders).filter((o) => o.shares).length), stages: room.machine.stage, helper: best > 0 ? helper : null };
}
