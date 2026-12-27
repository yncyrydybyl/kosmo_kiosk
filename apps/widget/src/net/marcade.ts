/**
 * Medals and progress for the Marcade app (marcade-cabinet docs/specs/marcade-app.md § Medals): the
 * game tells the host through two widget API actions, the host keeps them on the player's profile.
 * Other hosts (Element Web, the browser) do not know the actions; their refusal is ignored.
 *
 *   fromWidget io.marcade.medal    {id, name, icon}   → {earned: true when new}
 *   fromWidget io.marcade.progress {stars, level}     → {changed}
 *
 * The medals themselves are decided by the sim (`medalsEarned`, GAME.md §7); stars are today's
 * Shift Card tasks (0..3, the challenge chat card keeps only 0..3), level is the kiosk level.
 */
import { MEDALS, type MedalId } from "@kosmo/sim";
import { t } from "../i18n";
import type { Room } from "./room";

const sent = new Set<string>();

/** Tells a Marcade host about a medal (once per session; the host ignores repeats anyway) */
export function reportMedal(room: Pick<Room, "marcade">, id: MedalId): void {
  if (sent.has(id) || !room.marcade) return;
  const m = MEDALS.find((x) => x.id === id);
  if (!m) return;
  sent.add(id);
  void room.marcade("io.marcade.medal", { id, name: t(`medal.${id}`), icon: m.icon }).catch(() => undefined);
}

/** Tells a Marcade host today's stars (0..3) and the kiosk level (1..9999) */
export function reportProgress(room: Pick<Room, "marcade">, stars: number, level: number): void {
  if (!room.marcade) return;
  const s = Math.max(0, Math.min(3, Math.floor(stars)));
  const l = Math.max(1, Math.min(9999, Math.floor(level)));
  void room.marcade("io.marcade.progress", { stars: s, level: l }).catch(() => undefined);
}

/** test hook: forget what was reported this session */
export function resetReported() {
  sent.clear();
}
