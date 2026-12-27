/*
 * Kosmo Kiosk - entry. The room connection (matrix-widget-api) is created synchronously at module
 * evaluation: Element sends its single capabilities request on iframe load, before any await would
 * have finished. The splash's "Open the shop" button is the gesture that unlocks audio.
 */
import "@fontsource/fredoka/latin-500.css";
import "@fontsource/fredoka/latin-600.css";
import "@fontsource/nunito/latin-600.css";
import "@fontsource/nunito/latin-800.css";
import "./ui/styles.css";
import { initClock } from "./clock";
import { connectRoom } from "./net/room";
import { initLang, onClientLanguage, onLang, t } from "./i18n";
import { Store } from "./state";
import { App } from "./ui/app";
import { audio } from "./audio/engine";

const q = new URLSearchParams(location.search);
initClock(q);
initLang(q);
const room = connectRoom(q);
room.onLanguage?.((l) => onClientLanguage(l));

const splash = document.getElementById("splash")!;

function splashText(ready: boolean) {
  const title = splash.querySelector("h1");
  const tag = splash.querySelector("p");
  const btn = splash.querySelector<HTMLButtonElement>("button");
  if (title) title.textContent = t("title");
  if (tag) tag.textContent = ready ? t("tagline") : t("loading");
  if (btn) {
    btn.textContent = t("openShop");
    btn.hidden = !ready;
  }
}

async function boot() {
  splashText(false);
  onLang(() => splashText(!!(window as unknown as { kosmo?: unknown }).kosmo));
  await Promise.race([document.fonts.load("600 32px Fredoka"), new Promise((r) => setTimeout(r, 1500))]).catch(() => undefined);
  const store = new Store(room);
  const app = new App(store);
  (window as unknown as { kosmo: unknown }).kosmo = { store, app, room };
  const loading = store.load();
  // the shop opens on a tap (audio needs a gesture); ?autostart=1 skips it (tests, the Player's preview)
  const go = async () => {
    audio.unlock();
    splash.classList.add("gone");
    setTimeout(() => splash.remove(), 400);
    await app.start();
  };
  const btn = splash.querySelector<HTMLButtonElement>("button")!;
  btn.addEventListener("click", () => void go(), { once: true });
  await loading;
  splashText(true);
  btn.focus();
  if (q.get("autostart") === "1") await go();
  setInterval(() => store.tick(), 1000);
}

boot().catch((e) => {
  console.error(e);
  const p = splash.querySelector("p");
  if (p) p.textContent = t("startFail", { why: String(e) });
});
