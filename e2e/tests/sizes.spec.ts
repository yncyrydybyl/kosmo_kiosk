/**
 * Every screen at 380x700 (phone) and 1280x720, in English and German (GAME.md §11): nothing wider than
 * the screen, no clipped labels in buttons, pills and tabs, no raw i18n keys, no uncaught errors and
 * no CSP violations. Screenshots go to e2e/results/ for a human look.
 */
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { CSP_PROBE, HOUR, MIN, advance, cspOf, expectClean, joinKiosk, localUrl, openShop, ready, settled, tab, watch } from "../lib/kosmo";

const RESULTS = new URL("../results/", import.meta.url).pathname;
mkdirSync(RESULTS, { recursive: true });

const SIZES = [
  { name: "phone", width: 380, height: 700 },
  { name: "desktop", width: 1280, height: 720 },
] as const;
const LANGS = ["en", "de"] as const;

/** layout problems on the current screen */
async function problems(p: Page): Promise<string[]> {
  return p.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    if (document.documentElement.scrollWidth > vw + 1) out.push(`page is ${document.documentElement.scrollWidth}px wide at ${vw}px`);
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
    };
    // a strip that scrolls sideways (What's ready off the Kiosk tab) may hold rows past the edge and
    // shortens them with an ellipsis on purpose: the full text is on the Kiosk tab
    const inScroller = (el: Element) => {
      for (let a = el.parentElement; a; a = a.parentElement) if (/auto|scroll/.test(getComputedStyle(a).overflowX) && a.scrollWidth > a.clientWidth) return true;
      return false;
    };
    for (const el of document.querySelectorAll<HTMLElement>("button, .pill, .tab, h1, h2, .lvl")) {
      if (!visible(el) || inScroller(el)) continue;
      const r = el.getBoundingClientRect();
      const label = (el.innerText || el.getAttribute("aria-label") || el.className).trim().replace(/\s+/g, " ").slice(0, 40);
      if (r.right > vw + 1 || r.left < -1) out.push(`off screen: "${label}" (${Math.round(r.left)}..${Math.round(r.right)})`);
      // text cut off inside its box (ellipsis or overflow hidden)
      for (const t of [el, ...el.querySelectorAll<HTMLElement>("span, b, small")]) {
        if (!visible(t) || !t.innerText.trim()) continue;
        if (t.scrollWidth > t.clientWidth + 2 && getComputedStyle(t).overflow !== "visible") out.push(`clipped: "${t.innerText.trim().slice(0, 40)}" in "${label}"`);
      }
    }
    // raw i18n keys such as "coop.help" or "{n}" placeholders that were never filled in
    const text = document.body.innerText;
    for (const m of text.matchAll(/(?:^|\s)([a-z]+\.[a-z][A-Za-z]+(?:\.[A-Za-z]+)*)(?=\s|$)/g)) out.push(`raw key: ${m[1]}`);
    for (const m of text.matchAll(/\{[a-z]+\}/g)) out.push(`unfilled: ${m[0]}`);
    return out;
  });
}

for (const size of SIZES)
  for (const lang of LANGS) {
    test(`${size.name} ${size.width}x${size.height} ${lang}`, async ({ browser }) => {
      const ctx = await browser.newContext({ viewport: { width: size.width, height: size.height }, hasTouch: size.name === "phone" });
      await ctx.addInitScript(CSP_PROBE);
      await ctx.clock.install();
      const w = watch(await ctx.newPage());
      const p = ctx.pages()[0]!;
      const shot = (n: string) => p.screenshot({ path: `${RESULTS}sizes-${size.name}-${lang}-${n}.png` });
      const found: string[] = [];
      const check = async (where: string) => {
        for (const x of await problems(p)) found.push(`${where}: ${x}`);
      };

      // splash (without autostart: the "Open the shop" button is the audio gesture)
      await p.goto(localUrl("Ada", `&lang=${lang}`).replace("&autostart=1", ""));
      await ready(p);
      await expect(p.locator("#splash button")).toBeVisible();
      await check("splash");
      await shot("1-splash");
      await openShop(p);

      await expect(p.getByTestId("found-season")).toBeVisible();
      await check("found");
      await shot("2-found");
      await p.getByTestId("found-season").click();

      await expect(p.getByTestId("join-go")).toBeVisible();
      await check("join");
      await shot("3-join");
      await joinKiosk(p, lang === "de" ? "Änni" : "Ada");
      await settled(p);
      await advance(ctx, 5 * MIN);

      for (const k of ["kiosk", "garage", "coop", "map"] as const) {
        await tab(p, k);
        await p.waitForTimeout(300);
        await check(k);
        await shot(`4-${k}`);
      }

      await p.getByTestId("settings").click();
      await expect(p.locator(".modal, [role=dialog]").first()).toBeVisible();
      await check("settings");
      await shot("5-settings");
      await p.keyboard.press("Escape");

      // a few hours later: finished builds, a crowd announced, the feed full
      await advance(ctx, 7 * HOUR);
      await tab(p, "kiosk");
      await p.waitForTimeout(300);
      await check("kiosk later");
      await shot("6-kiosk-later");

      expect(found, found.join("\n")).toEqual([]);
      w.csp.push(...(await cspOf(p)));
      expectClean(w);
      await ctx.close();
    });
  }
