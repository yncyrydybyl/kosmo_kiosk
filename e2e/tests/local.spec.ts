/**
 * Two local tabs (GAME.md §10.1, §11): build, help a rush, gift, Big Order, a late joiner, a reload,
 * medals reported once, and the season end via the clock shift. One browser context = one room
 * (localStorage + BroadcastChannel); a fake clock on the context moves every tab through the season.
 *
 * The steps under test are clicked in the UI. The grind in between (kiosk level 4 for Big Orders) is
 * played by the sim's balance-lab bots through the store (lib/kosmo.ts botVisit).
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { botCmds } from "../../packages/sim/src/index";
import {
  CSP_PROBE, DAY, HOUR, MIN, advance, command, cspOf, expectClean, expectSameState, fakeMarcadeHost, joinKiosk, levelOf,
  localUrl, marcadeCalls, modalOk, nowOf, openShop, ready, settled, snap, tab, watch, type Watch,
} from "../lib/kosmo";

test.describe.configure({ mode: "serial" });

let ctx: BrowserContext;
let A: Page; // Ada founds the season
let B: Page; // Ben joins second
let w: Watch;
const QUIET = { helper: false, orders: false, keepPct: 35 };

async function open(name: string, extra = ""): Promise<Page> {
  const p = await ctx.newPage();
  watch(p, w);
  await p.goto(localUrl(name, `&lang=en${extra}`));
  await ready(p);
  await openShop(p);
  return p;
}

/** a bot visit with helping and orders off, so the UI steps below stay the only ones */
async function grind(p: Page) {
  const s = await snap(p);
  if (!s.view?.players[s.me]) return;
  await command(p, botCmds(s.view, s.me, await nowOf(p), QUIET));
}

const me = async (p: Page) => {
  const s = await snap(p);
  return { s, p: s.view!.players[s.me]! };
};

test.beforeAll(async ({ browser }) => {
  ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(CSP_PROBE);
  // one clock for every tab: fastForward moves the whole room
  await ctx.clock.install();
  w = { errors: [], csp: [] };
});

test.afterAll(async () => {
  await ctx?.close();
});

test("found a season, two players open their kiosks", async () => {
  A = await open("Ada");
  B = await open("Ben");
  await fakeMarcadeHost(A);
  await fakeMarcadeHost(B);

  await A.getByTestId("found-season").click();
  await expect(B.getByTestId("join-go")).toBeVisible();
  await joinKiosk(A, "Ada");
  await joinKiosk(B, "Ben");
  await settled(A);
  await settled(B);

  await expect.poll(async () => Object.keys((await snap(B)).view?.players ?? {}).sort()).toEqual(["@ada:local", "@ben:local"]);
  await expect(A.getByTestId("level")).toBeVisible();
  await expectSameState(ctx, [A, B]);
});

test("build: a click queues it, the other tab sees it", async () => {
  await tab(A, "kiosk");
  await A.getByTestId("build-wheel").click();
  await settled(A);
  await expect.poll(async () => (await snap(B)).view?.players["@ada:local"]?.builds.map((b) => b.id)).toContain("wheel");
  // builds finish, the practice crowd comes and goes
  await advance(ctx, 10 * MIN);
  const { p } = await me(A);
  expect(p.bld.wheel).toBeGreaterThanOrEqual(1);
  expect(p.bld.well).toBeGreaterThanOrEqual(1);
  expect(p.practiceDone).toBe(true);
  await expectSameState(ctx, [A, B]);
});

test("gift: Ada sends Fizz by scooter, it lands at Ben", async () => {
  const before = (await me(B)).p.stats.giftsReceived;
  await tab(A, "coop");
  await A.getByTestId("gift-open").click();
  await A.getByTestId("in-fizz").fill("20");
  await modalOk(A);
  await settled(A);
  await expect.poll(async () => (await me(A)).p.trips.some((t) => t.kind === "gift")).toBe(true);
  await advance(ctx, 2 * HOUR);
  await expect.poll(async () => (await me(B)).p.stats.giftsReceived).toBeGreaterThan(before);
  expect((await me(A)).p.stats.giftsLanded).toBeGreaterThanOrEqual(1);
  await expectSameState(ctx, [A, B]);
});

test("rush: a crowd heads for Ben, Ada sends helper scooters in time", async () => {
  await tab(A, "coop");
  const help = A.locator('[data-testid^="help-"]:not([disabled])').first();
  // swarms come every 6 to 8 h and are announced 3 h ahead; keep both kiosks running meanwhile
  let found = false;
  for (let i = 0; i < 72 && !found; i++) {
    found = await help.isVisible().catch(() => false);
    if (found) break;
    await grind(A);
    await grind(B);
    await advance(ctx, 20 * MIN, 1300);
  }
  expect(found, "no rush at Ben's kiosk within a day").toBe(true);
  const k = Number((await help.getAttribute("data-testid"))!.slice("help-".length));
  await help.click();
  await modalOk(A);
  await settled(A);
  await expect.poll(async () => (await me(A)).p.trips.some((t) => t.kind === "help" && t.swarm === k)).toBe(true);

  const sw = (await snap(A)).view!.swarms.find((x) => x.k === k)!;
  expect(sw.target).toBe("@ben:local");
  await advance(ctx, Math.max(0, sw.at - (await nowOf(A))) + 5 * MIN);
  await expect.poll(async () => (await snap(B)).view!.swarms.find((x) => x.k === k)?.result ?? null).not.toBeNull();
  expect((await me(A)).p.stats.helpsAtOthers).toBeGreaterThanOrEqual(1);
  await expectSameState(ctx, [A, B]);
});

test("Big Order: Ada opens one, Ben joins, both get the Star Jam", async () => {
  // kiosk level 4 and a barge at home for both (bots play the visits); the opener sends a barge too
  const bargesHome = async (p: Page) => {
    const x = (await me(p)).p;
    return x.veh.barge - x.trips.reduce((n, t) => n + (t.veh.barge ?? 0), 0);
  };
  for (let i = 0; i < 400; i++) {
    const ok = [];
    for (const p of [A, B]) {
      const lvl = levelOf(await snap(p));
      const home = await bargesHome(p);
      ok.push(lvl >= 4 && home >= 1);
      if (lvl >= 4 && home < 1 && !(await me(p)).p.make) await command(p, [{ k: "make", veh: "barge", n: 1 }]);
      else if (lvl < 4) await grind(p);
    }
    if (ok.every(Boolean)) break;
    await advance(ctx, 30 * MIN, 1300);
  }
  expect(levelOf(await snap(A))).toBeGreaterThanOrEqual(4);
  expect(levelOf(await snap(B))).toBeGreaterThanOrEqual(4);
  await settled(A);
  await settled(B);

  await tab(A, "coop");
  await A.getByTestId("order-open").click();
  await modalOk(A);
  await settled(A);
  const id = await expect.poll(async () => Object.keys((await snap(B)).view!.orders).length).toBeGreaterThan(0).then(async () => Object.keys((await snap(B)).view!.orders)[0]!);

  await tab(B, "coop");
  await B.getByTestId("join-order").click();
  await modalOk(B);
  await settled(B);
  await expect.poll(async () => Object.keys((await snap(A)).view!.orders[id]?.joins ?? {}).sort()).toEqual(["@ada:local", "@ben:local"]);

  // the order departs (1 h), flies to its moon and back
  const jamA = (await me(A)).p.stats.ordersDone;
  for (let i = 0; i < 24; i++) {
    if ((await me(A)).p.stats.ordersDone > jamA && (await me(B)).p.stats.ordersDone > 0) break;
    await advance(ctx, 30 * MIN, 800);
  }
  expect((await me(A)).p.stats.ordersDone).toBeGreaterThan(jamA);
  expect((await me(B)).p.stats.ordersDone).toBeGreaterThanOrEqual(1);
  await expectSameState(ctx, [A, B]);
});

test("late join: a third player opens the room and catches up", async () => {
  const C = await open("Cleo");
  await expect(C.getByTestId("join-go")).toBeVisible();
  await expectSameState(ctx, [A, B, C]);
  await joinKiosk(C, "Cleo");
  await settled(C);
  await expect.poll(async () => Object.keys((await snap(A)).view!.players).length).toBe(3);
  await expectSameState(ctx, [A, B, C]);
  await C.close();
});

test("reload: Ben reloads and has the same room", async () => {
  await B.reload();
  await ready(B);
  await openShop(B);
  await expect(B.getByTestId("level")).toBeVisible();
  await expectSameState(ctx, [A, B]);
});

test("medals: earned ones are reported once each", async () => {
  const calls = (await marcadeCalls(A)).filter((c) => c.action === "io.marcade.medal").map((c) => c.data.id!);
  expect(calls).toEqual(expect.arrayContaining(["open_all_night", "happy_crowd", "big_order_crew"]));
  expect(new Set(calls).size, `a medal was reported twice: ${calls.join(", ")}`).toBe(calls.length);
  const progress = (await marcadeCalls(A)).filter((c) => c.action === "io.marcade.progress");
  expect(progress.length).toBeGreaterThan(0);
});

test("season end via the clock shift: the shift is over, a new one can start", async () => {
  const s = (await snap(A)).season!;
  const left = s.start + 21 * DAY - (await nowOf(A));
  const shift = Math.ceil(left / HOUR) + 2;
  const A2 = await open("Ada", `&clock=+${shift}h`);
  await expect(A2.getByTestId("next-season")).toBeVisible({ timeout: 30_000 });
  expect((await snap(A2)).sim?.ended).toBe(true);
  await A2.getByTestId("next-season").click();
  await expect.poll(async () => (await snap(A2)).season?.n).toBe(2);
  await A2.close();
});

test("no uncaught errors, no CSP violations", async () => {
  for (const p of [A, B]) w.csp.push(...(await cspOf(p)));
  expectClean(w);
});
