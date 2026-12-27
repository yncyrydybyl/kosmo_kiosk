/**
 * Randomness. The sim never calls Math.random: every random choice is a pure function of the
 * season seed and a few integers or tags (`rngAt`), or comes from a mulberry32 stream kept in plain
 * state (`createRng`, for bots, tools and tests).
 */
import { fnv1a } from "./hash";

/** Murmur3 finaliser: spreads close seeds (1, 2, 3) into unrelated values. */
export function mixSeed(x: number): number {
  let h = x >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** A uint32 that depends only on the seed and the parts (numbers or strings). */
export function rngAt(seed: number, ...parts: (number | string)[]): number {
  let h = mixSeed(seed ^ 0x9e3779b9);
  for (const p of parts) {
    const v = typeof p === "number" ? p >>> 0 : fnv1a(p);
    h = mixSeed((h ^ v) + 0x6d2b79f5 + (h << 6));
  }
  return h >>> 0;
}

export interface Rng {
  /** uint32 */
  next(): number;
  /** integer in [0, n) */
  int(n: number): number;
  state(): number;
}

/** mulberry32 stream */
export function createRng(seed: number): Rng {
  let a = mixSeed(seed) >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
  return { next, int: (n: number) => (n <= 0 ? 0 : next() % n), state: () => a };
}
