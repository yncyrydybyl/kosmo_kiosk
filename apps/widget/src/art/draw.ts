/**
 * All art, drawn in code into canvases. Every picture lives in a 100 x 100 design space with one
 * ink weight for outlines (OUT) and one for details (DET); callers pick the pixel size, so textures
 * are drawn at the size they are shown. Night-shop palette from GAME.md §8. Nomlings come in six
 * fur colours, each with ONE bold mark (stripes, dots, diamond, zigzag, star, heart) so colour-blind
 * players can tell them apart. DOM icons are data: URLs (allowed by the CSP, no files).
 */
export const INK = "#231a33";
export const PAPER = "#fff4e3";
export const NIGHT = "#2b2f63";
export const PINK = "#ff5fa2";
export const MINT = "#5ff2c3";
export const FIZZ = "#7fd3ff";
export const GOLD = "#f2b84b";
export const JAM = "#9b5cff";
const OUT = 3.6;
const DET = 2.2;

export const FUR = ["#ff8fb8", "#7fd3ff", "#ffd166", "#a98bff", "#7be0a6", "#ff9f6b"];
export const MARKS = ["stripes", "dots", "diamond", "zigzag", "star", "heart"] as const;
export const SIGN_COLORS = ["#ff5fa2", "#5ff2c3", "#7fd3ff", "#f2b84b", "#9b5cff", "#ff8a3d", "#b8f25f", "#ffffff"];
export const AWNINGS = ["stripes", "wide", "dots", "zigzag", "checks", "waves", "scallop", "stars"] as const;
export const FACES = ["hungry", "happy", "chewing", "sleepy", "cheering", "blink"] as const;
export type Face = (typeof FACES)[number];

type Ctx = CanvasRenderingContext2D;

/** a canvas of `px` pixels whose context draws in 100 units (wide/tall scale the box) */
export function canvas(px: number, wide = 1, tall = 1): { c: HTMLCanvasElement; g: Ctx } {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(px * wide));
  c.height = Math.max(1, Math.ceil(px * tall));
  const g = c.getContext("2d")!;
  g.scale(px / 100, px / 100);
  g.lineJoin = "round";
  g.lineCap = "round";
  return { c, g };
}

const ink = (g: Ctx, w = OUT) => {
  g.strokeStyle = INK;
  g.lineWidth = w;
  g.stroke();
};
const fill = (g: Ctx, c: string) => {
  g.fillStyle = c;
  g.fill();
};
function circle(g: Ctx, x: number, y: number, r: number) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
}
function rrect(g: Ctx, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}
function star(g: Ctx, x: number, y: number, r: number, inner = 0.45, n = 5) {
  g.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const rr = i % 2 ? r * inner : r;
    g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  g.closePath();
}
function heart(g: Ctx, x: number, y: number, s: number) {
  g.beginPath();
  g.moveTo(x, y + s * 0.9);
  g.bezierCurveTo(x - s * 1.4, y - s * 0.1, x - s * 0.6, y - s * 1.1, x, y - s * 0.35);
  g.bezierCurveTo(x + s * 0.6, y - s * 1.1, x + s * 1.4, y - s * 0.1, x, y + s * 0.9);
  g.closePath();
}
/** mix a hex colour with white (t > 0) or ink (t < 0) */
export function shade(hex: string, t: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, gg = (n >> 8) & 255, b = n & 255;
  const to = t > 0 ? 255 : 30;
  const k = Math.abs(t);
  const m = (v: number) => Math.round(v + (to - v) * k);
  return `rgb(${m(r)},${m(gg)},${m(b)})`;
}

// ------------------------------------------------------------------ Nomlings

/** fluffy outline: a circle with a soft, fixed jitter (fur) */
function fur(g: Ctx, cx: number, cy: number, r: number, seed: number) {
  g.beginPath();
  const n = 34;
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2;
    const j = i % 2 === 0 ? 1 + 0.07 * Math.sin(seed * 3.1 + i * 1.7) : 0.93;
    g.lineTo(cx + Math.cos(a) * r * j, cy + Math.sin(a) * r * j * 0.96);
  }
  g.closePath();
}

/** the body of a Nomling (fur, mark, antennae), no face; the face is its own layer */
export function nomlingBody(g: Ctx, col: number) {
  const c = FUR[col % FUR.length]!;
  const mark = MARKS[col % MARKS.length]!;
  // antennae with glowing tips
  for (const s of [-1, 1]) {
    g.beginPath();
    g.moveTo(50 + s * 9, 30);
    g.quadraticCurveTo(50 + s * 16, 14, 50 + s * 22, 10);
    ink(g, DET + 0.6);
    circle(g, 50 + s * 22, 10, 7);
    fill(g, "rgba(95,242,195,.35)");
    circle(g, 50 + s * 22, 10, 4.2);
    fill(g, MINT);
    ink(g, DET);
  }
  fur(g, 50, 60, 33, col);
  fill(g, c);
  g.save();
  g.clip();
  // a soft belly light and the mark
  circle(g, 44, 50, 26);
  fill(g, "rgba(255,255,255,.18)");
  g.fillStyle = shade(c, -0.28);
  g.strokeStyle = shade(c, -0.28);
  g.lineWidth = 4;
  if (mark === "stripes") for (const x of [20, 34, 66, 80]) { g.beginPath(); g.moveTo(x, 70); g.lineTo(x + 6, 96); g.stroke(); }
  else if (mark === "dots") for (const [x, y] of [[24, 70], [76, 70], [32, 86], [68, 86], [50, 92]]) { circle(g, x!, y!, 3.6); g.fill(); }
  else if (mark === "diamond") { g.beginPath(); g.moveTo(50, 70); g.lineTo(60, 82); g.lineTo(50, 94); g.lineTo(40, 82); g.closePath(); g.fill(); }
  else if (mark === "zigzag") { g.beginPath(); g.moveTo(24, 84); for (let i = 1; i <= 6; i++) g.lineTo(24 + i * 8.6, i % 2 ? 76 : 86); g.stroke(); }
  else if (mark === "star") { star(g, 50, 84, 10); g.fill(); }
  else { heart(g, 50, 82, 9); g.fill(); }
  g.restore();
  fur(g, 50, 60, 33, col);
  ink(g);
  // tiny feet
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(50 + s * 13, 92, 7, 4, 0, 0, Math.PI * 2);
    fill(g, shade(c, -0.15));
    ink(g, DET);
  }
}

/** a face in the same box as nomlingBody */
export function nomlingFace(g: Ctx, face: Face) {
  const ey = 54;
  const eyes = (open: number) => {
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(50 + s * 11, ey, 8.5, 9.5 * open, 0, 0, Math.PI * 2);
      fill(g, "#fff");
      ink(g, DET);
      if (open > 0.5) {
        circle(g, 50 + s * 11 + 1.5, ey + 1.5, 4.2);
        fill(g, INK);
        circle(g, 50 + s * 11 + 3, ey - 1.5, 1.4);
        fill(g, "#fff");
      }
    }
  };
  const arcs = (up: boolean) => {
    for (const s of [-1, 1]) {
      g.beginPath();
      if (up) g.arc(50 + s * 11, ey + 3, 6, Math.PI * 1.1, Math.PI * 1.9);
      else g.arc(50 + s * 11, ey - 2, 6, Math.PI * 0.15, Math.PI * 0.85);
      ink(g, DET + 0.6);
    }
  };
  const cheeks = () => {
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(50 + s * 21, ey + 10, 5, 3, 0, 0, Math.PI * 2);
      fill(g, "rgba(255,95,162,.45)");
    }
  };
  if (face === "hungry") {
    eyes(1);
    g.beginPath();
    g.ellipse(50, 72, 5, 4, 0, 0, Math.PI * 2);
    fill(g, shade(PINK, -0.5));
    ink(g, DET);
  } else if (face === "happy") {
    arcs(true);
    cheeks();
    g.beginPath();
    g.arc(50, 68, 7, 0.15 * Math.PI, 0.85 * Math.PI);
    ink(g, DET + 0.4);
  } else if (face === "chewing") {
    arcs(false);
    cheeks();
    g.beginPath();
    g.moveTo(42, 72);
    for (let i = 1; i <= 4; i++) g.lineTo(42 + i * 4, i % 2 ? 69 : 73);
    ink(g, DET);
  } else if (face === "sleepy") {
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(50 + s * 11 - 7, ey + 1);
      g.lineTo(50 + s * 11 + 7, ey + 1);
      ink(g, DET + 0.6);
    }
    g.beginPath();
    g.arc(50, 72, 3, 0, Math.PI * 2);
    ink(g, DET);
  } else if (face === "cheering") {
    arcs(true);
    cheeks();
    g.beginPath();
    g.moveTo(40, 66);
    g.quadraticCurveTo(50, 86, 60, 66);
    g.closePath();
    fill(g, shade(PINK, -0.45));
    ink(g, DET);
  } else {
    // blink
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(50 + s * 11 - 7, ey);
      g.quadraticCurveTo(50 + s * 11, ey + 4, 50 + s * 11 + 7, ey);
      ink(g, DET + 0.6);
    }
    g.beginPath();
    g.ellipse(50, 72, 4, 3, 0, 0, Math.PI * 2);
    fill(g, shade(PINK, -0.5));
  }
}

// ------------------------------------------------------------------ planet, kiosk, hamster

/** the pocket planet (a ball with craters); its face is a separate layer */
export function planetBody(g: Ctx, hue: string) {
  circle(g, 50, 50, 46);
  fill(g, hue);
  g.save();
  g.clip();
  circle(g, 36, 36, 40);
  fill(g, "rgba(255,255,255,.12)");
  circle(g, 66, 70, 44);
  fill(g, "rgba(35,26,51,.12)");
  for (const [x, y, r] of [[24, 62, 6], [72, 40, 5], [60, 82, 7], [30, 30, 3.5], [82, 64, 3]]) {
    circle(g, x!, y!, r!);
    fill(g, shade(hue, -0.18));
    ink(g, DET * 0.8);
  }
  g.restore();
  circle(g, 50, 50, 46);
  ink(g, OUT * 0.8);
}

export function planetFace(g: Ctx, blink: boolean) {
  for (const s of [-1, 1]) {
    if (blink) {
      g.beginPath();
      g.moveTo(50 + s * 14 - 5, 58);
      g.quadraticCurveTo(50 + s * 14, 61, 50 + s * 14 + 5, 58);
      ink(g, DET);
    } else {
      circle(g, 50 + s * 14, 57, 4.4);
      fill(g, INK);
      circle(g, 50 + s * 14 + 1.4, 55.6, 1.3);
      fill(g, "#fff");
    }
    g.beginPath();
    g.ellipse(50 + s * 23, 65, 5, 3, 0, 0, Math.PI * 2);
    fill(g, "rgba(255,95,162,.4)");
  }
  g.beginPath();
  g.arc(50, 63, 6, 0.15 * Math.PI, 0.85 * Math.PI);
  ink(g, DET);
}

/** awning pattern in the sign colour on paper, across a band */
function awning(g: Ctx, x: number, y: number, w: number, h: number, col: string, pat: number) {
  const p = AWNINGS[pat % AWNINGS.length]!;
  rrect(g, x, y, w, h, 3);
  fill(g, PAPER);
  g.save();
  g.clip();
  g.fillStyle = col;
  const n = 7;
  const sw = w / n;
  if (p === "stripes") for (let i = 0; i < n; i += 2) g.fillRect(x + i * sw, y, sw, h);
  else if (p === "wide") for (let i = 0; i < n; i += 3) g.fillRect(x + i * sw, y, sw * 1.6, h);
  else if (p === "dots") for (let i = 0; i < n; i++) { circle(g, x + sw * (i + 0.5), y + h / 2, h * 0.22); g.fill(); }
  else if (p === "zigzag") { g.beginPath(); g.moveTo(x, y + h); for (let i = 0; i <= n * 2; i++) g.lineTo(x + (i * sw) / 2, i % 2 ? y + h * 0.2 : y + h * 0.8); g.lineTo(x + w, y + h); g.closePath(); g.fill(); }
  else if (p === "checks") {
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) if ((i + j) % 2 === 0) g.fillRect(x + i * sw, y + (j * h) / 2, sw, h / 2);
  }
  else if (p === "waves") { g.beginPath(); g.moveTo(x, y + h); for (let i = 0; i <= 40; i++) g.lineTo(x + (i / 40) * w, y + h * 0.5 + Math.sin(i * 0.9) * h * 0.25); g.lineTo(x + w, y + h); g.closePath(); g.fill(); }
  else if (p === "scallop") { g.fillRect(x, y, w, h * 0.5); for (let i = 0; i < n; i++) { g.beginPath(); g.arc(x + sw * (i + 0.5), y + h * 0.5, sw / 2, 0, Math.PI); g.fill(); } }
  else for (let i = 0; i < n; i++) { star(g, x + sw * (i + 0.5), y + h / 2, h * 0.3); g.fill(); }
  g.restore();
  rrect(g, x, y, w, h, 3);
  ink(g, DET + 0.4);
  // scalloped edge
  g.beginPath();
  for (let i = 0; i < n; i++) g.arc(x + sw * (i + 0.5), y + h, sw / 2, 0, Math.PI);
  fill(g, col);
  ink(g, DET);
}

/** the kiosk: walls, a window with shelves (stock is drawn on top), a door, the awning; the sign board above is empty */
export function kiosk(g: Ctx, signCol: string, pat: number) {
  // sign board
  rrect(g, 18, 6, 64, 18, 6);
  fill(g, INK);
  ink(g, DET);
  rrect(g, 21, 9, 58, 12, 4);
  g.strokeStyle = signCol;
  g.lineWidth = 1.4;
  g.stroke();
  for (const x of [30, 70]) {
    g.beginPath();
    g.moveTo(x, 24);
    g.lineTo(x, 32);
    ink(g, DET);
  }
  // walls
  rrect(g, 14, 40, 72, 54, 6);
  fill(g, "#f7e6c8");
  ink(g);
  // window with shelves
  rrect(g, 20, 50, 40, 32, 4);
  fill(g, "#3c3f7d");
  ink(g, DET + 0.4);
  for (const y of [61, 72]) {
    g.beginPath();
    g.moveTo(21, y);
    g.lineTo(59, y);
    g.strokeStyle = shade(PAPER, -0.2);
    g.lineWidth = 1.6;
    g.stroke();
  }
  circle(g, 26, 55, 7);
  fill(g, "rgba(255,255,255,.12)");
  // door
  rrect(g, 64, 56, 16, 38, 4);
  fill(g, signCol);
  ink(g, DET + 0.4);
  circle(g, 76, 76, 1.8);
  fill(g, INK);
  awning(g, 8, 30, 84, 12, signCol, pat);
}

export function hamsterWheel(g: Ctx) {
  circle(g, 50, 50, 44);
  fill(g, "rgba(255,244,227,.12)");
  ink(g, OUT * 0.9);
  circle(g, 50, 50, 36);
  ink(g, DET);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.beginPath();
    g.moveTo(50 + Math.cos(a) * 8, 50 + Math.sin(a) * 8);
    g.lineTo(50 + Math.cos(a) * 36, 50 + Math.sin(a) * 36);
    ink(g, 1.6);
  }
  circle(g, 50, 50, 8);
  fill(g, GOLD);
  ink(g, DET);
}

export function hamster(g: Ctx) {
  g.beginPath();
  g.ellipse(50, 58, 30, 24, 0, 0, Math.PI * 2);
  fill(g, "#f2a65a");
  ink(g);
  g.beginPath();
  g.ellipse(50, 66, 18, 13, 0, 0, Math.PI * 2);
  fill(g, PAPER);
  for (const s of [-1, 1]) {
    circle(g, 50 + s * 20, 36, 7);
    fill(g, "#f2a65a");
    ink(g, DET);
    circle(g, 50 + s * 9, 50, 3.4);
    fill(g, INK);
  }
  circle(g, 50, 57, 2.6);
  fill(g, PINK);
}

// ------------------------------------------------------------------ vehicles (with faces)

function wheel(g: Ctx, x: number, y: number, r: number) {
  circle(g, x, y, r);
  fill(g, INK);
  circle(g, x, y, r * 0.4);
  fill(g, PAPER);
}
function tinyFace(g: Ctx, x: number, y: number, s: number) {
  for (const d of [-1, 1]) {
    circle(g, x + d * 4 * s, y, 1.9 * s);
    fill(g, INK);
  }
  g.beginPath();
  g.arc(x, y + 2 * s, 2.6 * s, 0.15 * Math.PI, 0.85 * Math.PI);
  ink(g, 1.4 * s);
}

export function vehicle(g: Ctx, v: "zip" | "truck" | "barge" | "drone") {
  if (v === "zip") {
    // a spoon with a wheel
    g.beginPath();
    g.moveTo(18, 64);
    g.lineTo(58, 52);
    ink(g, 7);
    g.beginPath();
    g.moveTo(18, 64);
    g.lineTo(58, 52);
    g.strokeStyle = "#cfd6ff";
    g.lineWidth = 3.4;
    g.stroke();
    g.beginPath();
    g.ellipse(72, 48, 18, 13, -0.25, 0, Math.PI * 2);
    fill(g, "#e6ebff");
    ink(g);
    g.beginPath();
    g.ellipse(72, 47, 11, 7, -0.25, 0, Math.PI * 2);
    fill(g, FIZZ);
    tinyFace(g, 72, 46, 1.1);
    wheel(g, 30, 76, 11);
    ink(g, DET);
  } else if (v === "truck") {
    // a donut on wheels
    circle(g, 50, 48, 32);
    fill(g, "#e8b06a");
    ink(g);
    g.beginPath();
    g.arc(50, 48, 30, Math.PI * 1.05, Math.PI * 1.95);
    g.arc(50, 48, 14, Math.PI * 1.95, Math.PI * 1.05, true);
    g.closePath();
    fill(g, PINK);
    for (const [x, y, c] of [[34, 30, MINT], [50, 22, "#fff"], [66, 30, FIZZ], [42, 26, GOLD]]) {
      rrect(g, x as number, y as number, 6, 2.4, 1);
      fill(g, c as string);
    }
    circle(g, 50, 48, 12);
    fill(g, NIGHT);
    ink(g, DET);
    tinyFace(g, 50, 64, 1.1);
    wheel(g, 30, 82, 10);
    wheel(g, 70, 82, 10);
  } else if (v === "barge") {
    // an ice-cream tub with fins
    g.beginPath();
    g.moveTo(14, 40);
    g.lineTo(86, 40);
    g.lineTo(78, 78);
    g.lineTo(22, 78);
    g.closePath();
    fill(g, "#bfe9ff");
    ink(g);
    rrect(g, 10, 32, 80, 12, 5);
    fill(g, "#fff");
    ink(g, DET + 0.4);
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(50 + s * 30, 60);
      g.lineTo(50 + s * 44, 72);
      g.lineTo(50 + s * 30, 72);
      g.closePath();
      fill(g, MINT);
      ink(g, DET);
    }
    circle(g, 38, 28, 9);
    fill(g, "#ffc1da");
    ink(g, DET);
    circle(g, 56, 26, 9);
    fill(g, PAPER);
    ink(g, DET);
    tinyFace(g, 50, 58, 1.2);
  } else {
    // a bell with propellers
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(50 + s * 22, 16, 16, 4, 0, 0, Math.PI * 2);
      fill(g, "rgba(255,244,227,.7)");
      ink(g, DET);
      g.beginPath();
      g.moveTo(50 + s * 22, 16);
      g.lineTo(50 + s * 10, 30);
      ink(g, DET);
    }
    g.beginPath();
    g.moveTo(30, 72);
    g.quadraticCurveTo(28, 30, 50, 26);
    g.quadraticCurveTo(72, 30, 70, 72);
    g.quadraticCurveTo(50, 80, 30, 72);
    fill(g, GOLD);
    ink(g);
    circle(g, 50, 80, 6);
    fill(g, shade(GOLD, -0.3));
    ink(g, DET);
    tinyFace(g, 50, 52, 1.2);
  }
}

// ------------------------------------------------------------------ small things

export function crate(g: Ctx) {
  rrect(g, 18, 30, 64, 52, 6);
  fill(g, "#e8b06a");
  ink(g);
  g.beginPath();
  g.moveTo(18, 48);
  g.lineTo(82, 48);
  g.moveTo(50, 30);
  g.lineTo(50, 82);
  ink(g, DET);
  // ribbon bow
  for (const s of [-1, 1]) {
    g.beginPath();
    g.ellipse(50 + s * 9, 24, 9, 6, s * 0.4, 0, Math.PI * 2);
    fill(g, PINK);
    ink(g, DET);
  }
}

export function sparkle(g: Ctx, col = "#fff") {
  star(g, 50, 50, 44, 0.28, 4);
  fill(g, col);
}

export function crumb(g: Ctx) {
  g.beginPath();
  g.moveTo(30, 40);
  g.lineTo(66, 28);
  g.lineTo(78, 62);
  g.lineTo(44, 76);
  g.closePath();
  fill(g, GOLD);
  ink(g, DET * 2);
}

export function moonArt(g: Ctx, look: number, order: boolean) {
  const cols = ["#e9d8ff", "#ffe1a8", "#c8f7e6", "#ffd1e3", "#d7ecff", "#f4f1c4"];
  const c = order ? "#cfc4ff" : cols[look % cols.length]!;
  circle(g, 50, 50, 40);
  fill(g, c);
  g.save();
  g.clip();
  circle(g, 64, 64, 40);
  fill(g, "rgba(35,26,51,.13)");
  for (const [x, y, r] of [[34, 36, 6], [60, 30, 4], [40, 66, 5]]) {
    circle(g, x!, y!, r!);
    fill(g, shade(c, -0.15));
  }
  g.restore();
  circle(g, 50, 50, 40);
  ink(g);
  tinyFace(g, 54, 52, 2);
  if (order) {
    star(g, 80, 20, 12);
    fill(g, GOLD);
    ink(g, DET);
  }
}

/** the depot where the Vending Machine is built, by stage (0..5) */
export function machine(g: Ctx, stage: number) {
  rrect(g, 24, 86, 52, 8, 3);
  fill(g, "#c8c8e8");
  ink(g, DET);
  if (stage < 1) {
    // building site: the machine as a glowing blueprint in a scaffold, a big gold star on top,
    // so the room's shared goal reads as "something big will stand here"
    rrect(g, 28, 14, 44, 74, 6);
    fill(g, "rgba(127,211,255,.28)");
    g.save();
    g.setLineDash([6, 5]);
    g.strokeStyle = "#dff4ff";
    g.lineWidth = 3;
    g.stroke();
    g.restore();
    rrect(g, 33, 20, 26, 46, 3);
    g.save();
    g.setLineDash([4, 4]);
    g.strokeStyle = "rgba(223,244,255,.8)";
    g.lineWidth = 2;
    g.stroke();
    g.restore();
    // scaffold poles and cross braces
    for (const x of [20, 80]) {
      rrect(g, x - 3, 22, 6, 66, 2);
      fill(g, GOLD);
      ink(g, DET);
    }
    for (const [x0, y0, x1, y1] of [[20, 30, 80, 30], [20, 30, 80, 86], [80, 30, 20, 86]]) {
      g.beginPath();
      g.moveTo(x0!, y0!);
      g.lineTo(x1!, y1!);
      g.strokeStyle = "rgba(242,184,75,.75)";
      g.lineWidth = 2.4;
      g.stroke();
    }
    star(g, 50, 13, 12);
    fill(g, GOLD);
    ink(g, DET);
    return;
  }
  rrect(g, 28, 14, 44, 74, 6);
  fill(g, stage >= 2 ? PINK : "rgba(255,95,162,.35)");
  ink(g);
  if (stage >= 3) {
    rrect(g, 33, 20, 26, 46, 3);
    fill(g, "rgba(127,211,255,.75)");
    ink(g, DET);
  }
  if (stage >= 4) {
    for (const y of [32, 44, 56]) {
      g.beginPath();
      g.moveTo(34, y);
      g.lineTo(58, y);
      g.strokeStyle = GOLD;
      g.lineWidth = 2;
      g.stroke();
    }
  }
  rrect(g, 62, 26, 6, 14, 2);
  fill(g, INK);
  if (stage >= 5) {
    circle(g, 65, 56, 5);
    fill(g, "#ff3b3b");
    ink(g, DET);
  }
}

// ------------------------------------------------------------------ DOM icons (data URLs, cached)

const icons = new Map<string, string>();
function icon(key: string, draw: (g: Ctx) => void, px = 64): string {
  const hit = icons.get(key);
  if (hit) return hit;
  const { c, g } = canvas(px);
  draw(g);
  const url = c.toDataURL("image/png");
  icons.set(key, url);
  return url;
}

export const resIcon = (r: "fizz" | "crumbs" | "jam" | "hum") =>
  icon("res:" + r, (g) => {
    if (r === "fizz") {
      rrect(g, 36, 10, 28, 12, 3);
      fill(g, MINT);
      ink(g);
      g.beginPath();
      g.moveTo(36, 22);
      g.lineTo(64, 22);
      g.lineTo(74, 42);
      g.lineTo(72, 90);
      g.lineTo(28, 90);
      g.lineTo(26, 42);
      g.closePath();
      fill(g, FIZZ);
      ink(g);
      for (const [x, y, rr] of [[44, 56, 4], [56, 66, 3], [46, 76, 5]]) {
        circle(g, x!, y!, rr!);
        fill(g, "rgba(255,255,255,.7)");
      }
    } else if (r === "crumbs") {
      circle(g, 50, 52, 36);
      fill(g, GOLD);
      ink(g);
      for (const [x, y] of [[38, 40], [60, 36], [52, 60], [34, 64], [66, 62]]) {
        circle(g, x!, y!, 4.6);
        fill(g, "#7a4a2a");
      }
    } else if (r === "jam") {
      rrect(g, 28, 14, 44, 14, 4);
      fill(g, PINK);
      ink(g);
      rrect(g, 24, 26, 52, 64, 12);
      fill(g, JAM);
      ink(g);
      star(g, 50, 58, 15);
      fill(g, "#fff3a6");
      ink(g, DET);
    } else {
      g.beginPath();
      g.moveTo(56, 8);
      g.lineTo(24, 56);
      g.lineTo(48, 56);
      g.lineTo(40, 92);
      g.lineTo(78, 40);
      g.lineTo(54, 40);
      g.closePath();
      fill(g, "#ffe066");
      ink(g);
    }
  });

export const nomlingIcon = (col: number, face: Face = "happy") =>
  icon(`nom:${col}:${face}`, (g) => {
    nomlingBody(g, col);
    nomlingFace(g, face);
  });

export const vehicleIcon = (v: "zip" | "truck" | "barge" | "drone") => icon("veh:" + v, (g) => vehicle(g, v));
export const crateIcon = () => icon("crate", crate);
export const moonIcon = (look: number, order: boolean) => icon(`moon:${look}:${order}`, (g) => moonArt(g, look, order));
export const machineIcon = (stage: number) => icon("machine:" + stage, (g) => machine(g, stage));
export const kioskIcon = (sign: number, pat: number) => icon(`kiosk:${sign}:${pat}`, (g) => kiosk(g, SIGN_COLORS[sign % 8]!, pat), 96);

/** building icons: small pictures of what each building does */
export const buildingIcon = (b: string) =>
  icon("bld:" + b, (g) => {
    if (b === "well") {
      rrect(g, 22, 50, 56, 40, 8);
      fill(g, "#b9b3d9");
      ink(g);
      g.beginPath();
      g.ellipse(50, 50, 28, 9, 0, 0, Math.PI * 2);
      fill(g, FIZZ);
      ink(g, DET);
      for (const [x, y, r] of [[44, 34, 6], [58, 24, 5], [48, 14, 4]]) { circle(g, x!, y!, r!); fill(g, "#fff"); ink(g, DET); }
    } else if (b === "quarry") {
      g.beginPath();
      g.moveTo(10, 90); g.lineTo(34, 40); g.lineTo(52, 60); g.lineTo(70, 30); g.lineTo(92, 90); g.closePath();
      fill(g, "#c9a27a");
      ink(g);
      for (const [x, y] of [[36, 74], [62, 70], [50, 84]]) { circle(g, x!, y!, 7); fill(g, GOLD); ink(g, DET); }
    } else if (b === "press") {
      rrect(g, 26, 40, 48, 50, 8);
      fill(g, JAM);
      ink(g);
      rrect(g, 18, 18, 64, 16, 5);
      fill(g, "#b9b3d9");
      ink(g);
      g.beginPath(); g.moveTo(50, 34); g.lineTo(50, 46); ink(g, OUT);
      star(g, 50, 66, 12); fill(g, "#fff3a6"); ink(g, DET);
    } else if (b === "wheel") {
      hamsterWheel(g);
    } else if (b === "shelves") {
      rrect(g, 16, 12, 68, 80, 5);
      fill(g, "#d9a46b");
      ink(g);
      for (const y of [36, 60]) { g.beginPath(); g.moveTo(16, y); g.lineTo(84, y); ink(g, DET); }
      for (const [x, y, c] of [[28, 26, FIZZ], [44, 26, GOLD], [60, 50, JAM], [30, 50, FIZZ], [52, 76, GOLD], [70, 76, FIZZ]]) { rrect(g, x as number, y as number, 10, 12, 2); fill(g, c as string); ink(g, 1.4); }
    } else if (b === "garage") {
      g.beginPath(); g.moveTo(10, 44); g.lineTo(50, 14); g.lineTo(90, 44); g.lineTo(90, 90); g.lineTo(10, 90); g.closePath();
      fill(g, "#9fd8c6");
      ink(g);
      rrect(g, 26, 52, 48, 38, 3);
      fill(g, INK);
      for (const y of [60, 70, 80]) { g.beginPath(); g.moveTo(28, y); g.lineTo(72, y); g.strokeStyle = "#6a6aa0"; g.lineWidth = 2; g.stroke(); }
    } else {
      // kitchen: a pot with a bubble
      rrect(g, 18, 46, 64, 42, 10);
      fill(g, "#b9b3d9");
      ink(g);
      rrect(g, 12, 40, 76, 10, 4);
      fill(g, "#8e88b8");
      ink(g, DET);
      for (const [x, y, r] of [[40, 30, 7], [58, 20, 5], [50, 8, 3.5]]) { circle(g, x!, y!, r!); fill(g, MINT); ink(g, DET); }
    }
  });

export const recipeIcon = (r: string) =>
  icon("rcp:" + r, (g) => {
    circle(g, 50, 50, 42);
    fill(g, r === "fizzier" ? FIZZ : r === "shelves" ? GOLD : r === "warp" ? MINT : r === "jingle" ? "#ffe066" : PINK);
    ink(g);
    g.font = "bold 46px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = INK;
    g.fillText(r === "fizzier" ? "✦" : r === "shelves" ? "▤" : r === "warp" ? "»" : r === "jingle" ? "♪" : "♥", 50, 54);
  });
