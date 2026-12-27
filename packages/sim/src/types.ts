/**
 * The contract between the sim, the renderer and the room sync.
 *
 * Rules for everything in packages/sim: no Math.random, no Date, no floats. Amounts are integers in
 * milli-units (1 shown unit = 1000), times are integer milliseconds (origin_server_ts scale),
 * rates are milli-units per minute. All randomness comes from `rngAt(S, ...)`.
 */

export const RESOURCES = ["fizz", "crumbs", "jam"] as const;
export type ResId = (typeof RESOURCES)[number];
export type Res = Record<ResId, number>;

export const BUILDINGS = ["well", "quarry", "press", "wheel", "shelves", "garage", "kitchen"] as const;
export type BuildingId = (typeof BUILDINGS)[number];

export const RECIPES = ["fizzier", "shelves", "warp", "jingle", "loyalty"] as const;
export type RecipeId = (typeof RECIPES)[number];

export const VEHICLES = ["zip", "truck", "barge", "drone"] as const;
export type VehId = (typeof VEHICLES)[number];
export type Fleet = Record<VehId, number>;

export type QueueKind = "build" | "research" | "make";

/** One command inside an `act` event. Gift and contribute amounts are in whole units. */
export type Cmd =
  | { k: "build"; cid: string; b: BuildingId }
  | { k: "research"; cid: string; r: RecipeId }
  | { k: "make"; cid: string; veh: VehId; n: number }
  | { k: "cancel"; cid: string; q: QueueKind }
  | { k: "help"; cid: string; swarm: number; zips: number }
  | { k: "gift"; cid: string; to: string; fizz: number; crumbs: number; jam: number; by: "zip" | "truck" }
  | { k: "claim"; cid: string; moon: number }
  | { k: "order.open"; cid: string; moon: number; departIn: number }
  | { k: "order.join"; cid: string; order: string; barges: number; zips: number }
  | { k: "contribute"; cid: string; fizz: number; crumbs: number; jam: number; barges: number }
  | { k: "look"; cid: string; sign: number; awning: number; name: string };
export type CmdKind = Cmd["k"];

/** A parsed `io.kosmo_kiosk.act` event as the fold sees it. */
export interface ActEv {
  id: string;
  sender: string;
  ts: number;
  season: number;
  to?: string;
  cmds: Cmd[];
}

/** The founded season (from the winning `io.kosmo_kiosk.season` event). */
export interface SeasonInfo {
  n: number;
  /** event id of the founding event */
  id: string;
  /** S = FNV-1a 32 of the event id */
  seed: number;
  start: number;
}

export interface Job {
  /** what is built: building, recipe */
  id: string;
  /** the level this job reaches */
  L: number;
  start: number;
  end: number;
  paid: Res;
}

export interface MakeJob {
  veh: VehId;
  n: number;
  /** vehicles already delivered */
  done: number;
  start: number;
  /** ms per vehicle */
  each: number;
  /** cost of one vehicle (for the 50 % refund of the rest) */
  unit: Res;
}

export type TripKind = "gift" | "help" | "claim" | "order" | "contrib";

export interface Trip {
  /** effect id: `<act event id>#<cmd index>` */
  id: string;
  kind: TripKind;
  veh: Partial<Fleet>;
  launch: number;
  /** when the cargo lands / the vehicles reach the target */
  arrive: number;
  /** when the vehicles are back home and free again */
  back: number;
  landed: boolean;
  to?: string;
  cargo?: Res;
  swarm?: number;
  moon?: number;
  order?: string;
  /** order departure time */
  depart?: number;
  /** claim lost the race: cost comes back with the truck */
  refund?: Res;
}

export interface SwarmLog {
  k: number;
  n: number;
  calmed: number;
  served: number;
  unserved: number;
  /** helper mxid -> zips that counted (neighbour bots as "~bot") */
  helpers: Record<string, number>;
}

export interface Stats {
  served: number;
  swarmsHit: number;
  fullServes: number;
  helpsAtOthers: number;
  justInTime: number;
  giftsSent: number;
  giftsLanded: number;
  giftsReceived: number;
  ordersBig: number;
  ordersDone: number;
  recipeLevels: number;
  regularsTotal: number;
  jingleCalm: number;
  stickers: number;
  nibbled: number;
  /** highest machine stage (1..5) this player contributed to */
  lastStage: number;
  /** launch times of the last gifts (rate cap 6 per 24 h) */
  giftTimes: number[];
}

export interface Shift {
  /** UTC day number (ts / 86400000) */
  day: number;
  tasks: CmdKind[];
  /** bit i set = tasks[i] done */
  done: number;
}

export interface Player {
  id: string;
  joined: number;
  /** time this state is valid for */
  t: number;
  name: string;
  look: { sign: number; awning: number };
  res: Res;
  /** production remainders (milli-unit * ms / 60000 scale), so splitting time steps is exact */
  frac: Res;
  bld: Record<BuildingId, number>;
  rcp: Record<RecipeId, number>;
  veh: Fleet;
  builds: Job[];
  research: Job | null;
  make: MakeJob | null;
  trips: Trip[];
  regulars: number;
  moons: { m: number; t: number }[];
  contrib: number;
  stats: Stats;
  shift: Shift;
  /** time of the practice swarm (0 = none planned), set at the first valid act */
  practiceAt: number;
  practiceDone: boolean;
  lastAct: number;
  lastId: string;
  /** completion times of Warp Wrapping levels (exact speeds for trips replayed from a checkpoint) */
  warpAt: number[];
  /** results of swarms aimed at this player (last 8) */
  swLog: SwarmLog[];
  practice?: SwarmLog;
}

export interface Order {
  id: string;
  by: string;
  moon: number;
  open: number;
  depart: number;
  /** mxid -> committed vehicles (the opener's barge included) */
  joins: Record<string, { barges: number; zips: number }>;
  /** computed at departure: jam (milli) per participant */
  shares?: Record<string, number>;
  sticker?: boolean;
}

export interface Swarm {
  k: number;
  /** arrival time T_k */
  at: number;
  target: string;
  n: number;
  /** candidates at the decision (scales size, neighbour help) */
  active: number;
  result?: SwarmLog;
}

export interface Machine {
  /** completed stages 0..5 */
  stage: number;
  /** points inside the current stage */
  progress: number;
  /** completion time of stage i+1 */
  stageAt: number[];
}

export interface Rejection {
  cid: string;
  sender: string;
  reason: string;
  at: number;
}

export interface Room {
  season: SeasonInfo;
  /** time the room is folded to */
  t: number;
  players: Record<string, Player>;
  orders: Record<string, Order>;
  /** owner per moon index (null = free); order moons stay null */
  moonOwner: (string | null)[];
  machine: Machine;
  /** decided swarms (announced or resolved), ascending k; practice swarms are not listed here */
  swarms: Swarm[];
  /** players' last valid act time (incl. players restored from checkpoints) */
  lastAct: Record<string, number>;
  /** UI only (not hashed): commands that did not go through */
  rejected: Rejection[];
  ended: boolean;
}

/** The room-wide part a checkpoint carries, so a fold can restart from it. */
export interface Shared {
  machine: Machine;
  swarms: Swarm[];
  orders: Order[];
  lastAct: Record<string, number>;
}

/** Per-player checkpoint, the `io.kosmo_kiosk.kiosk` state event content. */
export interface Checkpoint {
  v: 1;
  season: number;
  at: number;
  lastId: string;
  player: Omit<Player, "id">;
  /** room-wide state as this client folded it at `at` */
  shared: Shared;
  credited: string[];
  cids: string[];
  hash: number;
  ts: number;
}

/** Renderer effects from diff(prev, next). */
export type Fx =
  | { k: "pop"; who: string; what: string; level: number }
  | { k: "land"; who: string; from: string; cargo: Res }
  | { k: "served"; who: string; swarm: number; served: number; full: boolean }
  | { k: "nibbled"; who: string; swarm: number; lost: number }
  | { k: "stage"; stage: number }
  | { k: "moon"; who: string; moon: number }
  | { k: "rejected"; who: string; cid: string; reason: string };
