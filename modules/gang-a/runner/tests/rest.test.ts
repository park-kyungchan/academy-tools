/**
 * W25: runner rests 20 s while nothing is open, no cancel window runs, and nothing it began has no end yet.
 * A wake over the socket ends the rest at once; a lost wake still ends the rest within 20 s.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { effectKey } from "../../contract/keys.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { runnerAnswers } from "../ask.ts";
import { Facts, listen } from "../facts.ts";
import { Files } from "../files.ts";
import { Turns } from "../resources.ts";
import { BEAT_MS, REST_MS } from "../runner.ts";
import { Says } from "../says.ts";
import { House } from "./house.ts";

setDefaultTimeout(120_000);
afterAll(sweep);

/** Wrap runner's store port to count `sql_effects_open` and all other store calls. */
function countStore(h: House) {
  const counts: Record<string, number> = {};
  const port = h.runner.p.store as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const name of ["batch", "get", "fn", "corrected", "knows", "any"] as const) {
    const orig = port[name]!.bind(port);
    port[name] = (...args: unknown[]) => {
      const label = name === "fn" ? String(args[0]) : name;
      counts[label] = (counts[label] ?? 0) + 1;
      return orig(...args);
    };
  }
  const reset = () => { for (const k of Object.keys(counts)) delete counts[k]; };
  return { counts, reset };
}

test("resting minute calls sql_effects_open 3 times (20 s rest); open effect uses 2 s beat", async () => {
  const h = new House();
  h.start();
  await h.runner.round(); // initial #ready sweep
  const { counts, reset } = countStore(h);
  reset();

  // 60 simulated seconds with nothing open: 3 rounds at 20 s each (30 rounds before at 2 s).
  await h.live(60);
  expect(counts["sql_effects_open"]).toBe(3);

  // Add an effect and check that round() drops back to BEAT_MS (2 s) while it waits (cancel window).
  await h.press("alimtalk", "tap-rest-active", "vega");
  const wait = await h.runner.round();
  expect(wait).toBe(BEAT_MS);
  expect(REST_MS).toBe(20_000);
  expect(BEAT_MS).toBe(2_000);
});

test("wake over the socket ends the rest at once (including when wake arrives mid-round)", async () => {
  const state = scratch("wake-state"), plans = scratch("wake-plans"), socket = join(scratch("wake-sock"), "s");
  mkdirSync(state, { recursive: true, mode: 0o700 });
  let woke = 0;
  let endSleep: (() => void) | null = null;
  let pendingWake = false;
  const sleep = (ms: number): Promise<void> => {
    if (pendingWake) { pendingWake = false; return Promise.resolve(); }
    return new Promise((done) => {
      const t = setTimeout(() => { endSleep = null; done(); }, ms);
      endSleep = () => { clearTimeout(t); endSleep = null; done(); };
    });
  };
  const wake = (): void => { woke++; if (endSleep) endSleep(); else pendingWake = true; };

  const h = new House();
  h.start();
  const door = listen(new Facts({
    store: h.runner.p.store,
    files: new Files(plans, join(state, "files")),
    run: () => Promise.resolve({ exit: 0, stdout: "{}", stderr: "" }),
    turns: new Turns(),
    says: new Says(),
    log: () => {},
    now: () => h.now,
    addresses: h.addresses,
    prints: () => new Set(),
    results: join(state, "results.json"),
    quiet: () => h.runner.quiet(),
    wake,
  }), socket, () => {});
  try {
    const ask = runnerAnswers(socket);
    // Case 1: wake arrives while sleeping for REST_MS -> ends sleep immediately.
    const sleeping = sleep(REST_MS);
    const t0 = performance.now();
    await ask.wake?.();
    await sleeping;
    expect(performance.now() - t0).toBeLessThan(500);
    expect(woke).toBe(1);

    // Case 2: wake arrives while round is running (no active sleeper) -> next sleep returns at once.
    await ask.wake?.();
    const t1 = performance.now();
    await sleep(REST_MS);
    expect(performance.now() - t1).toBeLessThan(500);
    expect(woke).toBe(2);
  } finally {
    await door.stop();
  }
});

test("effect asked during rest without wake begins within 20 s bound", async () => {
  const h = new House();
  h.start();
  await h.runner.round(); // #ready
  // Runner sees nothing and chooses REST_MS (20 s).
  const rest = await h.runner.round();
  expect(rest).toBe(REST_MS);
  // Effect arrives while runner sleeps (no wake sent).
  await h.press("study_report", "tap-rest-lost-wake", "vega");
  // Rest expires after at most 20 s, then runner picks it up and finishes it.
  h.rig.now += rest;
  expect(await h.runner.round()).toBe(0);
  await h.live(10);
  expect([h.state_("tap-rest-lost-wake"), h.happened]).toEqual(["confirmed", 1]);
});

test("cancel in time during active cancel window still cancels and sends nothing", async () => {
  const h = new House();
  h.start();
  await h.runner.round();
  expect(await h.runner.round()).toBe(REST_MS);

  await h.press("alimtalk", "tap-rest-cancel", "vega");
  const firstWait = await h.runner.round();
  expect(firstWait).toBeLessThanOrEqual(BEAT_MS);
  await h.live(20);
  expect(h.asked).toEqual([]);
  expect(h.send({ do: "cancel", tap: "tap-rest-cancel-no", effect: effectKey("tap-rest-cancel") })).toBe("kept");
  await h.live(60);
  expect([h.state_("tap-rest-cancel"), h.happened]).toEqual(["cancelled", 0]);
});

test("killed during rest and started again: nothing happens twice", async () => {
  const h = new House();
  await h.press("study_report", "tap-rest-kill", "vega");
  h.start();
  await h.live(30);
  expect([h.state_("tap-rest-kill"), h.happened]).toEqual(["confirmed", 1]);

  // Now resting with nothing open.
  expect(await h.runner.round()).toBe(REST_MS);
  // Simulate kill & restart during rest.
  h.start();
  await h.runner.round(); // #ready sweep
  expect(await h.runner.round()).toBe(REST_MS);
  await h.live(60);
  expect([h.state_("tap-rest-kill"), h.happened]).toEqual(["confirmed", 1]);
});
