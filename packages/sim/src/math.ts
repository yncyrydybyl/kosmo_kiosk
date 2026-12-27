/**
 * Integer helpers. This is the ONLY file in the sim that may use the `/` operator or Math.floor:
 * every other file divides through `idiv`, so no float ever enters the game state.
 */

/** floor(a / b) for integers, exact even near 2^53 (b > 0). */
export function idiv(a: number, b: number): number {
  let q = Math.floor(a / b);
  if (q * b > a) q -= 1;
  else if ((q + 1) * b <= a) q += 1;
  return q;
}

/** a mod b in [0, b) for integers (b > 0). */
export function imod(a: number, b: number): number {
  return a - idiv(a, b) * b;
}

/** floor(sqrt(n)) for a non-negative integer, by Newton's method on integers. */
export function isqrt(n: number): number {
  if (n < 2) return n < 0 ? 0 : n;
  let x = n;
  let y = idiv(x + 1, 2);
  while (y < x) {
    x = y;
    y = idiv(x + idiv(n, x), 2);
  }
  return x;
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Integer percentage: v * pct / 100, floored. */
export const pct = (v: number, p: number) => idiv(v * p, 100);

/**
 * Split `total` into integer shares proportional to `weights` (largest remainder method).
 * Ties in the remainder go to the smaller key (keys compared as strings), so the split is the same
 * on every client whatever order the weights were collected in.
 */
export function splitLargestRemainder(total: number, weights: Record<string, number>): Record<string, number> {
  const keys = Object.keys(weights).filter((k) => (weights[k] ?? 0) > 0).sort();
  const out: Record<string, number> = {};
  const sum = keys.reduce((a, k) => a + (weights[k] ?? 0), 0);
  if (sum <= 0 || total <= 0) {
    for (const k of keys) out[k] = 0;
    return out;
  }
  let given = 0;
  const rem: { k: string; r: number }[] = [];
  for (const k of keys) {
    const w = weights[k] ?? 0;
    const q = idiv(total * w, sum);
    out[k] = q;
    given += q;
    rem.push({ k, r: total * w - q * sum });
  }
  rem.sort((a, b) => (b.r !== a.r ? b.r - a.r : a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  for (let i = 0; given < total && i < rem.length; i++, given++) out[rem[i]!.k]! += 1;
  return out;
}
