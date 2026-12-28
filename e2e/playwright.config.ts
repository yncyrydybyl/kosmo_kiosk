/**
 * Kosmo Kiosk e2e (standalone npm project, so Playwright never leaks into the workspaces).
 *
 *   npm run build -w @kosmo/widget                 # the specs test the built dist with the production CSP
 *   cd e2e && npm ci
 *   npx playwright test --project=local            # two tabs, ?mode=local, fake clock
 *   npx playwright test --project=sizes            # 380x700 and 1280x720, EN and DE
 *   BPC_AGENT_ID=<id> npx playwright test --project=element   # real Element, 2p, plain + E2EE
 *
 * Env:
 *   KOSMO_URL   test a served widget (e.g. a preview) instead of the local servers below
 *   KOSMO_E2E_PORT / KOSMO_E2E_HTTPS_PORT   ports of the local servers (default 4476 / 8476)
 *   HEADED=1    watch it
 */
import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, "../apps/widget/dist");
const REMOTE = process.env.KOSMO_URL;

// override when the defaults are taken (several checkouts or agents on one machine)
export const LOCAL_PORT = Number(process.env.KOSMO_E2E_PORT ?? 4476);
export const HTTPS_PORT = Number(process.env.KOSMO_E2E_HTTPS_PORT ?? 8476);

if (!REMOTE && !existsSync(resolve(DIST, "index.html"))) {
  throw new Error("apps/widget/dist is missing: run `npm run build -w @kosmo/widget` in the repo root first");
}

// only start the servers the selected projects need (all when no --project is given)
const argv = process.argv.join(" ");
const picked = [...argv.matchAll(/--project[= ](\S+)/g)].map((m) => m[1]);
const wants = (p: string) => picked.length === 0 || picked.includes(p);

const servers: Extract<NonNullable<PlaywrightTestConfig["webServer"]>, unknown[]> = [];
if (!REMOTE && (wants("local") || wants("sizes")))
  servers.push({
    // built widget with the production CSP, so CSP bugs fail here first
    command: `node lib/serve.ts --dir ${DIST} --port ${LOCAL_PORT} --csp`,
    url: `http://127.0.0.1:${LOCAL_PORT}/healthz`,
    reuseExistingServer: false,
    cwd: HERE,
  });
if (!REMOTE && wants("element"))
  servers.push({
    command: `node lib/serve.ts --dir ${DIST} --port ${HTTPS_PORT} --https --csp`,
    url: `https://localhost:${HTTPS_PORT}/healthz`,
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
    cwd: HERE,
  });

const headless = !process.env.HEADED;
// two tabs share one window: without these the background tab is throttled
const NO_THROTTLE = ["--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"];
/** a public Element origin framing https://localhost with a self-signed cert (test browser only) */
export const ELEMENT_CHROMIUM_ARGS = [
  "--disable-web-security",
  "--allow-running-insecure-content",
  "--ignore-certificate-errors",
  "--disable-features=BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessRespectPreflightResults,LocalNetworkAccessChecks,IsolateOrigins,site-per-process",
  "--autoplay-policy=no-user-gesture-required",
];

export default defineConfig({
  testDir: "tests",
  outputDir: "test-results",
  timeout: 240_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    ignoreHTTPSErrors: true,
    actionTimeout: 15_000,
    navigationTimeout: 60_000,
  },
  webServer: servers,
  projects: [
    {
      name: "local",
      testMatch: /local\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 720 },
        baseURL: REMOTE ?? `http://127.0.0.1:${LOCAL_PORT}/`,
        launchOptions: { headless, args: ["--autoplay-policy=no-user-gesture-required", ...NO_THROTTLE] },
      },
    },
    {
      name: "sizes",
      testMatch: /sizes\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: REMOTE ?? `http://127.0.0.1:${LOCAL_PORT}/`,
        launchOptions: { headless, args: NO_THROTTLE },
      },
    },
    {
      name: "element",
      testMatch: /element\.spec\.ts/,
      timeout: 900_000,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1400, height: 950 },
        baseURL: REMOTE ?? `https://localhost:${HTTPS_PORT}/`,
        launchOptions: { headless, args: [...ELEMENT_CHROMIUM_ARGS, ...NO_THROTTLE] },
      },
    },
  ],
});
