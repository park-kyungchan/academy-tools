/** Q99 of jobs.md: whole sets of several papers, one after the other. All names are invented. */
import { expect, test } from "bun:test";
import print, { restOf } from "../../../contract/job/kinds/print.ts";
import { effectKey } from "../../../contract/keys.ts";
import type { OpenJob } from "../../job.ts";
import { model } from "../../jobs/model/print.ts";
import face from "../../jobs/print.ts";

interface Paper { name: string; sha256: string; pages: number; role: "student" }
interface Content { files: { name: string; sha256: string; pages: number }[]; sheets: number; sides: "two-sided-long-edge"; color: "color"; copies: number }
const A: Paper = { name: "a.pdf", sha256: "a".repeat(64), pages: 3, role: "student" }, B: Paper = { name: "b.pdf", sha256: "b".repeat(64), pages: 1, role: "student" };
const derive = (print as unknown as { derive: (i: unknown, f: unknown, e: unknown) => { content: Content; stops: string[] } }).derive;
const draft = (edits: Record<string, unknown>, files: Paper[] = [A, B]): { content: Content; stops: string[] } =>
  derive({ subject: "pupil-x", student: "pupil-x", day: "2099-01-05", thing: "c-1", paper: "c-1" }, { files, printers: [{ name: "bench", state: "ready", color: true, twoSided: true }], found: [] },
    { copies: 1, sides: "two-sided-long-edge", color: "color", ...edits });
const names = (c: Content): string => c.files.map((f) => f.name[0]!.toUpperCase()).join(" ");

/** The open tool as far as model and face look at it. */
function open(edits: Record<string, unknown>, more: Record<string, unknown> = {}, effects: Record<string, unknown>[] = []): { job: OpenJob; edits: Record<string, unknown> } {
  const d = draft(edits);
  const job = {
    kind: "print", subject: "pupil-x", about: "pupil-x", day: "2099-01-05", size: "pc", tap: "", reading: false, edits, typed: new Map<string, string>(),
    input: { subject: "pupil-x", student: "pupil-x", day: "2099-01-05", thing: "c-1", paper: "c-1" },
    answer: { content: d.content, recipient: "printer:bench" },
    beside: { files: [{ title: "Paper one" }, { title: "Paper two" }], printers: [{ name: "bench", state: "ready", color: true, twoSided: true }], found: [] },
    set: (e: Record<string, unknown>) => { Object.assign(edits, e); },
    desk: {
      word: (code: string, fill?: Record<string, unknown>) => (fill ? `${code} ${Object.values(fill).join(" ")}` : code), effects: new Map(effects.map((l) => [String(l["effect"]), l])), pupils: () => [], lineAt: () => undefined,
      transport: { page: (sha: string, n: number) => `/page/${sha}/${n}` }, board: undefined, touch: () => {},
    },
    ...more,
  };
  return { job: job as unknown as OpenJob, edits };
}

test("Q99: two sets are approved as A B A B, with the sheets of two copies", () => {
  const sets = draft({ copies: 2, sets: true }), plain = draft({ copies: 2 });
  expect(names(sets.content)).toBe("A B A B");
  expect(sets.content.copies).toBe(1);
  expect(sets.content.sheets).toBe(6);
  expect(sets.stops).toEqual([]);
  // Without the choice nothing is other than before.
  expect(names(plain.content)).toBe("A B");
  expect(plain.content.copies).toBe(2);
  expect(plain.content.sheets).toBe(6);
});

test("Q99: one copy and one paper know no sets, and too many files are stopped, never cut", () => {
  expect(names(draft({ copies: 1, sets: true }).content)).toBe("A B");
  const one = draft({ copies: 3, sets: true }, [A]);
  expect(names(one.content)).toBe("A");
  expect(one.content.copies).toBe(3);
  expect(draft({ copies: 20, sets: true }).content.files.length).toBe(40);
  const many = draft({ copies: 20, sets: true }, [A, B, { ...B, name: "c.pdf", sha256: "c".repeat(64) }]);
  expect(many.stops).toContain("too_many_at_once");
  expect(many.content.files.length).toBe(3);
  expect(many.content.sheets).toBe(80);
});

test("Q99: after the first set the rest is the second one", () => {
  expect(restOf(draft({ copies: 2, sets: true }).content, 3)).toEqual([{ name: "a.pdf", from: 1, to: 3 }, { name: "b.pdf", from: 1, to: 1 }]);
});

test("Q99: the key stands only with several papers and copies, and the order is drawn before the press", () => {
  expect(model(open({ copies: 1 }).job).setsKey).toBeNull();
  const t = open({ copies: 2 });
  expect(model(t.job).order).toEqual([]);
  expect(JSON.stringify(face.draw(t.job))).not.toContain("pr-order");
  model(t.job).setsKey!.go();
  expect(t.edits["sets"]).toBe(true);
  const on = open(t.edits), m = model(on.job);
  expect(m.order).toEqual([["A", "B"], ["A", "B"]]);
  // Each paper stands there once, although the content names it twice.
  expect(m.files.map((f) => f.title)).toEqual(["Paper one", "Paper two"]);
  expect(m.totalSheets).toBe(6);
  expect(m.way).toContain("print.in_sets");
  expect(JSON.stringify(face.draw(on.job))).toContain("pr-order");
  m.asUsual!.go();
  expect(on.edits["sets"]).toBeUndefined();
  expect(on.edits["copies"]).toBe(1);
});

test("Q99: the print that waits is this one, and of a short one each paper is told once", () => {
  const edits = { copies: 2, sets: true }, content = draft(edits).content, tap = "tap-1", line = { effect: effectKey(tap), kind: "print", subject: "pupil-x", thing: "c-1", state: "queued", code: "", sheets_total: 6, printer: "bench" };
  const waits = open(edits, { tap, line, said: { how: "kept", press: { do: "request_effect", recipient: "printer:bench", content } } });
  expect(model(waits.job).waits).toBe("");
  const came = { ...line, state: "refused", code: "sheets_missing", sheets_out: 4, his: JSON.stringify(content) };
  const m = model(open(edits, { line: came }, [came]).job);
  expect(m.stage).toBe("short");
  expect(m.short!.left).toBe(2);
  expect(m.short!.papers).toEqual([{ index: 0, title: "Paper one", out: 3, left: 1 }, { index: 1, title: "Paper two", out: 1, left: 1 }]);
});
