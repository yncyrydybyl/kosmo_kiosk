/** Parsing of untrusted room content into acts and commands (GAME.md §6.1). */
import { C } from "./content";
import { BUILDINGS, RECIPES, VEHICLES, type ActEv, type Cmd } from "./types";

export const ACT_MAX_BYTES = 4096;

const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const isMxid = (v: unknown): v is string => typeof v === "string" && v.length >= 3 && v.length <= 255 && v[0] === "@" && v.includes(":");
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/** characters a name may not hold (control characters and bidi overrides) */
function cleanName(s: string): string | null {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 32 || c === 127 || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return null;
    out += ch;
  }
  return out.trim();
}

export function parseCmd(raw: unknown): Cmd | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (!isStr(o.cid, 24)) return null;
  const cid = o.cid;
  switch (o.k) {
    case "build":
      return oneOf(o.b, BUILDINGS) ? { k: "build", cid, b: o.b } : null;
    case "research":
      return oneOf(o.r, RECIPES) ? { k: "research", cid, r: o.r } : null;
    case "make":
      return oneOf(o.veh, VEHICLES) && isInt(o.n, 1, 20) ? { k: "make", cid, veh: o.veh, n: o.n } : null;
    case "cancel":
      return oneOf(o.q, ["build", "research", "make"] as const) ? { k: "cancel", cid, q: o.q } : null;
    case "help":
      return isInt(o.swarm, 1, 999) && isInt(o.zips, 1, 20) ? { k: "help", cid, swarm: o.swarm, zips: o.zips } : null;
    case "gift":
      return isMxid(o.to) && isInt(o.fizz, 0, C.GIFT_MAX) && isInt(o.crumbs, 0, C.GIFT_MAX) && isInt(o.jam, 0, C.GIFT_MAX) && oneOf(o.by, ["zip", "truck"] as const)
        ? { k: "gift", cid, to: o.to, fizz: o.fizz, crumbs: o.crumbs, jam: o.jam, by: o.by }
        : null;
    case "claim":
      return isInt(o.moon, 0, C.MOONS - 1) ? { k: "claim", cid, moon: o.moon } : null;
    case "order.open":
      return isInt(o.moon, 0, C.MOONS - 1) && isInt(o.departIn, C.ORDER_MIN, C.ORDER_MAX) ? { k: "order.open", cid, moon: o.moon, departIn: o.departIn } : null;
    case "order.join":
      return isStr(o.order, 300) && isInt(o.barges, 0, C.ORDER_MAX_BARGES) && isInt(o.zips, 0, C.ORDER_MAX_ZIPS)
        ? { k: "order.join", cid, order: o.order, barges: o.barges, zips: o.zips }
        : null;
    case "contribute":
      return isInt(o.fizz, 0, 30000) && isInt(o.crumbs, 0, 30000) && isInt(o.jam, 0, 30000) && isInt(o.barges, 1, 10)
        ? { k: "contribute", cid, fizz: o.fizz, crumbs: o.crumbs, jam: o.jam, barges: o.barges }
        : null;
    case "look": {
      if (!isInt(o.sign, 0, 7) || !isInt(o.awning, 0, 7) || typeof o.name !== "string" || o.name.length > 40) return null;
      const name = cleanName(o.name);
      if (name === null || [...name].length > 20) return null;
      return { k: "look", cid, sign: o.sign, awning: o.awning, name };
    }
    default:
      return null;
  }
}

/**
 * An `io.kosmo_kiosk.act` event from the room. Unknown or malformed commands are dropped, more than
 * 8 commands are cut to 8; an act without any valid command, with a wrong `v` or over 4 KB is null.
 */
export function parseAct(ev: { event_id?: unknown; sender?: unknown; origin_server_ts?: unknown; content?: unknown }): ActEv | null {
  if (!isStr(ev.event_id, 300) || !isMxid(ev.sender) || !isInt(ev.origin_server_ts, 0, 9e15)) return null;
  const c = ev.content;
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  let size = 0;
  try {
    size = JSON.stringify(c).length;
  } catch {
    return null;
  }
  if (size > ACT_MAX_BYTES) return null;
  const o = c as Record<string, unknown>;
  if (o.v !== 1 || !isInt(o.season, 1, 9999) || !Array.isArray(o.cmds) || o.cmds.length < 1) return null;
  if (o.to !== undefined && !isMxid(o.to)) return null;
  const cmds: Cmd[] = [];
  for (const r of o.cmds.slice(0, C.MAX_CMDS)) {
    const cmd = parseCmd(r);
    if (cmd) cmds.push(cmd);
  }
  if (!cmds.length) return null;
  const out: ActEv = { id: ev.event_id, sender: ev.sender, ts: ev.origin_server_ts, season: o.season, cmds };
  if (typeof o.to === "string") out.to = o.to;
  return out;
}

/** content for sending an act (the inverse of parseAct) */
export function actContent(season: number, cmds: Cmd[], helpTargets: string[] = []): { v: 1; season: number; to?: string; cmds: Cmd[] } {
  const others = new Set<string>(helpTargets);
  for (const c of cmds) if (c.k === "gift") others.add(c.to);
  const out: { v: 1; season: number; to?: string; cmds: Cmd[] } = { v: 1, season, cmds: cmds.slice(0, C.MAX_CMDS) };
  if (others.size === 1) out.to = [...others][0]!;
  return out;
}

export function parseSeasonEv(ev: { event_id?: unknown; sender?: unknown; origin_server_ts?: unknown; content?: unknown }) {
  if (!isStr(ev.event_id, 300) || !isMxid(ev.sender) || !isInt(ev.origin_server_ts, 0, 9e15)) return null;
  const c = ev.content as Record<string, unknown> | null;
  if (!c || typeof c !== "object" || c.v !== 1 || !isInt(c.n, 1, 9999)) return null;
  return { id: ev.event_id, sender: ev.sender, ts: ev.origin_server_ts, n: c.n };
}
