/**
 * Balance lab: full 21-day seasons with the sim's own bots, a grid of room sizes and visit rhythms.
 *
 *   npx tsx tools/balance/src/run.ts --players 1,3,6 --rhythm 1,2,4 --seeds 16
 *
 * Writes reports/<date>/report.md (mean and standard error per cell) and prints it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { simulateSeason } from "../../../packages/sim/src/index";

const arg = (name: string, def: string) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : def;
};
const list = (s: string) => s.split(",").map((x) => Number(x.trim())).filter((x) => x > 0);
const players = list(arg("players", "1,3,6"));
const rhythms = list(arg("rhythm", "1,2,4"));
const seeds = Number(arg("seeds", "16"));

const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const se = (a: number[]) => {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1) / a.length);
};
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "-");
const pct = (x: number) => (Number.isFinite(x) ? (100 * x).toFixed(0) + " %" : "-");

const rows: string[] = [];
rows.push("| players | visits/day | stage 1 (day) | finished | finish day | full serve, alone | full serve, helped | level day 7 |");
rows.push("|---|---|---|---|---|---|---|---|");
for (const p of players)
  for (const r of rhythms) {
    const st1: number[] = [];
    const fin: number[] = [];
    const finRate: number[] = [];
    const alone: number[] = [];
    const helped: number[] = [];
    const lvl: number[] = [];
    for (let s = 1; s <= seeds; s++) {
      const res = simulateSeason({ players: p, rhythm: r, seed: s * 1009 + p * 31 + r });
      if (res.stageHours[0] !== undefined) st1.push(res.stageHours[0] / 24);
      finRate.push(res.finished ? 1 : 0);
      if (res.finished) fin.push(res.stageHours[4]! / 24);
      let a = 0, af = 0, h = 0, hf = 0;
      for (const w of res.swarms) {
        if (Object.keys(w.result.helpers).length) {
          h++;
          if (!w.result.unserved) hf++;
        } else {
          a++;
          if (!w.result.unserved) af++;
        }
      }
      if (a) alone.push(af / a);
      if (h) helped.push(hf / h);
      lvl.push(mean(Object.values(res.levelDay7)));
    }
    rows.push(
      `| ${p} | ${r} | ${f1(mean(st1))} ± ${f1(se(st1))} | ${pct(mean(finRate))} | ${f1(mean(fin))} ± ${f1(se(fin))} | ${pct(mean(alone))} ± ${pct(se(alone))} | ${pct(mean(helped))} ± ${pct(se(helped))} | ${f1(mean(lvl))} |`,
    );
  }

const date = new Date().toISOString().slice(0, 10);
const md = [
  `# Kosmo Kiosk balance report (${date})`,
  "",
  `Seeds per cell: ${seeds}. Bots: packages/sim/src/bots.ts. Values are mean ± standard error.`,
  "Targets: GAME.md §10.3 (pinned in packages/sim/test/balance.test.ts).",
  "",
  ...rows,
  "",
].join("\n");
const dir = join(process.cwd(), "reports", date);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "report.md"), md);
console.log(md);
