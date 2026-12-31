/**
 * R14, R52: the store is replaced by an older one while a call or a look is on its way, and nobody says so. The store then refuses the outcome,
 * so the journal must not say that the call ended: `ended` stands for an outcome that was kept, and `ended` in the queue for a call that never began.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { sweep } from "../../contract/job/scratch.ts";
import { effectKey } from "../../contract/keys.ts";
import { House } from "./house.ts";

setDefaultTimeout(120_000);
afterAll(sweep);

const calls = (h: House, tap: string): string[] => h.journal.calls.filter((l) => l.effect === effectKey(tap)).map((l) => `${l.is} ${l.state}`.trim());
/** The dump comes back at the first command of which `at` says yes. */
const swap = (h: House, dump: number, at: (argv: readonly string[]) => boolean): (() => boolean) => {
  let done = false;
  h.before = (argv) => { if (!done && at(argv)) { done = true; h.restore(dump); } };
  return () => done;
};
const goesOut = (argv: readonly string[]): boolean => argv.some((x) => x.startsWith("--approve="));

for (const [kind, mode] of [["print", "ok"], ["print", "print apply=unverified"], ["alimtalk", "ok"]] as const)
  test(`R52 ${kind}, ${mode}: the store comes back from a dump while the call runs; it is called once, the restore is seen, and he is not told that nothing went out`, async () => {
    const h = new House(), tap = `tap-meanwhile-${kind}`;
    await h.press(kind, tap);
    const dump = h.kept.length;
    h.rig.mode = mode;
    const swapped = swap(h, dump, goesOut);
    h.start();
    await h.live(200, swapped);
    expect(swapped()).toBe(true);
    // The store refused the outcome: the last word of the journal is that the call began.
    expect(calls(h, tap)).toEqual(["begun"]);
    h.rig.mode = "ok";
    await h.live(1200);
    expect([h.store.keys("store_restore").length, h.asked.filter((a) => goesOut(a.argv)).length, h.happened]).toEqual([1, 1, 1]);
    expect([h.state_(tap), h.effect(tap).reason]).not.toEqual(["refused", "restored"]);
  });

test("R52 the store comes back from a dump while an uncertain print is looked for: it is not called again, and he is not told that nothing went out", async () => {
  const h = new House(), tap = "tap-meanwhile-look";
  await h.press("print", tap);
  const dump = h.kept.length;
  h.rig.mode = "print apply=unverified";
  h.start();
  await h.live(200, () => h.state_(tap) === "uncertain");
  expect(calls(h, tap)).toEqual(["begun", "ended uncertain"]);
  h.rig.mode = "ok";
  const swapped = swap(h, dump, () => true);
  await h.live(1200);
  expect(swapped()).toBe(true);
  expect(calls(h, tap)).not.toContain("ended queued");
  expect([h.store.keys("store_restore").length, h.ran("print apply"), h.happened]).toEqual([1, 1, 1]);
  expect([h.state_(tap), h.effect(tap).reason]).not.toEqual(["refused", "restored"]);
});

test("R52 the dump is older than the press itself: the call stays `begun`, and he is shown it as a stray", async () => {
  const h = new House(), tap = "tap-meanwhile-gone", dump = h.kept.length;
  await h.press("print", tap);
  const swapped = swap(h, dump, goesOut);
  h.start();
  await h.live(200, swapped).catch(() => {});
  expect(swapped()).toBe(true);
  expect(calls(h, tap)).toEqual(["begun"]);
  h.start();
  await h.live(300);
  expect([h.store.keys("store_restore").length, h.ran("print apply"), h.happened]).toEqual([1, 1, 1]);
  expect(h.store.keys("stray_effect")).toContain(`journal:${effectKey(tap)}`);
});
