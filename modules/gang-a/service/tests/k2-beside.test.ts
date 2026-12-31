/** What reaches the page beside the rows since the jobs need it, and what only the service can add to a job's input or a photo's way. */
import { afterEach, expect, test } from "bun:test";
import { PUPILS, TEACHER, TODAY } from "../../contract/invented/class.ts";
import { jobOf } from "../../contract/job/registry.ts";
import { storeRef, studentBookKey } from "../../contract/keys.ts";
import { fillInput } from "../inputs.ts";
import { House, until } from "./house.ts";

let h: House;
afterEach(async () => { await h?.close(); });

const run = (tap: string, ...actions: { action_type: string; parameters: Record<string, unknown> }[]): void => {
  expect(h.behind.play.batch({ request_id: tap, actions: actions.map((a, i) => ({ ...a, request_id: String(i + 1) })) }, "2027-01-11T08:00:00Z")).toMatchObject({ ok: true });
};
/** The invented Wednesday is closed; with it open, the week of the lesson day still has a lesson to come. */
const openWednesday = { action_type: "set_calendar_day", parameters: { this: storeRef("calendar_day", "2027-01-13|all"), day: "2027-01-13", kind: "as_usual", label: "Open after all" } };
const record = (p: string, day: string) => {
  const this_ = storeRef("lesson_record", `${p}|${day}`);
  return [{ action_type: "write_record", parameters: { this: this_, student: storeRef("student", p), lesson_on: day, progress: "Step 1", version: 1, written_at: "2027-01-11T08:00:00Z" } }, { action_type: "settle_record", parameters: { this: this_, state: "on_lms" } }];
};

test("R12 R60 what is left half done, the open weeks and the number of due decisions stand beside the board", async () => {
  h = new House();
  Object.assign(h.settings, { first_day: "2027-01-04" });
  run("k2-records", openWednesday, ...record(PUPILS.vega.key, "2027-01-06"), ...record(PUPILS.vega.key, "2026-12-30"));
  await h.open();
  const b = await h.board(1);
  // Nothing of before his first day; the week of the lesson day has a lesson on Wednesday to come.
  // Deneb sits in the other part; a finished book of theirs waits all the same.
  expect(b.unfinished).toEqual([
    { what: "week", object: `${TEACHER}|2027-01-04`, student: "", day: "2027-01-04" },
    { what: "report", object: `${PUPILS.vega.key}|2027-01-06`, student: PUPILS.vega.key, day: "2027-01-06" },
    { what: "hand_in", object: studentBookKey(PUPILS.deneb.key, "ZZ02"), student: PUPILS.deneb.key, day: "2027-01-06" },
  ]);
  expect(b.decisions_due).toBe((h.behind.play.fn("sql_decisions_due", { today: TODAY }) as unknown[]).length);
});

test("R12 without a first day nothing older than today hangs out", async () => {
  h = new House();
  run("k2-old", openWednesday, ...record(PUPILS.vega.key, "2027-01-06"), ...record(PUPILS.mira.key, TODAY));
  await h.open();
  expect((await h.board(1)).unfinished).toEqual([{ what: "report", object: `${PUPILS.mira.key}|${TODAY}`, student: PUPILS.mira.key, day: TODAY }]);
});

test("R12 what he leaves out goes from the board's side at once", async () => {
  h = new House();
  run("k2-today", openWednesday, ...record(PUPILS.mira.key, TODAY));
  await h.open();
  const page = await h.page().come(null), seen = () => { const e = page.got.findLast((x) => x.is === "beside" || x.is === "board"); return e?.is === "board" ? e.board.unfinished : e?.is === "beside" ? e.unfinished : undefined; };
  await until("named", () => seen()?.length === 1);
  expect((await h.press({ do: "leave_out", tap: "tap-k2-leave", at: "2027-01-11T09:00:00Z", device: "pc", saw: {}, what: "report", object: `${PUPILS.mira.key}|${TODAY}`, student: PUPILS.mira.key, on: TODAY, in_force: true })).is).toBe("kept");
  await until("gone", () => seen()?.length === 0);
});

test("R60 the weekly report is drawn for the teacher who asks, whatever the page says", async () => {
  h = new House();
  await h.open();
  // The LMS is not there in this house, so no press can stand yet; whose week was read is the question.
  const store = h.behind.store as unknown as { get(type: string, key: string): Promise<unknown> }, get = store.get.bind(store), asked: string[] = [];
  store.get = (type, key) => { asked.push(`${type}:${key}`); return get(type, key); };
  const r = await h.ask("/api/job/cism", { body: { input: { week: TODAY, teacher: "t-2" }, edits: { texts: {} } } });
  expect(r.status).toBe(200);
  expect(asked.filter((x) => x.startsWith("cism_week:"))).toContain(`cism_week:${TEACHER}|${TODAY}`);
  expect(asked.filter((x) => x.includes("t-2"))).toEqual([]);
});

test("R70 the number of a book that was begun on the screen is found for its report", async () => {
  h = new House();
  run("k2-book", { action_type: "give_book", parameters: { this: storeRef("student_book", studentBookKey(PUPILS.rigel.key, "ZZ02")), student: storeRef("student", PUPILS.rigel.key), edition: storeRef("book_edition", "ZZ02"), role: "review", from_on: TODAY, book_no: "900000002002" } });
  await h.open();
  const filled = await fillInput(jobOf("book_report")!, { student: PUPILS.rigel.key, day: TODAY, report: `${PUPILS.rigel.key}|ZZ02` }, h.behind.store);
  expect(filled).toMatchObject({ input: { course: "900000001002", book: "900000002002" } });
});
