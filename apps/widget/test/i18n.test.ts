import { describe, expect, it } from "vitest";
import { MEDALS, RECIPES, BUILDINGS, VEHICLES, C } from "@kosmo/sim";
import { DICTS, dur, setLang, t, units, unitsShort } from "../src/i18n";

const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n", () => {
  it("has the same keys and the same {params} in English and German", () => {
    expect(Object.keys(DICTS.de).sort()).toEqual(Object.keys(DICTS.en).sort());
    for (const k of Object.keys(DICTS.en) as (keyof typeof DICTS.en)[]) expect(params(DICTS.de[k]), k).toEqual(params(DICTS.en[k]));
  });
  it("names every medal, building, recipe, vehicle, moon, stage and reject reason", () => {
    const en = DICTS.en as Record<string, string>;
    for (const m of MEDALS) expect(en["medal." + m.id], m.id).toBeTruthy();
    for (const b of BUILDINGS) expect(en["bld." + b]).toBeTruthy();
    for (const r of RECIPES) expect(en["rcp." + r]).toBeTruthy();
    for (const v of VEHICLES) expect(en["veh." + v]).toBeTruthy();
    for (let i = 0; i < C.MOONS; i++) expect(en["moon." + i]).toBeTruthy();
    for (let i = 1; i <= 5; i++) expect(en["stage." + i]).toBeTruthy();
  });
  it("covers every reason the sim gives", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = new URL("../../../packages/sim/src/", import.meta.url);
    const reasons = new Set<string>();
    for (const f of readdirSync(dir).filter((f) => f === "apply.ts" || f === "fold.ts")) for (const m of readFileSync(new URL(f, dir), "utf8").matchAll(/return (?:p \? )?"([a-z ]+)"/g)) reasons.add(m[1]!);
    reasons.add("too fast");
    expect(reasons.size).toBeGreaterThan(20);
    for (const r of reasons) expect((DICTS.en as Record<string, string>)["reason." + r], r).toBeTruthy();
  });
  it("formats durations and falls back to English", () => {
    setLang("en");
    expect(dur(40_000)).toBe("40 s");
    expect(dur(12 * 60_000)).toBe("12 min");
    expect(dur(2 * 3_600_000 + 5 * 60_000)).toBe("2 h 05 min");
    setLang("de");
    expect(dur(2 * 3_600_000 + 5 * 60_000)).toBe("2 Std. 05 Min.");
    expect(t("medal.happy_crowd")).toBe("Glückliche Kundschaft");
    expect(t("no.such.key")).toBe("no.such.key");
    setLang("en");
  });
});

describe("unitsShort", () => {
  it("keeps small stock exact and shortens big stock, rounding down", () => {
    setLang("en");
    expect(unitsShort(980_400)).toBe("980");
    expect(unitsShort(2_000_000)).toBe("2k");
    expect(unitsShort(2_490_000)).toBe("2.4k");
    expect(unitsShort(24_999_000)).toBe("24k");
    expect(unitsShort(1_290_000_000)).toBe("1.2M");
    expect(units(2_000_000)).toBe("2,000");
    setLang("de");
    expect(unitsShort(2_490_000)).toBe("2,4k");
    expect(units(2_000_000)).toBe("2.000");
    setLang("en");
  });
});
