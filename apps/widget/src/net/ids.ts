/**
 * Command ids (`cid`): `<deviceRand8>:<counter>` from a counter persisted per device, so ids stay
 * unique across reloads and rooms (exactly-once, playbook B4 S3). At most 24 characters.
 */
export const CID_DEV = "kosmo.cid.dev";
export const CID_N = "kosmo.cid.n";

const ALPHA = "abcdefghijklmnopqrstuvwxyz0123456789";

export class CidSource {
  private dev: string;
  private n: number;
  constructor(private store: Storage, rand: () => number = Math.random) {
    let d = "";
    try {
      d = store.getItem(CID_DEV) ?? "";
    } catch {
      /* blocked storage: memory only */
    }
    if (!/^[a-z0-9]{8}$/.test(d)) {
      d = "";
      for (let i = 0; i < 8; i++) d += ALPHA[Math.floor(rand() * ALPHA.length) % ALPHA.length];
      this.put(CID_DEV, d);
    }
    this.dev = d;
    let n = 0;
    try {
      n = Number(store.getItem(CID_N) ?? "0");
    } catch {
      n = 0;
    }
    this.n = Number.isSafeInteger(n) && n >= 0 ? n : 0;
  }
  private put(k: string, v: string) {
    try {
      this.store.setItem(k, v);
    } catch {
      /* memory only */
    }
  }
  next(): string {
    this.n += 1;
    this.put(CID_N, String(this.n));
    return `${this.dev}:${this.n.toString(36)}`;
  }
}
