/**
 * The game's sounds, synthesised in code (no files). Each clip is a small graph rendered ONCE into
 * an AudioBuffer with an OfflineAudioContext (cheap to replay on old phones), then normalised to a
 * peak of -1 dBFS. Every graph ends in a 30 Hz high-pass; low sounds carry harmonics so phone
 * speakers hear them. The shop jingle is our own four-note motif (C5 G5 E5 A5).
 */
export type ClipId =
  | "ding" | "jingle" | "squeak" | "crunch" | "fizz" | "whoosh" | "wheel" | "pop" | "plonk" | "burp" | "blip" | "cheer" | "aww" | "hum";

type Build = (c: OfflineAudioContext, out: AudioNode) => void;

const noiseBuf = (c: BaseAudioContext, dur: number) => {
  const b = c.createBuffer(1, Math.max(1, Math.ceil(c.sampleRate * dur)), c.sampleRate);
  const d = new Float32Array(b.length);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  b.copyToChannel(d, 0);
  return b;
};

function env(c: BaseAudioContext, at: number, a: number, peak: number, dec: number): GainNode {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + a);
  g.gain.exponentialRampToValueAtTime(0.0001, at + a + dec);
  return g;
}

function tone(c: BaseAudioContext, out: AudioNode, o: { f0: number; f1?: number; at?: number; dur: number; type?: OscillatorType; vol?: number; a?: number; vib?: number }) {
  const at = o.at ?? 0;
  const osc = c.createOscillator();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.f0, at);
  if (o.f1) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), at + o.dur);
  if (o.vib) {
    const lfo = c.createOscillator();
    const lg = c.createGain();
    lfo.frequency.value = 18;
    lg.gain.value = o.vib;
    lfo.connect(lg).connect(osc.frequency);
    lfo.start(at);
    lfo.stop(at + o.dur + 0.05);
  }
  const g = env(c, at, o.a ?? 0.008, o.vol ?? 0.5, o.dur);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + (o.a ?? 0.008) + o.dur + 0.05);
}

function noise(c: BaseAudioContext, out: AudioNode, o: { at?: number; dur: number; type: BiquadFilterType; f0: number; f1?: number; q?: number; vol?: number; a?: number }) {
  const at = o.at ?? 0;
  const s = c.createBufferSource();
  s.buffer = noiseBuf(c, o.dur + 0.1);
  const f = c.createBiquadFilter();
  f.type = o.type;
  f.Q.value = o.q ?? 1;
  f.frequency.setValueAtTime(o.f0, at);
  if (o.f1) f.frequency.exponentialRampToValueAtTime(o.f1, at + o.dur);
  const g = env(c, at, o.a ?? 0.01, o.vol ?? 0.5, o.dur);
  s.connect(f).connect(g).connect(out);
  s.start(at);
  s.stop(at + o.dur + 0.1);
}

const CLIPS: Record<ClipId, { dur: number; build: Build }> = {
  ding: {
    dur: 1.1,
    build: (c, out) => {
      noise(c, out, { dur: 0.03, type: "highpass", f0: 3000, vol: 0.25 });
      for (const [f, v] of [[1318, 0.5], [2637, 0.18], [1760, 0.32]] as const) tone(c, out, { f0: f, at: 0.02, dur: 0.95, vol: v, a: 0.004 });
    },
  },
  jingle: {
    dur: 1.5,
    build: (c, out) => {
      [523.25, 783.99, 659.25, 880].forEach((f, i) => {
        tone(c, out, { f0: f, at: i * 0.22, dur: 0.6, vol: 0.4, type: "triangle" });
        tone(c, out, { f0: f * 2, at: i * 0.22, dur: 0.35, vol: 0.08 });
      });
    },
  },
  squeak: { dur: 0.3, build: (c, out) => tone(c, out, { f0: 640, f1: 1150, dur: 0.2, vol: 0.45, type: "triangle", vib: 40 }) },
  crunch: {
    dur: 0.45,
    build: (c, out) => {
      for (let i = 0; i < 3; i++) noise(c, out, { at: i * 0.12, dur: 0.07, type: "bandpass", f0: 1800 - i * 300, q: 2, vol: 0.6, a: 0.003 });
    },
  },
  fizz: { dur: 0.7, build: (c, out) => noise(c, out, { dur: 0.6, type: "highpass", f0: 9000, f1: 3500, vol: 0.35, a: 0.04 }) },
  whoosh: { dur: 0.6, build: (c, out) => noise(c, out, { dur: 0.5, type: "bandpass", f0: 300, f1: 2400, q: 3, vol: 0.6, a: 0.12 }) },
  wheel: {
    dur: 0.3,
    build: (c, out) => {
      tone(c, out, { f0: 1800, f1: 2400, dur: 0.07, vol: 0.2, type: "square" });
      tone(c, out, { f0: 2000, f1: 2600, at: 0.12, dur: 0.07, vol: 0.16, type: "square" });
    },
  },
  pop: {
    dur: 0.3,
    build: (c, out) => {
      tone(c, out, { f0: 320, f1: 980, dur: 0.12, vol: 0.55, a: 0.003 });
      noise(c, out, { dur: 0.02, type: "highpass", f0: 4000, vol: 0.2 });
    },
  },
  plonk: {
    dur: 0.5,
    build: (c, out) => {
      tone(c, out, { f0: 260, f1: 130, dur: 0.35, vol: 0.6, a: 0.003 });
      tone(c, out, { f0: 520, f1: 260, dur: 0.2, vol: 0.2, type: "triangle", a: 0.003 });
    },
  },
  burp: {
    dur: 1.4,
    build: (c, out) => {
      tone(c, out, { f0: 140, f1: 70, dur: 1.1, vol: 0.5, type: "sawtooth", vib: 12, a: 0.05 });
      tone(c, out, { f0: 70, f1: 45, dur: 1.1, vol: 0.4, a: 0.05 });
      tone(c, out, { f0: 280, f1: 140, dur: 0.9, vol: 0.12, type: "triangle", a: 0.05 });
    },
  },
  blip: { dur: 0.12, build: (c, out) => tone(c, out, { f0: 880, f1: 660, dur: 0.06, vol: 0.5, type: "triangle", a: 0.003 }) },
  cheer: {
    dur: 0.9,
    build: (c, out) => {
      [0, 0.08, 0.15, 0.24, 0.3].forEach((at, i) => tone(c, out, { f0: 600 + i * 90, f1: 1200 + i * 120, at, dur: 0.22, vol: 0.28, type: "triangle", vib: 50 }));
    },
  },
  aww: { dur: 0.8, build: (c, out) => tone(c, out, { f0: 700, f1: 380, dur: 0.6, vol: 0.4, type: "triangle", vib: 25, a: 0.05 }) },
  hum: {
    dur: 4,
    build: (c, out) => {
      // a soft fridge hum with harmonics; looped quietly under everything
      for (const [f, v] of [[60, 0.4], [120, 0.25], [180, 0.12], [240, 0.06]] as const) {
        const o = c.createOscillator();
        o.frequency.value = f;
        const g = c.createGain();
        g.gain.value = v;
        o.connect(g).connect(out);
        o.start(0);
        o.stop(4);
      }
      const s = c.createBufferSource();
      s.buffer = noiseBuf(c, 4);
      const f = c.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = 500;
      const g = c.createGain();
      g.gain.value = 0.15;
      s.connect(f).connect(g).connect(out);
      s.start(0);
    },
  },
};

export const CLIP_IDS = Object.keys(CLIPS) as ClipId[];

/** render one clip (normalised to -1 dBFS peak) */
export async function renderClip(id: ClipId, sampleRate: number): Promise<AudioBuffer> {
  const spec = CLIPS[id];
  const c = new OfflineAudioContext(1, Math.ceil(spec.dur * sampleRate), sampleRate);
  const hp = c.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 30;
  hp.connect(c.destination);
  spec.build(c, hp);
  const buf = await c.startRendering();
  const d = new Float32Array(buf.length);
  buf.copyFromChannel(d, 0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]!));
  if (peak > 0) {
    const k = 0.89 / peak;
    for (let i = 0; i < d.length; i++) d[i]! *= k;
    if (id === "hum") {
      // fade the loop ends so it repeats without a click
      const n = Math.min(2000, d.length >> 2);
      for (let i = 0; i < n; i++) {
        d[i]! *= i / n;
        d[d.length - 1 - i]! *= i / n;
      }
    }
    buf.copyToChannel(d, 0);
  }
  return buf;
}
