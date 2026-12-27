/**
 * hello + digest timing (GAME.md §6): who answers a hello, and when. Peers are ranked by a hash of
 * (hello id, mxid), so a different peer goes first for every hello and nobody is always the one who
 * pays. Rank 0..4 answer after `500 + rank * 2500 + jitter` ms, the rest stay quiet; a digest from
 * somebody else cancels the wait.
 */
import { fnv1a, responderDelay } from "@kosmo/sim";

export const HELLO_EVERY = 20_000;
export const DIGEST_EVERY = 10_000;
/** a new member gets a digest only when we have been up this long (not on our own first load) */
export const JOIN_GRACE = 8_000;
/** peers that count for the election: seen acting in this window */
export const PEER_WINDOW = 3 * 86_400_000;

/** rank of `me` among `peers` (me included) for the hello `re` */
export function responderRank(re: string, me: string, peers: string[]): number {
  const all = [...new Set([...peers, me])];
  const key = (m: string) => fnv1a(re + "|" + m);
  all.sort((a, b) => key(a) - key(b) || (a < b ? -1 : a > b ? 1 : 0));
  return all.indexOf(me);
}

/** delay before answering (ms), or null: leave it to better placed peers */
export function answerDelay(re: string, me: string, peers: string[], jitter: number): number | null {
  return responderDelay(responderRank(re, me, peers), Math.floor(Math.abs(jitter)));
}
