/**
 * Sound engine: one lazy AudioContext, created inside the first gesture ("Open the shop"); on iOS
 * a 1-sample buffer is played inside that gesture. Resumed on every later gesture, suspended when
 * the tab is hidden. Clips are rendered once (clips.ts) and cached. A voice limit per clip and a
 * minimum gap keep bursts readable. UI blips sit 6 dB below event sounds. Mute and volume (square
 * curve) are stored per device: kosmo.mute, kosmo.vol; the night-shop hum: kosmo.amb (off by
 * default on phones).
 */
import { CLIP_IDS, renderClip, type ClipId } from "./clips";

const LS = { mute: "kosmo.mute", vol: "kosmo.vol", amb: "kosmo.amb" };
const get = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const put = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* memory only */
  }
};

const VOICES: Partial<Record<ClipId, number>> = { squeak: 4, crunch: 3, pop: 3, blip: 2, whoosh: 3 };
const GAP: Partial<Record<ClipId, number>> = { squeak: 40, crunch: 60, pop: 50, blip: 30, whoosh: 80, wheel: 400 };
const UI: Partial<Record<ClipId, boolean>> = { blip: true };

class Engine {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bufs = new Map<ClipId, AudioBuffer>();
  private playing = new Map<ClipId, number>();
  private lastAt = new Map<ClipId, number>();
  private amb: AudioBufferSourceNode | null = null;
  private ambGain: GainNode | null = null;
  muted = get(LS.mute) === "1";
  vol = Math.min(1, Math.max(0, Number(get(LS.vol) ?? "0.8")));
  ambience = get(LS.amb) === null ? !matchMedia("(pointer: coarse)").matches : get(LS.amb) === "1";

  /** call inside a user gesture */
  unlock() {
    try {
      if (!this.ctx) {
        const low = ((navigator as { deviceMemory?: number }).deviceMemory ?? 4) <= 2 || (navigator.hardwareConcurrency ?? 4) <= 2;
        this.ctx = new AudioContext(low ? { sampleRate: 32000, latencyHint: "playback" } : { latencyHint: "interactive" });
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
        this.applyVolume();
        // iOS: a silent 1-sample buffer inside the gesture unlocks output
        const b = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        const s = this.ctx.createBufferSource();
        s.buffer = b;
        s.connect(this.ctx.destination);
        s.start(0);
        void this.renderAll();
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  private async renderAll() {
    const sr = this.ctx!.sampleRate;
    for (const id of CLIP_IDS) {
      try {
        this.bufs.set(id, await renderClip(id, sr));
      } catch {
        /* a clip that cannot render stays silent */
      }
    }
    this.syncAmbience();
  }

  suspend() {
    if (this.ctx && this.ctx.state === "running") void this.ctx.suspend();
  }
  resume() {
    if (this.ctx && this.ctx.state === "suspended") void this.ctx.resume();
  }

  private applyVolume() {
    if (this.master) this.master.gain.value = this.muted ? 0 : this.vol * this.vol;
  }

  setMuted(m: boolean) {
    this.muted = m;
    put(LS.mute, m ? "1" : "0");
    this.applyVolume();
    this.syncAmbience();
  }
  setVolume(v: number) {
    this.vol = Math.min(1, Math.max(0, v));
    put(LS.vol, String(this.vol));
    this.applyVolume();
  }
  setAmbience(on: boolean) {
    this.ambience = on;
    put(LS.amb, on ? "1" : "0");
    this.syncAmbience();
  }

  private syncAmbience() {
    const c = this.ctx;
    const want = this.ambience && !this.muted && !!c && this.bufs.has("hum");
    if (want && !this.amb && c && this.master) {
      const s = c.createBufferSource();
      s.buffer = this.bufs.get("hum")!;
      s.loop = true;
      const g = c.createGain();
      g.gain.value = 0.063; // about -24 dB
      s.connect(g).connect(this.master);
      s.start();
      this.amb = s;
      this.ambGain = g;
    } else if (!want && this.amb) {
      try {
        this.amb.stop();
      } catch {
        /* already stopped */
      }
      this.amb = null;
      this.ambGain = null;
    }
  }

  /** play a clip; rate shifts pitch (semitones via 2 ** (n / 12)) */
  play(id: ClipId, o: { rate?: number; gain?: number; delay?: number } = {}) {
    const c = this.ctx;
    const buf = this.bufs.get(id);
    if (!c || !buf || !this.master || this.muted || c.state !== "running") return;
    const now = performance.now();
    if ((this.playing.get(id) ?? 0) >= (VOICES[id] ?? 2)) return;
    if (now - (this.lastAt.get(id) ?? -1e9) < (GAP[id] ?? 0)) return;
    this.lastAt.set(id, now);
    const s = c.createBufferSource();
    s.buffer = buf;
    s.playbackRate.value = o.rate ?? 1;
    const g = c.createGain();
    g.gain.value = (o.gain ?? 1) * (UI[id] ? 0.5 : 1);
    s.connect(g).connect(this.master);
    this.playing.set(id, (this.playing.get(id) ?? 0) + 1);
    s.onended = () => this.playing.set(id, Math.max(0, (this.playing.get(id) ?? 1) - 1));
    s.start(c.currentTime + (o.delay ?? 0));
  }
}

export const audio = new Engine();

/** named game sounds (event -> clip recipe) */
export function sfx(k: "served" | "full" | "nibble" | "build" | "gift" | "launch" | "stage" | "medal" | "blip" | "reject" | "glutton" | "squeak", n = 0) {
  switch (k) {
    case "served": audio.play("ding"); for (let i = 0; i < 3; i++) audio.play("squeak", { rate: 2 ** ([0, 4, 7][i]! / 12), delay: 0.15 + i * 0.09 }); break;
    case "full": audio.play("ding"); audio.play("cheer", { delay: 0.2 }); break;
    case "nibble": audio.play("crunch"); audio.play("aww", { delay: 0.4, gain: 0.7 }); break;
    case "build": audio.play("pop", { rate: 2 ** (Math.min(n, 7) / 12) }); break;
    case "gift": audio.play("plonk"); break;
    case "launch": audio.play("whoosh", { rate: 0.9 + Math.random() * 0.3 }); break;
    case "stage": audio.play("jingle", { rate: 2 ** (n / 12) }); break;
    case "medal": audio.play("jingle", { rate: 1.5 }); audio.play("fizz", { delay: 0.3, gain: 0.5 }); break;
    case "blip": audio.play("blip"); break;
    case "reject": audio.play("aww", { gain: 0.5, rate: 1.3 }); break;
    case "glutton": audio.play("burp"); break;
    case "squeak": audio.play("squeak", { rate: 2 ** ([0, 3, 7][n % 3]! / 12) }); break;
  }
}
