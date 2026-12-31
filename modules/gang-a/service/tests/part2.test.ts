/** What the contract asked of the service before anybody had built it; each was red until part 2 of jobs.md. The views of unbuilt kinds stand in live.test.ts (G23). */
import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { itemKey, PUPILS, TODAY } from "../../contract/invented/class.ts";
import { timeAt } from "../../contract/invented/day.ts";
import { storeRef } from "../../contract/keys.ts";
import { jobAnswer } from "../../contract/messages/api.ts";
import { press as pressSchema } from "../../contract/messages/press.ts";
import type { OpAnswers } from "../jobs.ts";
import { House, memory, MemoryOnt, note, until } from "./house.ts";

const houses: House[] = [];
afterEach(async () => { for (const h of houses.splice(0)) await h.close(); });
const house = async (locked = false, parts: Parameters<House["open"]>[0] = {}): Promise<House> => { const h = new House((x) => memory(x.clock, undefined, locked)); houses.push(h); return await h.open(parts); };
const name = (kind: string) => pressSchema.parse({ do: "name_first", tap: `tap-first-${kind.replace("_", "-")}`, at: timeAt(1), device: "pc", saw: {}, kind, subject: PUPILS.vega.key });

test("R17 the board says how far each kind is opened, and tells it when he opens one", async () => {
  const h = await house(true), p = await h.page().come();
  expect(await h.press(name("daily_record"))).toMatchObject({ is: "kept" });
  await until("the board knows", async () => (await h.board()).gates.some((g) => g.kind === "daily_record" && g.state === "first" && g.subject === PUPILS.vega.key), 500);
  expect(p.got.some((e) => e.is === "beside" && e.gates.length === 1)).toBe(true);
});

test("R17 the store alone says what is open", async () => {
  const h = await house();
  // It is open in the store, so the only thing that can be wrong with it is that nobody showed him this draft.
  const p = pressSchema.parse({ do: "request_effect", tap: "tap-gate-alone", at: timeAt(1), device: "pc", saw: {}, kind: "print", subject: "class:one", thing: "x", papers: [], day: TODAY, recipient: "printer:bench", content: {}, base: "", digest: "0".repeat(64), pages_shown: 1, sheets_total: 1 });
  expect(await h.press(p)).not.toMatchObject({ code: "kind_locked" });
});

test("R33, R47 the rules that propose are registered at the start, before the first press, and their proposals stand on the board", async () => {
  const h = await house();
  expect(h.behind.play.get("proposing_rule", "all_done_a")?.props["state"]).toBe("in_use");
  expect((await h.board()).proposals.length).toBeGreaterThan(0);
});

test("R52 every press that is kept has its line in `presses` before the page hears of it", async () => {
  const h = await house(), tap = note();
  expect(await h.press(tap)).toMatchObject({ is: "kept" });
  const files = readdirSync(h.settings.state).filter((f) => f.startsWith("presses"));
  expect(files.length).toBe(1);
  expect(readFileSync(join(h.settings.state, files[0]!), "utf8")).toContain(`"tap":"${tap.tap}"`);
});

test("R52 a store that came back from a dump takes no press until the runner has dealt with it", async () => {
  const h = await house(), kept = note("before the restore");
  expect(await h.press(kept)).toMatchObject({ is: "kept" });
  // The same class again, without that press: an older dump.
  (h.behind.store as MemoryOnt).m = (memory(h.clock).store as MemoryOnt).m;
  await h.again();
  expect(await h.press(note("after it"))).toMatchObject({ is: "not_kept" });
  expect((await h.board()).store).toBe("restored");
});

test("R53 the presses that a restored store lost stand on every board until he has looked", async () => {
  const h = await house();
  h.behind.play.batch({ request_id: "runner-restore", actions: [{ request_id: "1", action_type: "note_restore", parameters: { this: storeRef("store_restore", "r-1"), since: timeAt(0), found_at: timeAt(0), lost: 1, presses: [{ at: timeAt(0), do: "remind", object: "", student: PUPILS.vega.key }] } }] }, timeAt(1));
  await until("the board shows it", async () => (await h.board()).restores.some((r) => r.key === "r-1" && r.lost === 1), 500);
});

test("R58 a job that must ask the LMS is answered at once with `reading`; the event `job` says when it is there", async () => {
  // By operation: the job reads the row and then asks for the draft, each once (R25).
  const asks: string[] = [];
  const ops: OpAnswers = { others: () => Promise.resolve({}), ask: async (c) => { asks.push(c.op); await Bun.sleep(300); return { is: "ok", data: { records: [{ lessonDate: TODAY, recordStatus: "observed", fields: [] }] } }; } };
  const h = await house(false, { ops, draft: undefined }), p = await h.page().come(), input = { student: PUPILS.altair.key, day: TODAY, first_day: false };
  const ask = async () => jobAnswer.parse(await (await h.ask("/api/job/daily_record", { body: { input } })).json());
  const from = performance.now(), first = await ask();
  expect([first.code, performance.now() - from < 200]).toEqual(["reading", true]);
  await until("it is told", () => p.got.some((e) => e.is === "job" && e.kind === "daily_record"), 1000);
  await until("all of it is read", async () => (await ask()).code === undefined, 2000);
  expect([asks.length, new Set(asks).size]).toEqual([asks.length, asks.length]);
  expect(asks).toContain("dailyrecord.get");
});

test("R54 an answer to a job says how many bytes its draft needs when the draft itself goes into the store, and says none of a choice", async () => {
  const h = await house();
  const v = jobAnswer.parse(await (await h.ask("/api/job/homework_check", { body: { input: { student: PUPILS.vega.key, day: TODAY, homework: "h-invented-2" }, edits: { all_done: true, not_done: [], done_percent: 100, grade: "4" } } })).json());
  expect(v.code).toBeUndefined();
  // The size of a choice stops nothing, so a meter would frighten for nothing. `jobs.test.ts` R54 reads the bytes of a week.
  expect(v.bytes).toBeUndefined();
});

test("G8 both texts of a drift: what stood on the LMS is told beside his", async () => {
  const { lineOfEffect } = await import("../effects.ts"), { newEffect } = await import("../../contract/effect/states.ts");
  const e = newEffect({ id: "e-1", kind: "daily_record", job: "daily_record", subject: "p", thing: "", day: TODAY, recipient: "r", digest: "", base: "", revisions: {} }, 0);
  expect(lineOfEffect({ ...e, state: "refused", reason: "plan_differs", there: "Typed by hand" }, "{}", 0, 0)).toMatchObject({ his: "{}", there: "Typed by hand" });
});

test("G18 an effect of the class stands on the board although it is of no pupil", async () => {
  const h = await house();
  const one = { kind: "print", job: "print", subject: "class:one", thing: "x", day: TODAY, recipient: "printer:bench", digest: "0".repeat(64), base: "", content: "{}", uses: [], papers: [], sheets_total: 1, teacher: storeRef("teacher", "t-1"), device: "pc", tapped_at: timeAt(1) };
  expect(h.behind.play.batch({ request_id: "a-print", actions: [{ request_id: "1", action_type: "request_effect", parameters: { this: storeRef("effect", "e-of-class"), ...one } }] }, timeAt(1)).ok).toBe(true);
  await until("the board has it", async () => (await h.board()).effects.some((l) => l.effect === "e-of-class"), 500);
});

test("R63 an item that the service showed him from the cache is kept with the press that chooses it, and one it never showed is not", async () => {
  const h = await house(), item = `${itemKey(1)}9`, chooses = (tap: string) => pressSchema.parse({ do: "set_exam_slot", tap, at: timeAt(1), device: "pc", saw: { "paper:c-invented-exam": h.revision("paper:c-invented-exam"), "exam_slot:c-invented-exam|3": h.revision("exam_slot:c-invented-exam|3") }, paper: "c-invented-exam", number: 3, candidates: [item], item, meant_to_catch: "x", expected_percent: 50 });
  expect(await h.press(chooses("tap-new-item-0"))).toMatchObject({ is: "refused", code: "candidates_unknown" });
  // The search of the cache as `edu-ops` answers it.
  h.service.jobs.seen.hear({ op: "item_bank.find", input: { types: ["900000003001"] } }, { is: "ok", data: { items: [{ key: item, label: "ZZ found", type: "900000003077", difficulty: 2, form: "des" }], missing: { types: [{ type: "900000003077", name: "A new type" }] } } }, "");
  expect(await h.press(chooses("tap-new-item-1"))).toMatchObject({ is: "kept" });
  expect(h.behind.play.get("item", item)?.props).toMatchObject({ label: "ZZ found", written: true, difficulty: 2 });
  expect(h.behind.play.get("item_type", "900000003077")?.props["label"]).toBe("A new type");
});

test("R39 the line of a print names a printer that was found by the name he saw, and any other by its own", async () => {
  const { lineOfEffect } = await import("../effects.ts"), { newEffect } = await import("../../contract/effect/states.ts");
  const line = (recipient: string, content: object) => lineOfEffect(newEffect({ id: "e-1", kind: "print", job: "print", subject: "class:one", thing: "x", day: TODAY, recipient, digest: "", base: "", revisions: {} }, 0), JSON.stringify(content), 0, 0).printer;
  expect([line("printer:p-0a1b2c3d", { printer: "Hall" }), line("printer:p-0a1b2c3d", {}), line("printer:bench", {}), line("lms:record", {})]).toEqual(["Hall", "p-0a1b2c3d", "bench", ""]);
});
