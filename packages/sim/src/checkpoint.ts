/**
 * Checkpoints (`io.kosmo_kiosk.kiosk` state, state_key = own mxid): build, parse (untrusted) and
 * pick the newer copy. A checkpoint is the player's own state plus the room-wide part (machine,
 * recent swarms, open orders, activity) as its fold saw it, so a fold can restart from it.
 */
import { C } from "./content";
import { checkpointHash } from "./fold";
import { BUILDINGS, RECIPES, RESOURCES, VEHICLES, type Checkpoint } from "./types";

export const CHECKPOINT_SWARMS = 6;
export const CHECKPOINT_MAX_BYTES = 24_000;

const isInt = (v: unknown, lo = -Infinity, hi = Infinity): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const intMap = (v: unknown, keys: readonly string[], lo: number, hi: number) =>
  isObj(v) && keys.every((k) => isInt(v[k], lo, hi));
const MAXV = 9e15;

/**
 * Validate a checkpoint from the room. Shape and ranges are checked, the hash must match the
 * content. Returns null for anything malformed or too big.
 */
export function parseCheckpoint(raw: unknown, season?: number): Checkpoint | null {
  if (!isObj(raw)) return null;
  let size = 0;
  try {
    size = JSON.stringify(raw).length;
  } catch {
    return null;
  }
  if (size > CHECKPOINT_MAX_BYTES) return null;
  const o = raw;
  if (o.v !== 1 || !isInt(o.season, 1, 9999) || (season !== undefined && o.season !== season)) return null;
  if (!isInt(o.at, 0, MAXV) || !isStr(o.lastId, 256) || !isInt(o.hash, 0, 0xffffffff) || !isInt(o.ts, 0, MAXV)) return null;
  if (!Array.isArray(o.credited) || o.credited.length > 200 || !o.credited.every((x) => isStr(x, 300))) return null;
  if (!Array.isArray(o.cids) || o.cids.length > 200 || !o.cids.every((x) => isStr(x, 24))) return null;
  const p = o.player;
  if (!isObj(p)) return null;
  if (!intMap(p.res, RESOURCES, 0, MAXV) || !intMap(p.frac, RESOURCES, 0, 60_000 * 1e9)) return null;
  if (!intMap(p.bld, BUILDINGS, 0, 20) || !intMap(p.rcp, RECIPES, 0, 5) || !intMap(p.veh, VEHICLES, 0, 999)) return null;
  if (!isInt(p.t, 0, MAXV) || !isInt(p.joined, 0, MAXV) || !isInt(p.regulars, 0, 1e9) || !isInt(p.contrib, 0, MAXV)) return null;
  if (!isStr(p.name, 20) || !isObj(p.look) || !isInt(p.look.sign, 0, 7) || !isInt(p.look.awning, 0, 7)) return null;
  if (!Array.isArray(p.builds) || p.builds.length > C.BUILD_QUEUE + C.CATCHUP_SLOTS || !Array.isArray(p.trips) || p.trips.length > 64) return null;
  if (!Array.isArray(p.moons) || p.moons.length > 3 || !p.moons.every((m) => isObj(m) && isInt(m.m, 0, 11) && isInt(m.t, 0, MAXV))) return null;
  if (!isObj(p.stats) || !isObj(p.shift) || !Array.isArray(p.swLog) || p.swLog.length > 8) return null;
  if (!Array.isArray(p.warpAt) || p.warpAt.length > 5 || !p.warpAt.every((x) => isInt(x, 0, MAXV))) return null;
  if (!isInt(p.practiceAt, 0, MAXV) || typeof p.practiceDone !== "boolean" || !isInt(p.lastAct, 0, MAXV)) return null;
  const sh = o.shared;
  if (!isObj(sh) || !isObj(sh.machine) || !Array.isArray(sh.swarms) || sh.swarms.length > 12 || !Array.isArray(sh.orders) || sh.orders.length > 60) return null;
  if (!isObj(sh.lastAct) || !Object.values(sh.lastAct).every((x) => isInt(x, 0, MAXV))) return null;
  if (!isInt(sh.machine.stage, 0, 5) || !isInt(sh.machine.progress, 0, MAXV) || !Array.isArray(sh.machine.stageAt)) return null;
  const cp = raw as unknown as Checkpoint;
  if (checkpointHash(cp) !== cp.hash) return null;
  return cp;
}

/** of two copies of the same player's checkpoint keep the one that is further along */
export function newerCheckpoint(a: Checkpoint | undefined, b: Checkpoint | undefined): Checkpoint | undefined {
  if (!a) return b;
  if (!b) return a;
  if (a.season !== b.season) return a.season > b.season ? a : b;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return a.ts >= b.ts ? a : b;
}
