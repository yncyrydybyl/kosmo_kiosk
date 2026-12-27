/** diff(prev, next) -> fx[] for the renderer. The sim decides, the renderer only shows. */
import { BUILDINGS, RECIPES, type Fx, type Room } from "./types";

export function diff(prev: Room | null, next: Room): Fx[] {
  const fx: Fx[] = [];
  if (!prev) return fx;
  for (const m of Object.keys(next.players).sort()) {
    const a = prev.players[m];
    const b = next.players[m]!;
    if (!a) continue;
    for (const k of BUILDINGS) if (b.bld[k] > a.bld[k]) fx.push({ k: "pop", who: m, what: k, level: b.bld[k] });
    for (const k of RECIPES) if (b.rcp[k] > a.rcp[k]) fx.push({ k: "pop", who: m, what: "recipe:" + k, level: b.rcp[k] });
    for (const tr of a.trips) {
      if (tr.kind !== "gift" || tr.landed || !tr.to || !tr.cargo) continue;
      const now = b.trips.find((x) => x.id === tr.id);
      if (!now || now.landed) fx.push({ k: "land", who: tr.to, from: m, cargo: tr.cargo });
    }
    for (const mm of b.moons) if (!a.moons.some((x) => x.m === mm.m)) fx.push({ k: "moon", who: m, moon: mm.m });
    if (b.practice && !a.practice) fx.push({ k: "served", who: m, swarm: 0, served: b.practice.served, full: b.practice.unserved === 0 });
  }
  for (const s of next.swarms) {
    if (!s.result) continue;
    const was = prev.swarms.find((x) => x.k === s.k);
    if (was?.result) continue;
    fx.push({ k: "served", who: s.target, swarm: s.k, served: s.result.served, full: s.result.unserved === 0 && s.n > 0 });
    if (s.result.unserved > 0) fx.push({ k: "nibbled", who: s.target, swarm: s.k, lost: s.result.unserved });
  }
  for (let i = prev.machine.stage; i < next.machine.stage; i++) fx.push({ k: "stage", stage: i + 1 });
  for (const r of next.rejected) if (!prev.rejected.some((x) => x.cid === r.cid && x.sender === r.sender)) fx.push({ k: "rejected", who: r.sender, cid: r.cid, reason: r.reason });
  return fx;
}
