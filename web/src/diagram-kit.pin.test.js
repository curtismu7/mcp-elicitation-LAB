// The vendored diagram kit (src/diagram-kit) must stay byte for byte what diagram-kit.sha256 pins, and the pin names the
// AI-DEMO-Standalone commit it came from. To update: copy shared/diagram-kit from AI-DEMO-Standalone main again, then re-pin.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "diagram-kit");

describe("vendored diagram-kit", () => {
  it("matches diagram-kit.sha256, which names the AI-DEMO-Standalone commit", () => {
    const text = fs.readFileSync(path.join(dir, "diagram-kit.sha256"), "utf8");
    expect(createHash("sha256").update(text).digest("hex")).toBe("67112e0bdaebad2af30e99644338d66df250d48c24d3275c267c760d4dbd2057"); // pin bytes at AI-DEMO-Standalone 7fe957cb
    const pins = text.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split(/\s+/));
    // every file the pin lists must exist here with that hash
    for (const [h, f] of pins) expect(createHash("sha256").update(fs.readFileSync(path.join(dir, f))).digest("hex"), f).toBe(h);
    // and nothing extra may sit beside them beyond the pin's own file, the READMEs and the kit's tests
    const extra = fs.readdirSync(dir, { recursive: true }).map((f) => String(f)).filter((f) => !pins.some(([, p]) => p === f) && !["README.md", "diagram-kit.sha256", "animation", "controls"].includes(f) && !/^animation\//.test(f) && !/^controls\//.test(f));
    expect(extra).toEqual([]);
  });
});
