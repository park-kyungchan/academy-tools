/** What a reader found in the presses: the gate before a book report is printed, a photo taken again, a day of nothing. */
import { expect, test } from "bun:test";
import { approvalDigest } from "../effect/approval.ts";
import { PUPILS, TODAY } from "../invented/class.ts";
import type { PlannedPress } from "../invented/day.ts";
import { studentBookKey } from "../keys.ts";
import { writesOver } from "../messages/saw.ts";
import { whatStandsThere } from "../store/from-press.ts";
import { Rig } from "./rig.ts";

let n = 0;
const send = (rig: Rig, p: Record<string, unknown>, draft?: Parameters<Rig["send"]>[2], sees: string[] = []): string => {
  const a = rig.send({ tap: `tap-k3b-${++n}`, device: "pc", ...p } as unknown as PlannedPress, sees, draft);
  return a.is === "kept" ? "kept" : a.is === "refused" || a.is === "question" || a.is === "aside" ? a.code : a.is;
};
const book = studentBookKey(PUPILS.deneb.key, "ZZ02"), GAP = "ZZ02|10|1";
const printed = (rig: Rig, report: string): string => {
  const print = { do: "request_effect", kind: "print", subject: PUPILS.deneb.key, student: PUPILS.deneb.key, thing: `report:${report}`, day: TODAY, recipient: "printer:bench", content: { files: [] }, base: "", papers: [], sheets_total: 1, pages_shown: 1 };
  return send(rig, { ...print, digest: approvalDigest(print as never) }, () => ({ digest: approvalDigest(print as never), stops: [], decisions: [], sittings: [], job: "print", pages: 1 }));
};

test("R70 R71 a report that is not there is not printed", () => {
  expect(printed(new Rig(), studentBookKey(PUPILS.vega.key, "ZZ02"))).toBe("book_report_missing");
});

test("R70 a gap that was accepted, closed and came back asks again", () => {
  const rig = new Rig();
  const check = (missing: string[]): string => send(rig, { do: "check_book_report", student_book: book, missing });
  expect(send(rig, { do: "move_book_report", book_report: book, state: "go_on", on: TODAY, gaps: [GAP] })).toBe("kept");
  expect([check([]), check([GAP])]).toEqual(["kept", "kept"]);
  expect(printed(rig, book)).toBe("sections_without_result");
});

test("R23 a photo that is there is written over, so the press names it", () => {
  const digest = "7".repeat(64);
  expect(writesOver({ do: "keep_photo", digest, saw: {} } as never, "t-1")).toEqual([`photo:${digest}`]);
});

test("R55 a decision without a time of its own has no day in Seoul, and that is no crash", () => {
  const find = (type: string) => (type === "lesson_decision" ? { key: "d-1", revision: "r", props: { decided_at: "" } } : null);
  expect(whatStandsThere({ do: "record_outcome", decision: "d-1", saw: {} } as never, { teacher: "t-1", find, ask: () => [] }, null)).toEqual([]);
});
