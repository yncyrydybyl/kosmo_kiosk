/**
 * "Now" for the widget. The fold never reads the clock: the store asks `now()` which time to fold up
 * to. `&clock=+72h` (or -30m, +90s, +2d) shifts it for local tests of swarms and the season end.
 */
let offset = 0;

/** parse a shift like "+72h", "-30m", "90s", "2d" into ms (0 when malformed) */
export function parseShift(s: string | null): number {
  const m = /^([+-]?)(\d{1,6})(ms|s|m|h|d)?$/.exec((s ?? "").trim());
  if (!m) return 0;
  const n = Number(m[2]) * ({ ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[(m[3] ?? "h") as "ms"]);
  return m[1] === "-" ? -n : n;
}

export function initClock(q: URLSearchParams) {
  offset = parseShift(q.get("clock"));
}

export const clockOffset = () => offset;
export const now = () => Date.now() + offset;
