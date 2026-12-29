/**
 * m.room.power_levels (read only by default): may this user send a given state event?
 * Lets the store pick state or the timeline fallback for checkpoints up front, instead of a 403
 * on the first save of every session.
 *
 * Room version 12 (MSC4289, also the experimental org.matrix.hydra.11): the sender of m.room.create
 * and its `additional_creators` have infinite power and are not listed in power_levels.users, so
 * without m.room.create they would wrongly count as users_default (often 0).
 */
export type PowerLevels = Record<string, unknown>;

const int = (x: unknown, d: number) => (typeof x === "number" && Number.isFinite(x) ? x : d);

/** Does this room version give the creators infinite power (MSC4289)? */
export function creatorsRule(roomVersion: string): boolean {
  if (roomVersion === "org.matrix.hydra.11") return true;
  // spec versions are plain numbers; unknown custom versions keep the old rule
  return /^\d+$/.test(roomVersion) && Number(roomVersion) >= 12;
}

/**
 * The users with infinite power from an m.room.create event (sender + additional_creators), or []
 * when the room version does not use that rule or the event is unknown.
 */
export function creatorsOf(create: { sender: string; content: Record<string, unknown> } | null): string[] {
  if (!create) return [];
  const v = create.content.room_version;
  if (!creatorsRule(typeof v === "string" ? v : "1")) return [];
  const extra = Array.isArray(create.content.additional_creators) ? create.content.additional_creators.filter((u): u is string => typeof u === "string") : [];
  return [...new Set([create.sender, ...extra])];
}

export function userLevel(pl: PowerLevels, uid: string, creators: readonly string[] = []): number {
  if (creators.includes(uid)) return Infinity;
  const users = (pl.users && typeof pl.users === "object" ? pl.users : {}) as Record<string, unknown>;
  return int(users[uid], int(pl.users_default, 0));
}

/** Level needed to send a state event of `type` (spec default for state_default is 50). */
export function stateLevel(pl: PowerLevels, type: string): number {
  const events = (pl.events && typeof pl.events === "object" ? pl.events : {}) as Record<string, unknown>;
  return int(events[type], int(pl.state_default, 50));
}

/** null = unknown (no power levels read): try and see. A creator of a v12 room may always. */
export function canSendState(pl: PowerLevels | null, uid: string, type: string, creators: readonly string[] = []): boolean | null {
  if (creators.includes(uid)) return true;
  if (!pl) return null;
  return userLevel(pl, uid, creators) >= stateLevel(pl, type);
}

/**
 * The new power levels content that lets every member (level 0) save `type` as state, or null
 * when that is already the case. Only offered to users who may change the power levels.
 */
export function openStateFor(pl: PowerLevels, type: string): PowerLevels | null {
  if (stateLevel(pl, type) <= 0) return null;
  const events = (pl.events && typeof pl.events === "object" ? pl.events : {}) as Record<string, unknown>;
  return { ...pl, events: { ...events, [type]: 0 } };
}
