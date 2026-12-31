/**
 * W25: service rests while no page listens, no press waits, no effect is open, and the store is here.
 * Also covers point 3 (endless reading on a store with 100+ actions, and backoff when readAgain fails).
 */
import { afterEach, describe, expect, test } from "bun:test";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { complete } from "../../contract/invented/play.ts";
import { storeRef } from "../../contract/keys.ts";
import { House, memory, note, Page, stepOf, until, type MemoryOnt } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
const makeHouse = (opts: { beatMs?: number; restMs?: number } = {}) => {
  const h = new House((x) => memory(x.clock));
  houses.push(h);
  return { h, opts };
};
const countOf = (calls: readonly string[], name: string): number => calls.filter((c) => c === name).length;
const seedMany = (h: House, n = 120): void => {
  for (let off = 0; off < n; off += 60) {
    const actions = Array.from({ length: Math.min(60, n - off) }, (_, i) => ({
      request_id: String(i + 1),
      action_type: "open_reminder",
      parameters: { reminder: storeRef("reminder", `r-rest-${off + i}`), student: storeRef("student", PUPILS.vega.key), text: `Note ${off + i}`, kind: "follow_up" },
    }));
    const r = h.behind.play.batch({ request_id: `seed-rest-${off}`, actions }, timeAt(0));
    if (!r.ok) throw new Error(`seed failed: ${r.code}`);
  }
};

describe("W25 service rest", () => {
  test("resting minute without a page makes <= 2 lastSeq calls (30s beat at 1:100 scale); open page keeps 3s beat", async () => {
    // 1:100 time scale: 30ms = 3s, 300ms = 30s, 600ms = 1 simulated minute.
    const { h } = makeHouse();
    await h.open({ beatMs: 30, restMs: 300 });
    // Let initial rule registration (rules.begin()) settle via one opened+closed page before measuring steady rest.
    const p0 = await h.page().come();
    await until("initial settled", () => p0.rows.size > 0);
    await Bun.sleep(80);
    await p0.leave();
    await Bun.sleep(40);
    const quietStart = h.behind.calls.length;
    await Bun.sleep(600);
    const quietCalls = h.behind.calls.slice(quietStart);
    expect(countOf(quietCalls, "lastSeq")).toBeLessThanOrEqual(2);
    expect(quietCalls.filter((c) => c.startsWith("sql_"))).toEqual([]);

    const p = await h.page().come();
    await until("page has board", () => p.rows.size > 0);
    await Bun.sleep(40);
    const liveStart = h.behind.calls.length;
    await Bun.sleep(600);
    const liveLastSeq = countOf(h.behind.calls.slice(liveStart), "lastSeq");
    // Active beat at 30ms over 600ms should be ~18-20 calls (far above resting 2).
    expect(liveLastSeq).toBeGreaterThanOrEqual(15);
    await p.leave();
  });

  test("first page and board read after rest get external write immediately before showing old data", async () => {
    const { h } = makeHouse();
    await h.open({ beatMs: 30, restMs: 5000 });
    const p1 = await h.page().come();
    await until("initial board", () => p1.rows.size > 0);
    await p1.leave();
    // Wait until service enters rest.
    await Bun.sleep(60);

    // Another program writes while resting.
    const r = h.behind.play.batch({
      request_id: "ext-rest-1",
      actions: [{ request_id: "1", action_type: "open_reminder", parameters: { reminder: storeRef("reminder", "r-ext-rest-1"), student: storeRef("student", PUPILS.rigel.key), text: "External write", kind: "follow_up" } }],
    }, timeAt(2));
    expect(r.ok).toBe(true);

    // GET /api/board must see it at once (well before 5000ms rest).
    const t0 = performance.now();
    const b = await h.board();
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(b.rows.some((row) => row.part === "reminder" && row.key === "r-ext-rest-1")).toBe(true);

    // Another external write, then first SSE page opening must see it on its very first board event.
    const r2 = h.behind.play.batch({
      request_id: "ext-rest-2",
      actions: [{ request_id: "1", action_type: "open_reminder", parameters: { reminder: storeRef("reminder", "r-ext-rest-2"), student: storeRef("student", PUPILS.rigel.key), text: "External write 2", kind: "follow_up" } }],
    }, timeAt(3));
    expect(r2.ok).toBe(true);
    const t1 = performance.now();
    const p2 = await h.page().come();
    await until("p2 gets board", () => p2.got.some((e) => e.is === "board"));
    expect(performance.now() - t1).toBeLessThan(1000);
    expect(p2.rows.has("reminder|r-ext-rest-2")).toBe(true);
    await p2.leave();
  });

  test("press during rest is kept at normal speed and wakes runner when it creates an effect", async () => {
    const { h } = makeHouse();
    let wakes = 0;
    await h.open({ beatMs: 30, restMs: 5000, ops: { ask: () => Promise.resolve(null), others: () => Promise.resolve({}), wake: async () => { wakes++; } } });
    await Bun.sleep(60);

    const t0 = performance.now();
    expect(await h.press(note("during rest", "tap-rest-note"))).toMatchObject({ is: "kept" });
    expect(performance.now() - t0).toBeLessThan(1000);

    // Creating an effect wakes the runner and switches service back to active beat.
    await h.press(complete(stepOf("tap-rec-altair"), () => ""));
    expect(await h.press(complete(stepOf("tap-save-altair"), (id) => h.revision(id)))).toMatchObject({ is: "kept" });
    await until("runner wake sent", () => wakes >= 1, 1000);
    await Bun.sleep(40);
    const start = h.behind.calls.length;
    await Bun.sleep(200);
    expect(countOf(h.behind.calls.slice(start), "lastSeq")).toBeGreaterThanOrEqual(4);
  });

  test("store away and back during rest beats fast while away and sees restored state", async () => {
    const { h } = makeHouse();
    await h.open({ beatMs: 30, restMs: 5000 });
    await Bun.sleep(60);
    h.behind.mood("gone");
    const t0 = performance.now();
    expect(await h.press(note("away tap", "tap-away-rest"))).toMatchObject({ is: "not_kept" });
    expect(performance.now() - t0).toBeLessThan(1000);
    // While away, beats run at active speed (beatMs), not restMs.
    const start = h.behind.calls.length;
    await Bun.sleep(160);
    expect(countOf(h.behind.calls.slice(start), "lastSeq")).toBeGreaterThanOrEqual(3);
    // Back again: resumes here and settles back to rest.
    h.behind.mood("here");
    await until("store back", () => !h.service.presses.away, 1000);
    expect((await h.board()).store).toBe("here");
  });

  test("a store that stays restored is not read again at every beat, with a page open; what another writes is still seen, and it ends when the runner has dealt with it", async () => {
    const { h } = makeHouse();
    await h.open({ beatMs: 30, restMs: 5000 });
    expect(await h.press(note("before the restore", "tap-rest-restored"))).toMatchObject({ is: "kept" });
    // The same class again, without that press: an older dump.
    const old = memory(h.clock).store as MemoryOnt;
    (h.behind.store as MemoryOnt).m = old.m;
    await h.again({ beatMs: 30, restMs: 5000 });
    const p = await h.page().come();
    await until("restored board", () => p.rows.size > 0);
    expect((await h.board()).store).toBe("restored");
    await Bun.sleep(300);
    const start = h.behind.calls.length;
    await until("ten beats", () => countOf(h.behind.calls.slice(start), "lastSeq") >= 10, 10_000);
    const calls = h.behind.calls.slice(start);
    expect(calls.filter((c) => c.startsWith("sql_"))).toEqual([]);

    const r = h.behind.play.batch({ request_id: "ext-restored", actions: [{ request_id: "1", action_type: "open_reminder", parameters: { reminder: storeRef("reminder", "r-ext-restored"), student: storeRef("student", PUPILS.rigel.key), text: "External", kind: "follow_up" } }] }, timeAt(2));
    expect(r.ok).toBe(true);
    await until("the write of another is seen", () => p.rows.has("reminder|r-ext-restored"), 2000);
    await p.leave();
  });

  test("midnight during rest serves new day to the first page that opens", async () => {
    const { h } = makeHouse();
    await h.open({ beatMs: 30, restMs: 5000 });
    const p1 = await new Page(h, 1, null).come();
    await until("day 1 board", () => p1.got.some((e) => e.is === "board" && e.board.day === TODAY));
    await p1.leave();
    await Bun.sleep(60);
    h.min += 24 * 60;
    const t0 = performance.now();
    const p2 = await new Page(h, 1, null).come();
    await until("day 2 board", () => p2.got.some((e) => e.is === "board" && e.board.day > TODAY));
    expect(performance.now() - t0).toBeLessThan(1000);
    await p2.leave();
  });

  test("point 3: 120 actions, open page, close page, 10 beats -> only lastSeq runs", async () => {
    const { h } = makeHouse();
    seedMany(h, 120);
    expect((h.behind.store as MemoryOnt).seq).toBe(220);
    await h.open({ beatMs: 30, restMs: 30 });
    const p = await h.page().come();
    await until("board loaded", () => p.rows.size > 0);
    await Bun.sleep(120);
    await p.leave();
    await Bun.sleep(60);
    const start = h.behind.calls.length;
    await Bun.sleep(330);
    const during = h.behind.calls.slice(start);
    expect(countOf(during, "lastSeq")).toBeGreaterThanOrEqual(8);
    expect(during.filter((c) => c !== "lastSeq")).toEqual([]);
  });

  test("point 3: failing readAgain backs off instead of re-reading at every beat", async () => {
    const { h } = makeHouse();
    seedMany(h, 120);
    await h.open({ beatMs: 30, restMs: 30 });
    const p = await h.page().come();
    await until("board loaded", () => p.rows.size > 0);
    await p.leave();
    await Bun.sleep(60);

    const origFn = h.behind.store.fn.bind(h.behind.store);
    let fail = true;
    h.behind.store.fn = async (name, args, press) => {
      if (name === "sql_records_open" && fail) throw new Error("boom");
      return origFn(name, args, press);
    };
    // Trigger one refresh so readAgain hits the failure.
    h.behind.play.batch({
      request_id: "trigger-fail-1",
      actions: [{ request_id: "1", action_type: "open_reminder", parameters: { reminder: storeRef("reminder", "r-fail-1"), student: storeRef("student", PUPILS.vega.key), text: "x", kind: "follow_up" } }],
    }, timeAt(1));
    await until("failure triggered", () => h.behind.calls.includes("sql_records_open"));
    const start = h.behind.calls.length;
    await Bun.sleep(350); // ~11 beats
    const during = h.behind.calls.slice(start);
    const refreshes = countOf(during, "sql_lesson_part");
    // Without backoff this would be ~11 (one full refresh per beat). With backoff, <= 4.
    expect(refreshes).toBeLessThanOrEqual(4);

    // Once fixed and a new write arrives (or page opens), reading recovers immediately.
    fail = false;
    h.behind.play.batch({
      request_id: "trigger-recover-1",
      actions: [{ request_id: "1", action_type: "open_reminder", parameters: { reminder: storeRef("reminder", "r-recover-1"), student: storeRef("student", PUPILS.vega.key), text: "y", kind: "follow_up" } }],
    }, timeAt(2));
    const b = await h.board();
    expect(b.rows.some((r) => r.part === "reminder" && r.key === "r-recover-1")).toBe(true);
  });
});
