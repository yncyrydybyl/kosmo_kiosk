/**
 * hello + digest (as in Sorting Socks): a newcomer or a reloaded client says hello; up to five
 * players answer after a ranked delay with a digest of what they know (checkpoints of every kiosk and
 * recent acts). Merging is add-only, so a short digest never removes anything.
 */
import { newerCheckpoint, parseCheckpoint } from "./checkpoint";
import { parseAct, parseSeasonEv } from "./cmd";
import type { Checkpoint } from "./types";

export const DIGEST_MAX_BYTES = 60_000;
export const DIGEST_MAX_KIOSKS = 60;
export const DIGEST_MAX_ACTS = 400;

export interface RawEv {
  event_id: string;
  sender: string;
  origin_server_ts: number;
  content: Record<string, unknown>;
}

export interface Digest {
  v: 1;
  re?: string;
  season: number;
  seasonEv: RawEv | null;
  kiosks: Record<string, Checkpoint>;
  acts: RawEv[];
}

const size = (v: unknown) => JSON.stringify(v).length;

/**
 * Build a digest under the byte limit: checkpoints first (newest first), then acts newest first.
 * `prefer` puts acts that must not be lost (open orders, claims in flight) in front.
 */
export function buildDigest(season: number, seasonEv: RawEv | null, kiosks: Record<string, Checkpoint>, acts: RawEv[], re?: string, prefer?: (e: RawEv) => boolean): Digest {
  const d: Digest = { v: 1, season, seasonEv, kiosks: {}, acts: [] };
  if (re) d.re = re;
  let bytes = size(d);
  const cps = Object.entries(kiosks).sort((a, b) => b[1].at - a[1].at).slice(0, DIGEST_MAX_KIOSKS);
  for (const [m, cp] of cps) {
    const s = size(cp) + m.length + 6;
    if (bytes + s > DIGEST_MAX_BYTES) continue;
    d.kiosks[m] = cp;
    bytes += s;
  }
  const mine = acts.filter((a) => (a.content as { season?: unknown }).season === season);
  const ordered = mine.slice().sort((a, b) => {
    const pa = prefer?.(a) ? 1 : 0;
    const pb = prefer?.(b) ? 1 : 0;
    return pa !== pb ? pb - pa : b.origin_server_ts - a.origin_server_ts;
  });
  for (const a of ordered) {
    if (d.acts.length >= DIGEST_MAX_ACTS) break;
    const s = size(a) + 1;
    if (bytes + s > DIGEST_MAX_BYTES) continue;
    d.acts.push(a);
    bytes += s;
  }
  return d;
}

export function parseDigest(raw: unknown): Digest | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  let bytes = 0;
  try {
    bytes = size(raw);
  } catch {
    return null;
  }
  if (bytes > DIGEST_MAX_BYTES + 4096) return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1 || !Number.isInteger(o.season) || (o.season as number) < 1 || (o.season as number) > 9999) return null;
  if (o.re !== undefined && (typeof o.re !== "string" || o.re.length > 300)) return null;
  const season = o.season as number;
  let seasonEv: RawEv | null = null;
  if (o.seasonEv !== null && o.seasonEv !== undefined) {
    if (!parseSeasonEv(o.seasonEv as RawEv)) return null;
    seasonEv = o.seasonEv as RawEv;
  }
  if (!o.kiosks || typeof o.kiosks !== "object" || Array.isArray(o.kiosks)) return null;
  const kiosks: Record<string, Checkpoint> = {};
  const ks = Object.entries(o.kiosks as Record<string, unknown>);
  if (ks.length > DIGEST_MAX_KIOSKS) return null;
  for (const [m, v] of ks) {
    const cp = parseCheckpoint(v, season);
    if (cp && m.startsWith("@")) kiosks[m] = cp;
  }
  if (!Array.isArray(o.acts) || o.acts.length > DIGEST_MAX_ACTS) return null;
  const acts: RawEv[] = [];
  for (const a of o.acts) if (a && typeof a === "object" && parseAct(a as RawEv)) acts.push(a as RawEv);
  const d: Digest = { v: 1, season, seasonEv, kiosks, acts };
  if (typeof o.re === "string") d.re = o.re;
  return d;
}

/** add-only merge of known acts and checkpoints */
export function mergeInto(acts: Map<string, RawEv>, kiosks: Record<string, Checkpoint>, d: Digest): { newActs: number; newKiosks: number } {
  let newActs = 0;
  let newKiosks = 0;
  for (const a of d.acts) {
    if (acts.has(a.event_id)) continue;
    acts.set(a.event_id, a);
    newActs++;
  }
  for (const [m, cp] of Object.entries(d.kiosks)) {
    const was = kiosks[m];
    const win = newerCheckpoint(was, cp)!;
    if (win !== was) {
      kiosks[m] = win;
      newKiosks++;
    }
  }
  return { newActs, newKiosks };
}

/** who answers a hello first: rank 0..4 by a hash of (hello id, mxid); delay 500 + rank * 2500 + jitter */
export function responderDelay(rank: number, jitter: number): number | null {
  if (rank < 0 || rank > 4) return null;
  return 500 + rank * 2500 + (jitter % 700);
}
