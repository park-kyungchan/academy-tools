/** What the jobs still lacked in the press: counselling, the book report, a photo twice, the sentence above a message. Each on the invented class in the store in memory. */
import { expect, test } from "bun:test";
import { approvalDigest } from "../effect/approval.ts";
import { PUPILS, TODAY } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import { toWhom } from "../job/parts.ts";
import { studentBookKey } from "../keys.ts";
import { view } from "../messages/api.ts";
import { say } from "../words.ts";
import { whatStandsThere } from "../store/from-press.ts";
import { Rig } from "./rig.ts";

let n = 0;
const send = (rig: Rig, p: Record<string, unknown>, draft?: Parameters<Rig["send"]>[2]): string => {
  const a = rig.send({ tap: `tap-k2-${++n}`, device: "pc", ...p } as unknown as PlannedPress, [], draft);
  return a.is === "kept" ? "kept" : a.is === "refused" || a.is === "question" || a.is === "aside" ? a.code : a.is;
};
const talk = (rig: Rig, step: string, text: string, day = "2027-01-19"): string => send(rig, { do: "keep_counselling", student: PUPILS.vega.key, day, step, text, left: [], closes: [] });

test("R67 an empty form or result is refused, and nothing is finished that was not held", () => {
  const rig = new Rig();
  expect([talk(rig, "close", ""), talk(rig, "prepare", ""), talk(rig, "result", "  \n")]).toEqual(["not_held", "text_empty", "text_empty"]);
  expect(rig.store.get("counseling", `${PUPILS.vega.key}|2027-01-19`)).toBeNull();
  expect([talk(rig, "prepare", "Pace"), talk(rig, "close", ""), talk(rig, "result", "Shorter"), talk(rig, "entered", ""), talk(rig, "close", "")]).toEqual(["kept", "not_held", "kept", "kept", "kept"]);
});

const book = studentBookKey(PUPILS.deneb.key, "ZZ02"), GAP = "ZZ02|10|1";
const report = (rig: Rig) => rig.store.get("book_report", book)!.props;
const check = (rig: Rig, missing: string[]): string => send(rig, { do: "check_book_report", student_book: book, missing });
const move = (rig: Rig, state: string, more: object = {}): string => send(rig, { do: "move_book_report", book_report: book, state, on: TODAY, ...more });
const content = { files: [] }, print = { do: "request_effect", kind: "print", subject: PUPILS.deneb.key, student: PUPILS.deneb.key, thing: `report:${book}`, day: TODAY, recipient: "printer:bench", content, base: "", papers: [], sheets_total: 1, pages_shown: 1 };
const printed = (rig: Rig): string => send(rig, { ...print, digest: approvalDigest(print as never) }, () => ({ digest: approvalDigest(print as never), stops: [], decisions: [], sittings: [], job: "print", pages: 1 }));

test("R70 the same holes read again leave his word on the report; other holes make a draft of it", () => {
  const rig = new Rig();
  expect([move(rig, "held_back"), check(rig, [GAP]), report(rig)["state"]]).toEqual(["kept", "kept", "held_back"]);
  expect([check(rig, []), report(rig)["state"]]).toEqual(["kept", "draft"]);
  expect([move(rig, "submitted"), check(rig, []), check(rig, [GAP]), report(rig)["state"]]).toEqual(["kept", "handed_in_already", "handed_in_already", "submitted"]);
});

test("R70 a report with holes is not printed before he goes on with them", () => {
  const rig = new Rig();
  expect(printed(rig)).toBe("sections_without_result");
  expect([move(rig, "held_back"), printed(rig)]).toEqual(["kept", "sections_without_result"]);
  expect(move(rig, "go_on", { gaps: [GAP] })).toBe("kept");
  expect(printed(rig)).toBe("kept");
});

test("R73 the same photo twice is no error, and his newer word holds", () => {
  const rig = new Rig(), digest = "7".repeat(64), photo = (more: object): string => send(rig, { do: "keep_photo", digest, ...more });
  expect([photo({ kind: "other" }), photo({ kind: "marked_sheet" }), photo({ kind: "marked_sheet", student: PUPILS.rigel.key })]).toEqual(["kept", "sheet_needs_pupil", "kept"]);
  expect(rig.store.get("photo", digest)!.props).toMatchObject({ kind: "marked_sheet", student: { native_key: PUPILS.rigel.key }, seen: false });
});

test("R70 a book that is begun keeps the number by which the LMS knows it for this pupil", () => {
  const rig = new Rig();
  expect(send(rig, { do: "begin_book", student: PUPILS.rigel.key, edition: "ZZ02", role: "review", on: TODAY, book_no: "900000002002" })).toBe("kept");
  expect(rig.store.get("student_book", studentBookKey(PUPILS.rigel.key, "ZZ02"))!.props["book_no"]).toBe("900000002002");
});

test("R55 the outcome of a press of late evening is looked for on its day in Seoul", () => {
  const asked: unknown[] = [], find = (type: string) => (type === "lesson_decision" ? { key: "d-1", revision: "r", props: { decided_at: "2027-01-11T15:30:00Z" } } : null);
  whatStandsThere({ do: "record_outcome", decision: "d-1", saw: {} } as never, { teacher: "t-1", find, ask: (_fn, a) => { asked.push(a); return []; } }, null);
  expect(asked).toEqual([{ from_on: "2027-01-12", until_on: "2027-01-12" }]);
});

test("R46 above Send message stands who receives it, in full", () => {
  const block = toWhom("lms:parent-of-report") as { word: string };
  expect(say(block.word, "en")).toBe("To the parent of this report. The LMS chooses who receives it.");
});

test("R63 a press of a view may bring the number that its word names", () => {
  const v = view.parse({ title: "cism", pages: [{ blocks: [] }], presses: [{ word: "save_n_fields", does: "approve_text", fill: { n: 9 } }] });
  expect(v.presses[0]).toEqual({ word: "save_n_fields", does: "approve_text", fill: { n: 9 } } as never);
});
