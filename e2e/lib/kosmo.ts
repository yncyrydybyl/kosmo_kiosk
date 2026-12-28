/**
 * Helpers for driving Kosmo Kiosk from Playwright.
 *
 * Test contract with the widget (apps/widget/src/main.ts): `window.kosmo = { store, app, room }` and the
 * `data-testid`s in ui/app.ts. Local play is `?mode=local&name=<n>`: tabs of one browser context share a
 * room through localStorage + BroadcastChannel.
 *
 * Time: the specs install Playwright's fake clock on the browser context (one clock for every tab), so
 * `advance()` moves all players through hours of a season at once. The sim never reads the clock, the
 * store folds up to `Date.now()`, so this is the same as waiting.
 *
 * The grind between the steps under test (getting to kiosk level 4 for Big Orders) is played by the
 * sim's own player bots (`botCmds`, packages/sim/src/bots.ts, the one source of truth the balance lab
 * uses too): the test reads the folded room, asks the bot what to do and queues the commands through
 * `store.command`, the same path as a button.
 */
import { expect, type BrowserContext, type Frame, type Page } from "@playwright/test";
import { botCmds, kioskLevel, stateHash, type BotCmd, type Room } from "../../packages/sim/src/index";

export type Target = Page | Frame;

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export function localUrl(name: string, extra = ""): string {
  return `?mode=local&name=${encodeURIComponent(name)}&autostart=1${extra}`;
}

// ------------------------------------------------------------------ errors and CSP

export interface Watch {
  errors: string[];
  csp: string[];
}

/** collect uncaught errors, console errors and CSP violations of a page and its frames */
export function watch(page: Page, w: Watch = { errors: [], csp: [] }): Watch {
  page.on("pageerror", (e) => w.errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    const txt = m.text();
    if (/Content Security Policy|Refused to (load|execute|apply|connect|frame)/i.test(txt)) w.csp.push(txt);
    else if (m.type() === "error" && !/favicon|Failed to load resource.*404/i.test(txt)) w.errors.push(`console: ${txt}`);
  });
  return w;
}

/**
 * Init script for every frame: CSP violations into window.__csp, uncaught errors and unhandled
 * rejections into window.__errs. Read them from the widget frame (inside Element the page's own
 * events belong to Element, not to the game).
 */
export const CSP_PROBE = () => {
  const w = window as unknown as { __csp?: string[]; __errs?: string[] };
  w.__csp = [];
  w.__errs = [];
  document.addEventListener("securitypolicyviolation", (e) => w.__csp!.push(`${e.violatedDirective} ${e.blockedURI}`));
  window.addEventListener("error", (e) => w.__errs!.push(`error: ${e.message}`));
  window.addEventListener("unhandledrejection", (e) => w.__errs!.push(`unhandledrejection: ${String((e as PromiseRejectionEvent).reason)}`));
};

export async function cspOf(t: Target): Promise<string[]> {
  return t.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []).catch(() => []);
}

export async function errorsOf(t: Target): Promise<string[]> {
  return t.evaluate(() => (window as unknown as { __errs?: string[] }).__errs ?? []).catch(() => []);
}

export function expectClean(w: Watch) {
  expect(w.csp, "CSP violations").toEqual([]);
  expect(w.errors, "uncaught errors").toEqual([]);
}

// ------------------------------------------------------------------ store access

export interface Snap {
  me: string;
  loaded: boolean;
  season: { n: number; start: number; seed: number } | null;
  view: Room | null;
  sim: Room | null;
  pending: number;
  acts: number;
}

/** wait until the widget is up and its store loaded */
export async function ready(t: Target, timeout = 30_000) {
  await t.waitForFunction(() => (window as unknown as { kosmo?: { store: { loaded: boolean } } }).kosmo?.store.loaded === true, null, { timeout });
}

export async function snap(t: Target): Promise<Snap> {
  return t.evaluate(() => {
    const s = (window as unknown as { kosmo: { store: any } }).kosmo.store;
    return {
      me: s.me,
      loaded: s.loaded,
      season: s.season ? { n: s.season.n, start: s.season.start, seed: s.season.seed } : null,
      view: s.view ? JSON.parse(JSON.stringify(s.view)) : null,
      sim: s.sim ? JSON.parse(JSON.stringify(s.sim)) : null,
      pending: s.pending.length,
      acts: s.acts.size,
    };
  });
}

export async function nowOf(t: Target): Promise<number> {
  return t.evaluate(() => Date.now());
}

/** wait until none of my commands is pending (all echoed back from the room) */
export async function settled(t: Target, timeout = 20_000) {
  await expect.poll(async () => (await snap(t)).pending, { timeout, message: "pending commands never confirmed" }).toBe(0);
}

/** queue commands through the store (the same path as the buttons); returns the refusals */
export async function command(t: Target, cmds: BotCmd[]): Promise<(string | null)[]> {
  return t.evaluate((cs) => {
    const s = (window as unknown as { kosmo: { store: { command(c: unknown): string | null } } }).kosmo.store;
    return cs.map((c) => s.command(c));
  }, cmds);
}

/** one bot visit: what the balance-lab bot would do now */
export async function botVisit(t: Target): Promise<number> {
  const s = await snap(t);
  if (!s.view) return 0;
  const now = await nowOf(t);
  const cmds = botCmds(s.view, s.me, now);
  const res = await command(t, cmds);
  return res.filter((r) => r === null).length;
}

export function levelOf(s: Snap): number {
  const p = s.view?.players[s.me];
  return p ? kioskLevel(p) : 0;
}

export function hashOf(room: Room): number {
  return stateHash(room);
}

/** move the shared clock of every tab forward and let timers, flushes and echoes run */
export async function advance(ctx: BrowserContext, ms: number, settleMs = 1500) {
  await ctx.clock.fastForward(ms);
  if (settleMs) await new Promise((r) => setTimeout(r, settleMs));
}

/**
 * Freeze time, fold each tab to the same instant and compare the state hashes: every client of the
 * room must agree on everything (GAME.md §6). Returns the hash.
 */
export async function expectSameState(ctx: BrowserContext, tabs: Target[]): Promise<number> {
  const t0 = await nowOf(tabs[0]!);
  await ctx.clock.pauseAt(t0 + 5_000);
  try {
    const hashes: number[] = [];
    for (const t of tabs) {
      await t.evaluate(() => (window as unknown as { kosmo: { store: { tick(): void } } }).kosmo.store.tick());
      const s = await snap(t);
      expect(s.sim, "folded room").not.toBeNull();
      hashes.push(hashOf(s.sim!));
    }
    expect(new Set(hashes).size, `state hashes differ: ${hashes.join(", ")}`).toBe(1);
    return hashes[0]!;
  } finally {
    await ctx.clock.resume();
  }
}

/**
 * Collects what the widget reports to a Marcade host (io.marcade.medal / io.marcade.progress). Local
 * mode has no host, so the test plugs a fake `room.marcade` in; the game calls it exactly like the
 * Marcade app's widget API action.
 */
export async function fakeMarcadeHost(t: Target) {
  await t.evaluate(() => {
    const w = window as unknown as { kosmo: { room: { marcade?: unknown } }; __marcade?: { action: string; data: unknown }[] };
    w.__marcade = w.__marcade ?? [];
    w.kosmo.room.marcade = async (action: string, data: unknown) => {
      w.__marcade!.push({ action, data });
      return { earned: true };
    };
  });
}

export async function marcadeCalls(t: Target): Promise<{ action: string; data: { id?: string } }[]> {
  return t.evaluate(() => (window as unknown as { __marcade?: { action: string; data: { id?: string } }[] }).__marcade ?? []);
}

// ------------------------------------------------------------------ UI flows

export async function openShop(t: Target) {
  // ?autostart=1 skips the splash; without it the "Open the shop" button is the gesture for audio
  // A splash that is fading out (`.gone`, pointer-events: none) still counts as visible for Playwright,
  // and with the fake clock its removal timer only runs when the test moves time. Click only a live
  // button, and accept that autostart may win the race between the check and the click.
  const btn = t.locator("#splash:not(.gone) button:not([hidden])");
  if (await btn.isVisible().catch(() => false)) await btn.click({ timeout: 5_000 }).catch(() => undefined);
  await expect(t.getByTestId("tab-kiosk")).toBeVisible({ timeout: 20_000 });
}

export async function joinKiosk(t: Target, name?: string) {
  if (name) await t.getByTestId("join-name").fill(name);
  await t.getByTestId("join-go").click();
  await expect(t.getByTestId("join-go")).toBeHidden({ timeout: 20_000 });
}

export async function tab(t: Target, k: "kiosk" | "garage" | "coop" | "map") {
  await t.getByTestId(`tab-${k}`).click();
}

export async function modalOk(t: Target) {
  await t.getByTestId("modal-ok").click();
  await expect(t.getByTestId("modal-ok")).toBeHidden();
}
