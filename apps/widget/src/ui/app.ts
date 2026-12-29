/**
 * Screens: the planet scene on top, the What's ready strip, the active tab's cards, the bottom tab
 * bar (Kiosk, Garage, Co-op, Map), modals for multi-field commands, toasts and flyers. DOM over the
 * Pixi scene; everything the player sees goes through t() (EN/DE).
 *
 * Rendering: a tab is re-rendered when its signature changes (levels, queues, trips, crowds,
 * orders, stock in steps of 5 units, language, pending commands); countdowns, progress bars and the
 * resource counters are updated every second in place.
 */
import {
  BUILDINGS, C, CAP, HUM_GIVE, JINGLE_LEVEL, PROD, RECIPES, UNLOCK, VEH_COST, VEH_TIME, VEH_UNLOCK, VEHICLES, buildCostFor, buildTimeFor,
  caps, catchUpPct, levelsBehind, queueMax, claimCost, fleetMax, homePos, kioskLevel, researchCost, researchTime, seasonEnd, shiftStars, speedPct, stageCost, travelMs,
  utcDay, DEPOT, ORDER_LEVEL, CLAIM_LEVEL,
  type BotCmd, type BuildingId, type Player, type RecipeId, type Res, type Room, type VehId,
} from "@kosmo/sim";
import { AWNINGS, SIGN_COLORS, buildingIcon, crateIcon, kioskIcon, machineIcon, moonIcon, nomlingIcon, recipeIcon, resIcon, vehicleIcon } from "../art/draw";
import { audio, sfx } from "../audio/engine";
import { now } from "../clock";
import { dur, getLang, onLang, setLang, t, units, unitsShort } from "../i18n";
import { MapView } from "../render/map";
import { Scene, type SceneFx } from "../render/scene";
import type { Store, StoreFx } from "../state";
import {
  canStillHelp, emptySeen, flyingOrders, giftsComing, giftsToMe, gluttonNear, helpersOf, incomingForMe, moonList, nextSwarmAt, openOrders, powerPct, readyRows,
  recap, seasonDay, vehHome, visibleSwarms, zipsHome, type ReadyRow, type Seen,
} from "./derive";
import { Fullscreen } from "./fullscreen";
import { motion } from "./motion";

type Tab = "kiosk" | "garage" | "coop" | "map";
const TABS: Tab[] = ["kiosk", "garage", "coop", "map"];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const ICON_EXPAND = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_COLLAPSE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_GEAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.4" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;
const TAB_ICON: Record<Tab, () => string> = {
  kiosk: () => kioskIcon(0, 0),
  garage: () => vehicleIcon("zip"),
  coop: () => nomlingIcon(1, "happy"),
  map: () => moonIcon(2, false),
};
const DEPART = [600, 1800, 3600, 3 * 3600, 6 * 3600];

function restart(el: Element | null, cls: string) {
  if (!el) return;
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

export class App {
  private ui: HTMLElement;
  private scene: Scene | null = null;
  private mapView: MapView | null = null;
  private tab: Tab;
  private seen: Seen;
  private seenKey: string;
  private sig = "";
  private screen = "";
  private renderTimer = 0;
  private selMoon = -1;
  private fs: Fullscreen;
  private flyers = 0;
  private toasts: string[] = [];
  private toastTimer = 0;
  private modalOpen = false;
  private join = { name: "", sign: 0, awning: 0, sent: false };
  private started = false;
  private debug = new URLSearchParams(location.search).get("debug") === "1";

  constructor(private store: Store) {
    this.ui = document.getElementById("ui")!;
    this.fs = new Fullscreen(store.room);
    this.fs.onChange(() => this.updateFs());
    const scope = `${store.me}|${store.room.roomId}`;
    this.seenKey = `kosmo.seen.${scope}`;
    this.seen = { ...emptySeen(), ...this.read<Partial<Seen>>(this.seenKey, {}) };
    const tab = this.read<string>("kosmo.tab", "kiosk");
    this.tab = (TABS as string[]).includes(tab) ? (tab as Tab) : "kiosk";
    this.join.name = (store.room.myName || "").replace(/^@/, "").split(":")[0]!.slice(0, 20);
    this.join.sign = Math.abs([...store.me].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 8;
    this.join.awning = Math.abs([...store.me].reduce((a, c) => (a * 17 + c.charCodeAt(0)) | 0, 3)) % 8;
  }

  private read<T>(k: string, d: T): T {
    try {
      const v = localStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : d;
    } catch {
      return d;
    }
  }
  private write(k: string, v: unknown) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* memory only */
    }
  }

  // ------------------------------------------------------------------ start

  /** after "Open the shop": build the screen, start the scene and the timers */
  async start() {
    if (this.started) return;
    this.started = true;
    this.ui.innerHTML = this.shell();
    this.ui.addEventListener("click", (e) => this.onClick(e));
    this.ui.addEventListener("input", (e) => this.onInput(e));
    document.addEventListener("keydown", (e) => {
      if ((e.key === "f" || e.key === "F") && !e.ctrlKey && !e.metaKey && !e.altKey && !this.modalOpen && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        void this.toggleFs();
      }
      if (e.key === "Escape" && this.modalOpen) this.closeModal();
    });
    // every gesture resumes audio (iOS, after a background tab)
    document.addEventListener("pointerdown", () => audio.resume(), { passive: true });
    this.store.on((why) => {
      if (why === "sendFailed") this.toast(t("sendFailed"));
      if (why === "season") this.sig = "";
      this.renderSoon();
    });
    this.store.onFx((fx) => this.onFx(fx));
    onLang(() => {
      this.ui.querySelector(".tabs")!.outerHTML = this.tabsHtml();
      this.sig = "";
      this.render();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        this.store.leave();
        audio.suspend();
      } else {
        audio.resume();
        this.store.tick();
      }
    });
    window.addEventListener("pagehide", () => this.store.leave());
    const host = document.getElementById("scene")!;
    this.scene = new Scene(host);
    try {
      await this.scene.init();
    } catch (e) {
      console.error("[kosmo] scene", e);
      this.scene = null;
    }
    this.render();
    window.setInterval(() => this.second(), 1000);
    window.setInterval(() => this.store.maybeCheckpoint(), 60_000);
    if (this.debug) this.debugOverlay();
  }

  private shell() {
    return `<div class="app" data-tab="${this.tab}">
      <header class="top">
        <div class="pills">${(["fizz", "crumbs", "jam"] as const).map((r) => `<button class="pill res" data-res="${r}" data-act="pill:${r}" data-testid="pill-${r}" title="${t("res." + r)}"><img src="${resIcon(r)}" alt=""><b>0</b><small></small></button>`).join("")}
          <button class="pill hum" data-act="pill:hum" data-testid="hum" title="${t("res.hum")}"><img src="${resIcon("hum")}" alt=""><b></b></button></div>
        <span class="lvl" data-testid="level"></span>
        <button class="icon-btn" data-act="settings" data-testid="settings" aria-label="${t("settings")}" title="${t("settings")}">${ICON_GEAR}</button>
        ${this.fsButton()}
      </header>
      <div class="stage">
        <section class="scene" id="scene"></section>
        <section class="ready" id="ready" aria-live="polite"></section>
      </div>
      <main class="view" id="view"></main>
      ${this.tabsHtml()}
    </div><div class="toast" id="toast" role="status"></div>`;
  }

  /** a phone header is narrow: when a full number ("2,000") would be cut, every stock pill shows
   *  the short form ("2k") instead; the exact amount stays in the title and a tap on the pill */
  private fitPills(shorts: [HTMLElement, string][]) {
    const pills = this.ui.querySelector<HTMLElement>(".pills");
    if (!pills || !pills.clientWidth) return;
    const cut = () => pills.scrollWidth > pills.clientWidth + 1 || [...pills.children].some((c) => (c as HTMLElement).offsetParent && c.scrollWidth > c.clientWidth + 1);
    pills.classList.remove("short");
    if (!cut()) return;
    for (const [b, text] of shorts) b.textContent = text;
    pills.classList.add("short");
  }

  private tabsHtml() {
    return `<nav class="tabs">${TABS.map((k) => `<button class="tab${k === this.tab ? " on" : ""}" data-act="tab:${k}" data-testid="tab-${k}" aria-pressed="${k === this.tab}"><img src="${TAB_ICON[k]()}" alt=""><span>${t("tab." + k)}</span></button>`).join("")}</nav>`;
  }

  // ------------------------------------------------------------------ render

  private renderSoon() {
    if (this.renderTimer || !this.started) return;
    this.renderTimer = window.setTimeout(() => {
      this.renderTimer = 0;
      this.render();
    }, 120);
  }

  /** what a re-render of the screen depends on (not the clock) */
  private signature(): string {
    const s = this.store;
    const r = s.view;
    const p = s.mine();
    const n = now();
    const step = (v: number) => Math.floor(v / 5000);
    return JSON.stringify([
      this.tab, getLang(), s.season?.id, r?.ended, n >= (s.season ? seasonEnd(s.season) : Infinity), s.pending.length, s.loaded, this.selMoon, this.join.sent,
      p && [p.bld, p.rcp, p.veh, p.builds.map((j) => j.end), p.research?.end, p.make && [p.make.veh, p.make.n, p.make.done], p.trips.map((x) => x.id + x.landed), p.moons.length, p.look, p.name, p.shift, step(p.res.fizz), step(p.res.crumbs), Math.floor(p.res.jam / 1000), r ? levelsBehind(r.season, p, n) : 0],
      r && [Object.keys(r.players).length, r.swarms.map((x) => [x.k, !!x.result, n >= x.at]), visibleSwarms(r, n).map((x) => x.k), Object.values(r.orders).map((o) => [o.id, Object.keys(o.joins).length, !!o.shares, n >= o.depart]), r.machine.stage, Math.floor(r.machine.progress / 50), r.moonOwner,
        s.me && giftsComing(r, s.me, n).map((x) => x.id), s.me && giftsToMe(r, s.me).map((x) => x.id), p?.swLog[p.swLog.length - 1]?.k],
      // the "Asking the room..." wait on the found button ends by time when nobody answers the hello
      s.news.length, s.stateBlocked, s.canSaveState(), s.power ? 1 : 0, this.seen, s.foundBlocked(),
    ]);
  }

  render() {
    if (!this.started) return;
    const sig = this.signature();
    if (sig !== this.sig) {
      this.sig = sig;
      this.ui.querySelector(".app")?.setAttribute("data-tab", this.tab);
      this.ui.querySelectorAll<HTMLElement>(".tab").forEach((b) => {
        const on = b.dataset.act === "tab:" + this.tab;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      });
      const view = document.getElementById("view")!;
      // a different screen (join → kiosk, another tab) starts at the top
      const screen = `${this.tab}:${!!this.store.season}:${!!this.store.mine()}`;
      const keep = screen === this.screen ? view.scrollTop : 0;
      this.screen = screen;
      view.innerHTML = this.viewHtml();
      view.scrollTop = keep;
      document.getElementById("ready")!.innerHTML = this.readyHtml();
      if (this.tab === "map") this.drawMap();
    }
    this.second(false);
  }

  /** every second: counters, countdowns, progress bars, the scene */
  private second(tick = true) {
    if (tick) this.store.tick();
    const s = this.store;
    const p = s.mine();
    const n = now();
    // resources
    const cap = p ? caps(p, s.view!.machine.stage) : null;
    const shorts: [HTMLElement, string][] = [];
    for (const r of ["fizz", "crumbs", "jam"] as const) {
      const el = this.ui.querySelector<HTMLElement>(`.res[data-res="${r}"]`);
      if (!el) continue;
      const v = p ? p.res[r] : 0;
      const b = el.querySelector("b")!;
      b.textContent = units(v);
      shorts.push([b, unitsShort(v)]);
      el.querySelector("small")!.textContent = cap ? "/" + units(cap[r]) : "";
      el.classList.toggle("full", !!cap && v >= cap[r]);
      const amount = cap ? t("res.amount", { r: t("res." + r), n: units(v), c: units(cap[r]) }) : t("res." + r);
      el.title = amount;
      el.setAttribute("aria-label", amount);
    }
    const hum = this.ui.querySelector<HTMLElement>(".hum");
    if (hum) {
      const pct = p ? powerPct(p) : 100;
      hum.querySelector("b")!.textContent = pct + "%";
      hum.classList.toggle("short", pct < 100);
      hum.title = pct < 100 ? t("power.short", { p: pct }) : t("power.ok");
      hum.setAttribute("aria-label", hum.title);
    }
    this.fitPills(shorts);
    const lvl = this.ui.querySelector<HTMLElement>(".lvl");
    if (lvl) lvl.textContent = p ? t("kioskLevel", { n: kioskLevel(p) }) : "";
    this.ui.querySelectorAll<HTMLElement>("[data-until]").forEach((el) => {
      el.textContent = dur(Number(el.dataset.until) - n);
    });
    this.ui.querySelectorAll<HTMLElement>("[data-from]").forEach((el) => {
      const a = Number(el.dataset.from), b = Number(el.dataset.to);
      el.style.width = `${Math.max(0, Math.min(100, ((n - a) / Math.max(1, b - a)) * 100))}%`;
    });
    // a structural change (a build finished, a crowd arrived) re-renders
    if (tick && this.signature() !== this.sig) this.render();
    this.updateScene();
  }

  private updateScene() {
    const s = this.store;
    const r = s.view;
    if (!this.scene) return;
    const p = s.mine();
    const n = now();
    const look = p ? { name: p.name || s.name(s.me), sign: p.look.sign, awning: p.look.awning } : { name: this.join.name || t("title"), sign: this.join.sign, awning: this.join.awning };
    const cap = p && r ? caps(p, r.machine.stage) : null;
    this.scene.update({
      now: n,
      name: look.name,
      sign: look.sign,
      awning: look.awning,
      fizz: p && cap ? Math.min(1, p.res.fizz / cap.fizz) : 0.3,
      crumbs: p && cap ? Math.min(1, p.res.crumbs / cap.crumbs) : 0.3,
      power: p ? powerPct(p) : 100,
      wheelLevel: p?.bld.wheel ?? 0,
      home: p ? { zip: vehHome(p, "zip"), truck: vehHome(p, "truck"), barge: vehHome(p, "barge"), drone: vehHome(p, "drone") } : { zip: 2, truck: 0, barge: 0, drone: 0 },
      incoming: r ? incomingForMe(r, s.me, n) : null,
    });
  }

  // ------------------------------------------------------------------ What's ready

  private readyRowsNow(): ReadyRow[] {
    const s = this.store;
    const r = s.view;
    const p = s.mine();
    if (!r || !p) return [];
    const day = utcDay(now());
    return readyRows(r, s.me, now(), this.seen, (i) => p.shift.day === day && !!(p.shift.done & (1 << i)));
  }

  private readyHtml(): string {
    const s = this.store;
    if (!s.view || !s.mine()) return "";
    const rows = this.readyRowsNow();
    const li = rows.map((row, i) => {
      const { icon, text, cls, tap } = this.readyRow(row);
      return `<button class="rrow ${cls}" data-act="ready:${i}" data-testid="ready-${row.k}"><img src="${icon}" alt=""><span>${text}</span>${tap ? `<b>${t("ready.tap")}</b>` : ""}</button>`;
    });
    return `<h3 class="sr">${t("ready.title")}</h3>${li.join("")}`;
  }

  private readyRow(row: ReadyRow): { icon: string; text: string; cls: string; tap: boolean } {
    const s = this.store;
    const until = (ts: number) => `<em data-until="${ts}">${dur(ts - now())}</em>`;
    switch (row.k) {
      case "built": return { icon: buildingIcon(row.b), text: t("ready.built", { what: t("bld." + row.b), n: row.n }), cls: "done", tap: true };
      case "recipe": return { icon: recipeIcon(row.r), text: t("ready.recipe", { what: t("rcp." + row.r), n: row.n }), cls: "done", tap: true };
      case "gift": return { icon: crateIcon(), text: t("ready.gift", { who: esc(s.name(row.from)), what: cargoText(row.cargo) }), cls: "done", tap: true };
      case "crowd": {
        const ok = row.unserved === 0;
        const text = (ok ? t("ready.crowdAll", { n: row.n }) : t("ready.crowdSome", { n: row.n, served: row.served, unserved: row.unserved }))
          + (row.calmed ? " " + t("ready.crowdCalmed", { n: row.calmed }) : "") + (ok ? "" : " " + t("ready.crowdMore"));
        return { icon: nomlingIcon(row.swarm % 6, ok ? "cheering" : "chewing"), text, cls: ok ? "done" : "alarm", tap: true };
      }
      case "giftComing": return { icon: crateIcon(), text: t("ready.giftComing", { who: esc(s.name(row.from)), t: until(row.arrive) }), cls: "", tap: false };
      case "over": return { icon: buildingIcon("well"), text: t("ready.over"), cls: "", tap: false };
      case "rushMine": return { icon: nomlingIcon(2, "hungry"), text: t("ready.rushMine", { n: row.n, t: until(row.at) }), cls: "alarm", tap: false };
      case "rushOther": return { icon: nomlingIcon(4, "hungry"), text: t("ready.rushOther", { n: row.n, who: esc(s.name(row.who)), t: until(row.at) }), cls: row.canHelp ? "alarm" : "", tap: false };
      case "serving": return { icon: nomlingIcon(0, "chewing"), text: t("ready.serving", { who: row.who === s.me ? t("you") : esc(s.name(row.who)) }), cls: "", tap: false };
      case "practice": return { icon: nomlingIcon(1, "hungry"), text: t("ready.practice", { t: until(row.at) }), cls: "alarm", tap: false };
      case "order": return { icon: vehicleIcon("barge"), text: t("ready.order", { moon: t("moon." + row.moon), t: until(row.depart) }), cls: "", tap: false };
      case "shift": return { icon: resIcon("jam"), text: t("ready.shift", { task: t("task." + row.task) }), cls: "", tap: false };
      default: return { icon: buildingIcon("well"), text: t("ready.idle"), cls: "", tap: false };
    }
  }

  private onReady(i: number, el: HTMLElement) {
    const row = this.readyRowsNow()[i];
    if (!row) return;
    const p = this.store.mine();
    if (row.k === "built" || row.k === "recipe" || row.k === "gift") {
      if (row.k === "built") this.seen.bld[row.b] = row.n;
      else if (row.k === "recipe") this.seen.rcp[row.r] = row.n;
      else {
        this.seen.gifts = [...this.seen.gifts, row.id].slice(-60);
        for (const r of ["fizz", "crumbs", "jam"] as const) if (row.cargo[r] > 0) this.fly(el, `.res[data-res="${r}"]`, resIcon(r));
      }
      if (row.k !== "gift") this.fly(el, ".lvl", row.k === "built" ? buildingIcon(row.b) : recipeIcon(row.r));
      this.write(this.seenKey, this.seen);
      sfx("build", p ? kioskLevel(p) : 0);
      restart(el, "pop-out");
      this.renderSoon();
      return;
    }
    if (row.k === "crowd") {
      this.seen.crowd = Math.max(this.seen.crowd ?? -1, row.swarm);
      this.write(this.seenKey, this.seen);
      sfx(row.unserved === 0 ? "served" : "nibble");
      restart(el, "pop-out");
      this.renderSoon();
      return;
    }
    sfx("blip");
    if (row.k === "over" || row.k === "giftComing") return this.go("coop");
    if (row.k === "rushOther") return void (row.canHelp ? this.helpModal(row.swarm) : this.go("coop"));
    if (row.k === "order") return this.joinModal(row.id);
    if (row.k === "shift") return this.go(row.task === "make" || row.task === "research" ? "garage" : row.task === "claim" ? "map" : row.task === "build" ? "kiosk" : "coop");
    if (row.k === "idle") return this.go("kiosk");
    this.go("coop");
  }

  private go(tab: Tab) {
    this.tab = tab;
    this.write("kosmo.tab", tab);
    this.render();
    document.getElementById("view")!.scrollTop = 0;
  }

  // ------------------------------------------------------------------ tabs

  private viewHtml(): string {
    const s = this.store;
    if (!s.loaded) return `<div class="card center"><p>${t("loading")}</p></div>`;
    const n = now();
    const season = s.season;
    if (!season) return this.noSeasonHtml();
    if (n >= seasonEnd(season) || s.view?.ended) return this.seasonOverHtml();
    const p = s.mine();
    if (!p) return this.joinHtml();
    switch (this.tab) {
      case "kiosk": return this.kioskHtml(p);
      case "garage": return this.garageHtml(p);
      case "coop": return this.coopHtml(p);
      default: return this.mapHtml(p);
    }
  }

  /** the label and state of a "found a season" button: it waits while the room may still answer */
  private foundBtn(label: string, testid: string) {
    const b = this.store.foundBlocked();
    const text = b === "waiting" ? t("season.waiting") : b ? t("syncing") : label;
    return `<button class="btn big pink" data-act="found" data-testid="${testid}"${b ? " disabled" : ""}>${text}</button>`;
  }

  private noSeasonHtml() {
    const waiting = this.store.foundBlocked() === "waiting";
    return `<div class="card hero center">
      <img class="hero-img" src="${nomlingIcon(0, "happy")}" alt="">
      <h2>${t(waiting ? "season.hidden" : "season.none")}</h2><p>${t(waiting ? "season.hiddenSub" : "season.noneSub")}</p>
      ${this.foundBtn(t("season.found"), "found-season")}
    </div>`;
  }

  private seasonOverHtml() {
    const s = this.store;
    const r = s.view;
    const done = !!r && r.machine.stage >= 5;
    const rc = r ? recap(r) : null;
    const next = s.nextSeasonNumber();
    return `<div class="card hero center">
      <img class="hero-img glutton${done ? " happy" : ""}" src="${nomlingIcon(3, done ? "happy" : "chewing")}" alt="">
      <h2>${t("season.over")}</h2>
      <p>${t(done ? "glutton.happy" : "glutton.sad")}</p>
      ${rc ? `<ul class="recap">
        <li><b>${rc.served}</b>${t("recap.served")}</li><li><b>${rc.gifts}</b>${t("recap.gifts")}</li>
        <li><b>${rc.orders}</b>${t("recap.orders")}</li><li><b>${rc.stages}/5</b>${t("recap.stages")}</li>
        ${rc.helper ? `<li><b>${esc(s.name(rc.helper))}</b>${t("recap.helper")}</li>` : ""}</ul>` : ""}
      ${next ? this.foundBtn(t("season.next", { n: next }), "next-season") : ""}
    </div>`;
  }

  private joinHtml() {
    const j = this.join;
    return `<div class="card join">
      <h2>${t("join.title")}</h2><p>${t("join.sub")}</p>
      <label class="field"><span>${t("join.name")}</span><input data-in="join-name" data-testid="join-name" maxlength="20" value="${esc(j.name)}" autocomplete="off"></label>
      <div class="field"><span>${t("join.sign")}</span><div class="swatches">${SIGN_COLORS.map((c, i) => `<button class="sw${i === j.sign ? " on" : ""}" style="--c:${c}" data-act="jsign:${i}" aria-label="${i + 1}"></button>`).join("")}</div></div>
      <div class="field"><span>${t("join.awning")}</span><div class="swatches aw">${AWNINGS.map((_, i) => `<button class="sw kio${i === j.awning ? " on" : ""}" data-act="jawn:${i}" aria-label="${i + 1}"><img src="${kioskIcon(j.sign, i)}" alt=""></button>`).join("")}</div></div>
      <button class="btn big pink" data-act="join" data-testid="join-go"${j.sent ? " disabled" : ""}>${j.sent ? t("join.wait") : t("join.go")}</button>
    </div>`;
  }

  private costChips(c: Res, p: Player): string {
    return (["fizz", "crumbs", "jam"] as const)
      .filter((r) => c[r] > 0)
      .map((r) => `<span class="cost${p.res[r] < c[r] ? " lack" : ""}"><img src="${resIcon(r)}" alt="${t("res." + r)}">${units(c[r])}</span>`)
      .join("");
  }

  private reasonLabel(why: string | null, ok: string): string {
    if (!why) return ok;
    return t("reason." + why);
  }

  /** catch-up crew and backroom (GAME.md §5): tell a quiet player why things are cheaper or fuller */
  private catchUpHtml(p: Player, r: Room, n: number): string {
    const behind = levelsBehind(r.season, p, n);
    const cap = caps(p, r.machine.stage);
    const back = p.res.fizz > cap.fizz || p.res.crumbs > cap.crumbs || p.res.jam > cap.jam;
    const lines: string[] = [];
    if (behind > 0)
      lines.push(t("catchUp.crew", { slots: Math.min(behind, C.CATCHUP_SLOTS), pct: catchUpPct(r.season, p, n) }));
    if (back) lines.push(t("catchUp.backroom"));
    if (!lines.length) return "";
    return `<div class="card catchup" data-testid="catch-up"><img src="${kioskIcon(p.look.sign, p.look.awning)}" alt=""><span>${lines.join(" ")}</span></div>`;
  }

  private kioskHtml(p: Player) {
    const s = this.store;
    const r = s.view!;
    const n = now();
    const lvl = kioskLevel(p);
    const day = seasonDay(r, n);
    const stars = shiftStars(p, utcDay(n));
    const queue = p.builds.length
      ? p.builds.map((j) => `<li><img src="${buildingIcon(j.id)}" alt=""><span>${t("bld." + j.id)} ${j.L}</span>
          <div class="bar"><i data-from="${j.start}" data-to="${j.end}"></i></div><em data-until="${j.end}">${dur(j.end - n)}</em></li>`).join("")
      : `<li class="muted">${t("queueEmpty")}</li>`;
    const rows = BUILDINGS.map((b) => {
      const queued = p.builds.filter((j) => j.id === b).length;
      const L = p.bld[b] + queued + 1;
      const max = L > C.MAX_LEVEL[b];
      const locked = lvl < UNLOCK[b];
      const why = max ? "max level" : s.check({ k: "build", b });
      const effect = this.buildEffect(b, Math.min(L, C.MAX_LEVEL[b]));
      const btn = locked
        ? `<button class="btn small" disabled>${t("lockedAt", { n: UNLOCK[b] })}</button>`
        : max
          ? `<button class="btn small" disabled>${t("maxLevel")}</button>`
          : `<button class="btn small ${why ? "" : "mint"}" data-act="build:${b}" data-testid="build-${b}"${why ? " disabled" : ""} title="${esc(this.reasonLabel(why, ""))}">${p.bld[b] + queued ? t("upgrade") : t("build")}<small>${dur(buildTimeFor(r.season, p, b, L, n))}</small></button>`;
      return `<li class="row${locked ? " locked" : ""}"><img src="${buildingIcon(b)}" alt="">
        <div class="grow"><b>${t("bld." + b)}</b> <span class="lv">${t("lv", { n: p.bld[b] })}</span>
          <small>${t("bldDesc." + b)} ${effect}</small>${!locked && !max ? `<div class="costs">${this.costChips(buildCostFor(r.season, p, b, L, n), p)}</div>` : ""}</div>${btn}</li>`;
    }).join("");
    const pct = powerPct(p);
    return `<div class="card head">
        <div><b>${t("kioskLevel", { n: lvl })}</b><small>${t("season.day", { d: day })} · ${t("season.endsIn", { t: `<span data-until="${seasonEnd(r.season)}">${dur(seasonEnd(r.season) - n)}</span>` })}</small></div>
        <div class="stars" title="${t("shift.title")}">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</div>
      </div>
      ${pct < 100 ? `<div class="card warn"><img src="${resIcon("hum")}" alt=""><span>${t("power.short", { p: pct })} ${t("power.tip")}</span></div>` : ""}
      ${this.catchUpHtml(p, r, n)}
      <div class="card"><h3>${t("queue")} <small class="muted">${p.builds.length}/${queueMax(r.season, p, n)}</small></h3><ul class="queue">${queue}</ul>
        ${p.builds.length ? `<button class="btn tiny" data-act="cancel:build" data-testid="cancel-build" title="${t("cancelHint")}">${t("cancelBuild")}</button>` : ""}</div>
      <div class="card"><ul class="list">${rows}</ul></div>
      ${this.shiftHtml(p)}`;
  }

  private buildEffect(b: BuildingId, L: number): string {
    if (b === "well" || b === "quarry" || b === "press") return `<i>${t("perMin", { n: fmt1(PROD[b][L]! / 1000) })}</i>`;
    if (b === "wheel") return `<i>${t("humGive", { n: HUM_GIVE[L] })}</i>`;
    if (b === "shelves") return `<i>${t("capOf", { n: CAP[L] })}</i>`;
    return "";
  }

  private shiftHtml(p: Player) {
    const day = utcDay(now());
    const tasks = p.shift.day === day ? p.shift.tasks : [];
    if (!tasks.length) return "";
    return `<div class="card shift"><h3>${t("shift.title")}</h3><small>${t("shift.sub")}</small><ul>${tasks
      .map((k, i) => `<li class="${p.shift.done & (1 << i) ? "ok" : ""}"><span>${p.shift.done & (1 << i) ? "★" : "☆"}</span>${t("task." + k)}</li>`)
      .join("")}</ul></div>`;
  }

  private garageHtml(p: Player) {
    const s = this.store;
    const n = now();
    const lvl = kioskLevel(p);
    const mk = p.make;
    const making = mk
      ? `<div class="card"><div class="job"><img src="${vehicleIcon(mk.veh)}" alt=""><span>${t("making", { n: mk.n - mk.done, what: t("veh." + mk.veh) })}</span>
          <div class="bar"><i data-from="${mk.start + mk.done * mk.each}" data-to="${mk.start + (mk.done + 1) * mk.each}"></i></div>
          <button class="btn tiny" data-act="cancel:make" title="${t("cancelHint")}">${t("cancel")}</button></div></div>`
      : "";
    const fleet = VEHICLES.map((v) => {
      const max = fleetMax(p, v);
      const home = vehHome(p, v);
      const locked = lvl < VEH_UNLOCK[v] || (v === "drone" && p.rcp.jingle < 1);
      const room = Math.max(0, max - p.veh[v]);
      const n5 = Math.max(1, Math.min(5, room));
      const why1 = locked ? "locked" : s.check({ k: "make", veh: v, n: 1 });
      const whyN = locked ? "locked" : s.check({ k: "make", veh: v, n: n5 });
      const btns = locked
        ? `<button class="btn small" disabled>${v === "drone" && lvl >= VEH_UNLOCK[v] ? t("droneLocked") : t("vehLocked", { n: VEH_UNLOCK[v] })}</button>`
        : `<div class="btns"><button class="btn small ${why1 ? "" : "mint"}" data-act="make:${v}:1" data-testid="make-${v}"${why1 ? " disabled" : ""} title="${esc(this.reasonLabel(why1, ""))}">${t("make", { n: 1 })}<small>${dur(VEH_TIME[v])}</small></button>
          ${n5 > 1 ? `<button class="btn small ${whyN ? "" : "mint"}" data-act="make:${v}:${n5}"${whyN ? " disabled" : ""}>${t("make", { n: n5 })}</button>` : ""}</div>`;
      return `<li class="row${locked ? " locked" : ""}"><img src="${vehicleIcon(v)}" alt="">
        <div class="grow"><b>${t("veh." + v)}</b><small>${t("vehDesc." + v, { n: C.DRONE_CALMS + p.rcp.jingle })}</small>
          <small class="count">${t("fleetLine", { home, n: p.veh[v], max })}</small>${locked ? "" : `<div class="costs">${this.costChips(VEH_COST[v], p)}</div>`}</div>${btns}</li>`;
    }).join("");
    const rj = p.research;
    const kitchen = p.bld.kitchen < 1
      ? `<p class="muted">${t("kitchenLocked")}</p>`
      : `${rj ? `<div class="job"><img src="${recipeIcon(rj.id)}" alt=""><span>${t("researching", { what: t("rcp." + rj.id), n: rj.L })}</span>
            <div class="bar"><i data-from="${rj.start}" data-to="${rj.end}"></i></div><em data-until="${rj.end}">${dur(rj.end - n)}</em>
            <button class="btn tiny" data-act="cancel:research" title="${t("cancelHint")}">${t("cancel")}</button></div>` : ""}
        <ul class="list">${RECIPES.map((r) => {
          const L = p.rcp[r] + 1;
          const max = L > C.RECIPE_MAX || L > p.bld.kitchen;
          const locked = r === "jingle" && lvl < JINGLE_LEVEL;
          const why = locked ? "locked" : max ? "max level" : s.check({ k: "research", r });
          return `<li class="row"><img src="${recipeIcon(r)}" alt=""><div class="grow"><b>${t("rcp." + r)}</b> <span class="lv">${t("lv", { n: p.rcp[r] })}</span>
            <small>${t("rcpDesc." + r)}</small>${!max && !locked ? `<div class="costs">${this.costChips(researchCost(r, L), p)}</div>` : ""}</div>
            <button class="btn small ${why ? "" : "mint"}" data-act="research:${r}" data-testid="research-${r}"${why ? " disabled" : ""}>${locked ? t("lockedAt", { n: JINGLE_LEVEL }) : max ? t("recipeMax") : t("research")}<small>${max || locked ? "" : dur(researchTime(r, L))}</small></button></li>`;
        }).join("")}</ul>`;
    return `${making}<div class="card"><h3>${t("fleet")}</h3><ul class="list">${fleet}</ul></div>
      <div class="card"><h3>${t("kitchen")}</h3>${kitchen}</div>`;
  }

  private coopHtml(p: Player) {
    const s = this.store;
    const r = s.view!;
    const n = now();
    const lvl = kioskLevel(p);
    const others = Object.keys(r.players).filter((m) => m !== s.me);
    // rush alarms
    const sw = visibleSwarms(r, n);
    const next = nextSwarmAt(r, n);
    const rush = sw.length
      ? sw.map((x) => {
          const mine = x.target === s.me;
          const helpers = helpersOf(r, x.k);
          const hz = Object.values(helpers).reduce((a, b) => a + b, 0);
          if (x.result || n >= x.at) {
            const res = x.result;
            return `<li class="rush done"><img src="${nomlingIcon(x.k % 6, res && res.unserved === 0 ? "cheering" : "chewing")}" alt="">
              <div class="grow"><b>${mine ? t("coop.rushMine", { n: x.n }) : t("coop.rushLine", { n: x.n, who: esc(s.name(x.target)) })}</b>
              <small>${res ? `${t("swarm.served", { n: res.served })}${res.calmed ? " · " + t("swarm.calmed", { n: res.calmed }) : ""}${res.unserved ? " · " + t("swarm.nibbled", { n: res.unserved }) : ""}` : t("ready.serving", { who: mine ? t("you") : esc(s.name(x.target)) })}</small></div></li>`;
          }
          const tp = r.players[x.target];
          const serve = tp ? Math.min(Math.floor(tp.res.fizz / 1000), Math.floor(tp.res.crumbs / 2000), 4 * (vehHome(tp, "zip") + hz)) : 0;
          const calm = tp ? vehHome(tp, "drone") * (C.DRONE_CALMS + tp.rcp.jingle) : 0;
          const can = canStillHelp(r, s.me, x, n) && zipsHome(p) > 0;
          const block = s.newsBlockedFor();
          return `<li class="rush${mine ? " mine" : ""}"><img src="${nomlingIcon(x.k % 6, "hungry")}" alt="">
            <div class="grow"><b>${mine ? t("coop.rushMine", { n: x.n }) : t("coop.rushLine", { n: x.n, who: esc(s.name(x.target)) })}</b>
              <small>${t("coop.arrive", { t: `<span data-until="${x.at}">${dur(x.at - n)}</span>` })} · ${t("coop.ready", { serve: Math.min(serve, x.n), calm })}${hz ? " · " + t("coop.helpers", { n: hz }) : ""}</small>
              ${mine ? `<small>${t("coop.yourRush")}</small>` : ""}</div>
            ${mine
              ? `<button class="btn small" data-act="ask:${x.k}" data-testid="ask-help"${block > 0 ? ` disabled title="${t("coop.newsWait", { t: dur(block) })}"` : ""}>${t("coop.askHelp")}</button>`
              : `<button class="btn small ${can ? "pink" : ""}" data-act="help:${x.k}" data-testid="help-${x.k}"${can ? "" : " disabled"}>${can ? t("coop.help") : t("coop.tooLate")}</button>`}</li>`;
        }).join("")
      : `<li class="muted">${next ? t("coop.noRush", { t: dur(next - n) }) : t("coop.noRushYet")}</li>`;
    // the result of my last crowd stays readable, even when it came while I was away
    const last = p.swLog[p.swLog.length - 1];
    const lastHtml = last && !sw.some((x) => x.k === last.k)
      ? `<li class="rush done" data-testid="last-crowd"><img src="${nomlingIcon(last.k % 6, last.unserved === 0 ? "cheering" : "chewing")}" alt="">
          <div class="grow"><b>${t("coop.lastCrowd")}</b>
          <small>${t("swarm.served", { n: last.served })}${last.calmed ? " · " + t("swarm.calmed", { n: last.calmed }) : ""}${last.unserved ? " · " + t("swarm.nibbled", { n: last.unserved }) : ""}</small></div></li>`
      : "";
    // Big Orders
    const open = openOrders(r, n);
    const flying = flyingOrders(r, s.me, n);
    const unitsOf = (o: (typeof open)[number]) => Object.values(o.joins).reduce((a, j) => a + 3 * j.barges + j.zips, 0);
    const orderRows = [
      ...open.map((o) => `<li class="row"><img src="${moonIcon(moonList(r)[o.moon]!.look, true)}" alt=""><div class="grow"><b>${t("coop.orderTo", { moon: t("moon." + o.moon) })}</b>
        <small>${t("coop.orderBy", { who: o.by === s.me ? t("you") : esc(s.name(o.by)) })} · ${t("coop.leaves", { t: `<span data-until="${o.depart}">${dur(o.depart - n)}</span>` })}</small>
        <small>${t("coop.crew", { n: Object.keys(o.joins).length, u: unitsOf(o) })}</small></div>
        ${o.joins[s.me] ? `<span class="tag">${t("coop.joined")}</span>` : `<button class="btn small mint" data-act="ojoin:${esc(o.id)}" data-testid="join-order"${lvl < ORDER_LEVEL ? " disabled" : ""}>${lvl < ORDER_LEVEL ? t("lockedAt", { n: ORDER_LEVEL }) : t("coop.join")}</button>`}</li>`),
      ...flying.map((o) => {
        const tr = p.trips.find((x) => x.order === o.id);
        return `<li class="row"><img src="${vehicleIcon("barge")}" alt=""><div class="grow"><b>${t("coop.orderTo", { moon: t("moon." + o.moon) })}</b>
          <small>${t("coop.flying", { t: tr ? `<span data-until="${tr.back}">${dur(tr.back - n)}</span>` : "" })}</small></div></li>`;
      }),
    ].join("");
    const mineOpen = Object.values(r.orders).some((o) => o.by === s.me && !o.shares);
    // gifts
    const giftBtn = others.length
      ? `<button class="btn mint" data-act="gift" data-testid="gift-open">${t("coop.gift")}</button>`
      : `<p class="muted">${t("coop.noOthers")}</p>`;
    // machine
    const m = r.machine;
    const cost = m.stage < 5 ? stageCost(m.stage, r.lastAct, n) : 0;
    const stages = [1, 2, 3, 4, 5].map((i) => `<li class="${m.stage >= i ? "ok" : ""}"><span>${m.stage >= i ? "✔" : i}</span><b>${t("stage." + i)}</b><small>${t("stageBonus." + i)}</small></li>`).join("");
    // room list
    const t0 = n;
    const players = Object.entries(r.players).sort((a, b) => kioskLevel(b[1]) - kioskLevel(a[1]) || (a[0] < b[0] ? -1 : 1));
    const room = players.map(([mx, pl]) => {
      const ago = t0 - (r.lastAct[mx] ?? pl.lastAct);
      return `<li><img src="${kioskIcon(pl.look.sign, pl.look.awning)}" alt=""><span class="pname">${esc(s.name(mx))}${mx === s.me ? ` <em>(${t("you")})</em>` : ""}</span>
        <span class="lv">${t("lv", { n: kioskLevel(pl) })}</span><small>${ago < 15 * C.MIN ? t("coop.seenNow") : t("coop.seen", { t: dur(ago) })}</small></li>`;
    }).join("");
    const news = s.news.slice(0, 8).map((e) => {
      const k = String(e.content.k);
      return `<li><img src="${nomlingIcon(Math.abs([...e.sender].length) % 6, "happy")}" alt=""><span>${t("news." + k, { who: esc(s.name(e.sender)) })}</span><small>${dur(t0 - e.ts)}</small></li>`;
    }).join("");
    const openState = s.canOpenState() && (s.stateBlocked || s.canSaveState() === false)
      ? `<div class="card warn"><span>${t("openState.why")}</span><button class="btn small" data-act="open-state">${t("openState.go")}</button></div>`
      : "";
    return `${openState}
      <div class="card"><h3>${t("coop.rushes")}</h3><ul class="list">${rush}${lastHtml}</ul></div>
      <div class="card"><h3>${t("coop.orders")}</h3><small class="muted">${t("coop.orderHint")}</small><ul class="list">${orderRows || `<li class="muted">${t("coop.noOrders")}</li>`}</ul>
        <button class="btn mint" data-act="order-open" data-testid="order-open"${lvl < ORDER_LEVEL || mineOpen ? " disabled" : ""}>${lvl < ORDER_LEVEL ? `${t("coop.openOrder")} · ${t("lockedAt", { n: ORDER_LEVEL })}` : t("coop.openOrder")}</button></div>
      <div class="card"><h3>${t("coop.gift")}</h3>${giftBtn}</div>
      <div class="card machine"><img src="${machineIcon(m.stage)}" alt=""><div class="grow"><h3>${t("coop.machine")}</h3>
        ${m.stage < 5 ? `<small>${t("coop.stage", { n: m.stage + 1, name: t("stage." + (m.stage + 1)) })}</small>
          <div class="meter"><i style="width:${Math.min(100, (m.progress / Math.max(1, cost)) * 100)}%"></i><span>${t("coop.points", { p: m.progress, c: cost })}</span></div>
          <button class="btn mint" data-act="contribute" data-testid="contribute"${vehHome(p, "barge") < 1 ? " disabled" : ""}>${t("coop.contribute")}</button>
          <small class="muted">${t("coop.contribHint", { n: C.BARGE_CARGO })}</small>` : `<p>${t("coop.machineDone")}</p>`}
        <ul class="stages">${stages}</ul></div></div>
      <div class="card"><h3>${t("coop.room")}</h3><ul class="players">${room}</ul></div>
      <div class="card"><h3>${t("coop.news")}</h3><ul class="news">${news || `<li class="muted">${t("coop.noNews")}</li>`}</ul></div>`;
  }

  private mapHtml(p: Player) {
    const s = this.store;
    const r = s.view!;
    const sel = this.selMoon;
    let info = `<p class="muted">${t("map.hint")}</p>`;
    if (sel >= 0) {
      const m = moonList(r)[sel]!;
      const own = r.moonOwner[sel];
      const go = travelMs(homePos(r.season.seed, s.me), m.pos, speedPct(p, r.machine.stage));
      const why = s.check({ k: "claim", moon: sel });
      info = `<div class="row"><img src="${moonIcon(m.look, m.order)}" alt=""><div class="grow"><b>${t("moon." + sel)}</b>
        <small>${m.order ? t("map.orderMoon") : own ? t("map.owner", { who: own === s.me ? t("you") : esc(s.name(own)) }) : t("map.free")}</small>
        ${m.order ? "" : `<small>${t("map.bonus", { res: t("res." + m.bonus) })} · ${t("map.travel", { t: dur(go) })}</small>`}</div>
        ${!m.order && !own ? `<button class="btn small ${why ? "" : "mint"}" data-act="claim:${sel}" data-testid="claim"${why ? ` disabled title="${esc(t("reason." + why))}"` : ""}>${kioskLevel(p) < CLAIM_LEVEL ? t("lockedAt", { n: CLAIM_LEVEL }) : t("map.claim")}<small>${t("map.claimCost", { n: units(claimCost(p.moons.length).crumbs) })}</small></button>` : ""}</div>`;
    }
    return `<div class="card mapcard"><canvas class="map" data-act="map" data-testid="map"></canvas>${gluttonNear(r, now()) > 0 ? `<small class="glutton-note">${t("map.glutton")}</small>` : ""}</div>
      <div class="card">${info}</div>`;
  }

  private drawMap() {
    const cv = this.ui.querySelector<HTMLCanvasElement>("canvas.map");
    const s = this.store;
    const r = s.view;
    if (!cv || !r) return;
    this.mapView = new MapView(cv);
    const n = now();
    const seed = r.season.seed;
    const trips: { from: { x: number; y: number }; to: { x: number; y: number }; k: number; veh: "zip" | "truck" | "barge"; mine: boolean }[] = [];
    const ml = moonList(r);
    for (const [m, p] of Object.entries(r.players)) {
      for (const tr of p.trips) {
        const from = homePos(seed, m);
        const to = tr.to ? homePos(seed, tr.to) : tr.moon !== undefined ? ml[tr.moon]!.pos : DEPOT;
        const start = tr.kind === "order" && tr.depart ? tr.depart : tr.launch;
        if (n < start) continue;
        const k = n < tr.arrive ? (n - start) / Math.max(1, tr.arrive - start) : 1 - (n - tr.arrive) / Math.max(1, tr.back - tr.arrive);
        trips.push({ from, to, k: Math.max(0, Math.min(1, k)), veh: tr.veh.truck ? "truck" : tr.veh.barge ? "barge" : "zip", mine: m === s.me });
      }
    }
    this.mapView.draw({
      moons: ml,
      owner: r.moonOwner,
      homes: Object.entries(r.players).map(([m, p]) => ({ m, pos: homePos(seed, m), name: s.name(m), me: m === s.me, sign: p.look.sign })),
      trips,
      crowds: visibleSwarms(r, n).filter((x) => !x.result && n < x.at).map((x) => ({ to: homePos(seed, x.target), k: Math.max(0, Math.min(1, 1 - (x.at - n) / (3 * C.HOUR))), n: x.n })),
      stage: r.machine.stage,
      glutton: gluttonNear(r, n),
      selected: this.selMoon,
      ownerName: (m) => s.name(m),
    });
  }

  // ------------------------------------------------------------------ input

  private onInput(e: Event) {
    const el = e.target as HTMLInputElement;
    if (el.dataset.in === "join-name") this.join.name = el.value.slice(0, 20);
  }

  private onClick(e: MouseEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!el || (el as HTMLButtonElement).disabled) return;
    const [act, a, b] = el.dataset.act!.split(":");
    switch (act) {
      case "tab":
        sfx("blip");
        return this.go(a as Tab);
      case "ready":
        return this.onReady(Number(a), el);
      case "pill":
        sfx("blip");
        return this.toast(el.title);
      case "settings":
        return this.settings();
      case "fs":
        return void this.toggleFs();
      case "found":
        el.setAttribute("disabled", "");
        void this.store.foundSeason().then(() => this.renderSoon());
        return;
      case "jsign":
        this.join.sign = Number(a);
        this.sig = "";
        this.render();
        return;
      case "jawn":
        this.join.awning = Number(a);
        this.sig = "";
        this.render();
        return;
      case "join": {
        const name = this.join.name.trim().slice(0, 20) || this.store.name(this.store.me).slice(0, 20);
        if (this.cmd({ k: "look", sign: this.join.sign, awning: this.join.awning, name })) {
          this.join.sent = true;
          this.cmd({ k: "build", b: "well" });
        }
        this.sig = "";
        this.render();
        return;
      }
      case "build":
        if (this.cmd({ k: "build", b: a as BuildingId })) this.bump(el);
        return;
      case "research":
        if (this.cmd({ k: "research", r: a as RecipeId })) this.bump(el);
        return;
      case "make":
        if (this.cmd({ k: "make", veh: a as VehId, n: Number(b) })) this.bump(el);
        return;
      case "cancel":
        this.cmd({ k: "cancel", q: a as "build" | "research" | "make" });
        return;
      case "help":
        return this.helpModal(Number(a));
      case "ask":
        void this.store.postNews("rush", Number(a)).then((ok) => this.toast(ok ? t("coop.asked") : t("coop.newsWait", { t: dur(this.store.newsBlockedFor()) })));
        return;
      case "ojoin":
        return this.joinModal(el.dataset.act!.slice("ojoin:".length));
      case "order-open":
        return this.orderModal();
      case "gift":
        return this.giftModal();
      case "contribute":
        return this.contribModal();
      case "claim":
        if (this.cmd({ k: "claim", moon: Number(a) })) sfx("launch");
        return;
      case "map": {
        const i = this.mapView?.hit(e.clientX, e.clientY) ?? -1;
        if (i >= 0) {
          sfx("blip");
          this.selMoon = i;
          this.sig = "";
          this.render();
        }
        return;
      }
      case "open-state":
        void this.store.openState().then((r) => this.toast(t("openState." + r)));
        return;
    }
  }

  /** send a command; shows why it did not go through */
  private cmd(c: BotCmd): boolean {
    const why = this.store.command(c);
    if (why) {
      sfx("reject");
      this.toast(t("rejected", { why: t("reason." + why) }));
      return false;
    }
    sfx("blip");
    this.renderSoon();
    return true;
  }

  private bump(el: HTMLElement) {
    restart(el, "bump");
  }

  // ------------------------------------------------------------------ modals

  private modal(html: string, onOk?: (form: HTMLElement) => boolean | void, okLabel = t("ok")) {
    this.closeModal();
    this.modalOpen = true;
    const wrap = document.createElement("div");
    wrap.className = "modal-wrap";
    wrap.innerHTML = `<div class="modal card" role="dialog" aria-modal="true">${html}
      <div class="row end">${onOk ? `<button class="btn" data-m="x">${t("cancel")}</button><button class="btn pink" data-m="ok" data-testid="modal-ok">${okLabel}</button>` : `<button class="btn" data-m="x">${t("close")}</button>`}</div></div>`;
    wrap.addEventListener("click", (e) => {
      const tg = e.target as HTMLElement;
      if (tg === wrap) return this.closeModal();
      const st = tg.closest<HTMLElement>("[data-step]");
      if (st) {
        const box = st.closest<HTMLElement>(".stepper")!;
        const inp = box.querySelector("input")!;
        const v = Math.max(Number(inp.min), Math.min(Number(inp.max), Number(inp.value) + Number(st.dataset.step)));
        inp.value = String(v);
        inp.dispatchEvent(new Event("input", { bubbles: true }));
        sfx("blip");
        return;
      }
      const m = tg.closest<HTMLElement>("[data-m]")?.dataset.m;
      if (m === "x") this.closeModal();
      if (m === "ok" && onOk) {
        if (onOk(wrap) !== false) this.closeModal();
      }
    });
    this.ui.appendChild(wrap);
    wrap.querySelector<HTMLElement>("input, button.pink")?.focus();
    return wrap;
  }

  private closeModal() {
    this.ui.querySelectorAll(".modal-wrap").forEach((m) => m.remove());
    this.modalOpen = false;
  }

  private stepper(name: string, label: string, min: number, max: number, val: number, icon?: string) {
    return `<div class="stepper field"><span>${icon ? `<img src="${icon}" alt="">` : ""}${label}</span>
      <button class="btn tiny" data-step="-10" aria-label="-10">−10</button><button class="btn tiny" data-step="-1" aria-label="-1">−</button>
      <input type="number" name="${name}" data-testid="in-${name}" min="${min}" max="${max}" value="${Math.max(min, Math.min(max, val))}" inputmode="numeric">
      <button class="btn tiny" data-step="1" aria-label="+1">+</button><button class="btn tiny" data-step="10" aria-label="+10">+10</button></div>`;
  }

  private num(form: HTMLElement, name: string): number {
    const v = Math.floor(Number(form.querySelector<HTMLInputElement>(`[name="${name}"]`)?.value ?? 0));
    return Number.isFinite(v) ? Math.max(0, v) : 0;
  }

  private helpModal(k: number) {
    const s = this.store;
    const r = s.view;
    const p = s.mine();
    const x = r?.swarms.find((w) => w.k === k);
    if (!r || !p || !x) return;
    const home = zipsHome(p);
    const go = travelMs(homePos(r.season.seed, s.me), homePos(r.season.seed, x.target), speedPct(p, r.machine.stage));
    this.modal(
      `<h2>${t("coop.help")}</h2><p>${t("coop.rushLine", { n: x.n, who: esc(s.name(x.target)) })} · ${t("coop.arrive", { t: dur(x.at - now()) })}</p>
       ${this.stepper("zips", t("coop.zips"), 1, Math.max(1, Math.min(20, home)), Math.min(home, 3), vehicleIcon("zip"))}
       <small class="muted">${t("map.travel", { t: dur(go) })}</small>`,
      (f) => {
        const zips = this.num(f, "zips");
        if (this.cmd({ k: "help", swarm: k, zips })) {
          sfx("launch");
          return true;
        }
        return false;
      },
      t("coop.help"),
    );
  }

  private orderModal() {
    const r = this.store.view;
    if (!r) return;
    const moons = moonList(r).filter((m) => m.order);
    let moon = moons[0]!.i;
    let depart = 3600;
    const w = this.modal(
      `<h2>${t("coop.openOrder")}</h2><p class="muted">${t("coop.orderHint")}</p>
       <div class="choice moons">${moons.map((m, i) => `<button class="opt${i === 0 ? " on" : ""}" data-moon="${m.i}"><img src="${moonIcon(m.look, true)}" alt=""><span>${t("moon." + m.i)}</span></button>`).join("")}</div>
       <div class="field"><span>${t("coop.departIn")}</span><div class="choice">${DEPART.map((d) => `<button class="opt${d === depart ? " on" : ""}" data-dep="${d}">${dur(d * 1000)}</button>`).join("")}</div></div>`,
      () => {
        if (this.cmd({ k: "order.open", moon, departIn: depart })) {
          void this.store.postNews("order", moon);
          return true;
        }
        return false;
      },
      t("coop.openOrder"),
    );
    w.addEventListener("click", (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>(".opt");
      if (!o) return;
      if (o.dataset.moon) moon = Number(o.dataset.moon);
      if (o.dataset.dep) depart = Number(o.dataset.dep);
      o.parentElement!.querySelectorAll(".opt").forEach((x) => x.classList.toggle("on", x === o));
    });
  }

  private joinModal(id: string) {
    const s = this.store;
    const r = s.view;
    const p = s.mine();
    const o = r?.orders[id];
    if (!r || !p || !o) return;
    this.modal(
      `<h2>${t("coop.orderTo", { moon: t("moon." + o.moon) })}</h2><p>${t("coop.leaves", { t: dur(o.depart - now()) })}</p>
       ${this.stepper("barges", t("coop.barges"), 0, Math.min(C.ORDER_MAX_BARGES, vehHome(p, "barge")), Math.min(1, vehHome(p, "barge")), vehicleIcon("barge"))}
       ${this.stepper("zips", t("coop.zips"), 0, Math.min(C.ORDER_MAX_ZIPS, zipsHome(p)), 0, vehicleIcon("zip"))}`,
      (f) => this.cmd({ k: "order.join", order: id, barges: this.num(f, "barges"), zips: this.num(f, "zips") }),
      t("coop.join"),
    );
  }

  private giftModal() {
    const s = this.store;
    const r = s.view;
    const p = s.mine();
    if (!r || !p) return;
    const others = Object.keys(r.players).filter((m) => m !== s.me);
    if (!others.length) return;
    let to = others[0]!;
    let by: "zip" | "truck" = "zip";
    const w = this.modal(
      `<h2>${t("coop.gift")}</h2><div class="choice people">${others.map((m, i) => `<button class="opt${i === 0 ? " on" : ""}" data-to="${esc(m)}"><img src="${kioskIcon(r.players[m]!.look.sign, r.players[m]!.look.awning)}" alt=""><span>${esc(s.name(m))}</span></button>`).join("")}</div>
       ${this.stepper("fizz", t("res.fizz"), 0, Math.min(C.GIFT_MAX, Math.floor(p.res.fizz / 1000)), Math.min(50, Math.floor(p.res.fizz / 1000)), resIcon("fizz"))}
       ${this.stepper("crumbs", t("res.crumbs"), 0, Math.min(C.GIFT_MAX, Math.floor(p.res.crumbs / 1000)), 0, resIcon("crumbs"))}
       ${this.stepper("jam", t("res.jam"), 0, Math.min(C.GIFT_MAX, Math.floor(p.res.jam / 1000)), 0, resIcon("jam"))}
       <div class="field"><span>${t("coop.by")}</span><div class="choice">${(["zip", "truck"] as const).map((v, i) => `<button class="opt${i === 0 ? " on" : ""}" data-by="${v}"${vehHome(p, v) < 1 ? " disabled" : ""}><img src="${vehicleIcon(v)}" alt="">${t("veh." + v)}</button>`).join("")}</div></div>
       <small class="muted">${t("coop.giftHint", { z: C.ZIP_CARGO, t: C.TRUCK_CARGO })}</small>`,
      (f) => {
        const ok = this.cmd({ k: "gift", to, fizz: this.num(f, "fizz"), crumbs: this.num(f, "crumbs"), jam: this.num(f, "jam"), by });
        if (ok) sfx("launch");
        return ok;
      },
      t("coop.gift"),
    );
    w.addEventListener("click", (e) => {
      const o = (e.target as HTMLElement).closest<HTMLElement>(".opt");
      if (!o || (o as HTMLButtonElement).disabled) return;
      if (o.dataset.to) to = o.dataset.to;
      if (o.dataset.by) by = o.dataset.by as "zip" | "truck";
      o.parentElement!.querySelectorAll(".opt").forEach((x) => x.classList.toggle("on", x === o));
    });
  }

  private contribModal() {
    const p = this.store.mine();
    if (!p) return;
    const barges = vehHome(p, "barge");
    this.modal(
      `<h2>${t("coop.contribute")}</h2><p class="muted">${t("coop.contribHint", { n: C.BARGE_CARGO })}</p>
       ${this.stepper("barges", t("coop.barges"), 1, Math.max(1, Math.min(10, barges)), 1, vehicleIcon("barge"))}
       ${this.stepper("fizz", t("res.fizz"), 0, Math.min(30000, Math.floor(p.res.fizz / 1000)), Math.floor(p.res.fizz / 2000), resIcon("fizz"))}
       ${this.stepper("crumbs", t("res.crumbs"), 0, Math.min(30000, Math.floor(p.res.crumbs / 1000)), Math.floor(p.res.crumbs / 2000), resIcon("crumbs"))}
       ${this.stepper("jam", t("res.jam"), 0, Math.min(30000, Math.floor(p.res.jam / 1000)), 0, resIcon("jam"))}`,
      (f) => {
        const ok = this.cmd({ k: "contribute", barges: this.num(f, "barges"), fizz: this.num(f, "fizz"), crumbs: this.num(f, "crumbs"), jam: this.num(f, "jam") });
        if (ok) sfx("launch");
        return ok;
      },
      t("coop.contribute"),
    );
  }

  private settings() {
    const s = this.store;
    const p = s.mine();
    let sign = p?.look.sign ?? this.join.sign;
    let awn = p?.look.awning ?? this.join.awning;
    const w = this.modal(
      `<h2>${t("settings")}</h2>
       <div class="field"><span>${t("set.lang")}</span><div class="choice"><button class="opt${getLang() === "en" ? " on" : ""}" data-lang="en">English</button><button class="opt${getLang() === "de" ? " on" : ""}" data-lang="de">Deutsch</button></div></div>
       <div class="field"><span>${t("set.sound")}</span><label class="check"><input type="checkbox" name="mute"${audio.muted ? " checked" : ""}> ${t("set.mute")}</label>
         <label class="check"><input type="checkbox" name="amb"${audio.ambience ? " checked" : ""}> ${t("set.ambience")}</label></div>
       <label class="field"><span>${t("set.volume")}</span><input type="range" name="vol" min="0" max="100" value="${Math.round(audio.vol * 100)}"></label>
       ${motion.reduced ? `<p class="muted">${t("set.motion")}</p>` : ""}
       ${p ? `<div class="field"><span>${t("set.look")}</span><input name="name" maxlength="20" value="${esc(p.name || s.name(s.me))}">
         <div class="swatches">${SIGN_COLORS.map((c, i) => `<button class="sw${i === sign ? " on" : ""}" style="--c:${c}" data-sign="${i}"></button>`).join("")}</div>
         <div class="swatches aw">${AWNINGS.map((_, i) => `<button class="sw kio${i === awn ? " on" : ""}" data-awn="${i}"><img src="${kioskIcon(sign, i)}" alt=""></button>`).join("")}</div></div>` : ""}
       ${s.canOpenState() && (s.stateBlocked || s.canSaveState() === false) ? `<p class="muted">${t("openState.why")}</p><button class="btn small" data-os="1">${t("openState.go")}</button>` : ""}`,
      (f) => {
        if (!p) return true;
        const name = (f.querySelector<HTMLInputElement>('[name="name"]')?.value ?? "").trim().slice(0, 20);
        if (name !== p.name || sign !== p.look.sign || awn !== p.look.awning) this.cmd({ k: "look", sign, awning: awn, name: name || p.name });
        return true;
      },
      t("save"),
    );
    w.addEventListener("click", (e) => {
      const tg = e.target as HTMLElement;
      const l = tg.closest<HTMLElement>("[data-lang]")?.dataset.lang;
      if (l === "en" || l === "de") {
        setLang(l);
        this.closeModal();
        this.settings();
        return;
      }
      const sg = tg.closest<HTMLElement>("[data-sign]")?.dataset.sign;
      if (sg) {
        sign = Number(sg);
        w.querySelectorAll("[data-sign]").forEach((x) => x.classList.toggle("on", (x as HTMLElement).dataset.sign === sg));
        w.querySelectorAll<HTMLImageElement>("[data-awn] img").forEach((img, i) => (img.src = kioskIcon(sign, i)));
      }
      const aw = tg.closest<HTMLElement>("[data-awn]")?.dataset.awn;
      if (aw) {
        awn = Number(aw);
        w.querySelectorAll("[data-awn]").forEach((x) => x.classList.toggle("on", (x as HTMLElement).dataset.awn === aw));
      }
      if (tg.closest("[data-os]")) void s.openState().then((r) => this.toast(t("openState." + r)));
    });
    w.addEventListener("input", (e) => {
      const el = e.target as HTMLInputElement;
      if (el.name === "mute") audio.setMuted(el.checked);
      if (el.name === "amb") audio.setAmbience(el.checked);
      if (el.name === "vol") audio.setVolume(Number(el.value) / 100);
    });
  }

  // ------------------------------------------------------------------ full screen

  private fsLabel() {
    const m = this.fs.mode();
    const on = this.fs.isOn();
    if (m === "native") return t(on ? "fs.exit" : "fs.enter");
    if (m === "layout") return t(on ? "fs.unmax" : "fs.max");
    return t("fs.how");
  }
  private fsButton() {
    const on = this.fs.isOn();
    return `<button class="icon-btn fs-btn${on ? " on" : ""}" data-act="fs" data-testid="fullscreen" aria-label="${this.fsLabel()}" title="${this.fsLabel()} (F)" aria-pressed="${on}">${on ? ICON_COLLAPSE : ICON_EXPAND}</button>`;
  }
  private updateFs() {
    const on = this.fs.isOn();
    const label = this.fsLabel();
    this.ui.querySelectorAll<HTMLElement>(".fs-btn").forEach((b) => {
      b.classList.toggle("on", on);
      b.innerHTML = on ? ICON_COLLAPSE : ICON_EXPAND;
      b.setAttribute("aria-label", label);
      b.title = `${label} (F)`;
      b.setAttribute("aria-pressed", String(on));
    });
  }
  private async toggleFs() {
    const m = this.fs.mode();
    if (m === "native") {
      const r = await this.fs.toggleNative();
      if (!r.ok) this.fsTip();
      return;
    }
    if (m === "layout") {
      const go = async () => {
        const wasOn = this.fs.isOn();
        const r = await this.fs.toggleLayout();
        if (r.ok) this.toast(t(wasOn ? "fs.roomUnmax" : "fs.roomMax"));
        else this.fsTip(r.reason === "forbidden" ? t("fs.forbidden") : r.reason === "denied" ? t("fs.denied") : r.msg);
      };
      if (this.fs.isOn()) return void (await go());
      this.modal(`<h2>${t("fs.confirmTitle")}</h2><p>${t("fs.confirmSub")}</p>`, () => void go(), t("fs.go"));
      return;
    }
    this.fsTip();
  }
  private fsTip(problem?: string) {
    const key = { element: "fs.tipElement", player: "fs.tipPlayer", android: "fs.tipAndroid", local: "fs.tipLocal", other: "fs.tipOther" }[this.fs.host];
    const tab = this.fs.canOpenTab() ? `<p><a class="btn small" href="${esc(location.href)}" target="_blank" rel="noopener">${t("fs.newTab")}</a></p>` : "";
    this.modal(`<h2>${t("fs.tipTitle")}</h2>${problem ? `<p class="muted">${esc(problem)}</p>` : ""}<p>${t(key)}</p>${tab}`);
  }

  // ------------------------------------------------------------------ effects

  private onFx(list: StoreFx[]) {
    const s = this.store;
    const me = s.me;
    const scene: SceneFx[] = [];
    for (const f of list) {
      if (f.k === "pop" && f.who === me) scene.push({ k: "pop", level: f.level });
      else if (f.k === "land" && f.who === me) scene.push({ k: "land" });
      else if (f.k === "served") {
        const r = s.sim;
        if (f.who === me) {
          const log = f.swarm === 0 ? r?.players[me]?.practice : r?.swarms.find((x) => x.k === f.swarm)?.result;
          const unserved = log ? log.unserved : 0;
          scene.push({ k: "served", served: f.served + (log?.calmed ?? 0), unserved, full: f.full });
          this.toast(f.swarm === 0 ? t("swarm.practiceDone") : f.full ? t("swarm.full") : t("swarm.served", { n: f.served }));
        } else if (f.full) this.toast(`${s.name(f.who)}: ${t("swarm.full")}`);
      } else if (f.k === "nibbled" && f.who === me) this.toast(t("swarm.nibbled", { n: f.lost }));
      else if (f.k === "stage") {
        scene.push({ k: "stage", stage: f.stage });
        this.toast(`${t("coop.machine")}: ${t("stage." + f.stage)}!`);
      } else if (f.k === "moon" && f.who === me) scene.push({ k: "moon" });
      else if (f.k === "mine-rejected") {
        sfx("reject");
        this.toast(t("rejected", { why: t("reason." + f.reason) }));
      } else if (f.k === "medal") {
        sfx("medal");
        this.toast(`${f.icon} ${t("medal.new", { name: t("medal." + f.id) })}`);
      }
    }
    if (scene.length) this.scene?.play(scene);
    if (list.length) this.renderSoon();
  }

  private toast(msg: string) {
    this.toasts.push(msg);
    if (this.toasts.length > 4) this.toasts.splice(0, this.toasts.length - 4);
    if (!this.toastTimer) this.nextToast();
  }
  private nextToast() {
    const el = document.getElementById("toast");
    const msg = this.toasts.shift();
    if (!el || msg === undefined) {
      this.toastTimer = 0;
      el?.classList.remove("show");
      return;
    }
    el.innerHTML = msg;
    restart(el, "show");
    this.toastTimer = window.setTimeout(() => this.nextToast(), 2800);
  }

  /** an icon flies from an element to a counter (at most 4 at once, off with reduced motion) */
  private fly(from: HTMLElement, toSel: string, src: string) {
    const to = this.ui.querySelector<HTMLElement>(toSel);
    if (!to || this.flyers >= 4 || motion.reduced) return;
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    const el = document.createElement("img");
    el.src = src;
    el.className = "flyer";
    el.style.left = `${a.left + 10}px`;
    el.style.top = `${a.top + a.height / 2 - 16}px`;
    document.body.appendChild(el);
    this.flyers++;
    const dx = b.left + b.width / 2 - (a.left + 26), dy = b.top + b.height / 2 - (a.top + a.height / 2);
    const anim = el.animate(
      [{ transform: "translate(0,0) scale(1)" }, { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) scale(1.25)` }, { transform: `translate(${dx}px, ${dy}px) scale(.5)`, opacity: 0.6 }],
      { duration: 650, easing: "cubic-bezier(.3,.7,.4,1)" },
    );
    anim.onfinish = anim.oncancel = () => {
      el.remove();
      this.flyers--;
      restart(to, "bump");
    };
  }

  private debugOverlay() {
    const el = document.createElement("pre");
    el.className = "debug";
    el.dataset.testid = "debug";
    document.body.appendChild(el);
    window.setInterval(() => {
      const s = this.store;
      el.textContent = [
        `${t("debug.title")} · ${s.room.mode} · ${s.me}`,
        `season ${s.season?.n ?? "-"} acts ${s.acts.size} kiosks ${Object.keys(s.kiosks).length}`,
        `folds ${s.stats.folds} refolds ${s.stats.refolds} last ${s.stats.lastFoldMs} ms cut ${s.cutAt() ? Math.round((now() - s.cutAt()!) / 60000) + " min" : "-"}`,
        `pending ${s.pending.length} stateBlocked ${s.stateBlocked} canState ${s.canSaveState()}`,
      ].join("\n");
    }, 1000);
  }
}

function fmt1(v: number) {
  return v < 10 ? (Math.round(v * 10) / 10).toLocaleString(getLang() === "de" ? "de-DE" : "en-GB") : String(Math.round(v));
}

function cargoText(c: { fizz: number; crumbs: number; jam: number }) {
  return (["fizz", "crumbs", "jam"] as const)
    .filter((r) => c[r] > 0)
    .map((r) => `${units(c[r])} ${t("res." + r)}`)
    .join(", ");
}

export type { Room };
