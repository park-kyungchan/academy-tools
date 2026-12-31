/** The page's pauses have the length that was measured for his typing, and `quickPauses` shortens these two alone. */
import { expect, test } from "bun:test";
import { KEEP_AFTER_MS, TYPING_MS } from "../job.ts";
import { quickPauses, TENTH } from "./quick.ts";

quickPauses();
const took = async (ms: number): Promise<number> => { const t = performance.now(); await new Promise((r) => setTimeout(r, ms)); return performance.now() - t; };

test("a letter waits 250 ms before the page asks, a text 1000 ms before it is kept", () => { expect([TYPING_MS, KEEP_AFTER_MS]).toEqual([250, 1000]); });
test("only the two pauses are shortened, in their proportion", async () => {
  const [typing, keep, other] = await Promise.all([took(TYPING_MS), took(KEEP_AFTER_MS), took(300)]);
  expect(typing).toBeGreaterThanOrEqual(TYPING_MS / TENTH - 2); expect(typing).toBeLessThan(TYPING_MS);
  expect(keep).toBeGreaterThanOrEqual(KEEP_AFTER_MS / TENTH - 2); expect(keep).toBeLessThan(KEEP_AFTER_MS);
  expect(keep).toBeGreaterThan(typing); expect(other).toBeGreaterThanOrEqual(298);
});
