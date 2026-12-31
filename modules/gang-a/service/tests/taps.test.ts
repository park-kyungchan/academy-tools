import { expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, rmdirSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { complete } from "../../contract/invented/play.ts";
import { scratch } from "../../contract/job/scratch.ts";
import { Journal, type Tap } from "../journal.ts";
import { effectKey, recordKey, sectionStateKey } from "../../contract/keys.ts";
import { press as pressSchema, type Press } from "../../contract/messages/press.ts";
import type { PressAnswer } from "../../contract/messages/api.ts";
import { dayDraft, engineIsHere, House, memory, note, real, stepOf, until, type Behind } from "./house.ts";

const kinds: [string, (h: House) => Behind][] = [["in memory", (h) => memory(h.clock)], ...(engineIsHere() ? [["on the real engine", (h: House) => real(h.clock, h.dir)] as [string, (h: House) => Behind]] : [])];
const kept = (h: House, p: Press): boolean => h.behind.play.get("field_note", `n-${p.tap}`) !== null;
const taps = (h: House): string => readFileSync(join(h.settings.state, "taps.jsonl"), "utf8");
/** A record he wrote and may save: the shortest way to something that leaves the house. */
async function written(h: House, tap: string): Promise<Press> {
  await h.press(complete(stepOf("tap-rec-altair"), (id) => h.revision(id)));
  const { press, ...step } = stepOf("tap-save-altair");
  return complete({ ...step, press: { ...press, tap } }, (id) => h.revision(id));
}
const versions = (h: House): number => (h.behind.play.fn("sql_week", { from_on: TODAY, until_on: "2030-01-01" }) as { kind: string }[]).filter((d) => d.kind === "approve_text").length;

for (const [where, make] of kinds) {
  test(`G2 the same tap ten times is one tap, ${where}`, async () => {
    const h = await new House(make).open();
    // The time in this press and the count in the test move on: made a second time it would be another batch.
    const p = complete(stepOf("tap-rigel-5"), (id) => h.revision(id)), before = h.behind.calls.length;
    const five = await Promise.all(Array.from({ length: 5 }, () => h.press(p)));
    h.min = 30;
    for (let i = 0; i < 4; i++) five.push(await h.press(p));
    await h.again();
    five.push(await h.press(p));
    expect(five.map((a) => a.is)).toEqual(Array.from({ length: 10 }, () => "kept"));
    expect(five.filter((a) => a.is === "kept" && !a.again)).toHaveLength(1);
    expect(new Set(five.map((a) => JSON.stringify(a.is === "kept" && a.revisions))).size).toBe(1);
    expect(h.behind.play.get("sitting", "lms:910000000003")!.props["items_wrong"]).toBe(1);
    expect(h.behind.calls.slice(before).filter((c) => c.startsWith("batch")).length).toBeLessThan(2);
    expect(await h.press({ ...p, final_points: "9" } as Press)).toMatchObject({ is: "refused", code: "request_id_reused" });
    await h.close();
  }, 30_000);

  test(`G3 the store stopped in the middle: no tap is lost, none comes twice, their order stays, ${where}`, async () => {
    const h = await new House(make).open(), page = await h.page().come();
    const save = await written(h, "tap-away-save");
    const [a, b, c] = [note("before"), note("while"), note("after")];
    expect((await h.press(a)).is).toBe("kept");
    h.behind.mood("gone");
    // Two that need each other: the second writes on where the first began.
    const first = complete(stepOf("tap-rec-vega"), () => ""), second = complete(stepOf("tap-rec-vega-2"), () => "");
    expect(await h.press(b)).toEqual({ is: "not_kept", tap: b.tap, retry_after_s: 3 });
    // As the page sends them: the first alone, then both in one outbox, for both name what stood there before the first (contract R23).
    expect((await h.press(first)).is).toBe("not_kept");
    const box = (await (await h.ask("/api/outbox", { body: { taps: [first, second] } })).json()) as { answers: PressAnswer[] };
    expect(box.answers.map((x) => x.is)).toEqual(["not_kept", "not_kept"]);
    expect(await h.press(save)).toMatchObject({ is: "refused", code: "store_away" });
    await until("the page hears that the store is away", () => page.store === "away");
    expect(await h.board()).toMatchObject({ store: "away" });
    expect((await (await h.ask("/api/health")).json()) as object).toMatchObject({ store: "away", waiting: 3 });
    // The process ends and begins again while the store is still away.
    await h.again();
    expect((await h.press(b)).is).toBe("not_kept");
    expect((await h.press(c)).is).toBe("not_kept");
    h.behind.mood("here");
    await until("everything is in the store", () => h.service.presses.waiting === 0);
    expect([a, b, c].map((p) => kept(h, p))).toEqual([true, true, true]);
    expect(h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))!.props).toMatchObject({ progress: "Prime factors, step 2", version: 1 });
    // What the page still has it sends again, and hears that it is kept.
    for (const p of [b, first, second, c]) expect(await h.press(p)).toMatchObject({ is: "kept", again: true });
    expect(h.behind.play.get("effect", effectKey(save.tap))).toBeNull();
    // The refused save was not remembered: he presses again, and it goes.
    expect((await h.press(save)).is).toBe("kept");
    await h.close();
  }, 30_000);

  test(`G4 the answer is lost: a tap is sent again as it was, a save is only asked about, ${where}`, async () => {
    const h = await new House(make).open(), save = await written(h, "tap-deaf-save"), tap = note();
    h.behind.mood("deaf");
    // It stands in the store, and nobody knows.
    expect((await h.press(tap)).is).toBe("not_kept");
    expect(kept(h, tap)).toBe(true);
    h.behind.mood("here");
    await until("the tap has its answer", () => h.service.presses.waiting === 0);
    expect(await h.press(tap)).toMatchObject({ is: "kept", again: true });

    h.behind.mood("deaf");
    expect((await h.press(save)).is).toBe("not_kept");
    h.behind.mood("here");
    await until("the save has its answer", () => h.service.presses.waiting === 0);
    expect(await h.press(save)).toMatchObject({ is: "kept", effect: effectKey(save.tap) });
    expect(versions(h)).toBe(1);
    await h.close();
  }, 30_000);
}

test("G4 a save that never reached the store is not sent an hour later", async () => {
  const h = await new House().open(), save = await written(h, "tap-late-save"), m = memory(h.clock);
  // The line of a process that died between the disk and the store.
  await h.service.stop();
  const batch = { request_id: save.tap, actions: [{ request_id: "1", action_type: "keep_field_note", parameters: {} }] };
  appendFileSync(join(h.settings.state, "taps.jsonl"), `${JSON.stringify({ tap: save.tap, sha: "0".repeat(64), teacher: "t-1", at: "2027-01-11T08:00:00Z", press: save, batch })}\n`);
  await h.open();
  // The answer is told before its line is on the disk.
  await until("it was asked about", () => h.service.presses.waiting === 0 && taps(h).trim().split("\n").at(-1)!.includes('"answer"'));
  expect(h.behind.calls.filter((c) => c === `batch ${save.tap}`)).toEqual([]);
  expect(h.behind.calls).toContain("applied");
  expect(JSON.parse(taps(h).trim().split("\n").at(-1)!) as object).toMatchObject({ tap: save.tap, answer: { is: "refused", code: "store_away" } });
  m.end(); await h.close();
});

test("G5 the disk holds a tap before the page hears of it, for this account only, and no words once it is answered", async () => {
  const h = await new House().open(), secret = "words about somebody", waiting = note(secret);
  h.behind.mood("gone");
  await h.press(waiting);
  expect(taps(h)).toContain(secret);
  expect([statSync(join(h.settings.state, "taps.jsonl")).mode & 0o777, statSync(h.settings.state).mode & 0o777]).toEqual([0o600, 0o700]);
  // A crash cut off the last line; nobody was told about that one.
  await h.service.stop();
  appendFileSync(join(h.settings.state, "taps.jsonl"), '{"tap":"tap-cut-off","sha":"');
  h.behind.mood("here");
  await h.open();
  await until("it is kept", () => h.service.presses.waiting === 0);
  expect(kept(h, waiting)).toBe(true);
  await h.again();
  expect(taps(h)).not.toContain(secret);
  expect(taps(h)).toContain(waiting.tap);
  await h.close();
});

test("G7 two pages, one offline: one question that says what stands there, and nothing is overwritten", async () => {
  const h = await new House().open(), pc = await h.page().come(), phone = await h.page().come();
  const section = sectionStateKey(PUPILS.mira.key, "ZZ01|12|1"), id = `section_state:${section}`;
  const verdict = (tap: string, device: string, v: string, from: typeof pc): Press => pressSchema.parse({ ...complete(stepOf("tap-mira-2"), () => ""), tap, device, verdict: v, saw: { [id]: from.rows.get(`section|${section}`)!.revision } });
  await until("both have the board", () => pc.rows.size > 0 && phone.rows.size > 0);
  await phone.leave();
  const late = verdict("tap-phone-1", "phone", "open", phone);
  expect((await h.press(verdict("tap-pc-1", "pc", "assumed", pc))).is).toBe("kept");
  await until("the PC sees it", () => pc.rows.get(`section|${section}`)?.state === "assumed");
  expect(phone.rows.get(`section|${section}`)!.state).toBe("open");

  const r = await h.ask("/api/outbox", { body: { taps: [note("on the way"), late, note("later")] } }), { answers } = (await r.json()) as { answers: PressAnswer[] };
  expect(answers.map((a) => a.is)).toEqual(["kept", "question", "kept"]);
  expect(answers[1]).toEqual({ is: "question", tap: "tap-phone-1", code: "changed_since", choices: ["keep_theirs", "take_mine", "look"],
    now: [{ object: id, revision: h.revision(id), label: "assumed", at: late.at, device: "pc" },
      { object: "lesson_decision:d-tap-pc-1", revision: h.revision("lesson_decision:d-tap-pc-1"), label: "assumed", at: late.at, device: "pc" }] });
  await phone.come();
  await until("the phone has what it missed", () => phone.shown === pc.shown && phone.rows.get(`section|${section}`)?.state === "assumed");
  expect(phone.got.filter((e) => e.is === "board")).toHaveLength(1);
  await h.close();
});

test("G7 a second text beside an open one names the open one, so that it can be replaced", async () => {
  const h = await new House().open(), save = await written(h, "tap-slot-1");
  await h.press(save);
  const second = pressSchema.parse({ ...save, tap: "tap-slot-2" });
  expect(await h.press(second)).toMatchObject({ is: "question", code: "slot_taken", now: [{ object: `effect:${effectKey(save.tap)}`, label: "queued" }, { object: "lesson_decision:d-tap-slot-1" }] });
  expect(await h.press(pressSchema.parse({ ...save, tap: "tap-slot-3", replaces: effectKey(save.tap) }))).toMatchObject({ is: "kept" });
  await h.close();
});

test("G8 a phone's box of taps: each has its own answer, a bad one holds up nobody, what leaves the house is refused", async () => {
  const h = await new House().open(), [a, b] = [note(), note()], save = await written(h, "tap-box-save");
  const r = await h.ask("/api/outbox", { body: { taps: [a, { ...b, tap: "tap-box-bad", way: "sung" }, { no: "tap" }, save, b] } });
  expect(((await r.json()) as { answers: PressAnswer[] }).answers.map((x) => [x.tap, x.is, "code" in x ? x.code : ""])).toEqual([[a.tap, "kept", ""], ["tap-box-bad", "refused", "input_invalid"], [save.tap, "refused", "not_allowed_here"], [b.tap, "kept", ""]]);
  for (const body of [{}, { taps: [] }, { taps: Array.from({ length: 201 }, () => a) }, "no json"]) expect((await h.ask("/api/outbox", { body })).status).toBe(400);
  await h.close();
});

/** Every tap that the service holds, as its file says after a restart, and what the store has of them. */
const stands = async (h: House): Promise<{ waiting: number; aside: { tap: string; code: string; do: string }[] }> => ({ waiting: ((await (await h.ask("/api/health")).json()) as { waiting: number }).waiting, aside: (await h.board()).aside });
const settle = async (h: House, tap: string, then: "again" | "let_go"): Promise<string[]> => ((await (await h.ask("/api/aside", { body: { tap, then } })).json()) as { aside: { tap: string }[] }).aside.map((x) => x.tap);

test("G30 a tap that the engine can never take is put aside in sight with its reason, and the ones behind it go on", async () => {
  const h = await new House().open(), page = await h.page().come(), bad = pressSchema.parse({ ...note("never", "tap-never-1"), student: PUPILS.vega.key }), behind = [note(), note(), note()];
  h.behind.breaksAt!.add(bad.tap);
  const first = await h.press(bad);
  expect(first).toEqual({ is: "not_kept", tap: bad.tap, retry_after_s: 3 });
  for (const p of behind) await h.press(p);
  await until("those behind are in the store", () => behind.every((p) => kept(h, p)));
  await until("every page shows it", () => page.aside.includes(bad.tap));
  // In the store is not yet answered: its line in `presses` comes between the two.
  await until("nothing waits", async () => (await stands(h)).waiting === 0);
  expect(await stands(h)).toEqual({ waiting: 0, aside: [{ tap: bad.tap, do: "keep_note", object: "", student: PUPILS.vega.key, choice: "thought", at: bad.at, device: "phone", code: "store_failure" }] as never });
  // The store counts as here: a save is not refused because of one bad tap.
  await until("the store is here", () => page.store === "here");
  expect((await h.press(await written(h, "tap-beside-aside"))).is).toBe("kept");
  // What the page still has it sends again, and hears that the service holds it.
  expect(await h.press(bad)).toEqual({ is: "aside", tap: bad.tap, code: "store_failure" });
  // It outlives the process, with its words.
  await h.again();
  expect((await stands(h)).aside.map((x) => x.tap)).toEqual([bad.tap]);
  expect(taps(h)).toContain('"text":"never"');
  // Tried again it fails again and comes back; once the fault is mended it goes in, once.
  await settle(h, bad.tap, "again");
  await until("it is aside again", async () => (await stands(h)).aside.length === 1);
  h.behind.breaksAt!.clear();
  expect(await settle(h, bad.tap, "again")).toEqual([]);
  await until("it is kept", () => kept(h, bad));
  await until("no page shows it", () => h.service.presses.aside.length === 0);
  expect(await h.press(bad)).toMatchObject({ is: "kept", again: true });
  await h.close();
}, 20_000);

test("G30 let go by his press it is gone from sight, and the same tap is never done later", async () => {
  const h = await new House().open(), bad = note("let go", "tap-let-go");
  h.behind.breaksAt!.add(bad.tap);
  await h.press(bad);
  await until("it is aside", () => h.service.presses.aside.length === 1);
  expect(await settle(h, "tap-not-there", "let_go")).toEqual([bad.tap]);
  expect(await settle(h, bad.tap, "let_go")).toEqual([]);
  h.behind.breaksAt!.clear();
  await h.again();
  expect(await h.press(bad)).toMatchObject({ is: "refused", code: "let_go" });
  expect(kept(h, bad)).toBe(false);
  expect(taps(h)).not.toContain('"text":"let go"');
  await h.close();
});

test("G31 when the store fails at every tap it is the store: nothing stays aside, and all go in afterwards in their order", async () => {
  const h = await new House().open();
  h.behind.breaksAt!.add("all");
  const first = complete(stepOf("tap-rec-vega"), () => ""), second = complete(stepOf("tap-rec-vega-2"), () => ""), third = note();
  await h.press(first);
  // Alone it cannot be known whose fault it is, so it steps aside on trial.
  await until("the first is on trial", () => h.service.presses.aside.length === 1);
  await h.press(second); await h.press(third);
  await until("each was tried", () => [first, second, third].every((p) => h.behind.calls.includes(`broke ${p.tap}`)));
  await Bun.sleep(400);
  expect([h.service.presses.aside.length, h.service.presses.waiting]).toEqual([0, 3]);
  h.behind.breaksAt!.clear();
  await until("all are in", () => h.service.presses.waiting === 0);
  expect([h.service.presses.aside.length, kept(h, third)]).toEqual([0, true]);
  // The second wrote on where the first began.
  expect(h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, TODAY))!.props).toMatchObject({ progress: "Prime factors, step 2", version: 1 });
  await h.close();
}, 20_000);

test("G31 two bad ones, one after the other, hold up nobody either; an absence of the store blames no tap", async () => {
  const h = await new House().open(), [a, b, c] = [note("a", "tap-bad-a"), note("b", "tap-bad-b"), note("c", "tap-good-c")];
  h.behind.mood("gone");
  for (const p of [a, b, c]) await h.press(p);
  await Bun.sleep(600);
  expect([h.service.presses.aside.length, h.service.presses.waiting]).toEqual([0, 3]);
  h.behind.breaksAt!.add(a.tap).add(b.tap);
  h.behind.mood("here");
  await until("the good one is in", () => kept(h, c));
  await until("both are aside", () => h.service.presses.aside.length === 2);
  expect(h.service.presses.waiting).toBe(0);
  await h.close();
}, 20_000);

test("R23 what he wrote one after the other in one outbox is all kept without a question; also when the first was kept in an earlier call, and when the service stops in between", async () => {
  const day = (d: string) => `lesson_record:${recordKey(PUPILS.vega.key, d)}`, on = (d: string, tap: string, progress: string): Press => pressSchema.parse({ do: "write_record", tap, at: timeAt(1), device: "phone", saw: { [day(d)]: "" }, student: PUPILS.vega.key, day: d, text: { progress } });
  const h = await new House().open(), box = async (...taps: Press[]) => ((await (await h.ask("/api/outbox", { body: { taps } })).json()) as { answers: PressAnswer[] }).answers.map((a) => a.is);
  const now = (d: string): unknown => h.behind.play.get("lesson_record", recordKey(PUPILS.vega.key, d))!.props["progress"], A = "2027-01-12", B = "2027-01-14", C = "2027-01-15";
  expect(await box(on(A, "tap-chain-a1", "one"), note(), on(A, "tap-chain-a2", "two"), on(A, "tap-chain-a3", "three"))).toEqual(["kept", "kept", "kept", "kept"]);
  // The answer to the first got lost on the way, so the page sends it again, with one more behind it.
  await h.press(on(B, "tap-chain-b1", "one")); await h.press(pressSchema.parse({ ...on(B, "tap-chain-b2", "two"), saw: { [day(B)]: h.revision(day(B)) } }));
  expect(await box(on(B, "tap-chain-b1", "one"), on(B, "tap-chain-b3", "three"))).toEqual(["kept", "question"]);
  // Nobody of this outbox wrote "two": another page may have, and then it is asked. The same without it goes in.
  await h.press(on(C, "tap-chain-c1", "one"));
  expect(await box(on(C, "tap-chain-c1", "one"), on(C, "tap-chain-c2", "two"), on(C, "tap-chain-c3", "three"))).toEqual(["kept", "kept", "kept"]);
  expect([now(A), now(B), now(C)]).toEqual(["three", "two", "three"]);
  h.behind.mood("gone");
  expect(await box(...["d1", "d2", "d3"].map((n) => on("2027-01-19", `tap-chain-${n}`, n)))).toEqual(["not_kept", "not_kept", "not_kept"]);
  await h.again(); h.behind.mood("here");
  await until("all are in the store", () => h.service.presses.waiting === 0);
  expect(now("2027-01-19")).toBe("d3");
  // Two presses that come alone say nothing of each other: the second did not see the first.
  await h.press(on("2027-01-20", "tap-chain-e1", "one"));
  expect(await h.press(on("2027-01-20", "tap-chain-e2", "two"))).toMatchObject({ is: "question", code: "changed_since", now: [{ object: day("2027-01-20"), fields: { progress: "one" } }] });
  await h.close();
});

test("R11 a clinic whose saving is open since an earlier day is named when he asks for the same paper on another day", async () => {
  const h = await new House().open(), { press: made, ...step } = stepOf("tap-make-rigel");
  const ask = (tap: string, day: string): Press => complete({ ...step, press: { ...made, tap, day } as typeof made }, (id) => h.revision(id));
  expect((await h.press(complete(stepOf("tap-clinic-rigel"), (id) => h.revision(id)))).is).toBe("kept");
  expect(await h.press(ask("tap-first-day", TODAY))).toMatchObject({ is: "kept" });
  // The slot of a clinic has no day in it, so a search by the day of the press would find nothing.
  expect(await h.press(ask("tap-other-day", "2027-01-18"))).toMatchObject({ is: "question", code: "slot_taken", now: [{ object: `effect:${effectKey("tap-first-day")}` }] });
  await h.close();
});

for (const restored of [false, true])
  test(`G3 the store is ${restored ? "restored" : "away for a moment"} while a save is being made: he hears "refused", nothing of it goes out, and the tap behind it is not lost`, async () => {
    const reached = Promise.withResolvers<void>(), go = Promise.withResolvers<void>();
    let holds = false;
    const h = await new House().open({ beatMs: 1_000_000, draft: (async (p: Press) => { if (holds) { reached.resolve(); await go.promise; } return dayDraft(p); }) as never });
    const save = await written(h, "tap-race-save"), behind = note("behind it");
    holds = true;
    const said = h.press(save);
    await reached.promise;
    const other = h.press(behind);
    await until("both wait", () => h.service.presses.waiting === 2);
    h.service.presses.gone(restored ? "store_restored" : "store_busy", restored);
    expect(await said).toMatchObject({ is: "refused", code: restored ? "store_restored" : "store_away" });
    expect(await other).toMatchObject({ is: "not_kept" });
    h.service.presses.here();
    holds = false; go.resolve();
    await until("nothing waits", () => h.service.presses.waiting === 0);
    expect([h.behind.play.get("effect", effectKey(save.tap)), kept(h, behind)]).toEqual([null, true]);
    expect(await h.press(behind)).toMatchObject({ is: "kept", again: true });
    // As he was told: he presses again, and it goes out once.
    expect(await h.press({ ...save, tap: "tap-race-save-2" })).toMatchObject({ is: "kept" });
    expect(versions(h)).toBe(1);
    await h.close();
  }, 30_000);

test("R52 a tap that is being made when the store comes back from a dump goes in only after the comparison", async () => {
  let wall: Promise<void> | null = null;
  const go = Promise.withResolvers<void>(), h = await new House((x) => memory(x.clock, () => wall ?? Promise.resolve())).open({ beatMs: 1_000_000 });
  const p = complete(stepOf("tap-rec-vega"), (id) => h.revision(id)), before = h.behind.calls.length;
  wall = go.promise;
  const said = h.press(p);
  await until("it is being made", () => h.behind.calls.length > before);
  // The beat that compares the store ends when this test says so.
  const { presses } = h.service, here = presses.here.bind(presses);
  presses.here = () => {};
  presses.gone("store_restored", true);
  expect(await said).toMatchObject({ is: "not_kept" });
  wall = null; go.resolve();
  await Bun.sleep(100);
  expect([h.behind.calls.slice(before).filter((c) => c.startsWith("batch")), presses.waiting]).toEqual([[], 1]);
  here();
  await until("it is in", () => h.service.presses.waiting === 0);
  expect(await h.press(p)).toMatchObject({ is: "kept", again: true });
  await h.close();
}, 30_000);

test("G2 a full disk that leaves half a line does not stop the next start", async () => {
  const dir = scratch("torn"), path = join(dir, "taps.jsonl"), j = await Journal.open(path);
  const tap = (name: string): Tap => ({ tap: name, sha: "a".repeat(64), teacher: "t-1", at: "2027-01-11T10:00:00Z", press: note("a", name) });
  await j.keep(tap("tap-torn-a"));
  const handle = await open(join(dir, "other"), "w"), proto = Object.getPrototypeOf(handle) as { appendFile: (x: string) => Promise<void> }, whole = proto.appendFile;
  proto.appendFile = async function (this: unknown, x: string) { await whole.call(this, x.slice(0, 40)); throw new Error("ENOSPC"); };
  // The second copy has no place either.
  mkdirSync(`${path}.next`);
  try { await expect(j.keep(tap("tap-torn-b"))).rejects.toThrow("ENOSPC"); } finally { proto.appendFile = whole; rmdirSync(`${path}.next`); await handle.close(); }
  await j.keep(tap("tap-torn-c"));
  await j.close();
  const next = await Journal.open(path);
  expect(next.open.map((t) => t.tap)).toEqual(["tap-torn-a", "tap-torn-c"]);
  await next.close();
});
