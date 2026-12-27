/**
 * The planet scene (PixiJS v8): your pocket planet, a squishy ball with a face, your kiosk on top
 * (neon sign with your name, striped awning, the stock you can see through the window), the hamster
 * in its wheel, vehicles parked around, Nomlings drifting in when a crowd is near, a countdown
 * bubble, and effects for what the sim decided (diff fx): pops, landings, served and nibbled crowds,
 * machine stages. The renderer never decides anything; it shows the store's state.
 *
 * Motion: tweens move things, damped springs add character (squash K≈380, tilt K≈260, damping
 * ratio ≈0.3), springs run in two half steps. Idle life is rare (a blink, the hamster runs faster
 * when power is short, the sign flickers now and then). Reduced motion stops idle life and wobble
 * and cuts every tween to 60 ms or less.
 */
import "pixi.js/unsafe-eval";
import { Application, Container, Graphics, Sprite, Text, Texture } from "pixi.js";
import type { Fleet, VehId } from "@kosmo/sim";
import {
  FACES, FUR, GOLD, INK, MINT, PINK, SIGN_COLORS, canvas, crate, crumb, hamster, hamsterWheel, kiosk, nomlingBody, nomlingFace,
  planetBody, planetFace, sparkle, vehicle, type Face,
} from "../art/draw";
import { sfx } from "../audio/engine";
import { motion } from "../ui/motion";

export interface Incoming {
  /** how many Nomlings */
  n: number;
  /** arrival time */
  at: number;
  /** when they first appear */
  from: number;
  practice: boolean;
}

export interface SceneState {
  now: number;
  name: string;
  sign: number;
  awning: number;
  /** 0..1 stock fill of Fizz and Crumbs */
  fizz: number;
  crumbs: number;
  /** 0..100 power (mines run at this per mille / 10) */
  power: number;
  wheelLevel: number;
  home: Fleet;
  incoming: Incoming | null;
  /** a hint shown in the bubble when no crowd is coming (e.g. "Open your kiosk") */
  idle?: string;
}

export type SceneFx =
  | { k: "pop"; level: number }
  | { k: "land" }
  | { k: "served"; served: number; unserved: number; full: boolean }
  | { k: "stage"; stage: number }
  | { k: "moon" };

type Tw = { t0: number; dur: number; step: (k: number) => void; done?: () => void; ease: (k: number) => number; owner?: Container };
const easeOut = (k: number) => 1 - (1 - k) ** 3;
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
const easeBack = (k: number) => {
  const c1 = 1.5, c3 = c1 + 1;
  return 1 + c3 * (k - 1) ** 3 + c1 * (k - 1) ** 2;
};
const easeIn = (k: number) => k * k;
const SQ_K = 380, SQ_D = 2 * 0.3 * Math.sqrt(380);
const TL_K = 260, TL_D = 2 * 0.28 * Math.sqrt(260);
const PLANET_HUE = "#8f7bd8";
const VEH_SLOTS: Record<VehId, number> = { zip: 9, truck: 4, barge: 4, drone: 3 };

/** a body with a squash and a tilt spring */
interface Springy {
  q: number;
  vq: number;
  r: number;
  vr: number;
}
const spring = (): Springy => ({ q: 0, vq: 0, r: 0, vr: 0 });
function stepSpring(s: Springy, dt: number) {
  for (let i = 0; i < 2; i++) {
    const h = dt / 2;
    s.vq += (-SQ_K * s.q - SQ_D * s.vq) * h;
    s.q += s.vq * h;
    s.vr += (-TL_K * s.r - TL_D * s.vr) * h;
    s.r += s.vr * h;
  }
}

interface Nom {
  root: Container;
  body: Sprite;
  face: Sprite;
  col: number;
  /** angle of its approach and its place at the kiosk */
  a: number;
  far: { x: number; y: number };
  near: { x: number; y: number };
  phase: number;
  blinkAt: number;
  mood: Face;
  leaving: number;
}

interface Particle {
  g: Container;
  x: number;
  y: number;
  vx: number;
  vy: number;
  vr: number;
  life: number;
  max: number;
  grav: number;
}

interface Parked {
  s: Sprite;
  v: VehId;
  slot: number;
  sp: Springy;
  bob: number;
  out: boolean;
}

export class Scene {
  app = new Application();
  private root = new Container();
  private sky = new Graphics();
  private stars = new Container();
  private planet = new Container();
  private planetSpr = new Sprite();
  private planetFace = new Sprite();
  private kioskC = new Container();
  private kioskSpr = new Sprite();
  private stock = new Graphics();
  private sign = new Text({ text: "", style: { fontFamily: "Fredoka, Nunito, sans-serif", fontWeight: "600", fontSize: 16, fill: PINK } });
  private wheelC = new Container();
  private wheelSpr = new Sprite();
  private hamsterSpr = new Sprite();
  private vehicles = new Container();
  private noms = new Container();
  private fx = new Container();
  private bubble = new Container();
  private bubbleBg = new Graphics();
  private bubbleIcon = new Sprite();
  private bubbleText = new Text({ text: "", style: { fontFamily: "Fredoka, Nunito, sans-serif", fontWeight: "600", fontSize: 15, fill: INK } });
  private tex = new Map<string, Texture>();
  private texPx = 0;
  private W = 380;
  private H = 260;
  private R = 80;
  private cx = 190;
  private cy = 170;
  private state: SceneState | null = null;
  private kioskSp = spring();
  private planetSp = spring();
  private nomList: Nom[] = [];
  private parked: Parked[] = [];
  private particles: Particle[] = [];
  private tweens: Tw[] = [];
  private starList: { s: Sprite; ph: number }[] = [];
  private wheelSpin = 0;
  private lastLook = "";
  private planetBlinkAt = 0;
  private signFlickerAt = 0;
  private servedUntil = 0;
  private ro: ResizeObserver | null = null;
  private ready = false;
  private lastT = performance.now();

  constructor(private host: HTMLElement) {}

  async init() {
    const r = this.host.getBoundingClientRect();
    this.W = Math.max(200, Math.round(r.width));
    this.H = Math.max(120, Math.round(r.height));
    await this.app.init({
      width: this.W,
      height: this.H,
      backgroundAlpha: 0,
      antialias: true,
      resolution: Math.min(devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    this.app.canvas.setAttribute("aria-hidden", "true");
    this.host.appendChild(this.app.canvas);
    this.app.stage.addChild(this.root);
    this.root.addChild(this.sky, this.stars, this.planet, this.wheelC, this.kioskC, this.vehicles, this.noms, this.fx, this.bubble);
    this.planet.addChild(this.planetSpr, this.planetFace);
    this.kioskC.addChild(this.kioskSpr, this.stock, this.sign);
    this.wheelC.addChild(this.wheelSpr, this.hamsterSpr);
    this.bubble.addChild(this.bubbleBg, this.bubbleIcon, this.bubbleText);
    this.bubbleIcon.anchor.set(0.5);
    for (const s of [this.planetSpr, this.planetFace, this.wheelSpr]) s.anchor.set(0.5);
    this.kioskSpr.anchor.set(0.5, 0.94);
    this.hamsterSpr.anchor.set(0.5, 0.9);
    this.sign.anchor.set(0.5);
    this.bubbleText.anchor.set(0.5);
    this.layout();
    this.app.ticker.add(() => {
      try {
        this.tick();
      } catch (e) {
        console.warn("[scene] tick", e); // keep the planet moving whatever one frame did
      }
    });
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.host);
    this.ready = true;
    if (this.state) this.update(this.state);
  }

  destroy() {
    this.ro?.disconnect();
    this.app.destroy(true, { children: true, texture: true });
  }

  private resize() {
    const r = this.host.getBoundingClientRect();
    const W = Math.max(200, Math.round(r.width));
    const H = Math.max(100, Math.round(r.height));
    if (W === this.W && H === this.H) return;
    this.W = W;
    this.H = H;
    this.app.renderer.resize(W, H);
    this.layout();
    if (this.state) this.update(this.state, true);
  }

  // ------------------------------------------------------------------ textures

  /** art drawn at the size it is shown (rounded up to 16 px), cached by key */
  private t(key: string, size: number, draw: (g: CanvasRenderingContext2D) => void): Texture {
    const res = this.app.renderer?.resolution ?? 1;
    const px = Math.max(16, Math.ceil((size * res) / 16) * 16);
    const k = `${key}@${px}`;
    let tx = this.tex.get(k);
    if (!tx) {
      const { c, g } = canvas(px);
      draw(g);
      tx = Texture.from(c);
      this.tex.set(k, tx);
    }
    return tx;
  }

  private layout() {
    const { W, H } = this;
    // a short band (Element's pinned drawer): a smaller planet, the kiosk stays readable
    // the kiosk, its sign and the bubble must fit above; the planet may sink below the bottom edge
    this.R = Math.max(26, Math.min(W * 0.28, H / 2.85));
    this.cx = W / 2;
    this.cy = Math.round(this.R * 2.38);
    const R = this.R;
    this.texPx = R;
    // sky: night gradient bands and stars
    this.sky.clear();
    const bands = ["#20224d", "#252860", "#2b2f63", "#34386f"];
    bands.forEach((c, i) => this.sky.rect(0, (H * i) / bands.length, W, H / bands.length + 1).fill(c));
    this.stars.removeChildren();
    this.starList = [];
    const n = Math.round((W * H) / 2600);
    for (let i = 0; i < n; i++) {
      const s = new Sprite(this.t("star", 10, (g) => sparkle(g, "#fff8d6")));
      s.anchor.set(0.5);
      const h = (i * 2654435761) >>> 0;
      s.x = (h % 1000) / 1000 * W;
      s.y = ((h >>> 10) % 1000) / 1000 * H * 0.8;
      const sc = 4 + ((h >>> 20) % 6);
      s.width = s.height = sc;
      s.alpha = 0.5;
      this.stars.addChild(s);
      this.starList.push({ s, ph: (h % 628) / 100 });
    }
    // planet
    const pd = R * 2;
    this.planetSpr.texture = this.t("planet", pd, (g) => planetBody(g, PLANET_HUE));
    this.planetSpr.width = this.planetSpr.height = pd;
    this.planet.x = this.cx;
    this.planet.y = this.cy;
    this.setPlanetFace(false);
    // kiosk on top
    const K = R * 1.25;
    this.kioskC.x = this.cx;
    this.kioskC.y = this.cy - R * 0.9;
    this.kioskSpr.width = this.kioskSpr.height = K;
    this.lastLook = "";
    // wheel beside it
    const wd = R * 0.62;
    this.wheelC.x = this.cx + R * 0.86;
    this.wheelC.y = this.cy - R * 0.62;
    this.wheelSpr.texture = this.t("wheel", wd, hamsterWheel);
    this.wheelSpr.width = this.wheelSpr.height = wd;
    this.hamsterSpr.texture = this.t("hamster", wd * 0.5, hamster);
    this.hamsterSpr.width = this.hamsterSpr.height = wd * 0.5;
    this.hamsterSpr.y = wd * 0.34;
    // vehicles and Nomlings are re-placed on the next update
    for (const p of this.parked) p.s.destroy();
    this.parked = [];
    for (const nm of this.nomList) nm.root.destroy({ children: true });
    this.nomList = [];
  }

  private setPlanetFace(blink: boolean) {
    const pd = this.R * 2;
    this.planetFace.texture = this.t(blink ? "pface1" : "pface0", pd, (g) => planetFace(g, blink));
    this.planetFace.width = this.planetFace.height = pd;
  }

  // ------------------------------------------------------------------ state

  update(s: SceneState, force = false) {
    this.state = s;
    if (!this.ready) return;
    const K = this.R * 1.25;
    const look = `${s.sign}:${s.awning}:${s.name}:${K}`;
    if (force || look !== this.lastLook) {
      this.lastLook = look;
      const col = SIGN_COLORS[s.sign % SIGN_COLORS.length]!;
      this.kioskSpr.texture = this.t(`kiosk${s.sign}:${s.awning}`, K, (g) => kiosk(g, col, s.awning));
      this.kioskSpr.width = this.kioskSpr.height = K;
      this.sign.text = s.name || "Kosmo";
      this.sign.style.fill = "#ffffff";
      this.sign.tint = col;
      this.sign.style.fontSize = Math.max(9, K * 0.13);
      this.sign.style.dropShadow = { color: col, blur: K * 0.04, distance: 0, alpha: 0.9, angle: 0 };
      const maxW = K * 0.52;
      this.sign.scale.set(1);
      if (this.sign.width > maxW) this.sign.scale.set(maxW / this.sign.width);
      this.sign.y = -K * 0.94 + K * 0.15 + K * 0.005;
    }
    this.drawStock(s, K);
    this.syncVehicles(s.home);
    this.syncNoms(s);
  }

  /** what is on the shelves, seen through the window */
  private drawStock(s: SceneState, K: number) {
    const g = this.stock;
    g.clear();
    const u = K / 100;
    const ox = -50 * u;
    const oy = -94 * u;
    const rows = [[52, 61], [63, 72], [74, 82]];
    const slots = 6;
    const fz = Math.round(s.fizz * slots * 1.5);
    const cr = Math.round(s.crumbs * slots * 1.5);
    let iF = 0;
    let iC = 0;
    rows.forEach(([top, bot], r) => {
      for (let i = 0; i < slots; i++) {
        const x = ox + (22 + i * 6.2) * u;
        const useF = (i + r) % 2 === 0 ? iF < fz : iC >= cr;
        if (useF && iF < fz) {
          iF++;
          g.roundRect(x, oy + (bot! - 7) * u, 3.6 * u, 6.4 * u, 1 * u).fill("#7fd3ff").stroke({ color: INK, width: 0.7 * u });
        } else if (iC < cr) {
          iC++;
          g.circle(x + 1.8 * u, oy + (bot! - 2.6) * u, 2.3 * u).fill(GOLD).stroke({ color: INK, width: 0.7 * u });
        }
      }
      void top;
    });
  }

  private vehiclePos(v: VehId, slot: number): { x: number; y: number; size: number } {
    const R = this.R;
    const size = R * (v === "zip" ? 0.32 : v === "drone" ? 0.3 : 0.42);
    if (v === "drone") return { x: this.cx - R * 0.35 + slot * R * 0.35, y: this.cy - R * 2.05, size };
    // around the planet surface: zips on the left, trucks and barges further round
    const base = v === "zip" ? -0.55 : v === "truck" ? 0.2 : 0.62;
    const stepA = v === "zip" ? 0.13 : 0.2;
    const a = -Math.PI / 2 + (v === "zip" ? -1 : 1) * (Math.abs(base) + slot * stepA) * (v === "zip" ? 1 : 1) + (v === "zip" ? 0 : 0.35);
    const rr = R * 1.0;
    return { x: this.cx + Math.cos(a) * rr, y: this.cy + Math.sin(a) * rr, size };
  }

  private syncVehicles(home: Fleet) {
    for (const v of ["zip", "truck", "barge", "drone"] as VehId[]) {
      const want = Math.min(VEH_SLOTS[v], Math.max(0, home[v]));
      const have = this.parked.filter((p) => p.v === v && !p.out);
      for (let i = have.length; i < want; i++) {
        const pos = this.vehiclePos(v, i);
        const s = new Sprite(this.t("veh:" + v, pos.size, (g) => vehicle(g, v)));
        s.anchor.set(0.5, 0.85);
        s.width = s.height = pos.size;
        s.x = pos.x;
        s.y = pos.y;
        if (v !== "drone") s.rotation = Math.atan2(pos.y - this.cy, pos.x - this.cx) + Math.PI / 2;
        const p: Parked = { s, v, slot: i, sp: spring(), bob: i * 1.3, out: false };
        this.vehicles.addChild(s);
        this.parked.push(p);
        if (this.state && this.lastT > 0 && this.parked.length > 0) {
          s.scale.set(0);
          const full = pos.size / s.texture.width;
          this.tween(motion.dur(320), (k) => s.scale.set(full * k), easeBack, undefined, s);
          p.sp.vq = 4;
        }
      }
      for (let i = have.length - 1; i >= want; i--) {
        const p = have[i]!;
        p.out = true;
        sfx("launch");
        const x0 = p.s.x, y0 = p.s.y;
        const dx = (p.s.x - this.cx) * 3, dy = -this.H;
        this.tween(motion.dur(700), (k) => {
          p.s.x = x0 + dx * k;
          p.s.y = y0 + dy * k;
          p.s.alpha = 1 - k;
        }, easeIn, () => {
          p.s.destroy();
          this.parked = this.parked.filter((x) => x !== p);
        }, p.s);
      }
    }
  }

  private syncNoms(s: SceneState) {
    const inc = s.incoming;
    const want = inc ? Math.min(24, inc.n) : 0;
    const live = this.nomList.filter((n) => !n.leaving);
    if (performance.now() < this.servedUntil) return; // the cheer / nibble plays out first
    if (want > live.length) {
      const R = this.R;
      for (let i = live.length; i < want; i++) {
        const col = (i * 5 + (inc?.n ?? 0)) % FUR.length;
        const size = R * 0.36;
        const root = new Container();
        const body = new Sprite(this.t("nb" + col, size, (g) => nomlingBody(g, col)));
        const face = new Sprite(this.t("nf:hungry", size, (g) => nomlingFace(g, "hungry")));
        for (const sp of [body, face]) {
          sp.anchor.set(0.5, 0.9);
          sp.width = sp.height = size;
        }
        root.addChild(body, face);
        const side = i % 2 === 0 ? -1 : 1;
        const a = -Math.PI / 2 + side * (0.5 + (i >> 1) * 0.14);
        const ringR = R * (1.0 + 0.12 * ((i >> 1) % 3));
        const near = { x: this.cx + Math.cos(a) * ringR * 1.05, y: this.cy + Math.sin(a) * ringR * 1.02 - R * 0.05 };
        const far = { x: this.cx + side * (this.W * 0.62 + (i % 5) * 12), y: this.cy - R * (1.6 + ((i * 37) % 10) / 10) };
        root.x = far.x;
        root.y = far.y;
        this.noms.addChild(root);
        this.nomList.push({ root, body, face, col, a, far, near, phase: i * 0.7, blinkAt: performance.now() + 800 + i * 400, mood: "hungry", leaving: 0 });
      }
    } else if (want < live.length) {
      for (const n of live.slice(want)) this.leave(n, false);
    }
  }

  private setMood(n: Nom, mood: Face) {
    if (n.mood === mood || n.root.destroyed) return;
    n.mood = mood;
    const size = this.R * 0.36;
    n.face.texture = this.t("nf:" + mood, size, (g) => nomlingFace(g, mood));
  }

  private leave(n: Nom, happy: boolean) {
    if (n.root.destroyed || n.leaving) return;
    n.leaving = performance.now();
    const x0 = n.root.x, y0 = n.root.y;
    const dx = (n.root.x - this.cx) * 0.8;
    this.tween(motion.dur(happy ? 1400 : 1100), (k) => {
      n.root.x = x0 + dx * k;
      n.root.y = y0 - this.H * 0.9 * k;
      n.root.alpha = 1 - k * k;
    }, easeIn, () => {
      n.root.destroy({ children: true });
      this.nomList = this.nomList.filter((x) => x !== n);
    }, n.root);
  }

  // ------------------------------------------------------------------ effects

  play(list: SceneFx[]) {
    if (!this.ready) return;
    for (const f of list) {
      if (f.k === "pop") {
        this.kioskSp.vq = 7;
        this.kioskSp.vr = 0.6;
        this.burst(this.kioskC.x, this.kioskC.y - this.R * 0.6, 10, ["#fff8d6", MINT, PINK]);
        sfx("build", f.level);
      } else if (f.k === "land") this.dropCrate();
      else if (f.k === "served") this.served(f.served, f.unserved, f.full);
      else if (f.k === "stage") {
        for (let i = 0; i < 5; i++) this.burst((this.W * (i + 0.5)) / 5, this.H * 0.25, 6, [GOLD, "#fff8d6"]);
        sfx("stage", f.stage);
      } else if (f.k === "moon") {
        this.burst(this.cx, this.cy - this.R * 1.5, 8, [MINT, "#fff8d6"]);
        sfx("build", 5);
      }
    }
  }

  private served(served: number, unserved: number, full: boolean) {
    this.servedUntil = performance.now() + motion.dur(2600);
    const live = this.nomList.filter((n) => !n.leaving);
    const total = Math.max(1, served + unserved);
    const happyCount = Math.round((live.length * served) / total);
    live.forEach((n, i) => {
      const happy = i < happyCount;
      this.setMood(n, happy ? "cheering" : "chewing");
      if (happy) this.tween(motion.dur(420), (k) => (n.root.y = n.near.y - Math.sin(k * Math.PI) * this.R * 0.25), (k) => k, undefined, n.root);
      else for (let j = 0; j < 3; j++) setTimeout(() => this.puff(n.root.x, n.root.y - this.R * 0.1), motion.wait(j * 260));
      setTimeout(() => this.leave(n, happy), motion.wait(happy ? 900 + i * 40 : 1500 + i * 40));
    });
    if (served > 0) sfx(full ? "full" : "served");
    if (unserved > 0) {
      setTimeout(() => sfx("nibble"), motion.wait(250));
      this.kioskSp.vq = -5;
    }
    if (full) {
      this.confetti();
      this.shockwave();
      this.planetSp.vq = 5;
    }
  }

  private dropCrate() {
    const size = this.R * 0.4;
    const s = new Sprite(this.t("crate", size, crate));
    s.anchor.set(0.5, 0.9);
    s.width = s.height = size;
    const x = this.cx - this.R * 0.6;
    const y1 = this.cy - this.R * 0.82;
    s.x = x;
    s.y = -size;
    this.fx.addChild(s);
    const full = s.scale.x;
    this.tween(motion.dur(650), (k) => (s.y = -size + (y1 + size) * k), easeIn, () => {
      sfx("gift");
      s.scale.set(full * 1.2, full * 0.8);
      this.tween(motion.dur(300), (k) => s.scale.set(full * (1.2 - 0.2 * k), full * (0.8 + 0.2 * k)), easeOut, undefined, s);
      this.burst(x, y1, 6, [GOLD, PINK]);
      setTimeout(() => this.tween(motion.dur(500), (k) => (s.alpha = 1 - k), (k) => k, () => s.destroy(), s), motion.wait(1200));
    }, s);
  }

  private burst(x: number, y: number, n: number, cols: string[]) {
    if (motion.reduced) n = Math.min(n, 3);
    for (let i = 0; i < n; i++) {
      const size = this.R * (0.08 + Math.random() * 0.06);
      const c = cols[i % cols.length]!;
      const s = new Sprite(this.t("spk" + c, size, (g) => sparkle(g, c)));
      s.anchor.set(0.5);
      s.width = s.height = size;
      const a = Math.random() * Math.PI * 2;
      const v = this.R * (1.2 + Math.random() * 1.4);
      this.particle(s, x, y, Math.cos(a) * v, Math.sin(a) * v - this.R, 0.7, this.R * 2);
    }
  }

  private puff(x: number, y: number) {
    const n = motion.reduced ? 2 : 5;
    for (let i = 0; i < n; i++) {
      const size = this.R * 0.09;
      const s = new Sprite(this.t("crumb", size, crumb));
      s.anchor.set(0.5);
      s.width = s.height = size;
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2;
      const v = this.R * (0.8 + Math.random());
      this.particle(s, x, y, Math.cos(a) * v, Math.sin(a) * v, 0.8, this.R * 4);
    }
  }

  private confetti() {
    if (motion.reduced) return;
    const cols = [PINK, MINT, GOLD, "#7fd3ff", "#9b5cff", "#fff4e3"];
    for (let i = 0; i < 40; i++) {
      const g = new Graphics();
      const w = this.R * 0.06, h = this.R * 0.11;
      g.rect(-w / 2, -h / 2, w, h).fill(cols[i % cols.length]!);
      const x = this.W * Math.random();
      this.particle(g, x, -10, (Math.random() - 0.5) * this.R, this.R * (0.4 + Math.random() * 0.6), 2.6, this.R * 0.7, (Math.random() - 0.5) * 10);
    }
  }

  private shockwave() {
    if (motion.reduced) return;
    const g = new Graphics();
    this.fx.addChild(g);
    this.tween(700, (k) => {
      g.clear();
      g.circle(this.kioskC.x, this.kioskC.y - this.R * 0.4, this.R * (0.3 + 2.2 * k)).stroke({ color: MINT, width: this.R * 0.06 * (1 - k), alpha: 1 - k });
    }, easeOut, () => g.destroy(), g);
  }

  private particle(g: Container, x: number, y: number, vx: number, vy: number, life: number, grav: number, vr = 0) {
    g.x = x;
    g.y = y;
    this.fx.addChild(g);
    this.particles.push({ g, x, y, vx, vy, vr, life, max: life, grav });
  }

  /**
   * `owner`: the display object the tween moves. A layout pass (resize) may destroy it while the
   * tween still runs; such a tween is dropped quietly instead of touching a destroyed object.
   */
  private tween(dur: number, step: (k: number) => void, ease: (k: number) => number, done?: () => void, owner?: Container) {
    this.tweens.push({ t0: performance.now(), dur: Math.max(1, dur), step, ease, done, owner });
  }

  // ------------------------------------------------------------------ ticker

  private tick() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastT) / 1000);
    this.lastT = now;
    const t = now / 1000;
    const reduced = motion.reduced;
    // tweens: one broken tween must never stop the ticker
    if (this.tweens.length) {
      const list = this.tweens;
      this.tweens = [];
      for (const tw of list) {
        if (tw.owner?.destroyed) continue;
        const k = Math.min(1, (now - tw.t0) / tw.dur);
        try {
          tw.step(tw.ease(k));
          if (k < 1) this.tweens.push(tw);
          else tw.done?.();
        } catch (e) {
          console.warn("[scene] tween dropped", e);
        }
      }
    }
    // particles
    if (this.particles.length) {
      const keep: Particle[] = [];
      for (const p of this.particles) {
        p.life -= dt;
        if (p.life <= 0) {
          p.g.destroy();
          continue;
        }
        p.vy += p.grav * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.g.x = p.x;
        p.g.y = p.y;
        p.g.rotation += p.vr * dt;
        p.g.alpha = Math.min(1, (p.life / p.max) * 2);
        keep.push(p);
      }
      this.particles = keep;
    }
    // springs
    stepSpring(this.kioskSp, dt);
    stepSpring(this.planetSp, dt);
    for (const p of this.parked) stepSpring(p.sp, dt);
    const wob = reduced ? 0 : 0.012 * Math.sin(t * 1.3);
    const pq = this.planetSp.q * 0.05 + wob;
    this.planet.scale.set(1 + pq, 1 - pq);
    const kq = this.kioskSp.q * 0.05;
    this.kioskC.scale.set(1 + kq * 0.6, 1 - kq);
    this.kioskC.rotation = this.kioskSp.r * 0.08;
    // idle life: a blink, a sign flicker, twinkling stars
    if (!reduced) {
      if (now > this.planetBlinkAt) {
        this.setPlanetFace(true);
        setTimeout(() => this.setPlanetFace(false), 140);
        this.planetBlinkAt = now + 3000 + Math.random() * 4000;
      }
      if (now > this.signFlickerAt) {
        this.sign.alpha = 0.35;
        setTimeout(() => (this.sign.alpha = 1), 90);
        this.signFlickerAt = now + 9000 + Math.random() * 12000;
      }
      for (const s of this.starList) s.s.alpha = 0.35 + 0.35 * Math.sin(t * 1.5 + s.ph);
    }
    // hamster: runs faster when the mines want more Hum than there is
    const st = this.state;
    const hasWheel = !!st && st.wheelLevel > 0;
    this.wheelC.visible = hasWheel;
    if (hasWheel && !reduced) {
      const speed = st!.power < 100 ? 7 : 2.4;
      this.wheelSpin += dt * speed;
      this.wheelSpr.rotation = this.wheelSpin;
      this.hamsterSpr.y = this.wheelSpr.height * 0.34 - Math.abs(Math.sin(t * speed * 2)) * this.R * 0.03;
      if (st!.power < 100 && Math.random() < dt * 0.4) sfx("squeak", 2);
    }
    // parked vehicles bob a little; drones hover
    for (const p of this.parked) {
      if (p.out) continue;
      const pos = this.vehiclePos(p.v, p.slot);
      const bob = reduced ? 0 : p.v === "drone" ? Math.sin(t * 2 + p.bob) * this.R * 0.04 : 0;
      p.s.y = pos.y + bob - p.sp.q * 0.6;
    }
    this.moveNoms(now, reduced);
  }

  private moveNoms(now: number, reduced: boolean) {
    const st = this.state;
    const inc = st?.incoming;
    const t = now / 1000;
    let k = 1;
    if (inc) k = Math.min(1, Math.max(0, (st!.now - inc.from) / Math.max(1, inc.at - inc.from)));
    // they drift in over the announce time, the last part faster
    const e = easeInOut(Math.min(1, k * 1.05));
    for (const n of this.nomList) {
      if (n.leaving) continue;
      const bob = reduced ? 0 : Math.sin(t * 2.2 + n.phase) * this.R * 0.05;
      if (performance.now() >= this.servedUntil) {
        n.root.x = n.far.x + (n.near.x - n.far.x) * e;
        n.root.y = n.far.y + (n.near.y - n.far.y) * e + bob;
      }
      if (!reduced && now > n.blinkAt && n.mood === "hungry") {
        this.setMood(n, "blink");
        setTimeout(() => n.mood === "blink" && this.setMood(n, "hungry"), 130);
        n.blinkAt = now + 2000 + Math.random() * 5000;
      }
    }
    // countdown bubble
    const show = !!inc && performance.now() >= this.servedUntil;
    this.bubble.visible = show || !!st?.idle;
    if (this.bubble.visible) {
      let label = st?.idle ?? "";
      if (show && inc) {
        const ms = Math.max(0, inc.at - st!.now);
        const s = Math.ceil(ms / 1000);
        const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
        const clock = hh ? `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${mm}:${String(ss).padStart(2, "0")}`;
        label = `${inc.n}  ·  ${clock}`;
      }
      if (this.bubbleText.text !== label) {
        this.bubbleText.text = label;
        this.bubbleText.style.fontSize = Math.max(11, this.R * 0.17);
        const ico = show ? this.bubbleText.height * 1.3 : 0;
        this.bubbleIcon.visible = show;
        this.bubbleIcon.texture = this.t("nomIcon", ico || 16, (g) => {
          nomlingBody(g, 0);
          nomlingFace(g, "hungry");
        });
        this.bubbleIcon.width = this.bubbleIcon.height = ico;
        this.bubbleText.x = ico / 2;
        this.bubbleIcon.x = -this.bubbleText.width / 2 - ico * 0.1;
        this.bubbleIcon.y = ico * 0.08;
        const w = this.bubbleText.width + ico + this.R * 0.3, h = this.bubbleText.height + this.R * 0.14;
        this.bubbleBg.clear();
        this.bubbleBg.roundRect(-w / 2, -h / 2, w, h, h / 2).fill("#fff4e3").stroke({ color: INK, width: 2 });
        this.bubbleBg.moveTo(-6, h / 2 - 1).lineTo(0, h / 2 + 8).lineTo(6, h / 2 - 1).fill("#fff4e3");
      }
      // beside the kiosk, never over its sign; the tail points at the shop
      const bw = this.bubbleBg.width / 2;
      this.bubble.x = Math.max(bw + 4, this.cx - this.R * 1.25);
      this.bubble.y = Math.max(this.bubbleBg.height / 2 + 4, this.cy - this.R * 1.95);
      this.bubble.scale.set(reduced ? 1 : 1 + 0.03 * Math.sin(now / 300) * (show && inc && inc.at - st!.now < 600_000 ? 1 : 0));
    }
  }
}

export { FACES };
