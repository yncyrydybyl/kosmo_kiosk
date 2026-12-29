/**
 * Real Element, two players, a plain and an E2EE room (GAME.md §10.1, §11):
 *   found a season, both open their kiosks, a build, gifts both ways, a late joiner who catches up
 *   through checkpoints + hello/digest, a reload, and no uncaught errors or CSP violations in the widget.
 *
 * Run (needs the built dist and a bpc-agent state file with alice, bob and carol):
 *   BPC_AGENT_ID=kosmo-e2e npx playwright test --project=element
 *
 * Rush help is played in local.spec.ts only: swarms come every 6 to 8 hours of real server time
 * (the act timestamps are the server's), so a rush cannot be waited for in an Element run.
 */
import { test, expect, type Browser, type BrowserContext, type Frame, type Page } from "@playwright/test";
import type { Room } from "../../packages/sim/src/index";
import { CSP_PROBE, cspOf, errorsOf, joinKiosk, modalOk, openShop, settled, snap, tab } from "../lib/kosmo";
import {
  accounts, addWidget, approveWidget, createRoom, hasAccounts, invite, joinRoom, leaveRoom, login, openRoom, signOutAll, userContext,
  widgetFrame, widgetUrl, type Acct,
} from "../lib/element";

test.describe.configure({ mode: "serial" });
test.skip(!hasAccounts(), "set BPC_AGENT_ID to a bpc-agent state file with alice, bob and carol");

/** the bpc-agent roles that play: founder, second player, late joiner (KOSMO_ROLES=alice,bob,dora) */
const ROLES = (process.env.KOSMO_ROLES ?? "alice,bob,carol").split(",").map((r) => r.trim());
if (ROLES.length !== 3) throw new Error("KOSMO_ROLES needs three bpc-agent roles");
const [R1, R2, R3] = ROLES as [string, string, string];

interface Seat {
  acct: Acct;
  ctx: BrowserContext;
  page: Page;
  frame: Frame;
  errs: string[];
}

/** what every client must agree on, and that does not move with the clock between two reads */
function facts(r: Room | null) {
  if (!r) return null;
  return Object.fromEntries(
    Object.entries(r.players)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, p]) => [m, { name: p.name, bld: p.bld, veh: p.veh, giftsSent: p.stats.giftsSent, queued: p.builds.map((b) => `${b.id}${b.L}`) }]),
  );
}

async function seatUp(browser: Browser, acct: Acct, roomId: string, base: string): Promise<Seat> {
  const ctx = await userContext(browser, CSP_PROBE);
  const page = await ctx.newPage();
  const errs: string[] = [];
  const origin = new URL(base).origin;
  page.on("console", (m) => {
    if (m.type() === "error" && m.location().url.startsWith(origin)) errs.push(`console: ${m.text()}`);
  });
  await login(page, acct);
  const seat = { acct, ctx, page, frame: null as unknown as Frame, errs };
  await openWidget(seat, roomId, base);
  return seat;
}

async function openWidget(seat: Seat, roomId: string, base: string) {
  await openRoom(seat.page, roomId);
  seat.frame = await widgetFrame(seat.page, base);
  // the capability prompt comes after the iframe loaded; the store loads once the client answered
  await expect
    .poll(
      async () => {
        const up = await seat.frame.evaluate(() => (window as unknown as { kosmo?: { store: { loaded: boolean } } }).kosmo?.store.loaded === true).catch(() => false);
        if (!up) await approveWidget(seat.page, 1);
        return up;
      },
      { timeout: 90_000, intervals: [1000] },
    )
    .toBe(true);
  await openShop(seat.frame);
}

for (const kind of ["plain", "e2ee"] as const) {
  test.describe(`${kind} room`, () => {
    let base = "";
    let roomId = "";
    let A: Seat; // alice founds the season
    let B: Seat; // bob
    let users: Record<string, Acct>;

    test.beforeAll(async ({}, info) => {
      base = String(info.project.use.baseURL);
      users = accounts();
      for (const r of ROLES) if (!users[r]) throw new Error(`the bpc-agent state has no ${r}`);
      roomId = await createRoom(users[R1]!, `Kosmo Kiosk ${kind} ${new Date().toISOString().slice(0, 16)}`, { encrypted: kind === "e2ee", invite: [users[R2]!] });
      await joinRoom(users[R2]!, roomId);
      await addWidget(users[R1]!, roomId, { url: widgetUrl(base, "&lang=en"), id: `kosmo-e2e-${kind}-${Date.now().toString(36)}`, name: "Kosmo Kiosk" });
    });

    test.afterAll(async () => {
      await signOutAll();
      for (const r of ROLES) if (users?.[r]) await leaveRoom(users[r]!, roomId);
    });

    test("two players: found a season, both open their kiosks", async ({ browser }) => {
      A = await seatUp(browser, users[R1]!, roomId, base);
      B = await seatUp(browser, users[R2]!, roomId, base);
      // in the e2ee room the button waits (E2EE_FOUND_WAIT) until the others had time to answer a hello
      await A.frame.getByTestId("found-season").click({ timeout: 60_000 });
      await expect(A.frame.getByTestId("join-go")).toBeVisible({ timeout: 60_000 });
      await expect(B.frame.getByTestId("join-go")).toBeVisible({ timeout: 60_000 });
      await joinKiosk(A.frame, "Alice");
      await joinKiosk(B.frame, "Bob");
      await settled(A.frame, 60_000);
      await settled(B.frame, 60_000);
      for (const s of [A, B])
        await expect.poll(async () => Object.keys((await snap(s.frame)).view?.players ?? {}).sort(), { timeout: 60_000 }).toEqual([users[R1]!.user_id, users[R2]!.user_id].sort());
    });

    test("build and gifts both ways reach the other player", async () => {
      await tab(A.frame, "kiosk");
      await A.frame.getByTestId("build-wheel").click();
      await settled(A.frame, 60_000);
      await expect.poll(async () => (await snap(B.frame)).view?.players[users[R1]!.user_id]?.builds.some((b) => b.id === "wheel") ?? false, { timeout: 60_000 }).toBe(true);

      for (const [from, to] of [[A, B], [B, A]] as const) {
        await tab(from.frame, "coop");
        await from.frame.getByTestId("gift-open").click();
        await from.frame.getByTestId("in-fizz").fill("10");
        await modalOk(from.frame);
        await settled(from.frame, 60_000);
        await expect
          .poll(async () => (await snap(to.frame)).view?.players[from.acct.user_id]?.trips.some((t) => t.kind === "gift" && t.to === to.acct.user_id) ?? false, { timeout: 60_000 })
          .toBe(true);
      }
      await expect.poll(async () => facts((await snap(B.frame)).sim), { timeout: 60_000 }).toEqual(facts((await snap(A.frame)).sim));
    });

    test("late join: a third player opens the room and catches up", async ({ browser }) => {
      await invite(users[R1]!, roomId, users[R3]!);
      await joinRoom(users[R3]!, roomId);
      const C = await seatUp(browser, users[R3]!, roomId, base);
      // E2EE newcomers cannot decrypt older events: checkpoints + a peer's digest bring them up
      await expect.poll(async () => facts((await snap(C.frame)).sim), { timeout: 120_000, intervals: [2000] }).toEqual(facts((await snap(A.frame)).sim));
      await expect(C.frame.getByTestId("join-go")).toBeVisible();
      await joinKiosk(C.frame, "Carol");
      await settled(C.frame, 60_000);
      await expect.poll(async () => Object.keys((await snap(A.frame)).view?.players ?? {}).length, { timeout: 60_000 }).toBe(3);
      expect([...(await errorsOf(C.frame)), ...C.errs], "uncaught errors (carol)").toEqual([]);
      expect(await cspOf(C.frame), "CSP violations (carol)").toEqual([]);
      await C.ctx.close();
    });

    test("reload: bob reloads Element and has the same room", async () => {
      // collect what the old frame saw before it goes
      B.errs.push(...(await errorsOf(B.frame)));
      const csp = await cspOf(B.frame);
      expect(csp, "CSP violations (bob, before reload)").toEqual([]);
      await B.page.reload({ waitUntil: "domcontentloaded" });
      await openWidget(B, roomId, base);
      await expect.poll(async () => facts((await snap(B.frame)).sim), { timeout: 120_000, intervals: [2000] }).toEqual(facts((await snap(A.frame)).sim));
      await expect(B.frame.getByTestId("level")).toBeVisible();
    });

    test("no uncaught errors, no CSP violations in the widget", async () => {
      for (const s of [A, B]) {
        expect([...(await errorsOf(s.frame)), ...s.errs], `uncaught errors (${s.acct.role})`).toEqual([]);
        expect(await cspOf(s.frame), `CSP violations (${s.acct.role})`).toEqual([]);
      }
    });
  });
}
