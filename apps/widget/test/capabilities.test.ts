import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EV, capabilities, layoutCapable } from "../src/net/capabilities";

const doc = readFileSync(new URL("../CAPABILITIES.md", import.meta.url), "utf8");
const game = readFileSync(new URL("../../../docs/GAME.md", import.meta.url), "utf8");

describe("capabilities", () => {
  it("are exactly the list of GAME.md §6.2, plus the layout state only in Element", () => {
    const block = /### 6\.2[\s\S]*?```\n([\s\S]*?)```/.exec(game)![1]!.trim().split("\n").map((s) => s.trim());
    expect(capabilities("io.element.android.x")).toEqual(block);
    expect(capabilities("io.element.marcade")).toEqual(block);
    const el = capabilities("io.element.web");
    expect(el.slice(0, block.length)).toEqual(block);
    expect(el.slice(block.length)).toEqual([
      "org.matrix.msc2762.send.state_event:io.element.widgets.layout#",
      "org.matrix.msc2762.receive.state_event:io.element.widgets.layout#",
    ]);
    expect(capabilities("")).toEqual(el);
    expect(layoutCapable("io.element.android.x")).toBe(false);
  });

  it("never ask for chat messages or encrypted events", () => {
    for (const c of capabilities("")) expect(c).not.toMatch(/m\.room\.(message|encrypted)/);
  });

  it("are all listed in CAPABILITIES.md, with every event type", () => {
    for (const c of [...capabilities(""), "org.matrix.msc2762.send.state_event:m.room.power_levels#"]) expect(doc, c).toContain("`" + c + "`");
    for (const t of Object.values(EV)) expect(doc).toContain(t);
  });
});
