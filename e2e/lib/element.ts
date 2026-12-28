/**
 * Real Element Web on the Black Pony Club test server (chat.blackpony.club / matrix.blackpony.club).
 * Patterns from Antastic's e2e/lib/element.ts and Sorting Socks' e2e/multiplayer/lib2p.ts:
 *
 * - Accounts come from the bpc-agent state file at run time (agents/.state/<BPC_AGENT_ID>.json, made with
 *   `BPC_AGENT_ID=kosmo-e2e ./bpc-agent register alice|bob|carol`). Nothing secret lives in this repo and
 *   nothing here prints a token or a password.
 * - Element login is the MAS OIDC password flow; every login is a new MAS session (= a device), so each
 *   context's grant is revoked when it closes (MAS has a per-user device limit).
 * - The widget is added with an `im.vector.modular.widgets` state event plus `io.element.widgets.layout`.
 */
import type { Browser, BrowserContext, Frame, Page } from "@playwright/test";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const ELEMENT = process.env.ELEMENT_URL ?? "https://chat.blackpony.club";
export const HOMESERVER = process.env.HOMESERVER_URL ?? "https://matrix.blackpony.club";

export interface Acct {
  role: string;
  localpart: string;
  user_id: string;
  password: string;
  access_token: string;
}

const AGENT = process.env.BPC_AGENT_ID ?? "";
const STATE = process.env.BPC_STATE ?? (AGENT ? `/home/t/projects/blackponyclub/services/bpc-ess/agents/.state/${AGENT}.json` : "");

export function hasAccounts(): boolean {
  return !!STATE && existsSync(STATE);
}

export function accounts(): Record<string, Acct> {
  if (!hasAccounts()) throw new Error("set BPC_AGENT_ID (or BPC_STATE) to a bpc-agent state file with alice, bob and carol");
  const st = JSON.parse(readFileSync(STATE, "utf8")) as { users: Record<string, Omit<Acct, "role">> };
  return Object.fromEntries(Object.entries(st.users).map(([role, u]) => [role, { role, ...u }]));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ client-server API (test tokens)

export async function cs<T = any>(a: Acct, method: string, path: string, body?: unknown): Promise<T> {
  for (let i = 0; ; i++) {
    const r = await fetch(`${HOMESERVER}/_matrix/client/v3${path}`, {
      method,
      headers: { Authorization: `Bearer ${a.access_token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const txt = await r.text();
    if (r.ok) return (txt ? JSON.parse(txt) : {}) as T;
    const wait = /"retry_after_ms":\s*(\d+)/.exec(txt);
    if (r.status === 429 && wait && i < 8) {
      await sleep(Number(wait[1]) + 200);
      continue;
    }
    throw new Error(`${method} ${path.split("?")[0]} -> ${r.status} ${txt.slice(0, 200)}`);
  }
}

export async function createRoom(owner: Acct, name: string, o: { encrypted?: boolean; invite?: Acct[] } = {}) {
  const initial_state: object[] = [];
  if (o.encrypted) initial_state.push({ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } });
  const r = await cs<{ room_id: string }>(owner, "POST", "/createRoom", {
    name: `[${AGENT || "kosmo"}] ${name}`,
    preset: "private_chat",
    invite: (o.invite ?? []).map((u) => u.user_id),
    initial_state,
  });
  return r.room_id;
}

export async function invite(by: Acct, roomId: string, who: Acct) {
  await cs(by, "POST", `/rooms/${encodeURIComponent(roomId)}/invite`, { user_id: who.user_id });
}

export async function joinRoom(a: Acct, roomId: string) {
  await cs(a, "POST", `/join/${encodeURIComponent(roomId)}`, {});
}

export async function leaveRoom(a: Acct, roomId: string) {
  await cs(a, "POST", `/rooms/${encodeURIComponent(roomId)}/leave`, {}).catch(() => undefined);
}

/** the widget URL template Element expands; Element appends widgetId and parentUrl itself */
export function widgetUrl(base: string, extra = ""): string {
  return (
    base.replace(/\/?$/, "/") +
    "?widgetId=$matrix_widget_id&userId=$matrix_user_id&roomId=$matrix_room_id&displayName=$matrix_display_name" +
    "&theme=$org.matrix.msc2873.client_theme&clientLanguage=$org.matrix.msc2873.client_language&clientId=$org.matrix.msc2873.client_id" +
    extra
  );
}

export async function addWidget(a: Acct, roomId: string, o: { url: string; id: string; name: string }) {
  const r = encodeURIComponent(roomId);
  await cs(a, "PUT", `/rooms/${r}/state/im.vector.modular.widgets/${encodeURIComponent(o.id)}`, {
    type: "m.custom",
    url: o.url,
    name: o.name,
    id: o.id,
    creatorUserId: a.user_id,
    waitForIframeLoad: true,
    data: { title: o.name },
  });
  await cs(a, "PUT", `/rooms/${r}/state/io.element.widgets.layout/`, {
    widgets: { [o.id]: { container: "center", index: 0, width: 100, height: 100 } },
  });
}

// ------------------------------------------------------------------ MAS session hygiene

interface Grant { key: string; tokenUrl?: string; clientId?: string; refresh?: string; access?: string; revoked?: boolean }
const grants = new Map<BrowserContext, Grant>();
const GRANTS_FILE = join(tmpdir(), "kosmo-e2e-mas-grants.json");
const readGrants = (): Record<string, Grant> => {
  try {
    return JSON.parse(readFileSync(GRANTS_FILE, "utf8")) as Record<string, Grant>;
  } catch {
    return {};
  }
};
function persist(g: Grant, keep: boolean) {
  const all = readGrants();
  if (keep && g.tokenUrl && g.clientId && (g.refresh || g.access)) all[g.key] = g;
  else delete all[g.key];
  writeFileSync(GRANTS_FILE, JSON.stringify(all), { mode: 0o600 });
}
let leftoversDone = false;
async function revokeLeftovers() {
  if (leftoversDone) return;
  leftoversDone = true;
  for (const g of Object.values(readGrants())) await revokeGrant(g).catch(() => false);
}

function trackSession(ctx: BrowserContext) {
  const g: Grant = { key: `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}` };
  grants.set(ctx, g);
  const hs = new URL(HOMESERVER).origin;
  ctx.on("request", (req) => {
    const url = req.url();
    if (req.method() === "POST" && /\/oauth2\/token$/.test(url.split("?")[0]!)) {
      g.tokenUrl = url.split("?")[0];
      const id = new URLSearchParams(req.postData() ?? "").get("client_id");
      if (id) g.clientId = id;
    } else if (url.startsWith(hs + "/_matrix/client/")) {
      const auth = req.headers()["authorization"];
      if (auth?.startsWith("Bearer ") && g.access !== auth.slice(7)) {
        g.access = auth.slice(7);
        persist(g, true);
      }
    }
  });
  ctx.on("response", (res) => {
    if (res.request().method() !== "POST" || !/\/oauth2\/token$/.test(res.url().split("?")[0]!) || !res.ok()) return;
    void res
      .json()
      .then((j: { access_token?: string; refresh_token?: string }) => {
        if (j.access_token) g.access = j.access_token;
        if (j.refresh_token) g.refresh = j.refresh_token;
        persist(g, true);
      })
      .catch(() => undefined);
  });
  const close = ctx.close.bind(ctx);
  ctx.close = async (o?: Parameters<BrowserContext["close"]>[0]) => {
    try {
      await close(o);
    } finally {
      const gr = grants.get(ctx);
      if (gr && (await revokeGrant(gr))) grants.delete(ctx);
    }
  };
}

async function revokeGrant(g: Grant): Promise<boolean> {
  if (g.revoked) return true;
  if (!g.tokenUrl || !g.clientId || !(g.refresh || g.access)) return false;
  const url = g.tokenUrl.replace(/\/oauth2\/token$/, "/oauth2/revoke");
  for (const [token, hint] of [[g.refresh, "refresh_token"], [g.access, "access_token"]] as const) {
    if (!token) continue;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token, token_type_hint: hint, client_id: g.clientId }),
    }).catch(() => null);
    if (res?.ok) {
      g.revoked = true;
      persist(g, false);
      return true;
    }
  }
  persist(g, false);
  return false;
}

/** close every tracked context and end its MAS session (afterAll of every Element spec) */
export async function signOutAll() {
  for (const ctx of [...grants.keys()]) await ctx.close().catch(() => undefined);
}

export async function userContext(browser: Browser, init?: () => void) {
  await revokeLeftovers();
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1400, height: 950 } });
  if (init) await ctx.addInitScript(init);
  trackSession(ctx);
  return ctx;
}

// ------------------------------------------------------------------ Element UI

async function loadLogin(page: Page) {
  for (let i = 0; i < 6; i++) {
    try {
      await page.goto(`${ELEMENT}/#/login`, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForTimeout(2500);
      const bad = await page.getByText(/misconfigured|Unexpected error/i).count().catch(() => 0);
      if (!bad) return;
    } catch {
      /* retry */
    }
  }
}

/** MAS OIDC password login; returns when Element's room list is visible */
export async function login(page: Page, a: Acct) {
  await loadLogin(page);
  await page.getByRole("button", { name: /continue|sign in|anmelden/i }).first().click({ timeout: 20_000 }).catch(() => undefined);
  await page.waitForURL(/account\.blackpony\.club/, { timeout: 45_000 }).catch(() => undefined);
  const user = page.locator('input[name="username"]');
  if (await user.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false)) {
    await user.fill(a.localpart);
    await page.locator('input[name="password"]').fill(a.password);
    await page.locator('button[type="submit"], button:has-text("Continue"), button:has-text("Sign in")').first().click();
    await page.waitForTimeout(3500);
    if (await page.locator("text=/invalid|incorrect|wrong credentials/i").count().catch(() => 0)) throw new Error(`MAS refused the login of ${a.role}`);
    const consent = page.getByRole("button", { name: /continue|allow|authori/i }).first();
    if (await consent.isVisible({ timeout: 3000 }).catch(() => false)) await consent.click().catch(() => undefined);
  }
  await page.waitForURL(/chat\.blackpony\.club/, { timeout: 45_000 });
  await dismissVerification(page);
  await page.locator(".mx_LeftPanel, .mx_RoomList, [aria-label='Room list'], .mx_HomePage").first().waitFor({ state: "visible", timeout: 60_000 });
  await dismissToasts(page);
}

export async function dismissToasts(page: Page) {
  for (const name of [/^not now$/i, /^dismiss$/i, /^later$/i]) {
    const b = page.getByRole("button", { name }).first();
    if (await b.isVisible({ timeout: 1500 }).catch(() => false)) await b.click().catch(() => undefined);
  }
}

/** get past Element's post-login security screens (skip verification, or reset the identity) */
export async function dismissVerification(page: Page, timeout = 90_000) {
  const deadline = Date.now() + timeout;
  const vis = (l: ReturnType<Page["locator"]>) => l.isVisible({ timeout: 300 }).catch(() => false);
  const btn = (rx: RegExp) => page.getByRole("button", { name: rx }).last();
  let quietSince = 0;
  while (Date.now() < deadline) {
    const skip = page.locator('[aria-label="Skip verification for now"], .mx_CompleteSecurity_skip').first();
    if (await vis(skip)) {
      await skip.click().catch(() => undefined);
      await page.waitForTimeout(800);
      const later = btn(/i'll verify later|verify later/i);
      if (await vis(later)) await later.click().catch(() => undefined);
      quietSince = 0;
      continue;
    }
    if (await vis(btn(/continue to account/i))) {
      const popupP = page.context().waitForEvent("page", { timeout: 20_000 }).catch(() => null);
      await btn(/continue to account/i).click();
      const popup = await popupP;
      if (popup) {
        await popup.waitForLoadState("domcontentloaded").catch(() => undefined);
        await popup.getByRole("button", { name: /finish reset|reset|allow|continue/i }).first().click({ timeout: 30_000 }).catch(() => undefined);
        await page.waitForTimeout(2500);
        await popup.close().catch(() => undefined);
      }
      await btn(/^retry$/i).click({ timeout: 10_000 }).catch(() => undefined);
      await page.waitForTimeout(3000);
      quietSince = 0;
      continue;
    }
    if (await vis(btn(/can't confirm/i))) {
      await btn(/can't confirm/i).click().catch(() => undefined);
      await page.waitForTimeout(1200);
      await btn(/^continue$/i).click({ timeout: 5000 }).catch(() => undefined);
      await page.waitForTimeout(2000);
      quietSince = 0;
      continue;
    }
    if ((await vis(page.getByText(/Device verified/i).first())) && (await vis(btn(/^done$/i)))) {
      await btn(/^done$/i).click().catch(() => undefined);
      await page.waitForTimeout(1000);
      quietSince = 0;
      continue;
    }
    const app = await vis(page.locator(".mx_LeftPanel, .mx_RoomView").first());
    const blocking = await vis(page.getByText(/Confirm your (digital )?identity|Verify this device/i).first());
    if (app && !blocking) {
      if (!quietSince) quietSince = Date.now();
      if (Date.now() - quietSince > 5000) return;
    } else quietSince = 0;
    await page.waitForTimeout(700);
  }
}

export async function openRoom(page: Page, roomId: string) {
  await page.goto(`${ELEMENT}/#/room/${roomId}`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.locator(".mx_RoomView").first().waitFor({ state: "visible", timeout: 60_000 });
  await page.waitForTimeout(1500);
  await dismissToasts(page);
}

/** click every consent Element shows for the widget ("Continue", capabilities with "Remember", ...) */
export async function approveWidget(page: Page, rounds = 4) {
  const names = [/^continue$/i, /^approve$/i, /^allow$/i, /^accept$/i, /^load$/i];
  for (let r = 0; r < rounds; r++) {
    let clicked = false;
    for (const box of await page.locator(".mx_Dialog input[type=checkbox]:not(:checked)").all()) {
      const label = (await box.evaluate((el) => el.closest("label,div")?.textContent ?? "").catch(() => "")) || "";
      if (/remember/i.test(label)) await box.check({ force: true }).catch(() => undefined);
    }
    for (const rx of names) {
      const b = page.getByRole("button", { name: rx }).first();
      if (await b.isVisible({ timeout: 300 }).catch(() => false)) {
        await b.click({ timeout: 4000 }).catch(() => undefined);
        clicked = true;
        await page.waitForTimeout(400);
      }
    }
    if (!clicked) {
      if (r > 0) break;
      await page.waitForTimeout(1500);
    } else await page.waitForTimeout(800);
  }
}

async function pinAndMaximise(page: Page) {
  if (!(await page.locator(".mx_AppTile").first().isVisible({ timeout: 2000 }).catch(() => false))) {
    await page.locator('[aria-label="Room info"]').first().click({ timeout: 6000 }).catch(() => undefined);
    await page.getByText(/^Extensions$/).first().click({ timeout: 6000 }).catch(() => undefined);
    await page.locator(".mx_ExtensionsCard_app_pinToggle").first().click({ timeout: 6000 }).catch(() => undefined);
    await page.waitForTimeout(1500);
  }
  const max = page.locator('[aria-label="Maximise"]').first();
  if (await max.isVisible({ timeout: 2000 }).catch(() => false)) await max.click({ timeout: 6000 }).catch(() => undefined);
}

/** wait for the widget iframe (by origin) and return its Frame, approving consent on the way */
export async function widgetFrame(page: Page, base: string, timeout = 90_000): Promise<Frame> {
  const origin = new URL(base).origin;
  const deadline = Date.now() + timeout;
  let triedPin = false;
  while (Date.now() < deadline) {
    const f = page.frames().find((fr) => fr.url().startsWith(origin) && fr.url().includes("widgetId="));
    if (f) {
      const up = await f.evaluate(() => !!(window as unknown as { kosmo?: unknown }).kosmo).catch(() => false);
      if (up) return f;
    }
    await approveWidget(page, 1);
    if (!triedPin && Date.now() > deadline - timeout + 15_000) {
      triedPin = true;
      await pinAndMaximise(page);
    }
    await page.waitForTimeout(700);
  }
  throw new Error(`widget iframe ${origin} did not come up`);
}
