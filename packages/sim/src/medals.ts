/** Medals (GAME.md §7) and the Marcade progress report. Pure functions of the folded room. */
import { kioskLevel } from "./economy";
import { seasonEnd, utcDay } from "./season";
import { shiftStars } from "./shift";
import type { Room } from "./types";

export const MEDALS = [
  { id: "open_all_night", icon: "🏪" },
  { id: "happy_crowd", icon: "🥳" },
  { id: "just_in_time", icon: "🛵" },
  { id: "good_neighbour", icon: "🤝" },
  { id: "gift_basket", icon: "🎁" },
  { id: "big_order_crew", icon: "🚚" },
  { id: "moon_flags", icon: "🌙" },
  { id: "mad_chef", icon: "🧪" },
  { id: "regulars_table", icon: "☕" },
  { id: "jingle_master", icon: "🎶" },
  { id: "vending_legend", icon: "🏆" },
] as const;
export type MedalId = (typeof MEDALS)[number]["id"];

export function medalsEarned(room: Room, mxid: string): MedalId[] {
  const p = room.players[mxid];
  if (!p) return [];
  const s = p.stats;
  const out: MedalId[] = [];
  if (p.bld.well >= 1 && p.bld.wheel >= 1) out.push("open_all_night");
  if (s.fullServes >= 1) out.push("happy_crowd");
  if (s.justInTime >= 1) out.push("just_in_time");
  if (s.helpsAtOthers >= 5) out.push("good_neighbour");
  if (s.giftsLanded >= 10) out.push("gift_basket");
  if (s.ordersBig >= 1) out.push("big_order_crew");
  if (p.moons.length >= 3) out.push("moon_flags");
  if (s.recipeLevels >= 5) out.push("mad_chef");
  if (s.regularsTotal >= 100) out.push("regulars_table");
  if (s.jingleCalm >= 1) out.push("jingle_master");
  const done = room.machine.stage >= 5 && (room.machine.stageAt[4] ?? seasonEnd(room.season)) < seasonEnd(room.season);
  if (done && s.lastStage >= 5) out.push("vending_legend");
  return out;
}

/** io.marcade.progress {stars, level} */
export function progressOf(room: Room, mxid: string, now: number): { stars: number; level: number } {
  const p = room.players[mxid];
  if (!p) return { stars: 0, level: 1 };
  return { stars: shiftStars(p, utcDay(now)), level: kioskLevel(p) };
}
