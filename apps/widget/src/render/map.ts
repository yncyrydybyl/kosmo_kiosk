/**
 * The map (Canvas 2D in the Map tab): the 1000 x 1000 season map with the 12 moons (8 claimable, 4
 * far order moons on the rim), every pocket planet, the Vending Machine depot in the middle, trips
 * in flight as dotted lines with a moving vehicle, crowds heading to a kiosk, and from day 14 the
 * Grand Glutton peeking over the edge.
 */
import { DEPOT, type Moon, type Pos } from "@kosmo/sim";
import { FUR, GOLD, INK, MINT, PAPER, PINK, SIGN_COLORS, machineIcon, moonIcon, nomlingIcon, vehicleIcon } from "../art/draw";

export interface MapData {
  moons: Moon[];
  owner: (string | null)[];
  homes: { m: string; pos: Pos; name: string; me: boolean; sign: number }[];
  trips: { from: Pos; to: Pos; k: number; veh: "zip" | "truck" | "barge"; mine: boolean }[];
  crowds: { to: Pos; k: number; n: number }[];
  stage: number;
  /** 0 (far) .. 1 (here): the Glutton's approach from day 14 */
  glutton: number;
  selected: number;
  ownerName: (m: string) => string;
}

const imgs = new Map<string, HTMLImageElement>();
function img(src: string, redraw: () => void): HTMLImageElement {
  let i = imgs.get(src);
  if (!i) {
    i = new Image();
    i.onload = redraw;
    i.src = src;
    imgs.set(src, i);
  }
  return i;
}

export class MapView {
  private box = { x: 0, y: 0, s: 1 };
  private data: MapData | null = null;
  constructor(private cv: HTMLCanvasElement) {}

  private toPx(p: Pos) {
    return { x: this.box.x + (p.x / 1000) * this.box.s, y: this.box.y + (p.y / 1000) * this.box.s };
  }

  draw(d: MapData) {
    this.data = d;
    const cv = this.cv;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = cv.clientWidth || 300, h = cv.clientHeight || 300;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    const g = cv.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = Math.min(w, h) - 16;
    this.box = { x: (w - s) / 2, y: (h - s) / 2, s };
    const re = () => this.data && this.draw(this.data);
    g.clearRect(0, 0, w, h);
    // night sky
    const grd = g.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, Math.max(w, h) * 0.7);
    grd.addColorStop(0, "#34386f");
    grd.addColorStop(1, "#1c1e44");
    g.fillStyle = grd;
    g.beginPath();
    g.roundRect(0, 0, w, h, 14);
    g.fill();
    for (let i = 0; i < 70; i++) {
      const hh = (i * 2654435761) >>> 0;
      g.fillStyle = `rgba(255,248,214,${0.2 + ((hh >>> 3) % 50) / 100})`;
      g.fillRect((hh % 1000) / 1000 * w, ((hh >>> 10) % 1000) / 1000 * h, 1.6, 1.6);
    }
    // the Grand Glutton peeking over the bottom edge
    if (d.glutton > 0) {
      const r = s * 0.5;
      const gy = h + r * (1.05 - 0.5 * d.glutton);
      g.save();
      g.globalAlpha = 0.85;
      const gi = img(nomlingIcon(3, "hungry"), re);
      if (gi.complete) g.drawImage(gi, w / 2 - r, gy - r * 1.2, r * 2, r * 2);
      g.restore();
    }
    const unit = s / 1000;
    // trips
    g.setLineDash([4, 5]);
    g.lineWidth = 1.6;
    for (const tr of d.trips) {
      const a = this.toPx(tr.from), b = this.toPx(tr.to);
      g.strokeStyle = tr.mine ? MINT : "rgba(255,244,227,.45)";
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
    }
    g.setLineDash([]);
    for (const tr of d.trips) {
      const a = this.toPx(tr.from), b = this.toPx(tr.to);
      const x = a.x + (b.x - a.x) * tr.k, y = a.y + (b.y - a.y) * tr.k;
      const vi = img(vehicleIcon(tr.veh), re);
      const sz = Math.max(14, 34 * unit);
      if (vi.complete) g.drawImage(vi, x - sz / 2, y - sz / 2, sz, sz);
    }
    // depot (the Vending Machine)
    const dp = this.toPx(DEPOT);
    const mi = img(machineIcon(d.stage), re);
    const ms = Math.max(30, 80 * unit);
    if (mi.complete) g.drawImage(mi, dp.x - ms / 2, dp.y - ms / 2, ms, ms);
    // moons
    d.moons.forEach((m) => {
      const p = this.toPx(m.pos);
      const sz = Math.max(26, (m.order ? 70 : 60) * unit);
      if (m.i === d.selected) {
        g.beginPath();
        g.arc(p.x, p.y, sz * 0.62, 0, Math.PI * 2);
        g.strokeStyle = GOLD;
        g.lineWidth = 3;
        g.stroke();
      }
      const mi2 = img(moonIcon(m.look, m.order), re);
      if (mi2.complete) g.drawImage(mi2, p.x - sz / 2, p.y - sz / 2, sz, sz);
      const own = d.owner[m.i];
      if (own) {
        g.fillStyle = PINK;
        g.strokeStyle = INK;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(p.x + sz * 0.25, p.y - sz * 0.55);
        g.lineTo(p.x + sz * 0.25, p.y - sz * 0.95);
        g.lineTo(p.x + sz * 0.55, p.y - sz * 0.82);
        g.lineTo(p.x + sz * 0.25, p.y - sz * 0.7);
        g.fill();
        g.stroke();
      }
    });
    // pocket planets
    for (const hm of d.homes) {
      const p = this.toPx(hm.pos);
      const r = Math.max(9, 22 * unit);
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fillStyle = "#8f7bd8";
      g.fill();
      g.lineWidth = hm.me ? 3 : 2;
      g.strokeStyle = hm.me ? GOLD : INK;
      g.stroke();
      g.fillStyle = SIGN_COLORS[hm.sign % 8]!;
      g.fillRect(p.x - r * 0.5, p.y - r * 1.2, r, r * 0.5);
      g.font = `600 ${Math.max(11, 13)}px Nunito, sans-serif`;
      g.textAlign = "center";
      g.fillStyle = PAPER;
      g.strokeStyle = INK;
      g.lineWidth = 3;
      g.strokeText(hm.name, p.x, p.y + r + 13);
      g.fillText(hm.name, p.x, p.y + r + 13);
    }
    // crowds on their way
    for (const c of d.crowds) {
      const p = this.toPx(c.to);
      const from = { x: p.x + (p.x < w / 2 ? -1 : 1) * s * 0.3, y: p.y - s * 0.25 };
      const x = from.x + (p.x - from.x) * c.k, y = from.y + (p.y - from.y) * c.k;
      const ni = img(nomlingIcon(c.n % FUR.length, "hungry"), re);
      const sz = Math.max(18, 40 * unit);
      if (ni.complete) for (let i = 0; i < 3; i++) g.drawImage(ni, x - sz / 2 + i * sz * 0.35, y - sz / 2 + (i % 2) * sz * 0.2, sz, sz);
    }
  }

  /** the moon under a click (css px), or -1 */
  hit(clientX: number, clientY: number): number {
    const d = this.data;
    if (!d) return -1;
    const r = this.cv.getBoundingClientRect();
    const x = clientX - r.left, y = clientY - r.top;
    let best = -1, bd = Infinity;
    for (const m of d.moons) {
      const p = this.toPx(m.pos);
      const dd = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (dd < bd) {
        bd = dd;
        best = m.i;
      }
    }
    return bd < 40 * 40 ? best : -1;
  }
}
