/**
 * Reduced motion: `prefers-reduced-motion: reduce` (live) or `?motion=reduce`. With it on, idle life
 * and wobble stop, tweens last 60 ms or less, waits 40 ms or less, flyers and confetti are off.
 */
const q = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
const forced = typeof location !== "undefined" && new URLSearchParams(location.search).get("motion") === "reduce";

export const motion = {
  reduced: forced || !!q?.matches,
  dur(ms: number) {
    return this.reduced ? Math.min(ms, 60) : ms;
  },
  wait(ms: number) {
    return this.reduced ? Math.min(ms, 40) : ms;
  },
};

q?.addEventListener?.("change", (e) => {
  motion.reduced = forced || e.matches;
  document.documentElement.classList.toggle("reduce", motion.reduced);
});
if (typeof document !== "undefined") document.documentElement.classList.toggle("reduce", motion.reduced);
