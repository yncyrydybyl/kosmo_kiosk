/**
 * Time-warp season simulator for the balance lab and the pinned balance tests: N bot players visit
 * the room a few times per day at seeded times; each visit folds to "now", asks the bot for
 * commands and sends them as one act. Uses the real fold and the real bots.
 */
import { botCmds, DEFAULT_STYLE, type BotStyle } from "./bots";
import { C } from "./content";
import { kioskLevel } from "./economy";
import { Folder } from "./fold";
import { idiv } from "./math";
import { createRng } from "./rng";
import { seasonSeed } from "./season";
import type { ActEv, Cmd, Room, SeasonInfo, SwarmLog } from "./types";

export interface LabOptions {
  players: number;
  /** visits per day per player */
  rhythm: number | number[];
  seed: number;
  days?: number;
  style?: BotStyle | BotStyle[];
  /** keep every act (for replay tests) */
  keepActs?: boolean;
}

export interface LabResult {
  season: SeasonInfo;
  room: Room;
  acts: ActEv[];
  /** completion time of each machine stage in hours after season start */
  stageHours: number[];
  finished: boolean;
  swarms: { k: number; target: string; n: number; result: SwarmLog }[];
  /** kiosk level per player at the end of day 7 */
  levelDay7: Record<string, number>;
  firstSession: { buildsDone: number; practiceServed: number; practiceN: number };
  rejected: number;
}

export const LAB_START = 1_767_225_600_000; // 2026-01-01T00:00:00Z

export function labSeason(seed: number): SeasonInfo {
  const id = "$season-" + seed;
  return { n: 1, id, seed: seasonSeed(id), start: LAB_START + (seed % 24) * C.HOUR };
}

export const labName = (i: number) => "@bot" + String(i + 1).padStart(2, "0") + ":lab";

export function simulateSeason(o: LabOptions): LabResult {
  const season = labSeason(o.seed);
  const days = o.days ?? C.SEASON_DAYS;
  const rng = createRng(o.seed * 7919 + 17);
  const names = Array.from({ length: o.players }, (_, i) => labName(i));
  const visits: { t: number; who: number }[] = [];
  names.forEach((_, i) => {
    const rhythm = Array.isArray(o.rhythm) ? o.rhythm[i % o.rhythm.length]! : o.rhythm;
    const t0 = season.start + 5 * C.MIN + i * 7 * C.MIN + rng.int(30 * C.MIN);
    // the first session: about five minutes of tapping
    for (const s of [0, 40, 80, 150, 230, 290]) visits.push({ t: t0 + s * C.SEC, who: i });
    for (let d = 0; d < days; d++) {
      for (let v = 0; v < rhythm; v++) {
        const slot = idiv(14 * C.HOUR, rhythm);
        const t = season.start + d * C.DAY + 8 * C.HOUR + v * slot + rng.int(slot);
        if (t > t0 + 6 * C.MIN) visits.push({ t, who: i });
      }
    }
  });
  visits.sort((a, b) => a.t - b.t || a.who - b.who);

  const f = new Folder(season);
  const acts: ActEv[] = [];
  const seen = new Map<number, LabResult["swarms"][number]>();
  const levelDay7: Record<string, number> = {};
  let counter = 0;
  let firstSession = { buildsDone: 0, practiceServed: 0, practiceN: 0 };
  const day7 = season.start + 7 * C.DAY;
  let day7Done = false;
  const collect = (room: Room) => {
    for (const s of room.swarms) if (s.result && !seen.has(s.k)) seen.set(s.k, { k: s.k, target: s.target, n: s.n, result: s.result });
  };
  for (const v of visits) {
    if (v.t >= season.start + days * C.DAY) break;
    if (!day7Done && v.t > day7) {
      const r = f.runTo(day7);
      collect(r);
      for (const m of names) levelDay7[m] = r.players[m] ? kioskLevel(r.players[m]!) : 1;
      day7Done = true;
    }
    const room = f.runTo(v.t);
    collect(room);
    const me = names[v.who]!;
    const style = Array.isArray(o.style) ? o.style[v.who % o.style.length]! : o.style ?? DEFAULT_STYLE;
    const cmds = botCmds(room, me, v.t, style);
    if (!cmds.length) continue;
    counter++;
    const ev: ActEv = {
      id: "$a" + String(counter).padStart(6, "0"),
      sender: me,
      ts: v.t,
      season: 1,
      cmds: cmds.map((c, i) => ({ ...c, cid: "lab" + v.who + ":" + counter + ":" + i }) as Cmd),
    };
    if (o.keepActs) acts.push(ev);
    f.push(ev);
    f.runTo(v.t);
    if (v.who === 0 && v.t - season.start < 40 * C.MIN && !firstSession.practiceN) {
      const p = f.room.players[me];
      if (p?.practice) firstSession = { buildsDone: p.bld.well + p.bld.wheel + p.bld.quarry, practiceServed: p.practice.served, practiceN: p.practice.n };
    }
  }
  const end = season.start + days * C.DAY;
  const room = f.runTo(end);
  collect(room);
  const first = room.players[names[0]!];
  if (first && !firstSession.practiceN && first.practice) firstSession = { buildsDone: 0, practiceServed: first.practice.served, practiceN: first.practice.n };
  // builds done within the first 5 minutes of player 1
  return {
    season,
    room,
    acts,
    stageHours: room.machine.stageAt.map((t) => idiv(t - season.start, C.HOUR)),
    finished: room.machine.stage >= 5,
    swarms: [...seen.values()].sort((a, b) => a.k - b.k),
    levelDay7,
    firstSession,
    rejected: room.rejected.length,
  };
}
