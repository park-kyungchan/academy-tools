/** How small he may set the text (his, 2026-12-26: down to 11), and that every text of the page follows it. */
import { expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";
import { settings } from "../../contract/messages/api.ts";
import { layoutOf, SMALLEST_TEXT } from "../layout.ts";

const HERE = join(import.meta.dir, "..");

test("the text goes down to 11 on every device, no further, and the service takes it", () => {
  expect(SMALLEST_TEXT).toBe(11);
  for (const [width, height] of [[1440, 900], [412, 915], [360, 760]] as const) {
    const text = (text_px: number): number => layoutOf({ width, height, fold: "unknown" }, { text_px, parts_scale: 1, pupils: 6 }).text;
    expect([text(11), text(5), text(18)]).toEqual([11, 11, 18]);
  }
  expect(settings.parse({ text_px: 11 }).text_px).toBe(11);
  expect(settings.safeParse({ text_px: 10 }).success).toBe(false);
});

test("no size of a letter in the css stands fixed: each is a part of the text he set, or never larger than it", async () => {
  const fixed: string[] = [];
  let seen = 0;
  for await (const f of new Glob("**/*.css").scan(HERE)) for (const [, name, value] of (await Bun.file(join(HERE, f)).text()).matchAll(/(font(?:-size)?):\s*([^;}]+)/g)) {
    seen++;
    // Of a shorthand only what stands before the height of the line. What a min() with the text holds follows it.
    const size = name === "font" && value!.includes("/") ? value!.slice(0, value!.lastIndexOf("/")) : value!;
    let open = size;
    for (let was = ""; was !== open;) { was = open; open = open.replace(/calc\(var\(--text\)[^()]*\)/g, "T").replace(/min\([^()]*(?:T|var\(--text\))[^()]*\)/g, "T"); }
    // 11 px as a floor is the smallest that he may set himself.
    if (/(?<![\w.])\d+(?:\.\d+)?px/.test(open.replace(/max\(11px,/g, "max("))) fixed.push(`${f}: ${name}: ${value}`);
  }
  expect(seen).toBeGreaterThan(150);
  expect(fixed).toEqual([]);
});
