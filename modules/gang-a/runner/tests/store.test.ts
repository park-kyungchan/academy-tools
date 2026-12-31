/** A store that goes away, that came back older than the world, and a second runner beside the first. */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LEDGER_OF_SENDS } from "../../contract/effect/rules.ts";
import { effectKey } from "../../contract/keys.ts";
import { scratch, sweep } from "../../contract/job/scratch.ts";
import { Journal } from "../journal.ts";
import { NEXT_LESSON, PUPILS } from "../../contract/invented/class.ts";
import { House } from "./house.ts";
import { KINDS } from "./presses.ts";

// The disk is written for each line of a journal, and a checking host may be slow.
setDefaultTimeout(120_000);
afterAll(sweep);
const TAP = "tap-store-1";
const strays = (h: House) => h.store.keys("stray_effect").map((k) => h.store.get("stray_effect", k)!.props as { kind: string; source: string; what: string });
/** No thing of one press took place twice. */
const twice = (h: House): string[] => { const seen = new Set<string>(); return h.rig.world.done.map((d) => `${d.command} ${d.subject} ${d.day} ${d.plan}`).filter((k) => seen.has(k) || !seen.add(k)); };

test("S1 the store goes away at each step, for seconds or minutes, having kept what it was sent or not: one call, and the end is written down", async () => {
  for (const kind of ["daily_record", "print"] as const) {
    const clean = new House();
    await clean.press(kind, TAP); clean.start(); await clean.live(60);
    const span = 12;
    for (let at = 0; at <= span; at++) for (const [lasts, kept] of [[4, true], [4, false], [150, true], [150, false]] as const) {
      const h = new House();
      await h.press(kind, TAP); h.start();
      h.away = { from: h.now + at * 500, to: h.now + at * 500 + lasts * 1000, kept };
      await h.live(400);
      const e = h.effect(TAP);
      expect({ kind, at, lasts, kept, state: e.state, happened: h.happened, unsettled: h.journal.unsettled.length }).toEqual({ kind, at, lasts, kept, state: "confirmed", happened: 1, unsettled: 0 });
    }
  }
});

test("S2 the store is away for longer than a minute when the call is about to begin: it does not go out on an old plan", async () => {
  const h = new House();
  await h.press("study_report", TAP); h.start();
  h.before = (argv) => { if (argv[1] === "plan" && !h.away) h.away = { from: h.now, to: h.now + 200_000, kept: true }; };
  await h.live(190);
  expect([h.happened, h.ran("studyreport save")]).toEqual([0, 0]);
  await h.live(200);
  // Kept or not, the store said `sending`, and the journal knows of no call: back to the queue, and planned anew.
  expect([h.state_(TAP), h.happened, h.asked.filter((a) => a.argv[1] === "plan").length]).toEqual(["confirmed", 1, 2]);
});

test("S3 killed while the store does not know the end: the journal does; a print he counts all the same", async () => {
  for (const kind of ["daily_record", "print"] as const) {
    const h = new House();
    await h.press(kind, TAP); h.start();
    h.before = (argv) => { if (argv[1] === "apply") h.away = { from: h.now, to: Infinity }; };
    h.diesBy = h.now + 50_000;
    await h.live(60);
    expect([h.dead, h.state_(TAP), h.happened]).toEqual([true, "sending", 1]);
    h.diesBy = Infinity; h.away = null; h.before = null; h.start();
    await h.live(90);
    // Only the answer of its own call, heard while it was on its way, says that all sheets are out (contract R51).
    if (kind === "print") { expect([h.state_(TAP), h.effect(TAP).askWhy]).toEqual(["uncertain", "how_many_sheets"]); expect(h.count(TAP, 3)).toBe("kept"); }
    expect([kind, h.state_(TAP), h.effect(TAP).sheetsOut, h.happened]).toEqual([kind, "confirmed", kind === "print" ? 3 : null, 1]);
  }
});

for (const kind of KINDS) test(`S4 ${kind}: restored from a dump before its call, it does not go out a second time`, async () => {
  for (const running of [false, true]) for (const announced of [false, true]) {
    const h = new House();
    await h.press(kind, TAP); h.start();
    const dump = h.kept.length, at = h.rig.time();
    await h.live(120);
    expect([h.state_(TAP), h.happened]).toEqual(["confirmed", 1]);
    h.restore(dump);
    if (announced) writeFileSync(join(h.state, "restored"), at);
    expect(h.state_(TAP)).toBe("queued");
    if (!running) h.start();
    await h.live(900);
    const e = h.effect(TAP);
    expect({ running, announced, happened: h.happened, end: e.state === "confirmed" || e.askHim, state: e.state === "refused" }).toEqual({ running, announced, happened: 1, end: true, state: false });
    expect(existsSync(join(h.state, "restored"))).toBe(false);
  }
});

for (const kind of KINDS) test(`S5 ${kind}: the store does not know the press at all: he is shown it, and nothing of the kind goes out before he has looked`, async () => {
  const h = new House(), dump = h.kept.length;
  await h.press(kind, TAP); h.start();
  await h.live(120);
  h.restore(dump);
  await h.live(60);
  expect(strays(h).map((s) => [s.kind, s.source])).toEqual([[kind, "journal"]]);
  // He presses the same again, in good faith.
  await h.press(kind, "tap-store-2").catch(() => null);
  await h.live(300);
  expect([h.happened, h.store.get("effect", effectKey("tap-store-2"))?.props["state"] ?? "queued"]).toEqual([1, "queued"]);
  const calls = h.asked.length;
  await h.live(120);
  expect(h.asked.length).toBe(calls);
});

test("S6 a day of all kinds, restored to each of its moments: no thing takes place twice", async () => {
  const day = async (): Promise<House> => {
    const h = new House();
    for (const [i, k] of KINDS.entries()) { await h.press(k, `tap-day-${i}`, k === "study_report" ? "altair" : k === "alimtalk" ? "mira" : "vega"); h.rig.now += 1000; }
   
    h.start(); await h.live(200);
    return h;
  };
  const batches = (await day()).kept.length, days = await Promise.all(Array.from({ length: batches + 1 }, day));
  for (const [to, h] of days.entries()) {
    h.restore(to);
    if (to % 2) h.start();
    await h.live(400);
    expect({ to, twice: twice(h), done: h.happened }).toEqual({ to, twice: [], done: KINDS.length });
  }
});

test("S7 a journal that is gone is like a store that came back: what is open is held and looked for first", async () => {
  const h = new House();
  await h.press("daily_record", TAP); await h.press("print", "tap-store-p"); h.start();
  await h.live(200, () => h.happened === 2);
  h.restore(4);
  rmSync(join(h.state, "journal"));
  h.start();
  await h.live(900);
  expect(h.happened).toBe(2);
  expect([h.state_(TAP) === "confirmed" || h.effect(TAP).askHim, h.effect("tap-store-p").askHim]).toEqual([true, true]);
  // At the installation nothing can have gone out, and that is said once, by hand.
  const dir = scratch("first"), path = join(dir, "journal");
  Journal.first(path, () => 0);
  expect(() => { Journal.first(path, () => 0); }).toThrow("there already");
  expect(new Journal(path, () => 0).restoring).toBeNull();
});

test("S8 a ledger that is held is waited for; one that cannot be read is shown to him, for each kind it could hide", async () => {
  const h = new House();
  await h.press("print", TAP); await h.press("study_report", "tap-store-r");
  h.start(); writeFileSync(join(h.state, "restored"), h.rig.time());
  h.heldUntil = h.now + 120_000;
  await h.live(100);
  expect([h.happened, strays(h)]).toEqual([0, []]);
  await h.live(300);
  expect([strays(h), h.log.some((l) => l.includes("restore_waits"))]).toEqual([[], true]);
  // What was pressed before the restore sends nothing any more (contract R15).
  expect([h.happened, h.asked.some((a) => a.argv[1] === "save" || a.argv[1] === "apply")]).toEqual([0, false]);

  const long = new House();
  await long.press("study_report", TAP); long.start(); writeFileSync(join(long.state, "restored"), long.rig.time());
  long.heldUntil = Infinity;
  await long.live(900);
  expect(strays(long).map((s) => [s.source, s.kind]).sort()).toEqual([...LEDGER_OF_SENDS].sort().map((k) => ["attempts", k]));
  for (const s of strays(long)) expect(s.what).toStartWith("The list could not be read.");
});

test("S9 two runners without the lock between them: the store lets one begin, and the other harms nothing", async () => {
  for (const kind of KINDS) {
    const a = new House(), b = new House();
    await a.press(kind, TAP);
    Object.assign(b, { rig: a.rig, kept: a.kept });
    a.start(); b.start();
    // The second does a whole round at each call of the first, the worst moments included.
    let within = false;
    a.before = async () => { if (within) return; within = true; await b.runner.round().catch(() => null); within = false; };
    await a.live(200); await b.live(200);
    expect({ kind, happened: a.happened, state: a.state_(TAP) === "confirmed" || a.effect(TAP).askHim }).toEqual({ kind, happened: 1, state: true });
  }
});

test("S10 only the last line of the journal can be cut; damage anywhere else stops the start", () => {
  const path = join(scratch("journal"), "journal"), asked = (tap: string) => ({ at: "2027-01-11T12:00:00Z", is: "asked" as const, tap }), taps = (j: Journal) => j.shared.flatMap((l) => (l.is === "asked" ? [l.tap] : []));
  Journal.first(path, () => 0);
  const j = new Journal(path, () => 0); j.add(asked("tap-1")); j.close();
  appendFileSync(path, '{"at":"2027-01-11T12:');
  const again = new Journal(path, () => 0);
  expect([taps(again), again.lines.length]).toEqual([["tap-1"], 3]);
  again.add(asked("tap-2")); again.close();
  expect(taps(new Journal(path, () => 0))).toEqual(["tap-1", "tap-2"]);
  writeFileSync(path, readFileSync(path, "utf8").replace('"asked"', '"ask'));
  expect(() => new Journal(path, () => 0)).toThrow("is damaged");
});

test("S12 every restore leaves one `store_restore` whose key stands in the line `restored`; a store that lacks it is an older one (contract R52)", async () => {
  const h = new House(), dump = h.kept.length, found = () => h.journal.shared.flatMap((l) => (l.is === "restored" ? [l.restore] : [])), keys = () => h.store.keys("store_restore");
  h.start(); await h.live(10);
  // The line of the installation names none, and is no restore.
  expect([found(), keys()]).toEqual([[""], []]);
  writeFileSync(join(h.state, "restored"), h.rig.time()); await h.live(30);
  const first = found()[1]!;
  expect([keys(), h.store.get("store_restore", first)?.props["seen"], found().length]).toEqual([[first], false, 2]);
  await h.live(120);
  expect(found().length).toBe(2);
  // The same dump once more. Nobody says so, no press and no call has come since: only the missing object tells.
  h.restore(dump); expect(keys()).toEqual([]);
  await h.live(30);
  expect([found().length, keys()]).toEqual([3, [found()[2]!]]); expect(found()[2]).not.toBe(first);
  // A journal of before this rule: its line has no `restore`, and it is read as that of an installation.
  const path = join(scratch("old"), "journal");
  writeFileSync(path, '{"at":"2027-01-01T00:00:00Z","is":"restored","since":""}\n');
  expect(new Journal(path, () => 0).lines).toEqual([{ at: "2027-01-01T00:00:00Z", is: "restored", since: "", restore: "" }]);
});

test("S13 killed at each step of a restore: one `store_restore`, and the line names it", async () => {
  for (let n = 1; ; n++) {
    const h = new House();
    await h.press("daily_record", TAP);
    writeFileSync(join(h.state, "restored"), h.rig.time());
    const cut = await h.killedAt(n, 60), lines = h.journal.shared.filter((l) => l.is === "restored");
    expect({ n, keys: h.store.keys("store_restore"), lines: lines.slice(1).map((l) => l.restore) }).toEqual({ n, keys: [lines.at(-1)!.restore], lines: [lines.at(-1)!.restore] });
    if (!cut) { expect(n).toBeGreaterThan(5); break; }
  }
});

test("S14 the service's file of presses is gone: nothing goes out until the service has begun a new one, then once like a restore (contract R52 d)", async () => {
  const h = new House(), found = (): number => h.store.keys("store_restore").length;
  await h.press("study_report", TAP);
  h.rig.presses = null; h.start();
  await h.live(120);
  expect([h.state_(TAP), h.happened, h.asked, found()]).toEqual(["queued", 0, [], 0]);
  h.rig.presses = [{ at: h.rig.time(), is: "new" }];
  await h.live(120);
  expect([h.state_(TAP), h.effect(TAP).reason, h.happened, found()]).toEqual(["refused", "restored", 0, 1]);
  await h.live(120); h.start(); await h.live(60);
  expect(found()).toBe(1);
});

test("S15 up to which press the store was asked stands in the journal, and a start asks no further back", async () => {
  const h = new House(), remind = (n: number): string => h.send({ do: "remind", tap: `tap-remind-${n}`, student: PUPILS.vega.key, text: "Look again", kind: "follow_up", due: NEXT_LESSON });
  for (let n = 0; n < 5; n++) { expect(remind(n)).toBe("kept"); h.rig.now += 1000; }
  h.start(); await h.live(10);
  expect(h.journal.shared.at(-1)).toMatchObject({ is: "asked", tap: "tap-remind-4" });
  remind(5); await h.live(10); h.start(); await h.live(10);
  expect(h.journal.shared.flatMap((l) => (l.is === "asked" ? [l.tap] : []))).toEqual(["tap-remind-4", "tap-remind-5"]);
  // The newest is gone from the store, and two that came after it are there: it is found all the same (contract R52 g).
  h.kept.splice(h.kept.findIndex(([b]) => b.request_id === "tap-remind-5"), 1);
  remind(6); remind(7);
  await h.live(20);
  expect(h.store.keys("store_restore").map((k) => h.store.get("store_restore", k)!.props["lost"])).toEqual([1]);
});
